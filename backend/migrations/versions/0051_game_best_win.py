"""a game keeps the best win percentage the owner had in it

Stats says how many of the games the owner was winning they went on to win, and "was winning"
is the highest `win_before` over the owner's own moves in the game's primary run. That is one
number a game, so it stands beside the other folded ones (`games.stat_*`) and a year of games
is still a read of game rows.

Filled here from the runs the folds already name, rather than by clearing the folds as 0048
did: nothing else in them has changed, and until a library is folded again every number on
the page is a scan. A game with no fold is left alone; the sweep that folds it fills this too.
The column is a plain `ADD COLUMN`, so `games` is not rebuilt in either direction.

Revision ID: 0051_game_best_win
Revises: 0050_repertoire_ranks
Create Date: 2026-12-30 22:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0051_game_best_win"
down_revision = "0050_repertoire_ranks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("games", sa.Column("stat_best_win", sa.Float(), nullable=True))
    # Whose move a ply is, as `services.games.owner_move_condition` says it.
    op.execute(
        """
        UPDATE games SET stat_best_win = (
            SELECT MAX(move_evals.win_before) FROM move_evals
            WHERE move_evals.run_id = json_extract(games.stat_summary, '$.run_id')
              AND (move_evals.ply + games.ply_offset) % 2
                  = CASE games.owner_color WHEN 'white' THEN 0 ELSE 1 END
        )
        WHERE stat_summary IS NOT NULL AND owner_color IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_column("games", "stat_best_win")
