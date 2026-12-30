# Correspondence

For games you are still playing, with days to think about each move. You enter the moves by hand, and
keep the lines you are considering in a tree that your engines work on. Switch it on under
[Settings › General › Features](settings.md#features).

Use it only for games where engines are allowed, such as on ICCF. Lichess and Chess.com forbid engine help
while a game is running.

## Your games

### The list

![The list: two games waiting for your move, one waiting for the opponent](../assets/shots/correspondence.webp)

1. Bring in a game that is [already under way](#start-a-game).
2. Start a new one.
3. How many [places for engines](#search-a-position) are taken, and how much memory paused engines hold.

**Your move** has the games waiting for you, the nearest deadline first. With a game open, `[` and `]`
go to the previous and next one.

### Start a game

**New game…** needs both names and which one is you. For **Import PGN…**, paste what the server exports
and the moves come with it.

### Enter the moves

Blunderbase is not connected to the server you play on:

- When a move arrives, enter it with **Opponent played…** and type the date your reply is due into the
  field at the top. Only the server knows it.
- When you have decided, select your move in the tree and press **Play this move**. It is recorded
  here and the deadline is cleared, but you still have to send it on the server.

The curved arrow takes the last move back. What you analysed after it stays in the tree.

### Finish a game

**Finish…** records the result, and the game is analysed and counted like any other. Its tree can no
longer be changed; you find it on the game's page under
[**⋯ › Correspondence tree**](game.md#the-correspondence-tree). Stop the game's searches yourself, or
they carry on.

## Work on a position

### The tree

![The tree of a game, with three candidate moves and their evaluations](../assets/shots/correspondence-tree.webp)

1. **Own** is what an engine says about the position itself.
2. **Backed** is what the lines below it lead to if both sides play their best move in your tree. It
   shows only when it differs: orange if the move turned out worse than it looked, green if better.
3. **⟳** means the number is out of date: not deep enough, or from a version of the engine you no longer
   have. **Refresh subtree…** has that branch looked at again, up to 50 positions at a time. What counts as
   deep enough is set in [Settings › Correspondence](settings.md#correspondence).
4. [**Expand…**](#tasks-and-expansion) has the engine add moves for you.

Play a move on the board to add it to the tree, and walk through it with the arrow keys. Right-click a
move for everything you can do with it. Evaluations are from White's side, as everywhere; **≠** means two
engines are more than half a pawn apart.

**Mark** gives a move your own verdict, from `!` to `✕` for excluded. Marks also decide where the
engines [spend their time](#tasks-and-expansion).

**Prune weak…** deletes the moves that are 1.5 pawns or more behind the best alternative, after asking.
The download icon exports the whole tree as PGN, with your comments, marks and the evaluations.

### Notes and the book

Under the board:

- **This position**: the comment belongs to the move and goes into the PGN, a [note](notes.md) to the
  position and shows up in every game that reaches it.
- **This game**: your plan, or what you know about your opponent.
- **Book**: what the masters or you have played here; a click puts the move in the tree. The masters
  need a [Lichess connection](explorer.md#connect-lichess).

## Put engines to work

There are two ways: a **search** keeps one engine on one position for as long as you like, a **task**
is a look of a minute or two, for many positions at once.

### Search a position

![The engine panel with three lines Stockfish found](../assets/shots/correspondence-search.webp){ width=557 }

1. **Search with…** starts an engine on the selected position, for an hour unless you choose otherwise.
2. If several engines have looked at a position, the tree shows the deepest result. **Pin** makes it show
   the engine you trust.

What a search finds is saved in the tree as it goes, so you can close the browser.

A search takes up one of the places your computer has for engines, and imported games wait while all
of them are taken. How many there are is set with
[**Runs at once**](../operate/runners.md#how-much-at-once). You add engines under
[Settings › Engines](../operate/engines.md#adding-an-engine); long searches do best with
[an engine of their own](../operate/engines.md#an-engine-for-correspondence) or on
[another computer](../operate/runners.md#remote-runners).

**Only the marked moves** makes the engine compare just the moves you pick in the dialog; the marks in
the tree have nothing to do with it. This result is not saved: read it while the search is running.

### Tasks and expansion

**Queue task…** has an engine look at one position. **Expand…** adds the best moves as new branches and
queues a task for each; with more **Stages** it goes on from those by itself, even with the browser
closed. It adds up: three moves wide and three stages deep is up to 39 positions.

Your marks steer an expansion:

- `✕` excluded: skipped, with everything after it.
- `?` bad: one stage at most.
- `!` good and `!?` interesting: one stage more, and one move more.

Tasks wait in the same queue as your imported games but go first, the game with the nearest deadline
before the others. **Clear the queue** under [Analysis](analysis.md#what-is-left-to-analyse) removes
them too. How deep a task looks is set in [Settings › Correspondence](settings.md#correspondence).

### Pause, stop and what survives

The results in the tree always stay. The difference is how quickly an engine gets going again:

- **Pause** frees the place but keeps the engine in memory. **Resume** carries on within seconds.
- **Stop** ends the search and frees the memory too. A new search starts from the beginning.
- After a restart of Blunderbase, running searches start again by themselves, but have to work their
  way back to the old depth.

### Running now

Every search and task in all your games, on the list page. Unlike in the tree, evaluations here are
from the side to move.

### Pause all

**Pause all**, beside the places for engines above the list, pauses every search in every game, and
**Resume all** starts them again. Tasks carry on; to hold those, pause the analysis queue in the bar at
the top.
