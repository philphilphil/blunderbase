"""a note written from the Board keeps the Board

The Board is one board in memory and is replaced by the next thing put on it. A note saved
from it kept the position and the line that led there, and the side lines were lost. `board`
is the whole of it (`services.live_tree.MoveTree.dump`), so the note can put it back.

NULL on every note there is and on every one written anywhere else. A plain `ADD COLUMN`, so
`notes` and the search index hanging off it are not rebuilt.

Revision ID: 0052_note_board
Revises: 0051_game_best_win
Create Date: 2026-12-30 23:30:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0052_note_board"
down_revision = "0051_game_best_win"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notes", sa.Column("board", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("notes", "board")
