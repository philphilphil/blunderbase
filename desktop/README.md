# Blunderbase Desktop

The desktop application packages the current Blunderbase web UI and Python backend into a
self-contained application. It needs no terminal, Python runtime, container, or external
server, and keeps a complete local Library on the computer.

## Both platforms at once

On macOS from the repository root:

```bash
make desktop
```

This starts the `desktop-windows` workflow in GitHub Actions, builds the macOS bundles
locally while that run is going, then waits for the run and downloads its installer to
`desktop/dist/windows/`. Nothing cross-compiles the Windows installer, so the two halves are
overlapped rather than run one after the other.

The workflow checks out a ref from the remote, so the command refuses to start when HEAD is
ahead of the remote branch — otherwise the `.app` and the `.exe` would come from different
commits. Push first, or set `DESKTOP_WINDOWS_REF` to build a branch or tag of your choosing.
It needs the GitHub CLI (`gh`) signed in.

## macOS alone

```bash
make desktop-macos
```

The command builds the web application, freezes the Python backend, and produces a `.app`
and `.dmg` under `desktop/src-tauri/target/release/bundle/`.

### Signing

A `.dmg` somebody downloads is quarantined, and macOS refuses an unsigned quarantined app
as "damaged" with no way to allow it short of `xattr -d com.apple.quarantine`. A build
meant for other people is therefore signed with a Developer ID certificate and notarized,
which `build-macos.sh` does whenever these variables are set — in the environment, or in
`desktop/.signing.env`, which the script sources and git ignores:

```sh
# The name of the certificate in the keychain, as `security find-identity -v -p codesigning`
# prints it. It has to be a "Developer ID Application" certificate, not "Apple Development":
# only Developer ID passes Gatekeeper outside the App Store. Create one at
# developer.apple.com > Certificates > + > Developer ID Application (Keychain Access >
# Certificate Assistant > Request a Certificate From a Certificate Authority makes the CSR),
# download it and double-click it.
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"

# Notarization: an app-specific password from appleid.apple.com > Sign-In and Security >
# App-Specific Passwords, and the Team ID from developer.apple.com > Membership.
export APPLE_ID="you@example.com"
export APPLE_PASSWORD="xxxx-xxxx-xxxx-xxxx"
export APPLE_TEAM_ID="TEAMID"
```

