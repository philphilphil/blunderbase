//! Updating the installed app from a GitHub release, with tauri's updater plugin.
//!
//! The owner's rule is "ask before downloading": a check is only a question to GitHub, and
//! nothing is fetched until the person has said yes to a dialog that names both versions.
//! The release carries a `latest.json` (written by `scripts/publish.sh`) beside the
//! installers; the endpoint in `tauri.conf.json` is GitHub's `releases/latest/download/…`,
//! which skips prereleases, so a prerelease is never offered.
//!
//! A check runs once shortly after launch and whenever the person picks "Check for
//! Updates…". The launch check speaks only when there is something to offer: nothing new, no
//! network, a release published without installers (and so without `latest.json`) all go to
//! `desktop.log` and nowhere else, because a dialog about a failed background request at
//! every launch would teach people to dismiss dialogs. The menu check always answers, since
//! somebody asked. Once the person has agreed to download, every failure is shown, launch
//! or menu alike.
//!
//! Installing is where the bundled backend matters. On both platforms it is stopped first,
//! through the same SIGTERM-then-kill as quitting:
//!
//! - **macOS** replaces the `.app` in place: the plugin moves the running bundle aside,
//!   deletes it and renames the new one into its path. The frozen backend lives inside that
//!   bundle and reads from it while it runs (PyInstaller opens its archive and the Python
//!   framework by path, and the backend serves the web app and the manual from files in
//!   `Contents/Resources`), so a backend left running would load half its code from the old
//!   version and half from the new. So: stop the backend, install, relaunch.
//! - **Windows** runs the NSIS installer, which cannot overwrite `blunderbase-desktop.exe`
//!   or its DLLs while the backend holds them open. The installer is downloaded and verified
//!   while everything keeps running; only after the person picks "Restart Now" is the
//!   backend killed (the plugin's `on_before_exit` hook, which runs once the installer is
//!   written to disk and right before it is launched), and then the plugin starts the
//!   installer in passive mode and ends this process itself. NSIS restarts the app when it is
//!   done.
//!
//! "Later" after the download drops what was downloaded rather than installing at quit:
//! quitting has two paths (`begin_shutdown`, and the Dock's unpreventable `RunEvent::Exit`,
//! where nothing may take seconds), and an install that happened on one of them and not the
//! other would be harder to explain than a second download. The next launch offers the
//! update again.

use std::{
    path::PathBuf,
    sync::{Mutex, PoisonError},
    thread,
    time::Duration,
};

use tauri::{
    menu::{MenuItem, MenuItemBuilder},
    window::{ProgressBarState, ProgressBarStatus},
    AppHandle, Manager, Runtime,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{
    append_log, hide_windows, shutting_down, stop_child, take_backend, ShuttingDown,
    BACKEND_STOP_GRACE,
};

pub const MENU_ID: &str = "check-for-updates";

/// How long the launch check waits after the window first shows. The backend is busy
/// migrating and the page is loading in that moment; a dialog on top of a window still
/// drawing itself is the wrong first impression.
const LAUNCH_DELAY: Duration = Duration::from_secs(5);
const WINDOW_POLL: Duration = Duration::from_millis(250);
/// Up to a minute for the window to show. The backend can take up to 24 seconds to come up
/// (`BACKEND_READY_ATTEMPTS`); past that the check goes ahead anyway.
const WINDOW_POLLS: usize = 240;

/// Whether a check is running, and whether it has to answer when it finds nothing.
///
/// One check at a time: two would put two "Update Available" dialogs on screen and could
/// download the same installer twice. A menu click that arrives while the launch check is
/// still waiting on GitHub does not start a second one; it marks the running one as asked,
/// so the person who clicked still hears "You're up to date" or the error. Both flags sit
/// under one lock so that turning the running check into an answering one cannot race with
/// that check finishing.
#[derive(Default)]
pub struct Updates(Mutex<CheckState>);

#[derive(Default)]
struct CheckState {
    running: bool,
    answer: bool,
}

impl Updates {
    fn begin(&self, from_menu: bool) -> bool {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if state.running {
            state.answer |= from_menu;
            return false;
        }
        state.running = true;
        state.answer = from_menu;
        true
    }

    fn answers(&self) -> bool {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).answer
    }

    fn finish(&self) {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.running = false;
        state.answer = false;
    }
}

