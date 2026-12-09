"""Settings › Features: what each switch starts as, what an upgrade does to it, and what
the server refuses while one is off.

The web app does the hiding (the rail, the palette, the routes); what is checked here is
the part a browser cannot get round — `/mcp` and the minting of its keys — plus the two
facts that make the switches safe to ship: a fresh installation starts with them off, and
an installation that was already in use keeps everything it had.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.migrate import alembic_config, upgrade_to_head
from backend.db.models import AppSetting
from backend.db.session import get_sessionmaker, session_scope
from backend.services import app_settings
from backend.services import mcp_keys as mcp_keys_service
from backend.services.demo import create_demo_database
from tests.conftest import API_BASE_URL, assistant_on_for, running_app
from tests.test_demo import _analyzed_source
from tests.test_mcp_http import INITIALIZE, MCP_HEADERS

# The revision before the switches existed, named rather than counted from the head (see
# `test_app_settings`'s migration test for why).
BEFORE = "0036_engine_display_name"


def _rows(settings: Settings) -> dict[str, object]:
    with get_sessionmaker(settings)() as session:
        return {
            row.key: row.value
            for row in session.query(AppSetting).filter(
                AppSetting.key.in_(
                    (
                        "live_enabled",
                        app_settings.ASSISTANT_ENABLED,
                        app_settings.CORRESPONDENCE_ENABLED,
                    )
                )
            )
        }


# --- the defaults -----------------------------------------------------------


def test_a_fresh_installation_starts_with_every_optional_feature_off(session: Session) -> None:
    assert app_settings.get_assistant_enabled(session) is False
    assert app_settings.get_correspondence_enabled(session) is False


def test_the_switches_round_trip_through_the_settings_endpoint(settings: Settings) -> None:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        before = client.get("/settings").json()
        # The board has no switch of its own: it is always there, and its assistant panels
        # follow the assistant's.
        assert "live_enabled" not in before
        assert before["assistant_enabled"] is None

        saved = client.put("/settings", json={"assistant_enabled": 7}).json()

    # Clamped like every flag: 7 is on, not a refusal.
    assert saved["assistant_enabled"] == 1


# --- the migration ----------------------------------------------------------


def test_the_migration_leaves_a_fresh_database_with_the_switches_off(settings: Settings) -> None:
    upgrade_to_head(settings)

    assert _rows(settings) == {}


@pytest.mark.parametrize(
    "made",
    [
        "INSERT INTO accounts (platform, username, is_owner, created_at) "
        "VALUES ('lichess', 'someone', 1, '2026-01-01 00:00:00')",
        "INSERT INTO mcp_keys (name, key_hash, created_at) "
        "VALUES ('laptop', 'abc', '2026-01-01 00:00:00')",
    ],
    ids=["an account", "an mcp key"],
)
def test_the_migration_switches_the_assistant_on_for_a_database_in_use(
    settings: Settings, made: str
) -> None:
    """An upgrade takes nothing away: `/mcp` and the board panels it drives were there before."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, BEFORE)
    with get_sessionmaker(settings)() as session:
        session.execute(text(made))
        session.commit()

    command.upgrade(config, "head")

    assert _rows(settings) == {app_settings.ASSISTANT_ENABLED: 1}


