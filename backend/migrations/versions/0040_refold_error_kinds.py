"""every game is folded again: a finished trade is no longer a hung piece

The kind rule (`services.error_kinds`) measured a loss from the board before the opponent's
last move, which halfway through a trade is a piece too many, so a chance missed right after
an even trade was folded as `hung`. A fold names its run and not the rule that wrote it, so
the ones there are would keep the old answer: all of them are cleared, and the sweep the
server runs at boot (or `blunderbase db rebuild-stats`) folds the library again.

Nothing to undo on the way down: the folds hold the same keys either way.

Revision ID: 0040_refold_error_kinds
Revises: 0039_error_kinds
Create Date: 2026-12-23 18:00:00.000000

"""

from __future__ import annotations

from alembic import op

revision = "0040_refold_error_kinds"
down_revision = "0039_error_kinds"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE games SET stat_summary = NULL, stat_owner_moves = NULL, "
        "stat_blunders = NULL, stat_hung = NULL, stat_worst_win_loss = NULL"
    )


def downgrade() -> None:
    pass
