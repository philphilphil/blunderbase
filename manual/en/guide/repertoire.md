# Repertoire

The [explorer](explorer.md) shows what you have played. The repertoire is where you write down what you
want to play, with a reason for each move. It is off at first: switch it on under
[Settings › General › Features](settings.md#features).

## Pick a colour

You have one repertoire for White and one for Black. Switch between them above the board.

## Add a line

Just play the moves on the board. Every new move is saved at once. If you added one by mistake,
[delete it](#shape-the-tree). A position you have prepared is recognised whatever the move order, so you
enter what follows only once.

## Comment on a move

Write under the board why you play the move. The comment is saved when you click away and belongs to the
repertoire only. Your [notes](notes.md) on the same position appear below it.

## Shape the tree

![The comment on the move 1…c6, with the two buttons below it](../assets/shots/repertoire-comment.webp){ width=608 }

1. Puts the selected move first, if you know several in a position.
2. Removes it with everything after it, except what another move order still leads to; there is no undo.

## From here

![The prepared replies to 1.e4, and below them the ones that are not prepared](../assets/shots/repertoire-from-here.webp){ width=620 }

1. Skips ahead to the next position with a choice.
2. Narrows the lower list only.

At the top are the moves you have prepared in the position on the board, with your results from real games
beside them. **No answer yet** marks a reply of your opponent's that you have no move against.

Below that are the moves from your games that are missing in your repertoire. **Played against you, not
prepared** shows your gaps. A click on such a move adds it.

## All lines

![The whole repertoire for White as a tree](../assets/shots/repertoire-lines.webp){ width=620 }

1. Search for a move (`Nf3`) or a word from a comment.
2. Shows every line that still needs a move of yours.

**transposes** at the end of a line means it goes on in another line that reaches the same position. In an
exported PGN such a line stops there too.

## Export and import

Both are in the **PGN** menu at the top and concern the colour you are looking at. **Export as PGN** saves
a file that other chess programs can open.

**Import from PGN…** replaces that colour's repertoire, comments included, and cannot be undone. Export the
old one first; the dialog offers it. The file may hold several games, which are merged into one tree, but
all of them have to begin at the normal starting position.
