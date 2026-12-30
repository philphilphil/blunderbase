"""a runner's own limit is kept

What a runner takes at once is set in the app, and its `runner.yaml` may hold it to less.
The lower of the two counted, but only the gateway knew which it was: the page, the queue and
`blunderbase runners list` all showed the app's number. The limit a runner names when it
connects is kept here, so every reader works out the same number.

Null is a runner that names no limit. Existing rows start there and are filled when the
runner next connects, which the restart that runs this migration brings about.

Revision ID: 0046_runner_reported_slots
Revises: 0045_run_and_search_ids
Create Date: 2026-12-30 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0046_runner_reported_slots"
down_revision = "0045_run_and_search_ids"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("runners", schema=None) as batch_op:
        batch_op.add_column(sa.Column("reported_slots", sa.Integer(), nullable=True))


def downgrade() -> None:
    # Dropping a column rebuilds the table, and the rebuild must not lose what 0042 added.
    with op.batch_alter_table(
        "runners", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        batch_op.drop_column("reported_slots")