def test_the_migration_keeps_what_the_owner_already_chose(settings: Settings) -> None:
    """Correspondence is not touched, and a row already written is not overwritten."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, BEFORE)
    with get_sessionmaker(settings)() as session:
        session.execute(
            text(
                "INSERT INTO accounts (platform, username, is_owner, created_at) "
                "VALUES ('lichess', 'someone', 1, '2026-01-01 00:00:00')"
            )
        )
        session.execute(
            text(
                "INSERT INTO app_settings (key, value, updated_at) VALUES "
                "('correspondence_enabled', '0', '2026-01-01 00:00:00'), "
                "('assistant_enabled', '0', '2026-01-01 00:00:00')"
            )
        )
        session.commit()

    command.upgrade(config, "head")

    assert _rows(settings) == {
        app_settings.CORRESPONDENCE_ENABLED: 0,
        app_settings.ASSISTANT_ENABLED: 0,
    }


def test_the_migration_goes_down_and_up_again(settings: Settings) -> None:
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        session.execute(
            text(
                "INSERT INTO mcp_keys (name, key_hash, created_at) "
                "VALUES ('laptop', 'abc', '2026-01-01 00:00:00')"
            )
        )
        session.commit()
    config = alembic_config(settings)
    command.downgrade(config, BEFORE)
    assert _rows(settings) == {}

    command.upgrade(config, "head")
    assert _rows(settings)[app_settings.ASSISTANT_ENABLED] == 1


# --- the assistant ----------------------------------------------------------


def test_mcp_refuses_a_minted_key_while_the_assistant_is_off_and_opens_without_a_restart(
    settings: Settings,
) -> None:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        assert client.put("/settings", json={"assistant_enabled": 1}).status_code == 200
        token = client.post("/mcp-keys", json={"name": "laptop"}).json()["token"]
        assert client.put("/settings", json={"assistant_enabled": 0}).status_code == 200
        authorized = {**MCP_HEADERS, "authorization": f"Bearer {token}"}

        off = client.post("/mcp", json=INITIALIZE, headers=authorized)
        assert off.status_code == 403
        assert off.json()["error"] == "assistant_disabled"
        assert "serverInfo" not in off.text
        # A wrong key learns nothing about the switch: it is the plain 401 as ever.
        stranger = client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": "Bearer nope"}
        )
        assert stranger.status_code == 401

        assert client.put("/settings", json={"assistant_enabled": 1}).status_code == 200
        on = client.post("/mcp", json=INITIALIZE, headers=authorized)
        assert on.status_code == 200, on.text
        assert '"blunderbase"' in on.text

        assert client.put("/settings", json={"assistant_enabled": 0}).status_code == 200
        assert client.post("/mcp", json=INITIALIZE, headers=authorized).status_code == 403


def test_no_key_is_minted_while_the_assistant_is_off(settings: Settings) -> None:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        refused = client.post("/mcp-keys", json={"name": "laptop"})
        assert refused.status_code == 409
        assert refused.json()["error"] == "assistant_disabled"
        # The keys already there stay listed, so they can still be revoked.
        assert client.get("/mcp-keys").json() == []

        assistant_on_for(settings)
        assert client.post("/mcp-keys", json={"name": "laptop"}).status_code == 201


def test_the_service_refuses_to_mint_while_the_assistant_is_off(session: Session) -> None:
    with pytest.raises(mcp_keys_service.AssistantDisabledError, match="Settings › Features"):
        mcp_keys_service.create_key(session, "laptop")


# --- the board ---------------------------------------------------------------


def test_the_live_import_keeps_running_with_the_assistant_off(settings: Settings) -> None:
    """The assistant's panels on the Board follow its switch in the web app; the Lichess
    live *import* is import, and a finished game is still synced a moment after it ends."""
    settings.analysis_workers = False
    with TestClient(create_app(settings), base_url=API_BASE_URL) as client:
        with get_sessionmaker(settings)() as session:
            assert app_settings.get_assistant_enabled(session) is False
        assert client.app.state.lichess_live is not None
        assert client.app.state.lichess_live.running


def test_the_demo_has_no_assistant_and_so_no_assistant_panels_on_the_board(
    settings: Settings, fixtures_dir: Path, tmp_path: Path
) -> None:
    _analyzed_source(settings, fixtures_dir / "query_games.pgn")
    output = tmp_path / "showcase.db"

    create_demo_database(settings.database_path, output, game_count=1, as_of=date(2026, 8, 29))

    demo_settings = Settings(
        root=tmp_path, data_dir=tmp_path, BLUNDERBASE_DB_PATH=output, analysis_workers=False
    )
    with session_scope(demo_settings) as session:
        assert app_settings.get_assistant_enabled(session) is False


# --- the repertoire ----------------------------------------------------------

# The revision before the repertoire had a switch.
BEFORE_REPERTOIRE = "0037_feature_switches"
A_REPERTOIRE_MOVE = (
    "INSERT INTO repertoire_moves (color, parent_id, move_uci, move_san, epd, comment, rank, "
    "created_at, updated_at) VALUES ('white', NULL, 'e2e4', 'e4', "
    "'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -', '', 0, "
    "'2026-01-01 00:00:00', '2026-01-01 00:00:00')"
)


def _repertoire_row(settings: Settings) -> object | None:
    with get_sessionmaker(settings)() as session:
        row = session.get(AppSetting, app_settings.REPERTOIRE_ENABLED)
        return None if row is None else row.value


def _before_the_repertoire_switch(settings: Settings, *statements: str) -> None:
    """A database at the revision before the switch, holding what `statements` write."""
    upgrade_to_head(settings)
    command.downgrade(alembic_config(settings), BEFORE_REPERTOIRE)
    with get_sessionmaker(settings)() as session:
        for statement in statements:
            session.execute(text(statement))
        session.commit()


def test_a_fresh_installation_starts_with_the_repertoire_off(session: Session) -> None:
    assert app_settings.get_repertoire_enabled(session) is False


def test_the_migration_leaves_the_repertoire_off_without_a_repertoire(settings: Settings) -> None:
    # In use otherwise — an account — but nobody ever added a repertoire move.
    _before_the_repertoire_switch(
        settings,
        "INSERT INTO accounts (platform, username, is_owner, created_at) "
        "VALUES ('lichess', 'someone', 1, '2026-01-01 00:00:00')",
    )

    command.upgrade(alembic_config(settings), "head")

    assert _repertoire_row(settings) is None


def test_the_migration_switches_the_repertoire_on_for_an_owner_who_keeps_one(
    settings: Settings,
) -> None:
    """An upgrade takes nothing away: the page and the tree on it were there before."""
    _before_the_repertoire_switch(settings, A_REPERTOIRE_MOVE)

    command.upgrade(alembic_config(settings), "head")

    assert _repertoire_row(settings) == 1


def test_the_migration_keeps_a_repertoire_switch_the_owner_already_wrote(
    settings: Settings,
) -> None:
    _before_the_repertoire_switch(
        settings,
        A_REPERTOIRE_MOVE,
        "INSERT INTO app_settings (key, value, updated_at) "
        "VALUES ('repertoire_enabled', '0', '2026-01-01 00:00:00')",
    )

    command.upgrade(alembic_config(settings), "head")

    assert _repertoire_row(settings) == 0


def test_the_repertoire_migration_goes_down_and_up_again(settings: Settings) -> None:
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        session.execute(text(A_REPERTOIRE_MOVE))
        session.commit()
    config = alembic_config(settings)
    command.downgrade(config, BEFORE_REPERTOIRE)
    assert _repertoire_row(settings) is None

    command.upgrade(config, "head")
    assert _repertoire_row(settings) == 1
