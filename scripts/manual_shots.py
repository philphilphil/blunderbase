"""Take the manual's screenshots, annotated, in English and German.

    uv run --with playwright==1.63.0 --with pillow==13.0.0 \\
        python scripts/manual_shots.py [--only NAME ...]

`make manual-shots` is the same after building the web app. Every shot is one entry of `SHOTS`
below: where to go, what to crop to and what to point at. It is taken once per language of the
manual, in the dark theme, into `manual/<language>/assets/shots/<name>.webp`.

Annotations are drawn over the live page just before the picture, from where their targets
are at that moment, so they move with the UI. A target that is not there, or is there twice,
fails the run rather than leaving a number pointing at nothing. The pictures hold no words of
ours, only numbers: the page explains them in a list under the picture.

The classes the table is written in, and everything that turns an entry into a picture, are in
`manual_camera.py`. The library in the pictures is a throwaway one that `manual_library.py`
builds from `data/demo.db`. The server cannot reach the network (`offline_server.py`) and nor
can the page, and no engine starts; a run in which any of them tried is a failed run.

`screenshots.py` takes the README's and the website's pictures, and lends this its server and
its hero game.
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

from manual_camera import (
    LOCALES,
    Arrow,
    Box,
    Click,
    Marker,
    Named,
    Nth,
    Press,
    Shot,
    ShotError,
    Type,
    Wait,
    save,
    take,
)
from manual_library import PAGE_SIZE, build, copy_demo, environment, install_dummies
from offline_server import refuse_outbound
from screenshots import DEMO, DIST, ROOT, free_port, serve, stop

SHOTS_DIR = "assets/shots"
PAGE_SIZE_KEY = "blunderbase.gamesPageSize"

TITLE_BAR = '[data-shot="title-bar"]'
PAGE = '[data-shot="page-body"]'
DIALOG = '[role="dialog"]'

HERO = "/games/{game}?ply={ply}"
# Where the hero blunders, for the engine's better line under the move.
BLUNDER = "/games/{game}?ply=37"
# Wide enough for the game screen's right half to be as wide as the manual.
GAME_WINDOW = (1760, 1048)
MOVES_COLUMN = '[data-testid="moves-column"]'
GRAPH = '[data-shot="graph-pane"]'
MAIA_LEVEL = Named("combobox", "Maia level", within='[data-shot="maia-pane"]')
LIVE_SWITCH = Named("switch", "Live")
BOOK = Named("combobox", "Book")
KEPT_LINE = '[data-testid="kept-variation"]'
BETTER_LINE = '[data-testid="better-line"]'
# The slot at the right end of the two rows with the players' names.
ABOVE_BOARD = '[data-shot="player-row-tools"][data-side="black"]'
BELOW_BOARD = '[data-shot="player-row-tools"][data-side="white"]'
GAME_LINE = (
    '[data-shot="game-trail"]',
    '[data-testid="game-header"] a[href*="collection="]',
)
ACTIONS = (Named("button", "Annotate"), Named("button", "More for this game"))

SYNC_ALL = Named("button", "Sync all")
RAIL = '[data-testid="rail-middle"]'
FILTERS = '[data-shot="games-filters"]'
# From the first to the last. The two the address sets are left out: their labels name the value.
FILTER_BUTTONS = (
    Named("radiogroup", "Whose games", within=FILTERS),
    *(
        Named("button", name, within=FILTERS)
        for name in ("Date", "Source", "Opening", "Time control", "Opponent", "Analysis")
    ),
    Named("button", "Collection", within=FILTERS),
)
FILTER_COMMANDS = (
    Named("button", "Clear {active}", values={"active": 2}),
    Named("button", "Save filter…"),
)
FOOTER = '[data-shot="table-footer"]'
GAME_TICK = '[data-games-row] [role="checkbox"]'
CARD = '[data-shot="collection-card"]'
FICS = '[data-source="fics"]'
LICHESS = '[data-source="lichess"]'
IN_RAIL = Named("checkbox", "Show in the rail, under Collections")
MOVES_FROM_HERE = '[data-shot="explorer-moves"]'
FILTER_LINES = Named("textbox", "Filter lines by a move or a word from a comment")
PREPARED = '[data-shot="repertoire-lines"]'
# From the first field, with its label, to the last.
STATS_FILTERS = (Nth('[data-shot="stats-field"]'), Named("combobox", "Collection"))
CAPACITY = '[data-testid="correspondence-capacity"]'
ROLES = '[data-shot="engine-roles"]'

SHOTS: tuple[Shot, ...] = (
    Shot(
        "dashboard",
        "/",
        # One row of the worst moments, of the two there are.
        crop=(TITLE_BAR, Nth('[data-shot="worst-moment"]')),
        columns="#main-content",
        # Tall enough for the crop and no taller than wide, so not grown: an upright window of
        # this width shows a single column (`stacked` in index.css).
        viewport=(1240, 1100),
        annotations=(
            Box(SYNC_ALL),
            Marker(1, SYNC_ALL, side="below", align="end"),
            Marker(2, Named("heading", "Rating")),
            Marker(3, Named("heading", "Worst recent moments")),
            Marker(4, Named("heading", "Recent games")),
            Marker(5, Named("heading", "Analysis queue")),
            Marker(6, Named("heading", "Last {days} days", values={"days": 30})),
        ),
    ),
    Shot(
        "game-controls",
        "/games?page={page}",
        crop=(TITLE_BAR, '[data-testid="board-column"]'),
        columns='[data-testid="board-column"]',
        # The way a person opens it, from its row in Games: its address alone would show
        # neither the way back to the list nor the arrows to the games either side.
        steps=(
            Click(Nth("[data-games-row]", "{row}")),
            Wait('[data-testid="board-column"]'),
            Press("ArrowRight", "{ply}"),
        ),
        viewport=(1760, 1048),
        storage={PAGE_SIZE_KEY: str(PAGE_SIZE)},
        annotations=(
            Marker(1, Named("link", "Games", within=TITLE_BAR)),
            Box(GAME_LINE),
            Marker(2, GAME_LINE, side="right"),
            Box(ABOVE_BOARD),
            Marker(3, ABOVE_BOARD),
            Box(BELOW_BOARD),
            Marker(4, BELOW_BOARD),
            Box(ACTIONS),
            Marker(5, ACTIONS, side="right"),
            Marker(6, Named("group", "Move navigation")),
            Marker(7, Named("group", "Flagged moves")),
        ),
    ),
    Shot(
        "game-panels",
        HERO,
        crop=MOVES_COLUMN,
        viewport=GAME_WINDOW,
        annotations=(
            Marker(1, MAIA_LEVEL, side="right"),
            Marker(2, LIVE_SWITCH, side="right"),
            Marker(3, Named("heading", "Moves", within=MOVES_COLUMN), side="right"),
            Marker(4, Named("tablist", "Book and notes"), side="right"),
            Marker(5, Named("tablist", "Graph"), side="right"),
        ),
    ),
    Shot(
        "game-moves",
        BLUNDER,
        # The pinned line loads after the game.
        steps=(Wait(KEPT_LINE), Wait(BETTER_LINE)),
        crop='[data-testid="move-list"]',
        # Its left edge is the gutter between the board and the column.
        margin=(0, 0, 0, 28),
        viewport=GAME_WINDOW,
        annotations=(
            Marker(1, Named("heading", "Moves", within=MOVES_COLUMN), side="right"),
            Marker(2, KEPT_LINE),
            Marker(3, BETTER_LINE),
        ),
    ),
    Shot(
        "game-graph",
        BLUNDER,
        crop=GRAPH,
        viewport=GAME_WINDOW,
        annotations=(Arrow(Named("checkbox", "only mine"), side="left"),),
    ),
    Shot(
        "game-move-time",
        BLUNDER,
        steps=(Click(Named("tab", "Move time")),),
        crop=GRAPH,
        viewport=GAME_WINDOW,
        annotations=(),
    ),
    Shot(
        "game-book",
        "/games/{game}?ply=5",
        steps=(Wait(MOVES_COLUMN), Press("b"), Wait(BOOK)),
        crop='[data-testid="notes-track"]',
        viewport=(1800, 820),
        annotations=(Arrow(BOOK, side="left"),),
    ),
    Shot(
        "game-engine",
        HERO,
        crop='[data-testid="maia-panel"]',
        viewport=GAME_WINDOW,
        annotations=(
            Marker(1, LIVE_SWITCH, side="right"),
            Marker(2, Named("combobox", "Line preview")),
            Marker(3, Named("button", "Analyse game…"), side="below"),
        ),
    ),
    Shot(
        "game-analyse",
        HERO,
        steps=(Click(Named("button", "Analyse game…")),),
        crop=DIALOG,
        viewport=GAME_WINDOW,
        annotations=(),
    ),
    Shot(
        "game-retry",
        HERO,
        steps=(Click(Named("button", "Retry mistakes")),),
        crop='[data-testid="retry-bar"]',
        viewport=GAME_WINDOW,
        annotations=(
            Marker(1, Named("radiogroup", "Which mistakes to retry")),
            Marker(2, Named("switch", "Notes"), side="below"),
            Marker(3, (Named("button", "Hint"), Named("button", "Skip")), side="right"),
        ),
    ),
    Shot(
        "game-practise",
        HERO,
        steps=(Click(Named("button", "Practise…")),),
        crop=DIALOG,
        viewport=GAME_WINDOW,
        annotations=(),
    ),
    Shot(
        "game-note",
        HERO,
        steps=(Click(Named("button", "Annotate")),),
        crop=('[data-testid="notes-track"]', '[data-testid="note-composer"]'),
        viewport=(1760, 900),
        annotations=(
            Marker(1, Named("group", "Symbols"), side="below"),
            Marker(2, Named("textbox", "Note text"), side="right", inside=True),
            Marker(3, Named("textbox", "Tags"), side="right", inside=True),
            Marker(4, Named("tablist", "Book and notes"), side="right"),
        ),
    ),
    Shot(
        "rail",
        "/games",
        crop=Named("navigation", "Sections"),
        viewport=(1240, 800),
        annotations=(
            Marker(1, '[data-shot="palette-key"]'),
            Marker(2, '[data-shot="rail-fold"]', side="right", align="start", inside=True),
            Marker(3, f'{RAIL} a[href="/collections"]', side="right", inside=True),
            Marker(4, f'{RAIL} a[href="/settings"]', side="right", inside=True),
            Marker(5, Named("button", "Help"), side="above"),
        ),
    ),
    Shot(
        "games-filters",
        "/games?color=black&outcome=loss",
        crop=FILTERS,
        margin=(10, 10, 10, 10),
        viewport=(1370, 700),
        annotations=(
            Box(FILTER_BUTTONS),
            Marker(1, FILTER_BUTTONS, side="right", align="end", inside=True),
            Marker(2, FILTER_COMMANDS),
            Marker(3, Named("textbox", "Search games"), side="right", inside=True),
        ),
    ),
    Shot(
        "games-selection",
        "/games",
        steps=(Click(Nth(GAME_TICK, 1)), Click(Nth(GAME_TICK, 2))),
        crop=(Nth("[data-games-row]"), FOOTER),
        columns=FOOTER,
        viewport=(1400, 460),
        annotations=(
            Marker(1, Named("button", "Add to"), side="above"),
            Marker(2, Named("button", "Queue analysis"), side="above"),
            Marker(3, Named("button", "Delete…", context="button"), side="above"),
        ),
    ),
    Shot(
        "collections",
        "/collections",
        crop=(Named("radiogroup", "How to show the collections"), Nth(CARD, 0), Nth(CARD, 1)),
        margin=(10, 10, 10, 10),
        viewport=(1180, 600),
        annotations=(
            Marker(1, Named("radiogroup", "How to show the collections"), side="right"),
            Marker(2, Nth('[data-shot="collection-rule"]', 0), side="right", inside=True),
        ),
    ),
    Shot(
        "collection-rule",
        "/games?eco=B1",
        steps=(
            Click(Named("button", "Make a collection…")),
            Type("Caro-Kann", into=Named("textbox", "Name", within=DIALOG)),
        ),
        crop=(IN_RAIL, Named("button", "Create collection")),
        columns=DIALOG,
        margin=(12, 0, 16, 0),
        viewport=(1080, 1100),
        annotations=(
            Marker(1, IN_RAIL, side="right"),
            Marker(2, Named("switch", "Add new games that match"), side="right"),
        ),
    ),
    Shot(
        "explorer",
        "/explorer?line=e2e4",
        # As far down as three of the games.
        crop=(Named("radiogroup", "Games from"), Nth('[data-shot="game-in-line"]', 2)),
        columns=MOVES_FROM_HERE,
        margin=(34, 10, 6, 8),
        viewport=(1505, 940),
        annotations=(
            Marker(1, Named("radiogroup", "Games from"), side="right"),
            Marker(
                2, (Named("radiogroup", "Colour"), Named("combobox", "Collection")), side="right"
            ),
            Marker(3, Named("table", "Continuations"), side="right", align="start", inside=True),
            Marker(4, Named("link", "Open in Games")),
        ),
    ),
    Shot(
        "repertoire-from-here",
        "/repertoire?line=e2e4",
        crop=(
            Named("radiogroup", "How to show the repertoire"),
            Nth(f'{PREPARED} [role="row"]', 12),
        ),
        columns=PREPARED,
        margin=(10, 10, 8, 8),
        viewport=(1465, 900),
        annotations=(
            Marker(1, Named("button", "Next fork")),
            Marker(2, Named("combobox", "Collection"), side="right"),
        ),
    ),
    Shot(
        "repertoire-lines",
        "/repertoire?line=e2e4,e7e5,g1f3",
        steps=(Click(Named("radio", "All lines")),),
        crop=PREPARED,
        margin=(10, 10, 0, 8),
        viewport=(1463, 680),
        annotations=(
            Marker(1, FILTER_LINES, side="right", inside=True),
            Marker(2, Named("button", "No answer yet"), side="below"),
        ),
    ),
    Shot(
        "repertoire-comment",
        "/repertoire?line=e2e4,c7c6",
        crop='[data-shot="repertoire-comment"]',
        margin=(4, 4, 4, 4),
        viewport=(1488, 1100),
        annotations=(
            Marker(1, Named("button", "Promote to main"), side="right"),
            Marker(2, Named("button", "Delete branch")),
        ),
    ),
    Shot(
        "stats",
        "/stats",
        crop=('[data-shot="stats-scope"]', '[data-shot="trend-panel"]'),
        margin=(10, 10, 10, 10),
        viewport=(1240, 700),
        annotations=(
            Box(STATS_FILTERS),
            Marker(1, STATS_FILTERS, side="right"),
            Marker(2, Named("switch", "vs previous window")),
            Marker(3, Named("group", "What the chart shows"), side="right", inside=True),
        ),
    ),
    Shot(
        "stats-blunders",
        "/stats",
        crop='[data-shot="blunder-causes"]',
        grow=PAGE,
        margin=(6, 10, 10, 10),
        viewport=(1240, 700),
        annotations=(),
    ),
    Shot(
        "notes",
        "/notes",
        crop=('[data-tour="notes"]', Nth("[data-note-id]", 3)),
        margin=(36, 10, 10, 10),
        viewport=(1240, 800),
        annotations=(
            Marker(1, Named("radiogroup", "How to show the notes"), side="above"),
            Marker(2, Named("textbox", "Filter notes")),
            Marker(3, Nth(Named("button", "Rewrite this note"), 1), side="below"),
            Marker(4, Nth('[data-note-id] a[href*="/games/"]', 1), side="right"),
            Marker(5, Nth('[data-note-id] a[href*="/explorer"]', 0), side="right"),
        ),
    ),
    Shot(
        "board-setup",
        "/board",
        steps=(
            Click(Named("button", "Set up…")),
            Type("1. e4 e5 2. f4", into=Named("textbox", "FEN or PGN to set up")),
        ),
        crop=(Named("button", "Set up…"), '[data-shot="set-up-board"]'),
        columns='[data-shot="set-up-board"]',
        # The form opens upwards, over the board, from the button under it.
        margin=(0, 0, 44, 0),
        # Narrow for its height, so that the board leaves room under its bar for the arrow.
        viewport=(1300, 900),
        annotations=(Arrow(Named("button", "Set up…"), side="below"),),
    ),
    Shot(
        "board-panels",
        "/board",
        steps=(
            Click(Named("button", "Set up…")),
            Type(
                "1. e4 c6 2. d4 d5 3. e5 (3. Nc3 dxe4 4. Nxe4 Bf5 (4... Nf6 5. Nxf6+ exf6) "
                "5. Ng3 Bg6) (3. exd5 cxd5 4. Bd3) 3... Bf5 4. Nf3 e6 5. Be2 c5 6. Be3 *",
                into=Named("textbox", "FEN or PGN to set up"),
            ),
            Click(Named("button", "Set up")),
            Wait(Nth('[data-testid="side-line"]')),
        ),
        crop='[data-testid="board-panes"]',
        # Its left edge is the divider beside the board.
        margin=(0, 0, 0, 28),
        viewport=(1600, 540),
        annotations=(
            Marker(1, LIVE_SWITCH, side="right"),
            Marker(2, Named("heading", "Moves"), side="right"),
            Marker(3, Nth('[data-testid="side-line"]', 1)),
            Marker(4, Named("tablist", "Board panels"), side="right"),
        ),
    ),
    Shot(
        "correspondence",
        "/correspondence",
        crop=(TITLE_BAR, PAGE),
        viewport=(1240, 712),
        annotations=(
            Marker(1, Named("button", "Import PGN…"), side="below"),
            Marker(2, Named("button", "New game…"), side="below"),
            Marker(3, CAPACITY, side="right", inside=True),
        ),
    ),
    Shot(
        "correspondence-tree",
        "/correspondence/{correspondence}",
        crop='[data-shot="correspondence-tree"]',
        viewport=(2200, 800),
        annotations=(
            Marker(1, '[data-shot="tree-eval"]', side="below", align="end"),
            Marker(2, Nth('[data-shot="tree-below"]', 0), side="left"),
            Marker(3, Named("button", "Expand…")),
        ),
    ),
    Shot(
        "correspondence-search",
        "/correspondence/{correspondence}",
        crop='[data-shot="correspondence-search"]',
        viewport=(2000, 420),
        annotations=(
            Marker(1, Named("button", "Search with…")),
            Marker(2, Named("button", "Pin")),
        ),
    ),
    Shot(
        "import-accounts",
        "/library/import",
        crop=(
            LICHESS,
            '[data-source="chesscom"]',
            FICS,
            Named("switch", "Sync automatically"),
        ),
        margin=(10, 10, 10, 10),
        viewport=(1240, 900),
        annotations=(
            Marker(
                1, Named("checkbox", "Include in sync", within=LICHESS), side="right", inside=True
            ),
            Marker(2, Named("textbox", "Username", within=LICHESS), side="right", inside=True),
            Marker(3, Named("button", "Sync", within=LICHESS)),
            Marker(4, Named("button", "Connect Lichess"), side="right"),
            Marker(5, Named("textbox", "Minutes between syncs"), side="above"),
        ),
    ),
    Shot(
        "analysis",
        "/analysis",
        crop=PAGE,
        grow=PAGE,
        viewport=(1240, 700),
        annotations=(
            Marker(1, Named("heading", "Coverage"), side="right"),
            Marker(2, Named("button", "Backfill")),
            Marker(3, Named("button", "Fill missing levels")),
            Marker(4, Named("button", "Clear the queue")),
            Marker(5, Named("button", "Retry them all")),
        ),
    ),
    Shot(
        "settings-features",
        "/settings/general",
        crop="#features",
        grow=PAGE,
        margin=(4, 4, 6, 4),
        viewport=(1100, 700),
        annotations=(
            Marker(1, Named("switch", "Correspondence"), side="below"),
            Marker(2, Named("switch", "AI assistant"), side="below"),
            Marker(3, Named("switch", "Repertoire"), side="below"),
            Marker(4, Named("switch", "Maia"), side="below"),
            Marker(5, Named("switch", "Note sharing"), side="below"),
        ),
    ),
    Shot(
        "board-settings",
        HERO,
        steps=(Click(Named("button", "Board settings")),),
        crop=DIALOG,
        viewport=(1240, 760),
        annotations=(
            Marker(1, Named("tab", "Board", within=DIALOG), side="right", inside=True),
            Marker(2, Named("tab", "Eval graph", within=DIALOG), side="right", inside=True),
            Marker(3, Named("tab", "Line preview", within=DIALOG), side="right", inside=True),
        ),
    ),
    Shot(
        "assistant-keys",
        "/settings/ai",
        crop='[data-shot="mcp-keys"]',
        margin=(4, 4, 4, 4),
        viewport=(1040, 700),
        annotations=(
            Marker(1, Named("textbox", "New key name"), side="right"),
            Marker(2, Named("button", "Create", context="button")),
            Marker(3, Named("button", "Revoke…", context="button")),
        ),
    ),
    Shot(
        "engines",
        "/settings/engines",
        crop=(ROLES, '[data-tour="engines"]'),
        margin=(10, 4, 4, 4),
        viewport=(1240, 1000),
        annotations=(
            Marker(1, Named("heading", "What runs what"), side="right", inside=True),
            Marker(2, Named("button", "This server or PC"), side="right", inside=True),
            Marker(3, Named("button", "Remote runner"), side="above"),
        ),
    ),
    Shot(
        "engines-machine",
        "/settings/engines",
        crop='[data-testid="local-machine"]',
        margin=(10, 10, 10, 10),
        viewport=(1240, 900),
        annotations=(
            Marker(1, "#analysis-concurrency", side="right"),
            Marker(2, '[data-testid="core-budget"]'),
        ),
    ),
    Shot(
        "engines-runner",
        "/settings/engines",
        steps=(Click(Named("button", "Remote runner")),),
        crop='[data-shot="add-runner"]',
        margin=(4, 4, 4, 4),
        viewport=(1240, 900),
        annotations=(
            Marker(1, "#add-runner-name", side="right", inside=True),
            Marker(2, "#add-runner-slots", side="right", inside=True),
        ),
    ),
)


def main() -> int:
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--only", nargs="+", metavar="NAME", help="take these shots only")
    parser.add_argument("--out", type=Path, default=ROOT / "manual", help="the manual's folder")
    args = parser.parse_args()

    if not DEMO.exists():
        print("manual-shots: no data/demo.db — run `make data/demo.db` first", file=sys.stderr)
        return 1
    if not (DIST / "index.html").exists():
        print("manual-shots: no web/dist — run `cd web && pnpm build` first", file=sys.stderr)
        return 1
    if unknown := set(args.only or ()) - {shot.name for shot in SHOTS}:
        print(f"manual-shots: no shot called {', '.join(sorted(unknown))}", file=sys.stderr)
        return 1
    shots = [shot for shot in SHOTS if not args.only or shot.name in args.only]

    failed: list[str] = []
    with tempfile.TemporaryDirectory(prefix="blunderbase-manual-shots-") as name:
        folder = Path(name).resolve()
        env = environment(folder)
        os.environ.clear()
        os.environ.update(env)
        log = folder / "refused.log"
        refuse_outbound(log)
        install_dummies(folder, log)
        copy_demo(folder / "library.db")
        library = build(folder / "library.db")

        refused: list[str] = []
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        program = [str(ROOT / "scripts/offline_server.py"), str(log), library.now.isoformat()]
        server = serve(port, program, env)
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                for shot in shots:
                    for locale in LOCALES:
                        try:
                            png = take(browser, shot, locale, library, base, refused)
                        except (ShotError, PlaywrightError) as error:
                            failed.append(f"{shot.name} ({locale}): {error}")
                            continue
                        target = args.out / locale / SHOTS_DIR / f"{shot.name}.webp"
                        save(png, target)
                        print(f"wrote {target} ({target.stat().st_size / 1000:.0f} KB)")
                browser.close()
        finally:
            stop(server)
        if log.exists():
            refused.extend(log.read_text(encoding="utf-8").splitlines())
    failed.extend(f"not allowed while taking pictures: {line}" for line in refused)
    for line in failed:
        print(f"manual-shots: {line}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
