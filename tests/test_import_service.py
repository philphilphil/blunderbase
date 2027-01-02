from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from backend.db.enums import (
    Color,
    EngineKind,
    JobStatus,
    Platform,
    Result,
    RunStatus,
    Source,
    Speed,
    speed_rank,
)
from backend.db.models import (
    Account,
    AnalysisRun,
    Engine,
    Game,
    GamePosition,
    ImportJob,
    Position,
)
from backend.services import app_settings, import_service
from backend.services import engines as engines_service
from backend.services import games as games_service
from backend.services.import_service import ImportFailure, ParsedGame

START_EPD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"

FIRST_GAME_UCI = [
    "e2e4",
    "e7e5",
    "g1f3",
    "b8c6",
    "f1c4",
    "g8f6",
    "f3g5",
    "d7d5",
    "e4d5",
    "f6d5",
    "g5f7",
    "e8f7",
    "d1f3",
    "f7e6",
    "b1c3",
]


def _multi_game(fixtures_dir: Path) -> str:
    return str(fixtures_dir / "multi_game.pgn")


def _count(session: Session, model: Any) -> int:
    return session.scalar(select(func.count()).select_from(model))


def _add_engine(session: Session, **changes: Any) -> Engine:
    engine = Engine(
        name=changes.pop("name", "Stockfish"),
        kind=changes.pop("kind", EngineKind.UCI),
        path="/opt/homebrew/bin/stockfish",
        enabled=changes.pop("enabled", True),
        **changes,
    )
    session.add(engine)
    session.commit()
    engines_service.assign_default_roles(session, engine)
    return engine


def _owner(session: Session, platform: Platform = Platform.LICHESS) -> Account:
    account = Account(platform=platform, username="Blunderbase", is_owner=True)
    session.add(account)
    session.commit()
    return account


def _playable(source_id: str = "zzBusy") -> ParsedGame:
    return ParsedGame(
        source=Source.LICHESS,
        source_id=source_id,
        white_name="blunderbase",
        black_name="opponent1",
        result=Result.WHITE_WIN,
        pgn="from the API",
        moves_uci=["e2e4", "e7e5"],
        moves_san=["e4", "e5"],
    )


def _locked() -> OperationalError:
    """What SQLAlchemy raises while another writer holds SQLite's single write lock."""
    return OperationalError("INSERT INTO games", {}, sqlite3.OperationalError("database is locked"))


def test_chesscom_uuid_links_do_not_make_two_games_one(session: Session, tmp_path: Path) -> None:
    """Chess.com's API names a game's page by UUID, and two of them can start with one digit."""
    path = tmp_path / "chesscom.pgn"
    path.write_text(
        "\n".join(
            f'[Site "Chess.com"]\n[Date "2027.01.01"]\n[White "{white}"]\n[Black "blunderbase"]\n'
            f'[Result "1-0"]\n[Link "https://www.chess.com/game/live/{uuid}"]\n\n1. e4 e5 1-0\n'
            for white, uuid in (
                ("opponent1", "4d51db30-0596-11f2-ab81-c3d7e201000f"),
                ("opponent2", "4e5bfc57-0597-11f2-924d-f9fbe301000f"),
            )
        ),
        encoding="utf-8",
    )

    first = import_service.run_import(session, "pgn", path=path)
    again = import_service.run_import(session, "pgn", path=path)

    assert (first.games_imported, first.games_skipped) == (2, 0)
    assert (again.games_imported, again.games_skipped) == (0, 2)


def test_a_pgn_file_imports_every_readable_game(session: Session, fixtures_dir: Path) -> None:
    job = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert job.status is JobStatus.DONE
    assert (job.games_seen, job.games_imported, job.games_skipped, job.games_failed) == (4, 3, 0, 1)
    assert job.started_at is not None and job.finished_at is not None
    assert _count(session, Game) == 3
    assert {game.source for game in session.scalars(select(Game))} == {Source.PGN}
    assert all(game.import_job_id == job.id for game in session.scalars(select(Game)))


