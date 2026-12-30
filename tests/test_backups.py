from __future__ import annotations

import errno
import io
import os
import signal
import sqlite3
import subprocess
import sys
import time
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from typing import BinaryIO

import pytest
from alembic import command
from sqlalchemy import func, select

from backend.cli import main
from backend.config import Settings
from backend.db.migrate import alembic_config, head_revision
from backend.db.models import Game, Note
from backend.db.session import get_engine, reset_engines, session_scope
from backend.services import backups as backups_service
from backend.services.backups import (
    BackupError,
    backup_database,
    restore_database,
    verify_database,
)

ENTRYPOINT = Path(__file__).resolve().parents[1] / "docker" / "entrypoint.sh"
OLDER_REVISION = "0043_engine_ids"


def write_note(settings: Settings, text: str) -> None:
    with session_scope(settings) as session:
        session.add(Note(text=text))


def notes_in(path: Path) -> list[str]:
    with closing(sqlite3.connect(path)) as connection:
        return [text for (text,) in connection.execute("SELECT text FROM notes ORDER BY id")]


def stamp(path: Path, revision: str) -> None:
    with closing(sqlite3.connect(path)) as connection:
        connection.execute("UPDATE alembic_version SET version_num = ?", (revision,))
        connection.commit()


def crash_after_a_note(settings: Settings) -> None:
    """Another process commits a note and dies, which leaves the note in the WAL alone."""
    script = (
        "import os\n"
        "from backend.config import get_settings\n"
        "from backend.db.models import Note\n"
        "from backend.db.session import get_sessionmaker\n"
        "session = get_sessionmaker(get_settings())()\n"
        "session.add(Note(text='seconds before the crash'))\n"
        "session.commit()\n"
        "os._exit(9)\n"
    )
    assert subprocess.run([sys.executable, "-c", script]).returncode == 9
    assert b"seconds before" not in settings.database_path.read_bytes()
    assert b"seconds before" in Path(f"{settings.database_path}-wal").read_bytes()


def pipe(monkeypatch: pytest.MonkeyPatch, data: bytes) -> None:
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(data)))


@pytest.fixture()
def kept(settings: Settings) -> Path:
    return settings.database_path.with_name("blunderbase-before-restore.db")


@pytest.fixture()
def backup(settings: Settings, tmp_path: Path) -> Path:
    """A backup holding one note, of a library that has a second one by now. Nothing is open."""
    folder = tmp_path / "elsewhere"
    assert main(["db", "upgrade"]) == 0
    write_note(settings, "in the backup")
    path = backup_database(settings.database_path, folder / "backup.db").path
    write_note(settings, "written since")
    reset_engines()
    return path


def assert_untouched(settings: Settings, kept: Path) -> None:
    assert notes_in(settings.database_path) == ["in the backup", "written since"]
    assert not kept.exists()
    assert not list(settings.database_path.parent.glob(".*.tmp*"))
    assert not list(settings.database_path.parent.glob("*before-restore*"))


