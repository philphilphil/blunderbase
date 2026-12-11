# Engines

Analysis needs an engine. Engines are rows in the database, not configuration files: you
give one a path, Blunderbase starts the binary, reads the options it declares, and keeps
the row. Nothing is read from a file at start-up and nothing needs a restart.

The Docker image ships **Stockfish** at `/usr/games/stockfish`; `stockfish` on `PATH`
reaches the same binary, and either spelling works in the path field. **Maia** is a separate
download in every case.

## Stockfish on first start

A new installation registers Stockfish by itself, so it analyses its first import without
a visit to this page. On its first start the server looks for `stockfish` on `PATH`
(`stockfish.exe` on Windows), then at `/usr/games/stockfish`, `/opt/homebrew/bin/stockfish`
and `/usr/local/bin/stockfish`. The first one it finds is added exactly as **Add an engine**
would add it — probed, with ID `stockfish`, no options set — and, being the first UCI
engine, it takes the Analysis role.

In the Docker image this always succeeds. The desktop app does not bundle Stockfish; it
finds one that is installed, for example with Homebrew. The look happens once:

- An installation that already has an engine, of any kind and on any machine, is left as
  it is.
- Once Stockfish has been registered, removing it is final: it does not come back at the
  next start.
- A Stockfish that is found but does not answer as an engine is named in the log and not
  tried again.
- When nothing is found, the log says so in one line, and the next start looks again — so
  installing Stockfish and restarting is enough.

