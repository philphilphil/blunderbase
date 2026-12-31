"""note ids are never reused

`notes` is rebuilt with AUTOINCREMENT, as 0053 did for `repertoire_moves`. SQLite otherwise
hands the id of the newest note, once deleted, to the next one written. The assistant rewrites
notes by id (`update_note`), so one that still held the old id replaced the owner's new text.

The rebuild keeps every id. It drops the triggers that keep the full-text index, which hang off
the old table, so the index is taken away first and built again from the notes afterwards.

Revision ID: 0054_note_ids
Revises: 0053_repertoire_move_ids
Create Date: 2026-12-31 13:00:00.000000

"""

from __future__ import annotations

from alembic import op

from backend.db import fts

revision = "0054_note_ids"
down_revision = "0053_repertoire_move_ids"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _rebuild(autoincrement=True)


def downgrade() -> None:
    _rebuild(autoincrement=False)


def _rebuild(*, autoincrement: bool) -> None:
    fts.drop_notes_fts(op.get_bind())
    with op.batch_alter_table(
        "notes", recreate="always", table_kwargs={"sqlite_autoincrement": autoincrement}
    ):
        pass
    fts.create_notes_fts(op.get_bind())
