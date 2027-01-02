# Analysing a game

## Move through the game

![A game on the board, with the title bar and the line about the game above it and the bar with the buttons under it](../assets/shots/game-controls.webp)

1. Back to your list.
2. About the game. **↗** opens it on Lichess or Chess.com, **‹ ›** go to the next one in your list.
3. Flip the board, hints on or off, type a move, [board settings](settings.md#set-up-the-board).
4. Where you are, in half-moves, and the evaluation.
5. [Annotate](#write-a-note), [retry your mistakes](#retry-your-mistakes),
   [practise](#practise-from-a-position). The rest is behind **⋯**, on a phone also
   **Practise…** and what is under 3.
6. Step through the moves: `←` `→`, or swipe left and right on a touch screen.
7. Jump to the previous or next mistake: `↑` `↓`. On a phone the **Eval** tab lists them.

Drag the line beside the board to share out the room; a double-click resets it. Where the right side gets
narrow, its panels take turns behind tabs. Folding in the menu on the left makes room too. The small arrow
at the end of a panel folds that panel away, and a click on what is left of it brings it back.

`Space` plays the engine's best move, `Enter` takes you back into the game.
[All shortcuts](settings.md#every-keyboard-shortcut)

## Read the game

![The right half of the game screen: Maia and the engine at the top, the moves beside the notes, and the graph at the bottom](../assets/shots/game-panels.webp){ width=666 }

1. [What a human would play](#what-a-human-would-play).
2. [The engine's lines](#engine-lines-and-the-preview), stored or live.
3. The moves. Click one to go there.
4. Your [notes](#write-a-note) and the [book](#the-book).
5. The [evaluation](#read-the-evaluation-graph) and the [time for each move](#see-how-long-each-move-took).

### What the badges mean

![The list of moves with a pinned line under move 11 and the engine's better line under the blunder on move 19](../assets/shots/game-moves.webp){ width=353 }

1. **Time** or **Eval** beside each move. **Copy PGN** (`C`), the icon next to it, copies the game with
   your notes, symbols and pinned lines; **⋯ › Copy PGN without notes** leaves them out.
2. A line you [pinned](#try-a-move-of-your-own).
3. What the engine would have played, under the mistake you are looking at.

`??` is a blunder, `?` a mistake, `?!` an inaccuracy. [Analysis](analysis.md#what-did-a-move-cost)
says when a move gets one. A [symbol](#symbols) you set yourself replaces it.

### Read the evaluation graph

![The evaluation graph, with an arrow to the tick at only mine](../assets/shots/game-graph.webp){ width=666 }

Click the curve to jump to that move. **only mine** hides your opponent's mistakes.

### See how long each move took

![A column for each move, White's upwards and Black's downwards](../assets/shots/game-move-time.webp){ width=666 }

**Move time** (`T`) shows how long each of you thought, if the game was played with a clock. The faint
line is the increment: a column below it gained time.

### The book

![The Book tab with the moves played from here, and an arrow to the choice of games](../assets/shots/game-book.webp){ width=608 }

**Book** (`B`) shows how games went on from here. At the arrow you choose whose: yours, the masters' or
those on Lichess. The last two need a [Lichess connection](explorer.md#connect-lichess).

## Ask the engine

### Engine lines and the preview

![The engine's lines, with Maia's moves beside them](../assets/shots/game-engine.webp){ width=666 }

1. Below are the lines from the stored analysis; how many it keeps is set in
   [Settings › Analysis](settings.md#how-much-work-does-a-pass-do). Switch on **Live**, and
   [an engine searches right now](#run-the-live-engine).
2. Point at a line to see it on the board. Here you choose how it is shown.
3. [A deeper look](#ask-for-a-deeper-look).

### Ask for a deeper look

![The Analyse game dialog, with the engine, the number of lines, the depth and the moves to cover](../assets/shots/game-analyse.webp){ width=652 }

**Analyse game…** (`A`) sends an engine over the game again, as deep as you like: one move, the rest
of the game or all of it. The new result replaces the old one for those moves, and your run goes ahead
of waiting imports.

You can pick any search engine set up under [Settings › Engines](../operate/engines.md#adding-an-engine).
The one with the [Analysis role](../operate/engines.md#the-two-roles) is suggested.

### Run the live engine

**Live** (`E`) lets an engine search the position in front of you until you switch it off again. Its lines
take the place of the stored ones, and nothing is saved.

It uses the engine with the [Analysis role](../operate/engines.md#the-two-roles) until you pick another
by clicking its name while it searches. You set engines up under
[Settings › Engines](../operate/engines.md#adding-an-engine). If you have none, Stockfish can run
[in your browser](../operate/engines.md#the-engine-in-your-browser).

### What a human would play

Maia shows which moves players of a certain rating would choose here, and how often. Switch the rating
in the panel's title; which ones are on offer is set in
[Settings › Analysis](settings.md#what-is-maia-asked). You only see this once Maia is
[set up and switched on](../operate/engines.md#maia).

### Read a game without the engine

**Hide engine** (`Shift+E`) hides every evaluation, so you can judge for yourself first. New games can
[arrive that way](settings.md#hide-the-engine-on-new-games).

## Try and practise

### Try a move of your own

Just play it on the board, or press `M` and type it; `Esc` returns to the game. **Pin this line** saves
your line with the game. Right-click a move in it to shorten or remove it.

To give a line side lines of its own, choose **⋯ › Open on Board**: it takes the game and your lines to the
[Board](board.md).

### Retry your mistakes

![A round of Retry mistakes, asking for a good move instead of 19.Nd5](../assets/shots/game-retry.webp){ width=666 }

1. **Blunders** skips the smaller mistakes.
2. **Notes** lets you write down why you went wrong as you go.
3. **Hint** circles the piece to move, **Show the answer** gives the move away.

**Retry mistakes** (`R`) takes you back to each of your mistakes to find a good move. Any good move
counts, not only the engine's favourite. The result is not stored.

### Practise from a position

![The Practise dialog, with your side, the opponent and its level](../assets/shots/game-practise.webp){ width=652 }

**Practise…** (`P`) lets you play the position out against an engine, or against
[Maia](../operate/engines.md#maia), which makes the mistakes people make. You choose the strength. The
evaluation is hidden while you play; `H` shows it. Pin the line if you want to keep it.

## Write a note

![The note box under the moves, and the Notes tab beside them](../assets/shots/game-note.webp)

1. [Symbols](#symbols) for the move.
2. The text. You see it again in every game that reaches this position, and under [Notes](notes.md).
3. Tags, to find it by later.
4. All notes in this game.

**Annotate** (`N`) opens the box for the move on the board. On a phone the button is called **Note**,
and the box is above the board. To send a note to somebody, see [Share a note](notes.md#share-a-note).

### Symbols

Click one or press `1` to `6`. The **+** beside them has more, and you can add your own. Unlike the text, a symbol
belongs to this game only.

### Arrows and circles

Drag with the right mouse button for an arrow, right-click for a circle. On a touch screen,
switch on **Draw** first.

### A note about the whole game

Use the first row of the **Notes** tab, or `Shift+N`.

## Where the game belongs

### Collections

**⋯ › Collections…** puts the game in a [collection](collections.md) or takes it out. A
game you take out stays out, even if the collection's rule would add it.

### The correspondence tree

For a finished [correspondence game](correspondence.md), **⋯ › Correspondence tree** shows the
analysis you did while playing it.
