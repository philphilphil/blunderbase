"""Consistent, integrity-checked copies of the complete SQLite installation database."""

from __future__ import annotations

import hashlib
import os
import shutil
import sqlite3
import tempfile
from collections.abc import Iterator
from contextlib import closing, contextmanager, nullcontext
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from backend.config import get_settings
from backend.db.migrate import known_revisions, upgrade_to_head

# What SQLite needs beside a database just to open and check it.
MIN_FREE_BYTES = 1024 * 1024


class BackupError(RuntimeError):
    """A database could not be backed up, verified, or restored safely."""


@dataclass(frozen=True, slots=True)
class DatabaseCopy:
    path: Path
    bytes: int
    sha256: str
    schema_revision: str


@dataclass(frozen=True, slots=True)
class RestoredDatabase(DatabaseCopy):
    """Size, checksum and schema are the backup's as it was read, before the upgrade.

    That is what `db backup` printed, so the two can be compared.
    """

    kept: Path | None
    """The library that was replaced, or None when there was none."""


def estimate_database_bytes(source: Path) -> int:
    """Estimate snapshot bytes from SQLite's logical page count without scanning the database."""
    source = _source(source)
    try:
        with closing(_read_only(source)) as source_db:
            page_count = source_db.execute("PRAGMA page_count").fetchone()
            page_size = source_db.execute("PRAGMA page_size").fetchone()
    except sqlite3.Error as exc:
        raise BackupError(str(exc)) from exc
    if page_count is None or page_size is None:
        raise BackupError("could not estimate database backup size")
    return int(page_count[0]) * int(page_size[0])


def backup_database(source: Path, destination: Path, *, overwrite: bool = False) -> DatabaseCopy:
    """Take a transactionally consistent SQLite backup, including committed WAL data."""
    source = _source(source)
    destination = _destination(source, destination, overwrite=overwrite)
    try:
        with _temporary_beside(destination) as temporary:
            with closing(_read_only(source)) as source_db, closing(
                sqlite3.connect(temporary)
            ) as backup_db:
                source_db.backup(backup_db)
                backup_db.commit()
            revision = verify_database(temporary)
            _move(temporary, destination)
        return DatabaseCopy(
            path=destination,
            bytes=destination.stat().st_size,
            sha256=_sha256(destination),
            schema_revision=revision,
        )
    except (OSError, sqlite3.Error) as exc:
        raise BackupError(str(exc)) from exc


def restore_database(
    source: Path | BinaryIO, destination: Path, *, overwrite: bool = False
) -> RestoredDatabase:
    """Put a backup in the library's place, and keep the library that was there.

    `source` is a file, or an open stream: the shell on the host reads the backup and pipes
    it into the container, so it needs no place in the volume and no change of owner.

    Everything that can fail happens on a copy beside the library, the upgrade to this
    version's schema included, so a refused restore leaves the library as it was. The swap
    is two renames at the end, and needs no room of its own.
    """
    path = _source(source) if isinstance(source, Path) else None
    destination = _destination(path, destination, overwrite=overwrite)
    kept = destination.with_name(f"{destination.stem}-before-restore{destination.suffix}")
    try:
        if destination.exists():
            # Asked again before the swap; here it saves copying a large backup for nothing.
            _require_room(destination.parent)
            _refuse_while_running(destination)
        with (
            path.open("rb") if path is not None else nullcontext(source) as stream,
            _temporary_beside(destination) as temporary,
        ):
            digest = _copy(stream, temporary)
            _require_room(destination.parent)
            size = temporary.stat().st_size
            revision = verify_database(temporary)
            if size < estimate_database_bytes(temporary):
                # SQLite reads a page that ends early as if the rest were zeros.
                raise BackupError("not a valid Blunderbase database: the end is missing")
            if revision not in known_revisions():
                raise BackupError("this backup is from a newer Blunderbase. Update first.")
            _upgrade(temporary)
            replaces = destination.exists()
            if replaces:
                _refuse_while_running(destination)
                _move(destination, kept)
            try:
                _move(temporary, destination)
            except OSError:
                if replaces:
                    _move(kept, destination)
                raise
    except (OSError, sqlite3.Error) as exc:
        raise BackupError(str(exc)) from exc
    return RestoredDatabase(
        path=destination,
        bytes=size,
        sha256=digest,
        schema_revision=revision,
        kept=kept if replaces else None,
    )