def test_a_game_links_back_to_the_site_it_came_from(session: Session, fixtures_dir: Path) -> None:
    """Lichess writes the game's page into `Site`, chess.com into `Link`, and a file exported
    from either keeps the header — so an uploaded PGN links back too. A game with no page
    anywhere links nowhere, and a `Site` that is a name rather than an address is not one."""
    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))
    stored = list(session.scalars(select(Game)))

    assert {games_service.game_url(game) for game in stored} == {
        "https://lichess.org/abcd1234",
        "https://www.chess.com/game/live/98765432",
        "https://lichess.org/zzzz9999",
    }
    assert all(games_service.game_summary(game)["url"] for game in stored)

    # A Lichess game is its id, whatever its PGN says; a game from nowhere is None.
    lichess = stored[0]
    lichess.source, lichess.source_id, lichess.pgn = Source.LICHESS, "q1w2e3r4", '[Site "?"]\n\n*'
    assert games_service.game_url(lichess) == "https://lichess.org/q1w2e3r4"
    lichess.source, lichess.source_id = Source.FICS, "12345"
    assert games_service.game_url(lichess) is None
    assert "url" not in games_service.game_summary(lichess)


def test_a_bad_game_is_recorded_on_the_job_and_never_aborts_the_sync(
    session: Session, fixtures_dir: Path
) -> None:
    job = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert len(job.errors) == 1
    (error,) = job.errors
    assert "someone vs blunderbase" in error["ref"]
    assert "Qxf7" in error["error"]
    # The game after the broken one is still there.
    assert session.scalars(select(Game).where(Game.black_name == "opponent3")).one()


def test_a_stored_game_keeps_its_metadata(session: Session, fixtures_dir: Path) -> None:
    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    game = session.scalars(select(Game).where(Game.source_id == "abcd1234")).one()
    assert game.result is Result.WHITE_WIN
    assert game.ply_count == 15
    assert game.moves_uci == FIRST_GAME_UCI
    assert game.moves_san[:3] == ["e4", "e5", "Nf3"]
    assert game.clocks is not None and game.clocks[0] == 300.0
    assert game.played_at == datetime(2026, 2, 10, 18, 4, 11, tzinfo=UTC)
    assert game.eco == "C50"
    assert game.dedup_hash


def test_positions_are_one_row_per_ply_plus_the_final_one(
    session: Session, fixtures_dir: Path
) -> None:
    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    game = session.scalars(select(Game).where(Game.source_id == "abcd1234")).one()
    rows = list(session.scalars(select(GamePosition).where(GamePosition.game_id == game.id)))
    assert len(rows) == game.ply_count + 1
    assert [row.ply for row in rows] == list(range(game.ply_count + 1))
    assert rows[0].move_uci == "e2e4"
    assert rows[0].move_san == "e4"
    assert rows[-1].move_uci is None and rows[-1].move_san is None


def test_positions_are_shared_between_games(session: Session, fixtures_dir: Path) -> None:
    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    start = session.scalars(select(Position).where(Position.fen == START_EPD)).one()
    holders = session.scalars(
        select(GamePosition.game_id).where(GamePosition.position_id == start.id)
    ).all()
    assert len(set(holders)) == 3
    assert start.side_to_move is Color.WHITE
    # Every game reached e4-e5-Nf3-Nc6 or d4-Nf6-Nf3-d5, so the two openings never merge,
    # but the total stays below one row per ply per game.
    assert _count(session, Position) < _count(session, GamePosition)


def test_the_position_key_drops_the_move_counters(session: Session) -> None:
    rows = import_service.position_rows(
        ParsedGame(
            source=Source.PGN,
            white_name="a",
            black_name="b",
            result=Result.UNKNOWN,
            pgn="",
            moves_uci=["e2e4"],
            moves_san=["e4"],
        )
    )
    assert rows[0][0] == START_EPD
    assert len(rows[0][1]) == 16
    assert rows[1][0].startswith("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq")


