"""What a manual screenshot is made of, and how one is taken.

`manual_shots.py` describes each picture with the classes at the top of this file; the rest of
it opens the page, finds what the description names, draws the numbers and saves the file.

Everything a shot touches is written down as a target, a selector or a label, and nothing as
code, so `tests/test_manual_shots.py` can hold every one of them to the app's source without a
browser. That is what tells whoever renames a button that a picture pointed at it.
"""

from __future__ import annotations

import ast
import io
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal
from urllib.parse import urlsplit

from offline_server import is_local
from screenshots import ROOT, SETTLE_MS, THEME_KEY, remember

# Imported where they are used: the test above reads the table without either installed.
if TYPE_CHECKING:
    from manual_library import Library
    from playwright.sync_api import Browser, Locator, Page

# The languages, with the browser each is read in: dates and numbers follow the browser.
LOCALES = {"en": "en-GB", "de": "de-DE"}
LOCALE_KEY = "blunderbase.locale"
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
    catalog. `values` fill its placeholders (`Last {days} days`), and `context` is the
    message's own, for the labels that have one (`<Trans context="button">`).
    """

    role: str
    name: str
    within: str = "body"
    values: dict[str, object] = field(default_factory=dict)
    context: str | None = None

    def __str__(self) -> str:
        return f'{self.role} "{self.name}" in {self.within}'


@dataclass(frozen=True)
class Nth:
    """One of several alike, counted from 0: a row, a card.

    Only for lists whose order is the library's, which the seed decides. Elsewhere a target
    that is there twice fails the run, since nothing says that the first is the one meant.
    """

    of: str | Named
    index: int | str = 0

    def __str__(self) -> str:
        return f"{self.of} (number {self.index})"


# A string is a CSS selector, of attributes and ids only: they say what an element is, where a
# class says how it looks and `:first-child` where it happens to stand. What has none gets a
# `data-shot` in the app. A tuple of targets is the rectangle around all of them.
Target = str | Named | Nth
Targets = Target | tuple[Target, ...]


@dataclass(frozen=True)
class Marker:
    """A number beside its target: in the middle of that side, or at one end.

    `inside` puts it within that edge instead, for a target that is wider than what it says:
    a row, a field. It must not cover anything there either.
    """

    number: int
    at: Targets
    side: Side = "left"
    align: Align = "center"
    inside: bool = False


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
class Click:
    target: Target


@dataclass(frozen=True)
class Press:
    key: str
    times: int | str = 1


@dataclass(frozen=True)
class Type:
    text: str
    into: Target


@dataclass(frozen=True)
class Wait:
    """Until this is there, where the next step does not wait for it itself."""

    target: Target


Step = Click | Press | Type | Wait


@dataclass(frozen=True)
class Shot:
    """One picture. Its texts may name the library's places: see `places`."""

    name: str
    path: str
    # The picture is the rectangle around these.
    crop: Targets
    annotations: tuple[Annotation, ...]
    # Where the crop holds elements wider than what the shot is about: this one's left and
    # right edges are the picture's.
    columns: Target | None = None
    # How much of the page around the crop is in the picture too, in the page's pixels: above,
    # right, below and left. Room for a number that stands outside.
    margin: tuple[int, int, int, int] = (0, 0, 0, 0)
    # What to do before the picture, for what no address opens.
    steps: tuple[Step, ...] = ()
    viewport: tuple[int, int] = (1280, 800)
    # A scrolling element the window is made tall enough for, to show all of it.
    grow: Target | None = None
    # localStorage entries beyond the theme and the language.
    storage: dict[str, str] = field(default_factory=dict)


def targets_of(shot: Shot) -> Iterator[str | Named]:
    """Every selector and label the shot relies on."""
    steps = (
        step.into if isinstance(step, Type) else step.target
        for step in shot.steps
        if not isinstance(step, Press)
    )
    pointed = (
        note.around if isinstance(note, Box) else note.to if isinstance(note, Arrow) else note.at
        for note in shot.annotations
    )
    for targets in (shot.crop, shot.columns, shot.grow, *pointed, *steps):
        for target in targets if isinstance(targets, tuple) else (targets,):
            if target is not None:
                yield target.of if isinstance(target, Nth) else target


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

    def grown(self, by: float) -> Rect:
        return Rect(self.x - by, self.y - by, self.width + 2 * by, self.height + 2 * by)


# English label and its context to a language's own.
Catalog = dict[tuple[str, str | None], str]


def read_catalog(locale: str) -> Catalog:
    """The app's own translations into `locale`."""
    text = (ROOT / "web/src/locales" / locale / "messages.po").read_text(encoding="utf-8")
    quoted = r'((?:"(?:[^"\\]|\\.)*"\s*)+)'
    entries = re.findall(
        rf"^(?:msgctxt {quoted})?msgid {quoted}msgstr {quoted}", text, re.MULTILINE
    )

    def joined(strings: str) -> str:
        return "".join(ast.literal_eval(line) for line in strings.splitlines() if line)

    return {
        (joined(source), joined(context) or None): joined(translated)
        for context, source, translated in entries
    }


