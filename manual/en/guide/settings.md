# Settings

## General

Everything here applies at once. Language, date format and theme belong to the browser, so your phone
can have its own.

### Change the language

English or German. The page reloads, so save an open note first.

### Choose the date format

**Automatic** follows the language of your browser, not of your computer: an American English browser
puts the month first even on a German computer. If that is wrong for you, pick a format from the list.

### Switch the theme

**Dark**, **Light**, or **System** to follow your computer.

### Features

![The five features, each with its switch](../assets/shots/settings-features.webp)

1. **Correspondence**: for [games you are still playing](correspondence.md), with days for each move.
2. **AI assistant**: lets [an assistant you already use](assistant.md), such as Claude, read your games and
   show things on the [Board](board.md#with-the-ai-assistant).
3. **Repertoire**: [the openings you mean to play](repertoire.md), as White and as Black.
4. **Maia**: shows [what a human would play](game.md#what-a-human-would-play) on your games. Once it
   is on, you [download it](../operate/engines.md#maia) right below. **Add to my older games** then catches up
   on the games you already have.
5. **Note sharing**: adds a link icon to [your notes](notes.md#share-a-note). Opening the link takes your
   password.

Switching one off hides it and deletes nothing. With Maia off, what it predicted so far stays stored; to get
the space back, press **Delete…** under its switch. Your evaluations are kept.

**Link previews** appears once **Note sharing** is on, and lets anyone with a copied link see that note and
its position **without your password**. Switch either one off and the links you have sent show nothing any
more. The desktop app has no note sharing.

### Account

Changing the password signs out every other browser. The desktop app has no password, so this section is
missing there.

## Engines

Here you add engines and decide which one does what. Nothing is analysed until an engine has the
**Analysis** role. The page is explained under [Engines](../operate/engines.md); how many run at once,
and engines on other computers, under [Machines](../operate/runners.md).

## Analysis

### How much work does a pass do?

**Analysis pass** is what every imported game gets: 500,000 nodes per move and two lines unless you
change it. More is more accurate and takes longer. **Move classification** sets how much a move has to
[give away](analysis.md#what-did-a-move-cost) to count as an inaccuracy, a mistake or a blunder.

Both apply to games analysed from now on. For a single game, ask for
[a deeper look](game.md#ask-for-a-deeper-look) instead.

### Hide the engine on new games

Lets new games arrive without evaluations, so you can look for the mistakes yourself first. They are
analysed all the same: press **Show the engine** on the game when you are done.

You choose from which time control on, for example only classical games. A game without a clock counts
as classical. Games you already have stay as they are.

### What is Maia asked?

There while **Maia** is switched on under [Features](#features). Choose up to five ratings whose moves it
predicts, and with **Ask about both sides** whether it also looks at your opponent's moves.

A new rating applies to games analysed from now on; **Fill missing levels** under
[Analysis](analysis.md#what-is-left-to-analyse) adds it to the ones you have.

## Correspondence

There while [Correspondence](correspondence.md) is switched on under [Features](#features).

- **Lines per search**: how many lines a [search](correspondence.md#search-a-position) keeps, unless you
  say otherwise when you start it.
- **Nodes per quick look**: how long a [quick look](correspondence.md#quick-looks-and-expansion) takes. The
  default of 40 million is a minute or two for Stockfish and far longer for Leela.
- **Lines per quick look**: also how many moves **Expand…** adds to a position, unless you type another
  number there.

You choose the engine each time you start a search or a quick look, not here.

## AI / MCP

The keys and commands that connect your assistant, there while **AI assistant** is switched on under
[Features](#features). [Your AI assistant](assistant.md) goes through it.

## Set where you use it

### Hide the engine

**Hide engine** at the top right (in a narrow window only a switch with an eye), or `Shift+E` anywhere, hides
every evaluation in all your games until you switch it back, in this browser. You can still ask for an
analysis. To hide only games that are new, see
[Hide the engine on new games](#hide-the-engine-on-new-games).

### Set up the board

![The board settings, open at Board](../assets/shots/board-settings.webp)

The button with the two sliders at the board, or `S`. These settings apply to this browser.

1. **Board**: pieces as letters or figurines, everywhere in the app; which arrows are drawn; sound.
2. **Eval graph**: a curve or bars, and how mistakes are marked on it.
3. **Line preview**: what you see when you point at an engine line, such as arrows, a replay or a small
   board beside it.

## Find your way around

### The Help menu

The `?` at the bottom of the sidebar. **Manual for this page** opens the chapter about the screen you
are on.

### Replay the tour

**Show the tour again** in the Help menu.

### The command palette

`Ctrl+K` (`⌘K` on macOS) finds pages, games, opponents, openings, notes, saved filters and collections. Two letters are
enough.

## Every keyboard shortcut

`?` shows the ones that work on the screen you are on.

All `Ctrl` shortcuts below use `⌘` on macOS. On Linux and Windows, browsers reserve `Ctrl+1`–`Ctrl+6`
for switching tabs and `Ctrl+Shift+I` for developer tools; `Ctrl+K` and the sidebar always work.

### Anywhere

| Key | Does |
|---|---|
| `Ctrl+K` / `⌘K` | Search games, opponents, openings and notes |
| `Shift+E` | Hide every engine verdict — read the game unaided |
| `?` | This list |
| `Ctrl+1` … `Ctrl+6` / `⌘1` … `⌘6` | Dashboard, Games, Explorer, Notes, Stats, Collections |
| `Ctrl+Shift+I` / `⌘⇧I` | Import |
| `Esc` | Close whatever is open |

### Analysing a game: moving about it

| Key | Does |
|---|---|
| `←` `→` | One move back, one move on |
| `Enter` | The game's next move, leaving any line |
| `↑` `,` | The previous flagged move |
| `↓` `.` | The next flagged move |
| `Shift+←` `Shift+→` | Five moves back, five moves on |
| `Home` `End` | The starting position, the last move |
| `[` `]` | Previous and next game in your games list, or blunder if you came from a list of blunders |

### Analysing a game: the board

| Key | Does |
|---|---|
| `F` | Flip the board |
| `H` | Hints — the board's arrows and the engine columns |
| `E` | The live engine on this position |
| `L` | Maia — every level side by side, or back to one |
| `V` | The evaluation graph, and again to fold it away |
| `T` | The move-time graph, and again to fold it away |
| `B` | Your book for this position, and again to fold it away |
| `Space` | Play the engine's move onto the board |
| `M` | Type a move — `Nf3`, `exd5`, `O-O` — instead of dragging it |
| `S` | Board settings |
| `Esc` | Back to the game |

### Analysing a game: the game itself

| Key | Does |
|---|---|
| `N` | Write a note about this position |
| `Shift+N` | Write a note about the whole game |
| `1` – `6` | Mark the move `!`, `!!`, `!?`, `?!`, `?` or `??`, or take the mark off |
| `A` | Analyse game: ask for a deeper look |
| `P` | Practise from this position against the computer, or stop |
| `R` | Retry your mistakes in this game, or stop |
| `C` | Copy the PGN |

### The library table

| Key | Does |
|---|---|
| `↑` `↓` | Move along the rows |
| `Home` `End` | The first and the last row |
| `Enter` | Open the game under the cursor |
| `/` | Search the library |
| `Esc` | Leave the search box, keeping what was typed |

### The Board

The [Board](board.md) takes the game view's own keys, as far as they make sense without a
stored game behind them.

| Key | Does |
|---|---|
| `←` `→` | One move back, one move on |
| `Shift+←` `Shift+→` | Five moves back, five moves on |
| `Home` `End` | The starting position, the last move |
| `F` | Flip the board |
| `E` | The live engine on this position |
| `Space` | Play the engine's move onto the board |
| `S` | Board settings |
| `C` | Copy the PGN |

### Walking a line in the explorer and the repertoire

| Key | Does |
|---|---|
| `←` | Back one move |
| `→` | Forward, back down the line you just left |
