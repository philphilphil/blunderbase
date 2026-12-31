from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from enum import StrEnum

from backend.db.enums import Color, ErrorKind, Source, Speed
from backend.mcp.errors import BAD_ARGUMENT, BAD_FEN, CoachError
from backend.services.note_symbols import BRUSHES

# "30d" / "6w" / "12m" / "2y": how a coach says a window out loud. Anything else is read
# as an ISO 8601 date or timestamp.
RELATIVE = re.compile(r"^(\d+)\s*([dwmy])$", re.IGNORECASE)
RELATIVE_DAYS = {"d": 1, "w": 7, "m": 30, "y": 365}

# "e2e4", "e2e4:red", or one square for a circle.
ARROW = re.compile(r"([a-h][1-8])([a-h][1-8])?(?:\s*:\s*(\w+))?")
DEFAULT_BRUSH = "green"

# `Platform.OTB` is where a hand-entered game is played; `Source.MANUAL` is how it got in.
PLATFORM_SOURCES = {"otb": Source.MANUAL}


def member[E: StrEnum](enum_type: type[E], value: str | None, field: str) -> E | None:
    """One member of a `StrEnum` from what a model typed, or a structured error."""
    if value is None:
        return None
    text = str(value).strip().casefold()
    if not text:
        return None
    try:
        return enum_type(text)
    except ValueError:
        raise CoachError(
            BAD_ARGUMENT,
            f"unknown {field} {value!r}",
            allowed=[str(item) for item in enum_type],
        ) from None


def color(value: str | None) -> Color | None:
    return member(Color, value, "color")


def error_kind(value: str | None) -> ErrorKind | None:
    return member(ErrorKind, value, "kind")


def one_of(value: str | None, known: Sequence[str], field: str) -> str | None:
    """One of a fixed set of words, as `member` takes one of an enum's."""
    text = "" if value is None else str(value).strip().casefold()
    if not text:
        return None
    if text not in known:
        raise CoachError(BAD_ARGUMENT, f"unknown {field} {value!r}", allowed=list(known))
    return text


MAX_LINES = 5


def lines(value: int | None) -> int | None:
    """How many lines a run keeps per position, 1 to 5; None takes `analysis_multipv`.

    Refused rather than clamped, unlike `capped`: a coach that asked for ten lines and got
    five would read the answer as the engine finding only five moves worth a line.
    """
    if value is None:
        return None
    try:
        count = int(value)
    except (TypeError, ValueError):
        raise CoachError(BAD_ARGUMENT, f"lines is a count, not {value!r}") from None
    if not 1 <= count <= MAX_LINES:
        raise CoachError(BAD_ARGUMENT, f"lines is 1 to {MAX_LINES}, not {count}")
    return count


def limit(
    nodes: int | None, depth: int | None, seconds: float | None
) -> tuple[int | None, int | None, float | None]:
    """The one limit each move's search stops at, as (nodes, depth, seconds).

    At most one: a search that stops at whichever of two limits comes first is neither
    number the caller asked for. None of them is allowed too, and the service then uses
    the `analysis_nodes` setting.
    """
    given = {
        name: value
        for name, value in (("nodes", nodes), ("depth", depth), ("seconds", seconds))
        if value is not None
    }
    if len(given) > 1:
        raise CoachError(
            BAD_ARGUMENT,
            f"a run stops at one limit, not {' and '.join(given)}",
            allowed=["nodes", "depth", "seconds"],
        )
    try:
        wanted_nodes = int(nodes) if nodes is not None else None
        wanted_depth = int(depth) if depth is not None else None
        wanted_seconds = float(seconds) if seconds is not None else None
    except (TypeError, ValueError):
        raise CoachError(BAD_ARGUMENT, "nodes, depth and seconds are numbers") from None
    for name, value in (
        ("nodes", wanted_nodes),
        ("depth", wanted_depth),
        ("seconds", wanted_seconds),
    ):
        if value is not None and value <= 0:
            raise CoachError(BAD_ARGUMENT, f"{name} must be above zero, not {value}")
    return wanted_nodes, wanted_depth, wanted_seconds


