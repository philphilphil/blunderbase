from __future__ import annotations

import getpass
import os
import re
import sqlite3
import sys
import tomllib
from pathlib import Path

import pytest
from fake_uci import STOCKFISH_OPTIONS, fake_engine_command
from sqlalchemy import delete, func, select

import backend
from backend.cli import (
    COMMANDS,
    MACOS_BINARY_DIRS,
    _import_options,
    _print_run_event,
    build_parser,
    main,
    widen_path_for_desktop,
)
from backend.config import Settings
from backend.db.enums import (
    Classification,
    EngineKind,
    JobStatus,
    Platform,
    RunStatus,
)
from backend.db.models import (
    Account,
    AnalysisRun,
    Credential,
    Engine,
    Game,
    GamePosition,
    ImportJob,
    MoveEval,
    Note,
    Position,
)
from backend.db.session import session_scope
from backend.services import auth as auth_service
from backend.services import engines as engines_service
from backend.services import explorer, import_service
from backend.services.demo import DEFAULT_GAME_COUNT


def test_every_prewired_source_is_a_cli_choice(settings: Settings) -> None:
    parser = build_parser(settings)
    args = parser.parse_args(["import", "lichess", "--username", "owner"])
    assert (args.command, args.source, args.username) == ("import", "lichess", "owner")
    assert set(import_service.SOURCES) == {"lichess", "chesscom", "fics", "pgn"}


def test_an_unregistered_source_is_refused(settings: Settings) -> None:
    with pytest.raises(SystemExit):
        build_parser(settings).parse_args(["import", "telepathy"])


def test_serve_defaults_come_from_settings(settings: Settings) -> None:
    args = build_parser(settings).parse_args(["serve"])
    assert (args.host, args.port, args.reload) == (settings.host, settings.port, False)


