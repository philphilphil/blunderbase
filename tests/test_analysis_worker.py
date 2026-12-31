"""The analysis workers end to end: real subprocesses, real rows, real failures.

Every engine here is `fake_uci.py` — a subprocess speaking UCI over a pipe — so the whole
path is exercised: the pool starting a process, python-chess talking to it, the adapter
reading its info lines, the plan turning them into `MoveEval` rows, and one commit at the
end. The scores are scripted, which is what makes the classifications assertable.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from typing import Any

import pytest
from fake_uci import MAIA_OPTIONS, STOCKFISH_OPTIONS, commands, fake_engine_command
from sqlalchemy import Engine as SaEngine
from sqlalchemy import event, select
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.orm import Session, sessionmaker

from backend.adapters import stockfish
from backend.config import MAIA_DEFAULT_RATING, Settings
from backend.db.base import Base
from backend.db.enums import Classification, EngineKind, EngineRole, Platform, RunStatus
from backend.db.models import Account, AnalysisRun, Engine, Game, MoveEval
from backend.db.session import create_db_engine
from backend.db.types import utcnow
from backend.services import analysis, app_settings, import_service
from backend.services import engines as engines_service
from backend.services import games as games_service
from backend.workers import AnalysisWorkers, analysis_queue

pytestmark = pytest.mark.usefixtures("maia_switched_on")

# The fixture game: 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6, six plies and seven positions, the
# owner playing White at 1712.
PLAYED = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"]

START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
# Fool's mate: White is to move and has been mated, which no engine can be asked about.
MATED = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"

# One scripted reply per position, in the order the run walks them. The centipawn score a
# UCI engine reports is always from the side to move's point of view, so these read as
# White +100, White -300, White +50, equal, White -150, White -350, White -300. `pv`
# picks a legal move: the third reply names the move that was actually played, which is
# what makes ply 2 the engine's own first choice.
QUICK_REPLIES = [
    {"info": ["depth 12 score cp 100 nodes 5000 pv d2d4 d7d5"], "bestmove": "d2d4"},
    {"info": ["depth 12 score cp 300 nodes 5000 pv c7c5 g1f3"], "bestmove": "c7c5"},
    {"info": ["depth 12 score cp 50 nodes 5000 pv g1f3 b8c6"], "bestmove": "g1f3"},
    {"info": ["depth 12 score cp 0 nodes 5000 pv g8f6 f1c4"], "bestmove": "g8f6"},
    {"info": ["depth 12 score cp -150 nodes 5000 pv f1c4 g8f6"], "bestmove": "f1c4"},
    {"info": ["depth 12 score cp 350 nodes 5000 pv g8f6 e1g1"], "bestmove": "g8f6"},
    {"info": ["depth 12 score cp -300 nodes 5000 pv e1g1 g8f6"], "bestmove": "e1g1"},
]

EXPECTED = [
    # ply, win_before, win_after, win_loss, classification
    (0, 59.10, 24.89, 34.21, Classification.BLUNDER),
    # 29.7 points was a mistake under the old 10/20/30 defaults; under Lichess's 5/10/15
    # cuts it is a blunder, and 14.92 moves up from inaccuracy to mistake the same way.
    (1, 75.11, 45.41, 29.70, Classification.BLUNDER),
    (2, 54.59, 50.00, 4.59, Classification.BEST),
    (3, 50.00, 63.47, 0.00, Classification.GOOD),
    (4, 36.53, 21.61, 14.92, Classification.MISTAKE),
    (5, 78.39, 75.11, 3.28, Classification.GOOD),
]

# An answer that is legal in every position: an evaluation and no move at all. Used where
# a test cares about the queue rather than about what the engine said.
NEUTRAL_REPLY = {"info": ["depth 8 score cp 20 nodes 100"], "bestmove": "(none)"}

# 1. f3 e5 2. g4 Qh4#: four positions to ask about, the fifth being the mate itself.
MATE_REPLIES = [
    {"info": ["depth 10 score cp 20 nodes 900 pv e2e4 e7e5"], "bestmove": "e2e4"},
    {"info": ["depth 10 score cp 30 nodes 900 pv e7e5 d2d4"], "bestmove": "e7e5"},
    {"info": ["depth 10 score cp -40 nodes 900 pv d2d4 e5d4"], "bestmove": "d2d4"},
    {"info": ["depth 10 score cp 120 nodes 900 pv d8h4"], "bestmove": "d8h4"},
]

DEEP_REPLIES = [
    {
        "info": [
            "depth 30 multipv 1 score cp 50 nodes 900 pv g1f3 b8c6",
            "depth 30 multipv 2 score cp 40 nodes 900 pv b1c3 g8f6",
            "depth 30 multipv 3 score cp 30 nodes 900 pv d2d4 e5d4",
        ],
        "bestmove": "g1f3",
    },
    {
        "info": [
            "depth 30 multipv 1 score cp -50 nodes 900 pv g8f6 f1c4",
            "depth 30 multipv 2 score cp -60 nodes 900 pv b8c6 f1b5",
            "depth 30 multipv 3 score cp -70 nodes 900 pv d7d6 d2d4",
        ],
        "bestmove": "g8f6",
    },
    {
        "info": [
            "depth 30 multipv 1 score cp 60 nodes 900 pv f1b5 a7a6",
            "depth 30 multipv 2 score cp 50 nodes 900 pv f1c4 g8f6",
            "depth 30 multipv 3 score cp 40 nodes 900 pv d2d4 e5d4",
        ],
        "bestmove": "f1b5",
    },
    {
        "info": [
            "depth 30 multipv 1 score cp -60 nodes 900 pv a7a6 b5a4",
            "depth 30 multipv 2 score cp -70 nodes 900 pv g8f6 e1g1",
            "depth 30 multipv 3 score cp -80 nodes 900 pv d7d6 d2d4",
        ],
        "bestmove": "a7a6",
    },
]


def _maia_reply(moves: list[tuple[str, float]]) -> dict[str, Any]:
    """One lc0 answer: verbose per-move policy shares plus the multi-PV ordering."""
    info = [f"string {uci}  (322 ) N: 0 (+ 0) (P: {share:.2f}%) (WL: 0.03)" for uci, share in moves]
    info += [
        f"depth 1 multipv {rank} score cp 10 nodes 1 pv {uci}"
        for rank, (uci, _share) in enumerate(moves, 1)
    ]
    return {"info": info, "bestmove": moves[0][0]}


@pytest.fixture()
def db(tmp_path: Path) -> Any:
    """A file database of its own, so the worker threads never share a connection."""
    engine = create_db_engine(f"sqlite+pysqlite:///{tmp_path / 'blunderbase.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)
    yield factory
    engine.dispose()


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return Settings(root=tmp_path, analysis_concurrency=1, analysis_poll_seconds=0.01)


def _register(
    sessions: sessionmaker[Session],
    tmp_path: Path,
    *,
    kind: EngineKind = EngineKind.UCI,
    name: str = "FakeFish",
    **scenario: Any,
) -> Engine:
    options = MAIA_OPTIONS if kind is EngineKind.MAIA else STOCKFISH_OPTIONS
    scenario.setdefault("options", options)
    scenario.setdefault("name", name)
    engine = Engine(
        name=name,
        kind=kind,
        path=fake_engine_command(tmp_path, **scenario),
        enabled=True,
    )
    with sessions() as session:
        session.add(engine)
        session.commit()
        engines_service.assign_default_roles(session, engine)
    return engine


def _import_game(sessions: sessionmaker[Session], fixtures_dir: Path) -> Game:
    with sessions() as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
        session.commit()
        job = import_service.run_import(
            session, "pgn", path=str(fixtures_dir / "analysis_game.pgn")
        )
        assert job.games_imported == 1, job.errors
        return session.scalars(select(Game)).one()


async def _wait_for_status(
    sessions: sessionmaker[Session], status: RunStatus, timeout: float = 10.0
) -> int:
    """The id of the first run to reach `status`, polled for while the workers work."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while loop.time() < deadline:
        with sessions() as session:
            run = session.scalars(select(AnalysisRun).where(AnalysisRun.status == status)).first()
            if run is not None:
                return run.id
        await asyncio.sleep(0.02)
    raise AssertionError(f"no run reached {status}")


