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

The library is a throwaway copy of `data/demo.db` served as a normal install, because the
demo's read-only mode changes what some screens show. `seed` adds what the shots need and the
demo has not got. The server cannot reach the network (`offline_server.py`) and nor can the
page; a run in which either tried is a failed run.

`screenshots.py` takes the README's and the website's pictures, and lends this its server and
its hero game.
"""

from __future__ import annotations

import argparse
import ast
import io
import os
import re
import secrets
import sqlite3
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Literal
from urllib.parse import urlsplit

from offline_server import is_local, refuse_outbound
from screenshots import (
    DEMO,
    DIST,
    ROOT,
    SETTLE_MS,
    THEME_KEY,
    Hero,
    free_port,
    pick_hero,
    remember,
    serve,
    stop,
)

# Imported where they are used: `tests/test_manual_shots.py` reads the table below without
# either installed.
if TYPE_CHECKING:
    from playwright.sync_api import Browser, Page

SHOTS_DIR = "assets/shots"
# The languages, with the browser each is read in: dates and numbers follow the browser.
LOCALES = {"en": "en-GB", "de": "de-DE"}
LOCALE_KEY = "blunderbase.locale"
PAGE_SIZE_KEY = "blunderbase.gamesPageSize"
PAGE_SIZE = 25
TARGET_TIMEOUT_MS = 10_000

# How wide the manual shows a picture. Annotations are sized in its pixels, so a number is
# the same size on the page whatever the shot is cropped to, and the file holds two real
# pixels for each of them.
MANUAL_WIDTH = 750
FILE_WIDTH = 2 * MANUAL_WIDTH
QUALITY = 72

# Magenta, which the app uses for nothing: blue is the engine's move, red, orange and yellow
# are the marks on a bad one, green and purple are taken as well.
INK = "#e6399b"
OUTLINE = "#1d1e1f"
# All in the manual's pixels.
RADIUS = 9
GAP = 3.5
BOX_PAD = 4
BOX_STROKE = 1.75
ARROW = 26

Side = Literal["left", "right", "above", "below"]
Align = Literal["start", "center", "end"]


# --- what a shot is ----------------------------------------------------------


@dataclass(frozen=True)
class Named:
    """An element by its role and its label, for what no selector finds in both languages.

    `name` is the English label as the code writes it; German is looked up in the app's own
    catalog. `values` fill its placeholders (`Last {days} days`).
    """

    role: str
    name: str
    within: str = "body"
    values: dict[str, object] = field(default_factory=dict)

    def __str__(self) -> str:
        return f'{self.role} "{self.name}" in {self.within}'


# A CSS selector or a `Named`; a tuple of them is the rectangle around all of them.
Target = str | Named
Targets = Target | tuple[Target, ...]


@dataclass(frozen=True)
class Marker:
    """A number beside its target, never on it: in the middle of that side, or at one end."""

    number: int
    at: Targets
    side: Side = "left"
    align: Align = "center"


@dataclass(frozen=True)
class Box:
    """An outline around its target."""

    around: Targets


@dataclass(frozen=True)
class Arrow:
    """An arrow to its target from one side, with a number at its tail if it has one."""

    to: Targets
    side: Side
    number: int | None = None


Annotation = Marker | Box | Arrow


@dataclass(frozen=True)
class Shot:
    name: str
    path: Callable[[Library], str]
    # The picture is the rectangle around these.
    crop: Targets
    annotations: tuple[Annotation, ...]
    # Where the crop holds elements wider than what the shot is about: this one's left and
    # right edges are the picture's.
    columns: Target | None = None
    # What to press before the picture, for what no address opens.
    prepare: Callable[[Page, Library], None] | None = None
    viewport: tuple[int, int] = (1280, 800)
    # A scrolling element the window is made tall enough for, to show all of it.
    grow: str | None = None
    # localStorage entries beyond the theme and the language.
    storage: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Library:
    """The throwaway install: its hero game, how far down Games that is, and a session."""

    hero: Hero
    rank: int
    token: str


# --- the shots ---------------------------------------------------------------

TITLE_BAR = "header:has(+ #main-content)"
SYNC_ALL = Named("button", "Sync all")
# The slot at the right end of the two rows with the players' names.
ABOVE_BOARD = ':nth-match([data-shot="player-row-tools"], 1)'
BELOW_BOARD = ':nth-match([data-shot="player-row-tools"], 2)'
GAME_LINE = (
    '[data-testid="game-header"] > :first-child',
    '[data-testid="game-header"] a[href*="collection="]',
)
ACTIONS = (Named("button", "Annotate"), Named("button", "More for this game"))


def open_from_games(page: Page, library: Library) -> None:
    """Open the hero game the way a person does, from its row in Games, and step to its ply.

    Its address alone would open it too, without the way back to the list and the arrows to
    the games either side.
    """
    page.locator("[data-games-row]").nth(library.rank % PAGE_SIZE).click()
    page.wait_for_url(f"**/games/{library.hero.game_id}")
    page.wait_for_selector(".cg-wrap")
    for _ in range(library.hero.ply):
        page.keyboard.press("ArrowRight")


SHOTS: tuple[Shot, ...] = (
    Shot(
        "dashboard",
        lambda library: "/",
        crop=(TITLE_BAR, "#main-content"),
        viewport=(1240, 600),
        grow="#main-content > div",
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
        lambda library: f"/games?page={library.rank // PAGE_SIZE + 1}",
        crop=(TITLE_BAR, '[data-testid="board-column"]'),
        columns='[data-testid="board-column"]',
        prepare=open_from_games,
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
            Marker(6, Named("group", "Move navigation"), side="below"),
            Marker(7, Named("group", "Flagged moves"), side="below"),
        ),
    ),
)


# --- the library -------------------------------------------------------------


def environment(folder: Path) -> dict[str, str]:
    """This environment with every Blunderbase setting replaced by one of our own.

    The settings are read from the environment, and one left out falls back to the checkout's
    own `data/`, so every path is named and anything the shell had set is dropped.
    """
    kept = {key: value for key, value in os.environ.items() if not key.startswith("BLUNDERBASE_")}
    return {
        **kept,
        "BLUNDERBASE_DATA_DIR": str(folder / "data"),
        "BLUNDERBASE_DB_PATH": str(folder / "library.db"),
        "BLUNDERBASE_WEB_DIST": str(DIST),
        "BLUNDERBASE_MANUAL_DIR": str(folder / "no-manual"),
        "BLUNDERBASE_RUNTIME_MODE": "server",
    }


def copy_demo(target: Path) -> None:
    """Copy the demo through SQLite, which takes what is still in its write-ahead log along."""
    source = sqlite3.connect(f"file:{DEMO}?mode=ro", uri=True)
    copy = sqlite3.connect(target)
    try:
        source.backup(copy)
    finally:
        copy.close()
        source.close()


def seed(database: Path) -> Library:
    """Turn the copied demo into the install the pictures show, through the app's services."""
    # Not at the top: the settings are read from the environment, which `main` replaces first.
    from backend.config import get_settings
    from backend.db.migrate import upgrade_to_head
    from backend.db.session import session_scope
    from backend.db.types import utcnow
    from backend.services import accounts, app_settings, auth, collections, games, import_service

    settings = get_settings()
    if settings.database_path != database.resolve():
        raise RuntimeError(f"about to write to {settings.database_path} instead of {database}")
    upgrade_to_head(settings)
    hero = pick_hero(database)
    with session_scope(settings) as session:
        auth.set_password(session, secrets.token_urlsafe())
        app_settings.set_tour_seen(session, True)
        # Otherwise the server registers whatever Stockfish this machine has.
        app_settings.set_engine_discovery_done(session)
        for account in accounts.list_accounts(session):
            import_service.register_source(account["platform"], "offline_server:nothing_new")
            import_service.run_import(session, account["platform"], username=account["username"])
        # A name that is as good in German.
        collections.create_collection(session, name="Training", game_ids=[hero.game_id])

        mine = games.GameFilters()
        listed = games.search_games(session, mine, limit=games.count_games(session, mine))
        if utcnow() - listed[0].played_at > timedelta(days=21):
            print(
                f"manual-shots: the demo's newest game is from {listed[0].played_at:%Y-%m-%d};"
                " the dashboard is about the last 30 days and will soon be empty. Rebuild it with"
                " `rm data/demo.db && make data/demo.db`",
                file=sys.stderr,
            )
        rank = [game.id for game in listed].index(hero.game_id)
        return Library(hero=hero, rank=rank, token=auth.create_session(session))


