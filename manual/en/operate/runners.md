# Machines

A machine is a computer that runs engines for you: the one Blunderbase runs on, your browser, or a
remote runner. You find them all under **Settings › Engines**, each with its [engines](engines.md).

## The machine panes

Select a machine in the list to see how busy it is and which engines it has.

- **This server or PC** is where Blunderbase runs. Here you set [how much runs at once](#how-much-at-once).
- **This browser** installs, starts, stops and removes the
  [browser engine](engines.md#the-engine-in-your-browser).
- For a **Remote runner** you change its name and how much runs at once with **Edit**, or
  [remove it](#revoking) with **Revoke…**.

The desktop app shows only **This computer**; it has no remote runners and no browser engine.

## How much at once

![The pane of a machine with 8 cores and two engines](../assets/shots/engines-machine.webp){ width=595 }

1. **Runs at once** is how many engine processes this machine may run at the same time: analysis, live
   engines and [correspondence searches](../guide/correspondence.md) together. Empty means its cores minus
   two.
2. That number multiplied by the `Threads` of your heaviest engine. If it warns that there are more threads
   than cores, lower the number or that engine's `Threads`.

A new number applies as soon as you save; what is running finishes first.

If the field is read-only, it is [set from outside](configuration.md#analysis) with
`BLUNDERBASE_ANALYSIS_CONCURRENCY`.

## Remote runners

A **runner** is a small program on another computer that does engine work for your Blunderbase. It
connects to your server by itself, so that computer needs no open port. Put
[HTTPS](deploy.md) in front of the server first: the runner sends its token with every connection.

## 1. Register the runner on the server

![The form for a new remote runner](../assets/shots/engines-runner.webp){ width=583 }

1. Any name.
2. How many engine jobs and analysis boards the runner may run at the same time, 1 to 64. You can change it
   later in the app, without restarting the runner.

Press **Remote runner** below the list of machines, or run this on the server:

```console
$ blunderbase runners create gpu-box --slots 8
```

Either way you get a finished `runner.yaml` with the token in it. **The token is shown only once.** If you
lose it, [revoke](#revoking) the runner and register a new one.

The address in the file is the one in your browser, or
[`BLUNDERBASE_PUBLIC_URL`](deploy.md#settings-worth-knowing) if that is set. The command line knows no
browser and needs that setting or `--server`.

## 2. Write `runner.yaml` on the other machine

Save the file there, readable only by the runner, and enter that machine's engines. Only `server`,
`token` and `name` are required, plus `name` and `path` for each engine. The other values below are the
defaults unless the comment says otherwise.

```yaml
server: https://blunderbase.example.com
token: bb_rnr_…
name: gpu-box                    # only a label

slots: 4                         # never more at once than this, whatever the app says; default no limit
verify_tls: true                 # check the server's certificate
log_level: info                  # debug, info, warning or error
poll_seconds: 5.0                # how often to ask for work when polling

reconnect:
  initial_seconds: 1.0           # wait before the first retry, then longer each time
  max_seconds: 60.0              # longest wait
  websocket_failures: 3          # failed connections before it switches to polling
  retry_websocket_seconds: 60.0  # while polling, how often to try the socket again

engines:
  - name: sf-remote              # not used by any other engine in your Blunderbase
    path: /usr/games/stockfish   # on this machine: a file or a whole command line
    kind: uci                    # uci or maia
    options:                     # UCI options, none by default
      Threads: 8
      Hash: 4096
    streams: true                # may run live; a Maia never does
    instances: 2                 # most processes at once; default one for every job

  - name: maia3
    path: /engines/maia3-5m.pt   # the downloaded model
    kind: maia
```

Set `instances: 1` for an engine that uses a graphics card, or every job starts its own copy. A key the
runner does not know stops it with an error that names the key.

Server, token, name and `slots` can also come from
[environment variables](configuration.md#read-by-the-runner-process), which override the file.

## 3. Start it

```console
$ blunderbase-runner --config runner.yaml --check
$ blunderbase-runner --config runner.yaml
```

`--check` starts every engine once, connects and prints which ones the server accepted. Do not run it
regularly: a running runner with the same token loses its connection and stays away for a minute.

Then give the new engines their [roles](engines.md#the-two-roles) in the app.

## As a container

The runner is in the same image as the server. Put
[`docker-compose.runner.yml`](https://github.com/philphilphil/blunderbase/blob/main/docker/docker-compose.runner.yml)
and your `runner.yaml` in one folder and start it:

```console
$ BLUNDERBASE_RUNNER_TOKEN=bb_rnr_… docker compose -f docker-compose.runner.yml up -d
```

Stockfish is included at `/usr/games/stockfish`. For Maia, put [the model](engines.md#maia-on-another-machine)
in `./engines` and uncomment that volume; its files are then under `/opt/engines`.

## Watching it work

**Settings › Engines** shows whether a runner is connected and what it is doing. On the server,
`blunderbase runners list` prints the same, with the work waiting for each runner.

## When it does not connect

The log says why. If the runner stopped, its exit code helps too: `1` is a wrong configuration, engine path or
token, `2` a runner whose version does not fit the server.

| In the log | What to do |
|---|---|
| "… is required" | Add the missing value to `runner.yaml` or the environment |
| "engine … cannot be started" | Correct its `path` on that machine |
| `unauthorized` or `4401` | The token is wrong; register a new runner |
| `revoked` or `4403` | The runner was revoked; register a new one |
| "… redirects to …" | Enter the address it names as `server` in `runner.yaml` |
| `4409` | You ran `--check`, or a second runner uses the same token. Register one for each machine |
| `proto_mismatch` or `4426` | Update the runner to the server's version |
| `rate_limited` or `4429` | Too many attempts with a wrong token. Correct it and wait a minute |
| "falling back to polling" | It still works, but without live engines. If it stays that way, check that your [proxy](deploy.md) lets WebSockets through |

Update runners together with the server. An old one may leave some jobs waiting.

## Revoking

**Revoke…** in the runner's pane, or on the server:

```console
$ blunderbase runners revoke gpu-box
```

The token stops working and the runner's engines disappear from Blunderbase. Unfinished work goes back
to the queue.

## One run, one machine

An analysis with human moves needs the search engine and [Maia](engines.md#maia) on the same machine. If
yours are on different ones, new games are analysed without human moves, and **Analyse** is refused if
it includes them. [Put a Maia next to the engine](engines.md#maia-on-another-machine)
and give it the **Human moves** role, or leave that role empty.
