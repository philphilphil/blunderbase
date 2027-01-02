"""PGN import adapter: multi-game files from the UI or the CLI.

A PGN file is a stream of games and one of them being wrong says nothing about the rest,
so every game is parsed on its own and a broken one comes back as an `ImportFailure`
rather than as an exception.
"""

from __future__ import annotations

import codecs
import io
import re
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, BinaryIO, TextIO, cast

import chess
import chess.pgn

from backend.db.enums import Result, Source, Speed
from backend.services.import_service import (
    CHESS960_VARIANTS,
    ImportFailure,
    ImportResult,
    ParsedGame,
    ProgressHook,
    ingest_games,
)

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

    from backend.db.models import ImportJob

SUPPORTED_VARIANTS = frozenset({"standard", "from position"}) | CHESS960_VARIANTS

# Lichess spells its speed in the Event header ("Rated Blitz game"); everyone else leaves
# it to be derived from the clock.
SPEED_WORDS = {speed.value: speed for speed in Speed}

# Lichess's own boundaries on the estimated duration of a game, in seconds.
SPEED_BOUNDS: tuple[tuple[int, Speed], ...] = (
    (179, Speed.BULLET),
    (479, Speed.BLITZ),
    (1499, Speed.RAPID),
)

# How many moves that estimate allows for: the base time, plus the increment this often.
ESTIMATED_MOVES = 40

# Nine digits at most, so whatever a file or a filter carries still fits an integer column.
CLOCK_PATTERN = re.compile(r"^(\d{1,9})(?:\+(\d{1,9}))?$")
LICHESS_ID = re.compile(r"lichess\.org/(\w{8})")
# The whole number or nothing: chess.com's API now writes a UUID into `Link`, and the digits
# one happens to start with are shared by unrelated games. Such a game goes without an ID, so
# the content hash finds it again however an earlier file named it.
CHESSCOM_ID = re.compile(r"chess\.com/game/(?:live|daily)/(\d+)(?![\w-])")
OPENING_NAME_LENGTH = 128

# How a PGN's bytes become text. A PGN is often not UTF-8: the standard's own charset is
# Latin-1, and ChessBase and most older exports write Windows-1252. Read as UTF-8 with
# errors replaced, "Müller" is stored as "M�ller" for good — it never matches the
# owner's account or the same game from another source again. So a file is read as strict
# UTF-8 (a BOM is dropped) when every byte of it is valid UTF-8, and otherwise line by
# line: a line that is valid UTF-8 stays UTF-8 and only the others are read as
# Windows-1252. A Latin-1 line is almost never valid UTF-8 by accident, and valid UTF-8 is
# never worth second-guessing; deciding per file would turn every "Müller" of a UTF-8
# archive with one ChessBase game appended (`cat a.pgn b.pgn`) into "MÃ¼ller", and the
# names are part of a game's dedup hash. The browser reads a file it uploads the same way
# (`web/src/lib/chess/pgnFile.ts`).
UTF8 = "utf-8-sig"
CP1252 = "cp1252"
# The five bytes Windows-1252 leaves undefined (0x81, 0x8D, 0x8F, 0x90, 0x9D) decode to
# the code point of the same number, as the WHATWG decoder the browser uses does, so the
# fallback can never fail and both sides read the same file the same way.
CP1252_ERRORS = "blunderbase-cp1252-c1"
CHUNK = 1 << 20


def _c1_controls(error: UnicodeError) -> tuple[str, int]:
    if not isinstance(error, UnicodeDecodeError):
        raise error
    undefined = error.object[error.start : error.end]
    return "".join(chr(byte) for byte in undefined), error.end


codecs.register_error(CP1252_ERRORS, _c1_controls)


def _decode_line(line: bytes) -> str:
    """One line of a file that is not UTF-8 throughout: UTF-8 if it can be, else Windows-1252."""
    try:
        return line.decode("utf-8")
    except UnicodeDecodeError:
        return line.decode(CP1252, errors=CP1252_ERRORS)


def decode_pgn(raw: bytes) -> str:
    """A PGN's text: strict UTF-8 when the bytes are UTF-8, else decided line by line."""
    try:
        return raw.decode(UTF8)
    except UnicodeDecodeError:
        # A UTF-8 file with one stray Windows-1252 game in it still starts with the BOM;
        # read as Windows-1252 it would be "ï»¿" in front of the first tag, which then no
        # longer parses as one and costs that game its headers.
        lines = raw.removeprefix(codecs.BOM_UTF8).split(b"\n")
        return "\n".join(_decode_line(line) for line in lines)


