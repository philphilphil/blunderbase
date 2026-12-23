# Statistics

**Stats** is one page: five numbers with a chart under them, then six small cards on where
your blunders come from.

## Which games are counted?

Your own games. Games marked as not yours count in nothing. **Score**, **Rating** and
**Games** count every one of them; everything about blunders counts only the games an engine
has been over, and **Games** says how many those are. If the page looks thin, check
**Analysis**.

## Narrow the window

The row at the top decides what every number on the page counts. **Window** (all time, a
year, 90 days or 30 days) and **Colour** (both, white or black) are one choice each. The
**Speed** picker reads **Speed: All** until you narrow it; click it for a checkbox per speed,
and it names the ones left on (**Speed: Blitz, Rapid**). The last speed cannot be turned off,
and the **×** beside a narrowed picker puts every speed back. A game with no date, such as a
PGN whose `Date` is `????.??.??`, counts under all time and in no shorter window.

These choices stay in the page's address, so a bookmark or the browser's Back button brings
the page back as you had it.

At the end of the row, the **vs previous window** switch puts the change since the equally
long window before this one beside the five numbers and the rows of the first four cards.
Green is better, red is worse, grey is neither. All time has nothing before it, so there the
switch is off and greyed.

The **Collection** picker appears once you have made a [collection](collections.md). It
reads **Collection: All games** unless you pick one; then every number on the page is over
your games in that collection alone, which is how a league season gets statistics of its own.
A reference game you put in a collection by hand counts here no more than anywhere else in
Stats. The **Stats** link on a collection's card
([Collections](collections.md#open-a-collections-games)) opens the page with it already
picked. Without a collection picked, a
collection's games count here like every other game: a collection narrows Stats, it never
takes games out of it.

## Five numbers and their chart

Press a number and the chart draws it.

| Number | What it is | On the chart |
|---|---|---|
| **Blunders per 100 moves** | blunders (`??`) for every hundred moves you played | dashed: your average over the window |
| **Hung pieces per game** | hung pieces in an analysed game, mistakes (`?`) included | dashed: your average over the window |
| **Score** | the share of the points you took, a draw counting half | dashed: 50% |
| **Rating** | your latest rating at the speed you played most | a line per speed, on the site you played most |
| **Games** | the games in the window | a column per week, month or year |

The chart has a point per week while your games span up to half a year, per month up to three
years, and per year beyond that. The line breaks where nothing was analysed. Point at the
chart for a date's number and how many games are behind it.

The rating a game carries is the one you had when it ended. Lichess and chess.com both say
what a game did to your rating, and a PGN that carries `WhiteRatingDiff` tags does too, so
each point on a rating line already includes the results up to then. A casual game, or a
PGN without those tags, keeps the rating you brought to it. Rated games that belong to none
of your accounts, such as ICCF games or an imported PGN, get lines of their own under ICCF,
PGN or OTB.

## Where the blunders come from

| Card | Shows |
|---|---|
| **By kind** | what went wrong, as a share of all blunders ([below](#what-kind-of-blunder)) |
| **By phase** | opening (moves 1–12), middlegame, endgame |
| **By clock left** | how much time you had when you moved |
| **By piece moved** | the piece you blundered with |
| **By speed** | games, results, score and blunders per game at each speed |
| **By time of day** | blunders per game by the hour a game was played, in UTC |

Phase, clock and piece are in blunders per 100 moves, so a piece does not look bad only
because you move it often. The mark through the bars is your average, and the grey number at
the end of a row is how many blunders it stands for.

Red marks the worst row or hour, and only when it is more than a tenth above your average.
Faint rows have fewer than 200 moves behind them, faint hours fewer than 10 analysed games:
too few to say much, so they are never the red one.

## Open the blunders behind a row

Click a row in the first four cards and the blunders it counts open as a list: click
**Hung piece** with 66 at its end and you get those 66, under the filters you had set. Games
whose engine is still hidden are in it too, because the row counted them.

Each line is one blunder, with the move you played, the win percentage it gave away, the
better move, the opponent and the date. The board beside the list shows the selected one:
your move is framed in red, the better move is a blue arrow. Click a line or use `↑` and `↓`
to select it. **Open game**, `Enter` or a double click opens the game at that move. There
`[` and `]` go to the previous and next blunder in the list, and **Hung piece** in the title
bar leads back to it.

**Worst** puts the most costly blunder first, **Newest** the latest game. A long list has
pages of 50. While the engine is hidden (`⇧E`) the list stays empty.

A row in **By speed** opens [Games](games.md) at that speed instead, with the same dates,
colour and collection. That list goes by whole days, so it can hold a few games more than the
row counts. **By time of day** cannot be clicked.

## What kind of blunder?

**By kind** sorts your mistakes (`?`) and blunders (`??`) by what went wrong. The bars and the
numbers beside them are blunders only; point at a row for its mistakes and for what such a
move cost on average.

| Kind | What it counts |
|---|---|
| **Hung piece** | the material is gone at once, within the first move or two of the reply, or you allowed a mate in one |
| **Ran into a tactic** | you lose the material a few moves later, or you allowed a longer forced mate |
| **Missed chance** | you passed up a win of material or a forced mate, or gave away most of a clear lead without ending up worse |
| **Positional** | none of the above: the position just got worse |

Material counts as usual: pawn 1, knight and bishop 3, rook 5, queen 9. A hung piece or a
tactic means losing at least three points, and at least two more than with the engine's move.
A piece you fail to take back counts too. A lost pawn or exchange is not enough, so it can
show up as positional. Where two kinds fit, the one higher in the table wins.

The kinds are read from the engine lines already stored with your games, so they cost no
extra analysis. That has limits:

- Only mistakes and blunders get a kind. A piece dropped in a position that was already
  lost, or that stays completely winning, barely moves the win percentage and is not counted.
- A move with no stored reply, usually the last of a game, has no kind, so the
  shares can add up to less than 100%. Point at **share of blunders** to see how many that
  leaves out.
- The lines are only so long. If one stops before the material falls, a tactic reads as
  positional.

The [Dashboard](dashboard.md#worst-moments) can show your worst moments of one kind.

## Export as CSV

**Export CSV**, in the title bar, downloads every number on the page, cut the way you cut
it, with all your rating lines and not only the ones the chart draws.
