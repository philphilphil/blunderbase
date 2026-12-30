from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select

from backend.cli import main
from backend.config import Settings
from backend.db.enums import EngineKind, EngineRole, Platform, RunStatus, Source
from backend.db.models import (
    Account,
    AnalysisRun,
    Credential,
    Engine,
    Game,
    ImportJob,
    MoveEval,
    Note,
    Runner,
)
from backend.db.session import session_scope
from backend.services import app_settings as app_settings_service
from backend.services import engines as engines_service
from backend.services import runners as runners_service
from backend.services.demo import DEMO_NAME, DemoDataError, create_demo_database


def _analyzed_source(settings: Settings, fixture: Path) -> tuple[int, int]:
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
    assert main(["import", "pgn", str(fixture)]) == 0
    with session_scope(settings) as session:
        game = session.scalars(select(Game).order_by(Game.ply_count.desc())).first()
        assert game is not None and game.ply_count >= 20
        engine = Engine(
            name="source engine",
            kind=EngineKind.UCI,
            path="/source/engine",
            options={},
            enabled=True,
        )
        session.add(engine)
        session.flush()
        run = AnalysisRun(
            game_id=game.id,
            engine_id=engine.id,
            status=RunStatus.DONE,
            depth=18,
            nodes=250_000,
            multipv=1,
            finished_at=datetime(2026, 3, 20, 11, tzinfo=UTC),
        )
        session.add(run)
        session.flush()
        session.add(
            MoveEval(
                run_id=run.id,
                ply=0,
                position_id=game.positions[0].position_id,
                move_uci=game.moves_uci[0],
                move_san=game.moves_san[0],
                eval_before_cp=20,
                eval_after_cp=-180,
                win_before=52.0,
                win_after=30.0,
                win_loss=22.0,
                classification="blunder",
                best_move_uci="d2d4",
                best_lines=[{"multipv": 1, "cp": 20, "mate": None, "pv": ["d2d4"]}],
            )
        )
        return game.id, game.white_rating or 0