/// "Check for Updates…", under About in the app menu as on every Mac. On Windows the same
/// menu is the window's menu bar, so the item is there too, under "Blunderbase".
pub fn menu_item<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<MenuItem<R>> {
    MenuItemBuilder::with_id(MENU_ID, "Check for Updates…").build(app)
}

pub fn check_from_menu<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    thread::spawn(move || run_check(&app, true));
}

/// The launch check, on its own thread so startup never waits for GitHub. It starts once
/// the main window is on screen (the thread in `setup` shows it when the backend is ready),
/// plus `LAUNCH_DELAY`.
pub fn check_at_launch<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    thread::spawn(move || {
        for _ in 0..WINDOW_POLLS {
            if shutting_down(&app) {
                return;
            }
            let shown = app
                .get_webview_window("main")
                .and_then(|window| window.is_visible().ok())
                .unwrap_or(false);
            if shown {
                break;
            }
            thread::sleep(WINDOW_POLL);
        }
        thread::sleep(LAUNCH_DELAY);
        run_check(&app, false);
    });
}

fn log_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("desktop.log"))
}

fn log<R: Runtime>(app: &AppHandle<R>, line: &str) {
    if let Some(path) = log_path(app) {
        append_log(&path, &format!("updater: {line}"));
    }
}

/// Runs on a thread of its own, never the main one: the dialogs here block until answered,
/// and the plugin's network calls are awaited with `block_on`.
fn run_check<R: Runtime>(app: &AppHandle<R>, from_menu: bool) {
    if shutting_down(app) {
        return;
    }
    let Some(updates) = app.try_state::<Updates>() else {
        return;
    };
    if !updates.begin(from_menu) {
        return;
    }
    check_and_offer(app, &updates);
    updates.finish();
}

fn check_and_offer<R: Runtime>(app: &AppHandle<R>, updates: &Updates) {
    let current = app.package_info().version.to_string();
    let stopper = app.clone();
    let checked = app
        .updater_builder()
        // Windows only; see the module comment. Runs on this thread, after the installer
        // is on disk and before it is started.
        .on_before_exit(move || stop_backend_for_update(&stopper))
        .build()
        .and_then(|updater| tauri::async_runtime::block_on(updater.check()));
    let update = match checked {
        Ok(Some(update)) => update,
        Ok(None) => {
            log(app, &format!("{current} is the latest version"));
            if updates.answers() && !shutting_down(app) {
                message(
                    app,
                    "You're Up to Date",
                    &format!("Blunderbase {current} is the latest version."),
                    MessageDialogKind::Info,
                );
            }
            return;
        }
        Err(error) => {
            log(app, &format!("the check failed: {error}"));
            if updates.answers() && !shutting_down(app) {
                message(
                    app,
                    "Could Not Check for Updates",
                    &format!(
                        "Blunderbase could not find out whether a newer version exists.\n\n{error}"
                    ),
                    MessageDialogKind::Warning,
                );
            }
            return;
        }
    };

    log(
        app,
        &format!("{} is available (running {current})", update.version),
    );
    if shutting_down(app) {
        return;
    }
    let download = ask(
        app,
        "Update Available",
        &format!(
            "Blunderbase {} is available. You have {}.\n\nDownload and install it now? Blunderbase keeps running while it downloads, and asks before it restarts.",
            update.version, update.current_version
        ),
        "Download and Install",
    );
    if !download {
        log(app, "the person chose Later");
        return;
    }

    let bytes = match download_with_progress(app, &update) {
        Ok(bytes) => bytes,
        Err(error) => {
            log(app, &format!("the download failed: {error}"));
            if !shutting_down(app) {
                message(
                    app,
                    "Update Failed",
                    &format!("The update could not be downloaded.\n\n{error}"),
                    MessageDialogKind::Error,
                );
            }
            return;
        }
    };
    log(
        app,
        &format!("{} downloaded and its signature verified", update.version),
    );

    if shutting_down(app) {
        return;
    }
    let restart = ask(
        app,
        "Update Ready",
        &format!(
            "Blunderbase {} has been downloaded. Restart now to install it?\n\nBlunderbase closes, installs the update and opens again; analysis that is running goes back to the queue. If you choose Later, the update is offered again the next time Blunderbase starts.",
            update.version
        ),
        "Restart Now",
    );
    if !restart {
        log(
            app,
            "the person chose to restart later; the download is dropped",
        );
        return;
    }
    install_and_restart(app, &update, &bytes);
}