def flag(value: bool | str | None, field: str) -> bool | None:
    """A yes/no a model may have typed as a word rather than sent as a boolean.

    None stays None, because for these arguments it is a third answer — "whatever the
    deployment is configured for" — and not a way of saying no.
    """
    if value is None or isinstance(value, bool):
        return value
    text = str(value).strip().casefold()
    if text in {"true", "yes", "on", "1"}:
        return True
    if text in {"false", "no", "off", "0"}:
        return False
    raise CoachError(BAD_ARGUMENT, f"{field} is yes or no, not {value!r}", allowed=[True, False])


WHOSE: dict[str, bool | None] = {"mine": True, "others": False, "all": None}


def whose(value: str | None) -> bool | None:
    """Whose games a search is over, as `GameFilters.mine`: mine, others, or all."""
    text = str(value or "mine").strip().casefold() or "mine"
    if text not in WHOSE:
        raise CoachError(BAD_ARGUMENT, f"unknown whose {value!r}", allowed=list(WHOSE))
    return WHOSE[text]


def platform(value: str | None) -> Source | None:
    """A platform name as the source it imports through: "otb" is a manual entry."""
    if value is None:
        return None
    text = str(value).strip().casefold()
    if not text:
        return None
    if text in PLATFORM_SOURCES:
        return PLATFORM_SOURCES[text]
    try:
        return Source(text)
    except ValueError:
        raise CoachError(
            BAD_ARGUMENT,
            f"unknown platform {value!r}",
            allowed=[str(item) for item in Source] + sorted(PLATFORM_SOURCES),
        ) from None


def time_control(value: str | None) -> tuple[tuple[Speed, ...] | None, str | None]:
    """A time control as either a speed ("blitz") or a literal clock in seconds ("300+3").

    Both are how the owner names one, and the same argument accepts either rather than
    making the model pick the field the database happens to store it in. The speed comes
    back as the one-element set `GameFilters.speeds` takes, since the coach names one.
    """
    if value is None:
        return None, None
    text = str(value).strip()
    if not text:
        return None, None
    try:
        return (Speed(text.casefold()),), None
    except ValueError:
        return None, text


def speeds(value: Sequence[str] | None) -> list[Speed]:
    """Several speeds, for the tools that filter by a set of them. Empty is no filter."""
    chosen = [member(Speed, speed, "speed") for speed in tags(value)]
    return [speed for speed in chosen if speed is not None]


def when(value: str | None, field: str = "date") -> datetime | None:
    """An ISO date or timestamp, or a relative window like "30d", as an aware UTC time."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None

    relative = RELATIVE.match(text)
    if relative is not None:
        days = int(relative.group(1)) * RELATIVE_DAYS[relative.group(2).casefold()]
        return datetime.now(UTC) - timedelta(days=days)

    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        raise CoachError(
            BAD_ARGUMENT,
            f"{field} {value!r} is not an ISO 8601 date, a timestamp, or a window like '30d'",
        ) from None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def fen(value: str | None, *, required: bool = True) -> str | None:
    """A FEN or EPD, checked here so a typo is a structured error and not a stack trace."""
    text = (value or "").strip()
    if not text:
        if required:
            raise CoachError(BAD_ARGUMENT, "a FEN is required")
        return None

    from backend.services.explorer import read_fen

    try:
        read_fen(text)
    except ValueError as exc:
        raise CoachError(BAD_FEN, f"{text!r} is not a position: {exc}") from None
    return text


def position(
    fen_value: str | None,
    moves_value: str | Sequence[str] | None,
    *,
    required: bool = True,
) -> tuple[str | None, list[str]]:
    """A position named by its FEN or by the moves that lead to it, and those moves as UCI.

    One or the other: two answers to "which position" that disagree have no right reading,
    and a model that sent both should hear so rather than have one of them dropped.
    """
    if not moves_value:
        if required and not (fen_value or "").strip():
            raise CoachError(BAD_ARGUMENT, "a position is required: give a fen, or the moves to it")
        return fen(fen_value, required=required), []
    if (fen_value or "").strip():
        raise CoachError(BAD_ARGUMENT, "give a fen or moves, not both")

    from backend.services.explorer import read_line

    return read_line(moves_value)


def capped(value: int | None, default: int, maximum: int) -> int:
    """A caller's count, clamped into 1..maximum.

    Clamped rather than refused: a coach asking for "my last 500 games" wants the newest
    of them, not an argument error, and the cap is what keeps one answer readable.
    """
    if value is None:
        return default
    return max(1, min(int(value), maximum))


def offset(value: int | None) -> int:
    return max(0, int(value or 0))


def ply_range(start: int | None, end: int | None) -> tuple[int, int] | None:
    """A half-move window, end exclusive. Both ends or neither."""
    if start is None and end is None:
        return None
    if start is None or end is None:
        raise CoachError(BAD_ARGUMENT, "a ply range needs both ply_start and ply_end")
    if start < 0 or end <= start:
        raise CoachError(
            BAD_ARGUMENT, f"ply range {start}:{end} is empty; ply_start must be below ply_end"
        )
    return int(start), int(end)


def ratings(value: Sequence[int] | int | None, field: str = "elos") -> list[int] | None:
    """Maia levels as a list of ints, or None where the caller named none.

    Clamped and deduped downstream, in `app_settings.clean_maia_elos`, which is the one
    place that knows what a level may be; this only refuses what is not a number at all.
    """
    if value is None:
        return None
    wanted = [value] if isinstance(value, int) else list(value)
    levels: list[int] = []
    for entry in wanted:
        try:
            levels.append(int(entry))
        except (TypeError, ValueError):
            raise CoachError(BAD_ARGUMENT, f"{field} takes ratings, not {entry!r}") from None
    return levels or None


def collection(value: str | int | None) -> str | int | None:
    """A collection as the model named it — its id or its name — or None for "any".

    Only tidied here: which collection a name means is a lookup against the database, and
    that is `collections.resolve_collection`'s, called inside the tool's session.
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    text = str(value).strip()
    return text or None


