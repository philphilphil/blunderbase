# Repertoire

The repertoire is a place to keep what you intend to play, next to what you actually
played. It is two trees of openings, one for White and one for Black, built by playing the
moves on a board, with a comment on each move saying why. The [explorer](explorer.md) shows
the games you have played; the repertoire is what you mean to play, and the two are kept
apart. It has no drills and no training: it is a record you keep, not a course you take.

The repertoire is off until you switch it on under **Settings › General › Features**, see
[Features](settings.md#features). With it on, **Repertoire** sits in the sidebar right under
**Explorer**, the command palette offers it, and the position panel on the
[Board](board.md#what-you-know-here) gains a **Repertoire** section; with it off there is no
entry and the page sends you to Features. Switching it off deletes nothing.

## Pick a colour

The heading names the tree you are looking at, **White repertoire** or **Black
repertoire**, and the **white** / **black** switch beside it picks the other one. Switching
starts the new tree from the initial position, because a line in one tree is not a line in
the other. The board is turned to the colour of the tree; **Flip** turns it round.

## Add a line

Play a move on the board and it is saved as you go: there is no edit mode and no save
button. A move already in the tree just walks it. The moves the tree holds from the
position on the board are drawn as arrows, the main move strong and the others pale.

**Line** above the board is the path you are on; click a move in it to go back there. The
arrow buttons under the board, or `←` and `→`, step back and forward along it, and
**Reset** goes back to the start. Every position is a link, so the address bar and the back
button work as they do in the explorer. **Open in Explorer**, under the line, shows the same
position in the [explorer](explorer.md), for the same colour and the same games.

Leave the page and come back through the sidebar, and it opens on the colour and the line
you left, for as long as the tab stays open. Click **Repertoire** in the sidebar while you
are on the page to go back to the start.

A line you reached that the tree does not hold — from a link, or after a save failed — says
so above the move's box and offers **Add this line**.

## Comment on a move

The box under the board, **Repertoire comment on** the move, belongs to the move that led
to the position: write why you play it. It is part of the repertoire and nothing else: it is
not one of your [notes](notes.md), which are written on games and positions.
It saves when you click away, the word **saved** flashes, and `Esc` puts back what was there.
Emptying the box removes the comment. The comment then shows beside the move under
[From here](#from-here) and as a small speech-bubble mark under [All lines](#all-lines).

Notes you did write on the position on the board, in a game or anywhere else, appear
under the box as **Your notes on this position**, each with a link to where it was written.
A position counts as the same however it was reached. With no such notes, nothing is shown.

## Shape the tree

**Promote to main** makes the selected move the main one among its alternatives; the main
move is listed first on the right and is the strong arrow on the board. **Delete branch** removes
the selected move and every move after it, comments included: click it once and it turns
into **Confirm — delete branch**, click again to delete.

## From here

Beside the board is the repertoire of the colour on screen. The count beside its
heading is how many moves it holds, and the switch at the far end picks one of two views:
**From here** and **All lines**. Your choice is remembered in this browser.

**From here** is the view the page opens in. It lists only the moves that follow the
position on the board: **Your move here** when it is your turn, **Replies you have prepared
for** when it is the opponent's. The main move is first, in bold. Each row shows:

- **Comment**: the comment on the move, or the first comment that follows before the line
  branches again.
- **Lines**: how many lines of the repertoire run through the move.
- **Games** and **Score**: all your own games with this colour that went through the move,
  and how they ended. A dash means you have never played it.

A reply you prepared for but have not answered says **No answer yet** in its row.

Click a row to play the move. **Next fork** walks on for as long as only one move follows,
so a run of forced moves is one click; it stops where the repertoire branches or the line
ends.

Under those rows is what your games hold at this position and the repertoire does not:
**Played against you, not prepared** when it is the opponent's move, **You also played
here** when it is yours, each with its games and score. Click a row to play that move, which
adds it to the repertoire exactly as playing it on the board does. A move added by mistake
is removed with [Delete branch](#shape-the-tree).

The pickers under that heading choose which games this list counts: **Speed**, **Date** and,
once you have a collection, **Collection**. They are the
[explorer's own pickers](explorer.md#your-own-openings) and work the same way, so you can
look only at what was played against you in classical games this year. The prepared moves
above and their numbers stay as they are. The choice stays in the page's address and goes
along when you open the explorer from here.

## All lines

**All lines** is the whole repertoire as a tree, for looking a line up. A row starts only
where the repertoire branches: the moves from one fork to the next stand on one row, and
the alternatives at its end are indented under it. Click any move to go to it; a move with
a comment carries a small speech-bubble mark, and the comment shows when you hover over it.
The arrow before a row folds what branches off it, and **Fold all** / **Unfold all** does
the same for every fork.

The filters above the tree keep whole lines and can be combined:

- The text field finds a move (`Nf3`) or a word from a comment.
- **With comments** keeps the lines you wrote a comment on.
- **No answer yet** keeps the lines that stop on the opponent's move: a reply you entered
  without your own move against it.
- **From this position** keeps the lines that run through the position on the board.

The count beside the filters says how many lines are left.

## Export and import

The **PGN** menu in the top bar moves the repertoire of the colour on screen out to
a file and back.

**Export as PGN** downloads it as one PGN game: the main moves are the game's main line,
the alternatives are variations, and your comments are PGN comments. Any chess program that
reads variations can open it.

**Import from PGN…** asks for a file and then **replaces** the repertoire of that colour with
it. The moves are not added to what you have: every move and comment the colour held is
deleted, and there is no undo. Before anything happens a dialog names the file, says how
many moves will be deleted and offers **Export the current one first**; only **Delete and
replace** goes ahead. The other colour is not touched.

The file may hold one game with variations or many games, which are merged into one tree;
the first move found at a position becomes its main move. Engine evaluations and clock
times that other programs write into comments are left out. A file that cannot be read,
has an illegal move, starts from another position than the usual one or holds no moves is
refused, and the repertoire stays as it was.