/// The download, with the Dock icon's (macOS) or taskbar button's (Windows) progress bar
/// showing how far it is — the same native bar the page drives over the feedback bridge for
/// analysis, which takes it back with its next report. Updated only when the whole percent
/// changes: a chunk arrives every few kilobytes, and each update is a trip to the main
/// thread. Without a `Content-Length` the bar is indeterminate. The plugin verifies the
/// signature against the `pubkey` in `tauri.conf.json` before handing the bytes back.
fn download_with_progress<R: Runtime>(
    app: &AppHandle<R>,
    update: &Update,
) -> Result<Vec<u8>, tauri_plugin_updater::Error> {
    let window = app.get_webview_window("main");
    let set_progress = |status: ProgressBarStatus, progress: Option<u64>| {
        if let Some(window) = &window {
            let _ = window.set_progress_bar(ProgressBarState {
                status: Some(status),
                progress,
            });
        }
    };
    let mut received: u64 = 0;
    // The last state put on the bar: `Some(None)` is indeterminate, `None` nothing yet.
    let mut shown: Option<Option<u64>> = None;
    let result = tauri::async_runtime::block_on(update.download(
        |chunk, total| {
            received += chunk as u64;
            let percent = total
                .filter(|total| *total > 0)
                .map(|total| (received.saturating_mul(100) / total).min(100));
            if shown == Some(percent) {
                return;
            }
            shown = Some(percent);
            match percent {
                Some(percent) => set_progress(ProgressBarStatus::Normal, Some(percent)),
                None => set_progress(ProgressBarStatus::Indeterminate, None),
            }
        },
        || {},
    ));
    set_progress(ProgressBarStatus::None, None);
    result
}

/// Stops the backend for good, the way a quit does (`begin_shutdown`): the shutting-down
/// flag first, so nothing brings a window back, then the windows go and the backend gets its
/// SIGTERM and the long grace, which hands a running analysis back to the queue. Off the
/// main thread, so the wait freezes nothing. On Windows there is no SIGTERM and the backend
/// is killed at once (`ask_backend_to_stop`), which also releases its files for the
/// installer; `wait` returns only once the process is gone.
fn stop_backend_for_update<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<ShuttingDown>() {
        state.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    let Some(child) = take_backend(app) else {
        return;
    };
    hide_windows(app);
    stop_child(child, BACKEND_STOP_GRACE);
    log(app, "backend stopped for the update");
}

/// The last step, after "Restart Now". `restart` from this thread goes through
/// `ExitRequested`, which finds no backend left to wait for and lets the exit through, then
/// relaunches the binary at the same path — the new one on macOS. On Windows `install` does
/// not come back when it works: the plugin stops the backend (`on_before_exit`), starts the
/// installer and exits.
///
/// A failed install after the backend is already stopped would leave a window with nothing
/// behind it, so in that case the app restarts anyway, on the version it has.
fn install_and_restart<R: Runtime>(app: &AppHandle<R>, update: &Update, bytes: &[u8]) {
    #[cfg(not(windows))]
    stop_backend_for_update(app);
    match update.install(bytes) {
        Ok(()) => {
            log(app, &format!("{} installed; restarting", update.version));
            app.restart();
        }
        Err(error) => {
            log(app, &format!("the install failed: {error}"));
            let stopped = shutting_down(app);
            let detail = if stopped {
                format!(
                    "The update could not be installed.\n\n{error}\n\nBlunderbase restarts on version {}.",
                    update.current_version
                )
            } else {
                format!("The update could not be installed.\n\n{error}")
            };
            message(app, "Update Failed", &detail, MessageDialogKind::Error);
            if stopped {
                app.restart();
            }
        }
    }
}

/// A question with a named "yes" and a "Later". Not parented to the main window: on macOS a
/// closed window is only hidden, and a sheet on a hidden window is never seen.
fn ask<R: Runtime>(app: &AppHandle<R>, title: &str, text: &str, yes: &str) -> bool {
    app.dialog()
        .message(text)
        .title(title)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(
            yes.to_owned(),
            "Later".to_owned(),
        ))
        .blocking_show()
}

fn message<R: Runtime>(app: &AppHandle<R>, title: &str, text: &str, kind: MessageDialogKind) {
    app.dialog()
        .message(text)
        .title(title)
        .kind(kind)
        .blocking_show();
}
