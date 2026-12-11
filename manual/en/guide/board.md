# Board

## What is the Board?

An analysis board that is always there. **Board** in the sidebar, after **Notes**, opens
it on the initial position, so you can just play: drag a piece and the move is made, with
the engine beside it. There is no game behind it and nothing you do on it changes a stored
game.

It is also the one board you share with your AI assistant, if you use one. The board is
kept on the server rather than in this tab, so what you play is what the assistant reads,
and what the assistant puts on it appears here as it does — see
[With the AI assistant](#with-the-ai-assistant). Without the assistant switched on, the
page is a plain analysis board and nothing on it mentions one.

The line above the board says what is on it: **Starting position**, a game and its ply, a
pasted PGN or an ad-hoc position, and how many moves have been played past it. **Flip**
turns the board round for you only.

## Set up a position

**Set up…** opens a box for a FEN or a PGN; paste either, and **Set up** (or `⌘↵`) puts it
on the board. A FEN is the position. A PGN is played through to its last move, and its
main line becomes the board's line, so you can step back through it — comments and side
lines are left out, because the board holds one line. Something that is neither, a PGN
with an illegal move in it, or a chess variant other than Chess960 is refused, and the box
says why under the text so you can fix it.

**Reset** takes everything off the board and goes back to the starting position.

## Save the moment

**Save this moment…** writes a note about the position on the board. The position is taken
on the server along with the game it is following and any line it has wandered into, so
the note is pinned to what was actually on the board and not to what this tab last
received. Write what is worth remembering and press **Save note**; it is then an ordinary
note — see [Notes](notes.md). On the untouched starting position there is nothing to save
yet: play a move or set something up first.

## Play on it

Drag a piece to move it; only legal moves are accepted. A pawn reaching the last rank asks
which piece it becomes — queen, rook, bishop or knight — and **Esc** or **Cancel** puts it
back. Right-dragging draws your own arrows and circles, as on the game screen.

## The Moves panel

**Moves** lists the board's line, numbered from wherever it started. The current move is
highlighted; moves after it are dimmer. Click any move to go to it.

The four buttons in the panel's head go to the start, take one move back, go one move
forward and go to the end; `Home`, `←`, `→` and `End` do the same, and `⇧←` / `⇧→` take
five moves at once. The keys are the game screen's: `F` flips the board, `E` starts and
stops the engine, `Space` plays the engine's move and `S` opens the board settings
([the whole list](settings.md#the-board)). A move taken back
stays in the list, so **forward** plays it again. Playing a different move from there
starts a new line and drops the old continuation — the board has one line, not a tree of
variations.

## The engine

Under **Moves** is the engine panel: switch it on and an engine analyses whatever is on
the board, following every move. It is the same live analysis as on the game screen —
see [Run the live engine](game.md#run-the-live-engine) for the engine picker and the
number of lines.

Point at a line and it is drawn on the board; the board goes back to its position when you
move away. The picker with the eye in the panel's title sets the form (**Arrows**,
**Overlay**, **Playthrough**, **Peek** or **Off**), and the gear at the end of the row above
the board, or `S`, opens the board settings with the rest under **Line preview**. Both are
the same settings as [on the game screen](game.md#engine-lines-and-the-preview). Click a move in a line and the board plays the line
up to that move. The rest of the line stays in **Moves** as the moves ahead, so the forward
arrow walks on through it. A preview is yours alone: only the click moves the board the
assistant reads.

## What you know here

Under the engine, **What you know here** shows what your library already holds on the
position on the board, and follows every move. A position counts as the same however it
was reached, so a different move order finds the same notes and games.

| Section | What it shows |
|---|---|
| **Notes** | Every [note](notes.md) you wrote on this position, newest first, each with a link to the note |
| **Your games** | How many of your games reached it and how you scored from there, the most recent ones with the move played next, and a link to the position in the [explorer](explorer.md). Model games you imported are counted on their own line |
| **Repertoire** | Whether the position is in your White or Black [repertoire](repertoire.md), and if so the moves you prepared from here and your comment on the move that led to it |

A section with nothing to show says so in one line. The **Repertoire** section is there
only while the repertoire is switched on under **Settings › General › Features** (see
[Features](settings.md#features)).

## With the AI assistant

With the **AI assistant** switched on under **Settings › General › Features** (see
[Features](settings.md#features)), the Board also shows what your assistant is doing on
it. Connecting a client in the first place is [AI assistant](coach.md).

Your assistant can put a stored game on the board, or a FEN, play moves, and draw arrows
and coloured squares. The sidebar entry and the line above the board say **on air**, with a
green dot, while the assistant is the one driving; your own moves end it. The title bar
says whether this page is hearing the board: **live** with a green dot, **connecting** in
amber, or **offline — retrying** in red. When your assistant has put up several positions,
**Prev** and **Next** step between them.

### The Coach panel

The panel headed **Coach** carries whatever your assistant writes with `annotate`, as it
types it. Nothing else writes there. While it holds a comment it sits at the top of the
column, above **Moves**; empty, it waits at the bottom.

### Game replay

When your assistant puts a stored game on the board, **Game replay** shows that game on a
small board of its own, to step through without moving the main one.

### The Session panel

**Session** names the game being followed, a pasted PGN or an ad-hoc position, the source
it came from, the ply and side to move, the last move, how many arrows and squares are
drawn, and whether the board has left the game it started from.
