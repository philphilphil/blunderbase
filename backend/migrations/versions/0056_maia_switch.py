"""Maia becomes a switch, on for an owner who already uses it

Settings › Features gains `maia_enabled`, off on a fresh installation
(`services.app_settings`): the human-move model needs an engine most owners do not have, and
its columns are one more thing to understand on a first run. Before this Maia was there as
soon as an engine was, so an owner who uses it would lose its predictions, its passes and its
MCP tools on upgrade if the switch simply started off. This writes the switch as 1 where a
Maia engine is registered or a prediction is stored, and leaves every other database with the
default.

A row the owner already wrote is left alone (`INSERT OR IGNORE`), and the other switches are
not touched. No schema changes, so nothing is rebuilt.

Going down deletes the row; the code before this never reads it.

Revision ID: 0056_maia_switch
Revises: 0055_packed_maia_policy
Create Date: 2026-12-31 18:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0056_maia_switch"
down_revision = "0055_packed_maia_policy"
branch_labels = None
depends_on = None

# Spelled out rather than imported from `services.app_settings`, as in 0037: a migration is
# a record of what happened at this revision, and must not move when the service renames
# a key or a table.
SWITCH = "maia_enabled"
IN_USE = (
    "SELECT 1 FROM engines WHERE kind = 'maia' LIMIT 1",
    "SELECT 1 FROM move_evals WHERE maia_policy IS NOT NULL LIMIT 1",
)


def upgrade() -> None:
    connection = op.get_bind()
    if not any(connection.execute(sa.text(query)).first() is not None for query in IN_USE):
        return
    connection.execute(
        sa.text(
            "INSERT OR IGNORE INTO app_settings (key, value, updated_at) "
            "VALUES (:key, '1', CURRENT_TIMESTAMP)"
        ),
        {"key": SWITCH},
    )


def downgrade() -> None:
    connection = op.get_bind()
    connection.execute(sa.text("DELETE FROM app_settings WHERE key = :key"), {"key": SWITCH})
