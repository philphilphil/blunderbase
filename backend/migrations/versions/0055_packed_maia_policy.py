"""Maia's predictions are packed, and the file gives back the space

`move_evals.maia_policy` held JSON text and was more than half of a library's file.
`backend.db.maia_policy` describes the bytes it holds from here on. Every prediction stays,
to the last digit: a row the packed format cannot reproduce keeps its JSON inside.

This touches every analysed move, so it commits every few thousand rows. A start that is cut
off leaves the rows it packed as bytes, and the next one goes on with those still text. The
column keeps its declared type, because changing that would copy the whole table.

Packing alone leaves half-empty pages, so a `VACUUM` follows. It needs free disk space, and
where there is too little the library stays large and works all the same: `blunderbase db
compact` does it later.

Going down writes the JSON again.

Revision ID: 0055_packed_maia_policy
Revises: 0054_note_ids
Create Date: 2026-12-31 18:00:00.000000

"""

from __future__ import annotations

import json
import sqlite3
import sys
from collections.abc import Callable

from alembic import op

from backend.db.compact import compact, database_bytes, has_room
from backend.db.maia_policy import pack, unpack

revision = "0055_packed_maia_policy"
down_revision = "0054_note_ids"
branch_labels = None
depends_on = None

BATCH = 5000


def upgrade() -> None:
    with op.get_context().autocommit_block():
        connection = _connection()
        # Bytes here are what a start that was cut off packed, and its file is still large.
        if not _any(connection, "text") and not _any(connection, "blob"):
            return
        _say("packing Maia's predictions. This happens once and can take a few minutes")
        saved = _convert(connection, "text", _packed)
        _shrink(connection, saved)


def downgrade() -> None:
    with op.get_context().autocommit_block():
        _convert(_connection(), "blob", lambda raw: json.dumps(unpack(raw)))


def _connection() -> sqlite3.Connection:
    """The driver's own connection: the batches below open and commit their transactions."""
    connection = op.get_bind().connection.dbapi_connection
    assert isinstance(connection, sqlite3.Connection)
    return connection


def _packed(text: str) -> bytes | None:
    # `'null'` is how a JSON column once wrote None (0011).
    policy = json.loads(text)
    return None if policy is None else pack(policy)


def _any(connection: sqlite3.Connection, stored_as: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM move_evals WHERE typeof(maia_policy) = ? LIMIT 1", (stored_as,)
    ).fetchone()
    return row is not None


def _convert[Old, New](
    connection: sqlite3.Connection, stored_as: str, convert: Callable[[Old], New]
) -> int:
    """Rewrite every policy stored as `stored_as`, a batch a transaction; the bytes saved."""
    saved = last = 0
    while rows := connection.execute(
        "SELECT id, maia_policy FROM move_evals WHERE id > ? AND typeof(maia_policy) = ? "
        "ORDER BY id LIMIT ?",
        (last, stored_as, BATCH),
    ).fetchall():
        converted = [(convert(old), row_id) for row_id, old in rows]
        connection.execute("BEGIN IMMEDIATE")
        try:
            connection.executemany("UPDATE move_evals SET maia_policy = ? WHERE id = ?", converted)
        except BaseException:
            connection.execute("ROLLBACK")
            raise
        connection.execute("COMMIT")
        saved += sum(len(old) for _, old in rows) - sum(len(new or b"") for new, _ in converted)
        last = rows[-1][0]
    return saved


def _shrink(connection: sqlite3.Connection, saved: int) -> None:
    before = database_bytes(connection)
    try:
        if not has_room(connection, before - saved):
            _say("not enough free disk space to shrink the file. Run `blunderbase db compact` later")
            return
        compact(connection)
    except (OSError, sqlite3.Error) as exc:
        # The library is whole and every prediction packed; only the file is still large.
        _say(f"could not shrink the file ({exc}). Run `blunderbase db compact` later")
        return
    _say(f"done: {before / 1e6:.0f} MB before, {database_bytes(connection) / 1e6:.0f} MB now")


def _say(message: str) -> None:
    # Printed, because `blunderbase db upgrade`, a container's first step, sets up no logging.
    print(f"database: {message}", file=sys.stderr, flush=True)
