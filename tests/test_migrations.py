from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import bindparam, inspect, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.config import Settings
from backend.db.base import Base
from backend.db.fts import NOTES_FTS, include_name, is_fts_object, notes_fts_exists
from backend.db.maia_policy import pack
from backend.db.migrate import alembic_config, head_revision, upgrade_to_head
from backend.db.models import MoveEval
from backend.db.session import get_engine


def test_upgrade_head_builds_the_tables_the_models_declare(settings: Settings) -> None:
    upgrade_to_head(settings)
    inspector = inspect(get_engine(settings))

    tables = {
        name
        for name in inspector.get_table_names()
        if name != "alembic_version" and not is_fts_object(name)
    }
    assert tables == set(Base.metadata.tables)

    for name, table in Base.metadata.tables.items():
        columns = {column["name"] for column in inspector.get_columns(name)}
        assert columns == set(table.columns.keys())


def test_revision_0001_leaves_no_drift(settings: Settings) -> None:
    """What Alembic would autogenerate on top of 0001 has to be nothing at all."""
    upgrade_to_head(settings)
    with get_engine(settings).connect() as connection:
        context = MigrationContext.configure(
            connection,
            opts={
                "compare_type": True,
                "render_as_batch": True,
                # The notes index is not a table any model declares; `env.py` hands
                # autogenerate the same filter, and this is the check that it is honest.
                "include_name": include_name,
            },
        )
        assert compare_metadata(context, Base.metadata) == []


def test_indexes_the_hot_queries_need_exist(settings: Settings) -> None:
    upgrade_to_head(settings)
    inspector = inspect(get_engine(settings))

    def indexed(table: str) -> set[tuple[str, ...]]:
        return {tuple(index["column_names"]) for index in inspector.get_indexes(table)}

    def unique(table: str) -> set[tuple[str, ...]]:
        return {
            tuple(constraint["column_names"])
            for constraint in inspector.get_unique_constraints(table)
        }

    assert ("source", "source_id") in unique("games")
    assert ("fen",) in unique("positions")
    assert ("game_id", "ply") in unique("game_positions")
    assert ("run_id", "ply") in unique("move_evals")
    assert ("position_id",) in indexed("game_positions")
    assert ("game_id",) in indexed("lines")
    assert ("runner_id",) in indexed("engines")
    assert ("name",) in unique("runners")
    assert ("token_hash",) in unique("runners")
    assert ("name",) in unique("mcp_keys")
    assert ("key_hash",) in unique("mcp_keys")
    # What the worst-moments ranking walks instead of every eval in the library.
    assert ("stat_worst_win_loss",) in indexed("games")


def test_the_queue_claim_order_is_served_entirely_by_its_index(settings: Settings) -> None:
    """A library-sized queue must not be sorted into a temporary B-tree for every claim."""
    upgrade_to_head(settings)
    with get_engine(settings).connect() as connection:
        plan = connection.execute(
            text(
                "EXPLAIN QUERY PLAN SELECT id FROM analysis_runs "
                "WHERE status = 'queued' "
                "ORDER BY priority DESC, created_at ASC, id ASC LIMIT 1"
            )
        ).all()

    assert not any("TEMP B-TREE" in str(detail).upper() for row in plan for detail in row)


def test_sqlite_runs_in_wal_mode(settings: Settings) -> None:
    upgrade_to_head(settings)
    with get_engine(settings).connect() as connection:
        assert connection.execute(text("PRAGMA journal_mode")).scalar_one() == "wal"
        assert connection.execute(text("PRAGMA foreign_keys")).scalar_one() == 1


def test_the_notes_index_is_built_and_kept_by_triggers(settings: Settings) -> None:
    """FTS5 is what makes note search an index lookup; the triggers are what keep it true."""
    upgrade_to_head(settings)
    engine = get_engine(settings)
    with engine.begin() as connection:
        assert notes_fts_exists(connection)
        connection.execute(
            text(
                "INSERT INTO notes (text, tags, created_at, updated_at, source) "
                "VALUES ('the Berlin wall again', '[]', :now, :now, 'web')"
            ),
            {"now": "2026-08-01 12:00:00"},
        )

    with engine.connect() as connection:
        matched = connection.execute(
            text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH 'berlin'")
        ).all()
        assert len(matched) == 1

    with engine.begin() as connection:
        connection.execute(text("UPDATE notes SET text = 'rook endings' WHERE id = 1"))
    with engine.connect() as connection:
        assert not connection.execute(
            text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH 'berlin'")
        ).all()
        assert connection.execute(
            text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH 'rook'")
        ).all()

    with engine.begin() as connection:
        connection.execute(text("DELETE FROM notes WHERE id = 1"))
    with engine.connect() as connection:
        assert not connection.execute(
            text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH 'rook'")
        ).all()


def test_the_run_maia_flag_arrives_true_over_the_runs_that_predate_it(
    settings: Settings,
) -> None:
    """Every existing row keeps the behaviour it was analysed with, and the flag undoes.

    The revision is named rather than counted from the head, so that the next migration to
    land cannot quietly turn this into a downgrade of something else.
    """
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0009_mcp_keys")

    engine = get_engine(settings)
    assert "maia" not in _columns(engine, "analysis_runs")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO analysis_runs "
                "(tier, status, multipv, priority, maia_only, attempts, created_at) "
                "VALUES ('quick', 'done', 1, 0, 0, 1, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        # A run analysed before the flag existed was analysed with a Maia pass: the row says
        # what it was produced under, not what a run queued today would carry.
        assert connection.execute(text("SELECT maia FROM analysis_runs")).scalar_one() == 1

    command.downgrade(config, "0009_mcp_keys")

    assert "maia" not in _columns(engine, "analysis_runs")


def test_a_json_null_eval_becomes_a_real_null(settings: Settings) -> None:
    """`'null'` is a value: it answers `IS NOT NULL` and then decodes to None.

    Both columns, because both were written by a JSON column that had no `none_as_null`,
    and a policy that is really there has to survive the sweep untouched.
    """
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0010_run_maia_flag")

    engine = get_engine(settings)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO analysis_runs "
                "(tier, status, multipv, priority, maia, maia_only, attempts, created_at) "
                "VALUES ('quick', 'done', 1, 0, 1, 0, 1, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )
        connection.execute(
            text(
                "INSERT INTO move_evals (run_id, ply, maia_policy, best_lines) "
                "VALUES (1, 0, 'null', 'null'), (1, 1, :policy, :lines)"
            ),
            {"policy": '{"1500": []}', "lines": "[]"},
        )

    command.upgrade(config, "0011_json_null_evals")

    with engine.connect() as connection:
        rows = connection.execute(
            text("SELECT ply, maia_policy, best_lines FROM move_evals ORDER BY ply")
        ).all()
    assert rows == [(0, None, None), (1, '{"1500": []}', "[]")]

    # The downgrade is a no-op on purpose: writing `'null'` back would restore the bug.
    command.downgrade(config, "0010_run_maia_flag")

    with engine.connect() as connection:
        assert connection.execute(
            text("SELECT count(*) FROM move_evals WHERE maia_policy IS NULL")
        ).scalar_one() == 1


