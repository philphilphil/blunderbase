"""Resetting the synced games: what goes, what stays, and that the next sync starts over.

The library here holds one game by every route there is into it, because the point of the
reset is the line between them: the owner's own games off a site a sync reads go, and
everything a sync could not bring back stays with all that hangs off it.
"""

from __future__ import annotations

import json
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.adapters import lichess
from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import (
    Color,
    EngineKind,
    JobStatus,
    Platform,
    Result,
    RunStatus,
    Source,
)
from backend.db.migrate import upgrade_to_head
from backend.db.models import (
    Account,
    AnalysisRun,
    CorrespondenceNode,
    DeletedGame,
    Engine,
    Game,
    GameCollection,
    GamePosition,
    ImportJob,
    Line,
    MoveEval,
    Note,
    Position,
    PositionMove,
)
from backend.db.session import get_sessionmaker
from backend.services import collections as collections_service
from backend.services import correspondence as correspondence_service
from backend.services import events as events_service
from backend.services import explorer, import_service
from backend.services import games as games_service
from backend.services import notes as notes_service
from backend.services.games import SyncRunningError
from backend.services.import_service import ParsedGame, run_import
from tests.conftest import OWNER_PASSWORD, running_app

OWNER = "blunderbase"
MOVES = ["e2e4", "e7e5", "g1f3", "b8c6"]
SANS = ["e4", "e5", "Nf3", "Nc6"]
SYNCED = (Source.LICHESS, Source.CHESSCOM, Source.FICS)
PLAYER = "ExamplePlayer"
EXPORT = f"https://lichess.org/api/games/user/{PLAYER}"


def _parsed(source: Source, source_id: str | None, white: str = OWNER) -> ParsedGame:
    return ParsedGame(
        source=source,
        source_id=source_id,
        white_name=white,
        black_name=f"opponent-{source_id}",
        result=Result.WHITE_WIN,
        pgn="from a site",
        moves_uci=list(MOVES),
        moves_san=list(SANS),
    )


def _sync(session: Session, source: Source, *source_ids: str, cursor: str = "stamp") -> list[Game]:
    """What a finished sync of one site leaves behind: its games, its job and its cursor."""
    account = session.scalars(
        select(Account).where(Account.platform == Platform(str(source)))
    ).one()
    job = ImportJob(
        source=source,
        account_id=account.id,
        status=JobStatus.RUNNING,
        unfinished=["stillrun"],
    )
    import_service.ingest_games(
        session, job, [_parsed(source, source_id) for source_id in source_ids], analyze=False
    )
    job.status = JobStatus.DONE
    job.cursor = cursor
    session.commit()
    return list(session.scalars(select(Game).where(Game.import_job_id == job.id)))


def _reference(session: Session, source: Source, source_id: str) -> Game:
    """A model game added from the reference explorer: the same source name, not the owner's."""
    outcome = import_service.import_one(
        session, _parsed(source, source_id, white="Somebody"), presume_owner=False, analyze=False
    )
    assert outcome.game is not None and not outcome.game.is_owner_game
    return outcome.game


def _upload(session: Session, source_id: str) -> Game:
    """A PGN file with one game in it, under a job of its own."""
    job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    import_service.ingest_games(session, job, [_parsed(Source.PGN, source_id)], analyze=False)
    job.status = JobStatus.DONE
    session.commit()
    return session.scalars(select(Game).where(Game.import_job_id == job.id)).one()


def _dress(session: Session, game: Game, engine: Engine, collection_id: int) -> None:
    """One of everything that can hang off a game."""
    run = AnalysisRun(game_id=game.id, engine_id=engine.id, status=RunStatus.DONE)
    session.add(run)
    session.flush()
    session.add(MoveEval(run_id=run.id, ply=0, win_loss=1.0))
    session.commit()
    notes_service.save_note(session, "about this game", game_id=game.id)
    notes_service.save_line(session, game.id, 1, ["c7c5"])
    collections_service.add_games(session, collection_id, [game.id])


@pytest.fixture()
def accounts(session: Session) -> None:
    session.add_all(
        Account(platform=platform, username=OWNER, is_owner=True)
        for platform in (Platform.LICHESS, Platform.CHESSCOM, Platform.FICS)
    )
    session.commit()


@pytest.fixture()
def heard() -> Iterator[list[dict[str, Any]]]:
    events: list[dict[str, Any]] = []
    cancel = events_service.subscribe(events.append)
    yield events
    cancel()


