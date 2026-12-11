# Blunderbase

Blunderbase is a personal chess database. It imports your games from
Lichess, Chess.com, FICS and PGN files, runs Stockfish over every one as it arrives, and
optionally asks Maia what a human of your rating would have played instead. Everything
lives in one SQLite file that you own: your games, the analysis, your notes, your saved
lines and your statistics.

The same library is readable three ways. The web app is the board, the games list, the
explorer and the statistics. Blunderbase includes no AI of its own, but it serves MCP, so
the assistant you already use in your editor or chat client can read the identical data and
answer from your games rather than from generalities. And
the whole thing is one process on one port, which is why a deployment is a single
container, a single desktop application, or a single command.

## Guide

For everyday use.

One chapter per entry in the app's sidebar, in the sidebar's order.

- [Getting started](guide/getting-started.md) — the first hour: connect an account, import,
  analyse.
- [Dashboard](guide/dashboard.md) — ratings, worst recent moments, recent games, the
  analysis queue, the trends.
- [Games](guide/games.md) — the filter bar, saved cuts, sorting and paging, acting on
  several games, deleting.
- [Analysing a game](guide/game.md) — the board, the evaluation graph, engine lines,
  variations and move classifications.
- [Collections](guide/collections.md) — the groups you keep, their records and rules, and
  putting games in and taking them out.
- [Explorer](guide/explorer.md) — your own opening tree, the Lichess reference databases
  and model games.
- [Repertoire](guide/repertoire.md) — the openings you mean to play, one tree per colour,
  with a comment on each move. Off until you switch it on.
- [Statistics](guide/stats.md) — what the numbers count and how to slice them.
- [Notes](guide/notes.md) — notes on positions, games and variations.
- [Board](guide/board.md) — an analysis board to play on or paste a FEN or PGN into, shared
  with your AI assistant.
- [Correspondence](guide/correspondence.md) — the games you are in the middle of: deadlines,
  the tree of candidate moves, finishing one. Off until you switch it on.
- [Library](guide/library.md) — importing from Lichess, Chess.com, FICS and PGN, syncing on
  a clock, exporting, backing up, resetting.
- [Analysis](guide/analysis.md) — coverage, the import pass and asking for more, Maia levels,
  what counts as a blunder.
- [Settings](guide/settings.md) — language, date format and theme; the switches
  for correspondence, the AI assistant and the repertoire; the engines and the
  machines they run on, written up in full under Operate; the engine passes and Maia
  levels; correspondence mode; the assistant's keys; the password; and the Hide engine switch, board preferences, the
  Help menu, the tour and the keyboard shortcuts.
- [Your AI assistant](guide/coach.md) — connecting an MCP client and what it can ask.
  Its page is Settings › AI / MCP, there once the assistant is switched on.

## Operate

For whoever runs the installation.

- [Install](operate/install.md) — Docker, the desktop applications, first run, signing in.
- [Deploy](operate/deploy.md) — reverse proxy and TLS, the public URL, read-only mode.
- [Engines](operate/engines.md) — Stockfish and Maia, the two roles, what a process costs.
- [Machines](operate/runners.md) — how much runs at once, and engines on another machine.
- [Configuration](operate/configuration.md) — every environment variable.
- [Command line](operate/cli.md) — every command and flag.
- [Backup and restore](operate/backup.md) — PGN export, database backups, restoring.

Blunderbase is free software under the AGPL-3.0-or-later. The source, the sample compose
files and the issue tracker are at
[github.com/philphilphil/blunderbase](https://github.com/philphilphil/blunderbase).
