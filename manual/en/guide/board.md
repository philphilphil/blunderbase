# Board

## What is the Board?

A board to try things out on, without a game. Play moves for both sides, with an engine beside you if you
like. Your stored games are not changed.

There is only one Board, and it is the same in every browser you open. It is not stored: after a restart of
the server it is empty, so [save as a note](#save-as-a-note) or [copy](#the-moves-panel) what you want to keep.

## Set up a position

![The field for a FEN or a PGN, with an arrow to the button that opens it](../assets/shots/board-setup.webp){ width=421 }

**Set up…** takes a FEN or a PGN. From a PGN you get the main line and the side lines, but not the comments.
**Reset** clears the board.

## Save as a note

**Save as note…** writes a [note](notes.md) about the position. You then see it in every game that reaches it.
Your moves are already in the box, unless one of your games is on the Board: then they are kept with the game.

## The Moves panel

Step through your moves with `←` and `→`. If you go back and play something else, that becomes a side line
under the move it replaces, and a click on any move takes you there. To remove a line, right-click one of its
moves; on a phone, hold it.

**Copy PGN** (`C`), the icon at the top, copies all of it, side lines included.

## The engine

Switch it on with `E`. It works like the [live engine in a game](game.md#run-the-live-engine) and uses the
same engines, which you set up under [Settings › Engines](../operate/engines.md#adding-an-engine). `Space`
plays its best move, and a click on a move in one of its lines plays the line up to there.

## What you know here

Everything you already have on this position, whatever the move order: your notes, your games with the result
and the next move, and your prepared moves if the [repertoire](repertoire.md) is switched on.

## With the AI assistant

Once you have [connected your assistant](coach.md), you share this Board. It sees what you play, and it can put
up a game or a position, play moves and draw arrows. While it does, you see **on air**.

What it writes to you appears under **Coach**. That is always your own assistant; Blunderbase itself says
nothing there. If it puts up one of your games, you can step through it under **Game replay** without changing
the Board.
