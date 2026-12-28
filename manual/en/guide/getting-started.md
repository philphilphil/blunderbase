# Getting started

## Sign in for the first time

A fresh installation asks you to choose the owner's password. There is one owner and one
password. From then on the sign-in page wants only that password, and the session stays
in the browser until you sign out. If nothing is running yet, start with
[Install](../operate/install.md).

## Find your way around

The rail down the left side is the app. At the top are the name (and, on the public demo,
a **Demo** tint that leads to blunderbase.org) and **Search everything**, which opens the
command palette, as `⌘K` does anywhere. Under it come the pages, and under Collections
the collections you [pinned](collections.md). The one row with a pale grey pill and blue text is where you
are. When that is a page inside an entry, such as **Import** under Library, the entry
above it stays plain, and pointing at a row only brightens its text. `⌘1` to `⌘6` open the
first pages; a row's tooltip names its key. The button at the end of the name row folds
the rail to icons; folded, pointing at the logo turns it into the button that unfolds it.

In the desktop app on a Mac the window has no title bar of its own. Its three buttons sit at
the top left of the rail, so the name row shows the logo without the name, and the folded
rail keeps the logo just below them. The bar along the top of the window, and the rail's top
row, are what you drag the window by; double-click either to zoom it.

The last entry in the list is **Settings**, which opens the [settings pages](settings.md)
and lists them under it, among them one page for the engines and the machines they run on; on a window shorter than
full HD the list scrolls while they are open. The foot of the rail lists your enabled
engines, one per line, each with a green dot — orange when its binary or model is no
longer where its path says. A disabled engine is not listed; when all of
them are disabled, one grey line says **No engine enabled**. Any of these lines leads to
**Settings › Engines**. With [correspondence](correspondence.md) on and a search running, a
**Correspondence** line under them shows the searches in use out of the slots (`1/2`), and
pointing at it lists the rest. In the foot's right-hand corner are the `?`, which opens the
Help menu upwards, and the connection dot: green while the app is live, orange while it
connects, red while it is offline.

The bar across the top belongs to the page. It shows the page's title, with the places
above it as links (`Library › Import`), then the page's own buttons on the right, then a
clock icon for your latest game, then the
analysis queue (`Idle 0/0`, or a spinner and a meter while it works, with **Pause** and
**Clear** beside it while there is something to pause or clear), and last the **Hide
engine** switch ([Hide the engine](settings.md#hide-the-engine)).

The latest game is the one you played last, wherever you are, so after a game you are one
click from its review. It goes by when the game was played, not when it was imported, so
importing old games does not take it over. Hold the pointer over it to see the opponent and
how long ago it was played. A blue dot on it means this browser has not opened that game
yet.

On a phone the rail is behind the ☰ and slides in with the same contents. A page opened from
a list, such as a game, shows `‹ Games` instead of the ☰ to take you back. The page's
buttons move to a row under the bar.

## Install it as an app

Blunderbase can sit on your home screen or in your dock and open in a window of its own,
without the browser's bars. It is the same app on the same server, so it needs the
connection it always needed.

- **iPhone and iPad** (Safari): **Share › Add to Home Screen**.
- **Android** (Chrome): **⋮ › Add to home screen › Install**.
- **Computer** (Chrome or Edge): the install icon at the right end of the address bar.

Chrome and Edge offer it only over HTTPS, or on the machine Blunderbase runs on
([Deploy behind a reverse proxy](../operate/deploy.md)). On an iPhone or iPad the installed
app does not share Safari's sign-in, so you sign in once more there. For an app that brings
its own server, see [the desktop application](../operate/install.md#the-desktop-application).

## Register your engines

On its first start Blunderbase looks for Stockfish on this machine and, when it finds one,
registers it as the analysis engine. The Docker image always has one; on a desktop it is
found when Stockfish is installed. Open **Settings › Engines** to check: a `stockfish` row
there means analysis already works.

Add engines by hand on the same page for Maia, if you want human-move predictions, for
another engine, or when no Stockfish was found. The first engine of each kind takes its job by
itself; nothing is analysed until the Analysis job has one. Where the binaries come from is in
[Engines](../operate/engines.md).

## Import games

Open **Library › Import**, type your username into the Lichess, chess.com or FICS box and
press **Connect**. Or drop a PGN file anywhere in the window. Both are covered in
[Library](library.md#import).

## What happens automatically

Every game that arrives is queued for a Stockfish pass, so evaluations fill in
behind a sync. The [Dashboard](dashboard.md) shows what is waiting and what is running.

## Switch on what else you need

A new installation shows what everyone uses and leaves three parts off:
[correspondence](correspondence.md), the [AI assistant](coach.md), which adds its panels
to the [Board](board.md) — the analysis board itself is always there — and the
[repertoire](repertoire.md), a place for the openings you mean to play. Each is one switch under **Settings › General › Features**, with a sentence
on what it gives you; see [Features](settings.md#features). They take effect at once, and
switching one off again deletes nothing.

## Where to find help

A five-step tour runs the first time the app is opened; **Show the tour again** in the
Help menu, the `?` at the foot of the rail, replays it. **Manual for this page**, in the
same menu, opens this manual at the chapter for the screen you are on. The `?` key, or
**Keyboard shortcuts** in the Help menu, lists the keys that work there. The menu ends with the version, a link to
what changed in it, and the source on GitHub.
