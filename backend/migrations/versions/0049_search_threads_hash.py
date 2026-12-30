"""a search keeps the threads and the hash it was started with

A correspondence search runs for days and wants more of the machine than the import pass, but
Threads and Hash were the engine row's alone, so the way to give a search more was to add the
same binary a second time. The two numbers of one search are kept on its row now, because a
search is started again after a restart and has to come back with them.

Null is the engine's own value, which is what every search from before this ran with.

Revision ID: 0049_search_threads_hash
Revises: 0048_refold_lost_leads
Create Date: 2026-12-30 18:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0049_search_threads_hash"
down_revision = "0048_refold_lost_leads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("correspondence_searches", schema=None) as batch_op:
        batch_op.add_column(sa.Column("threads", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("hash_mb", sa.Integer(), nullable=True))


def downgrade() -> None:
    # Dropping a column rebuilds the table, and the rebuild must not lose what 0045 added.
    with op.batch_alter_table(
        "correspondence_searches", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        batch_op.drop_column("hash_mb")
        batch_op.drop_column("threads")
