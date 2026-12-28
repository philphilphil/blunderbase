"""engine ids are never reused

`engines` is rebuilt with AUTOINCREMENT, as 0042 did for `runners`. SQLite otherwise hands the
id of the newest engine, once deleted, to the next one added. An advertisement still being
checked while its runner is revoked would then write that machine's path onto a new engine of
this host, and the path of an engine on this host is a command this host runs.

The rebuild keeps every id; the foreign keys are off during migrations (`env.py`).

Revision ID: 0043_engine_ids
Revises: 0042_runner_ids
Create Date: 2026-12-28 13:00:00.000000

"""

from __future__ import annotations

from alembic import op

revision = "0043_engine_ids"
down_revision = "0042_runner_ids"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table(
        "engines", recreate="always", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        pass


def downgrade() -> None:
    with op.batch_alter_table(
        "engines", recreate="always", table_kwargs={"sqlite_autoincrement": False}
    ) as batch_op:
        pass
