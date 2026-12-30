"""run and search ids are never reused, and the games of a sync are found by index

`analysis_runs` and `correspondence_searches` are rebuilt with AUTOINCREMENT, as 0043 did for
`engines`. Deleting a game deletes both, while the engine working on it needs a moment to hear
of it. SQLite hands the id of the newest row, once deleted, to the next one added, so what
that engine still had to write landed on the run or the search of another game.

The rebuild keeps every id; the foreign keys are off during migrations (`env.py`). It would
flatten the mixed directions of the claim index, so that one is dropped first and made again
by hand, as in 0028.

`games.import_job_id` gets an index. SQLite looks for the games of every import job it
deletes, and without one that is a walk through the whole library per job: half a minute for
a reset of the synced games after a year of syncing every 30 minutes.

Revision ID: 0045_run_and_search_ids
Revises: 0044_saved_filters
Create Date: 2026-12-30 14:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0045_run_and_search_ids"
down_revision = "0044_saved_filters"
branch_labels = None
depends_on = None

CLAIM_INDEX = "ix_analysis_runs_status_priority_created_at"
JOB_INDEX = "ix_games_import_job_id"


def upgrade() -> None:
    _rebuild(autoincrement=True)
    op.create_index(JOB_INDEX, "games", ["import_job_id"])


def downgrade() -> None:
    op.drop_index(JOB_INDEX, table_name="games")
    _rebuild(autoincrement=False)


def _rebuild(*, autoincrement: bool) -> None:
    op.drop_index(CLAIM_INDEX, table_name="analysis_runs")
    for table in ("analysis_runs", "correspondence_searches"):
        with op.batch_alter_table(
            table, recreate="always", table_kwargs={"sqlite_autoincrement": autoincrement}
        ) as batch_op:
            pass
    op.execute(
        sa.text(
            f"CREATE INDEX {CLAIM_INDEX} "
            "ON analysis_runs (status, priority DESC, created_at ASC, id ASC)"
        )
    )
