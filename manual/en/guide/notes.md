# Notes

## What does a note stick to?

To a position. Write a note with `N` in a game, and you see it again in every game that reaches the same
position, whatever the move order. Only a [symbol](game.md#symbols) and a
[note about the whole game](game.md#a-note-about-the-whole-game) belong to that one game and are deleted with
it. A note on a position stays when you delete the game.

## Where do they show up?

In your games, in the [explorer](explorer.md) and on the [Board](board.md), whenever the position comes up. A
game marks the moves that have a note.

## The notes page

![Four notes with their boards, tags and links](../assets/shots/notes.webp)

1. Three ways to show them.
2. Search the notes. The page shows only the newest 120; this and the filters get you to older ones.
3. Change the text and the tags.
4. Open the game the note was written in.
5. See the position in the [explorer](explorer.md).

**Open on Board** puts the position on the [Board](board.md). A note you saved there brings back the whole
Board, with every side line.

Your assistant's notes are here too. Click a tag to see only notes with that tag.

## Share a note

Switch on **Note sharing** under [Settings › General › Features](settings.md#features), and notes get a link
icon on this page and in a game. To open the link, somebody needs your password. The desktop app has no links.

### Link previews

If you also switch on **Link previews**, anyone with the link can read the note, without a password. Chat apps
show it with the board. People see the note, its move and the position, but not who played, and nothing else
from your library.

- They always see the current text, so later changes too.
- To take back a single link, you have to delete the note. Switching **Link previews** off blocks all links
  until you switch it on again.
- A chat app may keep a preview it has already loaded.
- Your server has to be reachable from the internet. Behind a proxy, set
  [`BLUNDERBASE_PUBLIC_URL`](../operate/deploy.md#settings-worth-knowing).

## Export notes

**Export** saves all notes that match your filters: as **Markdown** to read, or as **PGN** for another chess
program.