# --- finding things ----------------------------------------------------------


class ShotError(Exception):
    """A shot that cannot be taken as the table describes it."""


@dataclass(frozen=True)
class Rect:
    x: float
    y: float
    width: float
    height: float

    @property
    def right(self) -> float:
        return self.x + self.width

    @property
    def bottom(self) -> float:
        return self.y + self.height

    def holds(self, other: Rect) -> bool:
        return (
            self.x <= other.x
            and self.y <= other.y
            and other.right <= self.right
            and other.bottom <= self.bottom
        )

    def union(self, other: Rect) -> Rect:
        x, y = min(self.x, other.x), min(self.y, other.y)
        return Rect(x, y, max(self.right, other.right) - x, max(self.bottom, other.bottom) - y)


def read_catalog(locale: str) -> dict[str, str]:
    """English label to `locale`'s, from the app's own translations.

    One with a context (`msgctxt`) is left out: the same English can mean two things there.
    """
    text = (ROOT / "web/src/locales" / locale / "messages.po").read_text(encoding="utf-8")
    quoted = r'((?:"(?:[^"\\]|\\.)*"\s*)+)'
    entries = re.findall(rf"^(msgctxt .*\n)?msgid {quoted}msgstr {quoted}", text, re.MULTILINE)

    def joined(strings: str) -> str:
        return "".join(ast.literal_eval(line) for line in strings.splitlines() if line)

    return {
        joined(source): joined(translated) for context, source, translated in entries if not context
    }


