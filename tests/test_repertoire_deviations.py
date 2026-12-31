"""Where games leave the repertoire: the rule, on games small enough to read.

Each game below is there for one way of leaving, or of not having left yet, and is named for
it by its opponent.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from mcp import Client
from mcp.server import MCPServer
from mcp.types import TextContent
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from backend.db.enums import Classification, Color, Platform, RunStatus, Source, Speed
from backend.db.models import Account, AnalysisRun, Game, MoveEval
from backend.mcp.server import build_server
from backend.services import app_settings
from backend.services import collections as collections_service
from backend.services import correspondence as correspondence_service
from backend.services import repertoire as repertoire_service
from backend.services.explorer import GameScope
from backend.services.import_service import run_import
from backend.services.repertoire_deviations import deviations

OWNER = "blunderbase"

# (opponent, owner's colour, result, moves), a day apart, the last one the newest.
GAMES = (
    ("transposer", "white", "1-0", "1. c4 Nf6 2. d4 e6 3. Nc3 Bb4"),
    ("bishop-one", "white", "1-0", "1. e4 e5 2. Bc4 Nf6"),
    ("bishop-two", "white", "0-1", "1. e4 e5 2. Bc4 Bc5"),
    ("sicilian", "white", "1/2-1/2", "1. e4 c5 2. Nf3 d6"),
    ("resigner", "white", "1-0", "1. d4 Nf6"),
    ("shuffler", "white", "0-1", "1. Nf3 Nf6 2. Ng1 Ng8 3. e4 e5 4. d4 exd4"),
    ("as-black", "black", "0-1", "1. e4 c6 2. d4 d5"),
)
ENDGAME = "8/8/4k3/8/8/4K3/4P3/8 w - - 0 1"


def pgn_of(day: int, opponent: str, color: str, result: str, moves: str, fen: str = "") -> str:
    white, black = (OWNER, opponent) if color == "white" else (opponent, OWNER)
    speed = "60+0" if opponent == "sicilian" else "300+3"
    setup = f'[SetUp "1"]\n[FEN "{fen}"]\n' if fen else ""
    return (
        f'[Event "Test"]\n[Site "https://lichess.org/dev{day:05d}"]\n[Date "2026.01.{day:02d}"]\n'
        f'[White "{white}"]\n[Black "{black}"]\n[Result "{result}"]\n[TimeControl "{speed}"]\n'
        f"{setup}\n{moves} {result}\n"
    )


@pytest.fixture()
def games(session: Session, tmp_path: Path) -> dict[str, Game]:
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    texts = [pgn_of(day, *game) for day, game in enumerate(GAMES, start=1)]
    texts.append(pgn_of(20, "endgame", "white", "1-0", "1. Kd4 Kd6", ENDGAME))
    path = tmp_path / "games.pgn"
    path.write_text("\n".join(texts))
    job = run_import(session, Source.PGN, path=str(path))
    assert job.games_imported == len(texts), job.errors
    return {
        game.black_name if game.white_name == OWNER else game.white_name: game
        for game in session.scalars(select(Game))
    }


@pytest.fixture()
def white(session: Session) -> None:
    """1.d4 Nf6 2.c4 e6 3.Nc3 and 1.e4 e5 2.Nf3."""
    repertoire_service.add_line(
        session, Color.WHITE, ["d2d4", "g8f6", "c2c4", "e7e6", "b1c3"]
    )
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5", "g1f3"])


def by_opponent(answer: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {entry["game"]["opponent"]: entry for entry in answer["games"]}


def test_moves_by_position_joins_the_branches_of_one_position(session: Session) -> None:
    assert repertoire_service.moves_by_position(session, Color.WHITE) == {}
    repertoire_service.add_line(session, Color.WHITE, ["d2d4", "g8f6", "c2c4", "e7e6"])
    repertoire_service.add_line(session, Color.WHITE, ["c2c4", "g8f6", "d2d4", "g7g6"])
    held = repertoire_service.moves_by_position(session, Color.WHITE)
    joined = "rnbqkb1r/pppppppp/5n2/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq -"
    assert [move["san"] for move in held[joined]] == ["e6", "g6"]
    assert sum(1 for moves in held.values() if not moves) == 2, "each line ends once"


def test_a_game_that_transposes_back_has_not_left_yet(
    session: Session, games: dict[str, Game], white: None
) -> None:
    left = by_opponent(deviations(session, Color.WHITE))["transposer"]
    assert (left["reason"], left["by"]) == ("line_ended", "opponent")
    assert (left["ply"], left["move_number"], left["move_san"]) == (5, 3, "Bb4")
    assert left["line"] == "c4 Nf6 d4 e6 Nc3"
    assert left["prepared"] == []


def test_who_left_and_what_was_prepared_instead(
    session: Session, games: dict[str, Game], white: None
) -> None:
    found = by_opponent(deviations(session, Color.WHITE))
    mine, theirs = found["bishop-one"], found["sicilian"]
    assert (mine["reason"], mine["by"], mine["move_san"]) == ("left", "owner", "Bc4")
    assert mine["prepared"] == ["Nf3"]
    assert (theirs["reason"], theirs["by"], theirs["move_san"]) == ("left", "opponent", "c5")
    assert theirs["prepared"] == ["e5"]


def test_a_game_that_ended_inside_the_repertoire_left_nothing(
    session: Session, games: dict[str, Game], white: None
) -> None:
    answer = deviations(session, Color.WHITE)
    ended = by_opponent(answer)["resigner"]
    assert (ended["reason"], ended["by"], ended["move_san"]) == ("game_ended", None, None)
    assert all(row["reason"] != "game_ended" for row in answer["departures"])


def test_a_game_still_being_played_has_not_ended(
    session: Session, games: dict[str, Game], white: None
) -> None:
    correspondence_service.create_game(
        session, white=OWNER, black="postcard", owner_color=Color.WHITE
    )
    answer = deviations(session, Color.WHITE)
    running = by_opponent(answer)["postcard"]
    assert (running["reason"], running["by"], running["move_san"]) == ("unfinished", None, None)
    assert (answer["counts"]["unfinished"], answer["counts"]["game_ended"]) == (1, 1)
    assert all(row["reason"] != "unfinished" for row in answer["departures"])
    only = deviations(session, Color.WHITE, reason="unfinished")
    assert [entry["game"]["opponent"] for entry in only["games"]] == ["postcard"]


def test_a_position_stood_in_twice_counts_from_the_last_time(
    session: Session, games: dict[str, Game], white: None
) -> None:
    shuffled = by_opponent(deviations(session, Color.WHITE))["shuffler"]
    assert (shuffled["ply"], shuffled["move_number"]) == (6, 4)
    assert (shuffled["move_san"], shuffled["prepared"]) == ("d4", ["Nf3"])


def test_the_counts_cover_every_game_of_that_colour(
    session: Session, games: dict[str, Game], white: None
) -> None:
    whole = {
        "games": 7,
        "left_by_owner": 3,
        "left_by_opponent": 1,
        "line_ended": 1,
        "game_ended": 1,
        "unfinished": 0,
        "outside": 1,
    }
    answer = deviations(session, Color.WHITE)
    assert answer["counts"] == whole
    assert answer["total"] == 6
    assert "endgame" not in by_opponent(answer)

    narrowed = deviations(session, Color.WHITE, by="owner", reason="left")
    assert narrowed["counts"] == whole
    assert (narrowed["total"], narrowed["departures_total"]) == (3, 2)
    assert set(by_opponent(narrowed)) == {"bishop-one", "bishop-two", "shuffler"}


def test_departures_are_the_same_move_from_the_same_position_most_frequent_first(
    session: Session, games: dict[str, Game], white: None
) -> None:
    first, *rest = deviations(session, Color.WHITE)["departures"]
    assert (first["move_san"], first["line"], first["games"]) == ("Bc4", "e4 e5", 2)
    assert (first["wins"], first["draws"], first["losses"], first["score"]) == (1, 0, 1, 0.5)
    assert first["last_game_id"] == games["bishop-two"].id
    assert [row["games"] for row in rest] == [1, 1, 1]
    # Among equals the newest leads.
    assert [row["move_san"] for row in rest] == ["d4", "c5", "Bb4"]


def test_the_games_are_paged_newest_first(
    session: Session, games: dict[str, Game], white: None
) -> None:
    def page(offset: int) -> list[str]:
        answer = deviations(session, Color.WHITE, limit=2, offset=offset)
        assert answer["total"] == 6
        return [entry["game"]["opponent"] for entry in answer["games"]]

    assert page(0) == ["shuffler", "resigner"]
    assert page(4) == ["bishop-one", "transposer"]
    assert page(6) == []
    groups_only = deviations(session, Color.WHITE, limit=0, departures=1)
    assert (groups_only["games"], len(groups_only["departures"])) == ([], 1)
    assert groups_only["departures_total"] == 4


def test_the_scope_narrows_the_games_and_their_counts(
    session: Session, games: dict[str, Game], white: None
) -> None:
    bullet = deviations(session, Color.WHITE, scope=GameScope(speeds=(Speed.BULLET,)))
    assert set(by_opponent(bullet)) == {"sicilian"} and bullet["counts"]["games"] == 1
    recent = deviations(
        session, Color.WHITE, scope=GameScope(since=datetime(2026, 1, 5, tzinfo=UTC))
    )
    assert set(by_opponent(recent)) == {"resigner", "shuffler"}
    league = collections_service.create_collection(
        session, name="League", game_ids=[games["bishop-one"].id]
    )
    picked = deviations(session, Color.WHITE, scope=GameScope(collection=league.id))
    assert set(by_opponent(picked)) == {"bishop-one"}


def test_black_has_a_repertoire_of_its_own(
    session: Session, games: dict[str, Game], white: None
) -> None:
    assert deviations(session, Color.BLACK)["repertoire_empty"] is True
    repertoire_service.add_line(session, Color.BLACK, ["e2e4", "e7e5"])
    [left] = deviations(session, Color.BLACK)["games"]
    assert (left["by"], left["move_san"], left["prepared"]) == ("owner", "c6", ["e5"])
    assert left["game"]["outcome"] == "win"


def test_an_empty_repertoire_says_so_and_accuses_nobody(
    session: Session, games: dict[str, Game]
) -> None:
    answer = deviations(session, Color.WHITE)
    assert answer["repertoire_empty"] is True
    assert (answer["games"], answer["departures"], answer["total"]) == ([], [], 0)
    assert "counts" not in answer


def test_the_move_is_judged_by_the_run_that_answers_for_the_game(
    session: Session, games: dict[str, Game], white: None
) -> None:
    game = games["bishop-one"]
    # An import pass, a requested one that beats it, and a newer import pass that does not.
    for priority, win_after in ((0, 40.0), (10, 45.5), (0, 30.0)):
        run = AnalysisRun(game_id=game.id, priority=priority, status=RunStatus.DONE)
        session.add(run)
        session.flush()
        session.add(
            MoveEval(
                run_id=run.id,
                ply=2,
                win_after=win_after,
                win_loss=6.0,
                classification=Classification.INACCURACY,
            )
        )
    session.commit()
    found = by_opponent(deviations(session, Color.WHITE))
    assert found["bishop-one"]["win_after"] == 45.5
    assert found["bishop-one"]["classification"] == "inaccuracy"
    assert "win_after" not in found["bishop-two"]


# --- the tool --------------------------------------------------------------


async def ask(coach: MCPServer, **arguments: Any) -> tuple[bool, dict[str, Any]]:
    async with Client(coach) as client:
        result = await client.call_tool("repertoire_deviations", arguments)
    block = result.content[0]
    assert isinstance(block, TextContent)
    return bool(result.is_error), json.loads(block.text)


@pytest.fixture()
def coach(sessions: sessionmaker[Session]) -> MCPServer:
    """With the repertoire switched on: off, its tools are not offered."""
    with sessions() as session:
        app_settings.set_value(session, app_settings.REPERTOIRE_ENABLED, 1)
    return build_server(sessions=sessions)


async def test_the_tool_answers_with_compact_games_and_groups(
    coach: MCPServer, games: dict[str, Game], white: None
) -> None:
    failed, answer = await ask(coach, color="white", by="owner", speeds=["blitz"], limit=1)
    assert not failed
    assert (answer["total"], answer["offset"], len(answer["games"])) == (3, 0, 1)
    assert answer["games"][0]["game"]["opponent"] == "shuffler"
    assert "source_id" not in answer["games"][0]["game"]
    assert answer["departures"][0]["last_played"] == "2026-01-03T00:00Z"

    failed, empty = await ask(coach, color="black")
    assert not failed and empty["repertoire_empty"] is True


async def test_the_tool_refuses_what_it_cannot_mean(coach: MCPServer) -> None:
    for arguments in (
        {"color": "purple"},
        {"color": "white", "by": "engine"},
        {"color": "white", "reason": "bored"},
        {"color": "white", "speeds": ["warp"]},
    ):
        failed, answer = await ask(coach, **arguments)
        assert failed and answer["error"] == "bad_argument", arguments
