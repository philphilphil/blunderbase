"""Links to single notes: who may open one, where it leads, and what a stranger is shown.

The only part of the library that answers without the password, so most of what is checked
here is a refusal: a signature that is not ours, either switch off, a note that is gone and
one that took a gone note's id.
"""

from __future__ import annotations

import json
import re
import struct
import threading
import zlib
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from backend.api.app import create_app
from backend.api.auth import exempt
from backend.api.note_page import CONTENT_POLICY, language
from backend.api.web import reserved
from backend.config import Settings
from backend.db.enums import Platform, Source
from backend.db.migrate import upgrade_to_head
from backend.db.models import Account, AppSetting, Game, Note
from backend.db.session import get_sessionmaker
from backend.mcp.server import build_server
from backend.services import app_settings, board_image, note_links
from backend.services import events as events_service
from backend.services import notes as notes_service
from backend.services.import_service import run_import
from tests.conftest import API_BASE_URL, OWNER_PASSWORD, running_app
from tests.test_mcp_tools import call

OWNER = "blunderbase"
BOTH_ON = {"note_sharing_enabled": 1, "note_previews_enabled": 1}
AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
SHARE_PATH = re.compile(r"/s/[1-9][0-9]*-[A-Za-z0-9_-]{24}")


@pytest.fixture()
def owner(settings: Settings, fixtures_dir: Path) -> Iterator[TestClient]:
    """The app over six games, signed in, with both switches on."""
    settings.analysis_workers = False
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
        session.commit()
        job = run_import(
            session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"), analyze=False
        )
        assert job.games_imported == 6, job.errors
    with running_app(create_app(settings), follow_redirects=False) as client:
        assert client.put("/settings", json=BOTH_ON).status_code == 200
        yield client


@pytest.fixture()
def stranger(owner: TestClient) -> TestClient:
    """Somebody else on the same server: no cookie. Not entered, so the lifespan runs once."""
    return TestClient(owner.app, base_url=API_BASE_URL, follow_redirects=False)


@pytest.fixture()
def db(owner: TestClient, settings: Settings) -> Iterator[Session]:
    with get_sessionmaker(settings)() as session:
        yield session


def game_id(session: Session, source_id: str) -> int:
    found = session.scalar(select(Game.id).where(Game.source_id == source_id))
    assert found is not None
    return found


def write(client: TestClient, text: str = "castle first", **anchors: Any) -> dict[str, Any]:
    response = client.post("/notes", json={"text": text, **anchors})
    assert response.status_code == 201, response.text
    return response.json()


def meta(page: str) -> dict[str, str]:
    """The Open Graph tags as a chat app reads them, entities decoded."""
    found = re.findall(r'<meta (?:property|name)="([^"]+)" content="([^"]*)">', page)
    return {name: unescape(content) for name, content in found}


def pixels(png: bytes) -> list[list[tuple[int, ...]]]:
    """An unfiltered RGB PNG as rows of colours, every checksum in it tried on the way."""
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    chunks, at = [], 8
    while at < len(png):
        (length,) = struct.unpack_from(">I", png, at)
        body = png[at + 4 : at + 8 + length]
        assert struct.unpack_from(">I", png, at + 8 + length) == (zlib.crc32(body),)
        chunks.append((body[:4], body[4:]))
        at += length + 12
    assert [kind for kind, _data in chunks] == [b"IHDR", b"IDAT", b"IEND"]
    width, height, *form = struct.unpack(">IIBBBBB", chunks[0][1])
    assert form == [8, 2, 0, 0, 0]
    raw = zlib.decompress(chunks[1][1])
    stride = 1 + 3 * width
    assert len(raw) == stride * height
    rows = [raw[start : start + stride] for start in range(0, len(raw), stride)]
    assert all(row[0] == 0 for row in rows)
    return [[tuple(row[x : x + 3]) for x in range(1, stride, 3)] for row in rows]


def picture_size(response: Any) -> tuple[int, int]:
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "image/png"
    rows = pixels(response.content)
    return len(rows[0]), len(rows)


# --- the switches ------------------------------------------------------------


