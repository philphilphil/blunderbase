# Games

All your games in one list. If it is still empty, start with [Library › Import](library.md#import).

## Filter the list

![The row of filters above the list, with colour and result set](../assets/shots/games-filters.webp)

1. The filters. You can combine them.
2. Clear them, make a [collection](collections.md#make-a-collection) of them or [save them](#save-a-filter).
3. [Search](#search-the-table).

**Mine** shows your own games. **Others** shows the ones that are not yours, such as
[model games](explorer.md#open-a-model-game); they count in no statistic. Two filters want to be typed in
a certain way:

- **Opening** takes an ECO code or the start of one: `B1` finds every Caro-Kann, B10 to B19.
- **Time control** takes an exact clock in seconds, spelled the way the site does. Ten minutes without
  increment is `600+0` on Lichess and `600` on Chess.com.

Choosing a [collection](collections.md) switches the list to **All**, so you see every game in it.

## Search the table

The search field (`/`) finds player names, openings and ECO codes. To look for a position, use the
[explorer](explorer.md).

## Save a filter

**Save filter…** puts the current filter in the sidebar under **Games**. It always shows the games that
match right now; for a set that stays as you made it, use a [collection](collections.md). To rename a
filter, remove it and save it again.

## Choose and arrange the columns

**Columns** shows, hides and reorders them. Your choice is stored with your library, so it is the same
on every computer.

## Sort and page

Click a column header to sort the whole list, not only the page you see. **Worst** is the most win
chance you gave away with one move, so sorting by it brings up your most expensive mistakes. **Notes**
finds the games you wrote something about.

## Read the list without the engine

**Hide engine** (`⇧E`) takes **Worst** and **Flags** out of the table. An eye in their place means that
this one game [arrived with its engine hidden](settings.md#hide-the-engine-on-new-games). Open it, or
tick several, and press **Show the engine**.

## Act on several games at once

![Two ticked games, and the commands below the table](../assets/shots/games-selection.webp)

Tick the games, and the commands appear below the table:

1. **Add to** puts them in a [collection](collections.md#add-games-by-hand) or takes them out.
2. **Queue analysis** gives them the [same analysis as an import](analysis.md#which-pass-does-a-game-get).
   To go deeper, open a game and use [Analyse…](game.md#ask-for-a-deeper-look)
3. **Delete…** [removes them](#delete-games).

In a narrow window the page buttons make room for these commands. They are back when you clear the
selection with ×.

## Delete games

A deleted game takes its analysis, its pinned lines and every note you wrote in it along, and there is
no undo. The next sync does not bring it back, unless you allow it under
[Library › Manage](library.md#manage).

## Share a filtered list

Filters, sorting and page are part of the address, so you can bookmark any list. The link only opens
for someone who can sign in to your Blunderbase.
