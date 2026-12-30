# Configuration

Every setting is an environment variable with a `BLUNDERBASE_` prefix. Set them in the
compose file's `environment:` block, in the shell that starts the process, or however your
supervisor does it.

A variable that is present but empty means *unset*: a commented-out line somebody
uncommented and left blank falls back to the default rather than refusing to start.

Not everything is a variable. The engine budgets, the classification thresholds, the Maia
rating, the automatic-sync interval and the Lichess connection are stored in the
database and edited in the app, because they are the ones you change as your play changes.
They take effect on the next thing you click, not on the next restart. See
[Analysis](../guide/analysis.md) and [Settings](../guide/settings.md).

## Paths

| Variable | Default | What it does |
|---|---|---|
| `BLUNDERBASE_ROOT` | The installation directory | What every relative path below is resolved against |
| `BLUNDERBASE_DATA_DIR` | `<root>/data` | The folder for the database and for temporary files while a download is prepared. `/data` in the Docker image |
| `BLUNDERBASE_DB_PATH` | `<data dir>/blunderbase.db` | The SQLite file. `/data/blunderbase.db` in the Docker image |
| `BLUNDERBASE_WEB_DIST` | `<root>/web/dist` | The built web app, served by the same process. A directory that is not there is simply not served |
| `BLUNDERBASE_MANUAL_DIR` | `<root>/manual-site` | This manual, served at `/manual` without a login so it matches the version that is running and works with no way out to the internet. A directory that is not there is simply not served |

## Runtime and access

| Variable | Default | What it does |
|---|---|---|
| `BLUNDERBASE_RUNTIME_MODE` | `server` | `server`, `desktop` or `demo`. `desktop` is the native shell's mode and needs `BLUNDERBASE_DESKTOP_TOKEN`. `demo` is the public, read-only mode: no password, no `/mcp`, every write answers `403 read_only`, and runners only with tokens the source library already had. Only ever for a database `blunderbase demo create` built |
| `BLUNDERBASE_DESKTOP_TOKEN` | empty | The per-launch secret the desktop shell authenticates its own window with. 64 lowercase hexadecimal characters, and required in `desktop` mode. The native application sets it; you do not |
| `BLUNDERBASE_CROSS_ORIGIN_ISOLATION` | `true` | Serve the page with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, which is what a browser wants before it gives a tab a `SharedArrayBuffer` — and without one an engine running in the browser is single-threaded. The cost is that every cross-origin subresource must opt in with `Cross-Origin-Resource-Policy` or be blocked; the build loads none. Turn it off behind a proxy that rewrites those headers, or for a page that has to load an asset from somewhere else |
| `BLUNDERBASE_COOKIE_SECURE` | unset | Whether the session cookie carries `Secure`. Unset, it does over HTTPS and on every host that is not loopback, so a sign-in over plain HTTP does not stick. `false` leaves the flag off over plain HTTP (a request over HTTPS still gets it), for an installation reached over plain HTTP on a private network — a LAN address, Tailscale, WireGuard — with no TLS in front; the password and the cookie then travel unencrypted, so never on anything the internet can reach. `true` always sets it. See [Signing in and sessions](install.md#signing-in-and-sessions) |

## Network

| Variable | Default | What it does |
|---|---|---|
| `BLUNDERBASE_HOST` | `127.0.0.1` | What `serve` binds. The Docker image starts with `0.0.0.0` |
| `BLUNDERBASE_PORT` | `8765` | The port `serve` binds, for the web app, the API and `/mcp` alike |
| `BLUNDERBASE_PUBLIC_URL` | empty | How this installation is reached from outside. Written into the `runner.yaml` the create-runner flow hands over and into the [extension for Claude](../guide/assistant.md); empty, that is the address in your browser. Also the address used in [link previews](../guide/notes.md#share-a-note). Set it to the proxy's URL. See [Deploy](deploy.md) |

## Analysis

| Variable | Default | What it does |
|---|---|---|
| `BLUNDERBASE_ANALYSIS_CONCURRENCY` | unset | Pins **Runs at once** — engine processes running at once, shared by every pass, search and board — from outside. Unset, the number is the setting in this machine's pane on Settings › Engines ([How much at once](runners.md#how-much-at-once)), which defaults to the machine's cores minus two. Set, that field is read-only. This caps CPU, not connections |
| `BLUNDERBASE_ANALYSIS_WORKERS` | `true` | Whether this process runs the analysis workers itself. Turn it off for an installation that drives the queue from `blunderbase analyze` on another schedule, and for the read-only demo |
| `BLUNDERBASE_ANALYSIS_POLL_SECONDS` | `1.0` | How long an idle worker waits before looking at the queue again |
| `BLUNDERBASE_AUTO_SYNC_POLL_SECONDS` | `60.0` | How often the scheduled import looks at the clock. The interval itself is an application setting, off by default, so this only decides how late a sync can be |

## The analysis board

The live, continuously updating board. See [Analysis](../guide/analysis.md).

| Variable | Default | What it does |
|---|---|---|
| `BLUNDERBASE_STREAM_SNAPSHOT_INTERVAL` | `0.5` | How often, in seconds, a running search publishes a new snapshot |
| `BLUNDERBASE_STREAM_IDLE_SECONDS` | `30.0` | How long a session survives with nobody listening before it frees its slot |
| `BLUNDERBASE_STREAM_MAX_SESSIONS` | `3` | Analysis boards at once. One per surface: the game board, the Board page and the companion application |

## Runners

These are read by the **server**, about the runners connected to it. The runner process
reads its own set, listed below. See [Remote runners](runners.md).

| Variable | Default | What it does |
|---|---|---|
| `BLUNDERBASE_RUNNER_HEARTBEAT_SECONDS` | `10.0` | How often the server pings a connected runner |
| `BLUNDERBASE_RUNNER_POLL_SECONDS` | `5.0` | How often a runner that has fallen back to HTTP comes back for work |
| `BLUNDERBASE_RUNNER_STALE_SWEEP_SECONDS` | `20.0` | How often the server sweeps for runs a runner abandoned |

Every one of these has a default, so an installation with no runners registered behaves
exactly as it did before runners existed.

## Read by the runner process

Set these where `blunderbase-runner` runs, not on the server. Each beats the same key in
`runner.yaml`.

| Variable | What it does |
|---|---|
| `BLUNDERBASE_RUNNER_CONFIG` | The `runner.yaml` to read when `--config` is not given |
| `BLUNDERBASE_RUNNER_SERVER` | The server URL to dial |
| `BLUNDERBASE_RUNNER_TOKEN` | The runner's token |
| `BLUNDERBASE_RUNNER_NAME` | The runner's name |
| `BLUNDERBASE_RUNNER_SLOTS` | The most engine jobs and analysis boards at once, whatever the app says; not set means no limit |

## Not ours

`FORWARDED_ALLOW_IPS` belongs to uvicorn, the server underneath. It decides which addresses
may be trusted for `X-Forwarded-For`, `X-Forwarded-Proto` and their siblings, and
defaults to `127.0.0.1`. Set it to your proxy's address as the container sees it — the
Docker network's gateway for a proxy on the host, the proxy's own address for one in
another container — so the app knows the request arrived over TLS and each visitor gets a
login limit of their own. If it is missing, the server's log names the address after you sign
in. Never `*`: that believes an address the client wrote itself.
See [Deploy](deploy.md#settings-worth-knowing).
