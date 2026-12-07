//! Native right-click menus for the page (`/native/context-menu`).
//!
//! The page describes a menu — items with an id and a label it has already translated,
//! separators, one level of submenus, a tick where an item has one — and the shell pops it
//! up at the pointer on the main window and answers with the id of the item chosen, or
//! with `null` when the menu was dismissed. The web side is `lib/desktop/nativeMenu.ts`.
//! The shell adds no words of its own: every label is the page's, in the page's language.
//!
//! The answer comes back on the same HTTP request, held open until the menu has closed,
//! rather than by the shell calling into the page (`window.eval` dispatching an event)
//! once it has. Three reasons. A held request is a promise the page already has, so there
//! is no listener to install and no way to pair an answer with the wrong menu: each
//! request is its own reply channel. Dismissal must answer too, or a promise is left
//! pending — and only the shell knows the menu closed, so the shell has to say so either
//! way; on the request, it is one more value of the same answer. And nothing reaches the
//! page that the page did not ask for, which keeps the bridge one-way as it is for every
//! other route.
//!
//! Knowing the menu closed: on macOS (`popUpMenuPositioningItem`) and on Windows
//! (`TrackPopupMenu`) the popup is modal, so the call returns when the menu closes. A
//! chosen item's event is sent before it returns, but tauri delivers menu events through
//! the event loop, so it has not reached `chosen` yet; the dismissal is therefore posted
//! to the same loop after it, after a short grace on top, and finds the menu already
//! answered when an item was picked. On Linux GTK pops up without waiting, so there the
//! menu is answered by a pick, by the next menu replacing it, or by `UNANSWERED_LIMIT`.
//!
//! The ids on the native items are the shell's own — `bb-context-menu:<menu>:<index>` —
//! and never the page's. The page's ids only travel back in the reply, so nothing the page
//! sends can collide with, or impersonate, the app menu's ids (`go-games`, `quit`, …) that
//! `handle_menu` routes, and a late click on an old menu cannot answer a newer one.

use std::{
    io::Write,
    net::TcpStream,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex, PoisonError,
    },
    time::Duration,
};

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Manager, Runtime,
};

const ID_PREFIX: &str = "bb-context-menu:";
/// Items, separators and submenus together, nested ones included. A row's menu has about
/// ten; the rest is room for a submenu listing the owner's collections.
const MAX_ENTRIES: usize = 64;
/// In characters. A label is a menu line, not a paragraph.
const MAX_LABEL: usize = 200;
const MAX_ID: usize = 64;
/// How long after the popup returns a pick still counts, on top of the event-loop order
/// that already puts the pick first (see the module doc).
const DISMISS_GRACE: Duration = Duration::from_millis(150);
/// The longest a request is held, for a menu whose closing the shell cannot see (Linux).
const UNANSWERED_LIMIT: Duration = Duration::from_secs(120);

/// Whether the platform's popup call returns only once the menu has closed.
const POPUP_WAITS: bool = cfg!(any(target_os = "macos", target_os = "windows"));

#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Entry {
    Item {
        id: String,
        label: String,
        #[serde(default = "enabled")]
        enabled: bool,
        /// Present: a checkable item, ticked or not. Absent: a plain one.
        #[serde(default)]
        checked: Option<bool>,
    },
    Separator,
    Submenu {
        label: String,
        #[serde(default = "enabled")]
        enabled: bool,
        items: Vec<Entry>,
    },
}

fn enabled() -> bool {
    true
}

#[derive(serde::Deserialize)]
struct MenuRequest {
    items: Vec<Entry>,
}

/// The one menu that is open, if any. A second right-click while one is up (Linux, where
/// the request outlives the menu) replaces it and answers the first as dismissed.
#[derive(Default)]
pub struct ContextMenus {
    next: AtomicU64,
    open: Mutex<Option<OpenMenu>>,
}

struct OpenMenu {
    menu: u64,
    /// The page's ids, by the index the native item carries.
    ids: Vec<String>,
    reply: mpsc::Sender<Option<String>>,
}

