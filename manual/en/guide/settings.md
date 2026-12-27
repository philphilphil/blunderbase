# Settings

**Settings** is the last entry in the sidebar, after Library and Analysis. It opens
**General**, and while you are on one of its pages they are listed under it: **General**,
the app itself; **Engines**, **Analysis** and **Correspondence**, what computes and how;
and **AI / MCP**, the keys that let your assistant in.
Correspondence is only there while the mode is switched on under [Features](#features),
and AI / MCP only while the AI assistant is. The `?` in the corner of the rail's foot, beside the engine lines, opens the
[Help menu](#the-help-menu).

The accounts your games come from are set under [Library](library.md). The end of this chapter covers what is set
where you use it: the **Hide engine** switch, the board, the tour, the command palette and
the keyboard shortcuts.

## General

The app itself, on one page in three sections: **Display**, how Blunderbase reads in this
browser; **Features**, the optional parts and their switches; and **Account**, the password
and the session. Everything here takes effect as you use it; there is nothing to save.

### Change the language

**Language** switches between English and German. It is a setting
of the browser rather than of the account, so a phone in German and a desk in English is an
ordinary arrangement. The page reloads under you, so save an open note first.

### Choose the date format

**Date format** decides how every date in Blunderbase is written: in the games list
and a game's header, the explorer, Notes, Collections, the search, the dashboard and Stats,
the import history and correspondence. The list shows today's date in each format, so you
can see what you would get.

**Automatic**, the default, writes it in figures the way your browser does for its
language, such as 08.10.2026. Your browser goes by its own language rather than your
computer's region, so a browser set to American English writes 10/08/2026 even on a German
computer; pick 08.10.2026, 10/08/2026, 08/10/2026 or 2026-10-08 directly to settle it. The
last choice writes the month as a word instead, 8 Oct 2026, in the language Blunderbase is
shown in.

A date carries its whole year, except where the year is plain from around it, such as the
ticks under a chart of the last 90 days. Times of day follow your browser. A chart over
years is still labelled by month, Oct 2026, since it names months rather than days, and
the date fields in filters are your browser's own. Like the language, the format is kept
in this browser.

### Switch the theme

**Appearance**: **Dark**, **Light** or **System**, which follows your computer's setting and
changes with it. Dark is the default. The same choice is the first row of the Help menu, so
you can switch without leaving the page you are on.

### Features

The **Features** section switches on the parts of Blunderbase you do not need to import and
read your games. On a new installation they are all off, so a first look shows what
everyone uses and nothing else; an installation that was already in use when these switches
arrived kept the AI assistant on, and one that already held a repertoire kept that. Each switch takes effect as you
throw it: there is nothing to save and nothing to restart.

| Feature | What you get |
|---|---|
| **Correspondence** | [Correspondence mode](correspondence.md): games played over days or weeks, each with a tree of candidate lines your engines search. Adds **Correspondence** to the sidebar, with the games waiting on your move, and its page of numbers under Settings |
| **AI assistant** | Lets Claude or any MCP client read this database the way the app does, see [AI assistant](coach.md). Adds **AI / MCP** under Settings, where you mint its keys, and the assistant's panels to the [Board](board.md), which your assistant can then drive while you talk, showing games and positions, playing moves and drawing on it. Off, `/mcp` turns every client away and no key can be made; the keys you already made are kept and work again once it is back on |
| **Repertoire** | [The repertoire](repertoire.md): one tree of the openings you mean to play as White and one as Black, built by playing the moves, with a comment on each. Adds **Repertoire** to the sidebar under **Explorer**, and its section to the position panel on the [Board](board.md#what-you-know-here). It has no drills |
| **Note sharing** | A link icon on your notes that copies a link to that note, see [Share a note](notes.md#share-a-note). The links need your password to open. Not in the desktop app |
| **Link previews** | Only shown while **Note sharing** is on. Copied links then show the board and the start of the note in chat apps. Anyone who has a copied link can see that note and its position without your password, and nothing else. Switching **Note sharing** off switches this off too. Not in the desktop app |

Switched off, a feature leaves the sidebar and the command palette, and its pages send you
here. Nothing stored is deleted: correspondence games, their trees, your repertoire and your
notes are all still there when you switch it back on. The public demo has no **AI assistant** row, since
it serves no MCP at all.

The two sharing switches have no pages of their own. With **Note sharing** off, the link icon
goes; a plain link you copied earlier is still an address in the app and opens there. With
either switch off, the public links you already sent show nothing any more: they only lead to
the app, which asks for the password.

### Account

Only where Blunderbase has a password — not in the desktop app, which unlocks its own
window, and not on the public demo. **Change password** asks for the current password and
the new one twice; every other browser is signed out, and this one stays signed in. **Sign
out** ends the session in this browser and leaves the library as it is.

## Engines

**Settings › Engines** is what is installed, where it runs and how much runs at once. At
the top, *What runs what* says which engine does each job, **Analysis** and **Human
moves**. Under it, a list on the left holds each machine with its engines under it — **This
server or PC** (**This computer** in the desktop app), and where remote runners are
available this browser and each remote runner — and the right side shows whatever is
selected. The machine Blunderbase runs on is selected when you arrive: its pane has **Runs
at once**, how many engine processes it runs together, with the arithmetic against its
cores beside it. An engine's pane is its editor, and a runner's or this browser's pane is
where it is set up or taken away. **Add an engine** in the title bar registers one by its
path where Blunderbase runs, and **Remote runner** at the foot of the list registers a
machine of your own to take engine work. Nothing is analysed until an engine holds the
**Analysis** role, which is why the tour stops here. The page is written up in full under
Operate, in [Engines](../operate/engines.md) and [Machines](../operate/runners.md).

## Analysis

**Settings › Analysis** decides what the engines do with each game: **Engine passes** first,
then **Maia**. Each section has its own **Save**, so a change in one is kept or reverted
without the other.

### How much work does a pass do?

The **Analysis pass** card sets the import pass's node budget (500,000 by default) and how
many lines it keeps (1 to 5, two by default); **Move classification** sets the three
thresholds a move's [cost](analysis.md#what-did-a-move-cost) is measured against, which must
rise. The budget and the lines are copied onto a pass when it is queued, so a change
applies to the next one. They are also where **Analyse…** starts when you pick nodes, and
the lines it offers before you type a number. An empty box means the default.

### Hide the engine on new games

The **New games** card has **Hide the engine on**, and each choice names the speeds it
covers: **Nothing**, **Every game**, **Blitz, rapid and classical**, **Rapid and classical**
or **Classical only**. A game you import from then on at one of those speeds is analysed as
usual but arrives quiet: no evaluation, badge, graph or line until you press **Show the
engine** in the row under the board of that game. The idea is to read your own game first —
where did it turn? — and only then ask, which is worth doing for a game you thought about
and not for the bullet game you did not.

A game with no time control at all — a PGN of an over-the-board game — counts as classical,
so every choice but **Nothing** covers it, and so does an imported correspondence game.
Games already in the library are left as they are, and so are the games of Blunderbase's own
correspondence mode and model games from the reference explorer; in the games list and on
the dashboard a hidden game shows an eye instead of its worst move. `⇧E` still hides
everything everywhere on top of this; the difference is that `⇧E` is a switch of the
browser, and this is stored on each game.

### What is Maia asked?

The **Maia** section sets which human levels are asked, up to five ratings between 1100 and
2600 (a fresh installation asks 2000 only): type one under **Add a level** and press
**Add**, or remove one with the × on it. Two switches follow: **Maia on the analysis pass** —
on by default, it adds a Maia look to every pass, the import pass and the ones you ask for
alike — and **Ask about both sides**: off looks at your moves only, on predicts the
opponent's too. **Save** keeps the changes. Maia never answers with a line: one look and no
search gives a spread of moves, not a continuation (see
[Why are there two engines?](analysis.md#why-are-there-two-engines)). New levels apply to
games analysed afterwards; **Fill missing levels** on [Analysis](analysis.md#what-is-left-to-analyse)
adds them to the games you already have.

## Correspondence

**Settings › Correspondence** holds the numbers a new game and a new search start with. It
is only there while the mode is switched on under [Features](#features); off — the
default — there is no **Correspondence** in the sidebar or under Settings, and its pages
send you to Features.

| Setting | |
|---|---|
| **Lines per search** | How many candidate lines an engine keeps when it is set on one position of a correspondence tree, 1 to 5, three by default |
| **Nodes per task** | What one task costs, forty million by default: a minute or two of a modern engine, which is what makes an expansion of a dozen positions finish while you are still looking at the board. It is copied onto a task when the task is queued, so changing it sizes the next one |
| **Lines per task** | How many candidate lines a task keeps, 1 to 5, three by default — and therefore how wide an expansion can be, since the children are made from those lines |
| **Stale below depth** | Below this depth a stored verdict is marked stale on the tree, 1 to 100, thirty by default. The other half of stale needs no number: a verdict written by a version of the engine that is no longer installed is stale however deep it went |

There is no engine setting: which engine searches or works a task is chosen on the
position, in the dialog, from every engine that is switched on — see
[Search a position](correspondence.md#search-a-position). The engine holding the **Analysis**
role is the one suggested. And there is no slot count here: how many searches this machine
runs at once is a fact about the machine: **Runs at once**, the one cap every search, pass
and board counts against, in the machine's pane on [Engines](#engines) (see
[How much at once](../operate/runners.md#how-much-at-once)).

An empty box means the default is in force. What the mode itself does is
[Correspondence](correspondence.md), and how to give it an engine of its own is
[Engines](../operate/engines.md).

## AI / MCP

**Settings › AI / MCP** is where you connect the AI assistant you already use: the keys a
client signs in with, and the command or config each kind of client needs. It is only
there while the AI assistant is switched on under [Features](#features), and where this
installation serves MCP at all; off — the default — there is no **AI / MCP** under
Settings or in the command palette, and its address sends you to Features. What the page
holds and what an assistant can do with it is [Your AI assistant](coach.md).

## Hide the engine

The **Hide engine** switch at the right end of the bar, or `⇧E` from anywhere, hides
everything an engine has said about your games — so you can annotate a game yourself first
and check afterwards. It is off until you turn it on. Then it stays on until you turn it
off, on every game and after a reload, and it is a setting of this browser. On a phone the
switch has no word beside it; an eye in it shows the state.

Hidden, the game screen loses the evaluation bar and the score, the `??` badges and the
tinted rows, the evaluation graph, the engine and Maia panels and the live engine; the
games list loses its **Worst** and **Flags** columns, and the dashboard loses its
worst moments and, on each recent game, the swing and the badge. What stays is the game itself —
the moves, the clocks, your notes — and what Blunderbase has *done*: the badge that says
what ran and how far it looked, and **Analyse…**, which is what you press once you have
written your own verdict down.

If what you want is quiet on *new* games only — review each one as it comes in, then turn
the engine on for it — that is a setting of the library rather than of the browser:
**Settings › Analysis › New games**, described under
[Hide the engine on new games](#hide-the-engine-on-new-games).

## Set up the board

The gear under the board, or `S`, opens **Board settings**. They apply in this browser
only, and take effect as you change them. The dialog has three pages, listed down its left
side (across the top on a phone); it opens again on the page you closed it on.

| Page | Setting | Choices |
|---|---|---|
| **Board** | **Notation** | How the pieces are written, on every screen: letters in the language of the app (`Nc3` in English, `Sc3` in German), English letters whatever the language, or figurines (`♞c3`) |
| | **Arrows** | Draw the engine's move, Maia's move and the played move on the position shown, or not |
| | **Sound** | A click as each move lands, and how loud |
| **Eval graph** | **Evaluation graph** | A filled curve (the default) or bars; and how blunders and mistakes are marked on it: dots (the default), the `??` and `?` glyphs, or nothing |
| **Line preview** | **Pointing at a line** | What pointing at an engine line does: arrows, ghost pieces, a replay on the board, a small board beside the line, or nothing |
| | **Drawing** | How many moves of the line are drawn, coloured by side or not, fading or not, and numbered badges on them |
| | **One move of a line** | Whether pointing at one move of a line shows that position, and how many moves after it are drawn |
| | **Playthrough**, **Plan overlay** | The replay's speed and loop, or whether the pieces on the board step back under the ghost pieces — shown only for those two |

## The Help menu

The `?` in the corner of the rail's foot, beside the engine lines, opens a menu of things
reached for mid-task: **Appearance**, the theme as a quick switch; **Keyboard shortcuts**; **Manual for
this page**, which opens this manual at the chapter about the screen you are on; **Show the
tour again**; and, as small print, the version with a link to what changed and to the
source.

## Replay the tour

**Show the tour again** in the Help menu restarts the five-step tour. **Back** and
**Next** walk it, **Skip** or `Esc` ends it. A step whose control is not on screen is
skipped.

## The command palette

⌘K, or **Search everything** at the top of the rail, opens the command palette. With
nothing typed it lists the pages, each with its `⌘1`–`⌘6` key where it has one; type two characters
and it also finds games, opponents, openings and notes, your saved filters and your
collections. Typing "collection" lists every collection. `↵`
opens what is highlighted.

## Every keyboard shortcut

`?`, or **Keyboard shortcuts** in the Help menu, prints the keys that apply to the
screen you are on.

### Anywhere

| Key | Does |
|---|---|
| `⌘K` | Search games, opponents, openings and notes |
| `⇧E` | Hide every engine verdict — read the game unaided |
| `?` | This list |
| `⌘1` … `⌘6` | Dashboard, Games, Explorer, Notes, Stats, Collections |
| `⌘⇧I` | Import |
| `Esc` | Close whatever is open |

### Analysing a game: moving about it

| Key | Does |
|---|---|
| `←` `→` | One move back, one move on |
| `↵` | The game's next move, leaving any line |
| `↑` `,` | The previous flagged move |
| `↓` `.` | The next flagged move |
| `⇧←` `⇧→` | Five moves back, five moves on |
| `Home` `End` | The starting position, the last move |
| `[` `]` | Previous and next game in your games list, or blunder if you came from a list of blunders |

### Analysing a game: the board

| Key | Does |
|---|---|
| `F` | Flip the board |
| `H` | Hints — the board's arrows and the engine columns |
| `E` | The live engine on this position |
| `L` | Maia — every level side by side, or back to one |
| `V` | The evaluation graph |
| `T` | The move-time graph |
| `B` | Your book for this position |
| `Space` | Play the engine's move onto the board |
| `M` | Type a move — `Nf3`, `exd5`, `O-O` — instead of dragging it |
| `S` | Board settings |
| `Esc` | Back to the game |

### Analysing a game: the game itself

| Key | Does |
|---|---|
| `N` | Write a note about this position |
| `⇧N` | Write a note about the whole game |
| `1` – `6` | Mark the move `!`, `!!`, `!?`, `?!`, `?` or `??`, or take the mark off |
| `A` | Analyse — ask for a deeper look |
| `P` | Practise from this position against the computer, or stop |
| `R` | Retry your mistakes in this game, or stop |
| `C` | Copy the PGN |

### The library table

| Key | Does |
|---|---|
| `↑` `↓` | Move along the rows |
| `Home` `End` | The first and the last row |
| `↵` | Open the game under the cursor |
| `/` | Search the library |
| `Esc` | Leave the search box, keeping what was typed |

### The Board

The [Board](board.md) takes the game view's own keys, as far as they make sense without a
stored game behind them.

| Key | Does |
|---|---|
| `←` `→` | One move back, one move on |
| `⇧←` `⇧→` | Five moves back, five moves on |
| `Home` `End` | The starting position, the last move |
| `F` | Flip the board |
| `E` | The live engine on this position |
| `Space` | Play the engine's move onto the board |
| `S` | Board settings |

### Walking a line in the explorer and the repertoire

| Key | Does |
|---|---|
| `←` | Back one move |
| `→` | Forward, back down the line you just left |