def test_cli_backup_and_restore_round_trip_the_complete_database(
    settings: Settings,
    fixtures_dir: Path,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert main(["import", "pgn", str(fixtures_dir / "multi_game.pgn")]) == 0
    with session_scope(settings) as session:
        game = session.scalars(select(Game).order_by(Game.id)).first()
        assert game is not None
        session.add(Note(text="keep this thought", game_id=game.id, ply=2))
    backup = tmp_path / "library-backup.db"
    capsys.readouterr()

    assert main(["db", "backup", str(backup)]) == 0

    output = capsys.readouterr().out
    assert f"backup: {backup}" in output
    assert f"schema {head_revision()}" in output
    assert "sha256 " in output
    receipt = output.splitlines()[1]
    assert verify_database(backup) == head_revision()

    with session_scope(settings) as session:
        session.add(Note(text="written after the backup"))
    assert main(["db", "restore", str(backup)]) == 1
    assert "pass --force" in capsys.readouterr().out

    assert main(["db", "restore", str(backup), "--force"]) == 0

    output = capsys.readouterr().out
    assert "restored:" in output
    # The manual says to compare the two checksums.
    assert receipt in output.splitlines()
    with session_scope(settings) as session:
        assert session.scalar(select(func.count(Game.id))) == 3
        assert [note.text for note in session.scalars(select(Note).order_by(Note.id))] == [
            "keep this thought"
        ]


def test_invalid_backup_never_replaces_the_database(
    settings: Settings, tmp_path: Path
) -> None:
    assert main(["db", "upgrade"]) == 0
    before = settings.database_path.read_bytes()
    invalid = tmp_path / "not-a-database.db"
    invalid.write_text("not sqlite", encoding="utf-8")

    with pytest.raises(BackupError, match="valid Blunderbase database"):
        restore_database(invalid, settings.database_path, overwrite=True)

    assert settings.database_path.read_bytes() == before


def test_restore_removes_sidecars_from_the_database_being_replaced(
    settings: Settings, tmp_path: Path
) -> None:
    assert main(["db", "upgrade"]) == 0
    backup = tmp_path / "backup.db"
    assert main(["db", "backup", str(backup)]) == 0
    wal = Path(f"{settings.database_path}-wal")
    shm = Path(f"{settings.database_path}-shm")
    wal.write_bytes(b"stale")
    shm.write_bytes(b"stale")

    restored = restore_database(backup, settings.database_path, overwrite=True)

    assert restored.sha256
    assert not wal.exists()
    assert not shm.exists()


def test_backup_and_restore_leave_nothing_beside_the_target(
    settings: Settings, backup: Path, kept: Path
) -> None:
    assert [path.name for path in backup.parent.iterdir()] == ["backup.db"]

    restore_database(backup, settings.database_path, overwrite=True)

    assert [path.name for path in backup.parent.iterdir()] == ["backup.db"]
    beside = {path.name for path in settings.database_path.parent.iterdir() if path.is_file()}
    assert beside == {settings.database_path.name, kept.name}


def test_restore_reads_standard_input_and_keeps_the_library_it_replaces(
    settings: Settings,
    backup: Path,
    kept: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    pipe(monkeypatch, backup.read_bytes())

    assert main(["db", "restore", "-", "--force"]) == 0

    assert f"the library it replaced: {kept}" in capsys.readouterr().out
    assert notes_in(settings.database_path) == ["in the backup"]
    assert notes_in(kept) == ["in the backup", "written since"]


def test_restore_does_not_wait_for_a_backup_typed_on_a_terminal(
    settings: Settings, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    pipe(monkeypatch, b"")
    monkeypatch.setattr(sys.stdin, "isatty", lambda: True, raising=False)

    assert main(["db", "restore", "-"]) == 1

    assert "standard input" in capsys.readouterr().out


def test_the_next_restore_replaces_the_kept_library(
    settings: Settings, backup: Path, kept: Path
) -> None:
    kept.write_bytes(b"from an earlier restore")
    Path(f"{kept}-wal").write_bytes(b"from an earlier restore")

    restore_database(backup, settings.database_path, overwrite=True)

    assert notes_in(kept) == ["in the backup", "written since"]


def test_restoring_the_kept_library_undoes_a_restore(
    settings: Settings, backup: Path, kept: Path
) -> None:
    restore_database(backup, settings.database_path, overwrite=True)

    restore_database(kept, settings.database_path, overwrite=True)

    assert notes_in(settings.database_path) == ["in the backup", "written since"]
    assert notes_in(kept) == ["in the backup"]


def test_the_backup_is_closed_before_the_swap_replaces_it(
    settings: Settings, backup: Path, kept: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Undoing a restore replaces the file it read, which Windows refuses while it is open."""
    restore_database(backup, settings.database_path, overwrite=True)
    streams: list[BinaryIO] = []
    copy, swap = backups_service._copy, backups_service._swap

    def spy_copy(stream: BinaryIO, path: Path) -> str:
        streams.append(stream)
        return copy(stream, path)

    def spy_swap(new: Path, library: Path, target: Path) -> None:
        assert [stream.closed for stream in streams] == [True]
        swap(new, library, target)

    monkeypatch.setattr(backups_service, "_copy", spy_copy)
    monkeypatch.setattr(backups_service, "_swap", spy_swap)

    restore_database(kept, settings.database_path, overwrite=True)

    assert notes_in(settings.database_path) == ["in the backup", "written since"]


def test_restore_refuses_while_the_library_is_open(
    settings: Settings, backup: Path, kept: Path
) -> None:
    # An idle server: nothing is running, but the pool holds its connection.
    with get_engine(settings).connect():
        pass

    with pytest.raises(BackupError, match=r"Blunderbase is running\. Stop it first\."):
        restore_database(backup, settings.database_path, overwrite=True)

    reset_engines()
    assert_untouched(settings, kept)


def test_restore_refuses_a_server_that_started_while_the_backup_was_read(
    settings: Settings, backup: Path, kept: Path
) -> None:
    class Slow(io.BytesIO):
        def read(self, size: int | None = -1, /) -> bytes:
            with get_engine(settings).connect():
                pass
            return super().read(size)

    with pytest.raises(BackupError, match="is running"):
        restore_database(Slow(backup.read_bytes()), settings.database_path, overwrite=True)

    reset_engines()
    assert_untouched(settings, kept)


def test_restore_after_a_crash_keeps_what_was_only_in_the_wal(
    settings: Settings, backup: Path, kept: Path
) -> None:
    crash_after_a_note(settings)

    restore_database(backup, settings.database_path, overwrite=True)

    assert notes_in(settings.database_path) == ["in the backup"]
    assert notes_in(kept) == ["in the backup", "written since", "seconds before the crash"]


def test_a_damaged_library_can_be_replaced_and_is_kept_too(
    settings: Settings, backup: Path, kept: Path
) -> None:
    crash_after_a_note(settings)
    with settings.database_path.open("r+b") as library:
        library.write(b"damaged" * 20)

    restored = restore_database(backup, settings.database_path, overwrite=True)

    # Whatever can still be saved from it is in the one file, the WAL included.
    assert b"seconds before the crash" in kept.read_bytes()
    assert notes_in(settings.database_path) == ["in the backup"]
    assert not restored.known_stopped


@pytest.mark.parametrize("size", [0, 50, 5000, 40000])
def test_the_wal_of_a_library_that_was_cut_off_is_kept_beside_it(
    settings: Settings, backup: Path, kept: Path, size: int
) -> None:
    crash_after_a_note(settings)
    os.truncate(settings.database_path, size)

    restore_database(backup, settings.database_path, overwrite=True)

    assert kept.stat().st_size == size
    assert b"seconds before the crash" in Path(f"{kept}-wal").read_bytes()
    assert not Path(f"{settings.database_path}-wal").exists()
    assert notes_in(settings.database_path) == ["in the backup"]


def test_a_swap_that_fails_puts_the_wal_of_a_damaged_library_back(
    settings: Settings, backup: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    crash_after_a_note(settings)
    os.truncate(settings.database_path, 5000)
    replace = os.replace

    def fail(source: Path, target: Path) -> None:
        if Path(source).suffix == ".tmp":
            raise OSError("the file is in use")
        replace(source, target)

    monkeypatch.setattr(backups_service.os, "replace", fail)

    with pytest.raises(BackupError, match="in use"):
        restore_database(backup, settings.database_path, overwrite=True)

    assert settings.database_path.stat().st_size == 5000
    wal = Path(f"{settings.database_path}-wal")
    assert b"seconds before the crash" in wal.read_bytes()
    assert not list(wal.parent.glob("*before-restore*"))


@pytest.mark.parametrize("offset", [18, 47])
def test_a_library_whose_format_byte_is_damaged_can_be_replaced(
    settings: Settings, backup: Path, kept: Path, offset: int
) -> None:
    """SQLite takes these for a newer format, and calls it read-only or unsupported."""
    with settings.database_path.open("r+b") as library:
        library.seek(offset)
        library.write(b"\xee")

    restore_database(backup, settings.database_path, overwrite=True)

    assert notes_in(settings.database_path) == ["in the backup"]
    assert b"written since" in kept.read_bytes()


def test_the_command_says_when_it_could_not_look_for_a_running_server(
    settings: Settings, backup: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["db", "restore", str(backup), "--force"]) == 0
    assert "no telling" not in capsys.readouterr().out
    with settings.database_path.open("r+b") as library:
        library.write(b"damaged" * 20)

    assert main(["db", "restore", str(backup), "--force"]) == 0

    assert "no telling whether Blunderbase was running" in capsys.readouterr().out


@pytest.mark.skipif(
    not hasattr(os, "geteuid") or os.geteuid() == 0, reason="needs a user that modes apply to"
)
@pytest.mark.parametrize("mode", [0o000, 0o444])
def test_a_library_this_user_may_not_open_is_named_as_the_obstacle(
    settings: Settings, backup: Path, kept: Path, mode: int
) -> None:
    settings.database_path.chmod(mode)

    with pytest.raises(BackupError, match="cannot open the current library") as refused:
        restore_database(backup, settings.database_path, overwrite=True)

    assert f"{settings.database_path} (permission denied)" in str(refused.value)
    settings.database_path.chmod(0o600)
    assert_untouched(settings, kept)


def test_restore_refuses_a_backup_from_a_newer_version(
    settings: Settings, backup: Path, kept: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    stamp(backup, "9999_the_future")

    assert main(["db", "restore", str(backup), "--force"]) == 1

    assert (
        "db restore: this backup is from a newer Blunderbase. Update first."
        in capsys.readouterr().out
    )
    assert_untouched(settings, kept)


def test_restore_upgrades_a_backup_from_an_older_version(
    settings: Settings,
    backup: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    older = settings.model_copy(update={"database_path": backup})
    command.downgrade(alembic_config(older), OLDER_REVISION)
    assert verify_database(backup) == OLDER_REVISION
    capsys.readouterr()

    assert main(["db", "restore", str(backup), "--force"]) == 0

    output = capsys.readouterr().out
    assert f"schema {OLDER_REVISION}, sha256" in output
    assert f"upgraded to schema {head_revision()}" in output
    assert verify_database(settings.database_path) == head_revision()
    assert notes_in(settings.database_path) == ["in the backup"]
    # The file it came from is only read.
    assert verify_database(backup) == OLDER_REVISION


def test_a_failed_upgrade_leaves_the_library_alone(
    settings: Settings, backup: Path, kept: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(_settings: Settings) -> None:
        raise RuntimeError("migration left orphaned rows")

    monkeypatch.setattr(backups_service, "upgrade_to_head", fail)

    with pytest.raises(BackupError, match="could not upgrade the backup: migration left"):
        restore_database(backup, settings.database_path, overwrite=True)

    assert_untouched(settings, kept)


@pytest.mark.parametrize("share", [0, 0.001, 0.5, 0.99])
def test_restore_refuses_a_backup_that_was_cut_off(
    settings: Settings,
    backup: Path,
    kept: Path,
    share: float,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    whole = backup.read_bytes()
    pipe(monkeypatch, whole[: int(len(whole) * share)])

    assert main(["db", "restore", "-", "--force"]) == 1

    assert "db restore: not a valid Blunderbase database" in capsys.readouterr().out
    assert_untouched(settings, kept)


def test_restore_without_room_leaves_the_library_alone(
    settings: Settings, backup: Path, kept: Path
) -> None:
    class Full(io.BytesIO):
        """Fails where a full disk would: after some of the backup has been written."""

        def read(self, size: int | None = -1, /) -> bytes:
            if self.tell():
                raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))
            return super().read(4096)

    with pytest.raises(BackupError, match="^not enough room in"):
        restore_database(Full(backup.read_bytes()), settings.database_path, overwrite=True)

    assert_untouched(settings, kept)


def test_a_backup_that_only_just_fits_is_not_called_invalid(
    settings: Settings, backup: Path, kept: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    before_and_after_the_copy = iter([10**9, 4096])
    monkeypatch.setattr(
        backups_service.shutil,
        "disk_usage",
        lambda _folder: SimpleNamespace(free=next(before_and_after_the_copy)),
    )

    with pytest.raises(BackupError, match="not enough room in"):
        restore_database(backup, settings.database_path, overwrite=True)

    assert_untouched(settings, kept)


def test_a_disk_that_fills_during_the_upgrade_is_called_that_too(
    settings: Settings, backup: Path, kept: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fill(copy: Settings) -> None:
        with closing(sqlite3.connect(copy.database_path)) as connection:
            connection.execute("PRAGMA max_page_count = 1")
            connection.execute("CREATE TABLE more AS SELECT zeroblob(1000000)")

    monkeypatch.setattr(backups_service, "upgrade_to_head", fill)

    with pytest.raises(BackupError, match="^not enough room in"):
        restore_database(backup, settings.database_path, overwrite=True)

    assert_untouched(settings, kept)


def test_without_room_the_kept_library_is_named_unless_it_is_the_backup(
    settings: Settings, backup: Path, kept: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    restore_database(backup, settings.database_path, overwrite=True)
    monkeypatch.setattr(
        backups_service.shutil, "disk_usage", lambda _folder: SimpleNamespace(free=0)
    )

    with pytest.raises(BackupError, match=f"You can delete {kept.name}"):
        restore_database(backup, settings.database_path, overwrite=True)
    with pytest.raises(BackupError, match="not enough room in") as refused:
        restore_database(kept, settings.database_path, overwrite=True)

    assert "delete" not in str(refused.value)


def without_hard_links(_source: Path, _target: Path) -> None:
    raise OSError(errno.ENOTSUP, os.strerror(errno.ENOTSUP))


@pytest.mark.parametrize("hard_links", [True, False])
def test_a_swap_that_fails_halfway_puts_the_library_back(
    settings: Settings,
    backup: Path,
    kept: Path,
    hard_links: bool,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    replace = os.replace

    def fail(source: Path, target: Path) -> None:
        if Path(source).suffix == ".tmp":
            raise OSError("the file is in use")
        replace(source, target)

    monkeypatch.setattr(backups_service.os, "replace", fail)
    if not hard_links:
        monkeypatch.setattr(backups_service.os, "link", without_hard_links)

    with pytest.raises(BackupError, match="in use"):
        restore_database(backup, settings.database_path, overwrite=True)

    assert_untouched(settings, kept)


@pytest.mark.parametrize("hard_links", [True, False])
@pytest.mark.parametrize("step", [1, 2])
def test_ctrl_c_during_the_swap_puts_the_library_back(
    settings: Settings,
    backup: Path,
    kept: Path,
    step: int,
    hard_links: bool,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    done: list[str] = []

    def interrupted(name: str) -> Callable[[Path, Path], None]:
        real = getattr(os, name)

        def call(source: Path, target: Path) -> None:
            real(source, target)
            done.append(name)
            if len(done) == step:
                raise KeyboardInterrupt

        return call

    monkeypatch.setattr(backups_service.os, "replace", interrupted("replace"))
    monkeypatch.setattr(
        backups_service.os, "link", interrupted("link") if hard_links else without_hard_links
    )

    with pytest.raises(KeyboardInterrupt):
        restore_database(backup, settings.database_path, overwrite=True)

    assert_untouched(settings, kept)


@pytest.mark.parametrize("hard_links", [True, False])
@pytest.mark.parametrize("step", [1, 2])
def test_a_restore_killed_in_the_swap_and_repeated_loses_no_library(
    settings: Settings, backup: Path, kept: Path, step: int, hard_links: bool
) -> None:
    script = (
        "import os, signal, sys\n"
        "from backend.cli import main\n"
        "step, hard_links, backup = int(sys.argv[1]), sys.argv[2] == 'True', sys.argv[3]\n"
        "done = []\n"
        "def killed(real):\n"
        "    def call(source, target):\n"
        "        real(source, target)\n"
        "        done.append(real)\n"
        "        if len(done) == step:\n"
        "            os.kill(os.getpid(), signal.SIGKILL)\n"
        "    return call\n"
        "def unsupported(source, target):\n"
        "    raise OSError('no hard links')\n"
        "os.replace = killed(os.replace)\n"
        "os.link = killed(os.link) if hard_links else unsupported\n"
        "main(['db', 'restore', backup, '--force'])\n"
    )
    killed = subprocess.run(
        [sys.executable, "-c", script, str(step), str(hard_links), str(backup)]
    )
    assert killed.returncode == -signal.SIGKILL
    # Without it the next start would create an empty library there.
    assert settings.database_path.exists() or not hard_links

    # What the container does at every start, and then what anybody would do.
    assert main(["db", "upgrade"]) == 0
    assert main(["db", "restore", str(backup), "--force"]) == 0

    assert notes_in(settings.database_path) == ["in the backup"]
    visible = settings.database_path.parent.glob("blunderbase*.db")
    assert ["in the backup", "written since"] in [notes_in(path) for path in visible]


def test_a_terminated_restore_leaves_no_hidden_copy(
    settings: Settings, backup: Path, kept: Path
) -> None:
    script = "from backend.cli import main; main(['db', 'restore', '-', '--force'])"
    folder = settings.database_path.parent
    with subprocess.Popen([sys.executable, "-c", script], stdin=subprocess.PIPE) as process:
        deadline = time.monotonic() + 60
        while not list(folder.glob(".*.tmp")) and time.monotonic() < deadline:
            time.sleep(0.02)
        assert list(folder.glob(".*.tmp"))
        process.terminate()
        assert process.wait(timeout=60) == 128 + signal.SIGTERM

    assert_untouched(settings, kept)


def test_restore_into_an_empty_folder_needs_no_force_and_keeps_nothing(
    settings: Settings, backup: Path, kept: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    settings.database_path.unlink()
    # Left by the database that was deleted, and never to be replayed into this one.
    Path(f"{settings.database_path}-wal").write_bytes(b"stale")
    capsys.readouterr()

    assert main(["db", "restore", str(backup)]) == 0

    assert "the library it replaced" not in capsys.readouterr().out
    assert notes_in(settings.database_path) == ["in the backup"]
    assert not kept.exists()


@pytest.mark.parametrize(
    ("arguments", "calls"),
    [
        ([], ["db upgrade", "serve --host 0.0.0.0 --port 8765"]),
        (["db", "restore", "-", "--force"], ["db restore - --force"]),
    ],
)
def test_the_container_runs_the_command_it_is_given_instead_of_the_server(
    tmp_path: Path, arguments: list[str], calls: list[str]
) -> None:
    log = tmp_path / "calls"
    stub = tmp_path / "blunderbase"
    stub.write_text(f'#!/bin/sh\necho "$@" >> "{log}"\n', encoding="utf-8")
    stub.chmod(0o755)
    environment = {
        name: value for name, value in os.environ.items() if not name.startswith("BLUNDERBASE_")
    }
    environment["PATH"] = f"{tmp_path}{os.pathsep}{os.environ['PATH']}"

    subprocess.run(["sh", str(ENTRYPOINT), *arguments], env=environment, check=True)

    assert log.read_text(encoding="utf-8").splitlines() == calls