def _columns(engine: Engine, table: str) -> set[str]:
    return {column["name"] for column in inspect(engine).get_columns(table)}


def test_every_runner_that_predates_the_browser_flag_is_a_machine(settings: Settings) -> None:
    """A registered runner was a process on a machine until a tab could be one too, and the
    flag is what buys a run orphaned by a tab its attempt back — so the default has to be
    the strict answer."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0011_json_null_evals")

    engine = get_engine(settings)
    assert "browser" not in _columns(engine, "runners")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO runners (name, token_hash, slots, connected, created_at) "
                "VALUES ('gpu-box', 'deadbeef', 2, 0, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        assert connection.execute(text("SELECT browser FROM runners")).scalar_one() == 0

    command.downgrade(config, "0011_json_null_evals")

    assert "browser" not in _columns(engine, "runners")


def test_a_runner_from_before_its_own_limit_was_kept_has_none(settings: Settings) -> None:
    """Until it connects again the app's number is all there is to go by. Going back and
    forth keeps the row and the ids that are never reused."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0044_saved_filters")

    engine = get_engine(settings)
    assert "reported_slots" not in _columns(engine, "runners")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO runners (name, token_hash, slots, connected, browser, created_at) "
                "VALUES ('gpu-box', 'deadbeef', 8, 0, 0, :now)"
            ),
            {"now": "2026-12-01 12:00:00"},
        )

    command.upgrade(config, "head")
    with engine.connect() as connection:
        row = connection.execute(text("SELECT slots, reported_slots FROM runners")).one()
    assert tuple(row) == (8, None)

    command.downgrade(config, "0044_saved_filters")
    with engine.connect() as connection:
        assert connection.execute(text("SELECT slots FROM runners")).scalar_one() == 8
        table = connection.execute(
            text("SELECT sql FROM sqlite_master WHERE name = 'runners'")
        ).scalar_one()
    assert "AUTOINCREMENT" in table


def test_every_engine_that_predates_the_streams_flag_drives_a_board(settings: Settings) -> None:
    """The flag is a host's own word about `stream_open`, and nothing said it before.

    A binary on this host advertises nothing at all, so the only answer that keeps every
    existing row behaving as it did is the permissive one — the strict default would take
    the analysis board off the owner's own Stockfish on the next upgrade.
    """
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0012_runner_browser")

    engine = get_engine(settings)
    assert "streams" not in _columns(engine, "engines")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO engines (name, kind, path, options, enabled, created_at) "
                "VALUES ('stockfish', 'uci', '/usr/bin/stockfish', '{}', 1, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        assert connection.execute(text("SELECT streams FROM engines")).scalar_one() == 1

    command.downgrade(config, "0012_runner_browser")

    assert "streams" not in _columns(engine, "engines")


def test_every_engine_arrives_without_a_display_name(settings: Settings) -> None:
    """NULL reads as the engine's `name`, so every existing engine is shown as it was."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0035_collection_pinned")

    engine = get_engine(settings)
    assert "display_name" not in _columns(engine, "engines")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO engines (name, kind, path, options, enabled, created_at) "
                "VALUES ('stockfish', 'uci', '/usr/bin/stockfish', '{}', 1, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        row = connection.execute(text("SELECT name, display_name FROM engines")).one()
    assert tuple(row) == ("stockfish", None)

    command.downgrade(config, "0035_collection_pinned")

    assert "display_name" not in _columns(engine, "engines")


def test_the_stat_summaries_arrive_empty_over_an_existing_library(settings: Settings) -> None:
    """Nothing is folded by the migration: a game analysed before it keeps answering the
    slow way until the sweep reaches it, which is what makes the upgrade instant."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0015_queue_claim_index")

    engine = get_engine(settings)
    assert "stat_summary" not in _columns(engine, "games")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO games "
                "(source, dedup_hash, white_name, black_name, result, variant, pgn, "
                "moves_uci, moves_san, ply_count, imported_at) "
                "VALUES ('pgn', 'deadbeef', 'owner', 'opponent', '1-0', 'standard', "
                "'1. e4', '[]', '[]', 0, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        assert connection.execute(
            text(
                "SELECT stat_summary, stat_owner_moves, stat_blunders, stat_worst_win_loss "
                "FROM games"
            )
        ).all() == [(None, None, None, None)]

    command.downgrade(config, "0015_queue_claim_index")

    assert not {column for column in _columns(engine, "games") if column.startswith("stat_")}


def _add_engine(connection: Any, name: str, **columns: Any) -> None:
    row = {
        "name": name,
        "kind": "uci",
        "path": f"/usr/bin/{name}",
        "options": "{}",
        "enabled": 1,
        "streams": 1,
        "default_tier": None,
        "runner_id": None,
        "now": "2026-08-01 12:00:00",
        **columns,
    }
    connection.execute(
        text(
            "INSERT INTO engines "
            "(name, kind, path, options, enabled, streams, default_tier, runner_id, created_at) "
            "VALUES "
            "(:name, :kind, :path, :options, :enabled, :streams, :default_tier, :runner_id, :now)"
        ),
        row,
    )


def _settings_of(engine: Engine, keys: tuple[str, ...]) -> dict[str, Any]:
    with engine.connect() as connection:
        rows = connection.execute(
            text("SELECT key, value FROM app_settings WHERE key IN :keys").bindparams(
                bindparam("keys", expanding=True)
            ),
            {"keys": list(keys)},
        ).all()
    # `app_settings.value` is a JSON column, and SQLite gives an unknown type name numeric
    # affinity — so a stored `2` comes back as an int here rather than as the text `'2'`.
    return {key: json.loads(value) if isinstance(value, str) else value for key, value in rows}


ROLE_KEYS = ("quick_engine_id", "deep_engine_id", "human_engine_id")


def test_the_roles_are_seeded_from_what_each_tier_resolved_to(settings: Settings) -> None:
    """An install that upgrades goes on running exactly the engines it was running.

    Which is not the same as "what claimed the tier": a tier nobody claimed fell back to
    the first enabled UCI engine, and that fallback is what the owner has been watching
    work, so it is what gets written down.
    """
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0013_engine_streams")

    engine = get_engine(settings)
    assert "default_tier" in _columns(engine, "engines")
    with engine.begin() as connection:
        # A switched-off engine claiming quick: it was serving nothing, and must win nothing.
        _add_engine(connection, "retired", enabled=0, default_tier="quick")
        _add_engine(connection, "sf-first")
        _add_engine(connection, "sf-deep", default_tier="deep")
        _add_engine(connection, "maia", kind="maia")

    # Up to 0014 and no further: 0028 folds the two tier roles into one, which is its own
    # test below.
    command.upgrade(config, "0014_engine_roles")

    assert "default_tier" not in _columns(engine, "engines")
    with engine.connect() as connection:
        ids = dict(connection.execute(text("SELECT name, id FROM engines")).all())
    assert _settings_of(engine, ROLE_KEYS) == {
        "quick_engine_id": ids["sf-first"],
        "deep_engine_id": ids["sf-deep"],
        "human_engine_id": ids["maia"],
    }

    command.downgrade(config, "0013_engine_streams")

    with engine.connect() as connection:
        tiers = dict(connection.execute(text("SELECT name, default_tier FROM engines")).all())
    assert (tiers["sf-first"], tiers["sf-deep"]) == ("quick", "deep")
    assert _settings_of(engine, ROLE_KEYS) == {}