def test_the_same_file_twice_imports_nothing_new(session: Session, fixtures_dir: Path) -> None:
    first = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))
    positions = _count(session, Position)
    second = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert (first.games_imported, second.games_imported) == (3, 0)
    assert second.games_skipped == 3
    assert second.games_failed == 1
    assert _count(session, Game) == 3
    assert _count(session, Position) == positions


def test_the_same_game_from_two_sources_is_stored_once(
    session: Session, fixtures_dir: Path
) -> None:
    job = ImportJob(source=Source.LICHESS, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    import_service.ingest_game(
        session,
        job,
        ParsedGame(
            source=Source.LICHESS,
            source_id="abcd1234",
            white_name="blunderbase",
            black_name="opponent1",
            result=Result.WHITE_WIN,
            pgn="from the API",
            moves_uci=FIRST_GAME_UCI,
            moves_san=[],
            played_at=datetime(2026, 2, 10, 18, 4, 11, tzinfo=UTC),
        ),
    )
    session.commit()

    second = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert second.games_imported == 2
    assert second.games_skipped == 1
    assert _count(session, Game) == 3
    assert session.scalars(select(Game).where(Game.source_id == "abcd1234")).one().source is (
        Source.LICHESS
    )


def test_a_rematch_with_the_same_moves_is_still_two_games(session: Session) -> None:
    """Two bullet games of one trap line against one opponent on one day share every
    scrap of the dedup hash. Lichess named them separately, so they are two games."""
    job = ImportJob(source=Source.LICHESS, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    played = datetime(2026, 2, 10, 18, 4, 11, tzinfo=UTC)

    def rematch(source_id: str) -> ParsedGame:
        return ParsedGame(
            source=Source.LICHESS,
            source_id=source_id,
            white_name="blunderbase",
            black_name="opponent1",
            result=Result.WHITE_WIN,
            pgn="from the API",
            moves_uci=["e2e4", "e7e5"],
            moves_san=["e4", "e5"],
            played_at=played,
        )

    first = import_service.ingest_game(session, job, rematch("zzFirst"))
    session.commit()
    second = import_service.ingest_game(session, job, rematch("zzSecond"))
    session.commit()

    assert (first.created, second.created) == (True, True)
    assert first.game.dedup_hash == second.game.dedup_hash
    assert _count(session, Game) == 2


def test_a_new_game_arrives_with_its_engine_hidden_only_while_the_setting_says_so(
    session: Session,
) -> None:
    """The threshold is the setting at the moment the game is stored, read against the
    game's speed and copied onto the row: a game stored before it was set stays as it was, a
    game faster than it speaks at once, and a game that is not the owner's is never held
    back — there is nothing of theirs to read first."""
    job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()

    def game(source_id: str, speed: Speed = Speed.RAPID) -> ParsedGame:
        return ParsedGame(
            source=Source.LICHESS,
            source_id=source_id,
            white_name="blunderbase",
            black_name="opponent1",
            result=Result.WHITE_WIN,
            pgn="from the API",
            speed=speed,
            moves_uci=["e2e4", "e7e5"],
            moves_san=["e4", "e5"],
            played_at=datetime(2026, 3, 1, 12, 0, tzinfo=UTC),
        )

    before = import_service.ingest_game(session, job, game("zzBefore"))
    session.commit()
    app_settings.set_value(session, app_settings.HIDE_ENGINE_NEW_GAMES, speed_rank(Speed.RAPID))
    hidden = import_service.ingest_game(session, job, game("zzHidden"))
    quick = import_service.ingest_game(session, job, game("zzBlitz", Speed.BLITZ))
    not_mine = import_service.ingest_game(session, job, game("zzModel"), presume_owner=False)
    explicit = import_service.ingest_game(
        session, job, game("zzShown"), hide_engine_from=app_settings.HIDE_ENGINE_NEVER
    )
    session.commit()

    assert before.game is not None and before.game.engine_hidden is False
    assert hidden.game is not None and hidden.game.engine_hidden is True
    assert quick.game is not None and quick.game.engine_hidden is False
    assert not_mine.game is not None and not_mine.game.engine_hidden is False
    assert explicit.game is not None and explicit.game.engine_hidden is False
    # The summary every payload embeds carries it, so a list row knows to hold back too.
    assert games_service.game_summary(hidden.game)["engine_hidden"] is True

    # And the owner's own word on the game outranks the import's.
    assert games_service.set_engine_hidden(session, hidden.game.id, False) is hidden.game
    assert hidden.game.engine_hidden is False
    assert games_service.set_engine_hidden(session, 10**9, False) is None


def test_deleting_one_rematch_does_not_block_the_other(session: Session) -> None:
    """The deletion record is matched on exactly the terms a duplicate is.

    Two bullet games of one trap line share every scrap of the hash, so a record that
    matched by hash alone would refuse the second game because the first was deleted.
    Lichess named them separately: they are two games, and only one of them was thrown away.
    """
    job = ImportJob(source=Source.LICHESS, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    played = datetime(2026, 2, 10, 18, 4, 11, tzinfo=UTC)

    def rematch(source_id: str) -> ParsedGame:
        return ParsedGame(
            source=Source.LICHESS,
            source_id=source_id,
            white_name="blunderbase",
            black_name="opponent1",
            result=Result.WHITE_WIN,
            pgn="from the API",
            moves_uci=["e2e4", "e7e5"],
            moves_san=["e4", "e5"],
            played_at=played,
        )

    first = import_service.ingest_game(session, job, rematch("zzFirst"))
    session.commit()
    assert first.game is not None
    games_service.delete_games(session, [first.game.id])

    again = import_service.ingest_game(session, job, rematch("zzFirst"))
    other = import_service.ingest_game(session, job, rematch("zzSecond"))
    session.commit()

    assert (again.blocked, again.created) == (True, False)
    assert (other.blocked, other.created) == (False, True)
    assert _count(session, Game) == 1


def test_a_source_id_dedups_even_when_the_moves_differ(session: Session) -> None:
    job = ImportJob(source=Source.LICHESS, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    parsed = ParsedGame(
        source=Source.LICHESS,
        source_id="abcd1234",
        white_name="blunderbase",
        black_name="opponent1",
        result=Result.WHITE_WIN,
        pgn="",
        moves_uci=["e2e4"],
        moves_san=["e4"],
    )
    assert import_service.ingest_game(session, job, parsed).created is True
    session.commit()

    parsed.moves_uci = ["d2d4"]
    parsed.moves_san = ["d4"]
    assert import_service.ingest_game(session, job, parsed).created is False
    assert _count(session, Game) == 1


def test_owner_colour_comes_from_the_accounts(session: Session, fixtures_dir: Path) -> None:
    _owner(session)
    account = session.scalars(select(Account)).one()

    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    white = session.scalars(select(Game).where(Game.source_id == "abcd1234")).one()
    black = session.scalars(select(Game).where(Game.source_id == "98765432")).one()
    assert white.owner_color is Color.WHITE
    assert white.white_account_id == account.id
    assert black.owner_color is Color.BLACK
    assert black.black_account_id == account.id


def test_without_an_account_the_owner_colour_stays_unknown(
    session: Session, fixtures_dir: Path
) -> None:
    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    games = list(session.scalars(select(Game)))
    assert all(game.owner_color is None for game in games)
    assert all(game.white_account_id is None and game.black_account_id is None for game in games)


def test_an_account_on_another_platform_does_not_claim_a_platform_game(session: Session) -> None:
    session.add(Account(platform=Platform.CHESSCOM, username="blunderbase", is_owner=True))
    session.commit()
    index = import_service.AccountIndex.load(session)

    assert index.match(Source.LICHESS, "blunderbase") == (None, False)
    assert index.match(Source.PGN, "blunderbase")[1] is True
    assert index.match(Source.CHESSCOM, "blunderbase")[1] is True
    assert index.match(Source.PGN, "  BLUNDERBASE ")[1] is True
    assert index.match(Source.PGN, "") == (None, False)


def test_an_import_enqueues_an_import_pass_per_game(session: Session, fixtures_dir: Path) -> None:
    """At import priority and the import budget: nodes alone, the configured lines, and
    no tier written — the column is only read for old rows now."""
    engine = _add_engine(session)

    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    runs = list(session.scalars(select(AnalysisRun)))
    assert len(runs) == 3
    assert {run.status for run in runs} == {RunStatus.QUEUED}
    assert {run.tier for run in runs} == {None}
    assert {run.engine_id for run in runs} == {engine.id}
    assert {run.priority for run in runs} == {import_service.IMPORT_PRIORITY}
    assert {(run.nodes, run.depth, run.seconds) for run in runs} == {
        (app_settings.ANALYSIS_NODES_DEFAULT, None, None)
    }
    assert {run.multipv for run in runs} == {app_settings.ANALYSIS_MULTIPV_DEFAULT}


def test_an_import_that_skips_evaluation_stores_the_games_and_queues_nothing(
    session: Session, fixtures_dir: Path
) -> None:
    """`analyze=False` is the long first sync of an archive: the games land, and the passes
    are asked for later over the ones the owner actually wants to look at."""
    _add_engine(session)

    job = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), analyze=False
    )

    assert job.status is JobStatus.DONE
    assert job.games_imported == 3
    assert _count(session, Game) == 3
    assert _count(session, AnalysisRun) == 0


def test_a_later_import_still_evaluates_after_one_that_skipped_it(
    session: Session, fixtures_dir: Path
) -> None:
    """The flag is one sync's, not the database's: the next sync queues its passes again."""
    _add_engine(session)
    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir), analyze=False)

    import_service.run_import(session, "pgn", path=str(fixtures_dir / "analysis_game.pgn"))

    assert _count(session, AnalysisRun) == 1