An App Store Connect API key works instead of the Apple ID (`APPLE_API_KEY`,
`APPLE_API_ISSUER`, `APPLE_API_KEY_PATH`); these are tauri's variables, documented in its
[macOS signing guide](https://v2.tauri.app/distribute/sign/macos/). Notarization uploads the
bundle to Apple and waits, usually a minute or two, before stapling the ticket.

Two things get signed. PyInstaller signs every library it collects and the backend
executable, with the hardened runtime and `desktop/backend-entitlements.plist` — tauri
signs the shell, notarizes and staples the bundle and signs the `.dmg`, but leaves the
files it copies into `Contents/Resources` alone, and notarization rejects a bundle with a
single unsigned Mach-O inside. Without `APPLE_SIGNING_IDENTITY` the build is ad-hoc signed,
which runs on the machine that built it and nowhere else.

To check a finished build before shipping it:

```bash
codesign --verify --deep --strict --verbose=2 desktop/src-tauri/target/release/bundle/macos/Blunderbase.app
spctl --assess --type execute --verbose desktop/src-tauri/target/release/bundle/macos/Blunderbase.app
```

The second prints `accepted` with `source=Notarized Developer ID` when everything went
through.

The installed application keeps its Library under the operating system's normal
application-data directory. It does not use the repository's `data/` directory.

## Windows alone

```bash
make desktop-windows
```

Dispatches the `desktop-windows` workflow and waits for it, without building anything
locally; the workflow can also be run by hand from the Actions tab. Its artifact is a
self-contained NSIS `-setup.exe` installer built on Windows. The preview is unsigned, so
Windows may show a SmartScreen warning; public installers should be code-signed first.

For a local build on a Windows development machine with Python 3.12, uv, pnpm, Node, and
Rust installed:

```powershell
pnpm --dir web install --frozen-lockfile
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop build:windows
```

The installer is written below `desktop/src-tauri/target/release/bundle/nsis/`.

## Updates

The installed application updates itself from GitHub releases with tauri's updater plugin
(`src-tauri/src/updater.rs`, whose comments say why it asks before downloading and why the
backend is stopped before an install). It asks
`https://github.com/philphilphil/blunderbase/releases/latest/download/latest.json`, the
endpoint in `tauri.conf.json`; GitHub's `latest` skips prereleases, so those are never
offered. Every download is checked against the `pubkey` in `tauri.conf.json` before it is
installed.

### The updater key

The matching private key signs every update. It lives outside the repository, at
`~/.tauri/blunderbase-updater.key` (with `blunderbase-updater.key.pub` beside it), and has
no password. **Back it up somewhere safe, apart from this machine.** Installed apps accept
only updates signed with it: losing it means no installed copy can ever be updated again,
and everybody would have to download and install a new build by hand, once, to get one that
trusts a new key.

For the macOS build, add these lines to `desktop/.signing.env` (or the environment):

```sh
# The updater's private key: a path to the key file, or the key's contents.
export TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/blunderbase-updater.key"
# The key has no password; set the variable anyway, or tauri prompts for one.
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
```

For the Windows build, the `desktop-windows` workflow reads the key from the GitHub
environment `desktop-build`, which only gives it to runs on `main`. A repository secret would
be there for a run on any branch, and so for anyone who can push one. Set it up once:

```bash
repo=philphilphil/blunderbase
gh api -X PUT "repos/$repo/environments/desktop-build" \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api -X POST "repos/$repo/environments/desktop-build/deployment-branch-policies" -f name=main
gh secret set TAURI_SIGNING_PRIVATE_KEY --env desktop-build --repo "$repo" < ~/.tauri/blunderbase-updater.key
gh secret delete TAURI_SIGNING_PRIVATE_KEY --repo "$repo"
```

The workflow then runs on `main` only. To build another branch, add it to the environment's
branches for as long as that takes.

A build without the key still succeeds: both build scripts switch the updater artifacts off
(`--config src-tauri/no-updater.conf.json`) and say so on stderr. That build installs and
runs like any other; it just can never be offered to an installed app as an update.

To make a new key pair (only if the old key is lost, see above):
`pnpm tauri signer generate --ci -p "" -w ~/.tauri/blunderbase-updater.key`, then put the
contents of the `.pub` file into `plugins.updater.pubkey` in `tauri.conf.json`.

### What a build leaves for the updater

| Platform | Files under `desktop/dist/` |
|---|---|
| macOS | `mac/Blunderbase_<version>_aarch64.app.tar.gz` and its `.sig`: the notarized, stapled `.app`, packed and signed by tauri after notarization, copied out under the `.dmg`'s name. `build-macos.sh` checks the staple with `xcrun stapler validate` first, because tauri does not |
| Windows | `windows/Blunderbase_<version>_x64-setup.exe.sig`, beside the installer: on Windows the installer itself is the update. The workflow uploads it in the same artifact, and `windows-ci.sh collect` warns when it is missing |

### What `make publish` uploads

Beside the two installers, `scripts/publish.sh` uploads the macOS archive as
`Blunderbase-<version>-macOS-arm64.app.tar.gz`, both `.sig` files, and `latest.json`: the
version, the changelog section as `notes`, `pub_date`, and a `darwin-aarch64` and a
`windows-x86_64` entry with the signature's contents and the URL of that asset on this
release. A platform whose build has no signature is left out of `latest.json`, with a
warning; with neither, no `latest.json` goes up and installed apps find nothing to update to
until a release that has one. `make publish DRY=1` prints the manifest it would upload.

Updates start with the first release that has the updater: a copy installed before that has
no updater and has to be replaced by hand once.