def test_a_role_nothing_resolved_to_is_written_as_nothing(settings: Settings) -> None:
    """The absence of the row is "unassigned", here as everywhere in `app_settings`."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0013_engine_streams")

    engine = get_engine(settings)
    with engine.begin() as connection:
        _add_engine(connection, "sf-only")

    command.upgrade(config, "0014_engine_roles")

    assert set(_settings_of(engine, ROLE_KEYS)) == {"quick_engine_id", "deep_engine_id"}


def test_the_human_role_prefers_the_model_on_this_host(settings: Settings) -> None:
    """`maia_engine_for_host(None)` is what a run started here used to reach for."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0013_engine_streams")

    engine = get_engine(settings)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO runners (name, token_hash, slots, connected, browser, created_at) "
                "VALUES ('gpu-box', 'deadbeef', 2, 0, 0, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )
        runner_id = connection.execute(text("SELECT id FROM runners")).scalar_one()
        _add_engine(connection, "maia-remote", kind="maia", runner_id=runner_id)
        _add_engine(connection, "maia-here", kind="maia")

    command.upgrade(config, "head")

    with engine.connect() as connection:
        ids = dict(connection.execute(text("SELECT name, id FROM engines")).all())
    assert _settings_of(engine, ("human_engine_id",)) == {"human_engine_id": ids["maia-here"]}


def _put_settings(engine: Engine, values: dict[str, Any]) -> None:
    with engine.begin() as connection:
        for key, value in values.items():
            connection.execute(
                text(
                    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) "
                    "VALUES (:key, :value, :now)"
                ),
                {"key": key, "value": json.dumps(value), "now": "2026-08-01 12:00:00"},
            )


OLD_PASS_KEYS = (
    "quick_engine_id",
    "deep_engine_id",
    "quick_nodes",
    "deep_nodes",
    "deep_multipv",
    "maia_on_quick",
    "maia_on_deep",
)
NEW_PASS_KEYS = ("analysis_engine_id", "analysis_nodes", "analysis_multipv", "maia_on_analysis")


def test_the_analysis_pass_keeps_the_engine_and_maia_flag_imports_ran_with(
    settings: Settings,
) -> None:
    """The quick role and its Maia flag are what every imported game was analysed under, so
    they are what the one pass inherits; the budgets start again from the new defaults."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0027_games_engine_hidden")

    engine = get_engine(settings)
    _put_settings(
        engine,
        {
            "quick_engine_id": 3,
            "deep_engine_id": 4,
            "quick_nodes": 1000,
            "deep_nodes": 9000,
            "deep_multipv": 6,
            "maia_on_quick": 0,
            "maia_on_deep": 1,
        },
    )

    command.upgrade(config, "head")

    assert _settings_of(engine, OLD_PASS_KEYS) == {}
    assert _settings_of(engine, NEW_PASS_KEYS) == {"analysis_engine_id": 3, "maia_on_analysis": 0}

    command.downgrade(config, "0027_games_engine_hidden")

    # Both old roles come back on the one engine; the budgets fall back to their defaults.
    assert _settings_of(engine, NEW_PASS_KEYS) == {}
    assert _settings_of(engine, OLD_PASS_KEYS) == {
        "quick_engine_id": 3,
        "deep_engine_id": 3,
        "maia_on_quick": 0,
    }


def test_the_analysis_role_falls_back_to_the_deep_engine(settings: Settings) -> None:
    """An owner who only ever assigned the deep role still has an analysis engine."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0027_games_engine_hidden")

    engine = get_engine(settings)
    _put_settings(engine, {"deep_engine_id": 4})

    command.upgrade(config, "head")

    assert _settings_of(engine, NEW_PASS_KEYS) == {"analysis_engine_id": 4}


def test_a_run_without_a_tier_survives_the_downgrade_as_the_nearest_old_one(
    settings: Settings,
) -> None:
    """`tier` goes nullable and `seconds` arrives; going back, a requested run reads as deep
    and an import run as quick, and the claim index keeps its directions both ways."""
    upgrade_to_head(settings)
    engine = get_engine(settings)
    assert "seconds" in _columns(engine, "analysis_runs")
    with engine.begin() as connection:
        for priority, seconds in ((0, None), (1, None), (10, 5.0)):
            connection.execute(
                text(
                    "INSERT INTO analysis_runs "
                    "(tier, status, multipv, priority, maia_only, maia, attempts, seconds, "
                    "created_at) VALUES (NULL, 'queued', 1, :priority, 0, 1, 0, :seconds, :now)"
                ),
                {"priority": priority, "seconds": seconds, "now": "2026-08-01 12:00:00"},
            )

    config = alembic_config(settings)
    command.downgrade(config, "0027_games_engine_hidden")

    assert "seconds" not in _columns(engine, "analysis_runs")
    with engine.connect() as connection:
        tiers = connection.execute(
            text("SELECT priority, tier FROM analysis_runs ORDER BY priority")
        ).all()
        index_sql = connection.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE name = 'ix_analysis_runs_status_priority_created_at'"
            )
        ).scalar_one()
    assert [tuple(row) for row in tiers] == [(0, "quick"), (1, "deep"), (10, "deep")]
    assert "priority DESC" in index_sql

    command.upgrade(config, "head")

    assert _columns(engine, "analysis_runs") >= {"seconds", "tier"}
    with engine.connect() as connection:
        indexes = {
            row[0]
            for row in connection.execute(
                text("SELECT name FROM sqlite_master WHERE tbl_name = 'analysis_runs'")
            )
        }
    assert {
        "ix_analysis_runs_game_id",
        "ix_analysis_runs_correspondence_search_id",
        "ix_analysis_runs_status_priority_created_at",
    } <= indexes


