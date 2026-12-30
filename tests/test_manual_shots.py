"""The manual's screenshots and the app's links into it, held to what is really there.

`make docs --strict` fails on a picture a page names and nobody took. What it cannot see is
the rest: a picture nothing shows any more, one that exists in only one language, a shot in
`scripts/manual_shots.py` whose file was never committed, or a Manual link in the app whose
heading has been renamed. Nothing here starts a browser or reads the demo library.
"""

from __future__ import annotations

import importlib
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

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


def table(monkeypatch: pytest.MonkeyPatch) -> set[str]:
    """The names in the script's table, which must be readable without Playwright."""
    monkeypatch.syspath_prepend(str(SCRIPTS))
    monkeypatch.setitem(sys.modules, "playwright", None)
    return {f"{shot.name}.webp" for shot in importlib.import_module("manual_shots").SHOTS}


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_shot_a_page_shows_exists(language: str) -> None:
    assert referenced(language) <= files(language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_shot_is_shown_on_a_page(language: str) -> None:
    unused = files(language) - referenced(language)
    assert not unused, f"nothing in manual/{language} shows {sorted(unused)}"


def test_both_languages_have_the_same_shots() -> None:
    assert files("en") == files("de")


def test_the_table_and_the_files_agree(monkeypatch: pytest.MonkeyPatch) -> None:
    assert table(monkeypatch) == files("en"), "run `make manual-shots`, or delete the leftovers"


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
