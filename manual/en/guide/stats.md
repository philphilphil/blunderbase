# Statistics

Five numbers show how you are doing, and six cards show where your blunders come from.

## Which games are counted?

Only your own. Everything about blunders needs [analysed](analysis.md#what-is-left-to-analyse) games;
**Games** says how many of yours are.

## Narrow the window

![The filters at the top, the five numbers and the chart of the first one](../assets/shots/stats.webp)

1. The page opens on the last 90 days. Change that here, or narrow it by colour, speed or
   [collection](collections.md); every number on the page follows.
2. Compares with the equally long time before.
3. [The five numbers](#five-numbers-and-their-chart).

## Five numbers and their chart

Click a number to see how it developed. **Hung pieces per game** counts mistakes too, not only blunders.
**Winning games won** takes the games in which you had a win chance of at least 75 % at some point, and
says how many of them you won.

## Where the blunders come from

![Six cards: blunders by kind, phase, clock left, piece moved, speed and time of day](../assets/shots/stats-blunders.webp)

Blunders are counted per 100 moves, so the queen does not look bad only because you move it often, nor
bullet good because its games are short. The kinds add up to your average, which is the mark through the
bars for phase, clock and piece. Red is a row clearly worse than that; faint rows have too few moves behind
them to say much. The times of day are in UTC.

## Open the blunders behind a row

Click a row in one of the first four cards to go through exactly those blunders on a board. **Open game**
(`Enter`) takes you to the move in the game, and `[` and `]` there lead to the previous and next blunder of
the list. A row in **By speed** opens your [games](games.md) at that speed.

## What kind of blunder?

| Kind | What it counts |
|---|---|
| **Hung piece** | a piece is gone at once, or you allowed mate in one |
| **Ran into a tactic** | you lose a piece a few moves later, or allowed a longer forced mate |
| **Missed chance** | you could have won a piece or forced mate, or let a clear lead slip |
| **Positional** | none of these: the position just got worse |

If a move lost a piece and also missed a win, the loss counts. Losing only a pawn or the exchange is not a
hung piece and usually ends up under **Positional**. The kind is read from the stored engine lines, so it
can be wrong when a line stops too early. For some moves, such as the last of a game, there is no line at
all, and the kinds then add up to less than your average.

## Export as CSV

**Export CSV** downloads the numbers on the page, with the filters you have set.