async def _wait_until(
    ready: Any, sessions: sessionmaker[Session], run_id: int, timeout: float = 10.0
) -> bool:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while loop.time() < deadline:
        with sessions() as session:
            if ready(analysis.require_run(session, run_id)):
                return True
        await asyncio.sleep(0.02)
    return False


async def _settle(ready: Callable[[], bool], what: str, timeout: float = 10.0) -> None:
    """Poll until `ready()` holds. For what the workers do in their own time: a fixed sleep
    is long enough on an idle machine and not on a loaded one."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while not ready():
        assert loop.time() < deadline, f"never happened: {what}"
        await asyncio.sleep(0.01)


async def _drain(settings: Settings, sessions: sessionmaker[Session], **kwargs: Any) -> None:
    workers = AnalysisWorkers(settings=settings, sessions=sessions, **kwargs)
    await workers.start()
    try:
        assert await workers.wait_idle(30.0), "the queue never emptied"
    finally:
        await workers.stop()


# --- the import pass end to end -------------------------------------------


async def test_a_quick_pass_evaluates_every_move_and_names_it(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    game = _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert run.tier is None
    assert run.attempts == 1
    assert (run.error, run.stderr) == (None, None)
    assert run.finished_at is not None
    assert [row.ply for row in rows] == list(range(6))
    assert [row.move_uci for row in rows] == PLAYED
    assert [row.move_san for row in rows] == ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"]
    assert [
        (row.ply, row.win_before, row.win_after, row.win_loss, row.classification) for row in rows
    ] == EXPECTED
    assert game.ply_count == 6


async def test_a_quick_pass_stores_the_scores_it_was_given(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Every eval is in the mover's frame, so before and after are two readings of one dial."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert [row.eval_before_cp for row in rows] == [100, 300, 50, 0, -150, 350]
    assert [row.eval_after_cp for row in rows] == [-300, -50, 0, 150, -350, 300]
    assert all(row.eval_before_mate is None for row in rows)


async def test_a_quick_pass_records_the_engines_own_line(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert [row.best_move_uci for row in rows] == [
        "d2d4",
        "c7c5",
        "g1f3",
        "g8f6",
        "f1c4",
        "g8f6",
    ]
    assert rows[0].best_lines == [{"multipv": 1, "cp": 100, "mate": None, "pv": ["d2d4", "d7d5"]}]
    assert rows[0].position_id is not None


async def test_a_run_writes_its_rows_in_a_single_transaction(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """The whole point of buffering: SQLite's write lock is held for one commit, not seven."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    seen: list[int] = []
    cancel = analysis.subscribe(
        lambda event: (
            seen.append(event["done"]) if event["event"] == analysis.EVENT_RUN_PROGRESS else None
        )
    )
    try:
        await _drain(settings, db)
    finally:
        cancel()

    with db() as session:
        assert len(analysis.get_move_evals(session, session.scalars(select(AnalysisRun)).one().id))
        # Progress was published while the run was working, but nothing was written yet.
        assert seen == [7]


