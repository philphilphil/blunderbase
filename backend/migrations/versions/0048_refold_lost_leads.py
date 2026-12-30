"""every game is folded again: a win thrown away completely is a missed chance

The kind rule (`services.error_kinds`) called a lost lead `missed` only while the position was
still at least even, so the worst of them were folded as `positional`. A fold names its run
and not the rule that wrote it, so the ones there are would keep the old answer: all of them
are cleared, as 0040 did, and the sweep the server runs at boot (or `blunderbase db
rebuild-stats`) folds the library again.

Nothing to undo on the way down: the folds hold the same keys either way.

Revision ID: 0048_refold_lost_leads
Revises: 0047_collection_removals
Create Date: 2026-12-30 14:00:00.000000

"""

from __future__ import annotations

from alembic import op

revision = "0048_refold_lost_leads"
down_revision = "0047_collection_removals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE games SET stat_summary = NULL, stat_owner_moves = NULL, "
        "stat_blunders = NULL, stat_hung = NULL, stat_worst_win_loss = NULL"
    )


def downgrade() -> None:
    pass