def test_demo_database_copies_chess_facts_but_no_personal_data(
    settings: Settings, fixtures_dir: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    source_game_id, source_rating = _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    capsys.readouterr()
    output = tmp_path / "showcase.db"

    summary = create_demo_database(
        settings.database_path,
        output,
        game_count=1,
        as_of=date(2026, 8, 29),
    )

    assert (summary.games, summary.analyzed, summary.notes) == (1, 1, 9)
    demo_settings = Settings(
        root=tmp_path,
        data_dir=tmp_path,
        BLUNDERBASE_DB_PATH=output,
        analysis_workers=False,
    )
    with session_scope(demo_settings) as session:
        game = session.scalars(select(Game)).one()
        assert game.moves_uci
        assert game.white_name != "blunderbase" and game.black_name != "blunderbase"
        assert "blunderbase" not in game.pgn.casefold()
        assert DEMO_NAME not in game.pgn  # Handles, not the display name, appear in games.
        owner_rating = game.white_rating if game.owner_color.value == "white" else game.black_rating
        assert owner_rating != source_rating
        # One game spans the minimum sixty days: the oldest slot, at eight in the morning.
        assert game.played_at == datetime(2026, 6, 30, 8, tzinfo=UTC)
        # The syncs read the games on the last day, in seconds; they did not run for the span.
        jobs = session.scalars(select(ImportJob).order_by(ImportJob.id)).all()
        assert [(job.source, job.games_seen) for job in jobs] == [
            (Source.LICHESS, 0),
            (Source.CHESSCOM, 1),
        ]
        started = datetime(2026, 8, 29, 8, 30, tzinfo=UTC)
        assert {job.started_at for job in jobs} == {started}
        assert [job.finished_at - started for job in jobs] == [
            timedelta(0),
            timedelta(seconds=0.1),
        ]
        assert session.scalar(select(func.count(AnalysisRun.id))) == 1
        assert session.scalar(select(func.count(MoveEval.id))) == 1
        assert session.scalar(select(func.count(Note.id))) == 9
        # Two of them mark the mistake itself, and one draws the move that was better.
        written = session.scalars(select(Note).order_by(Note.id)).all()
        assert [(note.ply, note.symbols) for note in written if note.symbols] == [
            (1, ["?"]),
            (1, ["?", "⊕"]),
        ]
        assert [(note.ply, note.shapes) for note in written if note.shapes] == [
            (0, [{"orig": "d2", "dest": "d4", "brush": "green"}])
        ]
        assert session.scalar(select(func.count(Credential.id))) == 0

    # Reading the source does not rewrite or remove anything in it.
    with session_scope(settings) as session:
        assert session.get(Game, source_game_id) is not None
        assert session.scalar(select(func.count(Game.id))) == 6


def test_demo_copies_maias_real_odds_at_the_source_levels(
    settings: Settings, fixtures_dir: Path, tmp_path: Path
) -> None:
    _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    said = {
        "1500": [{"uci": "e2e4", "san": "e4", "rank": 1, "p": 0.61}],
        "1900": [{"uci": "d2d4", "san": "d4", "rank": 1, "p": 0.47}],
        "1100": [{"uci": "g1f3", "san": "Nf3", "rank": 1, "p": 0.33}],
    }
    with session_scope(settings) as session:
        app_settings_service.set_maia_elos(session, [1500, 1900])
        session.scalars(select(MoveEval)).one().maia_policy = said
    output = tmp_path / "showcase.db"

    create_demo_database(settings.database_path, output, game_count=1, as_of=date(2026, 8, 29))

    demo_settings = Settings(
        root=tmp_path, data_dir=tmp_path, BLUNDERBASE_DB_PATH=output, analysis_workers=False
    )
    with session_scope(demo_settings) as session:
        # The source's levels and Maia's own numbers; a level the source does not ask
        # for is dropped rather than shown under a heading nobody configured.
        assert app_settings_service.get_maia_elos(session) == [1500, 1900]
        assert session.scalars(select(AnalysisRun)).one().maia_elos == [1500, 1900]
        assert session.scalars(select(MoveEval)).one().maia_policy == {
            "1500": said["1500"],
            "1900": said["1900"],
        }


def test_demo_database_refuses_to_overwrite_or_alias_the_source(
    settings: Settings, fixtures_dir: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    capsys.readouterr()
    output = tmp_path / "demo.db"
    output.touch()

    with pytest.raises(DemoDataError, match="already exists"):
        create_demo_database(settings.database_path, output)
    with pytest.raises(DemoDataError, match="different file"):
        create_demo_database(settings.database_path, settings.database_path)


def test_demo_cli_reports_the_created_library(
    settings: Settings, fixtures_dir: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    capsys.readouterr()
    output = tmp_path / "cli-demo.db"

    assert main(
        [
            "demo",
            "create",
            "--games",
            "1",
            "--as-of",
            "2026-08-29",
            "--output",
            str(output),
        ]
    ) == 0

    printed = capsys.readouterr().out
    assert f"demo database: {output}" in printed
    assert "1 games, 1 analyzed, 9 notes" in printed
    assert output.is_file()



def test_demo_owns_no_engine_and_every_game_arrives_analyzed(
    settings: Settings, fixtures_dir: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Nothing runs on the machine serving the demo: no engine row, no role assigned, and
    no game left for one to catch up with. A runner that dials in takes the empty roles."""
    _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    capsys.readouterr()
    output = tmp_path / "served-demo.db"

    assert main(["demo", "create", "--games", "1", "--output", str(output)]) == 0

    demo_settings = Settings(
        root=tmp_path, data_dir=tmp_path, BLUNDERBASE_DB_PATH=output, analysis_workers=False
    )
    with session_scope(demo_settings) as session:
        assert session.scalars(select(Engine)).all() == []
        for role in EngineRole:
            assert not engines_service.role_status(session, role).configured
        runs = session.scalars(select(AnalysisRun)).all()
        assert [run.engine_id for run in runs] == [None]
        # An import pass's shape: no tier, a node budget and no fabricated depth limit.
        assert all(
            run.tier is None
            and run.status is RunStatus.DONE
            and run.priority == 0
            and run.nodes is not None
            and run.depth is None
            and run.seconds is None
            for run in runs
        )
        assert {run.game_id for run in runs} == {game.id for game in session.scalars(select(Game))}
    assert "BLUNDERBASE_RUNTIME_MODE=demo" in capsys.readouterr().out


def test_demo_copies_runner_tokens_only_when_asked(
    settings: Settings, fixtures_dir: Path, tmp_path: Path
) -> None:
    """`--runners` is what lets a runner already dialling into the source library dial into
    the demo with the token it has; a demo built for screenshots carries no token hash."""
    _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    with session_scope(settings) as session:
        runner, token = runners_service.create_runner(session, "gpu-box", slots=2)
        runner.connected = True
        expected_hash = runner.token_hash

    plain = tmp_path / "plain.db"
    create_demo_database(settings.database_path, plain, game_count=1)
    plain_settings = Settings(
        root=tmp_path, data_dir=tmp_path, BLUNDERBASE_DB_PATH=plain, analysis_workers=False
    )
    with session_scope(plain_settings) as session:
        assert session.scalars(select(Runner)).all() == []

    with_runners = tmp_path / "with-runners.db"
    assert main(["demo", "create", "--games", "1", "--output", str(with_runners), "--runners"]) == 0
    demo_settings = Settings(
        root=tmp_path,
        data_dir=tmp_path,
        BLUNDERBASE_DB_PATH=with_runners,
        analysis_workers=False,
    )
    with session_scope(demo_settings) as session:
        copied = session.scalars(select(Runner)).one()
        assert (copied.name, copied.slots, copied.token_hash) == ("gpu-box", 2, expected_hash)
        # The source process's connection is not this one's.
        assert copied.connected is False and copied.last_seen_at is None
        assert runners_service.authenticate(session, token).id == copied.id