async def test_the_lifecycle_is_published_while_the_worker_runs(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    events: list[dict[str, Any]] = []
    cancel = analysis.subscribe(events.append)
    try:
        _import_game(db, fixtures_dir)
        await _drain(settings, db)
    finally:
        cancel()

    names = [event["event"] for event in events]
    assert names[0] == analysis.EVENT_RUN_QUEUED
    assert names[-1] == analysis.EVENT_RUN_DONE
    assert analysis.EVENT_RUN_STARTED in names
    assert events[-1]["evals"] == 6


async def test_a_finished_game_is_scored_without_asking_the_engine(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """The position after mate has no legal move, so only four of the five get a `go`."""
    _register(db, tmp_path, go=MATE_REPLIES)
    with db() as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
        session.commit()
        job = import_service.run_import(
            session, "pgn", path=str(fixtures_dir / "analysis_mate.pgn")
        )
        assert job.games_imported == 1, job.errors

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    mating = rows[-1]
    assert mating.move_san == "Qh4#"
    assert (mating.eval_after_cp, mating.eval_after_mate) == (10_000, 0)
    assert mating.win_after == 99.96
    assert mating.classification is Classification.BEST


# --- import hands the queue runnable work ---------------------------------


async def test_importing_a_game_queues_a_pass_the_workers_can_actually_run(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Item six: the import's automatic pass is a complete, runnable row."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)

    with db() as session:
        queued = session.scalars(select(AnalysisRun)).one()
        assert queued.status is RunStatus.QUEUED
        assert (queued.nodes, queued.depth, queued.seconds) == (
            app_settings.ANALYSIS_NODES_DEFAULT,
            None,
            None,
        )
        assert queued.multipv == app_settings.ANALYSIS_MULTIPV_DEFAULT
        assert queued.priority == analysis.IMPORT_PRIORITY

    await _drain(settings, db)

    with db() as session:
        assert session.scalars(select(AnalysisRun)).one().status is RunStatus.DONE


# --- a requested run ------------------------------------------------------


async def test_a_requested_run_covers_only_its_ply_range_with_several_lines(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=DEEP_REPLIES)
    game = _import_game(db, fixtures_dir)
    with db() as session:
        session.execute(select(AnalysisRun))  # the import's own pass
        session.query(AnalysisRun).delete()
        session.commit()
        deep = analysis.request_analysis(
            session, game_id=game.id, nodes=9000, multipv=3, ply_range=(2, 5)
        )
        deep_id = deep.id

    await _drain(settings, db)

    with db() as session:
        run = analysis.require_run(session, deep_id)
        rows = analysis.get_move_evals(session, deep_id)

    assert run.status is RunStatus.DONE
    assert (run.ply_start, run.ply_end, run.multipv, run.nodes) == (2, 5, 3, 9000)
    assert [row.ply for row in rows] == [2, 3, 4]
    assert [row.move_uci for row in rows] == ["g1f3", "b8c6", "f1b5"]
    assert all(len(row.best_lines) == 3 for row in rows)
    assert [line["multipv"] for line in rows[0].best_lines] == [1, 2, 3]
    assert [line["cp"] for line in rows[0].best_lines] == [50, 40, 30]
    assert [row.classification for row in rows] == [
        Classification.BEST,
        Classification.GOOD,
        Classification.BEST,
    ]


async def test_a_requested_run_jumps_ahead_of_a_queued_import_pass(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """One worker, two runs: the requested one is claimed first because someone is waiting."""
    _register(db, tmp_path, go_default=NEUTRAL_REPLY)
    game = _import_game(db, fixtures_dir)
    with db() as session:
        quick_id = session.scalars(select(AnalysisRun)).one().id
        deep_id = analysis.request_analysis(session, game_id=game.id, depth=8).id

    finished: list[int] = []
    cancel = analysis.subscribe(
        lambda event: (
            finished.append(event["run_id"]) if event["event"] == analysis.EVENT_RUN_DONE else None
        )
    )
    try:
        await _drain(settings, db, concurrency=1)
    finally:
        cancel()

    assert finished == [deep_id, quick_id]


# --- failure --------------------------------------------------------------


async def test_a_crashed_engine_fails_the_run_with_its_last_words(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(
        db,
        tmp_path,
        go_default={"crash": True, "stderr": "FakeFish: illegal instruction"},
    )
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        assert analysis.get_move_evals(session, run.id) == []
        stored = session.scalars(select(Game)).one()

    assert run.status is RunStatus.FAILED
    assert run.attempts == analysis.MAX_ATTEMPTS, "the run is tried exactly twice"
    assert run.error
    assert run.stderr is not None
    assert "illegal instruction" in run.stderr
    # The game stays browsable with whatever runs it has, which here is none.
    assert stored.ply_count == 6


async def test_a_crash_costs_one_retry_and_then_the_run_succeeds(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(
        db,
        tmp_path,
        crash_once=str(tmp_path / "crashed.marker"),
        go=[{"crash": True, "stderr": "FakeFish: boom"}],
        go_default=NEUTRAL_REPLY,
    )
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert run.attempts == 2, "one crash, one retry"
    assert (run.error, run.stderr) == (None, None)
    assert len(rows) == 6


async def test_a_worker_survives_an_error_no_run_path_expects(
    db: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    fixtures_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A commit that fails costs one run, never the worker. An exception escaping the loop
    would kill the task with nobody to retrieve it: the row would sit `running` for ever
    and the pool would be one worker smaller every time it happened."""
    _register(db, tmp_path, go=QUICK_REPLIES, go_default=NEUTRAL_REPLY)
    _import_game(db, fixtures_dir)
    stored = analysis.complete_run
    calls: list[int] = []

    def once(session: Session, run: AnalysisRun, evals: Any, **kwargs: Any) -> None:
        calls.append(run.id)
        if len(calls) == 1:
            raise RuntimeError("database is locked")
        stored(session, run, evals, **kwargs)

    monkeypatch.setattr(analysis, "complete_run", once)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert len(calls) == 2, "the worker was still there to run it again"
    assert run.status is RunStatus.DONE
    assert len(rows) == 6


async def test_a_pool_checkout_failure_retries_the_write_without_spending_an_attempt(
    db: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    fixtures_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Database backpressure is not an engine failure and must not rerun the game."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    stored = analysis.complete_run
    calls = 0

    def once(session: Session, run: AnalysisRun, evals: Any, **kwargs: Any) -> None:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise PoolTimeoutError(
                "QueuePool limit of size 10 overflow 50 reached, connection timed out"
            )
        stored(session, run, evals, **kwargs)

    monkeypatch.setattr(analysis, "complete_run", once)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert calls == 2, "the same buffered result was written again"
    assert run.status is RunStatus.DONE
    assert run.attempts == 1, "database pressure did not rerun the engine"
    assert len(rows) == 6


@pytest.mark.slow
async def test_a_shutdown_hands_a_run_back_without_spending_its_retry(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Stopping the process is not an attempt that failed. Counting it would let two
    restarts during one long run mark the run failed with no engine ever crashing."""
    _register(db, tmp_path, go=[{**NEUTRAL_REPLY, "delay": 5}], go_default=NEUTRAL_REPLY)
    _import_game(db, fixtures_dir)
    workers = AnalysisWorkers(settings=settings, sessions=db, stop_grace=0.05)

    await workers.start()
    try:
        await _wait_for_status(db, RunStatus.RUNNING)
    finally:
        await workers.stop()

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()

    assert run.status is RunStatus.QUEUED
    assert run.attempts == 0
    assert run.error == analysis.STALE_RUN_MESSAGE


async def test_a_run_cancelled_mid_search_stops_the_engine_and_the_worker_goes_on(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """The game view's stop button: the search ends now, not when the engine would have
    finished, and the worker is still there to take the next run."""
    log = tmp_path / "commands.jsonl"
    _register(
        db,
        tmp_path,
        go=[{**NEUTRAL_REPLY, "hold": True}],
        go_default=NEUTRAL_REPLY,
        log=str(log),
    )
    game = _import_game(db, fixtures_dir)
    # A second engine for the next run: a fresh process of the first would hold again.
    quick = _register(db, tmp_path, name="QuickFish", go_default=NEUTRAL_REPLY)
    workers = AnalysisWorkers(settings=settings, sessions=db, stop_grace=0.05)

    await workers.start()
    try:
        run_id = await _wait_for_status(db, RunStatus.RUNNING)
        # The row says `running` from the moment it is claimed, which is before the worker
        # has anything to cancel. Mid-search is when the engine has been told to go.
        await _settle(lambda: bool(commands(log, "go-start")), "the engine searching")
        with db() as session:
            assert analysis.cancel_run(session, run_id) is True
        assert workers.cancel(run_id) is True

        with db() as session:
            analysis.request_analysis(session, game_id=game.id, engine_id=quick.id, nodes=100)
        workers.notify()
        assert await workers.wait_idle(10.0), "the worker never took the next run"
    finally:
        await workers.stop()

    with db() as session:
        runs = session.scalars(select(AnalysisRun)).all()
    assert [(run.engine_id, run.status) for run in runs] == [(quick.id, RunStatus.DONE)]


async def test_a_deleted_games_result_does_not_land_on_the_next_run(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """A worker hears of a deleted run at its next heartbeat and may finish it before that.
    With the id handed out again, the game imported next got the deleted one's evaluations."""
    log = tmp_path / "commands.jsonl"
    _register(
        db,
        tmp_path,
        go=[{**NEUTRAL_REPLY, "delay": 0.5}],
        go_default=NEUTRAL_REPLY,
        log=str(log),
    )
    game = _import_game(db, fixtures_dir)
    other = {"info": ["depth 8 score cp 300 nodes 100"], "bestmove": "(none)"}
    engine = _register(db, tmp_path, name="OtherFish", go_default=other)

    async with AnalysisWorkers(settings=settings, sessions=db, concurrency=1) as workers:
        await _wait_for_status(db, RunStatus.RUNNING)
        await _settle(lambda: bool(commands(log, "go-start")), "the engine searching")
        with db() as session:
            games_service.delete_games(session, [game.id])
            games_service.forget_deletions(session)
            import_service.run_import(
                session, "pgn", path=str(fixtures_dir / "analysis_game.pgn"), analyze=False
            )
            again = session.scalars(select(Game)).one()
            new = analysis.request_analysis(session, game_id=again.id, engine_id=engine.id, nodes=9)
            new_id = new.id
        workers.notify()
        assert await workers.wait_idle(10.0)

    with db() as session:
        scores = session.scalars(select(MoveEval.eval_before_cp)).all()
        assert set(scores) == {300}
        assert set(session.scalars(select(MoveEval.run_id))) == {new_id}


@pytest.mark.slow
async def test_a_run_being_worked_on_keeps_saying_it_is_alive(
    db: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    fixtures_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The heartbeat is what tells a second worker set to leave this run alone."""
    monkeypatch.setattr(analysis_queue, "HEARTBEAT_SECONDS", 0.02)
    _register(db, tmp_path, go=[{**NEUTRAL_REPLY, "delay": 5}], go_default=NEUTRAL_REPLY)
    _import_game(db, fixtures_dir)
    workers = AnalysisWorkers(settings=settings, sessions=db, stop_grace=0.05)

    await workers.start()
    try:
        run_id = await _wait_for_status(db, RunStatus.RUNNING)
        with db() as session:
            claimed = analysis.require_run(session, run_id).heartbeat_at
        beaten = await _wait_until(lambda run: run.heartbeat_at > claimed, db, run_id)
    finally:
        await workers.stop()

    assert beaten, "the run was never marked alive again"


async def test_an_engine_whose_binary_has_gone_is_failed_without_a_retry(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    with db() as session:
        session.scalars(select(Engine)).one().path = "/nowhere/at/all/stockfish"
        session.commit()

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()

    assert run.status is RunStatus.FAILED
    assert run.attempts == 1, "a missing binary will not be there on a second try either"
    assert "no longer at" in (run.error or "")


async def test_an_engine_switched_off_after_enqueueing_hands_over_to_the_roles_engine(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Disabling an engine must not fail the import passes already queued against it.

    What stands in is the engine the owner has assigned to the analysis role — here, the one
    they moved the role to — and never merely the next one that happens to be registered.
    """
    first = _register(db, tmp_path, name="Old", go_default={"crash": True})
    _import_game(db, fixtures_dir)
    replacement = _register(db, tmp_path, name="New", go=QUICK_REPLIES)
    with db() as session:
        session.get(Engine, first.id).enabled = False
        session.commit()
        engines_service.set_role_engine(session, EngineRole.ANALYSIS, replacement.id)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert run.engine_id == first.id, "the row still records what it was queued against"
    assert replacement.id != first.id
    assert len(rows) == 6


async def test_nothing_stands_in_for_a_requested_runs_engine_when_it_is_switched_off(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """A run somebody asked for named its engine; a result from another would answer a
    different question. It fails naming the engine, even with the role moved elsewhere."""
    first = _register(db, tmp_path, name="Old", go=QUICK_REPLIES)
    game = _import_game(db, fixtures_dir)
    replacement = _register(db, tmp_path, name="New", go_default=NEUTRAL_REPLY)
    with db() as session:
        session.query(AnalysisRun).delete()
        session.commit()
        requested = analysis.request_analysis(session, game_id=game.id, engine_id=first.id).id
        session.get(Engine, first.id).enabled = False
        session.commit()
        engines_service.set_role_engine(session, EngineRole.ANALYSIS, replacement.id)

    await _drain(settings, db)

    with db() as session:
        run = analysis.require_run(session, requested)

    assert run.status is RunStatus.FAILED
    assert run.attempts == 1, "the engine will not be back on a second try either"
    assert "'Old', the engine this run was asked for, is switched off" in (run.error or "")


async def test_nothing_stands_in_for_the_roles_own_engine_when_it_is_switched_off(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """The owner's rule: no silent substitution. A second engine nobody assigned is not it."""
    first = _register(db, tmp_path, name="Old", go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    _register(db, tmp_path, name="Spare", go=QUICK_REPLIES)
    with db() as session:
        session.get(Engine, first.id).enabled = False
        session.commit()

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()

    assert run.status is RunStatus.FAILED
    assert run.attempts == 1, "the assignment will not have changed on a second try either"
    assert "'Old' is assigned to the analysis role and is switched off" in (run.error or "")


# --- restart --------------------------------------------------------------


async def test_starting_the_workers_collects_what_a_dead_process_left_running(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    with db() as session:
        stranded = session.scalars(select(AnalysisRun)).one()
        stranded.status = RunStatus.RUNNING
        session.commit()
        stranded_id = stranded.id

    await _drain(settings, db)

    with db() as session:
        run = analysis.require_run(session, stranded_id)
        assert len(analysis.get_move_evals(session, stranded_id)) == 6

    assert run.status is RunStatus.DONE


async def test_a_stranded_run_that_has_spent_its_retries_is_failed_on_restart(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    with db() as session:
        stranded = session.scalars(select(AnalysisRun)).one()
        stranded.status = RunStatus.RUNNING
        stranded.attempts = analysis.MAX_ATTEMPTS
        session.commit()
        stranded_id = stranded.id

    await _drain(settings, db)

    with db() as session:
        run = analysis.require_run(session, stranded_id)

    assert run.status is RunStatus.FAILED
    assert run.error == analysis.STALE_RUN_MESSAGE


@pytest.mark.slow
async def test_a_run_orphaned_too_recently_to_look_dead_at_start_is_collected_later(
    db: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    fixtures_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The desktop shell kills its backend on quit. Reopened inside the stale window, the
    dead process's runs still look alive to the sweep at start, and with no runner gateway
    nothing else would ever collect them: they sat `running` for the whole session."""
    monkeypatch.setattr(analysis_queue, "HEARTBEAT_SECONDS", 0.02)
    monkeypatch.setattr(analysis_queue, "SWEEP_SECONDS", 0.05)
    monkeypatch.setattr(analysis, "STALE_AFTER_SECONDS", 1.0)
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)
    with db() as session:
        orphan = session.scalars(select(AnalysisRun)).one()
        orphan.status = RunStatus.RUNNING
        orphan.attempts = 1
        # Beaten a moment before the process died.
        orphan.heartbeat_at = utcnow()
        session.commit()
        orphan_id = orphan.id

    workers = AnalysisWorkers(settings=settings, sessions=db, stop_grace=0.05)
    await workers.start()
    try:
        with db() as session:
            assert analysis.require_run(session, orphan_id).status is RunStatus.RUNNING, (
                "the start-up sweep should not have seen it as dead yet"
            )
        finished = await _wait_until(lambda run: run.status is RunStatus.DONE, db, orphan_id)
    finally:
        await workers.stop()

    assert finished, "the run a dead process left was never collected"


@pytest.mark.slow
async def test_the_periodic_sweep_leaves_a_long_run_of_its_own_alone(
    db: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    fixtures_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A search longer than the stale window is beaten throughout; the sweep never takes it."""
    monkeypatch.setattr(analysis_queue, "HEARTBEAT_SECONDS", 0.02)
    monkeypatch.setattr(analysis_queue, "SWEEP_SECONDS", 0.02)
    monkeypatch.setattr(analysis, "STALE_AFTER_SECONDS", 0.3)
    _register(db, tmp_path, go=[{**NEUTRAL_REPLY, "delay": 1.5}], go_default=NEUTRAL_REPLY)
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()

    assert run.status is RunStatus.DONE
    assert run.attempts == 1, "the sweep took the run off the worker searching it"
    assert run.error is None


# --- Maia -----------------------------------------------------------------


async def test_maia_predicts_a_human_move_at_the_default_level(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Nobody configured a target here, and the pass is the same pass anyway."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(
        db,
        tmp_path,
        kind=EngineKind.MAIA,
        name="Maia",
        go=[
            _maia_reply([("e2e4", 31.4), ("d2d4", 22.0), ("g1f3", 11.5)]),
            _maia_reply([("e7e5", 30.0), ("c7c5", 20.0)]),
            _maia_reply([("g1f3", 40.0), ("b1c3", 18.0), ("f1c4", 12.0)]),
            _maia_reply([("b8c6", 35.0), ("g8f6", 20.0)]),
            _maia_reply([("f1c4", 28.0), ("f1b5", 26.0), ("d2d4", 14.0)]),
            _maia_reply([("a7a6", 30.0), ("g8f6", 24.0)]),
        ],
    )
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    # The owner is White at 1712, and neither that nor the side to move picks the level or
    # the plies: every move of both sides, at the default level.
    assert [row.ply for row in rows if row.maia_policy] == [0, 1, 2, 3, 4, 5]
    first = rows[0].maia_policy
    assert sorted(first) == [str(MAIA_DEFAULT_RATING)]
    assert first[str(MAIA_DEFAULT_RATING)][0]["uci"] == "e2e4"
    assert first[str(MAIA_DEFAULT_RATING)][0]["p"] == 0.314
    assert [entry["rank"] for entry in first[str(MAIA_DEFAULT_RATING)]] == [1, 2, 3]


async def test_a_target_elo_bakes_one_level_into_every_ply_of_both_sides(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """The "exploit humans" half is a question about the positions the opponent moves in."""
    with db() as session:
        app_settings.set_maia_target_elo(session, 1700)
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(
        db,
        tmp_path,
        kind=EngineKind.MAIA,
        name="Maia",
        go=[
            _maia_reply([("e2e4", 31.4), ("d2d4", 22.0)]),
            _maia_reply([("e7e5", 30.0), ("c7c5", 20.0)]),
            _maia_reply([("g1f3", 40.0), ("b1c3", 18.0)]),
            _maia_reply([("b8c6", 35.0), ("g8f6", 20.0)]),
            _maia_reply([("f1b5", 28.0), ("f1c4", 26.0)]),
            _maia_reply([("a7a6", 30.0), ("g8f6", 24.0)]),
        ],
    )
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert [row.ply for row in rows if row.maia_policy] == [0, 1, 2, 3, 4, 5]
    # One level, the configured one — not a spread around the 1712 the owner had.
    assert sorted(rows[0].maia_policy) == ["1700"]
    assert rows[0].maia_policy["1700"][0] == {
        "uci": "e2e4",
        "san": "e4",
        "rank": 1,
        "p": 0.314,
    }
    # The opponent's moves carry a policy too: that is the half the target elo is for.
    assert rows[1].maia_policy["1700"][0]["uci"] == "e7e5"


# The human moves worth naming in each of the fixture game's six positions. Both are legal
# where they are asked about, which is what lets the same script serve any number of levels.
MAIA_PER_PLY = [
    [("e2e4", 31.4), ("d2d4", 22.0)],
    [("e7e5", 30.0), ("c7c5", 20.0)],
    [("g1f3", 40.0), ("b1c3", 18.0)],
    [("b8c6", 35.0), ("g8f6", 20.0)],
    [("f1b5", 28.0), ("f1c4", 26.0)],
    [("a7a6", 30.0), ("g8f6", 24.0)],
]


def _maia_script(levels: int = 1) -> list[dict[str, Any]]:
    """One reply per ply per level, in the order `apply_maia` asks for them."""
    return [_maia_reply(moves) for moves in MAIA_PER_PLY for _ in range(levels)]


async def test_every_configured_level_is_baked_into_every_ply(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Two levels are what makes the comparison readable: both, on every ply, in one pass."""
    with db() as session:
        app_settings.set_maia_elos(session, [1500, 1900])
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(db, tmp_path, kind=EngineKind.MAIA, name="Maia", go=_maia_script(levels=2))
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert [row.ply for row in rows if row.maia_policy] == [0, 1, 2, 3, 4, 5]
    assert all(sorted(row.maia_policy) == ["1500", "1900"] for row in rows)
    assert rows[0].maia_policy["1500"][0]["uci"] == "e2e4"
    assert rows[1].maia_policy["1900"][0]["uci"] == "e7e5"


async def test_a_run_queued_without_a_maia_pass_never_asks_the_model(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """A working Maia is registered and scripted, and the run still does not go near it.

    Which is the saving: the process is never started and the pool slot is never taken.
    """
    with db() as session:
        app_settings.set_value(session, app_settings.MAIA_ON_ANALYSIS, 0)
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(db, tmp_path, kind=EngineKind.MAIA, name="Maia", go=_maia_script())
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert run.maia is False
    # Not a degraded run: nothing was skipped, because nothing was asked for.
    assert run.error is None
    assert [row.ply for row in rows] == [0, 1, 2, 3, 4, 5]
    assert [row.ply for row in rows if row.maia_policy] == []


async def test_a_fill_pass_adds_a_level_without_searching_again(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """The point of the fill: a level the library never had, without a second Stockfish pass.

    The search engine is scripted for exactly one pass over the game. The fill run reaching
    `done` with rows that carry a policy and no evaluation is the proof that it never asked
    it a second time.
    """
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(db, tmp_path, kind=EngineKind.MAIA, name="Maia", go=_maia_script())
    game = _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        searched = session.scalars(select(AnalysisRun)).one()
        app_settings.set_maia_elos(session, [1500, MAIA_DEFAULT_RATING])
        assert analysis.maia_fill_status(session) == {
            "missing_games": 1,
            "configured": [1500, MAIA_DEFAULT_RATING],
        }
        assert analysis.queue_maia_fill(session)["queued"] == 1

    await _drain(settings, db)

    with db() as session:
        fill = session.scalars(
            select(AnalysisRun).where(AnalysisRun.id != searched.id)
        ).one()
        rows = analysis.get_move_evals(session, fill.id)
        detail = games_service.get_game_detail(session, game.id)

    assert fill.status is RunStatus.DONE
    assert fill.maia_only is True
    # Only the missing level, and nothing about the moves themselves.
    assert all(sorted(row.maia_policy) == ["1500"] for row in rows)
    assert all(row.eval_before_cp is None and row.classification is None for row in rows)
    # And the game now reads as though both levels had been analysed at once.
    assert sorted(detail["moves"][0]["maia"]) == ["1500", str(MAIA_DEFAULT_RATING)]
    assert detail["moves"][0]["classification"] == str(Classification.BLUNDER)
    assert analysis.maia_fill_status(session)["missing_games"] == 0


async def test_a_maia_that_will_not_answer_degrades_instead_of_failing_the_run(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(db, tmp_path, kind=EngineKind.MAIA, name="Maia", go_default={"crash": True})
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE, "an evaluation is worth having without a policy"
    assert len(rows) == 6
    assert all(row.maia_policy is None for row in rows)
    assert "human-move predictions skipped" in (run.error or "")


async def test_a_maia_that_dies_partway_keeps_the_evaluations_and_no_policy(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """Three plies answered, then lc0 dies. The plies it reached must not keep a policy:
    one row with a level is what counts the level as settled for the whole game, and
    "fill in missing levels" would never ask for the other three."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(
        db,
        tmp_path,
        kind=EngineKind.MAIA,
        name="Maia",
        go=_maia_script()[:3],
        go_default={"crash": True},
    )
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        rows = analysis.get_move_evals(session, run.id)
        missing = analysis.maia_fill_status(session)["missing_games"]

    assert run.status is RunStatus.DONE
    assert "human-move predictions skipped" in (run.error or "")
    assert [row.ply for row in rows] == [0, 1, 2, 3, 4, 5], "the search is still stored"
    assert all(row.maia_policy is None for row in rows)
    assert missing == 1


async def test_a_fill_whose_maia_will_not_answer_fails_and_can_be_filled_again(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    """A fill is nothing but its Maia pass. Marked done without one, its levels would count
    as asked for and "fill in missing levels" would never try them again."""
    _register(db, tmp_path, go=QUICK_REPLIES)
    _register(db, tmp_path, kind=EngineKind.MAIA, name="Maia", go_default={"crash": True})
    _import_game(db, fixtures_dir)
    await _drain(settings, db)
    with db() as session:
        assert analysis.queue_maia_fill(session)["queued"] == 1

    await _drain(settings, db)

    with db() as session:
        fill = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(True))).one()
        full = session.scalars(select(AnalysisRun).where(AnalysisRun.maia_only.is_(False))).one()
        missing = analysis.maia_fill_status(session)["missing_games"]

    assert fill.status is RunStatus.FAILED
    assert fill.attempts == analysis.MAX_ATTEMPTS, "it went through the ordinary retry"
    assert "human-move predictions skipped" in (fill.error or "")
    assert full.status is RunStatus.DONE, "the full pass it adds to is untouched"
    assert missing == 1


async def test_no_maia_engine_is_not_an_error(
    db: sessionmaker[Session], settings: Settings, tmp_path: Path, fixtures_dir: Path
) -> None:
    _register(db, tmp_path, go=QUICK_REPLIES)
    _import_game(db, fixtures_dir)

    await _drain(settings, db)

    with db() as session:
        run = session.scalars(select(AnalysisRun)).one()
        rows = analysis.get_move_evals(session, run.id)

    assert run.status is RunStatus.DONE
    assert all(row.maia_policy is None for row in rows)


# --- the pool the workers share -------------------------------------------


async def test_queue_database_work_cannot_exhaust_the_shared_connection_pool(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """Many queue workers still create at most one concurrent database caller.

    A deliberately tiny pool makes the production failure deterministic: before the queue
    owns a bounded executor, three idle workers run their claim queries concurrently, one
    holds the only connection, and the others raise SQLAlchemy's QueuePool timeout.
    """
    engine = create_db_engine(
        f"sqlite+pysqlite:///{tmp_path / 'tiny-pool.db'}",
        pool_size=1,
        max_overflow=0,
        pool_timeout=0.01,
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)

    @event.listens_for(engine, "before_cursor_execute")
    def slow_reads(
        _connection: Any,
        _cursor: Any,
        statement: str,
        _parameters: Any,
        _context: Any,
        _many: bool,
    ) -> None:
        if statement.lstrip().upper().startswith("SELECT"):
            time.sleep(0.04)

    settings = Settings(root=tmp_path, analysis_concurrency=3, analysis_poll_seconds=0.005)
    workers = AnalysisWorkers(settings=settings, sessions=sessions)
    caplog.set_level(logging.WARNING, logger=analysis_queue.__name__)
    try:
        await workers.start()
        await asyncio.sleep(0.15)
    finally:
        await workers.stop()
        engine.dispose()

    assert "QueuePool limit" not in caplog.text


async def test_the_workers_take_their_concurrency_cap_from_configuration(
    db: sessionmaker[Session], tmp_path: Path
) -> None:
    settings = Settings(root=tmp_path, analysis_concurrency=3)
    workers = AnalysisWorkers(settings=settings, sessions=db)

    assert workers.concurrency == 3
    assert workers.pool.concurrency == 3
    await workers.stop()


async def test_notify_wakes_a_worker_that_is_between_polls(
    db: sessionmaker[Session], tmp_path: Path, fixtures_dir: Path
) -> None:
    """The API layer calls this after enqueueing so a requested run does not wait for a poll."""
    settings = Settings(root=tmp_path, analysis_concurrency=1, analysis_poll_seconds=600.0)
    _register(db, tmp_path, go_default=NEUTRAL_REPLY)
    workers = AnalysisWorkers(settings=settings, sessions=db)
    await workers.start()
    try:
        # Let the worker find the queue empty and settle into its ten-minute wait first.
        await asyncio.sleep(0.05)
        _import_game(db, fixtures_dir)
        workers.notify()
        assert await workers.wait_idle(30.0), "the worker slept through the whole run"
    finally:
        await workers.stop()

    with db() as session:
        assert session.scalars(select(AnalysisRun)).one().status is RunStatus.DONE


async def test_an_idle_worker_set_starts_and_stops_cleanly(
    db: sessionmaker[Session], settings: Settings
) -> None:
    workers = AnalysisWorkers(settings=settings, sessions=db)
    await workers.start()
    assert workers.running
    assert await workers.wait_idle(5.0)
    await workers.stop()
    assert not workers.running
    # Stopping twice is what a lifespan that never started does.
    await workers.stop()


# --- the synchronous "what if" eval ---------------------------------------


def test_a_position_can_be_evaluated_on_the_spot(db: sessionmaker[Session], tmp_path: Path) -> None:
    """`analyze_position` is the mid-conversation line, not a queued run."""
    _register(db, tmp_path, go_default=QUICK_REPLIES[0])

    with db() as session:
        answer = analysis.analyze_position(session, START_FEN, 1000)

    assert answer["cp"] == 100
    assert answer["win_percent"] == 59.10
    assert answer["best_move"] == {"uci": "d2d4", "san": "d4"}
    assert answer["lines"][0]["pv"] == ["d2d4", "d7d5"]
    with db() as session:
        assert session.scalars(select(AnalysisRun)).all() == [], "nothing was queued"


def test_a_finished_position_needs_no_engine_at_all(
    db: sessionmaker[Session], tmp_path: Path
) -> None:
    _register(db, tmp_path, go_default={"crash": True})

    with db() as session:
        answer = analysis.analyze_position(session, MATED, 1000)

    assert answer["win_percent"] < 1.0
    assert answer["best_move"] is None


def test_a_bad_fen_never_reaches_an_engine(db: sessionmaker[Session], tmp_path: Path) -> None:
    _register(db, tmp_path, go_default={"crash": True})

    with db() as session, pytest.raises(analysis.AnalysisRequestError):
        analysis.analyze_position(session, "banana", 1000)


def test_the_demo_never_starts_a_local_position_engine(
    db: sessionmaker[Session], tmp_path: Path
) -> None:
    """Even a stale demo with a local engine row must never start that binary."""
    from backend.services.engines import EngineUnavailableError

    log = tmp_path / "demo-commands.jsonl"
    _register(db, tmp_path, go_default=QUICK_REPLIES[0], log=str(log))
    demo = Settings(root=tmp_path, runtime_mode="demo")

    with db() as session, pytest.raises(EngineUnavailableError, match="does not run engines"):
        analysis.analyze_position(session, START_FEN, 50_000_000, settings=demo)

    assert not log.exists()


def test_an_owner_spends_the_budget_they_asked_for(
    db: sessionmaker[Session], tmp_path: Path, settings: Settings
) -> None:
    """The clamp is the demo's, not the product's — this is the owner's own CPU."""
    log = tmp_path / "owner-commands.jsonl"
    _register(db, tmp_path, go_default=QUICK_REPLIES[0], log=str(log))

    with db() as session:
        analysis.analyze_position(session, START_FEN, 50_000_000, settings=settings)

    assert commands(log, "go nodes") == ["go nodes 50000000"]


def test_only_so_many_positions_are_evaluated_at_once(
    db: sessionmaker[Session], tmp_path: Path
) -> None:
    """The one-off eval runs outside the pool's cap, so it carries one of its own: past it
    a caller is refused now rather than lent another process."""
    _register(db, tmp_path, go_default=QUICK_REPLIES[0])

    with ExitStack() as held:
        for _ in range(analysis.POSITION_SLOTS):
            held.enter_context(analysis.position_slot())
        with db() as session, pytest.raises(analysis.PositionBusyError):
            analysis.analyze_position(session, START_FEN, 1000)

    # The slots go back when their holders leave, so the next caller is answered.
    with db() as session:
        assert analysis.analyze_position(session, START_FEN, 1000)["cp"] == 100


def test_a_position_holds_its_slot_for_as_long_as_the_engine_lives(
    db: sessionmaker[Session], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """What is bounded is live processes, so the slot is held across the search rather than
    taken and handed back before the engine starts."""
    _register(db, tmp_path, go_default=QUICK_REPLIES[0])
    free_during_search: list[bool] = []

    class Watching(stockfish.StockfishAdapter):
        def analyse(self, *args: Any, **kwargs: Any) -> Any:
            free_during_search.append(_a_slot_is_free())
            return super().analyse(*args, **kwargs)

    monkeypatch.setattr(stockfish, "StockfishAdapter", Watching)

    with ExitStack() as held:
        for _ in range(analysis.POSITION_SLOTS - 1):
            held.enter_context(analysis.position_slot())
        with db() as session:
            analysis.analyze_position(session, START_FEN, 1000)

    assert free_during_search == [False], "the last slot was not held by the eval using it"


def _a_slot_is_free() -> bool:
    try:
        with analysis.position_slot():
            return True
    except analysis.PositionBusyError:
        return False


async def test_the_cap_moves_while_the_workers_run(
    db: sessionmaker[Session], settings: Settings
) -> None:
    """Saving **Queue processes** resizes the running set: a grow spawns workers and widens
    the pool at once, a shrink lets the surplus leave between runs. No restart anywhere."""
    workers = AnalysisWorkers(settings=settings, sessions=db, concurrency=1, poll_seconds=0.02)

    def live() -> list[str]:
        return sorted(task.get_name() for task in workers._tasks.values() if not task.done())

    await workers.start()
    try:
        assert workers.concurrency == 1
        assert len(workers._tasks) == 1

        assert workers.resize(3) == 3
        await _settle(lambda: live() == [f"analysis-worker-{i}" for i in range(3)], "three workers")
        assert workers.pool.concurrency == 3

        workers.resize(1)
        await _settle(lambda: live() == ["analysis-worker-0"], "the surplus leaving")
        assert workers.pool.concurrency == 1
        assert workers.running

        # Back up again: the indexes that emptied are filled, not doubled.
        workers.resize(2)
        await _settle(
            lambda: live() == ["analysis-worker-0", "analysis-worker-1"], "the second one back"
        )
    finally:
        await workers.stop()
    assert not workers.running


def test_the_test_database_is_real_sqlite(db: sessionmaker[Session]) -> None:
    """Guards the fixture itself: worker threads must not share one connection."""
    with db() as session:
        bind = session.get_bind()
        assert isinstance(bind, SaEngine)
        assert bind.dialect.name == "sqlite"
        assert session.scalar(select(MoveEval.id)) is None
