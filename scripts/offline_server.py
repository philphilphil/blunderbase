"""`blunderbase serve`, in a process that cannot reach anything but this machine.

    python scripts/offline_server.py LOG serve --host 127.0.0.1 --port 8765

The library `manual_shots.py` photographs is served as a normal install, so everything a
normal install does on its own is switched on, and the accounts in it are invented handles on
real sites. Nothing should want the network while it runs; this makes sure nothing gets it.
Every attempt is refused and written to LOG, which the caller reads: one line in it is a bug.
"""

from __future__ import annotations

import ipaddress
import sys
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

    from backend.cli import main as blunderbase

    return blunderbase(argv[1:])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
