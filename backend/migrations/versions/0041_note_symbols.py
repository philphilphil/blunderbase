"""a note carries symbols and what was drawn on the board

`notes.symbols` is the signs a person put on the move (`!`, `⩲`, one of their own) and
`notes.shapes` the arrows and circles they drew, both JSON lists. Every note there is starts
with neither.

**Plain `ALTER TABLE`, never a batch.** The full-text index over `notes` hangs off three
triggers on that table (`backend/db/fts.py`), and a batch that recreates it drops them with
the old copy: search would go on answering from an index nothing updates any more. SQLite
adds a column with a constant default, and drops one no index or trigger names, in place.

Going down forgets the symbols and drawings. A note that was nothing else stays, with the
empty text it always had: which notes to delete is not a migration's decision.

Revision ID: 0041_note_symbols
Revises: 0040_refold_error_kinds
Create Date: 2026-12-27 12:00:00.000000

"""

from __future__ import annotations

from alembic import op

revision = "0041_note_symbols"
down_revision = "0040_refold_error_kinds"
branch_labels = None
depends_on = None

COLUMNS = ("symbols", "shapes")


def upgrade() -> None:
    for column in COLUMNS:
        op.execute(f"ALTER TABLE notes ADD COLUMN {column} JSON DEFAULT '[]' NOT NULL")


def downgrade() -> None:
    for column in reversed(COLUMNS):
        op.execute(f"ALTER TABLE notes DROP COLUMN {column}")
