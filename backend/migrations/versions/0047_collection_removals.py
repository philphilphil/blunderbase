"""games taken out of a collection by hand

A collection's rule is asked about a game again when its side or its opening becomes known
after the import. `collection_removals` is what keeps that second answer from bringing back a
game the owner took out.

It starts empty: a removal made before this was written down nowhere, and a game that merely
never matched looks the same. So a correspondence game still under way that was taken out
before this joins again at its next move, if a rule that names its opening covers it.

`rule_reaches_back` says that the owner has run a rule over the games already there, so it
covers those as well as the ones that arrived after it. For a rule run before this, its
members tell: only that puts a game in by rule, after the rule took its form, that had been
imported before.

Revision ID: 0047_collection_removals
Revises: 0046_runner_reported_slots
Create Date: 2026-12-30 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0047_collection_removals"
down_revision = "0046_runner_reported_slots"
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
    # Not in a batch: that would rebuild the table for this default. A rebuild loses the
    # AUTOINCREMENT 0034 gave it, and even with it passed along starts counting from the
    # highest id left, so the id of a collection deleted before this would be handed out again.
    op.add_column(
        "collections",
        sa.Column("rule_reaches_back", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.execute(
        """
        UPDATE collections SET rule_reaches_back = 1
        WHERE rule IS NOT NULL AND EXISTS (
            SELECT 1 FROM game_collections AS member JOIN games ON games.id = member.game_id
            WHERE member.collection_id = collections.id
              AND member.added_by = 'rule'
              AND member.added_at >= collections.rule_set_at
              AND games.imported_at < collections.rule_set_at
        )
        """
    )


def downgrade() -> None:
    # Dropping a column rebuilds the table, and the rebuild must not lose what 0034 added.
    with op.batch_alter_table(
        "collections", schema=None, table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        batch_op.drop_column("rule_reaches_back")
    op.drop_table("collection_removals")
