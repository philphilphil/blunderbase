"""games taken out of a collection by hand

A collection's rule is asked about a game again when its side or its opening becomes known
after the import. `collection_removals` is what keeps that second answer from bringing back a
game the owner took out.

It starts empty: a removal made before this was written down nowhere, and a game that merely
never matched looks the same. Those games are safe all the same unless their opening leaves
the rule and comes back, because only a change of answer moves a game.

Revision ID: 0045_collection_removals
Revises: 0044_saved_filters
Create Date: 2026-12-30 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0045_collection_removals"
down_revision = "0044_saved_filters"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "collection_removals",
        sa.Column("game_id", sa.Integer(), nullable=False),
        sa.Column("collection_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["game_id"], ["games.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["collection_id"], ["collections.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("game_id", "collection_id"),
    )


def downgrade() -> None:
    op.drop_table("collection_removals")