def label(target: Named, locale: str, catalog: dict[str, str]) -> str:
    if not catalog.get(target.name):
        raise ShotError(f"{target} is not in the {locale} catalog")
    text = catalog[target.name]
    for name, value in target.values.items():
        text = text.replace(f"{{{name}}}", str(value))
    return text


class Finder:
    """Where the targets are on this page, in this language."""

    def __init__(self, page: Page, locale: str, catalog: dict[str, str]) -> None:
        self.page = page
        self.locale = locale
        self.catalog = catalog

    def rect(self, targets: Targets) -> Rect:
        each = targets if isinstance(targets, tuple) else (targets,)
        found = self._one(each[0])
        for target in each[1:]:
            found = found.union(self._one(target))
        return found

    def _one(self, target: Target) -> Rect:
        from playwright.sync_api import TimeoutError as NotThere

        if isinstance(target, str):
            locator = self.page.locator(target)
        else:
            name = label(target, self.locale, self.catalog)
            locator = self.page.locator(target.within).get_by_role(
                target.role, name=name, exact=True
            )
        try:
            locator.first.wait_for(state="visible", timeout=TARGET_TIMEOUT_MS)
        except NotThere:
            raise ShotError(f"{target} is not on the page") from None
        if (count := locator.count()) != 1:
            raise ShotError(f"{target} is on the page {count} times")
        return Rect(**locator.bounding_box())


# --- drawing -----------------------------------------------------------------

# Direction from the target to the annotation.
AWAY: dict[Side, tuple[int, int]] = {
    "left": (-1, 0),
    "right": (1, 0),
    "above": (0, -1),
    "below": (0, 1),
}


def edge(rect: Rect, side: Side, distance: float) -> tuple[float, float]:
    """The point `distance` out from the middle of one side."""
    dx, dy = AWAY[side]
    return (
        rect.x + rect.width / 2 + dx * (rect.width / 2 + distance),
        rect.y + rect.height / 2 + dy * (rect.height / 2 + distance),
    )


def draw_number(number: int, x: float, y: float, unit: float, crop: Rect) -> str:
    radius = RADIUS * unit
    if not crop.holds(Rect(x - radius, y - radius, 2 * radius, 2 * radius)):
        raise ShotError(f"marker {number} falls outside the picture")
    return (
        f'<circle cx="{x}" cy="{y}" r="{radius}" fill="{INK}"'
        f' stroke="{OUTLINE}" stroke-width="{1.5 * unit}"/>'
        f'<text x="{x}" y="{y}" fill="#fff" font-size="{13 * unit}" font-weight="700"'
        f' text-anchor="middle" dominant-baseline="central">{number}</text>'
    )