def test_old_runs_lose_a_fabricated_depth_and_a_queued_deep_backfill_its_priority(
    settings: Settings,
) -> None:
    """A depth beside a node budget would badge as the limit; a queued deep pass would outlive
    the new Stop. A windowed deep run, a done one and a node-less depth run keep theirs."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0027_games_engine_hidden")

    engine = get_engine(settings)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO games "
                "(source, dedup_hash, white_name, black_name, result, variant, pgn, "
                "moves_uci, moves_san, ply_count, imported_at) "
                "VALUES ('pgn', 'deadbeef', 'owner', 'opponent', '1-0', 'standard', "
                "'1. e4', '[]', '[]', 0, :now)"
            ),
            {"now": "2026-08-01 12:00:00"},
        )
        game_id = connection.execute(text("SELECT id FROM games")).scalar_one()
        rows = (
            # (label, tier, status, priority, nodes, depth, ply_start)
            ("demo", "quick", "done", 0, 250000, 18, None),
            ("depth-only", "deep", "done", 10, None, 30, None),
            ("backfill", "deep", "queued", 10, 5000000, None, None),
            ("window", "deep", "queued", 10, 5000000, None, 4),
            ("done-deep", "deep", "done", 10, 5000000, None, None),
        )
        for index, (_label, tier, status, priority, nodes, depth, ply_start) in enumerate(rows):
            connection.execute(
                text(
                    "INSERT INTO analysis_runs "
                    "(game_id, tier, status, multipv, priority, maia_only, maia, attempts, "
                    "nodes, depth, ply_start, ply_end, created_at) VALUES (:game, :tier, "
                    ":status, 1, :priority, 0, 1, 0, :nodes, :depth, :start, :end, :now)"
                ),
                {
                    "game": game_id,
                    "tier": tier,
                    "status": status,
                    "priority": priority,
                    "nodes": nodes,
                    "depth": depth,
                    "start": ply_start,
                    "end": None if ply_start is None else ply_start + 2,
                    "now": f"2026-08-01 12:00:0{index}",
                },
            )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        after = connection.execute(
            text("SELECT priority, nodes, depth FROM analysis_runs ORDER BY id")
        ).all()
    assert [tuple(row) for row in after] == [
        (0, 250000, None),
        (10, None, 30),
        (0, 5000000, None),
        (10, 5000000, None),
        (10, 5000000, None),
    ]


def test_the_downgrade_clears_only_the_folds_the_old_readers_cannot_read(
    settings: Settings,
) -> None:
    """A card without `deep` and a summary without `tier` were folded since the upgrade; the
    old code reads both keys bare, so those go back to NULL and nothing else does."""
    upgrade_to_head(settings)
    engine = get_engine(settings)
    old_card = {"analyzed": True, "deep": False, "eval_curve": [], "worst_moments": []}
    new_card = {"analyzed": True, "requested": False, "eval_curve": [], "worst_moments": []}
    old_summary = {"run_id": 1, "worst": [{"ply": 3, "tier": "quick"}]}
    new_summary = {"run_id": 2, "worst": [{"ply": 3}]}
    empty_summary = {"run_id": 3, "worst": []}
    with engine.begin() as connection:
        for index, (card, summary) in enumerate(
            ((old_card, old_summary), (new_card, new_summary), (new_card, empty_summary))
        ):
            connection.execute(
                text(
                    "INSERT INTO games "
                    "(source, dedup_hash, white_name, black_name, result, variant, pgn, "
                    "moves_uci, moves_san, ply_count, imported_at, card, stat_summary) "
                    "VALUES ('pgn', :hash, 'owner', 'opponent', '1-0', 'standard', "
                    "'1. e4', '[]', '[]', 0, :now, :card, :summary)"
                ),
                {
                    "hash": f"hash{index}",
                    "now": "2026-08-01 12:00:00",
                    "card": json.dumps(card),
                    "summary": json.dumps(summary),
                },
            )

    command.downgrade(alembic_config(settings), "0027_games_engine_hidden")

    with engine.connect() as connection:
        stored = connection.execute(
            text("SELECT card IS NULL, stat_summary IS NULL FROM games ORDER BY id")
        ).all()
    assert [tuple(row) for row in stored] == [(0, 0), (1, 1), (1, 0)]


def test_the_cards_of_games_set_up_from_a_position_are_folded_again(
    settings: Settings,
) -> None:
    """0033: a card numbered off the game's real start goes — Black to move, or a start past
    move 1. One whose numbering never moved stays: the initial array, a chess960 array, a
    set-up position with White to move at move 1. A NULL card drops out of the "worst" sort
    until something refolds it, so clearing a correct one would cost for nothing."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0032_import_job_unfinished")
    engine = get_engine(settings)
    card = {"analyzed": True, "requested": False, "eval_curve": [], "worst_moments": []}
    pgns = (
        '[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 1"]\n[SetUp "1"]\n\n1... Kd7',
        '[Event "Casual"]\n\n1. e4',
        '[FEN "bbrnnkrq/pppppppp/8/8/8/8/PPPPPPPP/BBRNNKRQ w KQkq - 0 1"]\n\n1. e4',
        '[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n1. Kd2',
        '[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 20"]\n[SetUp "1"]\n\n20. Kd2',
    )
    with engine.begin() as connection:
        for index, pgn in enumerate(pgns):
            connection.execute(
                text(
                    "INSERT INTO games "
                    "(source, dedup_hash, white_name, black_name, result, variant, pgn, "
                    "moves_uci, moves_san, ply_count, imported_at, card) "
                    "VALUES ('pgn', :hash, 'owner', 'opponent', '1-0', 'standard', "
                    ":pgn, '[]', '[]', 0, :now, :card)"
                ),
                {
                    "hash": f"start{index}",
                    "pgn": pgn,
                    "now": "2026-08-01 12:00:00",
                    "card": json.dumps(card),
                },
            )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        stored = connection.execute(text("SELECT card IS NULL FROM games ORDER BY id")).all()
    assert [row[0] for row in stored] == [1, 0, 0, 0, 1]


def test_games_no_source_named_are_named_once_from_the_book(settings: Settings) -> None:
    """The importer now names such games on the way in; 0021 does it once for the stored."""
    from sqlalchemy.orm import sessionmaker

    from backend.db.enums import JobStatus, Result, Source
    from backend.db.models import ImportJob
    from backend.services import import_service
    from backend.services.import_service import ParsedGame

    upgrade_to_head(settings)
    engine = get_engine(settings)
    with sessionmaker(bind=engine)() as session:
        job = ImportJob(source=Source.PGN, status=JobStatus.RUNNING)
        session.add(job)
        session.commit()
        stored = import_service.ingest_game(
            session,
            job,
            ParsedGame(
                source=Source.PGN,
                white_name="Carlsen, M.",
                black_name="Caruana, F.",
                result=Result.UNKNOWN,
                pgn="",
                moves_uci=["e2e4", "e7e6", "d2d4", "d7d5"],
                moves_san=["e4", "e6", "d4", "d5"],
            ),
            analyze=False,
        )
        session.commit()
        assert stored.game is not None
        game_id = stored.game.id
    # As the game would have been stored before the importer named it.
    with engine.begin() as connection:
        connection.execute(
            text("UPDATE games SET eco = NULL, opening_name = NULL WHERE id = :id"),
            {"id": game_id},
        )

    config = alembic_config(settings)
    command.downgrade(config, "0020_reference_games")
    command.upgrade(config, "head")

    with engine.connect() as connection:
        row = connection.execute(
            text("SELECT eco, opening_name FROM games WHERE id = :id"), {"id": game_id}
        ).one()
    assert tuple(row) == ("C00", "French Defense")


