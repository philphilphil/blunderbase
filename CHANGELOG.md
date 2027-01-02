# Changelog

One line per change, newest first. Written by hand when a release is cut — see CLAUDE.md.

## Unreleased

## v1.20.0 — 2027-01-02

- Added a phone and tablet layout for the whole web app (#82)
- Added swiping on the board to step through moves (#60, thanks @aacero)
- Added folding panes on the game page (#60, thanks @aacero)
- Added Maia as a one-click download, no separate engine needed (#86)
- Added a switch for Maia under Settings › Features (#86)
- Added `db compact` to shrink the library file
- Changed the buttons under every board to one icon bar
- Changed the panes beside the board to follow the available width
- Changed Maia's predictions to a much smaller format (the first start converts the library and takes longer; back up first, older versions cannot read it afterwards)
- Changed mistake jumps to land on the mistake itself
- Changed deleting a note to always ask first
- Fixed new games left unanalysed with Maia on another machine
- Fixed Chess.com games skipped as duplicates of unrelated ones
- Fixed new Chess.com months showing up hours late
- Fixed rate-limited syncs not saying what they wait for
- Fixed correspondence refresh queueing finished positions again (thanks @aacero)
- Fixed Running now opening the wrong position in correspondence (thanks @aacero)
- Fixed the Dashboard's rating controls overlapping Recent games (thanks @aacero)

## v1.19.0 — 2026-12-31

### Board

- Added side lines, notes and annotations to the Board
- Added Open on Board for games, positions and notes
- Changed the Board to the layout of game review (#89)

### Games and notes

- Added shortening of kept lines and pinned variations
- Changed saved filters to follow you across devices (#75)
- Changed deleting a game to keep its notes on positions
- Changed the library reset to delete only synced games
- Fixed live import stopping when the database was busy

### Explorer and repertoire

- Added resizing the board on Explorer and Repertoire
- Fixed repertoire lines missing when reached by another move order

### Stats

- Added winning games won to Stats, in place of the rating
- Changed blunder rates to per 100 moves on Stats, Dashboard and Collections

### Correspondence

- Added Threads and Hash for a single correspondence search
- Changed correspondence to one Eval column and clearer engine buttons

### Assistant

- Added repertoire deviations and opening search for the assistant (#93)
- Added an extension that connects the Claude app without Node.js
- Fixed the assistant reading engine lines from the wrong side

### App and server

- Added installing the web app from the browser (#71)
- Changed `db restore` to check the backup and keep the old library
- Changed runner job limits to follow the app (delete `slots` from an existing runner.yaml)
- Changed the manual's shortcuts to fit every system (#60, thanks @aacero)
- Fixed dialogs and titles cut off in narrow windows
- Fixed several security issues in sign-in, runners and request handling

## v1.18.0 — 2026-12-27

- Added Annotate: comments, symbols and arrows on any move
- Added Retry mistakes: find a better move at your own errors (#66)
- Added evaluations in the move list, in place of the clock
- Changed lines to stand under the move they replace
- Changed Copy PGN to include your comments, symbols, arrows and lines
- Fixed a remote runner's analysis getting stuck after a disconnect
- Fixed the move buttons being cut off in smaller windows

## v1.17.0 — 2026-12-23

- Added kinds of error: hung piece, tactic, missed chance, positional (#54)
- Added a list of the blunders behind each Stats row
- Added links to notes, with optional link previews (#63)
- Changed Stats to a single page
- Changed the notes list to fit narrow windows, with rewrite and delete
- Fixed Stats not recounting games claimed by a new account

## v1.16.0 — 2026-12-15

- Added replies you have not prepared to the repertoire
- Added links between the explorer and the repertoire
- Changed Explorer and Repertoire to reopen where you left them
- Changed the highest Maia level to 2600 (#58, thanks @aacero)
- Fixed FICS imports after the site's update (#59, thanks @aacero)
- Fixed board arrows being hard to see on light squares

## v1.15.0 — 2026-12-11

- Changed Engines and Machines into one Settings page
- Changed AI / MCP into a Settings page
- Changed Features and Account into sections of Settings › General
- Added engine faults shown on the engine itself
- Added the page's name to the browser tab title (#53, thanks @aacero)
- Fixed chess.com games with an ECO code but no opening name (#55, thanks @aacero)
- Changed the image and desktop apps to Python 3.15 and Node 26

## v1.14.1 — 2026-12-09

- Fixed the desktop app showing the previous version after an update

## v1.14.0 — 2026-12-09

- Added a Settings page that gathers every setting, Compute included
- Added switches for correspondence, the AI assistant and the repertoire
- Added the Board, an analysis board that replaces Live
- Added a position panel with the notes, games and repertoire on a position
- Added "From here" and "All lines" views to the repertoire
- Added PGN export and import for a repertoire
- Added BLUNDERBASE_COOKIE_SECURE for signing in over plain HTTP on a private network
- Changed Stockfish found on the machine to be registered at start-up
- Changed the foot menu to Help
- Removed the MCP environment key, stdio command and standalone HTTP transport (mint a key on the Assistant page and point clients at /mcp)
- Fixed the desktop app notifying for a sync that imported nothing

## v1.13.0 — 2026-12-08

- Added automatic updates to the desktop app (install this version by hand once; later ones arrive in the app)
- Added the MCP server to the desktop app
- Added right-click menus to games, notes and collections in the desktop app
- Changed the Mac app's window to have no title bar
- Changed the desktop app to open at once with a splash
- Changed the desktop app to select and point like an app, not a page
- Added a pawn scale beside the evaluation graph
- Changed the evaluation graph to a filled curve with dots by default
- Added display names for engines
- Changed the rail to list only enabled engines
- Fixed blunder and mistake marks hidden under the game graphs

## v1.12.0 — 2026-10-30

- Added the latest game to the title bar
- Fixed linking a chess.com name typed with capitals
- Fixed the game graphs clipping their first and last bars

## v1.11.0 — 2026-10-23

- Added Show the engine for several selected games
- Added a long live search's clock to the title bar
- Fixed the demo showing invented Maia odds

## v1.10.0 — 2026-10-09

- Added a column picker to the games list
- Added a date format setting
- Changed the move list to a ledger layout
- Changed the note box to sit under the move list
- Added counts to the Book and Notes tabs
- Added note counts to the games list
- Removed the Flagged tab from the move list

## v1.9.2 — 2026-10-04

- Added masters and Lichess games to the game's Book tab
- Added a mate mark to the evaluation graph's bars
- Changed Board settings into pages with side tabs

## v1.9.1 — 2026-09-30

- Added previous and next game buttons to correspondence games
- Fixed the correspondence search timer standing at 0s

## v1.9.0 — 2026-09-30

- Changed the app's look to a cleaner, clearer design
- Added collections to group games, with rules for new imports
- Added a list view and more filters to Notes
- Added one date filter for the explorer, games and notes
- Changed space to play the engine's move, replacing autoplay
- Fixed Lichess sync missing long correspondence games
- Fixed Chess960 and set-up games replaying from the wrong position
- Fixed PGN files in Windows-1252 losing their names
- Fixed many smaller bugs across import, stats and the library

## v1.8.2 — 2026-09-26

- Fixed the board's buttons falling off screen on iPad

## v1.8.1 — 2026-09-25

- Changed game notes to a row in the Notes tab
- Added links to the game or position a note came from
- Added a way back to the game you left

## v1.8.0 — 2026-09-23

- Added notes about a whole game
- Fixed notes on variations sorting below the game's notes

## v1.7.1 — 2026-09-20

- Fixed the eval bar swinging to even between live engine answers

## v1.7.0 — 2026-09-19

- Added a Lichess sign-in that imports games as they end
- Changed hiding the engine on new games to go by time control
- Added the held-back engine verdict to the iOS app
- Added the app's own tooltips and dialog animations

## v1.6.0 — 2026-09-17

- Added practising a position against the computer (update remote runners to practise on them)
- Added stopping a requested analysis from the game view
- Added a paused state to the analysis queue
- Changed the board's toggles and readouts to sit in the player rows

## v1.5.0 — 2026-09-15

- Added speed and period filters to your own tree in the explorer
- Added opening names to a game's Book tab
- Added an Analyse dialog for deeper runs on a game (update remote runners for depth and time limits)
- Added game keys for Maia levels, graph tabs and the book
- Added our own icons for the rail
- Changed import analysis to one pass, replacing quick and deep
- Changed live search to start and stop from the engine pane's Live tab
- Changed narrow screens to drop readouts instead of clipping controls
- Removed the run badge from the game header

## v1.4.0 — 2026-09-14

- Added typing moves on the board with M
- Added hiding the engine on new games until you show it
- Added links from a game to its page on the site
- Added live search as a tab of the engine pane
- Added a move-time tab to the graph pane
- Changed Queue processes to apply on save, without a restart
- Changed correspondence searches to share the machine's engine slots
- Changed notes to come first on a game and open by default
- Fixed the engine pane name vanishing in a narrow pane

## v1.3.0 — 2026-09-12

- Added correspondence searches on remote runners, with warm pause (update the runner for warm pause and shortlists)
- Added "waiting for host" on a search whose runner has dropped off; it resumes when the runner returns
- Added each runner to the correspondence capacity strip

## v1.2.2 — 2026-09-12

- Added a Machines page: queue processes and search slots per machine
- Changed the Engines page to what is installed, with threads and hash on each row
- Changed the queue's process cap into a setting (the environment variable still overrides it)
- Changed search slots to live on Machines, shown only while correspondence mode is on
- Added hovering a move in the correspondence tree shows it on the board

## v1.2.1 — 2026-09-11

- Changed correspondence to offer every engine in every picker, with the deep engine suggested
- Removed the search engine list and the task engine from the correspondence settings
- Added an engine choice to Queue task, Expand and Refresh subtree

## v1.2.0 — 2026-09-11

- Added correspondence mode: ongoing games, an analysis tree, engines searching for days (switch it on under Analysis → Correspondence)
- Added Enter saves a note everywhere, Shift+Enter starts a new line
- Added the iOS companion's dashboard, explorer and demo connection
- Added a privacy policy on blunderbase.org
- Fixed the dashboard's recent games ignoring ⇧E

## v1.1.0 — 2026-09-07

- Added German move letters and figurines as notation choices
- Added ⇧E to hide every engine verdict
- Changed the captured material beside each player to larger figurines
- Fixed the Lichess rating chart lagging one game behind

## v1.0.0 — 2026-09-06

- Added a signed and notarized macOS app
- Changed the assistant to accept only minted keys, never the password
- Added a changelog page to the site
- Changed the site's download buttons to link the installers directly
- Fixed a stranger guessing the password locking the owner out
- Fixed desktop links to the manual and the browser going nowhere
- Fixed the desktop app forgetting its theme and language between launches
- Fixed a console window opening behind the Windows app
- Fixed the demo's tour asking to set up engines

## v0.13.0 — 2026-09-05

- Added a manual in English and German, served in the app and on the site
- Added a queue of live positions the assistant can push, with next and previous
- Added a game replay board to the live position view
- Added a per-account switch to leave a source out of automatic sync
- Changed the demo to refuse whole-library downloads
- Changed the release installers to carry their version in the file name
- Fixed the desktop app packaging its opening data
- Fixed an import interrupted by a restart never finishing

## v0.12.0 — 2026-09-05

- Added an iOS companion app for the games list and game screen
- Added German throughout the app and the landing page
- Added browser Stockfish setup when no engine is assigned
- Added a guided tour of what a new installation has to set up
- Added a worst moments panel for the last thirty days
- Added keyboard shortcuts throughout, and a ? sheet listing them
- Added an opening book pane to the iOS game screen
- Added a light theme to the iOS app
- Changed the demo to analyse in your browser, not on its server
- Changed the licence to AGPL-3.0-or-later
- Changed the analysis board to keep the run's line
- Changed the game's book to open in the explorer
- Changed the Maia column to name the human move
- Changed the line-preview cycler to read as a setting
- Changed the capture and check sounds
- Fixed the phone evicting the browser's analysis board
- Fixed a locked database losing a Lichess or FICS game
- Fixed guessing at /mcp locking the owner out
- Fixed owner setup and event sessions being guessable
- Fixed Windows engine arguments being dropped
- Fixed learning your colour not refolding the stored game card
- Fixed a Maia fill counting as a game's analysis run
- Fixed the analysis board hanging on a finished game
- Fixed a zero blunder tally losing its colour
- Fixed the macOS app not finding a Homebrew engine
- Fixed the iOS book and analysis drifting from the board

## v0.11.0 — 2026-09-03

- Added a public demo mode for serving a read-only library
- Added syncing connected accounts on a schedule
- Added stopping a running import
- Added asking whether an imported PGN holds your own games
- Added a sound as each move lands
- Added an arrow for the move the game played
- Added the move and game a note was written on
- Added remembering which engine the analysis board was pointed at
- Added building the macOS and Windows desktop apps in one command
- Added a time-control filter to the Stats page
- Changed the Stats filters to sit on the page rather than the titlebar
- Changed the notes screen to a time-ordered stream or sheet
- Changed model games to open in the full game screen
- Changed Hints to one switch, with the board settings in a dialog
- Changed the eval graph to bars, with blunder marks
- Changed the sources screen to a box per source
- Changed the board controls into three groups, transport on the right
- Fixed the Stats games tile labelling every game in the window as analysed
- Fixed a reconnecting runner being left with its engines switched off
- Fixed the game notes composer saving the same note twice
- Fixed workers waiting out the full shutdown grace while idle

## v0.10.0 — 2026-09-02

- Added masters and Lichess reference books to the explorer (needs a Lichess API token in Settings)
- Added putting a model game from the explorer into the library
- Added a Mine / Others / All switch to the library
- Added FICS imports
- Added deleting games, one at a time or a whole selection
- Added syncing an account from the beginning
- Added paging to the library
- Added exporting the whole library as annotated PGN
- Added verified backups and restore under Library → Manage
- Added managing engines from the command line
- Changed the look of the app to a quieter desktop style
- Changed the library grid to name both players
- Changed games that arrive without an opening to be named from the book
- Fixed the game screen clipping notes on tall, narrow windows

## v0.9.0 — 2026-08-31

- Added a desktop app with native integrations
- Changed the game screen to a bigger board with one column beside it
- Added the opening book beside the board, per position
- Added per-move clock times to the move list
- Changed the opening explorer to read from a precomputed book
- Changed the Stats page to load from a single read
- Fixed backfill estimates stopping partway through
- Fixed the analysis queue miscounting running against waiting

## v0.8.3 — 2026-08-30

- Fixed heavy dashboard traffic starving the server during backfills
- Changed the player profile to read only what it counts

## v0.8.2 — 2026-08-30

- Fixed the app locking up during large analysis backfills
- Changed stats to read precomputed per-game summaries

## v0.8.1 — 2026-08-30

- Fixed large analysis batches exhausting database connections

## v0.8.0 — 2026-08-29

- Added a command that builds an anonymous demo database
- Added screenshots to the README
- Changed backfills to queue like any other analysis

## v0.7.0 — 2026-08-29

- Added pausing and resuming the analysis queue
- Added player mistake counts and ACPL to game analysis
- Added filtering games by any completed analysis
- Changed eval graphs to focus on your mistakes
- Fixed plain time controls displaying seconds instead of minutes
- Fixed live analysis headers overflowing narrow screens
- Fixed the spelling of multiple inaccuracies

## v0.6.0 — 2026-08-29

- Added a phone layout with a tabbed game view
- Added a Quick analysis button on the game page
- Added an instances cap for runner engines
- Added the MIT license
- Changed analysis to skip Maia levels a game already has

## v0.5.0 — 2026-08-29

- Added an Analysis page with coverage, failed runs and a costed backfill
- Added running Stockfish in this browser tab as a runner
- Added engine roles for Quick, Deep and Human moves
- Added switches for whether quick and deep passes run Maia
- Changed Engines to show the roles, your engines and every machine
- Changed the sidebar to unfold each section's own pages
- Changed Import to one table with a row per source
- Changed errors without their own panel to appear as toasts
- Fixed the analysis board offering engines whose host never streams
- Fixed a game reporting no Maia levels, so fills redid finished work
- Removed the Settings page; each part moved to where it is used

## v0.4.0 — 2026-08-28

- Added engine line previews on hover, with a Board settings card
- Added drawing your own arrows and circles with right-click
- Added per-client MCP keys, minted on Settings → MCP
- Changed the eval bar to fill from your own side
- Changed the eval graph to fill by side, with an "only mine" filter
- Fixed the eval bar ignoring the live analysis
- Fixed a wheel step over the board losing an unsaved note
- Fixed the engine picker offering engines that cannot stream
- Fixed the Maia level label truncating
- Fixed a note not saving when the composer loses focus

## v0.3.1 — 2026-08-28

- Fixed Maia fills being reported as quick passes
- Fixed a game's colour dot showing the wrong side

## v0.3.0 — 2026-08-28

- Added notes on moves, positions and variations, with a Notes page and export
- Added saving variations with a game
- Added support for multiple Maia ratings, with a compare view
- Added filling in missing Maia levels for analysed games
- Added a clear button for the analysis queue
- Added "Save this moment" on the live board
- Removed the folded opening in the move list

## v0.2.1 — 2026-08-27

- Fixed the server drowning during big remote batches (game cards are now stored; run `blunderbase db rebuild-cards` once after upgrading)
- Fixed the queue widget refreshing several times a second

## v0.2.0 — 2026-08-27

- Fixed the server melting down when many analyses run at once
- Fixed remote wss runners failing on TLS and retrying refusals forever
- Added queueing a selection of games in one request
- Added a draggable splitter and a wider board on the game screen
- Added a Maia human/engine dual panel and deep analysis from the transport row
- Added engine lines that walk as variations and survive the session
- Added ⌘K search, a slimmer top bar and a reworked dashboard
- Added a settings page for analysis budgets, thresholds, default rating and Maia elo
- Added deleting all games from settings
- Changed the engines page to a column, with UCI options behind expert mode
- Removed the move-number axis from the eval graph
- Removed PostgreSQL support; SQLite only