class _LineDecoded(io.TextIOBase):
    """A binary file read as text one line at a time, each line decoded by `_decode_line`.

    Only what `chess.pgn.read_game` asks of a stream: `readline`, iteration and `read`.
    """

    def __init__(self, binary: BinaryIO) -> None:
        self._binary = binary
        # Past a BOM, for the same reason `decode_pgn` drops it before the fallback.
        if binary.read(len(codecs.BOM_UTF8)) != codecs.BOM_UTF8:
            binary.seek(0)

    def readable(self) -> bool:
        return True

    def readline(self, size: int | None = -1) -> str:
        return _decode_line(self._binary.readline())

    def read(self, size: int | None = -1) -> str:
        return "".join(iter(self.readline, ""))

    def close(self) -> None:
        self._binary.close()
        super().close()


def open_pgn(path: str | Path) -> TextIO:
    """A PGN file opened for lazy reading in the charset `decode_pgn` would choose.

    The file is checked in chunks first so a big archive is never held in memory whole;
    it costs one extra read of the file, which is cheap next to parsing every game in it.
    """
    file = Path(path).expanduser()
    decoder = codecs.getincrementaldecoder(UTF8)()
    with file.open("rb") as stream:
        try:
            while chunk := stream.read(CHUNK):
                decoder.decode(chunk)
            decoder.decode(b"", final=True)
        except UnicodeDecodeError:
            return cast("TextIO", _LineDecoded(file.open("rb")))
    return file.open("r", encoding=UTF8)


def run(
    session: Session,
    job: ImportJob,
    *,
    path: str | None = None,
    text: str | None = None,
    data: bytes | None = None,
    max_games: int | None = None,
    progress: ProgressHook | None = None,
    analyze: bool = True,
    mine: bool = True,
    **options: Any,
) -> ImportResult:
    """Read one PGN file (or one uploaded blob) and hand every game to the pipeline.

    `data` is an upload as it arrived, still bytes: its charset is decided here, by
    `decode_pgn`, the same way as a file's. `text` is PGN that is already text.

    `analyze=False` lands the games without queueing the automatic analysis pass.

    `mine=False` is a file of somebody else's games — a master collection, a friend's
    export, an opening survey. They land like any other game and can be analysed and
    annotated, but they are not the owner's and no statistic counts them. The default is
    True because the common PGN is an export of one's own archive, and because that is
    what every PGN imported before this flag existed was taken to be.
    """
    if data is not None:
        text = decode_pgn(data)
    if text is not None:
        return ingest_games(
            session,
            job,
            parse_stream(io.StringIO(text), limit=max_games),
            progress=progress,
            analyze=analyze,
            presume_owner=mine,
        )
    if not path:
        raise ValueError("a pgn import needs either a file path or the file's text")
    file = Path(path).expanduser()
    if not file.is_file():
        raise FileNotFoundError(f"no such PGN file: {file}")
    job.message = str(file)
    with open_pgn(file) as stream:
        return ingest_games(
            session,
            job,
            parse_stream(stream, limit=max_games),
            progress=progress,
            analyze=analyze,
            presume_owner=mine,
        )


def parse_file(
    path: str | Path, *, limit: int | None = None
) -> Iterator[ParsedGame | ImportFailure]:
    """Every game in a PGN file, in order. Reads the file lazily."""
    with open_pgn(path) as stream:
        yield from parse_stream(stream, limit=limit)


def parse_stream(
    stream: TextIO, *, limit: int | None = None
) -> Iterator[ParsedGame | ImportFailure]:
    """Every game a stream holds, one `ImportFailure` per game that could not be read."""
    index = 0
    while limit is None or index < limit:
        try:
            game = chess.pgn.read_game(stream)
        except Exception as exc:
            # The reader normally recovers on its own; if it did not, the file's remaining
            # offset means nothing and continuing would loop on the same bytes.
            yield ImportFailure(ref=f"game {index + 1}", error=f"{type(exc).__name__}: {exc}")
            return
        if game is None:
            return
        index += 1
        ref = reference(game.headers, index)
        if game.errors:
            yield ImportFailure(ref=ref, error="; ".join(str(error) for error in game.errors))
            continue
        variant = _variant(game.headers)
        if variant not in SUPPORTED_VARIANTS:
            yield ImportFailure(ref=ref, error=f"unsupported variant {variant!r}")
            continue
        try:
            yield parse_game(game, ref=ref, variant=variant)
        except Exception as exc:
            yield ImportFailure(ref=ref, error=f"{type(exc).__name__}: {exc}")


