"""Shortening a kept line: what stays on it, what leaves it, and what it folds into."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import Platform, Source
from backend.db.migrate import upgrade_to_head
from backend.db.models import Account, Game, Line, Note
from backend.db.session import get_sessionmaker
from backend.services import events, notes
from backend.services.import_service import run_import
from tests.conftest import running_app

OWNER = "blunderbase"
CIRCLE = {"orig": "d5", "dest": None, "brush": "red"}
# qg000001 opens 1. e4 e5 2. Nf3 Nc6 3. Bb5; these branch off after 2. Nf3.
BASE = 3
LINE = ["d7d6", "d2d4", "c8g4", "d4e5"]


def import_games(session: Session, fixtures_dir: Path) -> Game:
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    return session.scalars(select(Game).where(Game.source_id == "qg000001")).one()


@pytest.fixture()
def game(session: Session, fixtures_dir: Path) -> Game:
    return import_games(session, fixtures_dir)


@pytest.fixture()
def seen() -> Iterator[list[dict[str, Any]]]:
    """Every event emitted during the test."""
    found: list[dict[str, Any]] = []
    unsubscribe = events.subscribe(found.append)
    yield found
    unsubscribe()


def pin(session: Session, game: Game, moves: list[str], base: int = BASE) -> Line:
    return notes.save_line(session, game.id, base, moves)


def note_on(session: Session, line: Line, ply: int, text: str = "", **extra: Any) -> Note:
    return notes.save_note(session, text, line_id=line.id, ply=ply, **extra)


def test_shortening_keeps_the_head(
    session: Session, game: Game, seen: list[dict[str, Any]]
) -> None:
    line = pin(session, game, LINE)
    seen.clear()

    kept = notes.shorten_line(session, line.id, 2)

    assert kept is not None and kept.id == line.id
    session.expire_all()
    assert kept.moves == LINE[:2]
    assert [(event["event"], event["line_id"]) for event in seen] == [("line.created", line.id)]
    assert seen[0]["moves"] == LINE[:2]


def test_notes_past_the_cut_leave_the_line(
    session: Session, game: Game, seen: list[dict[str, Any]]
) -> None:
    line = pin(session, game, LINE)
    before = note_on(session, line, BASE + 2, "solid", symbols=["!"])
    words = note_on(session, line, BASE + 3, "pins the knight", symbols=["!"])
    drawn = note_on(session, line, BASE + 4, symbols=["?"], shapes=[CIRCLE])
    bare = note_on(session, line, BASE + 4, symbols=["?"])
    bare_id = bare.id
    seen.clear()

    kept = notes.shorten_line(session, line.id, 2)

    assert kept is not None
    assert [note.id for note in kept.notes] == [before.id]
    session.expire_all()
    assert (before.line_id, before.symbols) == (line.id, ["!"])
    assert (words.line_id, words.ply, words.symbols) == (None, BASE + 3, [])
    assert (drawn.line_id, drawn.symbols, drawn.shapes) == (None, [], [CIRCLE])
    assert notes.get_note(session, bare_id) is None
    assert [event["event"] for event in seen] == ["note.deleted", "line.created"]
    assert seen[0] == {
        "event": "note.deleted",
        "note_id": bare_id,
        "game_id": game.id,
        "line_id": line.id,
    }


def test_a_note_on_the_games_own_move_keeps_its_symbols(session: Session, game: Game) -> None:
    line = pin(session, game, ["e7e5", "g1f3"], base=1)
    note = note_on(session, line, 3, symbols=["="])

    notes.shorten_line(session, line.id, 1)
    session.expire_all()

    assert (note.line_id, note.symbols) == (None, ["="])
    assert notes.note_payload(session, note)["symbols"] == ["="]


@pytest.mark.parametrize("longer", [LINE[:2], [*LINE[:2], "f8e7"]])
def test_a_line_already_kept_takes_the_notes(
    session: Session, game: Game, seen: list[dict[str, Any]], longer: list[str]
) -> None:
    line = pin(session, game, LINE)
    # Written directly where `save_line` would fold it into the line above.
    other = Line(game_id=game.id, base_ply=BASE, moves=longer)
    session.add(other)
    session.commit()
    moved = note_on(session, line, BASE + 2, "from the short one", symbols=["!"])
    there = note_on(session, other, BASE + 2, "from the long one")
    asked = line.id
    seen.clear()

    kept = notes.shorten_line(session, asked, 2)

    assert kept is not None and kept.id == other.id
    assert {note.id for note in kept.notes} == {moved.id, there.id}
    session.expire_all()
    assert (moved.line_id, moved.symbols, there.line_id) == (other.id, ["!"], other.id)
    assert session.get(Line, asked) is None
    assert other.moves == longer
    assert [(event["event"], event["line_id"]) for event in seen] == [
        ("line.deleted", asked),
        ("line.created", other.id),
    ]


def test_the_full_length_changes_nothing(
    session: Session, game: Game, seen: list[dict[str, Any]]
) -> None:
    line = pin(session, game, LINE)
    written = line.updated_at
    seen.clear()

    assert notes.shorten_line(session, line.id, len(LINE)) is line
    assert (line.moves, line.updated_at, seen) == (LINE, written, [])


@pytest.mark.parametrize("length", [0, -1, len(LINE) + 1])
def test_a_length_outside_the_line_is_refused(
    session: Session, game: Game, length: int
) -> None:
    line = pin(session, game, LINE)
    with pytest.raises(ValueError, match="outside line"):
        notes.shorten_line(session, line.id, length)
    assert line.moves == LINE


def test_an_unknown_line_is_none(session: Session) -> None:
    assert notes.shorten_line(session, 9999, 1) is None


# --- the endpoint --------------------------------------------------------------


@pytest.fixture()
def api(settings: Settings, fixtures_dir: Path) -> Iterator[TestClient]:
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        import_games(session, fixtures_dir)
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        yield client


def test_the_endpoint_shortens_a_line(api: TestClient, settings: Settings) -> None:
    with get_sessionmaker(settings)() as session:
        game_id = session.scalars(select(Game.id).where(Game.source_id == "qg000001")).one()
    body = {"game_id": game_id, "base_ply": BASE, "moves": LINE}
    line_id = api.post("/lines", json=body).json()["id"]
    api.post("/notes", json={"text": "here", "line_id": line_id, "ply": BASE + 1})

    response = api.patch(f"/lines/{line_id}", json={"length": 2})

    assert response.status_code == 200
    assert (response.json()["id"], response.json()["moves"]) == (line_id, LINE[:2])
    assert response.json()["sans"] == ["d6", "d4"]
    assert [note["text"] for note in response.json()["notes"]] == ["here"]
    for length in (0, 3):
        refused = api.patch(f"/lines/{line_id}", json={"length": length})
        assert (refused.status_code, refused.json()["error"]) == (422, "invalid_request")
    missing = api.patch("/lines/9999", json={"length": 1})
    assert (missing.status_code, missing.json()["error"]) == (404, "unknown_line")
