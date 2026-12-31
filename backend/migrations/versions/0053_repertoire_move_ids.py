"""repertoire move ids are never reused

`repertoire_moves` is rebuilt with AUTOINCREMENT, as 0042 did for `runners`. SQLite otherwise
hands the id of the newest move, once deleted, to the next one added. The Repertoire page and
the assistant both delete by id, so one that still held the old id deleted the new move, and
everything prepared after it.

The rebuild keeps every id; the foreign keys are off during migrations (`env.py`).

Revision ID: 0053_repertoire_move_ids
Revises: 0052_note_board
Create Date: 2026-12-31 12:00:00.000000

"""

from __future__ import annotations

from alembic import op

revision = "0053_repertoire_move_ids"
down_revision = "0052_note_board"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table(
        "repertoire_moves", recreate="always", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        pass


def downgrade() -> None:
    with op.batch_alter_table(
        "repertoire_moves", recreate="always", table_kwargs={"sqlite_autoincrement": False}
    ) as batch_op:
        pass