/// Wires the menus up: the state, and a menu-event listener of its own beside the app
/// menu's `handle_menu`, which ignores ids it does not know.
pub fn install<R: Runtime>(app: &AppHandle<R>) {
    app.manage(ContextMenus::default());
    app.on_menu_event(|app, event| {
        let Some(rest) = event.id().as_ref().strip_prefix(ID_PREFIX) else {
            return;
        };
        let Some((menu, index)) = rest.split_once(':') else {
            return;
        };
        if let (Ok(menu), Ok(index)) = (menu.parse::<u64>(), index.parse::<usize>()) {
            answer(app, menu, Some(index));
        }
    });
}

/// One `/native/context-menu` request. On a thread of its own, because it is held open
/// while the menu is up and the bridge's other routes must not wait behind it.
pub fn serve<R: Runtime>(app: &AppHandle<R>, mut stream: TcpStream, body: Vec<u8>, origin: String) {
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(items) = serde_json::from_slice::<MenuRequest>(&body)
            .ok()
            .map(|request| request.items)
            .filter(|items| is_valid(items, 0) && count(items) <= MAX_ENTRIES)
        else {
            super::respond(&mut stream, "400 Bad Request", &origin);
            return;
        };
        let chosen = show(&app, &items);
        let body = serde_json::json!({ "chosen": chosen }).to_string();
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: {origin}\r\nVary: Origin\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
    });
}

fn count(entries: &[Entry]) -> usize {
    entries
        .iter()
        .map(|entry| match entry {
            Entry::Submenu { items, .. } => 1 + count(items),
            _ => 1,
        })
        .sum()
}

/// Something to show, every label a line of text, every id short, submenus one deep.
fn is_valid(entries: &[Entry], depth: usize) -> bool {
    let label_ok = |label: &str| {
        !label.trim().is_empty()
            && label.chars().count() <= MAX_LABEL
            && !label.chars().any(char::is_control)
    };
    !entries.is_empty()
        && entries.iter().all(|entry| match entry {
            Entry::Item { id, label, .. } => {
                !id.is_empty() && id.len() <= MAX_ID && label_ok(label)
            }
            Entry::Separator => true,
            Entry::Submenu { label, items, .. } => {
                depth == 0 && label_ok(label) && is_valid(items, depth + 1)
            }
        })
}

/// Pops the menu up and waits for its answer: the page's id of the item chosen, or None.
fn show<R: Runtime>(app: &AppHandle<R>, entries: &[Entry]) -> Option<String> {
    let state = app.state::<ContextMenus>();
    let menu_number = state.next.fetch_add(1, Ordering::SeqCst);
    let mut ids = Vec::new();
    let menu = Menu::new(app).ok()?;
    for entry in entries {
        if append(app, menu_number, entry, &mut ids, &|item| menu.append(item)).is_err() {
            return None;
        }
    }
    let window = app.get_webview_window("main")?;

    let (reply, answered) = mpsc::channel();
    let replaced = state
        .open
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .replace(OpenMenu {
            menu: menu_number,
            ids,
            reply,
        });
    if let Some(previous) = replaced {
        let _ = previous.reply.send(None);
    }

    if window.popup_menu(&menu).is_err() {
        answer(app, menu_number, None);
    } else if POPUP_WAITS {
        std::thread::sleep(DISMISS_GRACE);
        let handle = app.clone();
        if app
            .run_on_main_thread(move || answer(&handle, menu_number, None))
            .is_err()
        {
            answer(app, menu_number, None);
        }
    }
    let chosen = answered.recv_timeout(UNANSWERED_LIMIT).ok().flatten();
    // A timed-out menu must not be answerable later; a settled one is already gone.
    answer(app, menu_number, None);
    chosen
}

