# Analysis

## Why are there two engines?

**Stockfish** calculates and tells you the best move. **Maia** does not calculate: it says what players
of a certain rating would play here, and how often. Compare the two and you see which mistakes were easy
to make.

Stockfish usually comes set up. Maia is off until you [switch it on and download it](../operate/engines.md#maia).

## Which pass does a game get?

Every imported game is analysed by the engine with the
[Analysis role](../operate/engines.md#the-two-roles), as deep as
[Settings › Analysis](settings.md#how-much-work-does-a-pass-do) says. For more, open the game and press
[**Analyse game…**](game.md#ask-for-a-deeper-look).

An analysis you asked for counts more than the one from the import, whichever is newer; between two you
asked for, the newer one counts. If it covered only some of the moves, the others keep their old
evaluation, and your statistics do not change.

## What did a move cost?

Blunderbase compares your chance of winning before and after the move, in percentage points:

| Lost | Badge |
|---|---|
| 5 or more | `?!` inaccuracy |
| 10 or more | `?` mistake |
| 15 or more | `??` blunder |

You can change these in [Settings › Analysis](settings.md#how-much-work-does-a-pass-do). What went wrong
in your mistakes is sorted out under [Statistics](stats.md#what-kind-of-blunder).

## What is left to analyse?

![The Analysis page with its cards](../assets/shots/analysis.webp)

1. **Coverage** is how many of your games have been analysed.
2. **Backfill** analyses the games that have not been. Once a few runs have finished, the
   card estimates how long that takes.
3. **Fill missing levels** has Maia look at games again that lack a rating you chose in
   [Settings › Analysis](settings.md#what-is-maia-asked). It leaves the evaluations alone and is quick.
   It is there while Maia is switched on.
4. **Clear the queue** drops everything still waiting, including what you asked for yourself. Nothing
   already analysed is lost.
5. **Retry them all** tries the failed runs again.
