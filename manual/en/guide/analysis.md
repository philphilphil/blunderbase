# Analysis

## Why are there two engines?

|  | Stockfish | Maia |
|---|---|---|
| asks | what's best | what a human at the levels you pick would play |
| spends | on import, the node budget you set (500k by default); on a run you ask for, the seconds, depth or nodes you pick | one look, no search |
| gives | as many lines as the run keeps (2 by default, up to 5) | 5 moves per level, each with odds |
| lines? | yes | never |

Every number in that table is a setting, on [Settings › Analysis](settings.md#analysis): the
budget and lines under **Engine passes**, the levels under **Maia**. **Analysis** itself, in
the rail, is status only: what has been run over the library and what is left.

## Which pass does a game get?

Every game that arrives gets the import pass: the engine holding the **Analysis** role,
the node budget and the line count from **Settings › Analysis**, in the queue's own order.
Selected rows in **Games** get the same with **Queue analysis**.

When that is not enough, open the game and press **Analyse…** (or `A`). You pick the
engine, the lines, where each move stops — after so many seconds, at a depth or after so
many nodes — and whether to look at one move, from a move to the end, or the whole game;
the dialog is described under [Analysing a game](game.md#ask-for-a-deeper-look). A run you
ask for goes ahead of every import pass still waiting.

What a game is read from:

- A run you asked for beats the import pass, whichever finished later. Between two runs of
  the same kind, the newer one wins.
- A whole-game run answers for the whole game, statistics included. A run over part of a
  game answers for those moves only, and the rest is read from the pass under it.
- The badge in the bar across the top of the game says what ran: `d24 · 2 lines`,
  `10s · 2 lines`, `500k · 2 lines`. A run you asked for is coloured; the import pass is
  plain. The game's row in **Games** only says **Analysed**, coloured the same way when a
  run you asked for is among its runs.

A limit in seconds depends on the machine: ten seconds on a fast server and ten seconds in
a browser tab are not the same search. Depth and nodes mean the same wherever they run.

## What did a move cost?

Win% before the move minus win% after it. The default thresholds:

| Drop | Badge |
|---|---|
| 5 | `?!` inaccuracy |
| 10 | `?` mistake |
| 15 | `??` blunder |

The thresholds are set under **Settings › Analysis › Move classification**, see
[How much work does a pass do?](settings.md#how-much-work-does-a-pass-do)

Stats also sorts your mistakes and blunders by what went wrong, see
[What kind of blunder?](stats.md#what-kind-of-blunder)

## What is left to analyse?

**Analysis** says how much of the library an engine has been over and what
finishing it would cost. Three cards follow, each ending in a row with how many games it
would queue, the estimated time, and its button on the right; a button with nothing to do
is greyed, and pointing at it says why. **Backfill** queues the import pass over every game
that has no pass yet; a game that already has one is skipped. On a large library and a slow
server that is a long wait, which is what the estimate beside the button is for. **Fill
missing levels** does the same for Maia. A fill whose Maia does not answer is retried once
and then listed under **Failed runs**, and its levels still count as missing, so the next
fill asks again. **Clear the queue** empties it, and **Failed runs** lists what to retry,
with **Retry them all**; a retry runs again with the engine, limit, moves and lines it
failed with.

**Maia levels** lists each level you ask, one per line, with how many games carry it. Levels
the library still holds from an older setup are summed up in one line under it; press it to
see them. A *fill* pass adds levels to a game that already has an evaluation; which levels
are asked is set on [Settings › Analysis](settings.md#what-is-maia-asked).