def parse_game(
    game: chess.pgn.Game, *, ref: str | None = None, variant: str | None = None
) -> ParsedGame:
    """One python-chess game as the pipeline wants it."""
    headers = game.headers
    board = game.board()

    moves_uci: list[str] = []
    moves_san: list[str] = []
    clocks: list[float | None] = []
    for node in game.mainline():
        move = node.move
        moves_san.append(board.san(move))
        # `Board.uci` and not `Move.uci`: castling is held king-takes-rook internally, and
        # only the board knows whether this game wants that spelling or `e1g1`.
        moves_uci.append(board.uci(move))
        clocks.append(node.clock())
        board.push(move)

    initial_clock, increment = read_time_control(headers.get("TimeControl"))
    exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
    return ParsedGame(
        source=Source.PGN,
        source_id=_source_id(headers),
        white_name=headers.get("White") or "?",
        black_name=headers.get("Black") or "?",
        white_rating=_rating(headers.get("WhiteElo"), headers.get("WhiteRatingDiff")),
        black_rating=_rating(headers.get("BlackElo"), headers.get("BlackRatingDiff")),
        result=_result(headers.get("Result")),
        termination=headers.get("Termination"),
        variant=variant if variant is not None else _variant(headers),
        rated=_rated(headers.get("Event")),
        speed=_speed(headers.get("Event"), initial_clock, increment),
        time_control=headers.get("TimeControl"),
        initial_clock=initial_clock,
        increment=increment,
        eco=headers.get("ECO"),
        opening_name=headers.get("Opening") or opening_name_from_url(headers.get("ECOUrl")),
        played_at=_played_at(headers),
        pgn=game.accept(exporter),
        moves_uci=moves_uci,
        moves_san=moves_san,
        clocks=clocks if any(clock is not None for clock in clocks) else None,
        initial_fen=headers.get("FEN"),
        ref=ref,
    )


def opening_name_from_url(value: str | None) -> str | None:
    """Turn a chess.com opening URL (`…/openings/Four-Knights-Game-Halloween-Gambit`) into a name.

    chess.com writes the opening's name in `ECOUrl` (and sometimes omits the matching `eco`
    URL on the archive JSON, especially on daily and thematic tournament games) rather than
    in a standard `[Opening "…"]` header.
    """
    text = (value or "").strip()
    if "/openings/" not in text:
        return None
    slug = text.rsplit("/", 1)[-1].split("?")[0]
    return slug.replace("-", " ").strip()[:OPENING_NAME_LENGTH] or None


def reference(headers: chess.pgn.Headers, index: int) -> str:
    """How a game is named in an error record: enough to find it again in the file."""
    white = headers.get("White") or "?"
    black = headers.get("Black") or "?"
    date = headers.get("UTCDate") or headers.get("Date") or "????.??.??"
    return f"game {index}: {white} vs {black} ({date})"


def _variant(headers: chess.pgn.Headers) -> str:
    name = (headers.get("Variant") or "standard").strip().casefold()
    return name or "standard"


def _result(value: str | None) -> Result:
    try:
        return Result(value or "*")
    except ValueError:
        return Result.UNKNOWN


def _rating(value: str | None, diff: str | None = None) -> int | None:
    """The rating after the game, as far as the headers say.

    `WhiteElo` is the rating a player brought to the game. Lichess exports also carry a
    `WhiteRatingDiff` with what the game did to it; adding the two gives the rating after
    the game, which is what chess.com reports and what the store keeps for every source.
    A file without the diff keeps the Elo as written.
    """
    try:
        rating = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    try:
        return rating + int(str(diff).strip())
    except (TypeError, ValueError):
        return rating


def _rated(event: str | None) -> bool | None:
    lowered = (event or "").casefold()
    if "rated" in lowered and "unrated" not in lowered:
        return True
    if "unrated" in lowered or "casual" in lowered:
        return False
    return None


def read_time_control(value: str | None) -> tuple[int | None, int | None]:
    """`300+3` and `600` are what the sources actually write; anything else stays unparsed."""
    match = CLOCK_PATTERN.match((value or "").strip())
    if match is None:
        return None, None
    return int(match.group(1)), int(match.group(2) or 0)


def _speed(event: str | None, initial: int | None, increment: int | None) -> Speed | None:
    lowered = (event or "").casefold()
    for word, speed in SPEED_WORDS.items():
        if word in lowered:
            return speed
    if initial is None:
        return None
    estimate = initial + ESTIMATED_MOVES * (increment or 0)
    for bound, speed in SPEED_BOUNDS:
        if estimate <= bound:
            return speed
    return Speed.CLASSICAL


def _source_id(headers: chess.pgn.Headers) -> str | None:
    """The game's ID on the site it came from, when the file still carries it."""
    for key in ("Site", "Link", "GameId", "GameID"):
        value = headers.get(key) or ""
        for pattern in (LICHESS_ID, CHESSCOM_ID):
            match = pattern.search(value)
            if match is not None:
                return match.group(1)
    return None


def _played_at(headers: chess.pgn.Headers) -> datetime | None:
    date = (headers.get("UTCDate") or headers.get("Date") or "").strip()
    parts = date.replace("-", ".").split(".")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        return None
    year, month, day = (int(part) for part in parts)
    hour, minute, second = _clock_time(headers.get("UTCTime"))
    try:
        return datetime(year, month, day, hour, minute, second, tzinfo=UTC)
    except ValueError:
        return None


def _clock_time(value: str | None) -> tuple[int, int, int]:
    parts = (value or "").strip().split(":")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        return 0, 0, 0
    hour, minute, second = (int(part) for part in parts)
    if hour > 23 or minute > 59 or second > 59:
        return 0, 0, 0
    return hour, minute, second
