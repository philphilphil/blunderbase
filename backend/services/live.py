"""The live session: the one board the owner and their assistant share.

The page calls it Board: an analysis board that is always there, which the owner plays on
from the browser and the assistant drives over MCP. This module is what keeps the two
looking at the same position. There is exactly one board because there is exactly one
owner: the game and ply they are being shown, a pasted FEN or PGN, or an ad-hoc FEN with
the moves played on top of it, plus the arrows, highlights and comment drawn over it.

The board holds **one line**, not a tree. Taking a move back keeps it as the line ahead,
so stepping forward replays it; playing anything else from there drops what was ahead.
A board nobody has set up is empty (`active` false) and the page draws the initial
position for it; the first move played on it starts from there.

Every mutation publishes `live.updated` carrying the whole new state through
`services.events`, which is what the `/events` sockets hand to the browser. The state
lives here rather than in the socket, so a refresh or a reconnect restores it: the page
fetches `/live` once and follows the events from there.

**Live moves are ephemeral.** Nothing here writes a `Game`, a `Position` or a `MoveEval`.
The one query in the module reads a stored game in order to *start* from it; from that
point the board is an analysis board and the coach can play anything legal on it without
touching what was actually played.
"""

from __future__ import annotations

import io
import threading
from collections.abc import Mapping, Sequence
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db.enums import Color
from backend.db.models import Game, GamePosition, Position
from backend.db.types import utcnow
from backend.services import events as events_service
from backend.services import games as games_service

if TYPE_CHECKING:  # pragma: no cover - typing only
    import chess

EVENT_LIVE_UPDATED = "live.updated"

# chessground's brushes, which is what the frontend has to draw the marks with. A colour
# outside this set would reach the board as no colour at all, so it is refused here.
COLORS = ("green", "red", "blue", "yellow")
# Who moved the board last — see `LiveState.driver`.
ASSISTANT = "assistant"
OWNER = "owner"
ARROW_COLOR = "green"
SQUARE_COLOR = "yellow"

# A comment is a sentence or two under the board; the coach's essays go in a note.
MAX_TEXT = 2000
# Enough to mark every piece of one side and then some. A board carrying more marks than
# this is not being annotated, it is being scribbled on.
MAX_MARKS = 32
# A pasted game is a few kilobytes; a megabyte is somebody's whole database, which is an
# import and not a board to set up.
MAX_SETUP = 100_000


class LiveError(RuntimeError):
    """Anything the live session reports instead of a stack trace."""


class LiveRequestError(LiveError, ValueError):
    """The request itself is wrong: no board yet, a ply off the end, an unknown colour."""


class LiveFenError(LiveRequestError):
    """That is not a position."""


class LiveSetupError(LiveRequestError):
    """What was pasted is neither a FEN nor a PGN this board can play."""


class IllegalMoveError(LiveRequestError):
    """That move is not legal on the board as it stands."""


class NoLivePositionError(LiveRequestError):
    """There is no live board yet to read."""


class UnknownLiveGameError(LiveError, LookupError):
    """No game with that id to show."""


@dataclass
class LiveState:
    """The live board and what is drawn on it.

    `game_id` and `ply` say which stored game the board is following and how far into it;
    `moves` holds what has been played beyond that line, so an empty `moves` means the
    board still *is* the game at `ply` and a non-empty one means it has left it. A pasted
    PGN is followed the same way with no `game_id`. An ad-hoc position carries neither and
    counts its own moves from the FEN it was given.

    `ahead` is what was taken back, so stepping forward can replay it; it is dropped as
    soon as anything else is played.
    """

    game_id: int | None = None
    ply: int | None = None
    moves: list[str] = field(default_factory=list)
    ahead: list[str] = field(default_factory=list)
    last_move: str | None = None
    arrows: list[dict[str, str]] = field(default_factory=list)
    squares: list[dict[str, str]] = field(default_factory=list)
    text: str | None = None
    updated_at: datetime | None = None
    # Who last changed the board: `ASSISTANT` (the MCP tools) or `OWNER` (the page). The page
    # says the board is on air only while the assistant is the one driving it.
    driver: str | None = None
    # The board itself, and the move list of the game or pasted PGN it is following. Neither
    # is part of the payload as such: the first goes out as a FEN, the second is here so
    # `make_move` can tell "the line's next move" from a departure without opening a Session.
    board: chess.Board | None = None
    line: tuple[str, ...] = ()
    game_positions: list[dict[str, Any]] = field(default_factory=list)