@pytest.mark.skipif(sys.platform != "darwin", reason="the launchd PATH is a macOS problem")
def test_the_desktop_path_gains_the_usual_mac_binary_directories() -> None:
    """A Finder-launched app gets launchd's PATH, which no Homebrew binary is on."""
    launchd = {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin"}

    widened = widen_path_for_desktop(launchd).split(os.pathsep)

    assert widened[:4] == ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    assert widened[4:] == list(MACOS_BINARY_DIRS)
    assert launchd["PATH"] == os.pathsep.join(widened)


@pytest.mark.skipif(sys.platform != "darwin", reason="the launchd PATH is a macOS problem")
def test_a_directory_already_on_the_path_keeps_its_place() -> None:
    """The addition is a fallback, not an opinion about a PATH somebody set."""
    environ = {"PATH": f"/opt/homebrew/bin{os.pathsep}/usr/bin"}

    widened = widen_path_for_desktop(environ).split(os.pathsep)

    assert widened.count("/opt/homebrew/bin") == 1
    assert widened[0] == "/opt/homebrew/bin"


def test_the_path_is_only_widened_for_the_desktop_runtime(
    monkeypatch: pytest.MonkeyPatch, settings: Settings
) -> None:
    """A server's PATH is deliberate; only the app launched by launchd gets the fallback."""
    seen: list[str] = []
    monkeypatch.setattr(
        "backend.cli.widen_path_for_desktop", lambda *args: seen.append("widened") or ""
    )
    monkeypatch.setattr("backend.cli.get_settings", lambda: settings)
    monkeypatch.setitem(COMMANDS, "serve", lambda args, settings: 0)

    assert settings.runtime_mode == "server"
    assert main(["serve"]) == 0
    assert seen == []


def test_version_prints_the_package_version(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    """`--version` answers on its own, without the otherwise-required subcommand."""
    with pytest.raises(SystemExit) as exit_code:
        build_parser(settings).parse_args(["--version"])
    assert exit_code.value.code == 0
    assert capsys.readouterr().out.strip() == f"blunderbase {backend.__version__}"


def test_the_version_is_not_a_second_literal() -> None:
    """One number, in pyproject.toml; `backend.__version__` reads it back."""
    pyproject = tomllib.loads(
        (Path(__file__).resolve().parents[1] / "pyproject.toml").read_text()
    )
    assert backend.__version__ == pyproject["project"]["version"]


def test_db_upgrade_is_a_subcommand(settings: Settings) -> None:
    args = build_parser(settings).parse_args(["db", "upgrade"])
    assert (args.command, args.db_command) == ("db", "upgrade")


def test_demo_create_defaults_to_a_second_database(settings: Settings) -> None:
    args = build_parser(settings).parse_args(["demo", "create"])
    assert args.source_path == settings.database_path
    assert args.output == settings.data_dir / "demo.db"
    assert args.games == DEFAULT_GAME_COUNT
    assert args.force is False


def test_db_rebuild_cards_fills_the_column_for_a_library_analysed_before_it(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    with session_scope(settings) as session:
        game = session.scalars(select(Game).order_by(Game.id)).first()
        assert game is not None
        run = AnalysisRun(game_id=game.id, status=RunStatus.DONE)
        session.add(run)
        session.flush()
        session.add(MoveEval(run_id=run.id, ply=0, win_after=52.0, win_loss=40.0))
    capsys.readouterr()

    assert main(["db", "rebuild-cards"]) == 0

    assert "rebuilt the card of 1 game(s)" in capsys.readouterr().out
    with session_scope(settings) as session:
        cards = [game.card for game in session.scalars(select(Game)) if game.card is not None]
        assert len(cards) == 1
        assert cards[0]["eval_curve"] == [{"ply": 0, "win": 52.0}]


def test_db_rebuild_stats_folds_a_library_analysed_before_the_summaries(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    with session_scope(settings) as session:
        game = session.scalars(select(Game).order_by(Game.id)).first()
        assert game is not None
        run = AnalysisRun(game_id=game.id, status=RunStatus.DONE)
        session.add(run)
        session.flush()
        session.add(
            MoveEval(
                run_id=run.id, ply=0, win_loss=40.0, classification=Classification.BLUNDER
            )
        )
    capsys.readouterr()

    assert main(["db", "rebuild-stats"]) == 0

    assert "rebuilt the stat summary of 1 game(s)" in capsys.readouterr().out
    with session_scope(settings) as session:
        folded = [game for game in session.scalars(select(Game)) if game.stat_summary is not None]
        assert len(folded) == 1
        assert folded[0].stat_blunders == 1
        assert folded[0].stat_worst_win_loss == 40.0
    # A second run has nothing left to fold and says so.
    assert main(["db", "rebuild-stats"]) == 0
    assert "rebuilt the stat summary of 0 game(s)" in capsys.readouterr().out


def test_db_rebuild_book_settles_every_position_and_then_has_nothing_left(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    capsys.readouterr()

    assert main(["db", "rebuild-book"]) == 0

    with session_scope(settings) as session:
        positions = session.scalar(select(func.count()).select_from(Position))
    assert f"settled the explorer book of {positions} position(s)" in capsys.readouterr().out
    # A handful of games is entirely long tail, so every one of them is deliberately cold
    # and a second run finds nothing to settle.
    with session_scope(settings) as session:
        assert {state for state in session.scalars(select(Position.book_state))} == {
            explorer.BOOK_COLD
        }
    assert main(["db", "rebuild-book"]) == 0
    assert "settled the explorer book of 0 position(s)" in capsys.readouterr().out


def test_db_compact_gives_back_the_space_of_what_was_deleted(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        session.add_all([Note(text="a long thought " * 200) for _ in range(500)])
    with session_scope(settings) as session:
        session.execute(delete(Note).where(Note.id > 1))
    capsys.readouterr()

    # The server may stay up: this process still has its own connections open.
    assert main(["db", "compact"]) == 0

    before, after = re.findall(r"([\d.]+) MB", capsys.readouterr().out)
    assert float(after) < float(before) - 1
    assert settings.database_path.stat().st_size / 1e6 == pytest.approx(float(after), abs=0.1)
    with session_scope(settings) as session:
        assert session.scalar(select(func.count()).select_from(Note)) == 1


def test_db_compact_on_a_full_disk_says_so(
    settings: Settings, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "upgrade"]) == 0

    def full(_connection: sqlite3.Connection) -> None:
        error = sqlite3.OperationalError("database or disk is full")
        error.sqlite_errorcode = sqlite3.SQLITE_FULL
        raise error

    monkeypatch.setattr("backend.services.backups.compact", full)

    assert main(["db", "compact"]) == 1
    assert "db compact: not enough free disk space" in capsys.readouterr().out


def test_unknown_source_lookup_names_the_known_ones() -> None:
    with pytest.raises(import_service.UnknownSourceError, match="lichess"):
        import_service.get_adapter("telepathy")


def test_a_stub_adapter_fails_when_it_is_called_not_at_import_time() -> None:
    """Registration is by dotted path, so a source with no `run` yet fails only on use."""
    import_service.register_source("telepathy", "backend.adapters.pgn_import:divine")
    try:
        with pytest.raises(import_service.SourceNotImplementedError):
            import_service.get_adapter("telepathy")
    finally:
        import_service.SOURCES.pop("telepathy")


def test_the_bare_positional_is_the_source_s_one_argument(settings: Settings) -> None:
    parser = build_parser(settings)
    assert _import_options(parser.parse_args(["import", "pgn", "games.pgn"])) == {
        "path": "games.pgn"
    }
    assert _import_options(parser.parse_args(["import", "lichess", "owner"])) == {
        "username": "owner"
    }
    assert _import_options(parser.parse_args(["import", "pgn", "--path", "a.pgn"])) == {
        "path": "a.pgn"
    }
    # A store_true flag is always "given"; only the answer that is not the default travels.
    assert _import_options(parser.parse_args(["import", "pgn", "a.pgn", "--not-mine"])) == {
        "path": "a.pgn",
        "mine": False,
    }


def test_importing_a_pgn_runs_end_to_end_against_a_real_database(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0

    output = capsys.readouterr().out
    assert "pgn: 3 imported, 0 skipped, 1 failed" in output
    assert "Qxf7" in output

    with session_scope(settings) as session:
        job = session.scalars(select(ImportJob)).one()
        assert job.status is JobStatus.DONE
        assert len(job.errors) == 1
        games = list(session.scalars(select(Game)))
        assert len(games) == 3
        assert sum(len(game.positions) for game in games) == sum(
            game.ply_count + 1 for game in games
        )
        assert session.scalars(select(GamePosition)).first() is not None


def test_a_missing_pgn_file_reports_a_failed_job(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["import", "pgn", "/nowhere/at/all.pgn"]) == 1
    assert "import failed" in capsys.readouterr().out


def test_accounts_list_names_the_owner_and_counts_their_games(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    assert main(["accounts", "add", "lichess", "blunderbase"]) == 0
    capsys.readouterr()

    assert main(["accounts", "list"]) == 0

    line = capsys.readouterr().out.strip()
    assert line.startswith("lichess  blunderbase")
    assert "owner" in line and "3 game(s)" in line


def test_accounts_list_says_so_when_there_are_none(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["accounts", "list"]) == 0
    assert "no accounts yet" in capsys.readouterr().out


def test_accounts_add_claims_the_games_that_were_already_there(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """The production case: an archive imported before any account named its owner."""
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    with session_scope(settings) as session:
        assert [game.owner_color for game in session.scalars(select(Game))] == [None, None, None]
    capsys.readouterr()

    assert main(["accounts", "add", "lichess", "blunderbase"]) == 0

    output = capsys.readouterr().out
    assert "lichess: blunderbase is the owner's account" in output
    assert "3 game side(s) linked, 3 game(s) coloured" in output
    assert "0 game(s) still belong to nobody" in output
    with session_scope(settings) as session:
        assert all(game.owner_color is not None for game in session.scalars(select(Game)))


def test_accounts_reconcile_repairs_every_account_and_repeats_harmlessly(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    capsys.readouterr()

    assert main(["accounts", "reconcile"]) == 0

    output = capsys.readouterr().out
    assert "0 game side(s) linked, 0 game(s) coloured" in output, "the import already claimed them"
    assert "0 game(s) still belong to nobody" in output


def test_accounts_add_refuses_a_platform_that_is_not_one(settings: Settings) -> None:
    with pytest.raises(SystemExit):
        build_parser(settings).parse_args(["accounts", "add", "telepathy", "owner"])


def test_analyze_parses_the_flags_a_requested_run_needs(settings: Settings) -> None:
    args = build_parser(settings).parse_args(
        [
            "analyze",
            "--game-id",
            "7",
            "--engine",
            "sf",
            "--depth",
            "24",
            "--ply-range",
            "40:80",
            "--lines",
            "5",
        ]
    )
    assert (args.game_id, args.engine, args.depth, args.ply_range, args.lines) == (
        7,
        "sf",
        24,
        (40, 80),
        5,
    )
    assert (args.nodes, args.seconds) == (None, None)


def test_analyze_takes_one_limit_and_at_most_five_lines(settings: Settings) -> None:
    parser = build_parser(settings)
    for bad in (
        ["--nodes", "1000", "--depth", "20"],
        ["--seconds", "5", "--depth", "20"],
        ["--seconds", "0"],
        ["--lines", "6"],
    ):
        with pytest.raises(SystemExit):
            parser.parse_args(["analyze", "--game-id", "7", *bad])


def test_a_run_event_prints_the_limit_it_stopped_at(capsys: pytest.CaptureFixture[str]) -> None:
    base = {"event": "analysis.done", "run_id": 3, "game_id": 9, "evals": 40}
    _print_run_event({**base, "depth": 24, "multipv": 2})
    _print_run_event({**base, "seconds": 10.0, "multipv": 1})
    _print_run_event({**base, "nodes": 500_000, "multipv": 2})
    assert capsys.readouterr().out.splitlines() == [
        "run 3 (game 9, d24 · 2 lines): done 40 moves",
        "run 3 (game 9, 10s · 1 line): done 40 moves",
        "run 3 (game 9, 500k · 2 lines): done 40 moves",
    ]


def test_a_ply_range_has_to_be_a_range(settings: Settings) -> None:
    parser = build_parser(settings)
    for bad in ("40", "80:40", "-1:5", "a:b"):
        with pytest.raises(SystemExit):
            parser.parse_args(["analyze", "--ply-range", bad])


def test_analyze_queues_a_pass_per_game_without_running_it(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    with session_scope(settings) as session:
        engine = Engine(
            name="Stockfish", kind=EngineKind.UCI, path="/usr/bin/stockfish", enabled=True
        )
        session.add(engine)
        session.commit()
        engines_service.assign_default_roles(session, engine)
    capsys.readouterr()

    assert main(["analyze", "--queue-only"]) == 0

    assert "queued 3 run(s)" in capsys.readouterr().out
    with session_scope(settings) as session:
        runs = list(session.scalars(select(AnalysisRun)))
    assert len(runs) == 3
    assert {run.status for run in runs} == {RunStatus.QUEUED}


def test_analyze_refuses_the_flags_of_one_run_without_a_game(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    """`analyze --depth 30` queued a plain backfill and said nothing; now it says why not."""
    for flags in (["--depth", "30"], ["--engine", "sf17"], ["--lines", "3"]):
        with pytest.raises(SystemExit):
            main(["analyze", "--queue-only", *flags])
        assert "need --game-id or --fen" in capsys.readouterr().err


def test_analyze_runs_the_queue_down_in_this_process(
    settings: Settings,
    fixtures_dir: Path,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """`blunderbase analyze` is the headless half of the workers the API process runs."""
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        engine = Engine(
            name="FakeFish",
            kind=EngineKind.UCI,
            path=fake_engine_command(
                tmp_path,
                options=STOCKFISH_OPTIONS,
                go_default={"info": ["depth 8 score cp 20 nodes 100"], "bestmove": "(none)"},
            ),
            enabled=True,
        )
        session.add(engine)
        session.commit()
        engines_service.assign_default_roles(session, engine)
    assert main(["import", "pgn", str(fixtures_dir / "analysis_game.pgn")]) == 0
    capsys.readouterr()

    assert main(["analyze"]) == 0

    output = capsys.readouterr().out
    assert "queued 0 run(s)" in output,"the import already queued this game's pass"
    assert "done 6 moves" in output
    with session_scope(settings) as session:
        run = session.scalars(select(AnalysisRun)).one()
    assert run.status is RunStatus.DONE


def test_analyze_says_so_when_no_engine_is_assigned_to_the_analysis_role(
    settings: Settings, fixtures_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    capsys.readouterr()

    assert main(["analyze", "--queue-only"]) == 1
    assert "no engine is assigned to the analysis role" in capsys.readouterr().out


def test_set_password_asks_twice_and_stores_a_hash(
    settings: Settings, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The headless bootstrap: no UI, no echo, and the plaintext goes nowhere."""
    entries = iter(["a-headless-password", "a-headless-password"])
    monkeypatch.setattr(getpass, "getpass", lambda prompt="": next(entries))

    assert main(["set-password"]) == 0

    assert "password set" in capsys.readouterr().out
    with session_scope(settings) as session:
        credential = session.scalars(select(Credential)).one()
        assert "a-headless-password" not in credential.password_hash
        assert auth_service.verify_password(session, "a-headless-password") is True


def test_set_password_refuses_two_entries_that_differ(
    settings: Settings, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    entries = iter(["a-headless-password", "a-different-password"])
    monkeypatch.setattr(getpass, "getpass", lambda prompt="": next(entries))

    assert main(["set-password"]) == 1

    assert "did not match" in capsys.readouterr().out
    with session_scope(settings) as session:
        assert auth_service.setup_required(session) is True


def test_set_password_replaces_the_one_that_is_there(
    settings: Settings, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """An owner who has locked themselves out cannot be asked for the old password."""
    assert main(["db", "upgrade"]) == 0
    with session_scope(settings) as session:
        auth_service.set_password(session, "the-forgotten-one")
        auth_service.create_session(session)
    entries = iter(["the-replacement", "the-replacement"])
    monkeypatch.setattr(getpass, "getpass", lambda prompt="": next(entries))
    capsys.readouterr()

    assert main(["set-password"]) == 0

    assert "password replaced" in capsys.readouterr().out
    with session_scope(settings) as session:
        assert auth_service.verify_password(session, "the-replacement") is True
        assert auth_service.open_session_count(session) == 0


def test_set_password_refuses_one_below_the_minimum(
    settings: Settings, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(getpass, "getpass", lambda prompt="": "short")

    assert main(["set-password"]) == 1

    assert "at least" in capsys.readouterr().out
