# Engines

Blunderbase needs an engine to analyse. **Stockfish** comes with the Docker image, and any other UCI
engine works too. **Maia**, which predicts human moves, is a separate download.

## Stockfish on first start

A new installation looks for Stockfish when it starts and sets it up by itself: on `PATH`, then at
`/usr/games/stockfish`, `/opt/homebrew/bin/stockfish` and `/usr/local/bin/stockfish`. In Docker it is
always found.

The desktop app does not bundle one. Install Stockfish, for example with Homebrew, and restart the app,
or [add it yourself](#adding-an-engine). An engine you remove does not come back.

## The Engines page

![The Engines page: the two roles at the top, the machines and the settings of one of them below](../assets/shots/engines.webp)

1. [Which engine does what](#the-two-roles).
2. Every [machine](runners.md) with its engines. Select one to change its settings on the right.
3. Add an engine [on another computer](runners.md#remote-runners).

These are the settings of an engine:

- **Name** is what the app calls the engine. The ID under it stays the same; the command line and
  `runner.yaml` use that.
- **Threads** and **Hash** are what one process of the engine takes, Hash in MB. How many processes run
  at once is [set on the machine](runners.md#how-much-at-once).
- **Enabled** switches the engine off without removing it.

If an engine cannot run, its pane says why.

## Adding an engine

Press **Add an engine** at the top of the page.

| Field | What goes in it |
|---|---|
| Path | A file, a command line with arguments, or a name on `PATH`. In Docker, a path inside the container |
| Name | Any name not taken yet. It also becomes the ID |
| Kind | **Normal engine**, or **Human moves (Maia)** while [Maia](#maia) is switched on |

The engine runs on the machine Blunderbase runs on. If nothing holds the matching role yet, it takes it.
Engines on other machines come in through a [remote runner](runners.md#remote-runners).

## The two roles

| Role | What it does |
|---|---|
| Analysis | Goes over every imported game, and is suggested wherever you pick an engine |
| Human moves | [Maia](#maia): says what a player at your level would have played |

You assign them under **What runs what**. **Nothing falls back:** if the chosen engine is switched off,
gone or on a machine that is not connected, the job does not run until you change that. Without a Maia
you only miss the human moves.

## Testing an engine

**Probe** next to the path starts the engine and shows its name, or the reason it did not start. It
tests what is in the field, even before you save. Press it again after upgrading the engine, so new
options appear.

Under **More settings** you find all **UCI options** and a **Test run** on a position of your choice.

## An engine for correspondence

A [correspondence search](../guide/correspondence.md) can run for days. Give it more **Threads** and as
much **Hash** as you can spare in **Search with…**; your imports keep the engine's own values, and the
next search on that engine opens with yours.

- Each search takes one of the machine's [**Runs at once**](runners.md#how-much-at-once) for as long as
  it runs. With all of them busy, imported games wait.
- A paused search keeps its memory until you [end it](../guide/correspondence.md#pause-end-and-what-survives).
  After a restart of Blunderbase the hash is gone, but the tree is not.
- Two searches on one graphics card slow each other down and may not fit its memory. One CPU engine
  and one GPU engine side by side work well.

If you have a second machine, let a [remote runner](runners.md#remote-runners) do the searches and
[quick looks](../guide/correspondence.md#quick-looks-and-expansion). Threads and Hash then come from its
`runner.yaml`.

## The engine in your browser

Without any engine, **Analyse game…** and **Live** offer **Set up browser engine**. Stockfish then runs in
this browser, about 15 MB, and only while Blunderbase is open in it. You can also install and remove it
under **This browser** on the Engines page. The desktop app does not have it: there you get a link to the
Stockfish download and the form to [add it](#adding-an-engine).

It needs HTTPS or `localhost`, and a proxy must leave
[two headers](deploy.md#settings-worth-knowing) alone.

## Maia

Maia answers with what a player of a certain rating would play, not with the best move. Blunderbase
does not ship it.

1. Install a Maia build and its weights on the machine that runs it. In Docker, mount them, for example
   with `./engines:/engines:ro` under `volumes:`.
2. Switch on **Maia** under [Settings › General › Features](../guide/settings.md#features). While it is off,
   this page shows nothing of Maia.
3. [Add it](#adding-an-engine) as **Human moves (Maia)**. The path is the whole command line, including
   the folder with the weights, so it loads nothing from the internet:

    ```
    /engines/maia3/bin/maia3-5m --use-uci-history --cache-dir /engines/maia3/models --local-files-only
    ```

4. Check that it holds the **Human moves** role.

Which ratings it is asked about is set in
[Settings › Analysis](../guide/settings.md#what-is-maia-asked).

## From the command line

```console
$ blunderbase engines add sf-local stockfish --option Threads=4 --role analysis
engine 'sf-local' Stockfish 18 registered: uci at stockfish
serves the analysis role
$ blunderbase engines list
$ blunderbase engines remove sf-local
```

These commands take the engine's ID. `--replace` updates an existing engine, for example after its path
changed. All flags: [Command line](cli.md#engines).

## Engines on another machine

A computer with cores to spare can do the work for this installation: see
[Remote runners](runners.md#remote-runners).