def draw(annotation: Annotation, shot: Shot, finder: Finder, unit: float, crop: Rect) -> str:
    """One annotation as SVG, in the page's coordinates."""

    def aim(targets: Targets) -> Rect:
        rect = finder.rect(targets)
        if not crop.holds(rect):
            raise ShotError(f"{targets} is not wholly in the picture")
        return rect

    if isinstance(annotation, Box):
        rect, pad = aim(annotation.around), BOX_PAD * unit
        return (
            f'<rect x="{rect.x - pad}" y="{rect.y - pad}" width="{rect.width + 2 * pad}"'
            f' height="{rect.height + 2 * pad}" rx="{5 * unit}" fill="none"'
            f' stroke="{INK}" stroke-width="{BOX_STROKE * unit}"/>'
        )
    if isinstance(annotation, Marker):
        # Beside the outline, where its target has one.
        outlined = Box(annotation.at) in shot.annotations
        distance = GAP + RADIUS + (BOX_PAD if outlined else 0)
        rect = aim(annotation.at)
        x, y = edge(rect, annotation.side, distance * unit)
        if annotation.align != "center":
            end = annotation.align == "end"
            if annotation.side in ("left", "right"):
                y = rect.bottom - RADIUS * unit if end else rect.y + RADIUS * unit
            else:
                x = rect.right - RADIUS * unit if end else rect.x + RADIUS * unit
        return draw_number(annotation.number, x, y, unit, crop)

    rect = aim(annotation.to)
    dx, dy = AWAY[annotation.side]
    tip, neck, tail = (
        edge(rect, annotation.side, distance * unit) for distance in (GAP / 2, GAP / 2 + 8, ARROW)
    )
    # The head's two back corners stand to either side of the shaft.
    wide = 5 * unit
    corners = [(neck[0] + turn * dy * wide, neck[1] + turn * dx * wide) for turn in (-1, 1)]
    points = " ".join(f"{x},{y}" for x, y in (tip, *corners))
    drawn = (
        f'<line x1="{tail[0]}" y1="{tail[1]}" x2="{neck[0]}" y2="{neck[1]}"'
        f' stroke="{INK}" stroke-width="{3 * unit}" stroke-linecap="round"/>'
        f'<polygon points="{points}" fill="{INK}"/>'
    )
    if annotation.number is not None:
        x, y = edge(rect, annotation.side, (ARROW + RADIUS) * unit)
        drawn += draw_number(annotation.number, x, y, unit, crop)
    return drawn


def shoot(page: Page, shot: Shot, library: Library, base: str, finder: Finder) -> bytes:
    """The picture, as PNG at the browser's own scale."""
    page.goto(base + shot.path(library))
    page.wait_for_load_state("networkidle")
    if shot.prepare:
        shot.prepare(page, library)
        page.wait_for_load_state("networkidle")
    if shot.grow:
        missing = page.locator(shot.grow).evaluate("e => e.scrollHeight - e.clientHeight")
        width, height = shot.viewport
        page.set_viewport_size({"width": width, "height": height + missing})
    # The pointer rests on the left edge, where nothing is, so nothing is lit or explained.
    page.mouse.move(0, page.viewport_size["height"] - 1)
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(SETTLE_MS)

    crop = finder.rect(shot.crop)
    if shot.columns:
        columns = finder.rect(shot.columns)
        crop = Rect(columns.x, crop.y, columns.width, crop.height)
    unit = crop.width / MANUAL_WIDTH
    drawn = "".join(draw(annotation, shot, finder, unit, crop) for annotation in shot.annotations)
    page.evaluate(
        "svg => document.body.insertAdjacentHTML('beforeend', svg)",
        '<svg style="position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;'
        f'pointer-events:none;font-family:var(--font-sans)">{drawn}</svg>',
    )
    return page.screenshot(
        clip={"x": crop.x, "y": crop.y, "width": crop.width, "height": crop.height}
    )


def save(png: bytes, target: Path) -> None:
    from PIL import Image

    with Image.open(io.BytesIO(png)) as image:
        picture = image.convert("RGB")
    if picture.width > FILE_WIDTH:
        height = round(picture.height * FILE_WIDTH / picture.width)
        picture = picture.resize((FILE_WIDTH, height), Image.Resampling.LANCZOS)
    target.parent.mkdir(parents=True, exist_ok=True)
    picture.save(target, "WEBP", quality=QUALITY, method=6)


def take(
    browser: Browser, shot: Shot, locale: str, library: Library, base: str, refused: list[str]
) -> bytes:
    """One shot in one language, in a browser of its own."""
    from backend.api.auth import COOKIE_NAME

    width, height = shot.viewport
    context = browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=2,
        color_scheme="dark",
        locale=LOCALES[locale],
        timezone_id="Europe/Berlin",
        # Its requests would not pass through the route below.
        service_workers="block",
    )

    def stay_here(route) -> None:
        if is_local(urlsplit(route.request.url).hostname):
            route.continue_()
        else:
            refused.append(f"browser {route.request.url}")
            route.abort()

    try:
        context.route("**/*", stay_here)
        context.add_cookies([{"name": COOKIE_NAME, "value": library.token, "url": base}])
        remember(context, {THEME_KEY: "dark", LOCALE_KEY: locale, **shot.storage})
        page = context.new_page()
        return shoot(page, shot, library, base, Finder(page, locale, read_catalog(locale)))
    finally:
        context.close()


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
        copy_demo(folder / "library.db")
        library = seed(folder / "library.db")

        refused: list[str] = []
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        server = serve(port, [str(ROOT / "scripts" / "offline_server.py"), str(log)], env)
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
    failed.extend(f"tried to reach the network: {line}" for line in refused)
    for line in failed:
        print(f"manual-shots: {line}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