fn append<R: Runtime>(
    app: &AppHandle<R>,
    menu_number: u64,
    entry: &Entry,
    ids: &mut Vec<String>,
    // A trait object, not `impl Fn`: the submenu arm calls `append` again with a new
    // closure, and a generic parameter would make every level a new instantiation —
    // "reached the recursion limit" in a release build, which `cargo check` never sees.
    add: &dyn Fn(&dyn tauri::menu::IsMenuItem<R>) -> tauri::Result<()>,
) -> tauri::Result<()> {
    match entry {
        Entry::Separator => add(&PredefinedMenuItem::separator(app)?),
        Entry::Item {
            id,
            label,
            enabled,
            checked,
        } => {
            let native_id = format!("{ID_PREFIX}{menu_number}:{}", ids.len());
            ids.push(id.clone());
            let text = literal(label);
            match checked {
                Some(checked) => add(&CheckMenuItem::with_id(
                    app,
                    native_id,
                    text,
                    *enabled,
                    *checked,
                    None::<&str>,
                )?),
                None => add(&MenuItem::with_id(
                    app,
                    native_id,
                    text,
                    *enabled,
                    None::<&str>,
                )?),
            }
        }
        Entry::Submenu {
            label,
            enabled,
            items,
        } => {
            let submenu = Submenu::new(app, literal(label), *enabled)?;
            for item in items {
                append(app, menu_number, item, ids, &|child| submenu.append(child))?;
            }
            add(&submenu)
        }
    }
}

/// The label as the page wrote it. Menus read `&` as the mnemonic marker on every
/// platform (`&&` is a literal one), and a collection named "Openings & traps" is text.
fn literal(label: &str) -> String {
    label.replace('&', "&&")
}

/// Settles menu `menu_number` with the item at `index`, or as dismissed. A menu that has
/// been answered or replaced already is left alone, which is what makes the dismissal
/// after a pick, and a pick on a menu since replaced, harmless.
fn answer<R: Runtime>(app: &AppHandle<R>, menu_number: u64, index: Option<usize>) {
    let Some(state) = app.try_state::<ContextMenus>() else {
        return;
    };
    let mut open = state.open.lock().unwrap_or_else(PoisonError::into_inner);
    if open.as_ref().is_some_and(|menu| menu.menu == menu_number) {
        let menu = open.take().expect("checked above");
        let chosen = index.and_then(|index| menu.ids.get(index).cloned());
        let _ = menu.reply.send(chosen);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(json: &str) -> Option<Vec<Entry>> {
        serde_json::from_str::<MenuRequest>(json)
            .ok()
            .map(|request| request.items)
            .filter(|items| is_valid(items, 0) && count(items) <= MAX_ENTRIES)
    }

    #[test]
    fn reads_items_separators_and_one_submenu() {
        let items = parse(
            r#"{"items":[
                {"type":"item","id":"open","label":"Open game"},
                {"type":"separator"},
                {"type":"submenu","label":"Add to","items":[
                    {"type":"item","id":"c1","label":"League","checked":true},
                    {"type":"item","id":"c2","label":"Traps","enabled":false}
                ]}
            ]}"#,
        )
        .expect("valid");
        assert_eq!(count(&items), 5);
    }

    #[test]
    fn refuses_what_is_not_a_menu() {
        assert!(parse(r#"{"items":[]}"#).is_none());
        assert!(parse(r#"{"items":[{"type":"item","id":"a","label":"  "}]}"#).is_none());
        assert!(parse(r#"{"items":[{"type":"item","id":"","label":"A"}]}"#).is_none());
        assert!(parse(r#"{"items":[{"type":"item","id":"a","label":"A\nB"}]}"#).is_none());
        assert!(parse(r#"{"items":[{"type":"button","id":"a","label":"A"}]}"#).is_none());
        let long = "x".repeat(MAX_LABEL + 1);
        assert!(parse(&format!(
            r#"{{"items":[{{"type":"item","id":"a","label":"{long}"}}]}}"#
        ))
        .is_none());
        let nested = r#"{"items":[{"type":"submenu","label":"A","items":[
            {"type":"submenu","label":"B","items":[{"type":"item","id":"b","label":"B"}]}]}]}"#;
        assert!(parse(nested).is_none());
        let many = vec![r#"{"type":"separator"}"#; MAX_ENTRIES + 1].join(",");
        assert!(parse(&format!(r#"{{"items":[{many}]}}"#)).is_none());
    }

    #[test]
    fn keeps_an_ampersand_literal() {
        assert_eq!(literal("Openings & traps"), "Openings && traps");
    }
}
