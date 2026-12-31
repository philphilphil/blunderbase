"""The live session: the one board the owner and their assistant share.

The page calls it Board: an analysis board that is always there, which the owner plays on
from the browser and the assistant drives over MCP. This module is what keeps the two
looking at the same position. There is exactly one board because there is exactly one
owner: the game and ply they are being shown, a pasted FEN or PGN, or an ad-hoc FEN with
the moves played on top of it, plus the arrows, highlights and comment drawn over it.

The board stands in **one line of a tree** (`services.live_tree`). Taking a move back keeps
it as the line ahead, so stepping forward replays it; playing anything else from there makes
a side line of it, and the line that was left stays to be gone back into. `line_moves` and
`line_cursor` are the line the board is in, whichever that is.
A board nobody has set up is empty (`active` false) and the page draws the initial
position for it; the first move played on it starts from there.

Every mutation publishes `live.updated` carrying the whole new state through
`services.events`, which is what the `/events` sockets hand to the browser. The state
lives here rather than in the socket, so a refresh or a reconnect restores it: the page
fetches `/live` once and follows the events from there.

**Live moves are ephemeral.** Nothing here writes a `Game`, a `Position` or a `MoveEval`;
what the owner wants to keep goes into a note, which takes the whole board along (`snapshot`)
and can put it back (`open_board`). The board then belongs to that note, until something else
is put on it, and knows whether its lines are still the ones the note has (`saved_as`).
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
from backend.services.live_tree import ROOT, MoveTree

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


class UnknownLiveNoteError(LiveError, LookupError):
    """No note with that id to open."""


@dataclass
class LiveState:
    """The live board and what is drawn on it.

    `tree` is the board itself: every move on it and where it stands among them, or None for
    a board nobody has set up. `follows` says that its given moves are a line with an end of
    its own: a stored game (`game_id`) or a pasted PGN. The payload's `ply` is then how far
    into that line the board is and `moves` what has been played beyond it, so an empty
    `moves` means the board still *is* the game at `ply` and a non-empty one means it has
    left it. An ad-hoc position has no `ply` and counts its own moves from the FEN it was
    given.
    """

    tree: MoveTree | None = None
    follows: bool = False
    game_id: int | None = None
    # What the game or the PGN says about itself, for the copy of the board as a PGN.
    headers: dict[str, str] = field(default_factory=dict)
    arrows: list[dict[str, str]] = field(default_factory=list)
    squares: list[dict[str, str]] = field(default_factory=list)
    text: str | None = None
    updated_at: datetime | None = None
    # Who last changed the board: `ASSISTANT` (the MCP tools) or `OWNER` (the page). The page
    # says the board is on air only while the assistant is the one driving it.
    driver: str | None = None
    game_positions: list[dict[str, Any]] = field(default_factory=list)
    # The note this board was saved in or opened from, the move it is about, and the lines
    # the note has. Where the board stands is not part of it: stepping changes nothing.
    note_id: int | None = None
    note_at: int = ROOT
    note_lines: tuple[tuple[int, str], ...] = ()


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
        tree = MoveTree(_start_board(session, game))
        state.game_positions = [{"ply": 0, "fen": tree.board.fen(), "san": None, "uci": None}]
        stops = [ROOT]
        for ply, uci in enumerate(moves, 1):
            stops.append(tree.play(tree.board.parse_uci(uci), given=True))
            san = tree.moves[tree.at].san
            state.game_positions.append(
                {"ply": ply, "fen": tree.board.fen(), "san": san, "uci": uci}
            )
        tree.go(stops[target])
        state.tree, state.follows, state.game_id = tree, True, game.id
        state.headers = games_service.current_headers(game)
    else:
        fen = str(entry.get("fen") or "").strip()
        if not fen:
            raise LiveFenError("a FEN is required")
        try:
            state.tree = MoveTree(read_fen(fen))
        except ValueError as exc:
            raise LiveFenError(str(exc)) from None
    state.text = _comment(entry.get("text") or "") or None
    state.arrows = [_arrow(value) for value in _marks(entry.get("arrows") or [], "arrows")]
    state.squares = [_square(value) for value in _marks(entry.get("squares") or [], "squares")]
    return state


def set_up(text: str) -> dict[str, Any]:
    """Put whatever the owner pasted on the board: a FEN, or a PGN with its side lines, whose
    main line is then the line the board steps through.

    A FEN is tried first, since a FEN is never a PGN; anything else is read as a game.
    A PGN with a move that is not legal is refused whole rather than set up as far as the
    mistake, and so is text that names neither a move nor a position. The board lands on
    the end of the main line — what was pasted is the position it leads to — with every move
    before it a step back. Comments are left out: the board has nowhere to show them.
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
        state.tree = MoveTree(read_fen(body))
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
    if not game.variations and "FEN" not in game.headers:
        raise LiveSetupError("that is neither a FEN nor a PGN")
    tree = MoveTree(board)
    tree.add_variations(game)
    tree.go(tree.line()[-1].id if game.variations else ROOT)
    state.tree, state.follows, state.headers = tree, True, dict(game.headers)
    return state


