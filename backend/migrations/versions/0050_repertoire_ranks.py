"""one main move per position in a repertoire, however many move orders reach it

The moves that answer a position used to be ranked per branch, so a position prepared under two
move orders could hold two moves of rank 0. They are ranked per position now, and everything
that writes one keeps it so. This numbers what was written before, by the same rule as
`services.repertoire._apply_ranks`: the order the moves are read in stays, and the copies of
one move share a number.

Revision ID: 0050_repertoire_ranks
Revises: 0049_search_threads_hash
Create Date: 2026-12-30 22:00:00.000000

"""

from __future__ import annotations

from collections import defaultdict

import sqlalchemy as sa
from alembic import op

revision = "0050_repertoire_ranks"
down_revision = "0049_search_threads_hash"
branch_labels = None
depends_on = None

# The start position, which a move without a parent is played from.
START_EPD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"


def upgrade() -> None:
    connection = op.get_bind()
    rows = connection.execute(
        sa.text(
            "SELECT move.id, move.color, COALESCE(parent.epd, :start) AS position, "
            "move.move_uci, move.rank FROM repertoire_moves AS move "
            "LEFT JOIN repertoire_moves AS parent ON parent.id = move.parent_id "
            "ORDER BY move.rank, move.id"
        ),
        {"start": START_EPD},
    ).all()
    ranks: dict[tuple[str, str], dict[str, int]] = defaultdict(dict)
    for row in rows:
        moves = ranks[row.color, row.position]
        rank = moves.setdefault(row.move_uci, len(moves))
        if rank != row.rank:
            connection.execute(
                sa.text("UPDATE repertoire_moves SET rank = :rank WHERE id = :id"),
                {"rank": rank, "id": row.id},
            )


def downgrade() -> None:
    """Nothing to undo: a rank per position is a valid order in every branch too."""
