"""Giving a SQLite file the size of what is in it.

SQLite keeps the space of rows that shrank or went away, half-filled pages included, and
only a `VACUUM` gives it back. That writes the whole database a second time, twice over in
WAL mode: once to a temporary file and once to the WAL, on the way into the library.
"""

from __future__ import annotations

import shutil
import sqlite3
import tempfile
from pathlib import Path


def compact(connection: sqlite3.Connection) -> None:
    """Rewrite the database without its gaps. The connection must be in autocommit mode.

    A disk that fills up halfway leaves the library as it was. The checkpoint is what
    shrinks the file: until then the smaller copy is only in the WAL. A reader can hold it
    up, and then SQLite catches up on its own later.
    """
    connection.execute("VACUUM")
    connection.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchall()


def database_bytes(connection: sqlite3.Connection) -> int:
    (pages,) = connection.execute("PRAGMA page_count").fetchone()
    (page_size,) = connection.execute("PRAGMA page_size").fetchone()
    return int(pages) * int(page_size)


def has_room(connection: sqlite3.Connection, result_bytes: int) -> bool:
    """Whether `compact` fits on the disk when the database comes out at `result_bytes`."""
    library = Path(connection.execute("PRAGMA database_list").fetchone()[2]).parent
    temporary = Path(tempfile.gettempdir())
    same_disk = library.stat().st_dev == temporary.stat().st_dev
    return shutil.disk_usage(library).free > result_bytes * (2 if same_disk else 1) and (
        same_disk or shutil.disk_usage(temporary).free > result_bytes
    )