def test_a_game_set_up_from_a_position_gets_its_offset_and_loses_its_wrong_folds(
    settings: Settings,
) -> None:
    """0034: the offset is read off the FEN; only an odd one clears the stat fold, and only
    a one-sided Maia run (kept on what are now the opponent's plies) loses its policies."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0033_start_position_cards")

    black_first = '[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2"]'
    move_thirty = '[FEN "8/8/8/8/8/8/8/K1k5 w - - 0 30"]'
    engine = get_engine(settings)
    with engine.begin() as connection:
        for pgn in (black_first, move_thirty, '[Event "Plain"]'):
            connection.execute(
                text(
                    "INSERT INTO games (source, dedup_hash, white_name, black_name, result, "
                    "variant, pgn, moves_uci, moves_san, ply_count, imported_at, "
                    "stat_summary, stat_owner_moves) VALUES ('pgn', 'h', 'a', 'b', '*', "
                    "'standard', :pgn, '[]', '[]', 0, :now, '{}', 3)"
                ),
                {"pgn": pgn, "now": "2026-09-01 12:00:00"},
            )
        # Game 1: run 1 kept one side's policies, run 2 both sides'.
        for _ in range(2):
            connection.execute(
                text(
                    "INSERT INTO analysis_runs (game_id, tier, status, multipv, priority, "
                    "maia, maia_only, attempts, created_at) "
                    "VALUES (1, 'quick', 'done', 1, 0, 1, 0, 1, :now)"
                ),
                {"now": "2026-09-01 12:00:00"},
            )
        connection.execute(
            text(
                "INSERT INTO move_evals (run_id, ply, maia_policy) VALUES "
                "(1, 1, :policy), (1, 3, :policy), (2, 0, :policy), (2, 1, :policy)"
            ),
            {"policy": '{"1700": []}'},
        )
        connection.execute(
            text(
                "INSERT INTO collections (name, color, created_at, rule_set_at) VALUES "
                "('a', 'accent', :now, :now), ('b', 'accent', :now, :now)"
            ),
            {"now": "2026-09-01 12:00:00"},
        )

    command.upgrade(config, "0034_game_ply_offset")

    with engine.begin() as connection:
        games = connection.execute(
            text("SELECT id, ply_offset, stat_summary, stat_owner_moves FROM games ORDER BY id")
        ).all()
        policies = connection.execute(
            text("SELECT run_id, ply FROM move_evals WHERE maia_policy IS NOT NULL ORDER BY id")
        ).all()
        connection.execute(text("DELETE FROM collections WHERE id = 2"))
        connection.execute(
            text(
                "INSERT INTO collections (name, color, created_at, rule_set_at) "
                "VALUES ('c', 'accent', :now, :now)"
            ),
            {"now": "2026-09-01 12:00:00"},
        )
        ids = connection.execute(text("SELECT id, name FROM collections ORDER BY id")).all()
    assert games == [(1, 3, None, None), (2, 58, "{}", 3), (3, 0, "{}", 3)]
    assert policies == [(2, 0), (2, 1)]
    # The ids survive the rebuild, and a deleted collection's id is not handed out again.
    assert ids == [(1, "a"), (3, "c")]

    command.downgrade(config, "0033_start_position_cards")
    assert "ply_offset" not in _columns(engine, "games")


def test_the_kinds_clear_every_stat_fold_and_the_downgrade_keeps_the_folds(
    settings: Settings,
) -> None:
    """0039: no fold written before it says what kind a mistake was, so the sweep has to
    find them all; going back drops the column and nothing the old code reads."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0038_repertoire_switch")
    engine = get_engine(settings)
    assert "stat_hung" not in _columns(engine, "games")
    with engine.begin() as connection:
        for summary in ('{"run_id": 1}', "null", None):
            connection.execute(
                text(
                    "INSERT INTO games (source, dedup_hash, white_name, black_name, result, "
                    "variant, pgn, moves_uci, moves_san, ply_count, imported_at, card, "
                    "stat_summary, stat_owner_moves, stat_blunders, stat_worst_win_loss) "
                    "VALUES ('pgn', 'h', 'a', 'b', '*', 'standard', '1. e4', '[]', '[]', 0, "
                    ":now, '{}', :summary, 4, 2, 40.0)"
                ),
                {"summary": summary, "now": "2026-12-01 12:00:00"},
            )

    command.upgrade(config, "head")

    columns = "card, stat_summary, stat_owner_moves, stat_blunders, stat_worst_win_loss"
    with engine.begin() as connection:
        rows = connection.execute(text(f"SELECT {columns}, stat_hung FROM games")).all()
        connection.execute(
            text("UPDATE games SET stat_summary = '{}', stat_blunders = 1, stat_hung = 1")
        )
    assert [tuple(row) for row in rows] == [("{}", None, None, None, None, None)] * 3

    command.downgrade(config, "0038_repertoire_switch")

    assert "stat_hung" not in _columns(engine, "games")
    with engine.connect() as connection:
        kept = connection.execute(text("SELECT stat_summary, stat_blunders FROM games")).all()
    assert [tuple(row) for row in kept] == [("{}", 1)] * 3


@pytest.mark.parametrize("before", ["0039_error_kinds", "0044_saved_filters"])
def test_a_changed_kind_rule_clears_the_folds_the_old_one_wrote(
    settings: Settings, before: str
) -> None:
    """Both `refold` migrations: a fold does not say which rule wrote it, so the sweep has to
    find them all."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, before)
    engine = get_engine(settings)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO games (source, dedup_hash, white_name, black_name, result, "
                "variant, pgn, moves_uci, moves_san, ply_count, imported_at, card, "
                "stat_summary, stat_owner_moves, stat_blunders, stat_hung, "
                "stat_worst_win_loss) "
                "VALUES ('pgn', 'h', 'a', 'b', '*', 'standard', '1. e4', '[]', '[]', 0, "
                "'2026-12-01 12:00:00', '{}', '{\"run_id\": 1}', 4, 2, 1, 40.0)"
            )
        )

    command.upgrade(config, "head")

    columns = "card, stat_summary, stat_owner_moves, stat_blunders, stat_hung"
    with engine.connect() as connection:
        [row] = connection.execute(text(f"SELECT {columns}, stat_worst_win_loss FROM games"))
    assert tuple(row) == ("{}", None, None, None, None, None)


def test_run_and_search_ids_are_never_reused_and_nothing_under_them_is_lost(
    settings: Settings,
) -> None:
    """0045 rebuilds two tables other rows point at: evaluations hang off a run, and a drop
    of the old table with the foreign keys on would take every one of them along."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0044_saved_filters")
    engine = get_engine(settings)
    now = {"now": "2026-12-01 12:00:00"}

    def run(statement: str) -> int:
        with engine.begin() as connection:
            return connection.execute(text(statement), now).scalar_one()

    def add_run() -> int:
        return run(
            "INSERT INTO analysis_runs (status, multipv, priority, attempts, created_at) "
            "VALUES ('done', 1, 0, 0, :now) RETURNING id"
        )

    def add_search(node: int) -> int:
        return run(
            "INSERT INTO correspondence_searches (node_id, kind, status, created_at) "
            f"VALUES ({node}, 'search', 'stopped', :now) RETURNING id"
        )

    game = run(
        "INSERT INTO games (source, dedup_hash, white_name, black_name, result, variant, pgn, "
        "moves_uci, moves_san, ply_count, imported_at) VALUES ('iccf', 'h', 'a', 'b', '*', "
        "'standard', '', '[]', '[]', 0, :now) RETURNING id"
    )
    node = run(
        "INSERT INTO correspondence_nodes (game_id, epd, created_at, updated_at) "
        f"VALUES ({game}, 'e', :now, :now) RETURNING id"
    )
    first_run, first_search = add_run(), add_search(node)
    run(f"INSERT INTO move_evals (run_id, ply) VALUES ({first_run}, 0) RETURNING id")

    def spent(add: Callable[[], int], table: str) -> bool:
        """Whether the id of the newest row stays spent once that row is deleted."""
        newest = add()
        run(f"DELETE FROM {table} WHERE id = {newest} RETURNING id")
        again = add()
        run(f"DELETE FROM {table} WHERE id = {again} RETURNING id")
        return again != newest

    def both_spent() -> tuple[bool, bool]:
        return (
            spent(add_run, "analysis_runs"),
            spent(lambda: add_search(node), "correspondence_searches"),
        )

    assert both_spent() == (False, False)

    command.upgrade(config, "head")

    assert both_spent() == (True, True)
    with engine.connect() as connection:
        assert connection.execute(text("SELECT id FROM analysis_runs")).all() == [(first_run,)]
        assert connection.execute(text("SELECT id FROM correspondence_searches")).all() == [
            (first_search,)
        ]
        assert connection.execute(text("SELECT run_id FROM move_evals")).all() == [(first_run,)]
        claim_index = connection.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE name = 'ix_analysis_runs_status_priority_created_at'"
            )
        ).scalar_one()
    assert "priority DESC" in claim_index

    command.downgrade(config, "0044_saved_filters")
    assert both_spent() == (False, False)


