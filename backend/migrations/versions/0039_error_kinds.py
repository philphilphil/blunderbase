"""every game's stat fold says what kind of mistake each mistake was

The fold gains the kinds (`services.error_kinds`: hung, tactic, missed, positional): how
many of the owner's mistakes and blunders were of each, the kind of each worst moment and
the worst blunder of each kind. `games.stat_hung` is the one of those numbers the rating
trend reads, as a column beside `stat_blunders`.

The kinds are read off the lines a run already stored, so nothing is analysed again, but no
fold written before this carries them and every reader now expects them. All of them are
cleared, and the sweep the server runs at boot (or `blunderbase db rebuild-stats`) folds the
library again. Until it has, Stats is answered from the evals: slower, with the same numbers.

The downgrade drops the column. The folds stay: what they gained is keys the code before
this never looks at.

Revision ID: 0039_error_kinds
Revises: 0038_repertoire_switch
Create Date: 2026-12-22 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0039_error_kinds"
down_revision = "0038_repertoire_switch"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("games", schema=None) as batch_op:
        batch_op.add_column(sa.Column("stat_hung", sa.Integer(), nullable=True))
    op.execute(
        "UPDATE games SET stat_summary = NULL, stat_owner_moves = NULL, "
        "stat_blunders = NULL, stat_worst_win_loss = NULL"
    )


def downgrade() -> None:
    with op.batch_alter_table("games", schema=None) as batch_op:
        batch_op.drop_column("stat_hung")