def test_both_switches_start_off_and_round_trip(settings: Settings) -> None:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        before = client.get("/settings").json()
        assert before["note_sharing_enabled"] is None
        assert before["note_previews_enabled"] is None

        saved = client.put("/settings", json={**BOTH_ON, "note_previews_enabled": 7}).json()
        assert saved["note_sharing_enabled"] == 1
        assert saved["note_previews_enabled"] == 1
        cleared = client.put(
            "/settings", json={"note_sharing_enabled": None, "note_previews_enabled": None}
        ).json()
        assert cleared["note_sharing_enabled"] is None
        assert cleared["note_previews_enabled"] is None


def test_a_save_that_does_not_name_the_switches_leaves_them_alone(owner: TestClient) -> None:
    """Unlike the rest of the settings: a page loaded before a change must not undo it."""
    saved = owner.put("/settings", json={"repertoire_enabled": 1}).json()
    assert (saved["note_sharing_enabled"], saved["note_previews_enabled"]) == (1, 1)

    owner.put("/settings", json={"note_previews_enabled": 0})
    saved = owner.put("/settings", json={"repertoire_enabled": 0}).json()
    assert (saved["note_sharing_enabled"], saved["note_previews_enabled"]) == (1, 0)


def test_sharing_switched_off_and_on_again_does_not_reopen_old_links(
    owner: TestClient, stranger: TestClient
) -> None:
    path = write(owner)["share_url"]
    assert stranger.get(path).status_code == 200

    # Whatever is sent for the previews beside it.
    off = owner.put("/settings", json={**BOTH_ON, "note_sharing_enabled": 0}).json()
    assert off["note_previews_enabled"] is None
    assert stranger.get(path).status_code == 302

    owner.put("/settings", json={"note_sharing_enabled": 1})
    assert stranger.get(path).status_code == 302


@pytest.mark.parametrize(
    ("switches", "in_effect"),
    [
        ({"note_sharing_enabled": 0, "note_previews_enabled": 0}, False),
        ({"note_sharing_enabled": 1, "note_previews_enabled": 0}, False),
        ({"note_sharing_enabled": 0, "note_previews_enabled": 1}, False),
        (BOTH_ON, True),
    ],
    ids=["neither", "sharing alone", "previews alone", "both"],
)
def test_a_note_has_a_public_link_only_while_both_switches_are_on(
    owner: TestClient, stranger: TestClient, switches: dict[str, int], in_effect: bool
) -> None:
    note = write(owner, fen=AFTER_E4)
    path = note["share_url"]
    assert SHARE_PATH.fullmatch(path)
    assert owner.put("/settings", json=switches).status_code == 200

    fresh = owner.get(f"/notes/{note['id']}").json()
    page = stranger.get(path)
    pictures = [stranger.get(f"{path}/{name}").status_code for name in ("board.png", "card.png")]

    if in_effect:
        assert fresh["share_url"] == path
        assert page.status_code == 200
        assert pictures == [200, 200]
    else:
        assert fresh["share_url"] is None
        # A link already sent leads to the app, which asks for the password, and says
        # nothing about the note on the way.
        assert page.status_code == 302
        assert page.headers["location"] == f"/notes?note={note['id']}"
        assert page.text == ""
        assert pictures == [404, 404]


# --- share_url ----------------------------------------------------------------


def test_the_link_starts_with_the_public_address_where_one_is_configured(
    owner: TestClient, settings: Settings
) -> None:
    note = write(owner)
    settings.public_url = "https://chess.example/"
    fresh = owner.get(f"/notes/{note['id']}").json()
    assert fresh["share_url"] == f"https://chess.example{note['share_url']}"


def test_every_notes_route_answers_with_the_link(owner: TestClient) -> None:
    created = write(owner)
    path = created["share_url"]
    assert path.startswith(f"/s/{created['id']}-")

    assert owner.get(f"/notes/{created['id']}").json()["share_url"] == path
    assert [note["share_url"] for note in owner.get("/notes").json()] == [path]
    # Rewriting the note does not break the link to it.
    rewritten = owner.patch(f"/notes/{created['id']}", json={"text": "castle second"})
    assert rewritten.json()["share_url"] == path