def test_a_search_from_before_it_had_its_own_threads_runs_on_the_engines(
    settings: Settings,
) -> None:
    """Null is the engine's own value, so a search parked across the upgrade goes on as it was.
    Going back keeps the row, its indexes and the ids that are never reused."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0048_refold_lost_leads")
    engine = get_engine(settings)
    assert not {"threads", "hash_mb"} & _columns(engine, "correspondence_searches")

    now = {"now": "2026-12-01 12:00:00"}
    with engine.begin() as connection:
        game = connection.execute(
            text(
                "INSERT INTO games (source, dedup_hash, white_name, black_name, result, variant, "
                "pgn, moves_uci, moves_san, ply_count, imported_at) VALUES ('iccf', 'h', 'a', "
                "'b', '*', 'standard', '', '[]', '[]', 0, :now) RETURNING id"
            ),
            now,
        ).scalar_one()
        node = connection.execute(
            text(
                "INSERT INTO correspondence_nodes (game_id, epd, created_at, updated_at) "
                f"VALUES ({game}, 'e', :now, :now) RETURNING id"
            ),
            now,
        ).scalar_one()
        connection.execute(
            text(
                "INSERT INTO correspondence_searches (node_id, kind, status, multipv, created_at) "
                f"VALUES ({node}, 'search', 'paused', 3, :now)"
            ),
            now,
        )

    command.upgrade(config, "head")
    with engine.connect() as connection:
        row = connection.execute(
            text("SELECT status, multipv, threads, hash_mb FROM correspondence_searches")
        ).one()
    assert tuple(row) == ("paused", 3, None, None)

    command.downgrade(config, "0048_refold_lost_leads")
    with engine.connect() as connection:
        kept = connection.execute(text("SELECT status, multipv FROM correspondence_searches")).one()
        table = connection.execute(
            text("SELECT sql FROM sqlite_master WHERE name = 'correspondence_searches'")
        ).scalar_one()
    assert tuple(kept) == ("paused", 3)
    assert "AUTOINCREMENT" in table
    assert {index["name"] for index in inspect(engine).get_indexes("correspondence_searches")} == {
        "ix_correspondence_searches_node_id",
        "ix_correspondence_searches_status",
    }


def test_deleting_an_import_job_does_not_walk_the_whole_library(settings: Settings) -> None:
    """SQLite asks this of `games` for every job a reset of the synced games deletes, and a
    year of syncing on a schedule leaves thousands of them."""
    upgrade_to_head(settings)
    with get_engine(settings).connect() as connection:
        plan = connection.execute(
            text("EXPLAIN QUERY PLAN SELECT rowid FROM games WHERE import_job_id = 1")
        ).all()
    assert "ix_games_import_job_id" in str(plan)


def test_notes_get_their_marks_and_stay_searchable_both_ways(settings: Settings) -> None:
    """0041 changes the table the full-text triggers hang off, up and down: a rebuild would
    drop them, and search would then answer from an index nothing updates."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0040_refold_error_kinds")
    engine = get_engine(settings)
    marks = {"symbols", "shapes"}

    def write(note_id: int, body: str) -> None:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO notes (id, text, tags, created_at, updated_at, source) "
                    "VALUES (:id, :text, '[]', :now, :now, 'web')"
                ),
                {"id": note_id, "text": body, "now": "2026-12-01 12:00:00"},
            )

    def matching(word: str) -> list[int]:
        with engine.connect() as connection:
            return list(
                connection.execute(
                    text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH :word"),
                    {"word": word},
                ).scalars()
            )

    assert not marks & set(_columns(engine, "notes"))
    write(1, "the Berlin wall")

    command.upgrade(config, "head")
    assert marks <= set(_columns(engine, "notes"))
    with engine.begin() as connection:
        assert connection.execute(text("SELECT symbols, shapes FROM notes")).all() == [
            ("[]", "[]")
        ]
        connection.execute(text("UPDATE notes SET text = 'the Berlin endgame' WHERE id = 1"))
    write(2, "")
    write(3, "rook endings")
    assert (matching("berlin"), matching("wall"), matching("endgame")) == ([1], [], [1])
    assert matching("rook") == [3]

    command.downgrade(config, "0040_refold_error_kinds")
    assert not marks & set(_columns(engine, "notes"))
    write(4, "rook lift")
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM notes WHERE id = 1"))
    assert (matching("berlin"), matching("rook")) == ([], [3, 4])