Add by hand anything else: Maia, another engine, Stockfish with `Threads` and `Hash` of
your choosing (or set them in the `stockfish` engine's pane), or Stockfish at a path not on
that list.

## The Engines page

**Settings › Engines** is the one page for engines and the machines they run on: what is
installed, which engine does which job, and how much runs at once. **Add an engine** is the
button in the title bar.

*What runs what* is at the top and always in view: a picker each for **Analysis** and
**Human moves**, each with a line saying what the job is and naming the engine assigned to
it. When that engine cannot run, the picker turns orange and says so, with **See why on the
engine**, a link to the engine's pane, where the reason is written out.

Under it, headed *Machines and engines*, the page is split in two. On the left is a list: each machine is a heading row
with its engines as rows under it — the machine Blunderbase runs on, then, wherever remote
runners are available (everywhere but the desktop app), this browser and each remote
runner. A machine's row says how many runs are in progress on it (*2 running*) while there are any,
and nothing at rest; an engine's row shows the
job it holds, **Analysis** or **Human moves**, or *off* when it is switched off. On the
right is whatever is selected in the list. The machine Blunderbase runs on
is selected when you arrive; what its pane holds, and the panes of this browser and of a
runner, is in [Machines](runners.md#the-machine-panes).

An engine's row opens its pane, the engine's editor, headed with the machine it runs on as
a link to that machine's pane. An engine that cannot run says why in an orange line above
the editor: its binary or model is no longer at its path (the header then reads *Not found*
in place of *On*, whether or not the engine holds a job), it is switched off while a job is
assigned to it, or its runner is not connected. The **Enabled** switch turns the engine on and off; **Save
changes** keeps an edited name, path or option; **Remove engine…**, in red, asks before it
deletes the row, and only **Remove** in its place does. `Threads` and `Hash` are the
engine's own options, in its pane: they are what one *process* of the engine costs. On an
engine that runs where Blunderbase runs they are fields of their own under **Name** and
**Path** — the same values as in the option list under **More settings**, kept by the same
**Save changes**, and each usable once the probe has found the engine declares it. How many
processes a machine runs at once is the machine's, set in the machine's pane — the heading
row above the engine in the same list, and the line under the two fields links to it.

The pane's **Name** is what the engine is called on every screen — the rail, the pickers,
the roles, the analysis board, the correspondence panes — and you can change it on any
engine, one a runner advertises included. It is a label over the engine's **ID**, the name
it was added with or that its runner's `runner.yaml` gives it, and the ID never changes
here: it is the field's placeholder and is printed under it, and it is what `runner.yaml`
and the [command line](#from-the-command-line) go by. Empty the field and the engine is
shown by its ID again. Two engines cannot be shown by the same name.

## Adding an engine

**Add an engine**, in the title bar of the Engines page, opens its form in the right pane
and asks for three things; once the engine is added, the pane shows it. A path-based
engine always runs where Blunderbase runs: a [remote runner](runners.md)'s engines come
from its own yaml, and the engine in your browser is a one-press install in this browser's
pane.

| Field | What goes in it |
|---|---|
| Name | Yours to choose and unique. It becomes the engine's ID, and the name it is shown by until you give it another in its pane |
| Path | A file, a full command line with arguments, or a name on `PATH` |
| Kind | `uci` for a search engine, `maia` for a human-move model |

Blunderbase probes the binary before it saves the row, so a wrong path or an option the
engine does not declare is refused now rather than at analysis time. UCI options are edited
in the engine's pane, under **More settings**, and validated against what the binary
declared.

The first engine of a kind to be registered takes the roles it fits, so a fresh
installation works without a visit to the roles form. It never takes a role that is already
assigned.

## The two roles

| Role | What it runs |
|---|---|
| Analysis | The pass every imported game gets, and the engine **Analyse…** on a game and the correspondence pickers suggest |
| Human moves | Maia — what a player of your rating would have played |

A run you ask for with **Analyse…** can use any engine that is switched on and speaks UCI;
the role only decides which one the dialog opens on.

Assign them at the top of the Engines page. **Nothing falls back.** If the engine holding a role is
switched off, deleted, or on a machine that is not connected, that role does not run and
the app says which engine and why. No other engine quietly takes over.

An installation with no Maia degrades rather than fails: you lose the human-move
predictions, not the evaluation.

What each role costs and when it runs is [Analysis](../guide/analysis.md).

## Testing an engine

**Probe**, beside **Path** in an engine's pane, starts whatever is in the field and says
what answered: the engine's name and how many options it declares, or why it did not start.
It checks the path as typed, so you can try a new one before **Save changes**. Use it also
after the engine is upgraded: it re-reads the options the binary declares. A Maia model
loads its network first, so its probe takes a while.

The rest is under **More settings** in the pane.

- **UCI options** lists what the binary declares. The search field above the list narrows
  it by name, and **Only set** shows only the options this engine stores.
- **Test run** searches one position with this engine and shows what came back. Set the
  **Position**, **Nodes** and **Lines**; a Maia engine offers **Ratings** instead.

An engine a runner advertises is read-only here apart from its name, and its test run is
refused rather than starting whatever *this* host has at that path. Its truth is the
runner's own configuration file.

## Capacity

How many engine processes a machine runs at once is a fact about the machine, so it is set
in the machine's pane rather than an engine's: **Runs at once** for the machine Blunderbase
runs on, each remote runner's slots, and a budget line that weighs them against the cores
at the `Threads` the engines ask for. An engine's pane only sets what one process costs.
The whole of it is [How much at once](runners.md#how-much-at-once).

## An engine for correspondence

A correspondence search is not a queue job: it is one engine sitting on one position for
hours or days. It holds one of the processes **Runs at once** allows this machine
([How much at once](runners.md#how-much-at-once)) for as long as it runs — the same slots
the analysis passes use, so a search that runs for days is one slot the queue does without
until you pause or stop it. This machine's pane and the correspondence page's capacity strip
both count it, so the queue waiting behind a search is never a mystery. Give correspondence
**its own engine row** rather than the one your passes use: a row with `Threads` set high
and `Hash` set to as much memory as you can spare, and pick it in **Search with…** on the
position. Editing the options of an engine starts a fresh process, so the two rows never
fight over one.

Because any slot may be holding the correspondence engine, the budget line in this
machine's pane prices every slot at the heaviest engine switched on here while the mode is on: four
processes of a row with eight threads are thirty-two threads, and the line says when that
is more than the machine has. Set `Threads` on the correspondence row with that sum in
mind, or lower the cap.

Two things about memory are worth knowing before you set `Hash` to something large. A
**paused** search keeps its process, hash and all, so that resuming it costs seconds
instead of hours — the correspondence page's capacity strip says how many are parked and
what each is holding, and stopping one is what gives that memory back. And **a restart
loses every hash**: the searches come back, the evaluations in the tree come back, but each
engine starts again from the depth its last checkpoint recorded. Nothing about the tree is
lost either way; the whole of it is
[Correspondence](../guide/correspondence.md#pause-stop-and-what-survives).

A GPU engine is counted the same way and shares differently. Two Leela searches at once are
two `lc0` processes on one card, sharing its memory and its time, so each is slower than one
would be and a card that holds one network comfortably may not hold two. Nothing stops you —
a local engine carries no limit on how many copies of it run — but the setup that works is
one CPU engine and one GPU engine searching at once, each on its own hardware.

**Tasks are the other half of the mode, and they are ordinary queue work.** A task — a
bounded look at one position, and what an
[expansion](../guide/correspondence.md#tasks-and-expansion) is made of — is an
`AnalysisRun` like any other: it counts against **Runs at once** along with the analysis
passes and the searches, gives its slot back after a minute or two where a search
keeps it, and it runs on whichever host the queue hands it to, [remote runners](runners.md)
included. So the engine
picked for a task — in **Queue task…**, **Expand…** or **Refresh subtree…** — may live on a
runner, and where you have a runner that is where it belongs: the tasks go to the other
machine and this one keeps its cores for the searches and for the passes. Tasks sit in the middle of the queue, ahead of the pass every import gets
and behind a run somebody asked for with **Analyse…** and is waiting on, and among themselves the game with the
nearest deadline is worked first. **Clear the queue** on the Analysis page drops the tasks
still waiting along with everything else waiting, and each of their nodes says so.

The ideal is a machine of its own, and a [remote runner](runners.md) is how you get one:
tasks are queued to it like any run, and a search set on one of its engines runs over there
too, holding one of the runner's slots. Only a runner connected over polling, or a browser
tab, takes no search — its link carries queue work and nothing else — and the picker says
so. Give the runner the same care a local correspondence engine gets: a row in its
`runner.yaml` with `Threads` and `Hash` sized for one long search, and slots sized with
the searches counted in.

## The engine in your browser

When there is no engine at all, the game screen offers **Set up browser engine** in place
of the **Analyse…** dialog, and when you switch on continuous analysis. It installs this
browser as a runner, waits for its Stockfish to register and gives it the Analysis role if
that role is still empty. Continuous analysis then starts on its own; for a run, the
**Analyse…** dialog opens with the new engine picked, and nothing is queued until you press
**Analyse** in it. It never leaves the board.

A browser engine wants cross-origin isolation to run multi-threaded. Behind a proxy, that
is [`BLUNDERBASE_CROSS_ORIGIN_ISOLATION`](deploy.md#settings-worth-knowing).

## Maia

Maia is an lc0-style human-move model: it answers with what a player of a given rating
would actually play, not with what is best. It is deliberately not bundled, because it is a
Python package plus weights that are downloaded rather than packaged.

To use it:

1. Install a Maia build on the machine that will run it. In a container, mount it in.
2. Register it with **Kind** `maia` and, in the path field, the whole command line —
   including the weights directory, so it reads its cache and never goes to the network:

   ```
   /engines/maia3/bin/maia3-5m --use-uci-history --cache-dir /engines/maia3/models --local-files-only
   ```

3. Give it the **Human moves** role.

The rating Maia is asked at is a single application setting, **Settings › Analysis**, not a
per-engine one, so nothing ever asks about two different players. It is clamped to
1100–2600, and an engine that declares its own bounds narrows that further.

A Maia never drives the analysis board — it produces a move policy, not a search.

## From the command line

The same thing without a browser, for a headless machine or a script.

```console
$ blunderbase engines add sf-local stockfish --option Threads=4 --role analysis
engine 'sf-local' Stockfish 18 registered: uci at stockfish
serves the analysis role
$ blunderbase engines list
$ blunderbase engines remove sf-local
```

`add` probes the binary exactly as the page does. `--replace` updates the engine of that
name instead of refusing, which makes the command safe to re-run and is how you follow a
binary that moved. `--role` takes a role from whatever holds it; without it, only unassigned
roles are filled. An engine a runner advertises cannot be changed here.

The command line goes by each engine's ID, never by the name you gave it on the page:
`add`, `remove` and `--engine` take the ID, and `list` shows the page's name with the ID in
brackets beside it wherever the two differ.

Every flag is in [Command line](cli.md#engines).

## Engines on another machine

A machine with cores to spare can run engines for this installation without being a second
installation. See [Machines](runners.md).
