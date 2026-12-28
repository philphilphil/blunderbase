"""runner ids are never reused

`runners` is rebuilt with AUTOINCREMENT. SQLite otherwise hands the id of the newest runner,
once deleted, to the next one registered, and the gateway knows an open link by that id: a
revoked runner still connected would be taken for the runner registered after it.

The rebuild keeps every id, the way 0034 rebuilt `collections`; the foreign keys are off
during migrations (`env.py`).

Revision ID: 0042_runner_ids
Revises: 0041_note_symbols
Create Date: 2026-12-28 12:00:00.000000

"""

from __future__ import annotations

from alembic import op

revision = "0042_runner_ids"
down_revision = "0041_note_symbols"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table(
        "runners", recreate="always", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        pass


def downgrade() -> None:
    with op.batch_alter_table(
        "runners", recreate="always", table_kwargs={"sqlite_autoincrement": False}
    ) as batch_op:
        pass