_STATE = LiveState()
_POSITIONS: list[LiveState] = []
_POSITION_INDEX = 0
# Mutations arrive from MCP tool threads and reads from request threads, so the state is
# only ever touched under this. Events are published outside it: a subscriber that came
# back in here would deadlock on a plain lock and re-enter on a reentrant one.
_LOCK = threading.RLock()
_VIEWERS = 0


# --- what the coach shows --------------------------------------------------


def show_game(session: Session, game_id: int, ply: int = 0) -> dict[str, Any]:
    """Put a stored game on the live board at `ply` half-moves in.

    The moves are replayed from the game's own first position, so a game that did not start
    from the initial array — chess960, an OTB fragment — arrives on the board it was
    actually played on.
    """
    return show_positions(session, [{"game_id": game_id, "ply": ply}])


def show_position(fen: str) -> dict[str, Any]:
    return _show_states([_position_state({"fen": fen}, None)])


def _position_state(entry: Mapping[str, Any], session: Session | None) -> LiveState:
    from backend.services.explorer import read_fen

    state = LiveState(driver=ASSISTANT)
    if entry.get("game_id") is not None:
        if entry.get("fen") is not None:
            raise LiveRequestError("use either game_id or fen for each position")
        game = games_service.get_game(session, int(entry["game_id"]))
        if game is None:
            raise UnknownLiveGameError(f"no game with id {entry['game_id']}")
        target = int(entry.get("ply", 0))
        moves = tuple(game.moves_uci or ())
        if target < 0 or target > len(moves):
            raise LiveRequestError(f"ply {target} is outside game {game.id}")
        board = _board_at(session, game, 0)
        state.game_positions = [{"ply": 0, "fen": board.fen(), "san": None, "uci": None}]
        for ply, uci in enumerate(moves, 1):
            move = board.parse_uci(uci)
            san = board.san(move)
            board.push(move)
            state.game_positions.append({"ply": ply, "fen": board.fen(), "san": san, "uci": uci})
        state.board = _board_at(session, game, target)
        state.game_id, state.ply, state.line = game.id, target, moves
        state.last_move = moves[target - 1] if target else None
    else:
        fen = str(entry.get("fen") or "").strip()
        if not fen:
            raise LiveFenError("a FEN is required")
        try:
            state.board = read_fen(fen)
        except ValueError as exc:
            raise LiveFenError(str(exc)) from None
    state.text = _comment(entry.get("text") or "") or None
    state.arrows = [_arrow(value) for value in _marks(entry.get("arrows") or [], "arrows")]
    state.squares = [_square(value) for value in _marks(entry.get("squares") or [], "squares")]
    return state


def set_up(text: str) -> dict[str, Any]:
    """Put whatever the owner pasted on the board: a FEN, or a PGN whose main line is then
    the line the board steps through.

    A FEN is tried first, since a FEN is never a PGN; anything else is read as a game.
    A PGN with a move that is not legal is refused whole rather than set up as far as the
    mistake, and so is text that names neither a move nor a position. The board lands on
    the end of the line — what was pasted is the position it leads to — with every move
    before it a step back.
    """
    body = str(text or "").strip()
    if not body:
        raise LiveSetupError("paste a FEN or a PGN")
    if len(body) > MAX_SETUP:
        raise LiveSetupError(f"that is more than {MAX_SETUP:,} characters; import it instead")
    return _show_states([_setup_state(body)])


