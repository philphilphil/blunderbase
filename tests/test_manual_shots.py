"""The manual's screenshots and the app's links into it, held to what is really there.

`make docs --strict` fails on a picture a page names and nobody took. What it cannot see is
the rest: a picture nothing shows any more, one that exists in only one language, a shot in
`scripts/manual_shots.py` whose file was never committed, or a Manual link in the app whose
heading has been renamed.

The script finds what it photographs by label and by attribute, and looking for them takes a
browser. So the table is also held to the app's source: every label must still be one of its
strings, every attribute still in its code, and the library must still build. A change to the
app that would break a shot fails here, in the pull request that makes it, and says which.
Nothing here starts a browser or reads the demo library.
"""

from __future__ import annotations

import ast
import importlib
import re
import subprocess
import sys
import unicodedata
from functools import cache
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[1]
MANUAL = ROOT / "manual"
SCRIPTS = ROOT / "scripts"
WEB = ROOT / "web" / "src"
LANGUAGES = ("en", "de")

SHOT = re.compile(r"assets/shots/([\w-]+\.webp)")
# A manual page in the app's code, however it is handed over: `manual="guide/game"`, one arm
# of a conditional, or an argument of `manualUrl`.
LINK = re.compile(r"""["']((?:guide|operate)/[a-z-]+)(?:#([\w-]+))?["']""")


def files(language: str) -> set[str]:
    return {path.name for path in (MANUAL / language / "assets" / "shots").glob("*")}


def referenced(language: str) -> set[str]:
    return {
        name
        for page in (MANUAL / language).rglob("*.md")
        for name in SHOT.findall(page.read_text(encoding="utf-8"))
    }