def test_an_import_queues_against_the_engine_assigned_to_the_analysis_role(
    session: Session, fixtures_dir: Path
) -> None:
    engine = _add_engine(session)
    _add_engine(session, name="Spare")

    import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert {run.engine_id for run in session.scalars(select(AnalysisRun))} == {engine.id}


def test_no_enabled_engine_means_no_run_and_a_clean_import(
    session: Session, fixtures_dir: Path
) -> None:
    _add_engine(session, enabled=False)

    job = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert job.status is JobStatus.DONE
    assert job.games_imported == 3
    assert _count(session, AnalysisRun) == 0


def test_a_maia_engine_is_never_the_analysis_stand_in(session: Session) -> None:
    _add_engine(session, name="Maia 1700", kind=EngineKind.MAIA)
    assert import_service.analysis_role_engine(session) is None


def test_progress_events_report_every_game_and_the_end(
    session: Session, fixtures_dir: Path
) -> None:
    events: list[dict[str, Any]] = []
    job = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), progress=events.append
    )

    kinds = [event["event"] for event in events]
    assert kinds[0] == import_service.EVENT_IMPORT_STARTED
    assert kinds[-1] == import_service.EVENT_IMPORT_FINISHED
    assert kinds.count(import_service.EVENT_IMPORT_GAME) == 4
    assert all(event["job_id"] == job.id for event in events)
    assert all(event["source"] == "pgn" for event in events)

    games = [event for event in events if event["event"] == import_service.EVENT_IMPORT_GAME]
    assert [event["status"] for event in games] == ["imported", "imported", "failed", "imported"]
    assert games[0]["game_id"] is not None
    assert games[2]["game_id"] is None and "Qxf7" in games[2]["error"]
    assert games[-1]["seen"] == 4
    assert events[-1]["status"] == "done"
    assert events[-1]["imported"] == 3


