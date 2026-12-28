"""saved filters live in the database

They were kept in each browser's `localStorage`, beside two the frontend had built in. The two
are written here, once, as rows like any other: a library whose owner deletes one never gets
it back, because no later start runs this again.

`filters` is unique as text, so the two are written in the form the service stores
(`services.saved_filters.normalize_filters`): its key order, and the JSON column's own
spelling.

Revision ID: 0044_saved_filters
Revises: 0043_engine_ids
Create Date: 2026-12-28 18:00:00.000000

"""

from __future__ import annotations

from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision = "0044_saved_filters"
down_revision = "0043_engine_ids"
branch_labels = None
depends_on = None

FIRST = (
    ("Losses as black", {"color": "black", "outcome": "loss"}),
    ("Blunders", {"has_blunders": True}),
)


def upgrade() -> None:
    table = op.create_table(
        "saved_filters",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("filters", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_saved_filters")),
        sa.UniqueConstraint("filters", name="uq_saved_filters_filters"),
        sqlite_autoincrement=True,
    )
    now = datetime.now(UTC).replace(tzinfo=None)
    op.bulk_insert(
        table, [{"name": name, "filters": filters, "created_at": now} for name, filters in FIRST]
    )


def downgrade() -> None:
    op.drop_table("saved_filters")
