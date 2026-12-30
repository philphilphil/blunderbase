# Board

## What is the Board?

A board to try things out on, without a game. Play moves for both sides, with an engine beside you if you
like. Your stored games are not changed.

There is only one Board, and it is the same in every browser you open. It is not stored: after a restart of
the server it is empty, so [save](#save-the-moment) what you want to keep.

## Set up a position

![The field for a FEN or a PGN, with an arrow to the button that opens it](../assets/shots/board-setup.webp){ width=421 }

**Set up…** takes a FEN or a PGN. From a PGN you get the main line only, without comments and variations.
**Reset** clears the board.

## Save the moment

**Save this moment…** writes a [note](notes.md) about the position. You then see it in every game that
reaches it.

## The Moves panel

Step through your moves with `←` and `→`. The Board keeps one line: if you go back and play something else,
the old moves after that point are gone.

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