def test_a_progress_subscriber_that_raises_cannot_abort_a_sync(
    session: Session, fixtures_dir: Path
) -> None:
    def explode(event: dict[str, Any]) -> None:
        raise RuntimeError("the websocket went away")

    job = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), progress=explode
    )

    assert job.status is JobStatus.DONE
    assert job.games_imported == 3


def test_an_adapter_level_error_fails_the_job_without_losing_it(session: Session) -> None:
    job = import_service.run_import(session, "pgn", path="/nowhere/at/all.pgn")

    assert job.status is JobStatus.FAILED
    assert "FileNotFoundError" in job.message
    assert session.get(ImportJob, job.id) is job
    assert _count(session, Game) == 0


def test_a_game_the_pipeline_cannot_replay_is_a_per_game_failure(session: Session) -> None:
    job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    broken = ParsedGame(
        source=Source.PGN,
        white_name="a",
        black_name="b",
        result=Result.UNKNOWN,
        pgn="",
        moves_uci=["e2e4", "e2e4"],
        moves_san=["e4", "e4"],
    )
    good = ParsedGame(
        source=Source.PGN,
        white_name="c",
        black_name="d",
        result=Result.UNKNOWN,
        pgn="",
        moves_uci=["d2d4"],
        moves_san=["d4"],
    )

    result = import_service.ingest_games(session, job, [broken, good])

    assert (result.seen, result.imported, result.failed) == (2, 1, 1)
    assert result.errors[0]["ref"] == "a vs b"
    assert _count(session, Game) == 1


