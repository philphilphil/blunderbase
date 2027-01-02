"""Take the screenshots the README and blunderbase.org show, from the demo library.

    uv run --with playwright==1.63.0 python scripts/screenshots.py [--out DIR] [--only NAME ...]

`make screenshots` is the same with the defaults. Every scene is shot twice, `<name>-dark.png`
and `<name>-light.png`, into `docs/screenshots/`, where the README reads them and
`scripts/site.sh` copies them from. They are the size the pages declare on their `<img>` tags:
1920×1080 CSS pixels at a device scale of 2, which is 3840×2160, and for the `phone-` scenes
402×874 at a scale of 3, which is 1206×2622 and an iPhone's screen.

Why the demo and not the owner's library: its names, ratings and notes are already
anonymised (`blunderbase demo create`), it refuses every write so a shot can never change
anything, and anyone with this checkout can rebuild it. It is served the way the Docker
image serves itself — the built web app from `web/dist` inside the API process — on a port
of its own, so it runs beside `make run` instead of replacing it the way `make run-demo`
does.

The scenes are a table below rather than clicks recorded somewhere else, and the game
screen always opens on the same game and ply (`GAME_MOVES`, `GAME_PLY`). A phone scene is the
same web app in a browser that says it is a phone: a narrow window and a touch screen.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

# Playwright is imported where it is used, because `manual_shots.py` borrows the server and
# hero-game code from here and its table is read by a test that runs without a browser.
if TYPE_CHECKING:
    from playwright.sync_api import BrowserContext, Page

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / "data" / "demo.db"
DIST = ROOT / "web" / "dist"
OUT = ROOT / "docs" / "screenshots"
VIEWPORT = {"width": 1920, "height": 1080}
SCALE = 2
PHONE_VIEWPORT = {"width": 402, "height": 874}
PHONE_SCALE = 3
# What the app keeps in the browser, set before the first script runs: the theme, the
# tour marked as seen (the demo keeps that in localStorage, `lib/tour/demoSeen.ts`) and the
# Hide engine switch (`lib/ui/engineVisibility.ts`), which a scene may turn on.
THEME_KEY = "blunderbase.theme"
TOUR_KEY = "blunderbase.tourSeen"
ENGINE_HIDDEN_KEY = "blunderbase.engineHidden"
# The newest game this browser has opened (`components/shell/LatestGame.tsx`). A phone has it,
# so that its crowded title bar goes without the dot that marks a new one.
LATEST_SEEN_KEY = "bb.latestGameSeen"
# Long enough for chessground's move animation and the charts' first transition, which
# finish after the network has gone quiet.
SETTLE_MS = 1200
# The demo's own badge beside the name in the rail (`SideNav.tsx`) is taken out: the
# pictures show the app, not the demo. The collapse button beside it takes over its
# `ml-auto`, which the badge carries in read-only mode, so the row is laid out as it is in
# a normal install.
HIDE_DEMO_BADGE = (
    "[data-demo-badge] { display: none !important }"
    " [data-demo-badge] + button { margin-left: auto }"
)


# The game the game, quiet-game and annotate scenes show, and the ply they open on, chosen by eye
# and fixed so a re-shoot shows the same position as the last one: a 10+5 game of 33 moves
# with notes written on it, opening on White's eleventh move. It is found by its first
# moves, not by its id, because a rebuilt demo numbers its games afresh. A demo built from
# another library may not have it at all, and the script then stops and says so rather
# than shooting some other game — pick one and change these two.
GAME_MOVES = (
    "e2e4 d7d6 g1f3 e7e6 d2d4 f8e7 b1c3 c8d7 f1c4 a7a6 e1g1 b7b5"
    " c4b3 b5b4 c3e2 a6a5 c2c3 a5a4 b3c2 b4c3 e2c3 a4a3 b2b3 c7c5"
).split()
GAME_PLY = 21
# How deep the explorer scene opens: far enough in to be an opening rather than the start
# position, shallow enough that the demo's games still branch into a tree worth showing.
EXPLORER_PLY = 6


@dataclass(frozen=True)
class Hero:
    """Where the scenes that need a position open: the fixed game and ply above, and for
    the explorer the line of `EXPLORER_PLY` moves the most demo games open with."""

    game_id: int
    ply: int
    opening: tuple[str, ...]


@dataclass(frozen=True)
class Scene:
    name: str
    path: Callable[[Hero], str]
    # localStorage entries beyond the theme and the tour, as strings.
    storage: dict[str, str] = field(default_factory=dict)
    # A selector that is on the page once the scene has what it is meant to show.
    ready: str = "main"
    # A button to press first, by its name, for what no address opens.
    press: str | None = None
    # A tab to open first, by the start of its name: the game's tabs carry a count after it.
    tab: str | None = None
    # Shot as a phone shows it.
    phone: bool = False


SCENES: tuple[Scene, ...] = (
    Scene("game", lambda h: f"/games/{h.game_id}?ply={h.ply}", ready=".cg-wrap"),
    Scene(
        "game-quiet",
        lambda h: f"/games/{h.game_id}?ply={h.ply}",
        storage={ENGINE_HIDDEN_KEY: "true"},
        ready=".cg-wrap",
    ),
    Scene(
        "annotate",
        lambda h: f"/games/{h.game_id}?ply={h.ply}",
        ready=".cg-wrap",
        press="Annotate",
    ),
    Scene("notes", lambda h: "/notes"),
    Scene("explorer", lambda h: "/explorer?line=" + ",".join(h.opening), ready=".cg-wrap"),
    Scene("dashboard", lambda h: "/"),
    Scene("games", lambda h: "/games"),
    Scene("stats", lambda h: "/stats"),
    Scene("phone-games", lambda h: "/games", phone=True),
    Scene("phone-game", lambda h: f"/games/{h.game_id}?ply={h.ply}", ready=".cg-wrap", phone=True),
    Scene(
        "phone-eval",
        lambda h: f"/games/{h.game_id}?ply={h.ply}",
        ready=".cg-wrap",
        tab="Eval",
        phone=True,
    ),
)


def pick_hero(path: Path) -> Hero:
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as connection:
        games = [
            (game_id, json.loads(moves))
            for game_id, moves in connection.execute("select id, moves_uci from games")
        ]
    found = [game_id for game_id, moves in games if moves[: len(GAME_MOVES)] == GAME_MOVES]
    if len(found) != 1:
        raise RuntimeError(
            f"{len(found)} games in this demo start with GAME_MOVES; the game scenes need"
            " exactly one — pick a game and set GAME_MOVES and GAME_PLY"
        )
    openings = Counter(tuple(moves[:EXPLORER_PLY]) for _, moves in games)
    opening = next((line for line, _ in openings.most_common() if len(line) == EXPLORER_PLY), ())
    return Hero(game_id=found[0], ply=GAME_PLY, opening=opening)


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def serve_demo(port: int) -> subprocess.Popen:
    env = {
        **os.environ,
        "BLUNDERBASE_DB_PATH": str(DEMO),
        "BLUNDERBASE_RUNTIME_MODE": "demo",
        "BLUNDERBASE_ANALYSIS_WORKERS": "false",
    }
    return serve(port, ["-m", "backend.cli"], env)


def serve(port: int, program: list[str], env: dict[str, str]) -> subprocess.Popen:
    """Run `<program> serve` on `port` under this environment, and wait until it answers."""
    server = subprocess.Popen(
        # This interpreter rather than `uv run`, which would sit between the signal and the
        # server; `uv run --with playwright` has already put the project on its path.
        [sys.executable, *program, "serve", "--host", "127.0.0.1", "--port", str(port)],
        cwd=ROOT,
        env=env,
    )
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if server.poll() is not None:
            raise RuntimeError(f"the server exited with {server.returncode}")
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1):
                return server
        except OSError:
            time.sleep(0.3)
    server.terminate()
    raise RuntimeError("the server did not answer /health within a minute")


def latest_game(port: int) -> int:
    """The game the title bar's latest-game button opens, asked for the way it asks."""
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/games?limit=1") as answer:
        return json.load(answer)["games"][0]["id"]