@pytest.mark.parametrize(
    ("table", "columns", "values", "before"),
    [
        (
            "runners",
            "name, token_hash, slots, connected, created_at",
            ":name, :name, 1, 0, :now",
            "0041_note_symbols",
        ),
        (
            "engines",
            "name, kind, path, options, enabled, created_at",
            ":name, 'uci', '/usr/bin/sf', '{}', 1, :now",
            "0042_runner_ids",
        ),
        (
            "collections",
            "name, color, created_at, rule_set_at",
            ":name, 'accent', :now, :now",
            "0033_start_position_cards",
        ),
    ],
)
def test_ids_are_never_reused(
    settings: Settings, table: str, columns: str, values: str, before: str
) -> None:
    """The rebuild keeps the rows and their ids, and from then on a deleted id stays spent."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, before)
    engine = get_engine(settings)

    def add(name: str) -> int:
        with engine.begin() as connection:
            return connection.execute(
                text(f"INSERT INTO {table} ({columns}) VALUES ({values}) RETURNING id"),
                {"name": name, "now": "2026-12-01 12:00:00"},
            ).scalar_one()

    def remove(row_id: int) -> None:
        with engine.begin() as connection:
            connection.execute(text(f"DELETE FROM {table} WHERE id = :id"), {"id": row_id})

    kept = add("kept")
    remove(add("old"))
    assert add("reuses") == kept + 1

    command.upgrade(config, "head")
    with engine.connect() as connection:
        rows = connection.execute(text(f"SELECT id, name FROM {table} ORDER BY id")).all()
    assert rows == [(kept, "kept"), (kept + 1, "reuses")]
    remove(kept + 1)
    assert add("fresh") == kept + 2


def test_a_repertoire_move_id_is_never_reused(settings: Settings) -> None:
    """The rebuild keeps the tree, and from then on a deleted move's id stays spent."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0052_note_board")
    engine = get_engine(settings)

    def add(san: str, parent: int | None = None) -> int:
        with engine.begin() as connection:
            return connection.execute(
                text(
                    "INSERT INTO repertoire_moves (color, parent_id, move_uci, move_san, epd, "
                    "comment, rank, created_at, updated_at) "
                    "VALUES ('white', :parent, 'e2e4', :san, 'x', '', 0, :now, :now) RETURNING id"
                ),
                {"san": san, "parent": parent, "now": "2026-12-01 12:00:00"},
            ).scalar_one()

    root = add("e4")
    child = add("c5", root)
    command.upgrade(config, "head")
    with engine.begin() as connection:
        rows = connection.execute(
            text("SELECT id, parent_id, move_san FROM repertoire_moves ORDER BY id")
        ).all()
        assert rows == [(root, None, "e4"), (child, root, "c5")]
        assert connection.execute(text("PRAGMA foreign_key_check")).all() == []
        connection.execute(text("DELETE FROM repertoire_moves WHERE id = :id"), {"id": child})
    assert add("e6", root) == child + 1
    indexes = {index["name"] for index in inspect(engine).get_indexes("repertoire_moves")}
    assert indexes == {"ix_repertoire_moves_color_parent_id", "ix_repertoire_moves_color_epd"}


def test_a_note_id_is_never_reused_and_the_notes_stay_searchable(settings: Settings) -> None:
    """The rebuild drops the full-text triggers with the old table, both ways, so they and the
    index have to be back afterwards."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0053_repertoire_move_ids")
    engine = get_engine(settings)

    def write(body: str) -> int:
        with engine.begin() as connection:
            return connection.execute(
                text(
                    "INSERT INTO notes (text, tags, symbols, board, created_at, updated_at, source)"
                    " VALUES (:text, '[\"plan\"]', '[\"!\"]', '{\"a\": 1}', :now, :now, 'live')"
                    " RETURNING id"
                ),
                {"text": body, "now": "2026-12-01 12:00:00"},
            ).scalar_one()

    def remove(note_id: int) -> None:
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM notes WHERE id = :id"), {"id": note_id})

    def matching(word: str) -> list[int]:
        with engine.connect() as connection:
            return list(
                connection.execute(
                    text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH :word"),
                    {"word": word},
                ).scalars()
            )

    def rows() -> list[Any]:
        with engine.connect() as connection:
            return list(connection.execute(text("SELECT * FROM notes ORDER BY id")).all())

    remove(write("gone"))
    kept = write("the Berlin wall")
    newest = write("rook endings")
    before = rows()

    command.upgrade(config, "head")
    assert rows() == before
    assert (matching("berlin"), matching("rook")) == ([kept], [newest])
    remove(newest)
    assert matching("rook") == []
    fresh = write("rook lift")
    assert fresh == newest + 1
    assert matching("rook") == [fresh]
    indexes = {index["name"] for index in inspect(engine).get_indexes("notes")}
    assert indexes == {"ix_notes_created_at", "ix_notes_game_id"}

    command.downgrade(config, "0053_repertoire_move_ids")
    remove(fresh)
    assert (matching("berlin"), matching("rook")) == ([kept], [])
    assert write("knight") == fresh - 1


def test_every_table_that_never_reuses_an_id_still_says_so_after_all_migrations(
    settings: Settings,
) -> None:
    """Any batch that rebuilds a table drops AUTOINCREMENT unless it passes it along, and
    autogenerate does not see that it is gone."""
    upgrade_to_head(settings)
    with get_engine(settings).connect() as connection:
        tables = connection.execute(
            text("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE :word"),
            {"word": "%AUTOINCREMENT%"},
        ).scalars()
        kept = set(tables)
    declared = {
        name
        for name, table in Base.metadata.tables.items()
        if table.dialect_options["sqlite"]["autoincrement"]
    }
    assert kept == declared


def test_a_collection_id_spent_before_the_removals_table_stays_spent(settings: Settings) -> None:
    """0047 adds a column to `collections` and must not start its count over: a saved filter
    and a bookmark may still name the collection that was deleted last."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0046_runner_reported_slots")
    engine = get_engine(settings)

    def add(name: str) -> int:
        with engine.begin() as connection:
            return connection.execute(
                text(
                    "INSERT INTO collections (name, color, created_at, rule_set_at) "
                    "VALUES (:name, 'accent', :now, :now) RETURNING id"
                ),
                {"name": name, "now": "2026-12-01 12:00:00"},
            ).scalar_one()

    def remove(name: str) -> None:
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM collections WHERE name = :name"), {"name": name})

    first = add("first")
    assert add("league") == first + 1
    remove("league")

    command.upgrade(config, "head")
    assert add("training") == first + 2
    with engine.connect() as connection:
        reaches = connection.execute(text("SELECT rule_reaches_back FROM collections")).scalars()
        assert set(reaches) == {0}

    command.downgrade(config, "0046_runner_reported_slots")
    remove("training")
    assert add("openings") == first + 3