def test_an_adapter_failure_item_lands_in_the_errors(session: Session) -> None:
    job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()

    result = import_service.ingest_games(session, job, [ImportFailure(ref="game 7", error="nope")])

    assert result.failed == 1
    assert job.errors == [{"ref": "game 7", "error": "nope"}]


def test_a_game_the_database_was_busy_for_is_stored_when_the_lock_clears(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """SQLite has one writer, and a sweep or a second sync can hold it past the busy
    timeout. That is backpressure, not a game the library cannot have."""
    job = ImportJob(source=Source.LICHESS, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    stored = import_service.ingest_game
    attempts = 0

    def busy_once(*args: Any, **options: Any) -> import_service.IngestOutcome:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise _locked()
        return stored(*args, **options)

    monkeypatch.setattr(import_service, "ingest_game", busy_once)
    waited: list[float] = []

    result = import_service.ingest_games(session, job, [_playable()], sleep=waited.append)

    assert attempts == 2
    assert (result.imported, result.failed) == (1, 0)
    assert result.errors == []
    assert _count(session, Game) == 1
    assert waited == [import_service.DB_RETRY_INITIAL_SECONDS]


def test_a_game_the_database_never_took_is_still_recorded_as_a_failure(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The retries are bounded: somebody is waiting on a sync, and a game that never gets
    in is reported rather than retried for ever. The cursor is what keeps it findable."""
    job = ImportJob(source=Source.LICHESS, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    attempts = 0

    def always_busy(*args: Any, **options: Any) -> import_service.IngestOutcome:
        nonlocal attempts
        attempts += 1
        raise _locked()

    monkeypatch.setattr(import_service, "ingest_game", always_busy)
    waited: list[float] = []

    result = import_service.ingest_games(session, job, [_playable()], sleep=waited.append)

    assert attempts == import_service.DB_RETRY_ATTEMPTS
    assert (result.imported, result.failed) == (0, 1)
    assert "database is locked" in result.errors[0]["error"]
    assert _count(session, Game) == 0
    assert waited == sorted(waited) and len(waited) == import_service.DB_RETRY_ATTEMPTS - 1
    assert max(waited) <= import_service.DB_RETRY_MAX_SECONDS


def test_a_game_the_pipeline_cannot_replay_is_never_tried_again(session: Session) -> None:
    """An illegal move list is wrong however long the database is left alone."""
    job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()
    broken = ParsedGame(
        source=Source.PGN,
        white_name="a",
        black_name="b",
        result=Result.UNKNOWN,
        pgn="",
        moves_uci=["e2e4", "e2e4"],
        moves_san=["e4", "e4"],
    )
    waited: list[float] = []

    result = import_service.ingest_games(session, job, [broken], sleep=waited.append)

    assert result.failed == 1
    assert waited == []


def test_chess960_replays_from_its_own_start_position(
    session: Session, fixtures_dir: Path
) -> None:
    job = import_service.run_import(session, "pgn", path=str(fixtures_dir / "chess960.pgn"))

    assert job.games_imported == 1
    game = session.scalars(select(Game)).one()
    assert game.variant == "chess960"
    assert game.ply_count == 7
    assert _count(session, GamePosition) == 8
    first = session.scalars(
        select(Position).join(GamePosition).where(GamePosition.ply == 0)
    ).one()
    assert first.fen.startswith("bqnbnrkr/pppppppp")


def test_jobs_are_listed_newest_first_and_findable(session: Session, fixtures_dir: Path) -> None:
    first = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))
    second = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    jobs = import_service.list_jobs(session)
    assert [job.id for job in jobs] == [second.id, first.id]
    assert import_service.list_jobs(session, source="lichess") == []
    assert import_service.get_job(session, first.id) is first
    assert import_service.get_job(session, 9999) is None


def test_the_latest_cursor_is_the_last_successful_sync(session: Session) -> None:
    assert import_service.latest_cursor(session, "lichess") is None
    session.add_all(
        [
            ImportJob(source=Source.LICHESS, status=JobStatus.DONE, cursor="100"),
            ImportJob(source=Source.LICHESS, status=JobStatus.DONE, cursor="200"),
            ImportJob(source=Source.LICHESS, status=JobStatus.FAILED, cursor="300"),
        ]
    )
    session.commit()

    assert import_service.latest_cursor(session, "lichess") == "200"


def test_an_unregistered_source_raises_before_a_job_is_created(session: Session) -> None:
    with pytest.raises(import_service.UnknownSourceError):
        import_service.run_import(session, "telepathy")
    assert _count(session, ImportJob) == 0


def test_a_game_its_source_did_not_name_is_named_from_the_book(session: Session) -> None:
    """A PGN without ECO tags — or a masters game — is named the way the explorer names
    positions: by the deepest position on its line the vendored book knows."""
    job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
    session.add(job)
    session.commit()

    outcome = import_service.ingest_game(
        session,
        job,
        ParsedGame(
            source=Source.PGN,
            white_name="a",
            black_name="b",
            result=Result.UNKNOWN,
            pgn="",
            moves_uci=["e2e4", "e7e6", "d2d4", "d7d5"],
            moves_san=["e4", "e6", "d4", "d5"],
        ),
        analyze=False,
    )

    assert outcome.game is not None
    assert outcome.game.eco == "C00"
    assert outcome.game.opening_name == "French Defense"

    # A source that named the game is believed as it was, book or no book.
    named = import_service.ingest_game(
        session,
        job,
        ParsedGame(
            source=Source.PGN,
            white_name="c",
            black_name="d",
            result=Result.UNKNOWN,
            pgn="",
            moves_uci=["e2e4", "e7e6"],
            moves_san=["e4", "e6"],
            eco="X99",
            opening_name="As the file says",
        ),
        analyze=False,
    )
    assert named.game is not None
    assert (named.game.eco, named.game.opening_name) == ("X99", "As the file says")

    # When a source sends only an ECO code without an opening name (such as a thematic
    # game or a stripped PGN), fill the missing name from the vendored book while keeping
    # the source's ECO code.
    halloween_fen = "r1bqkb1r/pppp1ppp/2n2n2/4N3/4P3/2N5/PPPP1PPP/R1BQKB1R b KQkq - 0 4"
    eco_only = import_service.ingest_game(
        session,
        job,
        ParsedGame(
            source=Source.PGN,
            white_name="e",
            black_name="f",
            result=Result.UNKNOWN,
            pgn=f'[SetUp "1"]\n[FEN "{halloween_fen}"]\n',
            initial_fen=halloween_fen,
            moves_uci=["c6e5", "d2d4"],
            moves_san=["Nxe5", "d4"],
            eco="C47",
            opening_name=None,
        ),
        analyze=False,
    )
    assert eco_only.game is not None
    assert (eco_only.game.eco, eco_only.game.opening_name) == (
        "C47",
        "Four Knights Game: Halloween Gambit",
    )


# --- stopping a run --------------------------------------------------------


def _stop_after(session: Session, games: int) -> Any:
    """A progress hook that asks the run to stop once it has reported `games` of them."""
    reported: list[str] = []

    def hook(event: dict[str, Any]) -> None:
        if event["event"] != import_service.EVENT_IMPORT_GAME:
            return
        reported.append(event["ref"])
        if len(reported) == games:
            import_service.cancel_job(session, event["job_id"])

    return hook


def test_a_stopped_import_keeps_what_it_stored(session: Session, fixtures_dir: Path) -> None:
    job = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), progress=_stop_after(session, 1)
    )

    assert job.status is JobStatus.CANCELLED
    # The file holds four games; the run stopped between the first and the second.
    assert (job.games_seen, job.games_imported) == (1, 1)
    assert _count(session, Game) == 1
    assert job.finished_at is not None


def test_running_a_stopped_import_again_takes_the_rest(
    session: Session, fixtures_dir: Path
) -> None:
    stopped = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), progress=_stop_after(session, 1)
    )
    again = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert stopped.status is JobStatus.CANCELLED
    assert again.status is JobStatus.DONE
    # The game the stopped run got in is skipped by the second, not stored twice.
    assert (again.games_seen, again.games_imported, again.games_skipped) == (4, 2, 1)
    assert _count(session, Game) == 3


def test_a_stopped_run_records_no_cursor(
    session: Session, fixtures_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A cursor is what the next run resumes from, and this one did not reach its end."""
    pgn = import_service.get_adapter("pgn")

    def adapter(session: Session, job: ImportJob, **options: Any) -> Any:
        result = pgn(session, job, **options)
        result.cursor = "somewhere in the middle"
        return result

    monkeypatch.setattr(import_service, "get_adapter", lambda source: adapter)
    job = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), progress=_stop_after(session, 1)
    )

    assert job.status is JobStatus.CANCELLED
    assert job.cursor is None


def test_a_run_that_was_not_stopped_still_records_its_cursor(
    session: Session, fixtures_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pgn = import_service.get_adapter("pgn")

    def adapter(session: Session, job: ImportJob, **options: Any) -> Any:
        result = pgn(session, job, **options)
        result.cursor = "the end of the file"
        return result

    monkeypatch.setattr(import_service, "get_adapter", lambda source: adapter)
    job = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    assert job.status is JobStatus.DONE
    assert job.cursor == "the end of the file"


def test_a_finished_job_cannot_be_stopped(session: Session, fixtures_dir: Path) -> None:
    job = import_service.run_import(session, "pgn", path=_multi_game(fixtures_dir))

    with pytest.raises(import_service.JobNotRunningError):
        import_service.cancel_job(session, job.id)


def test_stopping_a_job_that_does_not_exist_is_refused(session: Session) -> None:
    with pytest.raises(import_service.UnknownJobError):
        import_service.cancel_job(session, 4321)


def test_a_stop_asked_for_late_does_not_reach_the_next_run(
    session: Session, fixtures_dir: Path
) -> None:
    """The signal is dropped when its run ends, so a stale id cannot stop a later import."""
    stopped = import_service.run_import(
        session, "pgn", path=_multi_game(fixtures_dir), progress=_stop_after(session, 1)
    )

    assert not import_service.cancel_requested(stopped.id)
