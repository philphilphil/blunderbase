"""the AI assistant becomes a switch, on for an installation in use

Settings › Features turns the optional parts of Blunderbase on and off, and a fresh
installation starts with them off (`services.app_settings`). An installation that existed
before the switch did had `/mcp` open and the live board in its rail, which the web app
now shows only while the assistant is on; switching that off under an owner on upgrade
would take away a screen and a connected assistant they never asked to lose. So this
writes `assistant_enabled` as 1 where the
database is **in use**: it holds an account, a game, or an MCP key. A database with none of
those — a fresh one, the demo's empty target before it is seeded, one that was set up and
never imported into — has nothing to lose and keeps the new defaults.

A row the owner already wrote is left alone (`INSERT OR IGNORE`), and
`correspondence_enabled` is not touched: it was a switch before this, and keeps whatever
the owner made it. No schema changes, so nothing is rebuilt.

Going down deletes the row; the code before this never reads it.

Revision ID: 0037_feature_switches
Revises: 0036_engine_display_name
Create Date: 2026-12-08 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0037_feature_switches"
down_revision = "0036_engine_display_name"
branch_labels = None
depends_on = None

# Spelled out rather than imported from `services.app_settings`: a migration is a record
# of what happened at this revision, and must not move when the service renames a key.
SWITCHES = ("assistant_enabled",)
# What "in use" means: anything the owner made. One row in any of these is enough.
IN_USE_TABLES = ("accounts", "games", "mcp_keys")


def upgrade() -> None:
    connection = op.get_bind()
    if not _in_use(connection):
        return
    for key in SWITCHES:
        connection.execute(
            sa.text(
                "INSERT OR IGNORE INTO app_settings (key, value, updated_at) "
                "VALUES (:key, '1', CURRENT_TIMESTAMP)"
            ),
            {"key": key},
        )


def downgrade() -> None:
    connection = op.get_bind()
    connection.execute(
        sa.text("DELETE FROM app_settings WHERE key = 'assistant_enabled'")
    )


def _in_use(connection: sa.Connection) -> bool:
    return any(
        connection.execute(sa.text(f"SELECT 1 FROM {table} LIMIT 1")).first() is not None
        for table in IN_USE_TABLES
    )