def open_board(
    session: Session,
    *,
    note_id: int | None = None,
    game_id: int | None = None,
    pgn: str | None = None,
    fen: str | None = None,
    ply: int = 0,
    moves: Sequence[str] = (),
    lines: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    """Put what the owner has in front of them on another page on the board.

    A note (`note_id`), a stored game, a `pgn` that is no game of the library, or a position,
    which is the initial one where no `fen` is named. `lines` (`base_ply` and `moves`) go on
    as side lines, and the board stands `moves` beyond `ply`. A line that does not play is
    taken as far as it does: a pinned line can be older than its game.

    What was on the board is gone, which is the caller's to ask about.
    """
    if note_id is not None:
        state = _note_state(session, int(note_id))
        if state.tree is not None:
            state.note_id, state.note_at = int(note_id), state.tree.at
            state.note_lines = state.tree.lines()
        return _show_states([state])
    if game_id is not None:
        state = _position_state({"game_id": game_id}, session)
    elif pgn is not None:
        state = _setup_state(pgn)
    else:
        state = _position_state({"fen": fen}, None) if fen else LiveState()
    state.driver = OWNER
    if state.tree is None:
        import chess

        state.tree = MoveTree(chess.Board())
    tree = state.tree
    stops = [ROOT, *(move.id for move in tree.moves.values() if move.given and move.id != ROOT)]
    if not 0 <= ply < len(stops):
        raise LiveRequestError(f"ply {ply} is outside the game, which has {len(stops) - 1}")
    for line in lines:
        base = int(line["base_ply"])
        if 0 <= base < len(stops):
            tree.add_line(stops[base], line["moves"])
    tree.head_on()
    tree.add_line(stops[ply], moves)
    return _show_states([state])


def _note_state(session: Session, note_id: int) -> LiveState:
    """The board a note was saved from, or, for one written elsewhere, its own position: in
    its game where it has one, with the line it hangs off."""
    from backend.services import notes as notes_service

    note = notes_service.get_note(session, note_id)
    if note is None:
        raise UnknownLiveNoteError(f"no note with id {note_id}")
    kept = note.board
    if kept is not None:
        try:
            tree = MoveTree.load(kept)
        except (ValueError, LookupError, TypeError) as exc:
            raise LiveRequestError(f"the board of this note cannot be read: {exc}") from None
        state = LiveState(
            tree=tree,
            follows=bool(kept.get("follows")),
            headers=dict(kept.get("headers") or {}),
            arrows=list(kept.get("arrows") or ()),
            squares=list(kept.get("squares") or ()),
            driver=OWNER,
        )
        if kept.get("game") and note.game_id is not None:
            _follow_again(session, state, note.game_id)
        return state

    if note.game_id is not None and note.ply is not None:
        if not notes_service.left_its_line(session, note):
            line = note.line
            state = _position_state(
                {"game_id": note.game_id, "ply": line.base_ply if line else note.ply}, session
            )
            tree = state.tree
            if line is not None and tree is not None:
                end = tree.at
                tree.add_line(end, notes_service.line_moves(line))
                walked = [end, *(move.id for move in tree.path() if not move.given)]
                tree.go(walked[min(note.ply - line.base_ply, len(walked) - 1)])
            state.driver = OWNER
            return state
    if note.position is None:
        raise LiveRequestError("this note is not about a position")
    state = _position_state({"fen": note.position.fen}, None)
    state.driver = OWNER
    return state


def _follow_again(session: Session, state: LiveState, game_id: int) -> None:
    """Follow the stored game a kept board was following, if it still begins with those moves.

    A correspondence game goes on after the note was written, and one can be taken back; where
    the two have parted, the board follows its own line the way it follows a pasted PGN.
    """
    stored = _position_state({"game_id": game_id}, session)
    if state.tree is None or stored.tree is None:  # pragma: no cover - both have one
        return
    ours, theirs = state.tree.given(), stored.tree.given()
    if state.tree.start.fen() == stored.tree.start.fen() and theirs[: len(ours)] == ours:
        state.game_id = stored.game_id
        state.headers = stored.headers
        state.game_positions = stored.game_positions


def snapshot(*, for_its_note: bool = False, at_epd: str | None = None) -> dict[str, Any] | None:
    """The board as a note keeps it, or None while there is nothing on it.

    Only `board` is kept. `fen` and `game_id` are for the note to tell whether it is about this
    board: a game that is deleted has its id handed out again. `note_id` is the note the board
    belongs to, and the rest is for `saved_as`.

    `for_its_note` keeps it standing at the move that note is about, while that is there, and
    not where the owner has stepped to since. `at_epd` keeps it standing at that position, and
    is None where no line on the board reaches it.
    """
    with _LOCK:
        tree = _STATE.tree
        if tree is None:
            return None
        about = _STATE.note_at if for_its_note and _STATE.note_at in tree.moves else tree.at
        if at_epd is not None:
            found = tree.find(at_epd)
            if found is None:
                return None
            about = found
        return {
            "fen": at_epd or tree.board.fen(),
            "game_id": _STATE.game_id,
            "note_id": _STATE.note_id,
            "tree": tree,
            "at": about,
            "lines": tree.lines(),
            "board": {
                **tree.dump(about),
                "follows": _STATE.follows,
                "headers": dict(_STATE.headers),
                "arrows": [dict(arrow) for arrow in _STATE.arrows],
                "squares": [dict(square) for square in _STATE.squares],
            },
        }


def positions() -> tuple[int | None, list[tuple[int | None, int, bool, str]]]:
    """The game the board follows, and every position on the board in reading order: the id of
    the move that leads to it (None for the start), how many moves deep it is, whether that move
    is one the board was set up with, and the position as an EPD. A board with nothing on it is
    at the starting position, as the page draws it."""
    import chess

    with _LOCK:
        if _STATE.tree is None:
            return None, [(None, 0, True, chess.Board().epd())]
        return _STATE.game_id, [
            (move.id or None, depth, move.given, epd)
            for move, depth, epd in _STATE.tree.positions()
        ]


def saved_as(note_id: int, snapshot: Mapping[str, Any]) -> None:
    """The board belongs to this note, which has the lines of `snapshot`.

    Not where the board has been replaced since the snapshot. A move played since is one the
    note does not have.
    """
    with _LOCK:
        if _STATE.tree is not snapshot["tree"]:
            return
        _STATE.note_id, _STATE.note_at = note_id, snapshot["at"]
        _STATE.note_lines = snapshot["lines"]
        payload = _payload()
    _published(payload)


def forget_note(note_id: int) -> None:
    """Let go of a note that has just been deleted: there is nothing left to update, and its
    id can be handed out again."""
    with _LOCK:
        for state in _POSITIONS:
            if state.note_id == note_id:
                state.note_id = None
        if _STATE.note_id != note_id:
            return
        _STATE.note_id = None
        payload = _payload()
    _published(payload)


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
        tree = _STATE.tree or MoveTree(chess.Board())
        try:
            move = tree.board.parse_uci(text)
        except ValueError as exc:
            raise IllegalMoveError(f"{text!r} is not legal here: {exc}") from None
        tree.play(move)
        _STATE.tree = tree
        _moved(by)
        payload = _payload()
    return _published(payload)


def play_line(
    ucis: Sequence[str], *, stand: int | None = None, by: str = ASSISTANT
) -> dict[str, Any]:
    """Advance the board by several moves at once: an engine line clicked on the page.

    One write and one published state for the whole line, so the board jumps to where the
    line leads rather than through every position on the way, and a watcher is told once.
    `stand` is how many of the moves the board stands after: the move that was clicked.
    The rest of the line is not thrown away — it becomes the line ahead, so ▶ walks on
    through it — but it is not a line the owner has walked either, so it does not outlive
    another move played anywhere before it (`MoveTree.play`). Left out, the board stands at
    the end of the line.
    The line is replayed on a copy first: a move that is not legal where it stands is an
    `IllegalMoveError` and the board has not moved at all, not even by the legal moves
    before it. Each move is played the way `make_move` plays one, so a line that happens
    to follow the game on the board stays on it.
    """
    import chess

    wanted = [str(uci).strip() for uci in ucis or () if str(uci).strip()]
    if not wanted:
        raise IllegalMoveError("a line needs at least one move")
    if stand is not None and not 1 <= stand <= len(wanted):
        raise LiveRequestError(f"move {stand} is outside the line, which has {len(wanted)}")

    if stand is None:
        stand = len(wanted)

    with _LOCK:
        tree = _STATE.tree or MoveTree(chess.Board())
        trial = tree.board.copy(stack=False)
        moves: list[chess.Move] = []
        for text in wanted:
            try:
                move = trial.parse_uci(text)
            except ValueError as exc:
                raise IllegalMoveError(f"{text!r} is not legal here: {exc}") from None
            trial.push(move)
            moves.append(move)
        stops = [
            tree.play(move, seen=index <= stand) for index, move in enumerate(moves, start=1)
        ]
        tree.go(stops[stand - 1])
        _STATE.tree = tree
        _moved(by)
        payload = _payload()
    return _published(payload)


def go_to(cursor: int) -> dict[str, Any]:
    """Step along the board's line to `cursor` moves from where it starts.

    Back keeps every move it passes as the line ahead; forward replays the line ahead — or,
    on a game or pasted PGN, the line itself. One step back is `cursor - 1`, and the start
    and the end are 0 and the length of `line_moves`.
    """
    with _LOCK:
        stops = [ROOT, *(move.id for move in _tree().line())]
        if cursor < 0 or cursor >= len(stops):
            raise LiveRequestError(
                f"move {cursor} is outside the line, which runs 0..{len(stops) - 1}"
            )
        moved = _stand_after(stops[cursor])
        payload = _payload()
    return _published(payload) if moved else payload


def go_to_move(move_id: int) -> dict[str, Any]:
    """Stand after any move on the board, in whichever line it is; that line is then the
    one the board steps through."""
    with _LOCK:
        moved = _stand_after(_named(move_id))
        payload = _payload()
    return _published(payload) if moved else payload


def remove_moves(move_id: int, *, after: bool = False) -> dict[str, Any]:
    """Take a move and everything played after it off the board, or with `after` only what
    follows it.

    Where that is the line that led on, the next one played from the same position takes its
    place. The moves of the game or the PGN the board follows stay: without them `ply` would
    count along a line that is not there any more.
    """
    with _LOCK:
        tree = _tree()
        move = tree.moves[_named(move_id)]
        if move.given:
            raise LiveRequestError("the moves the board was set up with cannot be removed")
        stood = tree.at
        for key in list(move.children) if after else [move.id]:
            tree.remove(key)
        if tree.at != stood:
            _moved(OWNER)
        else:
            _STATE.driver = OWNER
            _touch()
        payload = _payload()
    return _published(payload)


def promote_line(move_id: int) -> dict[str, Any]:
    """Make the line a move is in the main line, and what was the main line a side line of it.

    The board stays where it is. A followed game can be stood aside like any other line: its
    moves are still the given ones, which is what `ply` counts, so nothing about following it
    changes, and it is promoted back the same way.
    """
    with _LOCK:
        _tree().promote(_named(move_id))
        _STATE.driver = OWNER
        _touch()
        payload = _payload()
    return _published(payload)


def forget_games(game_ids: Sequence[int]) -> None:
    """Let go of games that have just been deleted, on the board and in the queue.

    The moves and the headers stay: the board then follows its line the way it follows a
    pasted PGN, and a note taken from it keeps the position. Still naming the game it would
    refuse that note, and SQLite hands the highest id out again, so after the next import the
    board would claim to follow a game that was never on it.
    """
    gone = set(game_ids)
    with _LOCK:
        for state in _POSITIONS:
            if state.game_id in gone:
                state.game_id = None
        if _STATE.game_id not in gone:
            return
        _STATE.game_id = None
        _touch()
        payload = _payload()
    _published(payload)


def pgn() -> str:
    """Everything on the board as a PGN: the main line, the side lines and, where the board
    follows a game or a pasted PGN, what that says about itself."""
    with _LOCK:
        return _tree().pgn(_STATE.headers)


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


def _tree() -> MoveTree:
    """The moves on the board. Called under `_LOCK`."""
    if _STATE.tree is None:
        raise NoLivePositionError("nothing is on the board to step through")
    return _STATE.tree


def _named(move_id: int) -> int:
    """The id of a move that is on the board now, or a refusal: the page can name one of a
    board that has been replaced since."""
    if move_id == ROOT or move_id not in _tree().moves:
        raise LiveRequestError("that move is not on the board any more")
    return move_id


def _stand_after(move_id: int) -> bool:
    """Put the board after a move and say whether it moved. Called under `_LOCK`."""
    tree = _tree()
    if tree.at == move_id:
        return False
    tree.go(move_id)
    _moved(OWNER)
    return True


def _moved(by: str) -> None:
    """The board stands somewhere else now, which is `by`'s doing. Called under `_LOCK`."""
    # The marks named squares of the position that has just been left.
    _STATE.arrows.clear()
    _STATE.squares.clear()
    _STATE.driver = by
    _touch()


def _tree_payload() -> dict[str, Any]:
    """Where the board stands, the line it is in, and the tree that line is part of.

    `line_moves` runs from `root_fen` through the cursor to the end of what is ahead.
    `movetext` is the same line as far as the board: what a note says that has no game to
    keep the moves with.
    """
    tree = _STATE.tree
    if tree is None:
        return {
            "ply": None,
            "fen": None,
            "turn": None,
            "root_fen": None,
            "line_moves": [],
            "line_cursor": 0,
            "moves": [],
            "last_move": None,
            "movetext": "",
            "tree": [],
            "at": None,
        }
    path = tree.path()
    return {
        "ply": sum(move.given for move in path) if _STATE.follows else None,
        "fen": tree.board.fen(),
        "turn": _turn(tree.board),
        "root_fen": tree.start.fen(),
        "line_moves": [{"uci": move.uci, "san": move.san} for move in tree.line()],
        "line_cursor": len(path),
        "moves": [move.uci for move in path if not move.given],
        "last_move": path[-1].uci if path else None,
        "movetext": tree.movetext(),
        "tree": tree.payload(),
        "at": path[-1].id if path else None,
    }


def _reset() -> None:
    """Back to an empty board. Called under `_LOCK`; the viewer count is not state."""
    global _STATE, _POSITION_INDEX
    _POSITIONS.clear()
    _POSITION_INDEX = 0
    _STATE = LiveState()


def _touch() -> None:
    _STATE.updated_at = utcnow()


def _payload() -> dict[str, Any]:
    """The whole state, as both the `/live` response and the `live.updated` event."""
    active = _STATE.tree is not None
    return {
        "active": active,
        "position_index": _POSITION_INDEX,
        "position_count": len(_POSITIONS),
        "game_positions": deepcopy(_STATE.game_positions),
        "game_id": _STATE.game_id,
        **_tree_payload(),
        "arrows": [dict(arrow) for arrow in _STATE.arrows],
        "squares": [dict(square) for square in _STATE.squares],
        "text": _STATE.text,
        "driver": _STATE.driver if active else None,
        "viewer_count": _VIEWERS,
        "note_id": _STATE.note_id,
        "note_saved": (
            _STATE.note_id is not None
            and _STATE.tree is not None
            and _STATE.tree.lines() == _STATE.note_lines
        ),
        "updated_at": _STATE.updated_at.isoformat() if _STATE.updated_at else None,
    }


def _published(payload: dict[str, Any]) -> dict[str, Any]:
    """Announce a mutation, outside the lock, and hand the caller what it published."""
    events_service.emit({"event": EVENT_LIVE_UPDATED, **payload})
    return payload


def _turn(board: chess.Board) -> str:
    import chess

    return str(Color.WHITE if board.turn == chess.WHITE else Color.BLACK)


def _start_board(session: Session, game: Game) -> chess.Board:
    """The position the game started from."""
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