def verify_database(path: Path) -> str:
    """Return the Alembic revision after SQLite's full integrity check passes."""
    path = _source(path)
    try:
        with closing(_read_only(path)) as connection:
            result = connection.execute("PRAGMA integrity_check").fetchone()
            if result is None or result[0] != "ok":
                detail = result[0] if result else "no result"
                raise BackupError(f"database integrity check failed: {detail}")
            revision = connection.execute("SELECT version_num FROM alembic_version").fetchone()
    except sqlite3.Error as exc:
        raise BackupError(f"not a valid Blunderbase database: {exc}") from exc
    if revision is None or not revision[0]:
        raise BackupError("not a valid Blunderbase database: no schema revision")
    return str(revision[0])


def _source(path: Path) -> Path:
    resolved = Path(path).expanduser().resolve()
    if not resolved.is_file():
        raise BackupError(f"no database file at {resolved}")
    return resolved


def _destination(source: Path | None, path: Path, *, overwrite: bool) -> Path:
    destination = Path(path).expanduser().resolve()
    if destination == source:
        raise BackupError("source and destination must be different files")
    if destination.exists() and not overwrite:
        raise BackupError(f"{destination} already exists; pass --force to replace it")
    if destination.exists() and not destination.is_file():
        raise BackupError(f"destination is not a file: {destination}")
    return destination


@contextmanager
def _temporary_beside(destination: Path) -> Iterator[Path]:
    """An empty file in the destination's folder, so putting it in place is a rename.

    Checking a WAL database read-only leaves its `-wal` and `-shm` behind, so those go with
    it: they would stay as hidden files under a name nobody knows.
    """
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=destination.parent
    )
    os.close(descriptor)
    temporary = Path(name)
    try:
        yield temporary
    finally:
        temporary.unlink(missing_ok=True)
        _remove_sidecars(temporary)


def _require_room(folder: Path) -> None:
    """Name a full disk: SQLite reports it as a backup it cannot read or a file it cannot open."""
    if shutil.disk_usage(folder).free < MIN_FREE_BYTES:
        raise BackupError(f"not enough room in {folder}")


def _copy(stream: BinaryIO, path: Path) -> str:
    """Write the stream to disk and return the SHA-256 of what came through it."""
    digest = hashlib.sha256()
    with path.open("wb") as output:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
            output.write(chunk)
        output.flush()
        os.fsync(output.fileno())
    return digest.hexdigest()


def _upgrade(path: Path) -> None:
    """Bring a copy to this version's schema before it becomes the library."""
    try:
        upgrade_to_head(get_settings().model_copy(update={"database_path": path}))
        # Closing a database writes its WAL back too, but says nothing when the disk is full,
        # and only the main file becomes the library.
        with closing(sqlite3.connect(path)) as connection:
            connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except Exception as exc:
        # A migration can fail in any way at all, and each means the same here. SQLAlchemy
        # adds the whole statement to SQLite's own message, which is the part worth reading.
        reason = getattr(exc, "orig", None) or exc
        raise BackupError(f"could not upgrade the backup: {reason}") from exc


def _refuse_while_running(path: Path) -> None:
    """Raise when another process has the database open; otherwise fold its WAL into it.

    A server that keeps running goes on writing to the file it opened, which after the swap
    is no longer the library, and everything done from then on is lost at its next start.
    Every connection in WAL mode holds a shared lock for as long as it is open, idle or not,
    so the exclusive one is only to be had when there is none.

    A damaged database cannot be asked and passes: that is when people restore. SQLite
    folds the WAL into it all the same, on closing.
    """
    try:
        with closing(sqlite3.connect(path, timeout=2, isolation_level=None)) as connection:
            connection.execute("PRAGMA locking_mode=EXCLUSIVE")
            connection.execute("BEGIN EXCLUSIVE")
            connection.execute("COMMIT")
            # After a crash the last commits are only in the WAL, and the kept copy is one file.
            connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except sqlite3.DatabaseError as exc:
        # The low byte is the primary code; the rest says which kind of it.
        code = (getattr(exc, "sqlite_errorcode", None) or 0) & 0xFF
        if code in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise BackupError("Blunderbase is running. Stop it first.") from exc
        if code not in (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB):
            raise


def _move(path: Path, target: Path) -> None:
    """Rename a closed database, clear of the sidecars of the one that had the name before.

    They belong to that database, and must never be replayed into this one.
    """
    _remove_sidecars(target)
    os.replace(path, target)


def _remove_sidecars(path: Path) -> None:
    for suffix in ("-wal", "-shm"):
        Path(f"{path}{suffix}").unlink(missing_ok=True)


def _read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()