def _count(session: Session, model: Any) -> int:
    return int(session.scalar(select(func.count()).select_from(model)) or 0)


# --- what goes and what stays ------------------------------------------------


def test_only_the_owners_synced_games_go_and_the_rest_keep_everything(
    session: Session, accounts: None
) -> None:
    engine = Engine(name="fish", kind=EngineKind.UCI, path="/nonexistent")
    session.add(engine)
    session.commit()
    club = collections_service.create_collection(session, name="Club")

    synced = [_sync(session, source, f"{source}01")[0] for source in SYNCED]
    correspondence = correspondence_service.create_game(
        session, white=OWNER, black="Gegner", owner_color=Color.WHITE, iccf_id="1234567"
    )
    by_hand = correspondence_service.create_game(
        session, white=OWNER, black="Elsewhere", owner_color=Color.WHITE
    )
    played = [
        session.get(Game, answer["game"]["game_id"]) for answer in (correspondence, by_hand)
    ]
    assert [game.source for game in played] == [Source.ICCF, Source.MANUAL]
    others = [
        _upload(session, "pgngame1"),
        _reference(session, Source.LICHESS, "modelgam"),
        _reference(session, Source.MASTERS, "mastergm"),
    ]
    for game in (*synced, *others):
        _dress(session, game, engine, club.id)
    position_note = notes_service.save_note(
        session, "a plan", fen="rnbqkbnr/pppp1ppp/4p3/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 2"
    )
    staying = {game.id for game in (*others, *played)}
    dressed = {game.id for game in others}
    nodes = _count(session, CorrespondenceNode)
    assert games_service.count_synced_games(session) == 3

    reset = games_service.reset_synced_games(session)

    assert (reset.games, reset.runs, reset.notes, reset.import_jobs) == (3, 3, 3, 3)
    assert set(session.scalars(select(Game.id))) == staying
    assert set(session.scalars(select(GamePosition.game_id))) == staying
    assert set(session.scalars(select(AnalysisRun.game_id))) == dressed
    assert _count(session, MoveEval) == len(dressed)
    assert set(session.scalars(select(Line.game_id))) == dressed
    assert set(session.scalars(select(GameCollection.game_id))) == dressed
    assert set(session.scalars(select(Note.game_id))) == {*dressed, None}
    assert session.get(Note, position_note.id) is not None
    assert _count(session, CorrespondenceNode) == nodes
    # Configuration is not library.
    assert _count(session, Account) == 3
    assert collections_service.get_collection(session, club.id).name == "Club"
    assert games_service.count_synced_games(session) == 0


def test_a_correspondence_games_running_search_is_left_alone(
    session: Session, accounts: None, heard: list[dict[str, Any]]
) -> None:
    engine = Engine(name="fish", kind=EngineKind.UCI, path=sys.executable, enabled=True)
    session.add(engine)
    session.commit()
    _sync(session, Source.LICHESS, "aaaa0001")
    game = correspondence_service.create_game(
        session, white=OWNER, black="Gegner", owner_color=Color.WHITE, iccf_id="1234567"
    )
    search = correspondence_service.start_search(
        session, node_id=game["tree"]["id"], engine_id=engine.id
    )
    heard.clear()

    games_service.reset_synced_games(session)

    assert correspondence_service.search_state(session, search["id"]) == "queued"
    assert [e for e in heard if e["event"] == correspondence_service.EVENT_SEARCH] == []


def test_the_reset_leaves_the_record_of_deleted_games_as_it_was(
    session: Session, accounts: None
) -> None:
    """No tombstones of its own, which would block the sync, and none of the old ones lost."""
    thrown_away, _kept = _sync(session, Source.LICHESS, "aaaa0001", "aaaa0002")
    games_service.delete_games(session, [thrown_away.id])

    games_service.reset_synced_games(session)

    assert list(session.scalars(select(DeletedGame.source_id))) == ["aaaa0001"]


def test_notes_on_positions_stay_and_are_back_with_the_next_sync(
    session: Session, accounts: None
) -> None:
    (game,) = _sync(session, Source.LICHESS, "aaaa0001")
    plan = notes_service.save_note(session, "a plan", game_id=game.id, ply=3, symbols=["!"]).id
    notes_service.save_note(session, "a nervous game", game_id=game.id)

    reset = games_service.reset_synced_games(session)

    assert reset.notes == 1
    (kept,) = session.scalars(select(Note))
    assert (kept.id, kept.game_id, kept.ply, kept.symbols) == (plan, None, None, [])
    (again,) = _sync(session, Source.LICHESS, "aaaa0001")
    (row,) = games_service.game_notes(session, again.id)
    assert (row["id"], row["ply"]) == (plan, 3)