def test_a_page_of_notes_reads_the_secret_once(
    owner: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    for index in range(4):
        write(owner, f"note {index}")
    reads: list[int] = []
    real = app_settings.get_note_link_secret

    def counted(session: Session) -> str | None:
        reads.append(1)
        return real(session)

    monkeypatch.setattr(app_settings, "get_note_link_secret", counted)

    assert len({note["share_url"] for note in owner.get("/notes").json()}) == 4
    assert len(reads) == 1


def test_a_note_embedded_in_another_answer_carries_no_link(
    owner: TestClient, db: Session
) -> None:
    game = game_id(db, "qg000001")
    write(owner, "a searchable thought", game_id=game, ply=1)
    write(owner, "a line", line={"game_id": game, "base_ply": 1, "moves": ["c7c5"]})

    lines = owner.get(f"/games/{game}/lines").json()
    search = owner.get("/search", params={"q": "searchable"}).json()
    position = owner.get("/positions/knowledge", params={"fen": AFTER_E4}).json()

    embedded = [*lines[0]["notes"], *search["notes"], *position["notes"]]
    assert [note["text"] for note in embedded] == ["a line", *["a searchable thought"] * 2]
    assert [note["share_url"] for note in embedded] == [None, None, None]


def test_events_and_the_coach_carry_no_link(owner: TestClient, db: Session) -> None:
    seen: list[dict[str, Any]] = []
    cancel = events_service.subscribe(seen.append)
    try:
        note = write(owner)
    finally:
        cancel()

    assert note["share_url"]
    assert [event["event"] for event in seen] == ["note.created"]
    assert "share_url" not in json.dumps(seen, default=str)
    assert "share_url" not in notes_service.note_payload(
        db, notes_service.get_note(db, note["id"])
    )


async def test_the_mcp_tools_carry_no_link(
    session: Session, sessions: sessionmaker[Session]
) -> None:
    app_settings.replace(session, BOTH_ON)
    coach = build_server(sessions=sessions)

    saved = await call(coach, "save_note", text="focus: endgames")
    found = await call(coach, "search_notes")

    assert found["count"] == 1
    assert "share_url" not in json.dumps([saved, found])


# --- the signature ------------------------------------------------------------


def test_a_link_nobody_here_signed_is_a_404_for_everyone(
    owner: TestClient, stranger: TestClient
) -> None:
    first, second = write(owner, "first", fen=AFTER_E4), write(owner, "second", fen=AFTER_E4)
    token = first["share_url"].removeprefix("/s/")
    signature = token.partition("-")[2]
    flipped = ("A" if signature[0] != "A" else "B") + signature[1:]

    wrong = [
        f"{first['id']}-{flipped}",
        f"{second['id']}-{signature}",
        f"{first['id']}-{signature[:-1]}",
        f"{first['id']}-{signature}A",
        f"0{first['id']}-{signature}",
        f"{first['id']}{signature}",
        f"{first['id']}",
        f"{first['id']}-",
        f"-{signature}",
        f"{9 * 10**30}-{signature}",
        f"999-{signature}",
        "nonsense",
        "%0A",
        f"{first['id']}-{'é' * 24}",
        f"{token}%0A",
    ]
    for client in (owner, stranger):
        assert client.get(f"/s/{token}/board.png").status_code == 200
        for bad in wrong:
            for tail in ("", "/game", "/board.png", "/card.png"):
                answer = client.get(f"/s/{bad}{tail}")
                assert answer.status_code == 404, (bad, tail)
                assert "location" not in answer.headers


def test_nothing_is_signed_before_the_first_link_is_made(
    stranger: TestClient, db: Session
) -> None:
    """A guess against an installation that never shared anything writes no secret either."""
    assert stranger.get(f"/s/1-{'A' * 24}").status_code == 404
    assert app_settings.get_note_link_secret(db) is None


def test_a_deleted_note_is_gone_and_its_id_opens_nothing_new(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    old = write(owner, "the old secret", fen=AFTER_E4)
    assert owner.delete(f"/notes/{old['id']}").status_code == 204
    assert stranger.get(old["share_url"]).status_code == 404
    assert owner.get(old["share_url"]).status_code == 404

    new = write(owner, "the new secret", fen=AFTER_E4)
    assert new["id"] == old["id"] + 1
    # Before migration 0054 SQLite gave the highest id out again, and a library from then may
    # hold such a note: the whole reason the time is signed.
    db.execute(update(Note).where(Note.id == new["id"]).values(id=old["id"]))
    db.commit()
    new = owner.get(f"/notes/{old['id']}").json()
    assert new["share_url"] != old["share_url"]
    assert stranger.get(old["share_url"]).status_code == 404
    assert stranger.get(f"{old['share_url']}/board.png").status_code == 404
    assert "the new secret" in stranger.get(new["share_url"]).text


def test_a_signature_is_the_same_before_and_after_the_note_is_read_back(
    session: Session, sessions: sessionmaker[Session]
) -> None:
    app_settings.replace(session, BOTH_ON)
    note = notes_service.save_note(session, "fresh")
    fresh = note_links.share_paths(session, [note])

    with sessions() as other:
        stored = other.get(Note, note.id)
        assert stored is not None
        assert note_links.share_paths(other, [stored]) == fresh


def test_a_signature_may_itself_hold_a_dash(session: Session) -> None:
    """The id ends at the first one; about a third of all signatures have another."""
    app_settings.replace(session, BOTH_ON)
    notes = [notes_service.save_note(session, f"note {index}") for index in range(80)]
    tokens = [(path or "").removeprefix("/s/") for path in note_links.share_paths(session, notes)]

    assert any(token.count("-") > 1 for token in tokens)
    opened = [note_links.open_link(session, token) for token in tokens]
    assert [note.id for note in opened if note is not None] == [note.id for note in notes]


# --- the secret ---------------------------------------------------------------


def test_the_secret_is_in_no_settings_answer_and_survives_a_save(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    note = write(owner)
    secret = app_settings.get_note_link_secret(db)
    assert secret is not None

    saved = owner.put("/settings", json={**BOTH_ON, "analysis_multipv": 3})
    for answer in (saved, owner.get("/settings"), owner.get("/notes"), stranger.get("/settings")):
        assert secret not in answer.text
        assert app_settings.NOTE_LINK_SECRET not in answer.text

    assert app_settings.get_note_link_secret(db) == secret
    assert stranger.get(note["share_url"]).status_code == 200


def test_two_first_uses_at_once_agree_on_one_secret(settings: Settings) -> None:
    upgrade_to_head(settings)
    together = threading.Barrier(8)

    def first_use(_index: int) -> str:
        with get_sessionmaker(settings)() as session:
            together.wait()
            return app_settings.ensure_note_link_secret(session)

    with ThreadPoolExecutor(8) as pool:
        secrets = set(pool.map(first_use, range(8)))

    assert len(secrets) == 1
    with get_sessionmaker(settings)() as session:
        assert {app_settings.get_note_link_secret(session)} == secrets


def test_a_secret_edited_into_something_guessable_is_not_used(session: Session) -> None:
    session.add(AppSetting(key=app_settings.NOTE_LINK_SECRET, value=""))
    session.commit()

    assert app_settings.get_note_link_secret(session) is None
    with pytest.raises(app_settings.SettingsError, match="note_link_secret"):
        app_settings.ensure_note_link_secret(session)


# --- where a link leads --------------------------------------------------------


def test_the_owner_is_taken_to_the_note(owner: TestClient, db: Session) -> None:
    game = game_id(db, "qg000001")
    mainline = write(owner, game_id=game, ply=3)
    start = write(owner, game_id=game, ply=0)
    whole = write(owner, game_id=game)
    loose = write(owner)
    variation = write(owner, line={"game_id": game, "base_ply": 1, "moves": ["c7c5", "g1f3"]})
    assert variation["ply"] == 3

    in_game = {
        mainline["id"]: f"/games/{game}?ply=3&note={mainline['id']}",
        start["id"]: f"/games/{game}?note={start['id']}",
        whole["id"]: f"/games/{game}?note={whole['id']}",
        loose["id"]: f"/notes?note={loose['id']}",
        variation["id"]: (
            f"/games/{game}?ply=3&line={variation['line_id']}&note={variation['id']}"
        ),
    }
    for note in (mainline, start, whole, loose, variation):
        for path, location in (
            (note["share_url"], f"/notes?note={note['id']}"),
            (f"{note['share_url']}/game", in_game[note["id"]]),
        ):
            answer = owner.get(path)
            assert answer.status_code == 302
            assert answer.headers["location"] == location
            assert answer.headers["cache-control"] == "no-cache"


def test_the_pages_own_link_leads_where_the_address_asked(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    game = game_id(db, "qg000001")
    note = write(owner, game_id=game, ply=3)

    plain = stranger.get(note["share_url"]).text
    in_game = stranger.get(f"{note['share_url']}/game").text

    assert f'<a href="/notes?note={note["id"]}">' in plain
    assert f'<a href="/games/{game}?ply=3&amp;note={note["id"]}">' in in_game


def test_a_note_whose_variation_was_unpinned_names_no_move_of_the_game(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    game = game_id(db, "qg000001")
    # 1... c5, where the game went 1... e5; and 1... e5 itself, pinned as a variation.
    away = write(owner, line={"game_id": game, "base_ply": 1, "moves": ["c7c5"]})
    along = write(owner, line={"game_id": game, "base_ply": 1, "moves": ["e7e5"]})
    assert meta(stranger.get(away["share_url"]).text)["og:title"] == "Note on 1... c5"
    for note in (away, along):
        notes_service.delete_line(db, note["line_id"])

    title = meta(stranger.get(away["share_url"]).text)["og:title"]
    assert "e5" not in title
    assert stranger.get(f"{away['share_url']}/board.png").status_code == 200
    led = owner.get(f"{away['share_url']}/game").headers["location"]
    assert led == f"/notes?note={away['id']}"

    # The game does stand in this one's position, so its move and its place still hold.
    assert meta(stranger.get(along["share_url"]).text)["og:title"] == "Note on 1... e5"
    led = owner.get(f"{along['share_url']}/game").headers["location"]
    assert led == f"/games/{game}?ply=2&note={along['id']}"


def test_signing_out_turns_the_owner_into_a_stranger(owner: TestClient) -> None:
    path = write(owner)["share_url"]
    assert owner.get(path).status_code == 302

    assert owner.post("/auth/logout").is_success
    assert owner.get(path).status_code == 200

    assert owner.post("/auth/login", json={"password": OWNER_PASSWORD}).is_success
    assert owner.get(path).status_code == 302


# --- what a stranger sees -------------------------------------------------------


def test_the_page_shows_the_board_the_move_and_the_whole_note(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    text = "First line\n\nsecond line, " + "and more of it " * 40 + "to the very end"
    note = write(owner, text, game_id=game_id(db, "qg000001"), ply=3)
    path = note["share_url"]

    answer = stranger.get(path)

    assert answer.status_code == 200
    assert answer.headers["content-type"] == "text/html; charset=utf-8"
    assert f"<p>{text}</p>" in answer.text
    assert f'<img src="{path}/board.png"' in answer.text
    tags = meta(answer.text)
    assert tags["og:title"] == "Note on 2. Nf3"
    assert tags["og:image"] == f"{API_BASE_URL}{path}/card.png"
    assert (tags["og:image:width"], tags["og:image:height"]) == ("1200", "630")
    assert tags["twitter:card"] == "summary_large_image"
    assert tags["robots"] == "noindex"
    description = tags["og:description"]
    assert description.startswith("First line second line, and more")
    assert description.endswith("…")
    assert len(description) <= note_links.EXCERPT_LENGTH + 1


def test_the_page_names_nobody_and_none_of_the_rest(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    game = game_id(db, "qg000005")
    note = write(owner, "watch the centre", tags=["opening-plan"], game_id=game, ply=2)
    write(owner, "a neighbouring thought", game_id=game, ply=2)

    for tail in ("", "/game"):
        page = stranger.get(f"{note['share_url']}{tail}").text.lower()
        assert "watch the centre" in page
        for private in (
            "sicilianfan",
            f">{OWNER}<",
            "opening-plan",
            "neighbouring",
            "lichess",
            "qg000005",
            "0-1",
            "2026",
        ):
            assert private not in page, private


def test_what_a_note_says_is_text_and_never_markup(
    owner: TestClient, stranger: TestClient
) -> None:
    hostile = '</p><script>alert(1)</script>"><img src=x onerror=alert(2)> &amp; \'quoted\''
    page = stranger.get(write(owner, hostile, fen=AFTER_E4)["share_url"])

    assert "<script" not in page.text
    assert "<img src=x" not in page.text
    assert page.text.count("<img ") == 1
    # Escaped once and only once: what a reader decodes is what was typed.
    body = re.search(r"<p>(.*?)</p>", page.text, re.DOTALL)
    assert body is not None and unescape(body[1]) == hostile
    assert meta(page.text)["og:description"] == hostile


def test_a_note_without_text_still_says_something(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    own = [{"sign": "<b>", "meaning": 'A "trap" & <i>more</i>'}]
    assert owner.put("/notes/symbols", json={"own": own}).status_code == 200
    move = {"game_id": game_id(db, "qg000001"), "ply": 3}

    marked = stranger.get(write(owner, "", **move, symbols=["!?", "→"])["share_url"]).text
    assert meta(marked)["og:title"] == "Note on 2. Nf3!? →"
    assert meta(marked)["og:description"] == "Note on 2. Nf3!? →"
    assert "<p>" not in marked

    mine = stranger.get(write(owner, "", **move, symbols=["<b>"])["share_url"]).text
    assert meta(mine)["og:title"] == "Note on 2. Nf3 <b>"
    assert meta(mine)["og:description"] == own[0]["meaning"]
    assert "<b>" not in mine and "<i>" not in mine

    shapes = [
        {"orig": "e2", "dest": "e4", "brush": "green"},
        {"orig": "d5", "dest": None, "brush": "red"},
    ]
    drawn = stranger.get(write(owner, "", fen=AFTER_E4, shapes=shapes)["share_url"]).text
    assert "<p>e2→e4, d5</p>" in drawn
    assert meta(drawn)["og:title"] == "Chess note"
    assert meta(drawn)["og:description"] == "e2→e4, d5"


def test_the_page_is_kept_out_of_indexes_caches_and_frames(
    owner: TestClient, stranger: TestClient
) -> None:
    path = write(owner, fen=AFTER_E4)["share_url"]
    answers = [
        stranger.get(path),
        stranger.get(f"{path}/board.png"),
        stranger.get(f"{path}/card.png"),
        stranger.get("/s/nonsense"),
        owner.get(path),
    ]
    for answer in answers:
        assert answer.headers["x-robots-tag"] == "noindex"
        assert answer.headers["referrer-policy"] == "no-referrer"
        assert answer.headers["x-content-type-options"] == "nosniff"
        assert answer.headers["cache-control"] == "no-cache"

    policy = answers[0].headers["content-security-policy"]
    assert policy == CONTENT_POLICY
    assert policy.startswith("default-src 'none'; img-src 'self'; style-src 'sha256-")
    assert "unsafe" not in policy and "script-src" not in policy
    assert "http://" not in answers[0].text.replace(API_BASE_URL, "")
    assert "https://" not in answers[0].text


@pytest.mark.parametrize(
    ("accepted", "expected"),
    [
        (None, "en"),
        ("", "en"),
        ("de", "de"),
        ("de-AT,de;q=0.9,en;q=0.8", "de"),
        ("en-GB,de;q=0.9", "en"),
        ("fr, de;q=0.5, en;q=0.4", "de"),
        ("de;q=0, en;q=0.1", "en"),
        ("fr", "en"),
        ("de;q=nonsense", "en"),
    ],
)
def test_the_fixed_words_follow_the_browsers_language(accepted: str | None, expected: str) -> None:
    assert language(accepted) == expected


def test_the_page_speaks_german_to_a_german_browser(
    owner: TestClient, stranger: TestClient
) -> None:
    path = write(owner, fen=AFTER_E4)["share_url"]

    page = stranger.get(path, headers={"accept-language": "de-DE,de;q=0.9"})

    assert '<html lang="de">' in page.text
    assert "In Blunderbase öffnen" in page.text
    assert meta(page.text)["og:title"] == "Schachnotiz"
    assert "accept-language" in page.headers["vary"].lower()


def test_the_pictures_address_is_the_configured_one(
    owner: TestClient, stranger: TestClient
) -> None:
    path = write(owner, fen=AFTER_E4)["share_url"]
    owner.app.state.settings.public_url = "https://chess.example.com/"

    page = stranger.get(path, headers={"host": "elsewhere.example"}).text

    assert meta(page)["og:image"] == f"https://chess.example.com{path}/card.png"
    assert "elsewhere.example" not in page


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("sixsix", "sixsix"),
        ("a\n\n  b\t c", "a b c"),
        ("abcde fgh", "abcde…"),
        ("abcdef ghi", "abcdef…"),
        ("abcdefghij", "abcdef…"),
        ("abc def", "abc…"),
    ],
)
def test_an_excerpt_is_cut_between_words_where_it_can_be(text: str, expected: str) -> None:
    assert note_links.excerpt(text, 6) == expected


# --- the pictures ----------------------------------------------------------------


def test_the_pictures_are_pngs_of_the_right_size(owner: TestClient, stranger: TestClient) -> None:
    path = write(owner, fen=AFTER_E4)["share_url"]

    assert picture_size(stranger.get(f"{path}/board.png")) == (576, 576)
    assert picture_size(stranger.get(f"{path}/card.png")) == (1200, 630)


def test_the_board_stands_on_the_owners_side(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    as_black = write(owner, game_id=game_id(db, "qg000005"), ply=1)
    as_white = write(owner, game_id=game_id(db, "qg000001"), ply=1)
    nobodys = write(owner, fen=AFTER_E4)
    placement = AFTER_E4.split(" ")[0]

    for note, flipped in ((as_black, True), (as_white, False), (nobodys, False)):
        drawn = stranger.get(f"{note['share_url']}/board.png").content
        assert drawn == board_image.board_png(placement, flipped=flipped)
    assert board_image.board_png(placement) != board_image.board_png(placement, flipped=True)


def test_every_piece_is_drawn_on_the_square_it_stands_on() -> None:
    board = pixels(board_image.board_png("7k/8/8/8/8/8/8/K7"))
    square = board_image.SQUARE
    light, dark = (0xA9, 0xB2, 0xB8), (0x61, 0x6D, 0x75)

    def colours(column: int, row: int) -> set[tuple[int, ...]]:
        lines = board[row * square : (row + 1) * square]
        return {colour for line in lines for colour in line[column * square :][:square]}

    # a1 and h8 are the corners with kings, both dark; a8 and h1 are empty and light.
    assert colours(0, 0) == {light} and colours(7, 7) == {light}
    assert colours(1, 0) == {dark}
    assert dark in colours(0, 7) and (255, 255, 255) in colours(0, 7)
    assert dark in colours(7, 0) and (0, 0, 0) in colours(7, 0)


def test_a_note_about_no_position_has_no_picture(
    owner: TestClient, stranger: TestClient, db: Session
) -> None:
    for note in (write(owner), write(owner, game_id=game_id(db, "qg000001"))):
        page = stranger.get(note["share_url"])
        assert page.status_code == 200
        assert "<img" not in page.text
        assert "og:image" not in page.text
        assert meta(page.text)["twitter:card"] == "summary"
        assert stranger.get(f"{note['share_url']}/board.png").status_code == 404
        assert stranger.get(f"{note['share_url']}/card.png").status_code == 404


def test_head_answers_like_get_without_the_body(owner: TestClient, stranger: TestClient) -> None:
    path = write(owner, fen=AFTER_E4)["share_url"]
    for tail in ("", "/game", "/board.png", "/card.png"):
        got, asked = stranger.get(f"{path}{tail}"), stranger.head(f"{path}{tail}")
        assert asked.status_code == got.status_code == 200
        assert asked.content == b""
        assert asked.headers["content-type"] == got.headers["content-type"]
    assert owner.head(path).status_code == 302
    assert stranger.head("/s/nonsense").status_code == 404


# --- the door beside it ------------------------------------------------------------


def test_only_the_links_are_public_and_not_the_paths_that_start_alike(
    owner: TestClient, stranger: TestClient
) -> None:
    for path in ("/settings", "/stats", "/search", "/streams", "/setup"):
        assert not exempt(path) and not reserved(path), path
    assert exempt("/s/1-x") and reserved("/s/1-x")

    for path in ("/settings", "/search?q=e4", "/stats/openings", "/notes", "/games"):
        answer = stranger.get(path)
        assert answer.status_code == 401, path
        assert answer.json()["error"] == "unauthorized"
    assert stranger.post(write(owner)["share_url"]).status_code == 405


def test_the_built_page_does_not_answer_for_a_link(settings: Settings) -> None:
    settings.analysis_workers = False
    assert settings.web_dist is not None
    settings.web_dist.mkdir(parents=True)
    (settings.web_dist / "index.html").write_text("<!doctype html><p>the app</p>")
    with running_app(create_app(settings), follow_redirects=False) as client:
        assert client.put("/settings", json=BOTH_ON).status_code == 200
        path = client.post("/api/notes", json={"text": "castle first"}).json()["share_url"]
        client.cookies.clear()

        assert "castle first" in client.get(path).text
        assert client.get("/s/nonsense").status_code == 404
        for page in ("/settings", "/stats", "/search", "/notes?note=1"):
            assert "the app" in client.get(page).text, page
