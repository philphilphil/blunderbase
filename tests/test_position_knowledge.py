"""What the owner already knows about a position: the service and its route.

The panel beside the board asks this per move, so the tests are about the three things it
has to get right whichever move order reached the square — the notes, the games and the
repertoire — and about a bad FEN being a refusal rather than a crash.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import Color, Platform, Source
from backend.db.models import Account, Game
from backend.services import app_settings, explorer, notes
from backend.services import repertoire as repertoire_service
from backend.services.import_service import run_import
from backend.services.position_knowledge import position_knowledge
from tests.conftest import running_app

OWNER = "blunderbase"
START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

# 1.e4 e5 2.Nf3 Nc6 — four of the fixture's games stand here — and the same board reached
# by 1.Nf3 Nc6 2.e4 e5, which leaves a different halfmove clock: a transposition, and a
# FEN that only matches once it is normalised.
OPEN_GAME = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"
OPEN_GAME_TRANSPOSED = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3"
# The Berlin after 3.Bb5 Nf6, which the second fixture game and the transposed one reach.
BERLIN = "r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"
# A legal position nothing in the library has ever stood in.
NOWHERE = "4k3/8/8/8/8/8/8/4K2R w K - 0 1"

TRANSPOSED_PGN = """[Event "Rated Blitz game"]
[Site "https://lichess.org/pk000007"]
[Date "2026.04.01"]
[White "blunderbase"]
[Black "transposer"]
[Result "1-0"]
[UTCDate "2026.04.01"]
[UTCTime "12:00:00"]
[TimeControl "300+3"]