def test_collections_stay_and_their_rule_takes_the_games_back_in(
    session: Session, accounts: None, heard: list[dict[str, Any]]
) -> None:
    club = collections_service.create_collection(
        session, name="Club", rule={"source": "lichess"}
    )
    _sync(session, Source.LICHESS, "aaaa0001")
    assert _count(session, GameCollection) == 1
    heard.clear()

    games_service.reset_synced_games(session)

    assert _count(session, GameCollection) == 0
    changed = [e for e in heard if e["event"] == collections_service.EVENT_CHANGED]
    assert [e["membership"] for e in changed] == [True]

    (again,) = _sync(session, Source.LICHESS, "aaaa0001")
    assert session.scalars(select(GameCollection.game_id)).all() == [again.id]
    assert session.scalars(select(GameCollection.collection_id)).all() == [club.id]


def test_the_explorers_book_forgets_the_synced_games_and_keeps_the_others(
    session: Session, accounts: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    _sync(session, Source.LICHESS, "aaaa0001", "aaaa0002")
    _upload(session, "pgngame1")
    _upload(session, "pgngame2")
    while explorer.rebuild_position_books(session):
        pass
    assert explorer.opening_explorer(session)["totals"]["games"] == 4

    games_service.reset_synced_games(session)

    # Before the sweep, folded live, and after it, read from the book.
    assert explorer.opening_explorer(session)["totals"]["games"] == 2
    assert explorer.BOOK_DIRTY in set(session.scalars(select(Position.book_state)))
    while explorer.rebuild_position_books(session):
        pass
    assert _count(session, PositionMove) > 0
    assert explorer.opening_explorer(session)["totals"]["games"] == 2


# --- the sync history ----------------------------------------------------------


def test_the_sites_positions_go_and_every_other_job_stays(
    session: Session, accounts: None
) -> None:
    for source in SYNCED:
        _sync(session, source, f"{source}01")
    # A sync that found nothing new holds the newest cursor and no game at all.
    _sync(session, Source.LICHESS, cursor="newest")
    # From before syncs named their account: found by the username in its message.
    session.add(
        ImportJob(source=Source.CHESSCOM, status=JobStatus.DONE, cursor="old", message=OWNER)
    )
    session.add(ImportJob(source=Source.LICHESS, status=JobStatus.FAILED, message="no answer"))
    session.commit()
    upload = _upload(session, "pgngame1").import_job_id
    model = _reference(session, Source.LICHESS, "modelgam").import_job_id
    account_id = session.scalars(
        select(Account.id).where(Account.platform == Platform.LICHESS)
    ).one()
    assert import_service.latest_unfinished(session, "lichess", account_id) == ["stillrun"]

    reset = games_service.reset_synced_games(session)

    assert reset.import_jobs == 6
    # The reference game's own job is not a sync: the game still names it.
    assert set(session.scalars(select(ImportJob.id))) == {upload, model}
    for source in SYNCED:
        assert import_service.account_cursor(session, str(source), OWNER) is None
        assert import_service.latest_cursor(session, str(source)) is None
    assert import_service.latest_unfinished(session, "lichess", account_id) is None


@pytest.mark.parametrize("source", SYNCED)
def test_a_reset_is_refused_while_one_of_the_sites_is_syncing(
    session: Session, accounts: None, source: Source
) -> None:
    """The running sync would end by writing a cursor past every game the reset took."""
    _sync(session, Source.LICHESS, "aaaa0001")
    session.add(ImportJob(source=source, status=JobStatus.RUNNING))
    session.commit()

    with pytest.raises(SyncRunningError):
        games_service.reset_synced_games(session)

    assert games_service.count_synced_games(session) == 1
    assert _count(session, ImportJob) == 2
    assert import_service.latest_cursor(session, "lichess") == "stamp"


def test_a_pgn_that_is_being_read_is_no_reason_to_refuse(session: Session, accounts: None) -> None:
    """A PGN has no cursor to spoil, and its job outlives the reset."""
    _sync(session, Source.LICHESS, "aaaa0001")
    upload = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    session.add(upload)
    session.commit()

    assert games_service.reset_synced_games(session).games == 1

    import_service.ingest_games(
        session, upload, [_parsed(Source.PGN, "pgngame1")], analyze=False
    )
    assert session.scalars(select(Game.source)).all() == [Source.PGN]


@respx.mock
def test_the_next_sync_reads_the_archive_from_the_start_and_brings_the_games_back(
    session: Session, fixtures_dir: Path
) -> None:
    archive = (fixtures_dir / "lichess_games.ndjson").read_text(encoding="utf-8")
    route = respx.get(EXPORT).mock(return_value=httpx.Response(200, text=archive))
    # The first game of the archive was imported as a PGN before the account was connected,
    # so the sync skipped it: it is a PGN game, and the reset must leave it one.
    first = json.loads(archive.splitlines()[0])
    pgn = lichess.parse_game(first).pgn
    run_import(session, Source.PGN, text=pgn)
    run_import(session, Source.LICHESS, username=PLAYER)
    before = {game.source_id: game.source for game in session.scalars(select(Game))}
    assert before["zzDanish"] is Source.PGN
    assert list(before.values()).count(Source.LICHESS) == 5
    # And one was deleted by hand, which is a decision a reset does not take back.
    unwanted = session.scalars(select(Game).where(Game.source_id == "zzCasual")).one()
    games_service.delete_games(session, [unwanted.id])

    assert games_service.reset_synced_games(session).games == 4
    assert session.scalars(select(Game.source_id)).all() == ["zzDanish"]

    calls = len(route.calls)
    again = run_import(session, Source.LICHESS, username=PLAYER)

    assert "since" not in route.calls[calls].request.url.params
    assert (again.games_imported, again.games_skipped, again.games_blocked) == (4, 1, 1)
    after = {game.source_id: game.source for game in session.scalars(select(Game))}
    assert after == {key: value for key, value in before.items() if key != "zzCasual"}


# --- over HTTP -------------------------------------------------------------------


@pytest.fixture()
def api(settings: Settings, fixtures_dir: Path) -> Iterator[TestClient]:
    """Two synced games, and the six of a PGN."""
    settings.analysis_workers = False
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
        session.commit()
        run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
        _sync(session, Source.LICHESS, "aaaa0001", "aaaa0002")
    with running_app(create_app(settings)) as client:
        yield client


RESET = "/library/synced-games/reset"


def test_the_page_is_told_how_many_games_a_reset_would_take(api: TestClient) -> None:
    assert api.get("/games").json()["total"] == 8
    assert api.get("/library/synced-games").json() == {"games": 2}


@pytest.mark.parametrize("body", [{}, {"password": "not-the-one"}])
def test_a_reset_without_the_password_takes_nothing(api: TestClient, body: dict[str, str]) -> None:
    """Being signed in is not consent: the password is asked for again, and refused."""
    response = api.post(RESET, json=body)

    assert response.status_code == 401
    assert response.json()["error"] == "invalid_password"
    assert api.get("/games").json()["total"] == 8


def test_the_owners_password_resets_the_synced_games_and_says_what_it_took(
    api: TestClient,
) -> None:
    response = api.post(RESET, json={"password": OWNER_PASSWORD})

    assert response.status_code == 200
    assert response.json() == {"games": 2, "runs": 0, "notes": 0, "import_jobs": 1}
    assert api.get("/games").json()["total"] == 6
    assert [job["source"] for job in api.get("/import/jobs").json()["jobs"]] == ["pgn"]
    assert api.get("/library/deleted-games").json()["total"] == 0
    assert api.get("/library/synced-games").json() == {"games": 0}


def test_a_reset_during_a_sync_is_a_typed_409(settings: Settings, api: TestClient) -> None:
    with get_sessionmaker(settings)() as session:
        session.add(ImportJob(source=Source.CHESSCOM, status=JobStatus.RUNNING))
        session.commit()

    response = api.post(RESET, json={"password": OWNER_PASSWORD})

    assert response.status_code == 409
    assert response.json()["error"] == "sync_running"
    assert api.get("/library/synced-games").json() == {"games": 2}


def test_no_route_deletes_the_whole_library_any_more(api: TestClient) -> None:
    """A tab from before the update must get an error rather than a different deletion."""
    response = api.post("/games/delete-all", json={"password": OWNER_PASSWORD})

    assert response.status_code in (404, 405, 422)
    assert api.get("/games").json()["total"] == 8