def test_a_position_of_a_repertoire_keeps_one_main_move(settings: Settings) -> None:
    """0050: two move orders into one position each had a move of rank 0. The one written first
    stays the main move, the copies of a move share a rank, and the other colour is its own."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0049_search_threads_hash")
    engine = get_engine(settings)
    rows = [
        # id, color, parent, uci, epd, rank
        (1, "black", None, "e2e4", "one", 0),
        (2, "black", 1, "b8c6", "met", 0),
        (3, "black", None, "d2d4", "two", 0),
        (4, "black", 3, "b8c6", "met", 0),
        (5, "black", 2, "f1b5", "x", 0),
        (6, "black", 4, "g8f6", "y", 0),
        (7, "black", 4, "f1b5", "x", 1),
        (8, "white", None, "d2d4", "two", 0),
    ]
    with engine.begin() as connection:
        for row in rows:
            connection.execute(
                text(
                    "INSERT INTO repertoire_moves (id, color, parent_id, move_uci, move_san, epd, "
                    "comment, rank, created_at, updated_at) "
                    "VALUES (:id, :color, :parent, :uci, :uci, :epd, '', :rank, :now, :now)"
                ),
                dict(zip(("id", "color", "parent", "uci", "epd", "rank"), row, strict=True))
                | {"now": "2026-12-01 12:00:00"},
            )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        ranks = connection.execute(text("SELECT id, rank FROM repertoire_moves ORDER BY id")).all()
    assert dict(map(tuple, ranks)) == {1: 0, 2: 0, 3: 1, 4: 0, 5: 0, 6: 1, 7: 0, 8: 0}


def test_the_best_win_is_filled_from_the_folds_there_are(settings: Settings) -> None:
    """0051: off the run the fold names and the owner's own plies, Black to move first or not."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0050_repertoire_ranks")
    engine = get_engine(settings)
    assert "stat_best_win" not in _columns(engine, "games")
    games = [
        # id, owner, ply_offset, summary
        (1, "white", 0, '{"run_id": 1}'),
        (2, "black", 0, '{"run_id": 2}'),
        (3, "white", 1, '{"run_id": 3}'),
        (4, None, 0, '{"run_id": 4}'),
        (5, "white", 0, None),
    ]
    now = {"now": "2026-12-01 12:00:00"}
    with engine.begin() as connection:
        for row in games:
            connection.execute(
                text(
                    "INSERT INTO games (id, source, dedup_hash, white_name, black_name, result, "
                    "variant, pgn, moves_uci, moves_san, ply_count, imported_at, card, "
                    "owner_color, ply_offset, stat_summary) "
                    "VALUES (:id, 'pgn', :id, 'a', 'b', '*', 'standard', '1. e4', '[]', '[]', 0, "
                    ":now, '{}', :owner, :offset, :summary)"
                ),
                dict(zip(("id", "owner", "offset", "summary"), row, strict=True)) | now,
            )
            connection.execute(
                text(
                    "INSERT INTO analysis_runs (id, game_id, status, multipv, priority, attempts, "
                    "created_at) VALUES (:id, :id, 'done', 1, 0, 0, :now)"
                ),
                {"id": row[0]} | now,
            )
            for ply, win in ((0, 60.0), (1, 80.0), (2, 70.0), (3, None)):
                connection.execute(
                    text(
                        "INSERT INTO move_evals (run_id, ply, win_before) VALUES (:run, :ply, :win)"
                    ),
                    {"run": row[0], "ply": ply, "win": win},
                )

    command.upgrade(config, "head")

    with engine.connect() as connection:
        found = connection.execute(text("SELECT id, stat_best_win FROM games ORDER BY id")).all()
    assert dict(map(tuple, found)) == {1: 70.0, 2: 80.0, 3: 80.0, 4: None, 5: None}


# One prediction as the library held it before 0055, five moves cut to two.
MAIA_POLICY = {
    "1500": [
        {
            "uci": "e1g1", "san": "O-O", "rank": 1, "p": 0.284,
            "expected_score": 0.521, "wdl": [507, 28, 465],
        },
        {
            "uci": "f3g5", "san": "Ng5+", "rank": 2, "p": 0.2753,
            "expected_score": 0.539, "wdl": [529, 20, 451],
        },
    ]
}
# An engine with finer probabilities than the packed form has room for.
ODD_POLICY = {"1500": [{"uci": "e2e4", "san": "e4", "rank": 1, "p": 0.123456}]}


def _library_before_the_packing(settings: Settings, policies: list[str | None]) -> Engine:
    upgrade_to_head(settings)
    command.downgrade(alembic_config(settings), "0054_note_ids")
    engine = get_engine(settings)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO analysis_runs "
                "(tier, status, multipv, priority, maia, maia_only, attempts, created_at) "
                "VALUES ('quick', 'done', 1, 0, 1, 0, 1, '2026-12-01 12:00:00')"
            )
        )
        connection.execute(
            text("INSERT INTO move_evals (run_id, ply, maia_policy) VALUES (1, :ply, :policy)"),
            [{"ply": ply, "policy": policy} for ply, policy in enumerate(policies)],
        )
    return engine


def _policies(engine: Engine) -> list[Any]:
    with Session(engine) as session:
        return list(session.scalars(select(MoveEval.maia_policy).order_by(MoveEval.ply)))


def _stored_as(engine: Engine) -> list[str]:
    with engine.connect() as connection:
        return list(
            connection.execute(
                text("SELECT typeof(maia_policy) FROM move_evals ORDER BY ply")
            ).scalars()
        )


def test_the_predictions_are_packed_and_none_is_lost(settings: Settings) -> None:
    engine = _library_before_the_packing(
        settings, [json.dumps(MAIA_POLICY), None, json.dumps(ODD_POLICY), "null"]
    )

    upgrade_to_head(settings)

    assert _stored_as(engine) == ["blob", "null", "blob", "null"]
    assert _policies(engine) == [MAIA_POLICY, None, ODD_POLICY, None]

    command.downgrade(alembic_config(settings), "0054_note_ids")

    with engine.connect() as connection:
        back = list(
            connection.execute(text("SELECT maia_policy FROM move_evals ORDER BY ply")).scalars()
        )
    assert back == [json.dumps(MAIA_POLICY), None, json.dumps(ODD_POLICY), None]


def test_packing_gives_the_space_back(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    engine = _library_before_the_packing(settings, [json.dumps(MAIA_POLICY)] * 4000)
    with engine.connect() as connection:
        connection.execute(text("PRAGMA wal_checkpoint(TRUNCATE)")).all()
    before = settings.database_path.stat().st_size

    upgrade_to_head(settings)

    assert settings.database_path.stat().st_size < before - 700_000
    assert "database: done:" in capsys.readouterr().err


def test_packing_cut_off_halfway_goes_on_at_the_next_start(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine = _library_before_the_packing(settings, [json.dumps(MAIA_POLICY)] * 5)
    script = ScriptDirectory.from_config(alembic_config(settings))
    monkeypatch.setattr(ScriptDirectory, "from_config", lambda _config: script)
    migration = script.get_revision("0055_packed_maia_policy").module
    monkeypatch.setattr(migration, "BATCH", 2)
    calls = iter(range(3))

    def killed_at_the_fourth(policy: Any) -> bytes:
        if next(calls, None) is None:
            raise KeyboardInterrupt
        return pack(policy)

    monkeypatch.setattr(migration, "pack", killed_at_the_fourth)
    with pytest.raises(KeyboardInterrupt):
        upgrade_to_head(settings)
    assert _stored_as(engine) == ["blob", "blob", "text", "text", "text"]

    monkeypatch.setattr(migration, "pack", pack)
    upgrade_to_head(settings)

    assert _policies(engine) == [MAIA_POLICY] * 5


@pytest.mark.parametrize("problem", ["no room", "full"])
def test_a_library_that_cannot_be_shrunk_still_starts(
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    problem: str,
) -> None:
    engine = _library_before_the_packing(settings, [json.dumps(MAIA_POLICY)])
    if problem == "no room":
        no_room = SimpleNamespace(free=1)
        monkeypatch.setattr("backend.db.compact.shutil.disk_usage", lambda _: no_room)
    else:

        def full(_connection: Any) -> None:
            raise sqlite3.OperationalError("database or disk is full")

        monkeypatch.setattr("backend.db.compact.compact", full)

    upgrade_to_head(settings)

    assert _policies(engine) == [MAIA_POLICY]
    assert "blunderbase db compact" in capsys.readouterr().err
    with engine.connect() as connection:
        assert MigrationContext.configure(connection).get_current_revision() == head_revision()


def test_a_fresh_installation_has_nothing_to_say_about_packing(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    upgrade_to_head(settings)

    assert capsys.readouterr().err == ""