def game_ids(value: Sequence[int] | None, maximum: int) -> list[int]:
    """Game ids to add or remove, at least one and at most `maximum`.

    Refused rather than clamped past the ceiling: quietly adding the first few hundred of a
    longer list would leave the coach telling the owner a collection holds games it does not.
    """
    wanted: list[int] = []
    for entry in value or ():
        try:
            wanted.append(int(entry))
        except (TypeError, ValueError):
            raise CoachError(BAD_ARGUMENT, f"game_ids takes ids, not {entry!r}") from None
    if not wanted:
        raise CoachError(BAD_ARGUMENT, "name at least one game id")
    if len(wanted) > maximum:
        raise CoachError(BAD_ARGUMENT, f"at most {maximum} games at a time, not {len(wanted)}")
    return wanted


def tags(value: Sequence[str] | None) -> list[str]:
    return [str(tag).strip() for tag in (value or ()) if str(tag).strip()]


def moves(value: Sequence[str] | None) -> list[str]:
    """A variation as UCI strings. Legality is the service's to check against the game."""
    return [str(uci).strip() for uci in (value or ()) if str(uci).strip()]


def arrows(value: Sequence[str] | None) -> list[dict[str, str | None]]:
    """Arrows as a model writes them, as the shapes a note stores: "e2e4" is a green arrow,
    "e2e4:red" a red one, and a single square a circle."""
    shapes: list[dict[str, str | None]] = []
    for entry in value or ():
        text = str(entry).strip().casefold()
        if not text:
            continue
        match = ARROW.fullmatch(text)
        if match is None:
            raise CoachError(
                BAD_ARGUMENT, f'an arrow is "e2e4" or "e2e4:red" and a circle "e4", not {entry!r}'
            )
        orig, dest, brush = match.groups()
        if brush is not None and brush not in BRUSHES:
            raise CoachError(
                BAD_ARGUMENT, f"unknown arrow colour {brush!r}", allowed=list(BRUSHES)
            )
        shapes.append({"orig": orig, "dest": dest, "brush": brush or DEFAULT_BRUSH})
    return shapes


def period(start: str | None, end: str | None, field: str) -> tuple[datetime, datetime]:
    """One of the two windows `compare_periods` puts side by side."""
    since = when(start, f"{field}_start")
    until = when(end, f"{field}_end") or datetime.now(UTC)
    if since is None:
        raise CoachError(BAD_ARGUMENT, f"{field}_start is required")
    if since >= until:
        raise CoachError(BAD_ARGUMENT, f"{field}_start must come before {field}_end")
    return since, until
