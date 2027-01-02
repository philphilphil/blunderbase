# Getting started

Nothing is running yet? Start with [Installing](../operate/install.md).

## Sign in for the first time

Choose a password right after installing: whoever opens a new installation first sets it. There are no user
names, only this one password. If you forget it, you can
[set a new one](../operate/cli.md#set-password) from the command line. The desktop app needs no password.

## Find your way around

![The sidebar with every page, from the Dashboard down to the Settings](../assets/shots/rail.webp){ width=240 }

1. `Ctrl+K` (`⌘K` on macOS) searches games, opponents, openings and notes.
2. [Filters](games.md#save-a-filter) you saved.
3. [Collections](collections.md), with the ones you put in the sidebar.
4. [Settings](settings.md). Some pages are only here once you
   [switch them on](#switch-on-what-else-you-need).
5. [Help](#where-to-find-help).

On a phone, the main pages are in a bar at the bottom and the others under **More**. Wherever there is a
board, its buttons and the arrows for the moves are there instead, and the arrow at the top left takes you
back. Importing games and exporting are in the ⋯ menu at the top right.

At the top of every page, the clock opens the game you played last. Next to it you see how many analyses
are waiting, and you can pause or clear them.

## Install it as an app

Blunderbase can open in a window of its own, like any other app. It still needs the connection to your
server.

- **iPhone and iPad** (Safari): **Share › Add to Home Screen**. You sign in once more there.
- **Android** (Chrome): **⋮ › Add to home screen › Install**.
- **Computer** (Chrome or Edge): the install icon in the address bar.

Chrome and Edge only offer this over [HTTPS](../operate/deploy.md) or on the computer Blunderbase runs on.
The [desktop application](../operate/install.md#the-desktop-application) is something else: it brings its own
server.

## Register your engines

1. Open **Settings › Engines**. If `stockfish` is listed, you are ready. With Docker it is there from the
   start.
2. If not, install Stockfish and restart Blunderbase, or
   [add an engine yourself](../operate/engines.md#adding-an-engine). Without one, nothing is analysed.
3. If you want to see what a human would play, set up [Maia](../operate/engines.md#maia) as well.

## Import games

1. Open **Library › Import**.
2. Type your username for Lichess, Chess.com or FICS and press **Connect**.
3. Or drop a PGN file anywhere in the window.

Every new game is then analysed by itself, and the [Dashboard](dashboard.md) shows how far that is. More
under [Library](library.md#import).

## Switch on what else you need

[Correspondence](correspondence.md), the [AI assistant](assistant.md) and the [repertoire](repertoire.md) are off
at first. You switch them on under [Settings › General › Features](settings.md#features). Switching one off
again deletes nothing.

## Where to find help

The `?` at the bottom of the sidebar opens the Help menu, with **Manual for this page**, **Keyboard
shortcuts** and **Show the tour again**.