def _setup_state(body: str) -> LiveState:
    import chess.pgn

    from backend.services.explorer import read_fen

    class QuietGameBuilder(chess.pgn.GameBuilder):
        """python-chess logs a bad move as well as recording it; the refusal says it once."""

        def handle_error(self, error: Exception) -> None:
            self.game.errors.append(error)

    state = LiveState(driver=OWNER)
    try:
        state.board = read_fen(body)
        return state
    except ValueError:
        pass

    game = chess.pgn.read_game(io.StringIO(body), Visitor=QuietGameBuilder)
    if game is None:
        raise LiveSetupError("that is neither a FEN nor a PGN")
    if game.errors:
        raise LiveSetupError(f"the PGN does not play: {game.errors[0]}")
    try:
        board = game.board()
    except ValueError as exc:
        raise LiveSetupError(f"the PGN's FEN is not a position: {exc}") from None
    if board.uci_variant != "chess":
        raise LiveSetupError(
            f"{game.headers.get('Variant', board.uci_variant)} is not a variant this board plays"
        )
    moves = [move.uci() for move in game.mainline_moves()]
    if not moves and "FEN" not in game.headers:
        raise LiveSetupError("that is neither a FEN nor a PGN")
    for uci in moves:
        board.push(board.parse_uci(uci))
    state.board = board
    state.line = tuple(moves)
    state.ply = len(moves)
    state.last_move = moves[-1] if moves else None
    return state


