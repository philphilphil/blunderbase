# Install

Blunderbase is one process on one port. Everything — the page, the API, the event socket
and the MCP endpoint — is served from the same origin, so an installation is a
single container or a single application.

Pick one of three:

| You want | Use |
|---|---|
| A server you and your other devices reach over the network | [Docker](#docker) |
| One computer, no terminal, no container | [The desktop application](#the-desktop-application) |
| The same thing on a machine you develop on | [Docker](#docker), or run it from a source checkout |

## Docker

The image is `ghcr.io/philphilphil/blunderbase:latest`. It ships Stockfish and registers it
as the analysis engine on its first start, so a fresh installation analyses without anything
else being installed or set up ([Stockfish on first start](engines.md#stockfish-on-first-start)).

```bash
# A sample compose file: one service, one volume.
curl -O https://blunderbase.org/docker-compose.yml
docker compose up -d
```

Without compose:

```bash
docker run -d --name blunderbase -p 8765:8765 \
  -v blunderbase-data:/data \
  ghcr.io/philphilphil/blunderbase:latest
```

| Thing | Value |
|---|---|
| Port | `8765` inside the container |
| Volume | `/data` — the database, uploaded PGN files and any engine downloaded from the app |
| Database | `/data/blunderbase.db` |
| Start-up | The container migrates the database, then serves on `0.0.0.0:8765` |

On a machine other people can reach, bind the published port to loopback
(`"127.0.0.1:8765:8765"`) and put TLS in front of it. See [Deploy](deploy.md).

The compose file above is a sample. Every setting it can carry is in
[Configuration](configuration.md).

## The desktop application

macOS and Windows installers are on the
[latest release page](https://github.com/philphilphil/blunderbase/releases/latest). Each
file carries its version in the name: `Blunderbase-<version>-macOS-arm64.dmg` and
`Blunderbase-<version>-Windows-x64-setup.exe`.

The application bundles the web app and the backend. It needs no Python, no container and
no terminal, and it runs entirely on that computer. **Manual for this page**, in the Help menu,
opens this manual in a second window; links to other sites — lichess, chess.com, GitHub — open in your
browser.

| Platform | Notes |
|---|---|
| macOS | Apple silicon. The build is unsigned, so allow it in System Settings the first time |
| Windows | x64, an NSIS installer. Unsigned, so Windows shows a SmartScreen notice |

Where the library lives:

| Platform | Path |
|---|---|
| macOS | `~/Library/Application Support/app.blunderbase.desktop/blunderbase.db` |
| Windows | `%APPDATA%\app.blunderbase.desktop\blunderbase.db` |

The window opens at once on a start page in the app's colours, light or dark as you last
left it, and the app takes its place when the bundled backend is ready, usually within a few
seconds. If it does not come up, the start page says so. `desktop.log` sits beside the
database and is the first place to look then.

The desktop application ships no engine binary. A Stockfish already installed on the
machine — on `PATH`, or Homebrew's — is registered by itself on the first start
([Stockfish on first start](engines.md#stockfish-on-first-start)). Without one, add an engine
by hand, use the browser's WebAssembly build, or attach a
[remote runner](runners.md). See [Engines](engines.md).

It serves MCP too, at `http://127.0.0.1:<port>/mcp`, once the AI assistant is switched on
under **Settings › General › Features**: only while the app is open, and only to clients on the same
computer. The port normally stays the same from one launch to the
next and changes only if another program has taken it. Which assistants can reach it, and
what to do when the port changes, is
[Your AI assistant](../guide/coach.md#in-the-desktop-app); an assistant that runs on the
web needs a server or Docker installation.

### Updates

The application looks for a new release a few seconds after it opens, and again whenever
you choose **Check for Updates…** in the Blunderbase menu (on Windows, the Blunderbase menu
in the window's menu bar). Nothing is downloaded until you say so:

1. When a newer version exists, a dialog names it and the version you have. **Download and
   Install** fetches it; **Later** leaves it, and the application does not ask again until
   it next starts.
2. The download shows its progress on the Dock icon or the taskbar button. Its signature is
   checked before anything is installed.
3. **Restart Now** closes Blunderbase — its backend first, so analysis that is running goes
   back to the queue — installs the update and opens the new version. On Windows the
   installer shows a small progress window meanwhile. **Later** discards the download; the
   update is offered again at the next start.

A check at start-up that finds nothing, or cannot reach GitHub, stays silent and writes a
line to `desktop.log`. **Check for Updates…** always answers, with "You're up to date" or
the reason it could not check. Prereleases are never offered.

Updates start with the first version that has the updater. A copy installed before then
has to be replaced by hand once: download the newer installer and install it over the old
one.

## First run

Open the address the installation is on — `http://localhost:8765` for a default Docker
installation; the desktop application opens its own window.

**The first person to open a fresh installation chooses the password.** Until one is
chosen the app shows the setup screen instead of the login one, and every API call answers
`401 setup_required`. There is no registration and no second account: one owner, one
password.

The password must be at least eight characters. For MCP access, switch the AI assistant on
under **Settings › General › Features** and create a separate key under **Settings › AI / MCP**.

A fresh installation starts with correspondence and the AI assistant switched off; each is
one switch under **Settings › General › Features** ([Features](../guide/settings.md#features)).
Upgrading an installation that already holds games, accounts or MCP keys switches the
assistant on for it, so nothing it had goes away.

Then work through [Getting started](../guide/getting-started.md): check that Stockfish was
registered, connect an account, import.

A fresh installation runs a short guided tour the first time it is opened. **Show the tour
again** in the Help menu brings it back.

To set or reset the password without a browser:

```bash
blunderbase set-password
```

It asks twice and never echoes. In Docker, prefix it with
`docker exec -it blunderbase`.

## Signing in and sessions

Signing in sets an HTTP-only `blunderbase_session` cookie that slides over 30 days: every
request you make pushes the expiry out again. The cookie carries `Secure` on any host that
is not loopback, so an installation reached by name over plain HTTP will not keep you
signed in — put TLS in front of it.

The symptom is a sign-in that succeeds and a page that asks for the password again: the
browser drops a `Secure` cookie it received over `http://`. If the plain HTTP is on
purpose — a home server reached by its LAN address, or over Tailscale or WireGuard — set
[`BLUNDERBASE_COOKIE_SECURE=false`](configuration.md#runtime-and-access) and the cookie is
sent without the flag. The password and the session then cross that network unencrypted,
so this is for a network you trust and never for an address the internet can reach.

Five wrong passwords in a row pause password checks from that client address for five
seconds, and each further failure doubles that up to five minutes. Other addresses can
still sign in. Devices sharing a public address share the limit; five minutes without an
admitted attempt clears its history. Behind a reverse proxy, configure
[trusted proxy forwarding](deploy.md#settings-worth-knowing) so visitors are
identified by their own addresses.

Only hashes are stored, of the password and of the session tokens alike, so a copy of the
database is not a way in.

The desktop application authenticates its own window with a per-launch token and never asks
for a password.

## Changing the password

Settings › General › Account › **Change password**. It asks for the current one and the new one twice.

A password change signs every other browser out. MCP keys keep working.

## How an MCP client authenticates

`/mcp`, served by `serve` beside the web app, is the only way in, and it accepts one thing:
a key you minted under **Settings › AI / MCP**. There is no key in the environment and no
separate MCP process.

The owner’s password is not accepted. Mint a key per client on **AI / MCP**; it works
immediately, with no restart. Keys look like
`bb_mcp_…`, are stored as a SHA-256 hash, are shown exactly once, and are revoked
individually — deleting one signs out that client and nothing else. The list shows when
each key was last used.

MCP checks only keys, so failed MCP authentication never spends browser login attempts.

A key is accepted only while the AI assistant is switched on under **Settings ›
Features**. Switched off, a right key gets `403 assistant_disabled` and a wrong one the
usual `401`, and the **AI / MCP** page, where keys are minted, is gone. The switch is read on every request,
so it needs no restart.

Connecting a client is [Your AI assistant](../guide/coach.md).

## Upgrading

Docker:

```bash
docker compose pull
docker compose up -d
```

The container applies pending migrations on start-up, and a schema failure is the
container's exit code rather than a stack trace inside a running process. Take a
[backup](backup.md) first if the release notes mention one.

Desktop: the application offers each new release itself and installs it when you agree;
see [Updates](#updates). A copy from before the updater, or one you would rather update by
hand, takes the newer installer from the release page, installed over the old one. Either
way the library stays where it is.

Releases and their notes are at
[github.com/philphilphil/blunderbase/releases](https://github.com/philphilphil/blunderbase/releases).
