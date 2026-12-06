"""engines carry a display name apart from their identity

`engines.name` was both what an engine is called on screen and what it is: unique, the key a
runner's advertisement is matched by, and written by that runner's yaml. A runner's engine
could therefore not be renamed at all, and renaming a local one changed its identity.
`display_name` is the owner's label for it and nothing else; NULL means the screen shows
`name`, so every existing engine reads exactly as it did.

Adding a nullable column is a plain `ALTER TABLE` in SQLite, so the table is not rebuilt.

Revision ID: 0036_engine_display_name
Revises: 0035_collection_pinned
Create Date: 2026-12-06 12:00:00.000000

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0036_engine_display_name"
down_revision = "0035_collection_pinned"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("engines", schema=None) as batch_op:
        batch_op.add_column(sa.Column("display_name", sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("engines", schema=None) as batch_op:
        batch_op.drop_column("display_name")