def stop(server: subprocess.Popen) -> None:
    server.terminate()
    try:
        server.wait(timeout=30)
    except subprocess.TimeoutExpired:
        server.kill()


def remember(context: BrowserContext, storage: dict[str, str]) -> None:
    """Put these entries in localStorage before the page's first script runs."""
    context.add_init_script(
        f"for (const [k, v] of Object.entries({json.dumps(storage)})) localStorage.setItem(k, v)"
    )


def shoot(page: Page, url: str, scene: Scene, target: Path) -> None:
    page.goto(url)
    page.wait_for_load_state("networkidle")
    page.wait_for_selector(scene.ready)
    page.add_style_tag(content=HIDE_DEMO_BADGE)
    if scene.press:
        page.get_by_role("button", name=scene.press, exact=True).click()
    if scene.tab:
        page.get_by_role("tab", name=re.compile(rf"^{scene.tab}\b")).click()
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(SETTLE_MS)
    # The pointer rests off the page, so no hover state or tooltip is in the picture.
    # A phone has none, and moving it there would be what puts one on the page.
    if not scene.phone:
        page.mouse.move(0, VIEWPORT["height"] - 1)
    page.screenshot(path=str(target))


def main() -> int:
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--only", nargs="+", metavar="NAME", help="shoot these scenes only")
    parser.add_argument("--theme", choices=("dark", "light"), help="one theme instead of both")
    args = parser.parse_args()

    if not DEMO.exists():
        print("screenshots: no data/demo.db — run `make data/demo.db` first", file=sys.stderr)
        return 1
    if not (DIST / "index.html").exists():
        print("screenshots: no web/dist — run `cd web && pnpm build` first", file=sys.stderr)
        return 1
    scenes = [s for s in SCENES if not args.only or s.name in args.only]
    unknown = set(args.only or ()) - {s.name for s in SCENES}
    if unknown:
        print(f"screenshots: no scene called {', '.join(sorted(unknown))}", file=sys.stderr)
        return 1
    themes = [args.theme] if args.theme else ["dark", "light"]
    hero = pick_hero(DEMO)
    args.out.mkdir(parents=True, exist_ok=True)

    port = free_port()
    server = serve_demo(port)
    try:
        latest = latest_game(port)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            for theme in themes:
                for scene in scenes:
                    storage = {THEME_KEY: theme, TOUR_KEY: "true", **scene.storage}
                    if scene.phone:
                        storage[LATEST_SEEN_KEY] = str(latest)
                    context = browser.new_context(
                        viewport=PHONE_VIEWPORT if scene.phone else VIEWPORT,
                        device_scale_factor=PHONE_SCALE if scene.phone else SCALE,
                        is_mobile=scene.phone,
                        has_touch=scene.phone,
                        color_scheme=theme,
                        locale="en-GB",
                    )
                    remember(context, storage)
                    page = context.new_page()
                    target = args.out / f"{scene.name}-{theme}.png"
                    shoot(page, f"http://127.0.0.1:{port}{scene.path(hero)}", scene, target)
                    print(f"wrote {target}")
                    context.close()
            browser.close()
    finally:
        stop(server)
    return 0


if __name__ == "__main__":
    sys.exit(main())