1. Nf3 Nc6 2. e4 e5 3. Bb5 Nf6 4. d3 d6 1-0
"""

# A model game nobody in the library played: it counts as a reference game and nowhere else.
MODEL_PGN = """[Event "Some Masters Event"]
[Site "?"]
[Date "2025.06.01"]
[White "Somebody"]
[Black "Someone Else"]
[Result "1/2-1/2"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1/2-1/2
"""


@pytest.fixture()
def library(session: Session, fixtures_dir: Path) -> Session:
    """The six fixture games, a transposition of the Berlin and one model game."""
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    job = run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    assert job.games_imported == 6, job.errors
    run_import(session, Source.PGN, text=TRANSPOSED_PGN, analyze=False)
    run_import(session, Source.PGN, text=MODEL_PGN, analyze=False)
    return session


def game_by_source(session: Session, source_id: str) -> Game:
    return session.scalars(select(Game).where(Game.source_id == source_id)).one()


# --- notes -------------------------------------------------------------------


def test_every_note_on_the_position_comes_back_newest_first(library: Session) -> None:
    berlin_game = game_by_source(library, "qg000002")
    first = notes.save_note(library, "the Berlin wall again", ["opening"], fen=BERLIN)
    # Written on the game at the ply after 3...Nf6, which resolves to the same position.
    second = notes.save_note(library, "d3 keeps it quiet", game_id=berlin_game.id, ply=6)
    notes.save_note(library, "about something else", fen=OPEN_GAME)

    found = position_knowledge(library, BERLIN)["notes"]

    assert [note["id"] for note in found] == [second.id, first.id]
    assert found[1]["tags"] == ["opening"]
    # Enough to link back to where it was written: the game and the move.
    assert found[0]["game_id"] == berlin_game.id
    assert found[0]["ply"] == 6
    assert found[0]["move"]["label"] == "3... Nf6"
    assert found[0]["created_at"]


def test_a_note_is_found_from_a_transposition(library: Session) -> None:
    written = notes.save_note(library, "Spanish or Italian?", fen=OPEN_GAME)

    found = position_knowledge(library, OPEN_GAME_TRANSPOSED)["notes"]

    assert [note["id"] for note in found] == [written.id]


def test_a_position_nobody_wrote_about_has_no_notes(library: Session) -> None:
    assert position_knowledge(library, NOWHERE)["notes"] == []


# --- games ------------------------------------------------------------------


def test_the_games_that_reached_it_come_with_their_score(library: Session) -> None:
    games = position_knowledge(library, BERLIN)["games"]

    # qg000002 (lost) by 1.e4 and pk000007 (won) by 1.Nf3: the transposition counts.
    assert games["total"] == 2
    assert (games["wins"], games["draws"], games["losses"]) == (1, 0, 1)
    assert games["score"] == 0.5
    sources = [row["game"]["source_id"] for row in games["recent"]]
    assert sources == ["pk000007", "qg000002"]
    newest = games["recent"][0]
    assert newest["ply"] == 6
    assert newest["move_san"] == "d3"
    assert newest["game"]["opponent"] == "transposer"


def test_the_list_is_capped_and_the_total_is_not(library: Session) -> None:
    games = position_knowledge(library, OPEN_GAME, games_limit=2)["games"]

    # qg000001, 2, 3, 6 and the transposed game; the model game is not the owner's.
    assert games["total"] == 5
    assert len(games["recent"]) == 2
    assert [row["game"]["source_id"] for row in games["recent"]] == ["pk000007", "qg000006"]
    assert games["reference_games"] == 1


def test_a_built_book_gives_the_same_totals_as_the_live_fold(
    library: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    live = position_knowledge(library, OPEN_GAME)["games"]
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(library):
        pass
    assert explorer.find_position(library, OPEN_GAME).book_state == explorer.BOOK_BUILT

    built = position_knowledge(library, OPEN_GAME)["games"]

    keys = ("total", "wins", "draws", "losses", "score")
    assert {key: built[key] for key in keys} == {key: live[key] for key in keys}


def test_a_position_no_game_reached_has_no_games(library: Session) -> None:
    games = position_knowledge(library, NOWHERE)["games"]
    assert games == {
        "total": 0,
        "wins": 0,
        "draws": 0,
        "losses": 0,
        "score": None,
        "reference_games": 0,
        "recent": [],
    }


# --- repertoire ---------------------------------------------------------------


@pytest.fixture()
def prepared(library: Session) -> Session:
    """The library with the repertoire switched on, as the owner does in Settings › Features.

    Off on a fresh installation, and while it is off the panel has no repertoire to report.
    """
    app_settings.set_value(library, app_settings.REPERTOIRE_ENABLED, 1)
    return library


def test_the_repertoire_is_not_read_while_it_is_switched_off(library: Session) -> None:
    repertoire_service.add_line(library, Color.WHITE, ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"])

    answer = position_knowledge(library, OPEN_GAME)

    # The key stays, empty: one shape whichever way the switch is set.
    assert answer["repertoire"] == []
    app_settings.set_value(library, app_settings.REPERTOIRE_ENABLED, 1)
    assert [entry["color"] for entry in position_knowledge(library, OPEN_GAME)["repertoire"]] == [
        "white"
    ]


def test_the_repertoire_answers_from_a_transposition(prepared: Session) -> None:
    library = prepared
    repertoire_service.add_line(library, Color.WHITE, ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"])
    repertoire_service.add_line(library, Color.WHITE, ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4"])
    knight = repertoire_service.subtrees_at(library, Color.WHITE, OPEN_GAME)[0]["node"]
    repertoire_service.update_move(library, knight["id"], comment="Spanish first")

    entries = position_knowledge(library, OPEN_GAME_TRANSPOSED)["repertoire"]

    assert len(entries) == 1
    white = entries[0]
    assert white["color"] == "white"
    assert white["comment"] == "Spanish first"
    assert white["line"] == ["e2e4", "e7e5", "g1f3", "b8c6"]
    assert [(move["san"], move["rank"]) for move in white["moves"]] == [("Bb5", 0), ("Bc4", 1)]
    assert "children" not in white["moves"][0]


def test_a_position_outside_both_repertoires_has_no_entry(prepared: Session) -> None:
    library = prepared
    repertoire_service.add_line(library, Color.WHITE, ["d2d4", "d7d5"])
    repertoire_service.add_line(library, Color.BLACK, ["e2e4", "c7c5"])

    assert position_knowledge(library, OPEN_GAME)["repertoire"] == []


def test_the_end_of_a_prepared_line_is_in_the_repertoire_with_no_moves(
    prepared: Session,
) -> None:
    library = prepared
    repertoire_service.add_line(library, Color.BLACK, ["e2e4", "e7e5", "g1f3", "b8c6"])

    entries = position_knowledge(library, OPEN_GAME)["repertoire"]

    assert [(entry["color"], entry["moves"]) for entry in entries] == [("black", [])]


def test_the_start_position_offers_the_first_moves(prepared: Session) -> None:
    library = prepared
    repertoire_service.add_line(library, Color.WHITE, ["e2e4"])
    repertoire_service.add_line(library, Color.WHITE, ["d2d4"])

    entries = position_knowledge(library, START_FEN)["repertoire"]

    assert [entry["color"] for entry in entries] == ["white"]
    assert entries[0]["line"] == []
    assert [move["san"] for move in entries[0]["moves"]] == ["e4", "d4"]


# --- refusals -------------------------------------------------------------------


@pytest.mark.parametrize("fen", ["", "not a fen", "8/8/8/8/8/8/8/8 w - - 0 1 extra junk"])
def test_a_fen_that_is_not_a_position_is_a_value_error(session: Session, fen: str) -> None:
    with pytest.raises(ValueError):
        position_knowledge(session, fen)


def test_the_answer_is_keyed_by_the_normalised_position(library: Session) -> None:
    answer = position_knowledge(library, OPEN_GAME_TRANSPOSED)
    assert answer["fen"] == "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -"
    assert answer["side_to_move"] == "white"


# --- the route --------------------------------------------------------------------


@pytest.fixture()
def api(settings: Settings) -> Iterator[TestClient]:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        yield client


def test_the_route_answers_with_notes_and_repertoire(api: TestClient) -> None:
    assert api.put("/settings", json={"repertoire_enabled": 1}).status_code == 200
    line = ["e2e4", "e7e5", "g1f3", "b8c6"]
    assert api.post("/repertoire/white/line", json={"ucis": [*line, "f1b5"]}).status_code == 201
    note = api.post("/notes", json={"text": "Spanish or Italian?", "fen": OPEN_GAME})
    assert note.status_code in (200, 201), note.text

    response = api.get("/positions/knowledge", params={"fen": OPEN_GAME_TRANSPOSED})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["side_to_move"] == "white"
    assert [entry["text"] for entry in body["notes"]] == ["Spanish or Italian?"]
    assert body["games"]["total"] == 0
    assert body["games"]["recent"] == []
    assert body["repertoire"][0]["line"] == line
    assert [move["san"] for move in body["repertoire"][0]["moves"]] == ["Bb5"]


def test_the_route_refuses_a_bad_fen_with_a_422(api: TestClient) -> None:
    response = api.get("/positions/knowledge", params={"fen": "not a fen"})
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_request"


def test_the_route_needs_a_fen(api: TestClient) -> None:
    assert api.get("/positions/knowledge").status_code == 422
