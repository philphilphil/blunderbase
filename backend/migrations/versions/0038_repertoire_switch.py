"""the repertoire becomes a switch, on for an owner who already keeps one

Settings › Features gains a third switch, `repertoire_enabled`, off on a fresh installation
(`services.app_settings`): most owners keep their openings in an app that drills them, and
are not shown a second place to put them. Before this the repertoire page was always there
at `/repertoire`, so an owner who built a repertoire on it would lose the page on upgrade
if the switch simply started off. This writes the switch as 1 where the
`repertoire_moves` table holds at least one row — someone has used it — and leaves every
other database with the default.

A row the owner already wrote is left alone (`INSERT OR IGNORE`), and the other switches
are not touched. No schema changes, so nothing is rebuilt.

Going down deletes the row; the code before this never reads it.

Revision ID: 0038_repertoire_switch
Revises: 0037_feature_switches
Create Date: 2026-12-09 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0038_repertoire_switch"
down_revision = "0037_feature_switches"
branch_labels = None
depends_on = None

# Spelled out rather than imported from `services.app_settings`, as in 0037: a migration is
# a record of what happened at this revision, and must not move when the service renames
# a key or a table.
SWITCH = "repertoire_enabled"
IN_USE_TABLE = "repertoire_moves"


def upgrade() -> None:
    connection = op.get_bind()
    if connection.execute(sa.text(f"SELECT 1 FROM {IN_USE_TABLE} LIMIT 1")).first() is None:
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
