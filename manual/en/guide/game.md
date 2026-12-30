# Analysing a game

## Move through the game

![A game on the board, with the title bar and the line about the game above it and the rows of buttons around the board](../assets/shots/game-controls.webp)

1. Back to your list.
2. About the game. **↗** opens it on Lichess or Chess.com, **‹ ›** go to the next one in your list.
3. Flip the board, hints on or off, type a move, [board settings](settings.md#set-up-the-board).
4. Where you are, in half-moves, and the evaluation.
5. [Annotate](#write-a-note), [retry your mistakes](#retry-your-mistakes),
   [practise](#practise-from-a-position). The rest is behind **⋯**.
6. Step through the moves: `←` `→`.
7. Jump to the previous or next mistake: `↑` `↓`.

`Space` plays the engine's best move, `↵` takes you back into the game.
[All shortcuts](settings.md#every-keyboard-shortcut)

## What the badges mean

`??` is a blunder, `?` a mistake, `?!` an inaccuracy. [Analysis](analysis.md#what-did-a-move-cost)
says when a move gets one. A [symbol](#symbols) you set yourself replaces it.

**Copy PGN** (`C`) above the moves copies the game with your notes, symbols and pinned lines. To leave
them out, use **⋯ › Copy PGN without notes**.

## Read the evaluation graph

Click the curve to jump to that move. **only mine** hides your opponent's mistakes.

## See how long each move took

**Move time** (`T`) shows how long each of you thought, if the game was played with a clock. The faint
line is the increment: a column below it gained time.

## Engine lines and the preview

Point at a line to see it on the board. The picker with the eye sets how it is shown. These lines come
from the stored analysis; how many it keeps is set in
[Settings › Analysis](settings.md#how-much-work-does-a-pass-do).

## Ask for a deeper look

**Analyse…** (`A`) sends an engine over the game again, as deep as you like: one move, the rest
of the game or all of it. The new result replaces the old one for those moves, and your run goes ahead
of waiting imports.

You can pick any search engine set up under [Settings › Engines](../operate/engines.md#adding-an-engine).
The one with the [Analysis role](../operate/engines.md#the-two-roles) is suggested.

## Try a move of your own

Just play it on the board, or press `M` and type it; `Esc` returns to the game. **Pin this line** saves
your line with the game. Right-click a move in it to shorten or remove it.

## Retry your mistakes

**Retry mistakes** (`R`) takes you back to each of your mistakes to find something better. Any
good move counts, not only the engine's favourite: it may give away less than an inaccuracy does.

- **Blunders** at the top skips the smaller mistakes.
- **Hint** circles the piece to move, **Show the answer** gives the move away.
- **Notes** lets you write down why you went wrong as you go.

The result is not stored.

## Practise from a position

**Practise…** (`P`) lets you play the position out against an engine, or against
[Maia](../operate/engines.md#maia), which makes the mistakes people make. You choose the strength. The
evaluation is hidden while you play; `H` shows it. Pin the line if you want to keep it.

## Run the live engine

**Live** (`E`) starts an engine on the position in front of you and keeps searching until you press `E`
again. Nothing is stored.

It uses the engine with the [Analysis role](../operate/engines.md#the-two-roles) until you pick another
by clicking its name. You set engines up under
[Settings › Engines](../operate/engines.md#adding-an-engine). If you have none, Stockfish can run
[in your browser](../operate/engines.md#the-engine-in-your-browser).

## What a human would play

Maia shows which moves players of a certain rating would choose here, and how often. Switch the rating
in the panel's title; which ones are on offer is set in
[Settings › Analysis](settings.md#what-is-maia-asked). Maia has to be
[installed](../operate/engines.md#maia) first.

## Read a game without the engine

**Hide engine** (`⇧E`) hides every evaluation, so you can judge for yourself first. New games can
[arrive that way](settings.md#hide-the-engine-on-new-games).

## Write a note

**Annotate** (`N`) opens a text box for the move on the board. You see the note again in every
game that reaches this position, and all of them under [Notes](notes.md). To send one to somebody, see
[Share a note](notes.md#share-a-note).

### Symbols

Click one or press `1` to `6`. **+** has more, and you can add your own. Unlike the text, a symbol
belongs to this game only.

### Arrows and circles

Drag with the right mouse button for an arrow, right-click for a circle. On a phone, switch on
**Draw** first.

### A note about the whole game

Use the first row of the **Notes** tab, or `⇧N`.

## The book

**Book** (`B`) shows how games went on from here: yours, the masters' or those on Lichess. The last
two need a [Lichess connection](explorer.md#connect-lichess).

## Collections

**⋯ › Collections…** puts the game in a [collection](collections.md) or takes it out. A
game you take out stays out, even if the collection's rule would add it.

## The correspondence tree

For a finished [correspondence game](correspondence.md), **⋯ › Correspondence tree** shows the
analysis you did while playing it.