def show_positions(session: Session, positions: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Replace the queue atomically; each entry is a FEN or game_id/ply with annotations."""
    if not isinstance(positions, (list, tuple)) or not 1 <= len(positions) <= 100:
        raise LiveRequestError("provide between 1 and 100 positions")
    if any(not isinstance(entry, Mapping) for entry in positions):
        raise LiveRequestError("each position must be an object")
    return _show_states([_position_state(entry, session) for entry in positions])


def _show_states(states: list[LiveState]) -> dict[str, Any]:
    global _STATE, _POSITIONS, _POSITION_INDEX
    with _LOCK:
        _POSITIONS, _POSITION_INDEX = states, 0
        _STATE = deepcopy(states[0])
        _touch()
        payload = _payload()
    return _published(payload)


def select_position(index: int) -> dict[str, Any]:
    """Select a queued position, preserving edits when the user returns to it."""
    global _STATE, _POSITION_INDEX
    with _LOCK:
        if index < 0 or index >= len(_POSITIONS):
            raise LiveRequestError("position index is outside the queue")
        _POSITIONS[_POSITION_INDEX] = deepcopy(_STATE)
        _POSITION_INDEX = index
        _STATE = deepcopy(_POSITIONS[index])
        _touch()
        payload = _payload()
    return _published(payload)


def make_move(uci: str, *, by: str = ASSISTANT) -> dict[str, Any]:
    """Advance the live board by one move, given in UCI (`e2e4`, `e7e8q`).

    Legality is decided by the board as it stands, so neither the owner's drag nor a coach
    walking a line can put the board in a position that does not exist. Playing the
    followed line's own next move keeps the board on that line — anything else is a
    departure from it, and the state says which happened. An empty board is the initial
    position, which is what the page draws for it, so the first move starts from there.
    `by` is who played it: the MCP tool by default, `OWNER` from the page.
    """
    import chess

    text = (uci or "").strip()
    if not text:
        raise IllegalMoveError("a move is required")

    with _LOCK:
        board = _STATE.board if _STATE.board is not None else chess.Board()
        try:
            move = board.parse_uci(text)
        except ValueError as exc:
            raise IllegalMoveError(f"{text!r} is not legal here: {exc}") from None
        if _STATE.board is None:
            _STATE.board = board
        _push(move)
        _STATE.driver = by
        _touch()
        payload = _payload()
    return _published(payload)


def play_line(
    ucis: Sequence[str], *, stand: int | None = None, by: str = ASSISTANT
) -> dict[str, Any]:
    """Advance the board by several moves at once: an engine line clicked on the page.

    One write and one published state for the whole line, so the board jumps to where the
    line leads rather than through every position on the way, and a watcher is told once.
    `stand` is how many of the moves the board stands after: the move that was clicked.
    The rest of the line is not thrown away — it becomes the line ahead, exactly as if it
    had been played and stepped back over, so ▶ walks on through it. Left out, the board
    stands at the end of the line.
    The line is replayed on a copy first: a move that is not legal where it stands is an
    `IllegalMoveError` and the board has not moved at all, not even by the legal moves
    before it. Each move is pushed the way `make_move` pushes one, so a line that happens
    to follow the game on the board stays on it.
    """
    import chess

    wanted = [str(uci).strip() for uci in ucis or () if str(uci).strip()]
    if not wanted:
        raise IllegalMoveError("a line needs at least one move")
    if stand is not None and not 1 <= stand <= len(wanted):
        raise LiveRequestError(f"move {stand} is outside the line, which has {len(wanted)}")

    with _LOCK:
        board = _STATE.board if _STATE.board is not None else chess.Board()
        trial = board.copy(stack=False)
        moves: list[chess.Move] = []
        for text in wanted:
            try:
                move = trial.parse_uci(text)
            except ValueError as exc:
                raise IllegalMoveError(f"{text!r} is not legal here: {exc}") from None
            trial.push(move)
            moves.append(move)
        if _STATE.board is None:
            _STATE.board = board
        for move in moves:
            _push(move)
        for _ in range(len(moves) - (stand if stand is not None else len(moves))):
            _take_back()
        _STATE.driver = by
        _touch()
        payload = _payload()
    return _published(payload)


def go_to(cursor: int) -> dict[str, Any]:
    """Step along the board's line to `cursor` moves from where it starts.

    Back keeps every move it passes as the line ahead; forward replays the line ahead — or,
    on a game or pasted PGN, the line itself. One step back is `cursor - 1`, and the start
    and the end are 0 and the length of `line_moves`.
    """
    with _LOCK:
        board = _STATE.board
        if board is None:
            raise NoLivePositionError("nothing is on the board to step through")
        here = len(board.move_stack)
        end = here + len(_continuation())
        if cursor < 0 or cursor > end:
            raise LiveRequestError(f"move {cursor} is outside the line, which runs 0..{end}")
        if cursor == here:
            return _payload()
        while len(board.move_stack) > cursor:
            _take_back()
        while len(board.move_stack) < cursor:
            _forward()
        _STATE.driver = OWNER
        _touch()
        payload = _payload()
    return _published(payload)


def annotate(
    arrows: Sequence[Any] | None = None,
    squares: Sequence[Any] | None = None,
    text: str | None = None,
) -> dict[str, Any]:
    """Draw on the live board. Each argument replaces what was there; omitting one leaves
    it alone, and passing an empty list or an empty string clears it.

    An arrow is `"e2e4"` or `"e2e4:blue"`, or `{"from": "e2", "to": "e4", "color": "blue"}`;
    a highlight is `"e4"` or `"e4:red"`, or `{"square": "e4", "color": "red"}`.
    """
    if arrows is None and squares is None and text is None:
        raise LiveRequestError("annotate needs arrows, squares or text")

    drawn = None if arrows is None else [_arrow(entry) for entry in _marks(arrows, "arrows")]
    marked = None if squares is None else [_square(entry) for entry in _marks(squares, "squares")]
    comment = None if text is None else _comment(text)

    with _LOCK:
        if drawn is not None:
            _STATE.arrows = drawn
        if marked is not None:
            _STATE.squares = marked
        if comment is not None:
            _STATE.text = comment or None
        _STATE.driver = ASSISTANT
        _touch()
        payload = _payload()
    return _published(payload)


def clear() -> dict[str, Any]:
    """Take everything off the live board. The page draws the initial position for it."""
    with _LOCK:
        _reset()
        _touch()
        payload = _payload()
    return _published(payload)


def get_state() -> dict[str, Any]:
    """The live board as the UI renders it and the coach reads it back. No mutation."""
    with _LOCK:
        return _payload()


# --- who is watching -------------------------------------------------------


def viewer_joined() -> int:
    """One more `/events` socket is connected. Called by the API's socket lifecycle."""
    global _VIEWERS
    with _LOCK:
        _VIEWERS += 1
        return _VIEWERS


def viewer_left() -> int:
    """One fewer. Never negative: a socket that was never counted must not push it under."""
    global _VIEWERS
    with _LOCK:
        _VIEWERS = max(0, _VIEWERS - 1)
        return _VIEWERS


def viewer_count() -> int:
    """How many browsers are currently following the live session."""
    with _LOCK:
        return _VIEWERS


# --- internals -------------------------------------------------------------


def _push(move: chess.Move) -> None:
    """Play a legal move on the board. Called under `_LOCK`, with a board present."""
    board = _STATE.board
    assert board is not None
    played = move.uci()
    following = _on_line() and _STATE.line[_STATE.ply or 0] == played
    board.push(move)
    if following:
        _STATE.ply = (_STATE.ply or 0) + 1
    else:
        _STATE.moves.append(played)
    # The move that was ahead is used up; any other move is a new line, and what was ahead
    # belonged to the old one.
    if _STATE.ahead and _STATE.ahead[0] == played:
        _STATE.ahead.pop(0)
    else:
        _STATE.ahead.clear()
    _STATE.last_move = played
    # The marks named squares of the position that has just been left.
    _STATE.arrows.clear()
    _STATE.squares.clear()


def _on_line() -> bool:
    """Whether the board is still on the game or PGN it follows, with moves of it left."""
    return (
        _STATE.ply is not None
        and not _STATE.moves
        and _STATE.ply < len(_STATE.line)
    )


def _continuation() -> list[str]:
    """What stepping forward replays, in order: what was taken back, carried on by the
    followed line when what was taken back is the start of it."""
    ahead = list(_STATE.ahead)
    if _on_line():
        rest = list(_STATE.line[_STATE.ply or 0 :])
        if rest[: len(ahead)] == ahead:
            return rest
    return ahead


def _take_back() -> None:
    """One move back, kept as the line ahead. Called under `_LOCK` with a move to undo."""
    board = _STATE.board
    assert board is not None
    if _STATE.moves:
        undone = _STATE.moves.pop()
    else:
        _STATE.ply = (_STATE.ply or 0) - 1
        undone = _STATE.line[_STATE.ply]
    board.pop()
    _STATE.ahead.insert(0, undone)
    _STATE.last_move = board.peek().uci() if board.move_stack else None
    _STATE.arrows.clear()
    _STATE.squares.clear()


def _forward() -> None:
    """One move forward along `_continuation`. Called under `_LOCK` with one to play."""
    board = _STATE.board
    assert board is not None
    _push(board.parse_uci(_continuation()[0]))


def _line_payload(board: chess.Board | None) -> dict[str, Any]:
    """The whole line, from where it starts through the cursor to the end of what is ahead,
    in SAN for the move list; the page numbers it from `root_fen`."""
    if board is None:
        return {"root_fen": None, "line_moves": [], "line_cursor": 0}
    walk = board.root()
    moves: list[dict[str, str]] = []
    for move in [*board.move_stack, *_continuation_moves(board)]:
        moves.append({"uci": move.uci(), "san": walk.san(move)})
        walk.push(move)
    return {
        "root_fen": board.root().fen(),
        "line_moves": moves,
        "line_cursor": len(board.move_stack),
    }


def _continuation_moves(board: chess.Board) -> list[chess.Move]:
    """`_continuation` as moves, parsed on a scratch copy so the board itself is untouched."""
    scratch = board.copy(stack=False)
    moves = []
    for uci in _continuation():
        move = scratch.parse_uci(uci)
        scratch.push(move)
        moves.append(move)
    return moves


def _reset() -> None:
    """Back to an empty board. Called under `_LOCK`; the viewer count is not state."""
    global _POSITION_INDEX
    _POSITIONS.clear()
    _POSITION_INDEX = 0
    _STATE.game_positions = []
    _STATE.game_id = None
    _STATE.ply = None
    _STATE.moves = []
    _STATE.ahead = []
    _STATE.last_move = None
    _STATE.arrows = []
    _STATE.squares = []
    _STATE.text = None
    _STATE.driver = None
    _STATE.board = None
    _STATE.line = ()
    _touch()


def _touch() -> None:
    _STATE.updated_at = utcnow()


def _payload() -> dict[str, Any]:
    """The whole state, as both the `/live` response and the `live.updated` event."""
    board = _STATE.board
    return {
        "active": board is not None,
        "position_index": _POSITION_INDEX,
        "position_count": len(_POSITIONS),
        "game_positions": deepcopy(_STATE.game_positions),
        "game_id": _STATE.game_id,
        "ply": _STATE.ply,
        "fen": board.fen() if board is not None else None,
        "turn": _turn(board),
        **_line_payload(board),
        "moves": list(_STATE.moves),
        "last_move": _STATE.last_move,
        "arrows": [dict(arrow) for arrow in _STATE.arrows],
        "squares": [dict(square) for square in _STATE.squares],
        "text": _STATE.text,
        "driver": _STATE.driver if board is not None else None,
        "viewer_count": _VIEWERS,
        "updated_at": _STATE.updated_at.isoformat() if _STATE.updated_at else None,
    }


def _published(payload: dict[str, Any]) -> dict[str, Any]:
    """Announce a mutation, outside the lock, and hand the caller what it published."""
    events_service.emit({"event": EVENT_LIVE_UPDATED, **payload})
    return payload


def _turn(board: chess.Board | None) -> str | None:
    if board is None:
        return None
    import chess

    return str(Color.WHITE if board.turn == chess.WHITE else Color.BLACK)


def _board_at(session: Session, game: Game, ply: int) -> chess.Board:
    """The game's position after `ply` half-moves, replayed from where it started."""
    import chess

    from backend.services.import_service import CHESS960_VARIANTS

    initial = session.scalar(
        select(Position.fen)
        .join(GamePosition, GamePosition.position_id == Position.id)
        .where(GamePosition.game_id == game.id, GamePosition.ply == 0)
    )
    chess960 = (game.variant or "").lower() in CHESS960_VARIANTS
    board = chess.Board(initial, chess960=chess960) if initial else chess.Board(chess960=chess960)
    board.chess960 = board.chess960 or board.has_chess960_castling_rights()
    for uci in (game.moves_uci or ())[:ply]:
        board.push(board.parse_uci(uci))
    return board


def _marks(values: Sequence[Any], field_name: str) -> list[Any]:
    if isinstance(values, str | bytes) or not isinstance(values, Sequence):
        raise LiveRequestError(f"{field_name} is a list, not {type(values).__name__}")
    entries = [value for value in values if value not in (None, "")]
    if len(entries) > MAX_MARKS:
        raise LiveRequestError(f"{field_name} carries more than {MAX_MARKS} marks")
    return entries


def _arrow(value: Any) -> dict[str, str]:
    if isinstance(value, Mapping):
        origin = value.get("from") or value.get("orig")
        target = value.get("to") or value.get("dest")
        color = value.get("color") or value.get("brush") or ARROW_COLOR
        return {
            "from": _square_name(origin, "arrow"),
            "to": _square_name(target, "arrow"),
            "color": _color(color),
        }
    text, _, color = str(value).strip().partition(":")
    if len(text) != 4:
        raise LiveRequestError(f"{value!r} is not an arrow; write one as 'e2e4' or 'e2e4:blue'")
    return {
        "from": _square_name(text[:2], "arrow"),
        "to": _square_name(text[2:], "arrow"),
        "color": _color(color or ARROW_COLOR),
    }


def _square(value: Any) -> dict[str, str]:
    if isinstance(value, Mapping):
        name = value.get("square") or value.get("key")
        color = value.get("color") or value.get("brush") or SQUARE_COLOR
        return {"square": _square_name(name, "highlight"), "color": _color(color)}
    text, _, color = str(value).strip().partition(":")
    return {"square": _square_name(text, "highlight"), "color": _color(color or SQUARE_COLOR)}


def _square_name(value: Any, kind: str) -> str:
    import chess

    name = str(value or "").strip().casefold()
    if name not in chess.SQUARE_NAMES:
        raise LiveRequestError(f"{value!r} is not a square of the board ({kind})")
    return name


def _color(value: Any) -> str:
    name = str(value or "").strip().casefold()
    if name not in COLORS:
        raise LiveRequestError(f"unknown colour {value!r}; it is one of {', '.join(COLORS)}")
    return name


def _comment(text: str) -> str:
    body = str(text).strip()
    if len(body) > MAX_TEXT:
        raise LiveRequestError(f"a live comment is at most {MAX_TEXT} characters")
    return body