def label(target: Named, locale: str, catalog: Catalog) -> str:
    text = catalog.get((target.name, target.context))
    if not text:
        raise ShotError(f"{target} is not in the {locale} catalog")
    for name, value in target.values.items():
        text = text.replace(f"{{{name}}}", str(value))
    return text


def places(library: Library) -> dict[str, object]:
    """What a path, a selector or a count in the table can name in braces."""
    return {
        "game": library.hero.game_id,
        "ply": library.hero.ply,
        "page": library.page,
        "row": library.row,
        "correspondence": library.correspondence,
    }


class Finder:
    """Where the targets are on this page, in this language."""

    def __init__(self, page: Page, locale: str, library: Library) -> None:
        self.page = page
        self.locale = locale
        self.places = places(library)
        self.catalog = read_catalog(locale)

    def fill(self, text: object) -> str:
        return str(text).format(**self.places)

    def locate(self, target: Target) -> Locator:
        """The one element that is meant, once it is there."""
        from playwright.sync_api import TimeoutError as NotThere

        of = target.of if isinstance(target, Nth) else target
        if isinstance(of, str):
            found = self.page.locator(self.fill(of))
        else:
            name = label(of, self.locale, self.catalog)
            found = self.page.locator(self.fill(of.within)).get_by_role(
                of.role, name=name, exact=True
            )
        one = found.nth(int(self.fill(target.index))) if isinstance(target, Nth) else found.first
        try:
            one.wait_for(state="visible", timeout=TARGET_TIMEOUT_MS)
        except NotThere:
            raise ShotError(f"{target} is not on the page") from None
        if not isinstance(target, Nth) and (count := found.count()) != 1:
            raise ShotError(f"{target} is on the page {count} times")
        return one

    def rect(self, targets: Targets) -> Rect:
        each = targets if isinstance(targets, tuple) else (targets,)
        rects = [Rect(**self.locate(target).bounding_box()) for target in each]
        found = rects[0]
        for rect in rects[1:]:
            found = found.union(rect)
        return found

    def do(self, step: Step) -> None:
        if isinstance(step, Click):
            self.locate(step.target).click()
        elif isinstance(step, Type):
            self.locate(step.into).fill(step.text)
        elif isinstance(step, Wait):
            self.locate(step.target)
        else:
            for _ in range(int(self.fill(step.times))):
                self.page.keyboard.press(step.key)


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
        rect = aim(annotation.around).grown(BOX_PAD * unit)
        return (
            f'<rect x="{rect.x}" y="{rect.y}" width="{rect.width}"'
            f' height="{rect.height}" rx="{5 * unit}" fill="none"'
            f' stroke="{INK}" stroke-width="{BOX_STROKE * unit}"/>'
        )
    if isinstance(annotation, Marker):
        # Beside the outline, where its target has one.
        outlined = Box(annotation.at) in shot.annotations
        distance = GAP + RADIUS + (BOX_PAD if outlined else 0)
        if annotation.inside:
            distance = -(2 * GAP + RADIUS)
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


# --- taking the picture ------------------------------------------------------


def shoot(page: Page, shot: Shot, base: str, finder: Finder) -> bytes:
    """The picture, as PNG at the browser's own scale."""
    page.goto(base + finder.fill(shot.path))
    page.wait_for_load_state("networkidle")
    for step in shot.steps:
        finder.do(step)
        page.wait_for_load_state("networkidle")
    if shot.grow:
        missing = finder.locate(shot.grow).evaluate("e => e.scrollHeight - e.clientHeight")
        width, height = shot.viewport
        page.set_viewport_size({"width": width, "height": height + missing})
    window = Rect(0, 0, page.viewport_size["width"], page.viewport_size["height"])
    # Nothing is lit or explained: the pointer rests on the left edge, where nothing is, and
    # nothing has the focus.
    page.mouse.move(0, window.bottom - 1)
    page.evaluate("document.activeElement?.blur()")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(SETTLE_MS)

    crop = finder.rect(shot.crop)
    if shot.columns:
        columns = finder.rect(shot.columns)
        crop = Rect(columns.x, crop.y, columns.width, crop.height)
    above, right, below, left = shot.margin
    crop = Rect(
        crop.x - left, crop.y - above, crop.width + left + right, crop.height + above + below
    )
    if not window.holds(crop):
        raise ShotError("the picture reaches past the window; make its viewport larger")
    # A picture smaller than the manual is shown at its own size, not blown up.
    unit = max(1.0, crop.width / MANUAL_WIDTH)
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

    def stay_here(route: Any) -> None:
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
        # The server's clock stands still, so the page's does: "3 weeks ago" is worked out here.
        page.clock.set_fixed_time(library.now)
        return shoot(page, shot, base, Finder(page, locale, library))
    finally:
        context.close()
