"""`blunderbase serve`, in a process that cannot reach anything but this machine.

    python scripts/offline_server.py LOG NOW serve --host 127.0.0.1 --port 8765

The library `manual_shots.py` photographs is served as a normal install, so everything a
normal install does on its own is switched on, and the accounts in it are invented handles on
real sites. Nothing should want the network while it runs; this makes sure nothing gets it.
Every attempt is refused and written to LOG, which the caller reads: one line in it is a bug.
It believes that it is always NOW, an ISO timestamp, so that two runs show the same dates.
"""

from __future__ import annotations

import ipaddress
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

    from backend.db.models import ImportJob
    from backend.services.import_service import ImportResult

# What Python raises before it looks a host up or sends to one, with the host's place in the
# arguments: the lookups name it, the others carry an address after the socket.
LOOKUPS = {"socket.getaddrinfo", "socket.gethostbyname"}
SENDS = {"socket.connect", "socket.sendto", "socket.sendmsg"}
# What this machine is said to have, whichever it is.
CORES = 8


def is_local(host: Any) -> bool:
    if isinstance(host, bytes):
        host = host.decode()
    if host in (None, "", "localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def refuse_outbound(log: Path) -> None:
    """Refuse every lookup and connection that leaves this machine, for good: an audit hook
    cannot be taken off again, and no library can go around it from Python."""

    def hook(event: str, args: tuple[Any, ...]) -> None:
        if event in LOOKUPS:
            host = args[0]
        elif event in SENDS and isinstance(args[1], tuple):
            host = args[1][0]
        else:
            return
        if is_local(host):
            return
        with log.open("a", encoding="utf-8") as out:
            out.write(f"{event} {host}\n")
        raise PermissionError(f"this server is offline on purpose; refused {host}")

    sys.addaudithook(hook)


class _DatetimeType(type):
    """Lets the stand-in below pass for `datetime` in an `isinstance` check."""

    def __instancecheck__(cls, value: Any) -> bool:
        return isinstance(value, datetime)


def stop_clock(at: datetime) -> None:
    """Make every `datetime.now()` in the backend's services answer `at`, from here on.

    By replacing the name `datetime` in each backend module that uses it, rather than the
    class itself, which pydantic and SQLAlchemy have already read. The API's own modules are
    left alone, because FastAPI reads their annotations again. Timeouts and heartbeats count
    in `time.monotonic()` and go on as before.
    """
    import backend.api.app
    import backend.mcp.server  # noqa: F401 - between them they load everything that is served

    class Stopped(datetime, metaclass=_DatetimeType):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return at.astimezone(tz)

    for name, module in list(sys.modules.items()):
        if not name.startswith("backend.") or name.startswith("backend.api."):
            continue
        known = getattr(module, "datetime", None)
        if isinstance(known, type) and issubclass(known, datetime):
            module.datetime = Stopped  # type: ignore[attr-defined]


def nothing_new(session: Session, job: ImportJob, *, username: str, **_: Any) -> ImportResult:
    """An import adapter that asks nobody: a sync of this account that found nothing new.

    What it leaves behind is what a real one leaves, a finished job naming the account, which
    is how the app knows there is an account to sync.
    """
    from backend.services.import_service import ImportResult

    job.message = username
    return ImportResult()


def main(argv: list[str]) -> int:
    refuse_outbound(Path(argv[0]))
    # uvicorn prefers uvloop where it is installed, and that opens its connections in C,
    # past the hook above. Without it the event loop's are Python's.
    sys.modules["uvloop"] = None  # type: ignore[assignment]
    # The Engines page says how many cores this machine has.
    os.cpu_count = lambda: CORES

    from backend.cli import main as blunderbase

    stop_clock(datetime.fromisoformat(argv[1]))
    return blunderbase(argv[2:])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
