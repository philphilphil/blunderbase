# Install

Use [Docker](#docker) if you want to reach Blunderbase from several devices, or the
[desktop application](#the-desktop-application) if one computer is enough.

## Docker

```bash
curl -O https://blunderbase.org/docker-compose.yml
docker compose up -d
```

Or without compose:

```bash
docker run -d --name blunderbase -p 8765:8765 \
  -v blunderbase-data:/data \
  ghcr.io/philphilphil/blunderbase:latest
```

Then open `http://localhost:8765`. Stockfish is included and
[set up already](engines.md#stockfish-on-first-start). Your data is in the volume `blunderbase-data`, the
database at `/data/blunderbase.db`.

If other people can reach the machine, publish the port as `"127.0.0.1:8765:8765"` and put
[a proxy with HTTPS](deploy.md) in front. Everything you can set is under
[Configuration](configuration.md).

## The desktop application

Download the installer from the
[latest release](https://github.com/philphilphil/blunderbase/releases/latest):

- **macOS**, Apple silicon only: `Blunderbase-<version>-macOS-arm64.dmg`
- **Windows**, x64: `Blunderbase-<version>-Windows-x64-setup.exe`. It is not signed, so Windows shows a
  SmartScreen warning.

It needs no password and no server. Stockfish is not included: install it, for example with Homebrew, and
the app [finds it at the next start](engines.md#stockfish-on-first-start), or
[add it yourself](engines.md#adding-an-engine).

Your library is in this file. If the app does not start, look into `desktop.log` next to it.

| | |
|---|---|
| macOS | `~/Library/Application Support/app.blunderbase.desktop/blunderbase.db` |
| Windows | `%APPDATA%\app.blunderbase.desktop\blunderbase.db` |

An AI assistant can connect [only from the same computer](../guide/assistant.md#in-the-desktop-app), while
the app is open.

### Updates

The app looks for a new version when it starts and asks before it downloads and before it restarts.
**Check for Updates…** in the Blunderbase menu does it right away. Analysis that is running goes back to
the queue.

## First run

**Whoever opens a new installation first chooses the password**, so do that right after installing. It
needs at least eight characters. There is one owner and one password, no further accounts.

[Getting started](../guide/getting-started.md) takes you from there to your first games. Correspondence
and the AI assistant are off at first; switch them on under
[**Settings › General › Features**](../guide/settings.md#features).

If you forget the password, set a new one on the server:

```bash
docker exec -it blunderbase blunderbase set-password
```

Without Docker it is just `blunderbase set-password`.

## Signing in and sessions

You stay signed in for 30 days after your last visit.

If the page asks for the password again right after you signed in, you are using plain HTTP. Put
[HTTPS](deploy.md) in front. For a home network, Tailscale or WireGuard you can set
[`BLUNDERBASE_COOKIE_SECURE=false`](configuration.md#runtime-and-access) instead. Password and session
then travel unencrypted, so **never do this for an address the internet can reach**.

After five wrong passwords, sign-in from that address pauses for five seconds, then longer each time, up
to five minutes. Behind a proxy, set [`FORWARDED_ALLOW_IPS`](deploy.md#settings-worth-knowing), or all
visitors share that limit; the server's log says what to set.

## Changing the password

**Settings › General › Account › Change password**. All other browsers are signed out; MCP keys keep
working.

## How an MCP client authenticates

With a key you create under **Settings › AI / MCP**, one for each client. Your password does not work
there. **A key is shown only once**; Blunderbase stores just a hash of it. Revoking one affects only that
client, and switching the AI assistant off blocks them all.

[Your AI assistant](../guide/assistant.md) shows how to connect a client.

## Upgrading

Read the [release notes](https://github.com/philphilphil/blunderbase/releases) and make a
[backup](backup.md). Then, with Docker:

```bash
docker compose pull
docker compose up -d
```

The database is upgraded at the start. The desktop app [updates itself](#updates); you can also install a
newer version over the old one, and your library stays.
