# Board

## What is the Board?

A board to try things out on, without a game. Play moves for both sides, with an engine beside you if you
like. Your stored games are not changed.

There is only one Board, and it is the same in every browser you open. It is not stored: after a restart of
the server it is empty, so [save as a note](#save-as-a-note) or [copy](#the-moves-panel) what you want to keep.

## Set up a position

![The field for a FEN or a PGN, with an arrow to the button that opens it](../assets/shots/board-setup.webp){ width=422 }

**Set up…** takes a FEN or a PGN. From a PGN you get the main line and the side lines, but not the comments.
**Reset** clears the board.

**Open on Board** brings a [game](game.md#try-a-move-of-your-own), a line from the [explorer](explorer.md) or a
[note](notes.md#the-notes-page) here. If something is on the Board that is not saved, you are asked first and can save
it as a note.

## Annotate a position

**Annotate** (`N`) opens the box under the moves for the position on the board, as [in a game](game.md#write-a-note).
It saves by itself. While one of your games is on the Board you also have the symbols there, and everything you
note shows in that game too.

## Save as a note

**Save** puts the whole Board away in one [note](notes.md). You then see it in every game that reaches it.
The note keeps the whole Board, side lines included: **Open the saved Board** on the note brings it back.
Your moves are already in the box, unless one of your games is on the Board: then they are kept with the game.

If you change the lines afterwards, **Update** saves them in the same note. Its text stays as it is.

## The panels beside the Board

![The panels beside the Board, with four numbered markers](../assets/shots/board-panels.webp){ width=750 }

1. The [engine](#the-engine)
2. The [moves](#the-moves-panel), main line as a table
3. A side line, under the move it replaces. Its own side lines are indented below it.
4. Your [notes, games and repertoire](#what-you-know-here)

Drag the line beside the board to make the board bigger or smaller; a double-click resets it. Where the
right side gets narrow, the panels share one place, with a tab for each.

## The Moves panel

Step through your moves with `←` and `→`. If you go back and play something else, that becomes a side line,
and a click on any move takes you there. Right-click a move, or hold it on a phone, to make its line the main
line or to remove it.

**Copy PGN** (`C`), the icon at the top, copies all of it, side lines included.

## The engine

Switch it on with **Live** or `E`. It works like the [live engine in a game](game.md#run-the-live-engine) and uses
the same engines, which you set up under [Settings › Engines](../operate/engines.md#adding-an-engine). `Space`
plays its best move, and a click on a move in one of its lines plays the line up to there.

## Notes, games and repertoire { #what-you-know-here }

**Notes** lists what you wrote on any move on the Board; a click goes there. The other tabs are about the position
on the board, whatever the move order: your games with the result and the next move, and your prepared moves if the
[repertoire](repertoire.md) is switched on.

## With the AI assistant

Once you have [connected your assistant](assistant.md), you share this Board. It sees what you play, and it can put
up a game or a position, play moves and draw arrows. While it does, you see **on air**.

**Assistant** above the board opens what it writes to you, below the moves. New words open it by themselves.
If it puts up several positions, the arrows there take you from one to the next.