@pytest.fixture
def camera(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """The scripts, which must be readable without Playwright and Pillow."""
    monkeypatch.syspath_prepend(str(SCRIPTS))
    monkeypatch.setitem(sys.modules, "playwright", None)
    monkeypatch.setitem(sys.modules, "PIL", None)
    return importlib.import_module("manual_camera")


@pytest.fixture
def shots(camera: ModuleType) -> tuple:
    return importlib.import_module("manual_shots").SHOTS


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_shot_a_page_shows_exists(language: str) -> None:
    assert referenced(language) <= files(language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_shot_is_shown_on_a_page(language: str) -> None:
    unused = files(language) - referenced(language)
    assert not unused, f"nothing in manual/{language} shows {sorted(unused)}"


def test_both_languages_have_the_same_shots() -> None:
    assert files("en") == files("de")


def test_the_table_and_the_files_agree(shots: tuple) -> None:
    names = {f"{shot.name}.webp" for shot in shots}
    assert names == files("en"), "run `make manual-shots`, or delete the leftovers"


def width_of(picture: Path) -> int:
    """A WebP's width, from the header of its one VP8 frame."""
    header = picture.read_bytes()[:30]
    assert header[12:16] == b"VP8 ", f"{picture} is not a lossy WebP"
    return int.from_bytes(header[26:28], "little") & 0x3FFF


@pytest.mark.parametrize("language", LANGUAGES)
def test_small_pictures_are_shown_at_their_own_size(camera: ModuleType, language: str) -> None:
    """The files hold two pixels for every one of the page's. One narrower than the text would
    be shown twice as large as the app, unless the page says how wide it is."""
    for page in (MANUAL / language).rglob("*.md"):
        text = page.read_text(encoding="utf-8")
        for name, attributes in re.findall(SHOT.pattern + r"\)(?:\{([^}]*)\})?", text):
            width = width_of(MANUAL / language / "assets" / "shots" / name)
            if width < camera.FILE_WIDTH:
                assert f"width={width // 2}" in (attributes or "").split(), (
                    f"{page} must show {name} with {{ width={width // 2} }} after it"
                )


# --- what the table points at ------------------------------------------------

FIX = "change its target in scripts/manual_shots.py and take it again (`make manual-shots only={}`)"
# What a selector may be made of. Not classes, siblings or `:first-child`: they say how
# something looks or where it happens to stand, and move without anybody noticing.
PART = re.compile(r"""\[([\w-]+)(?:([*^]?=)"([^"]*)")?\]|\#([\w-]+)""")


@cache
def app_source() -> str:
    return "\n".join(
        path.read_text(encoding="utf-8")
        for path in sorted(WEB.rglob("*.ts*"))
        if ".test." not in path.name
    )


def in_the_app(name: str, how: str, value: str) -> bool:
    """Whether some component can still have this attribute: written out, or set from an
    expression while the value is a string elsewhere in the code."""
    code = app_source()
    if name == "href":  # what `Link` and `NavLink` make of their `to`
        return value in code
    if not how:
        return re.search(rf"\b{name}[=\s>]", code) is not None
    if how == "=" and f'{name}="{value}"' in code:
        return True
    from_code = re.search(rf"\b{name}=\{{", code) is not None
    return from_code and (
        value in code if how != "=" else re.search(rf"""["']{value}["']""", code) is not None
    )


def test_every_label_a_shot_looks_for_is_the_apps(camera: ModuleType, shots: tuple) -> None:
    catalogs = {language: camera.read_catalog(language) for language in LANGUAGES}
    problems = []
    for shot in shots:
        for target in camera.targets_of(shot):
            if not isinstance(target, camera.Named):
                continue
            key = (target.name, target.context)
            fix = FIX.format(shot.name)
            if missing := [language for language in LANGUAGES if not catalogs[language].get(key)]:
                problems.append(
                    f"{shot.name}: {target} (context {target.context}) is not a string of the app "
                    f"in {', '.join(missing)}. Renamed? Then {fix}. New? Run `pnpm i18n` and "
                    "translate it"
                )
                continue
            # Two buttons can read the same in English and not in German.
            others = {
                context: german
                for (name, context), german in catalogs["de"].items()
                if name == target.name and german != catalogs["de"][key]
            }
            if target.context is None and others:
                problems.append(
                    f"{shot.name}: {target} is also {others} in German. Give it the `context` of "
                    "the one that is meant"
                )
            if set(re.findall(r"\{(\w+)\}", target.name)) != set(target.values):
                problems.append(f"{shot.name}: {target} needs `values` for its placeholders")
    assert not problems, "\n".join(problems)


def test_every_attribute_a_shot_looks_for_is_the_apps(camera: ModuleType, shots: tuple) -> None:
    problems = []
    for shot in shots:
        for target in camera.targets_of(shot):
            selector = target.within if isinstance(target, camera.Named) else target
            if selector == "body":
                continue
            if set(PART.sub("", selector).split()) - {"a"}:
                problems.append(
                    f"{shot.name}: {selector} has more than attributes, ids and links in it. Put a "
                    "`data-shot` on the element instead"
                )
            for name, how, value, by_id in PART.findall(selector):
                if by_id:
                    name, how, value = "id", "=", by_id
                if not in_the_app(name, how, value):
                    problems.append(
                        f"{shot.name}: nothing under web/src has {name}{how}{value} any more. Put "
                        f"it back, or {FIX.format(shot.name)}"
                    )
    assert not problems, "\n".join(problems)


def test_the_table_places_its_numbers_in_order(camera: ModuleType, shots: tuple) -> None:
    """The list under a picture is numbered from 1, so its numbers are too."""
    for shot in shots:
        numbers = [
            number
            for note in shot.annotations
            if (number := getattr(note, "number", None)) is not None
        ]
        assert numbers == list(range(1, len(numbers) + 1)), shot.name


def test_the_library_is_only_written_through_the_services() -> None:
    """The one way that fails when the app changes, instead of leaving rows it cannot read."""
    path = SCRIPTS / "manual_library.py"
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.ImportFrom):
            assert node.module != "backend.db.models", f"{path}:{node.lineno} imports the models"
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            assert node.value.id != "session", (
                f"{path}:{node.lineno} uses the session itself: call a function of "
                "backend/services/ and hand it the session"
            )


def test_the_library_can_be_built(tmp_path: Path) -> None:
    """All of it but the demo's own games, in place of which there is one with the moves the
    script writes about. In a process of its own, since it stops the backend's clock."""
    furnish = """
import os, sys
from datetime import UTC, datetime
from pathlib import Path

import manual_library

folder = Path(sys.argv[1])
os.environ.update(manual_library.environment(folder))
manual_library.install_dummies(folder, folder / "started")

from backend.config import get_settings
from backend.db.migrate import upgrade_to_head
from backend.db.session import session_scope
from backend.services import accounts, collections, import_service
from offline_server import stop_clock

now = datetime(2026, 1, 31, 12, tzinfo=UTC)
upgrade_to_head(get_settings())
with session_scope(get_settings()) as session:
    stop_clock(now)
    import_service.run_import(session, "pgn", text=sys.argv[2], analyze=False)
    accounts.register_account(session, "lichess", "alex_knight")
    manual_library.settle_in(session)
    game = manual_library.furnish(session, 1, 21, now)
    assert game > 1
    names = {collection.name for collection in collections.list_collections(session)}
    assert names == {"Training", "Caro-Kann"}, names
"""
    game = """
[White "Alex Knight"]
[Black "Sofia Costa"]
[Result "*"]

1. e4 d6 2. Nf3 e6 3. d4 Be7 4. Nc3 Bd7 5. Bc4 a6 6. O-O b5 7. Bb3 b4 8. Ne2 a5 9. c3 a4
10. Bc2 bxc3 11. Nxc3 a3 *
"""
    run = subprocess.run(
        [sys.executable, "-c", furnish, str(tmp_path), game],
        cwd=SCRIPTS,
        capture_output=True,
        text=True,
    )
    assert not run.returncode, (
        "scripts/manual_library.py cannot furnish the library of the manual's screenshots any "
        f"more. Move it along with the service that changed:\n{run.stderr[-3000:]}"
    )


def slug(heading: str) -> str:
    """The anchor MkDocs gives a heading (`markdown.extensions.toc.slugify`)."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^\w\s-]", "", text).strip().lower()
    return re.sub(r"[-\s]+", "-", text)


def anchors(page: Path) -> set[str]:
    text = re.sub(r"^```.*?^```", "", page.read_text(encoding="utf-8"), flags=re.M | re.S)
    found = set()
    for heading in re.findall(r"^#{1,6} +(.+?) *$", text, flags=re.M):
        pinned = re.search(r"\{ *#([\w-]+) *\}$", heading)
        found.add(pinned.group(1) if pinned else slug(heading))
    return found


def links() -> set[tuple[str, str]]:
    return {
        match.groups(default="")
        for path in WEB.rglob("*.ts*")
        if ".test." not in path.name
        for match in LINK.finditer(path.read_text(encoding="utf-8"))
    }


def test_the_app_has_manual_links() -> None:
    assert ("guide/dashboard", "") in links()


@pytest.mark.parametrize("language", LANGUAGES)
@pytest.mark.parametrize(("page", "anchor"), sorted(links()))
def test_every_manual_link_lands(language: str, page: str, anchor: str) -> None:
    path = MANUAL / language / f"{page}.md"
    assert path.exists(), f"the app links to {page}, which manual/{language} does not have"
    assert not anchor or anchor in anchors(path), f"no heading #{anchor} in {path}"


def test_the_shots_server_cannot_leave_the_machine(tmp_path: Path) -> None:
    """In a process of its own, since an audit hook cannot be taken off again."""
    attempt = """
import socket, sys
from pathlib import Path
from offline_server import refuse_outbound

refuse_outbound(Path(sys.argv[1]))
with socket.create_server(("127.0.0.1", 0)) as here:
    socket.create_connection(here.getsockname()).close()
for address in (("chess.invalid", 443), ("192.0.2.1", 443)):
    try:
        socket.create_connection(address, timeout=1)
    except PermissionError:
        continue
    raise SystemExit(f"{address} was not refused")
"""
    log = tmp_path / "refused.log"
    subprocess.run([sys.executable, "-c", attempt, str(log)], cwd=SCRIPTS, check=True)
    refused = log.read_text(encoding="utf-8")
    assert "chess.invalid" in refused and "192.0.2.1" in refused
