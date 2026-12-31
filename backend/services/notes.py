"""The coach's memory: notes, the variations they hang off, and getting both back out.

Three things live here, and they are one module because they are one feature. A **note** is
text, symbols on a move, arrows on its board, or any of these together, plus tags, with up
to three anchors (a game, a position, a variation); a **line**
is a variation off a stored game, which exists so that a note about one has something
durable to point at; and the **export** turns either into Markdown or PGN, which is how the
memory leaves this program for a coach, a printout or another tool.

The rules worth knowing before reading the code:

* `ply` is a half-move *count*, never a move index: `ply == 0` is the starting position and
  `ply == n` is the position after n half-moves. On a line it is on the same scale as the
  line's `base_ply`, so `base_ply + k` is the position k moves into the variation. One
  scale for both is what lets the UI jump to a note without asking which kind it is.
* A line is stored once per branch point, longest wins — `save_line` folds a line that is
  the head of a stored one into it, the same rule the move list applies to the variations
  it keeps for the session.
* Free-text search goes through FTS5 where the SQLite has it and falls back to a scan where
  it does not; tags and symbols are always matched in Python (see `SCAN_LIMIT`).
* A symbol is a verdict on one move of one game, where text and drawings are about a
  position. So symbols are shown and exported on that move alone: never in another game
  that reaches the position, never in the explorer, and not in the note's own game once it
  no longer has the move there (`strays`).
* For the same reason a deleted game takes its symbols along and leaves the text and the
  drawings on its positions behind (`release_from_games`).
* Every write announces itself on the `/events` stream after the commit, never before.
"""

from __future__ import annotations

import io
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any
from weakref import WeakKeyDictionary

from sqlalchemy import ColumnElement, and_, case, delete, false, func, or_, select, text, update
from sqlalchemy.exc import DatabaseError
from sqlalchemy.orm import Session

from backend.db.enums import NoteSource
from backend.db.fts import NOTES_FTS, notes_fts_exists
from backend.db.models import Game, GamePosition, Line, Note, Position
from backend.db.types import utcnow
from backend.services import events as events_service
from backend.services import games as games_service
from backend.services import note_symbols
from backend.services.explorer import find_position, get_or_create_position, normalize_fen
from backend.services.live_tree import MoveTree

if TYPE_CHECKING:  # pragma: no cover - typing only
    import chess

# A tag is matched after the row is read rather than in SQL: `notes.tags` is a plain JSON
# column, and searching inside one means a full scan through SQLite's JSON functions
# either way. Coach memory is small; this is the cheap half of the trade.
SCAN_LIMIT = 5000

# A note the coach writes has to show up in the open UI without a refresh, so both of the
# writes announce themselves on the `/events` stream. Emitted after the commit, never
# before: a note that was rolled back was never written.
EVENT_NOTE_CREATED = "note.created"
EVENT_NOTE_UPDATED = "note.updated"
EVENT_NOTE_DELETED = "note.deleted"
EVENT_LINE_CREATED = "line.created"
EVENT_LINE_DELETED = "line.deleted"

# Why a note is refused, said the same way by the write and by the rewrite.
EMPTY_NOTE = "a note needs text, a symbol or something drawn on the board"
SYMBOLS_NEED_A_MOVE = "symbols belong to a move: name the game and the ply after the move"
SHAPES_NEED_A_POSITION = "arrows and circles need a position to be drawn on"
LINE_NEEDS_A_GAME = "a line needs the game_id it branches off"
STRAY_NOTE = "this note's move is no longer in its game; write a new note on the move you mean"

# What "worth re-reading" means. A position note whose position turned up in a game
# imported inside the window is news; any note nobody has touched in three weeks is a
# reminder. Both are deliberately generous — this is a nudge, not a queue.

# The scopes a listing can be narrowed to, by which anchors a note carries.
SCOPES = ("game", "position", "line", "free")

# One export format's media type and the name the browser saves it under.
EXPORT_FORMATS: dict[str, tuple[str, str]] = {
    "md": ("text/markdown; charset=utf-8", "blunderbase-notes.md"),
    "pgn": ("application/x-chess-pgn; charset=utf-8", "blunderbase-notes.pgn"),
}

# A word as FTS5 tokenizes one. Anything else in a query — punctuation, a stray quote — is
# a separator, which is also what keeps a query from being an FTS expression injection.
_WORD = re.compile(r"\w+", re.UNICODE)

# Whether a given database carries the notes index, asked once per Engine. Weak keys so a
# test's throwaway engine does not keep an entry alive after it is disposed.
_FTS_READY: WeakKeyDictionary[Any, bool] = WeakKeyDictionary()


class NoteNotFoundError(LookupError):
    """No note with that id."""


class LineNotFoundError(LookupError):
    """No line with that id."""


class UnknownGameError(LookupError):
    """No game to hang the line or the note off."""


# --- lines -----------------------------------------------------------------


def save_line(session: Session, game_id: int, base_ply: int, moves: Sequence[str]) -> Line:
    """Persist a variation off a game, folding it into an overlapping one.

    Two lines off the same position where one is the head of the other are one line walked
    twice: a line already covered by a stored one returns that one untouched, and one that
    continues a stored line extends it where it stands. Anything else is a new line.

    The moves are replayed against the game before anything is written, so a line that
    could not have been played is a `ValueError` rather than a row nothing can render.
    """
    game = session.get(Game, int(game_id))
    if game is None:
        raise UnknownGameError(f"no game with id {game_id}")

    wanted = _clean_moves(moves)
    if not wanted:
        raise ValueError("a line needs at least one move")
    base = int(base_ply)
    if base < 0 or base > game.ply_count:
        raise ValueError(f"base_ply {base} is outside game {game.id}")
    # Raises on an illegal continuation, which is the whole reason it runs here. It also
    # spells the line the one way this game spells moves (`_spelled`): castling arrives as
    # `e1g1` from an engine or an assistant and as `e1h1` from an older browser, and two
    # spellings of one line must fold into one row rather than sit side by side.
    start = _board_at(game, base)
    wanted = _spelled(start, wanted)

    stored = list(
        session.scalars(
            select(Line).where(Line.game_id == game.id, Line.base_ply == base).order_by(Line.id)
        )
    )
    spelled = {line.id: _spelled_leniently(start, line.moves or ()) for line in stored}
    for line in stored:
        if _is_prefix(wanted, spelled[line.id]):
            return line
    for line in stored:
        if _is_prefix(spelled[line.id], wanted):
            line.moves = wanted
            line.updated_at = utcnow()
            session.commit()
            _announce_line(session, EVENT_LINE_CREATED, line)
            return line

    line = Line(game_id=game.id, base_ply=base, moves=wanted)
    session.add(line)
    session.commit()
    _announce_line(session, EVENT_LINE_CREATED, line)
    return line


def get_lines(session: Session, game_id: int) -> list[Line]:
    """Every stored variation off a game, in the order they branch."""
    return list(
        session.scalars(
            select(Line).where(Line.game_id == int(game_id)).order_by(Line.base_ply, Line.id)
        )
    )


def delete_line(session: Session, line_id: int) -> bool:
    """Unpin a line. Its notes survive with `line_id` cleared — see `_take_off_line`."""
    line = session.get(Line, int(line_id))
    if line is None:
        return False
    game_id, gone = line.game_id, line.id
    emptied = _take_off_line(session, line, list(line.notes), line_moves(line))
    session.delete(line)
    session.commit()
    _announce_emptied(emptied, game_id, gone)
    events_service.emit({"event": EVENT_LINE_DELETED, "line_id": gone, "game_id": game_id})
    return True


def shorten_line(session: Session, line_id: int, length: int) -> Line | None:
    """Keep only the first `length` moves of a line. None for no such line.

    Notes on the moves cut off leave the line as they would if it were unpinned
    (`_take_off_line`); the ones up to the cut stay as they are.

    What is left may be another stored line, or the start of one, and a line is stored once
    (`save_line`): the remaining notes then move to that one, this row goes, and that one is
    returned — so the id that comes back may not be the id that was asked for.
    """
    line = session.get(Line, int(line_id))
    if line is None:
        return None
    moves = line_moves(line)
    keep = int(length)
    if not 1 <= keep <= len(moves):
        raise ValueError(f"length {keep} is outside line {line.id}, which has {len(moves)} moves")
    if keep == len(moves):
        return line

    game_id, asked = line.game_id, line.id
    tip = line.base_ply + keep
    cut = [note for note in line.notes if note.ply is not None and note.ply > tip]
    emptied = _take_off_line(session, line, cut, moves)

    wanted = moves[:keep]
    start = _board_at(line.game, line.base_ply)
    others = session.scalars(
        select(Line)
        .where(Line.game_id == game_id, Line.base_ply == line.base_ply, Line.id != asked)
        .order_by(Line.id)
    )
    survivor = next(
        (
            other
            for other in others
            if _is_prefix(wanted, _spelled_leniently(start, other.moves or ()))
        ),
        None,
    )
    if survivor is None:
        line.moves = wanted
        line.updated_at = utcnow()
    else:
        # Moved through the relationship, so that deleting the row does not null them.
        for note in list(line.notes):
            if note not in session.deleted:
                note.line = survivor
        session.delete(line)
    session.commit()

    _announce_emptied(emptied, game_id, asked)
    if survivor is not None:
        events_service.emit({"event": EVENT_LINE_DELETED, "line_id": asked, "game_id": game_id})
    kept = line if survivor is None else survivor
    _announce_line(session, EVENT_LINE_CREATED, kept)
    return kept


def line_payload(session: Session, line: Line, *, with_notes: bool = False) -> dict[str, Any]:
    """One line as an API response: the moves in UCI, and the same line in SAN."""
    payload: dict[str, Any] = {
        "id": line.id,
        "game_id": line.game_id,
        "base_ply": line.base_ply,
        "moves": line_moves(line),
        "sans": line_sans(line),
        "created_at": line.created_at.isoformat(),
        "updated_at": line.updated_at.isoformat(),
    }
    if with_notes:
        notes = sorted(line.notes, key=lambda note: (note.ply is None, note.ply or 0, note.id))
        payload["notes"] = note_payloads(session, notes)
    return payload


def line_sans(line: Line) -> list[str]:
    """The line in SAN, derived rather than stored, so it cannot disagree with the game.

    Lenient on purpose: a line whose game was re-imported with different moves renders as
    far as it still replays instead of failing the whole payload.
    """
    game = line.game
    if game is None:
        return []
    board = _board_at(game, line.base_ply)
    sans: list[str] = []
    for uci in line.moves or ():
        try:
            move = board.parse_uci(uci)
        except ValueError:
            break
        sans.append(board.san(move))
        board.push(move)
    return sans


def line_moves(line: Line) -> list[str]:
    """The line's UCI in the spelling its game uses — `e1g1` castling outside chess960.

    A line pinned by an older browser was stored king-takes-rook (`e1h1`); read back as
    stored it matched neither the engine's lines nor a line the reader walks today, so the
    walk never claimed it. Spelled on the way out instead of rewritten in place, and as
    leniently as `line_sans`: a tail that no longer replays is handed back as it was stored.
    """
    game = line.game
    if game is None:
        return list(line.moves or ())
    return _spelled_leniently(_board_at(game, line.base_ply), line.moves or ())


# --- notes -----------------------------------------------------------------


def save_note(
    session: Session,
    text_body: str,
    tags: Sequence[str] = (),
    *,
    game_id: int | None = None,
    fen: str | None = None,
    ply: int | None = None,
    line_id: int | None = None,
    line: dict[str, Any] | None = None,
    source: NoteSource | str = NoteSource.WEB,
    from_live: bool = False,
    live_moves: bool = False,
    keep_board: bool = False,
    symbols: Sequence[str] = (),
    shapes: Sequence[Mapping[str, Any]] = (),
) -> Note:
    """Write a coach note, against as much of a position as the caller could name.

    Every anchor is optional and they compose. `fen` is resolved to a Position — one is
    created if no game ever reached it, because a note about a position is worth keeping
    before the owner has played it and the row is what a later import joins onto. `line`
    (`{game_id, base_ply, moves}`) is persisted through `save_line` first: a note on a
    variation always pins it, since a note pointing at a line nobody kept would be a note
    about nothing.

    `from_live` snapshots the board the coach and the owner are looking at: the FEN, the
    game it is following, and the moves played beyond it as a line. It fills in only what
    the caller did not name. Where the note is not on the game the board follows, or there is
    none, no line keeps the moves, and `live_moves` writes them under the text instead. It is
    the caller's to ask for, because the Board's own form shows them to the owner first, who
    may have taken them out. A note about the position on the board also keeps the board
    itself, with every line on it, for the Board to be opened again as it was.

    `keep_board` keeps that board and nothing else of it: the anchors are the caller's own. It
    is for the Board's note box, whose note is about a position the owner may have stepped away
    from by the time it is saved, so the board is kept standing there. Where the position is on
    no line of the board, the note is saved without one. The board does not become the note's
    (`live.saved_as`): it is a remark on one position, one of several.

    `symbols` (`services.note_symbols`) judge a move, so they need a game or a line and a
    `ply` after a move of it. `shapes` are drawn on a position, so they need one. With
    either, a `ply` of a game or a line decides the note's position whatever `fen` says: a
    note standing at one move and drawn on another board would be a stray from birth
    (`strays`). Either is enough without text; tags alone do not start a note, though they
    keep one whose text is taken away (`update_note`).
    """
    body = text_body.strip()
    marks = note_symbols.clean_symbols(session, symbols)
    drawn = note_symbols.clean_shapes(shapes)

    kind = NoteSource(source)
    by_owner = kind is NoteSource.WEB
    snapshot = None
    if from_live:
        from backend.services import live as live_service

        snapshot = live_service.snapshot()
        game_id, fen, ply, line, kind, unkept = _from_live(game_id, fen, ply, line)
        if live_moves:
            body = f"{body}\n\n{unkept}".strip()
    if not (body or marks or drawn):
        raise ValueError(EMPTY_NOTE)

    stored_line: Line | None = None
    if line is not None:
        if marks or drawn:
            # The tip of the line as it was given. `_line_ply` takes the stored one's, which
            # is another move when this line is folded into a longer one: tolerable for a
            # sentence about the variation, wrong for a mark on a move. Checked before
            # `save_line`, which commits: a refused note must not leave a line behind.
            base = int(line.get("base_ply") or 0)
            tip = base + len(_clean_moves(line.get("moves") or ()))
            ply = tip if ply is None else int(ply)
            if not base <= ply <= tip:
                raise ValueError(f"ply {ply} is outside the line, which covers {base}..{tip}")
            if marks and ply == base:
                raise ValueError(SYMBOLS_NEED_A_MOVE)
        stored_line = save_line(
            session,
            int(line["game_id"]),
            int(line.get("base_ply") or 0),
            line.get("moves") or (),
        )
    elif line_id is not None:
        stored_line = session.get(Line, int(line_id))
        if stored_line is None:
            raise LineNotFoundError(f"no line with id {line_id}")

    if stored_line is not None:
        game_id = game_id if game_id is not None else stored_line.game_id
        ply = _line_ply(stored_line, ply)
    elif game_id is not None and ply is not None:
        game = session.get(Game, int(game_id))
        if game is None:
            raise UnknownGameError(f"no game with id {game_id}")
        if int(ply) < 0 or int(ply) > game.ply_count:
            raise ValueError(f"ply {ply} is outside game {game.id}")
        ply = int(ply)

    if marks and not _is_on_a_move(stored_line, game_id, ply):
        raise ValueError(SYMBOLS_NEED_A_MOVE)

    anchor = fen or None
    # `game_id` is the line's own by now, where there is a line.
    if ply is not None and game_id is not None and (marks or drawn or anchor is None):
        anchor = _fen_at(session, stored_line, game_id, ply)
    if drawn and anchor is None:
        raise ValueError(SHAPES_NEED_A_POSITION)
    position_id = get_or_create_position(session, anchor).id if anchor is not None else None

    kept = snapshot
    if keep_board and snapshot is None and anchor is not None:
        from backend.services import live as live_service

        kept = live_service.snapshot(at_epd=normalize_fen(anchor)[0])

    note = Note(
        text=body,
        tags=normalize_tags(tags),
        symbols=marks,
        shapes=drawn,
        game_id=game_id,
        position_id=position_id,
        line_id=stored_line.id if stored_line is not None else None,
        ply=ply,
        board=_kept_board(kept, anchor, game_id),
        source=kind,
    )
    session.add(note)
    session.commit()
    _announce(session, EVENT_NOTE_CREATED, note)
    # The assistant's notes keep the board too, but the one the owner updates stays theirs.
    if snapshot is not None and note.has_board and by_owner:
        live_service.saved_as(note.id, snapshot)
    return note


def update_board(session: Session) -> Note:
    """Keep the board as it is now in the note it belongs to (`live.saved_as`).

    The note stays about its position and its words stay as they are: only what "Open the
    saved Board" brings back changes.
    """
    from backend.services import live as live_service

    snapshot = live_service.snapshot(for_its_note=True)
    if snapshot is None or snapshot["note_id"] is None:
        raise ValueError("the board does not belong to a note")
    note = session.get(Note, snapshot["note_id"])
    if note is None:
        raise NoteNotFoundError(f"no note with id {snapshot['note_id']}")
    followed = note.game_id is not None and note.game_id == snapshot["game_id"]
    note.board = {**snapshot["board"], "game": followed}
    session.commit()
    _announce(session, EVENT_NOTE_UPDATED, note)
    live_service.saved_as(note.id, snapshot)
    return note


def get_note(session: Session, note_id: int) -> Note | None:
    """One note."""
    return session.get(Note, note_id)


def latest_note_by_fen(session: Session, fens: Iterable[str]) -> dict[str, Note]:
    """The newest note to read on each of a batch of positions, keyed by the FEN asked for.

    One query for the whole batch rather than one per position: the caller is the explorer
    annotating a page of twenty continuations at once, and a lookup per row would be twenty
    round trips over one small table.

    Which notes belong to a position is the same rule `search_notes(fen=…)` applies — the
    note's `position_id`, newest by `(created_at, id)`, and never one that is only symbols
    (`says_something_anywhere`), which must not hide an older one with words — because the
    move table and the notes card show the same position and must never name different
    notes for it. A FEN
    nobody has written about, one no `Position` row exists for, and one that is not a
    position at all are all simply absent from the answer.
    """
    epds: dict[str, str] = {}
    for fen in fens:
        if fen in epds:
            continue
        try:
            epds[fen] = normalize_fen(fen)[0]
        except ValueError:
            continue
    if not epds:
        return {}

    ids = {
        epd: position_id
        for position_id, epd in session.execute(
            select(Position.id, Position.fen).where(Position.fen.in_(set(epds.values())))
        )
    }
    if not ids:
        return {}

    newest: dict[int, Note] = {}
    statement = (
        select(Note)
        .where(Note.position_id.in_(ids.values()), says_something_anywhere())
        .order_by(Note.created_at.desc(), Note.id.desc())
    )
    for note in session.scalars(statement):
        newest.setdefault(note.position_id, note)

    found: dict[str, Note] = {}
    for fen, epd in epds.items():
        position_id = ids.get(epd)
        note = newest.get(position_id) if position_id is not None else None
        if note is not None:
            found[fen] = note
    return found


def board_notes(session: Session) -> list[dict[str, Any]]:
    """The notes on every position on the Board, in the order its moves are read: each as
    `note`, with the `move_id` it stands at there (None for the start).

    A note of the game the Board follows is listed as that game lists it, symbols and all, at
    the move it was written on. Any other only shares the position, so the rule is the one of
    every list beside a position (`says_something_anywhere`), and `scope` says `position`, as
    in `games.game_notes`. One whose position is on the Board twice is listed once.
    """
    from backend.services import live as live_service

    game_id, places = live_service.positions()
    at: dict[str, list[int]] = {}
    for index, (_move_id, _depth, _given, epd) in enumerate(places):
        at.setdefault(epd, []).append(index)
    known = select(Position.id, Position.fen).where(Position.fen.in_(at))
    epds = {position_id: epd for position_id, epd in session.execute(known)}
    own = Note.game_id == game_id if game_id is not None else false()
    found = session.scalars(
        select(Note)
        .where(
            Note.position_id.in_(epds),
            or_(says_something_anywhere(), and_(own, _says_something())),
        )
        .order_by(Note.created_at.desc(), Note.id.desc())
    ).all()

    def place(note: Note) -> int:
        """Of several places with the position, a note of this game stands at its own move."""
        here = at[epds[note.position_id]]
        if game_id is None or note.game_id != game_id:
            return here[0]
        on_line = note.line_id is not None
        return min(
            here,
            key=lambda index: (places[index][1] != note.ply, places[index][2] == on_line, index),
        )

    mine = [note for note in found if game_id is not None and note.game_id == game_id]
    others = [note for note in found if game_id is None or note.game_id != game_id]
    rows: list[tuple[int, dict[str, Any]]] = []
    for scope, some in (("game", mine), ("position", others)):
        payloads = note_payloads(session, some, at_position=scope == "position")
        for note, payload in zip(some, payloads, strict=True):
            rows.append((place(note), {**payload, "scope": scope}))
    rows.sort(key=lambda row: row[0])
    return [{"move_id": places[index][0], "note": payload} for index, payload in rows]


def search_notes(
    session: Session,
    *,
    query: str | None = None,
    tags: Sequence[str] = (),
    symbols: Sequence[str] = (),
    since: datetime | None = None,
    until: datetime | None = None,
    game_id: int | None = None,
    fen: str | None = None,
    scope: str | None = None,
    line_id: int | None = None,
    has_position: bool | None = None,
    opponent: str | None = None,
    outcome: str | None = None,
    source: str | None = None,
    limit: int = 50,
) -> list[Note]:
    """Notes matching any combination of text, tags, date, game, position and scope.

    Newest first. Tags are AND-ed: asking for `["opening", "sicilian"]` means notes
    carrying both, which is what makes tags worth writing, and symbols work the same way.
    `scope` narrows by which anchors a note has rather than by their values — see `SCOPES`.

    `fen` asks what was written about a position, so a note that is only symbols on a move
    leading there is not an answer; list such notes with `note_payloads(at_position=True)`.
    A note whose only symbols are hidden because its move is gone is never listed: it would
    be a blank row. It is kept, and is back when the move is.

    `opponent` and `outcome` are about the game a note was written on, and mean exactly
    what they mean in the library (`games.opponent_condition`, `games.outcome_condition`),
    so a note with no game matches neither. `source` is who wrote it: web, mcp or live.
    """
    conditions: list[ColumnElement[bool]] = [_says_something()]
    if query:
        conditions.append(_matches_text(session, query))
    if since is not None:
        conditions.append(Note.created_at >= since)
    if until is not None:
        conditions.append(Note.created_at <= until)
    if game_id is not None:
        conditions.append(Note.game_id == game_id)
    if line_id is not None:
        conditions.append(Note.line_id == line_id)
    if has_position is not None:
        conditions.append(
            Note.position_id.is_not(None) if has_position else Note.position_id.is_(None)
        )
    if scope:
        conditions.append(_scope_condition(scope))
    played: list[ColumnElement[bool]] = []
    if opponent and opponent.strip():
        played.append(games_service.opponent_condition(opponent))
    if outcome:
        played.append(games_service.outcome_condition(outcome))
    if played:
        conditions.append(Note.game_id.in_(select(Game.id).where(*played)))
    if source:
        conditions.append(Note.source == _source(source))
    if fen:
        position = find_position(session, fen)
        if position is None:
            return []
        conditions.append(Note.position_id == position.id)
        conditions.append(says_something_anywhere())
    signs = {sign for sign in map(note_symbols.spelled, symbols) if sign}
    if signs:
        # A symbol no surface shows any more is not one to find a note by.
        conditions.append(_is_in_place())

    statement = (
        select(Note)
        .where(*conditions)
        .order_by(Note.created_at.desc(), Note.id.desc())
        .limit(SCAN_LIMIT)
    )

    wanted = normalize_tags(tags)
    folded = {tag.casefold() for tag in wanted}
    found: list[Note] = []
    for note in session.scalars(statement):
        if folded and not folded <= {tag.casefold() for tag in note.tags or ()}:
            continue
        if not signs <= set(note.symbols or ()):
            continue
        found.append(note)
        if limit and len(found) >= limit:
            break
    return found


def delete_note(session: Session, note_id: int) -> bool:
    """Remove a note. Returns whether there was one to remove."""
    note = session.get(Note, note_id)
    if note is None:
        return False
    gone = {"note_id": note.id, "game_id": note.game_id, "line_id": note.line_id}
    session.delete(note)
    session.commit()
    events_service.emit({"event": EVENT_NOTE_DELETED, **gone})
    from backend.services import live as live_service

    live_service.forget_note(note_id)
    return True


def release_from_games(session: Session, game_ids: Sequence[int]) -> int:
    """Separate the notes from games about to be deleted; how many were deleted with them.

    Uncommitted, and one step of `games._remove_games`: the caller deletes the games' lines
    and the games themselves next.

    A note with text or a drawing on a position is about the position, which other games
    reach and the explorer shows. So it stays, as a note written on the position alone, and
    is back in the game if the game is ever imported again. What it loses is what only meant
    something in the game: the variation, the `ply`, and the symbols, which judged a move
    that is no longer stored anywhere. Its tags stay, and so does its `updated_at`: nobody
    rewrote it. Everything else was about these games and is deleted: notes on a game as a
    whole, and notes that are only symbols or tags.
    """
    of_these = Note.game_id.in_(game_ids)
    # Past the identity map, like every statement of the delete: `_finish_removal` clears it.
    unsynchronised = {"synchronize_session": False}
    session.execute(
        update(Note)
        .where(of_these, Note.position_id.is_not(None), says_something_anywhere())
        .values(game_id=None, line_id=None, ply=None, symbols=[], updated_at=Note.updated_at),
        execution_options=unsynchronised,
    )
    return int(
        session.execute(delete(Note).where(of_these), execution_options=unsynchronised).rowcount
    )


def update_note(
    session: Session,
    note_id: int,
    *,
    text: str | None = None,
    tags: Sequence[str] | None = None,
    symbols: Sequence[str] | None = None,
    shapes: Sequence[Mapping[str, Any]] | None = None,
) -> Note:
    """Rewrite any part of a note. `updated_at` moves; `created_at` does not.

    What is None stays as it was; an empty value clears it. Clearing the last thing on the
    note is refused, because that is deleting it and there is a call for that. Its tags count
    here: somebody who empties the text to write it anew has not thrown the note away.
    Everything is checked before anything is assigned, so a refused rewrite leaves the row
    alone.

    A note whose move is gone (`strays`) keeps its text open to editing and takes no new
    symbols or shapes: they would be stored and shown nowhere on its game.
    """
    note = session.get(Note, note_id)
    if note is None:
        raise NoteNotFoundError(f"no note with id {note_id}")
    body = note.text if text is None else text.strip()
    marks = had_marks = list(note.symbols or ())
    if symbols is not None:
        marks = note_symbols.clean_symbols(session, symbols, carried=had_marks)
    drawn = had_drawn = list(note.shapes or ())
    if shapes is not None:
        drawn = note_symbols.clean_shapes(shapes)

    stray = left_its_line(session, note)
    # What it already had may come back unchanged: an editor sends every field.
    if stray and ((marks and marks != had_marks) or (drawn and drawn != had_drawn)):
        raise ValueError(STRAY_NOTE)
    if symbols and marks and not _is_on_a_move(note.line, note.game_id, note.ply):
        raise ValueError(SYMBOLS_NEED_A_MOVE)
    if shapes and note.position_id is None:
        raise ValueError(SHAPES_NEED_A_POSITION)
    labels = list(note.tags or ()) if tags is None else normalize_tags(tags)
    # A stray without words or a drawing is shown nowhere (`_says_something`), so its symbols
    # and tags do not keep it.
    if not (body or drawn or ((marks or labels) and not stray)):
        raise ValueError(EMPTY_NOTE)

    if text is not None:
        note.text = body
    if tags is not None:
        note.tags = labels
    if symbols is not None:
        note.symbols = marks
    if shapes is not None:
        note.shapes = drawn
    session.commit()
    _announce(session, EVENT_NOTE_UPDATED, note)
    return note


def list_tags(session: Session) -> list[dict[str, Any]]:
    """Every tag in use with how often, so a new session can see what it wrote about."""
    counts: dict[str, int] = {}
    for (stored,) in session.execute(select(Note.tags).where(_says_something())):
        for tag in stored or ():
            counts[tag] = counts.get(tag, 0) + 1
    return [
        {"tag": tag, "notes": count}
        for tag, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    ]


def list_symbols(session: Session) -> list[dict[str, Any]]:
    """Every symbol a note shows with how many do, most used first — what a filter offers."""
    counts: dict[str, int] = {}
    statement = select(Note.symbols).where(_has(Note.symbols), _is_in_place())
    for (stored,) in session.execute(statement):
        for sign in stored:
            counts[sign] = counts.get(sign, 0) + 1
    return [
        {"symbol": sign, "notes": count}
        for sign, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    ]


def normalize_tags(tags: Sequence[str]) -> list[str]:
    """Trimmed, de-duplicated, in the order they were given. Case is the writer's."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for tag in tags or ():
        trimmed = str(tag).strip()
        folded = trimmed.casefold()
        if not trimmed or folded in seen:
            continue
        seen.add(folded)
        cleaned.append(trimmed)
    return cleaned


# --- export ----------------------------------------------------------------


def export_notes(session: Session, notes: Sequence[Note], *, fmt: str = "md") -> str:
    """A batch of notes as a document. `fmt` is a key of `EXPORT_FORMATS`."""
    if fmt not in EXPORT_FORMATS:
        raise ValueError(f"unknown export format {fmt!r}; expected one of {sorted(EXPORT_FORMATS)}")
    return export_markdown(session, notes) if fmt == "md" else export_pgn(session, notes)


def export_library_pgn(session: Session) -> str:
    """Every stored game and portable annotation as one PGN document.

    The game's stored PGN is the base, so source headers, clocks, comments and imported
    variations survive. Blunderbase notes and saved lines are then added the same way the
    notes-only export adds them. Position-only and free notes are appended as synthetic
    games because otherwise a whole-library export would silently leave them behind.
    """
    games = list(session.scalars(select(Game).order_by(Game.played_at, Game.id)))
    found = list(session.scalars(select(Note).order_by(Note.id)))
    kept = list(session.scalars(select(Line).order_by(Line.game_id, Line.base_ply, Line.id)))
    by_game, positions, free = _grouped(session, found)
    marks = _marks(session, found)
    adrift: list[Note] = []
    annotations = {game.id: rows for game, rows in by_game}
    lines: dict[int, list[Line]] = {}
    for line in kept:
        lines.setdefault(line.game_id, []).append(line)

    exported = [
        _pgn_for_library_game(
            session,
            game,
            annotations.get(game.id, ()),
            marks,
            adrift,
            lines=lines.get(game.id, ()),
        )
        for game in games
    ]
    exported.extend(_pgn_for_position(note, marks) for note in (*adrift, *positions))
    if free:
        exported.append(_pgn_for_free_notes(free, marks))
    return _write_pgn(exported)


def export_game_pgn(session: Session, game_id: int) -> str | None:
    """One game with everything written on it, to paste somewhere. None for no such game.

    The library export's document for this game, less two things. The clock and engine tags its
    source put on every move are left out, because between them nobody finds what the owner
    wrote; a comment in words that came with the game stays. And it is one game whatever
    happens, where an export adds a position of its own for a drawing whose move is gone: a
    program that is pasted two games opens the wrong one, or neither. Such a note keeps its
    words, on the game as a whole.
    """
    import chess.pgn

    game = session.get(Game, game_id)
    if game is None:
        return None
    found = list(session.scalars(select(Note).where(Note.game_id == game_id).order_by(Note.id)))
    by_game, loose, _free = _grouped(session, found)
    marks = _marks(session, found)

    try:
        document = chess.pgn.read_game(io.StringIO(game.pgn))
    except Exception:
        document = None
    if document is None or document.errors:
        document = chess.pgn.read_game(io.StringIO(games_service.rebuild_pgn(game)))
    assert document is not None
    for header, value in (("ECO", game.eco), ("Opening", game.opening_name)):
        if value and header not in document.headers:
            document.headers[header] = value
    _without_readings(document)

    adrift: list[Note] = []
    rows = [note for _game, noted in by_game for note in noted]
    _annotate_pgn(session, game, rows, marks, adrift, document)
    for note in (*adrift, *loose):
        if note.text:
            said = _pgn_comment(note, marks, on_move=False)
            document.comment = _joined(document.comment, said)
    return _write_pgn([document])


def export_markdown(session: Session, notes: Sequence[Note]) -> str:
    """Notes as Markdown: one section per game, then loose positions, then free notes.

    Written to be read by a person and by a chat model, which is the same document: the
    move each note is about is spelled in SAN, the variation under it is spelled as a line
    of SAN, and every game heading carries the app path that opens it. Symbols stand on the
    move as they do in a book; a note that is only a drawing says how much was drawn.
    """
    by_game, positions, free = _grouped(session, notes)
    symbols = symbols_of(session, notes)
    out: list[str] = ["# Blunderbase notes", ""]
    out.append(f"_{len(notes)} note{'s' if len(notes) != 1 else ''}, exported {_day(utcnow())}_")
    out.append("")

    for game, rows in by_game:
        out.append(f"## {game.white_name} – {game.black_name}, {game.result}{_played(game)}")
        out.append("")
        out.append(f"[/games/{game.id}](/games/{game.id})")
        out.append("")
        for note in rows:
            out.extend(_markdown_note(note, game, symbols.get(note.id, ())))
        out.append("")

    if positions:
        out.extend(["## Positions", ""])
        for note in positions:
            out.append(f"- {_markdown_body(note)}{_markdown_meta(note)}")
            if note.position is not None:
                out.append(f"  - `{note.position.fen}`")
        out.append("")

    if free:
        out.extend(["## Free notes", ""])
        for note in free:
            out.append(f"- {note.text}{_markdown_meta(note)}")
        out.append("")

    return "\n".join(out).rstrip() + "\n"


def export_pgn(session: Session, notes: Sequence[Note]) -> str:
    """Notes as PGN, so the memory opens in any board program.

    A note on a game is a comment at its ply; a note on a line is a comment inside that
    line, written as a real PGN variation. A note that only knows a position becomes a
    one-position game with `[SetUp "1"]` and the note as its comment, and a note anchored
    to nothing at all is a headerless game carrying only the comment — losing it on the way
    out would make an export a lossy backup, which is the one thing it must not be.

    Symbols are NAGs on their move and drawings the `[%cal]`/`[%csl]` every board program
    reads; one of the owner's own symbols has no NAG and is written out in the comment.
    A note that keeps its Board brings every line of it, the comment where the Board stood.
    """
    by_game, positions, free = _grouped(session, notes)
    marks = _marks(session, notes)
    games: list[chess.pgn.Game] = []
    adrift: list[Note] = []

    for game, rows in by_game:
        document = _pgn_for_game(session, game, rows, marks, adrift)
        for note in rows:
            if note.has_board and note.board["game"]:
                _add_board(document, note.board)
        games.append(document)
    for note in (*adrift, *positions):
        games.append(_pgn_for_position(note, marks))
    if free:
        games.append(_pgn_for_free_notes(free, marks))
    return _write_pgn(games)


# --- payloads --------------------------------------------------------------


def note_payload(session: Session, note: Note) -> dict[str, Any]:
    """One note as an API response or an MCP tool result.

    Carries the anchors resolved rather than only their ids: the FEN of the position, a
    small summary of the game and the whole line, because every surface that renders a note
    needs all three and none of them should have to make three more calls for them.

    Two of them are what makes a position note readable away from where it was written.
    `move` is the move it was written on, so a note that surfaces at a position the owner
    reached some other way can still name its origin; `position_games` and
    `position_reference_games` are how many games in the library pass through the position,
    which is the count behind the way back to the explorer.

    `symbols` is what the note may show (`symbols_of`), which is not always what it stores.
    """
    return note_payloads(session, [note])[0]


def note_payloads(
    session: Session, notes: Sequence[Note], *, at_position: bool = False
) -> list[dict[str, Any]]:
    """A page of notes, with the reach of every position counted in one query rather than
    one per note — this is what a list endpoint calls.

    `at_position` is for a list read beside a position rather than beside a move: symbols
    judge the move of another game there, so they stay off."""
    reach = reach_by_position(session, [note.position_id for note in notes])
    gone = strays(session, notes)
    rows = []
    for note in notes:
        stray = note.id in gone
        symbols = [] if stray or at_position else list(note.symbols or ())
        rows.append(_payload(session, note, reach, symbols=symbols, stray=stray))
    return rows


def symbols_of(session: Session, notes: Sequence[Note]) -> dict[int, list[str]]:
    """The symbols each of a batch of notes shows on its own move, keyed by note id.

    A note with none to show is absent: it carries none, or its move is gone (`strays`).
    """
    gone = strays(session, notes)
    return {note.id: list(note.symbols) for note in notes if note.symbols and note.id not in gone}


def strays(session: Session, notes: Sequence[Note]) -> set[int]:
    """The ids of the notes whose game no longer stands in their position at their `ply`.

    Its variation was unpinned, which clears `line_id` and leaves a `ply` that now reads
    against the game, or the move was taken back in a correspondence game. A fact about the
    anchor and not about what the note says: a note of words alone is asked the same way,
    because it is the one an editor would otherwise put a symbol on. One query for a batch.
    """
    anchored = [
        note.id
        for note in notes
        if note.line_id is None and note.game_id is not None and note.ply is not None
    ]
    if not anchored:
        return set()
    return set(session.scalars(select(Note.id).where(Note.id.in_(anchored), ~_is_in_place())))


def off_the_board(session: Session, notes: Sequence[Note]) -> set[int]:
    """The ids of the notes whose game never stood in their position, pinned lines aside.

    The strays, and the notes written with a game and a FEN but no `ply`: a position the game
    could have reached. Those claim no move, so on their own game's page nothing is wrong with
    them. But another game that has the position must not say that this one had it too.
    """
    unplaced = [
        note.id
        for note in notes
        if note.line_id is None
        and note.game_id is not None
        and note.ply is None
        and note.position_id is not None
    ]
    gone = strays(session, notes)
    if not unplaced:
        return gone
    reached = (
        select(Note.id)
        .join(
            GamePosition,
            and_(
                GamePosition.game_id == Note.game_id,
                GamePosition.position_id == Note.position_id,
            ),
        )
        .where(Note.id.in_(unplaced))
    )
    return gone | (set(unplaced) - set(session.scalars(reached)))


def shows_on_its_game() -> ColumnElement[bool]:
    """The notes a game's own page lists, for a count beside the game to agree with it.

    Words always; the rest only while the game has the board it was put on.
    """
    marked = or_(_has(Note.symbols), _has(Note.shapes), _has(Note.tags))
    return or_(Note.text != "", and_(marked, _is_in_place()))


def says_something_anywhere() -> ColumnElement[bool]:
    """The notes worth showing where only the position is shared: ones with text or a drawing.

    A note that is only symbols judges a move of its own game and says nothing in another
    game, the explorer or the Board, and one that is only tags has nothing there to read.
    Every list and every count at a position asks this, so that a count and the list behind
    it cannot disagree.
    """
    return or_(Note.text != "", _has(Note.shapes))


def reach_by_position(
    session: Session, position_ids: Iterable[int | None]
) -> dict[int, dict[str, int]]:
    """How many games pass through each of a batch of positions, keyed by position id.

    Two counts rather than one, because they mean different things to a note. `games` is the
    games the owner played a side of — exactly the ones the opening explorer counts for a
    position, so the number and the screen the button opens agree — and `reference_games` is
    everything else through it: a model game added from the reference books, or one whose
    side has not been worked out yet. Both are `db.models.Game`'s own distinction.

    Counted over distinct games: a position repeated in one game is one game, not two.
    """
    wanted = {int(value) for value in position_ids if value is not None}
    if not wanted:
        return {}

    seen = (
        select(
            GamePosition.position_id.label("position_id"),
            GamePosition.game_id.label("game_id"),
            Game.owner_color.label("owner_color"),
        )
        .join(Game, Game.id == GamePosition.game_id)
        .where(GamePosition.position_id.in_(wanted))
        .distinct()
        .subquery()
    )
    owned = case((seen.c.owner_color.is_not(None), 1), else_=0)
    rows = session.execute(
        select(
            seen.c.position_id,
            func.coalesce(func.sum(owned), 0),
            func.coalesce(func.sum(1 - owned), 0),
        ).group_by(seen.c.position_id)
    )
    return {
        int(position_id): {"games": int(games), "reference_games": int(reference)}
        for position_id, games, reference in rows
    }


def game_brief(game: Game) -> dict[str, Any]:
    """Just enough of a game to label a note with it.

    `is_owner_game` rides along because a note written on a model game reads differently
    from one written on the owner's own — see `db.models.Game`.
    """
    return {
        "id": game.id,
        "white": game.white_name,
        "black": game.black_name,
        "result": str(game.result),
        "date": _day(game.played_at) if game.played_at is not None else None,
        "is_owner_game": game.is_owner_game,
        # The owner's side of it, for the notes list's game column; all None on a game no
        # account of theirs played in.
        "opponent": games_service.opponent_name(game),
        "opponent_rating": games_service.opponent_rating(game),
        "outcome": games_service.outcome_of(game),
        "speed": str(game.speed) if game.speed is not None else None,
    }


def note_move(note: Note) -> dict[str, Any] | None:
    """The move a note was written on, spelled the way a person writes it.

    A note on a variation is labelled by the variation's own move rather than by whatever
    the game played at that ply — the ply is shared, the move is not, which is the rule the
    Markdown export applies too. None where there is no move to name: a note on the starting
    position, on a game as a whole, or on a position no game of the owner's ever reached.
    """
    line = note.line
    if line is not None:
        game = note.game or line.game
        return _line_move(line.base_ply, line_sans(line), note.ply, game.ply_offset)
    if note.game is None:
        return None
    return move_context(note.game, note.ply)


def left_its_line(session: Session, note: Note) -> bool:
    """Whether a note's `ply` names a move the note was never about: `strays`, for one note."""
    return note.id in strays(session, [note])


def move_context(game: Game, ply: int | None) -> dict[str, Any] | None:
    """The move that reached `ply`, as the label a note is filed under.

    None at ply 0 and past the end of the game: there is no move to name, and a note there
    is about the position rather than about a move.
    """
    if ply is None or ply <= 0:
        return None
    index = int(ply) - 1
    sans = game.moves_san or []
    if index >= len(sans):
        return None
    return _move_label(int(ply), sans[index], shift=game.ply_offset)


# --- internals -------------------------------------------------------------


def _is_in_place() -> ColumnElement[bool]:
    """Not a stray, as a condition: the note's game stands in its position at its ply.

    Correlated by name, because it is also asked inside queries over games that may read
    `game_positions` themselves.
    """
    here = (
        select(GamePosition.id)
        .where(
            GamePosition.game_id == Note.game_id,
            GamePosition.ply == Note.ply,
            GamePosition.position_id == Note.position_id,
        )
        .correlate(Note)
    )
    return or_(
        Note.line_id.is_not(None),
        Note.game_id.is_(None),
        Note.ply.is_(None),
        Note.position_id.is_(None),
        here.exists(),
    )


def _says_something() -> ColumnElement[bool]:
    """The notes with anything to show at all: symbols and tags alone only where the move is."""
    kept = or_(_has(Note.symbols), _has(Note.tags))
    return or_(says_something_anywhere(), and_(kept, _is_in_place()))


def _has(marks: Any) -> ColumnElement[bool]:
    """Whether a JSON list column holds anything."""
    return func.json_array_length(marks) > 0


def _is_on_a_move(line: Line | None, game_id: int | None, ply: int | None) -> bool:
    """Whether an anchor names a move a symbol can judge, rather than a game or its start."""
    if ply is None or (line is None and game_id is None):
        return False
    return ply > (line.base_ply if line is not None else 0)


def _take_off_line(
    session: Session, line: Line, leaving: Sequence[Note], moves: Sequence[str]
) -> list[int]:
    """Unpin some of a line's notes, returning the ids of those deleted. Commits nothing.

    Their symbols do not survive: they judged a move that is no longer kept anywhere, and the
    note's `ply` now reads against the game, which played another one there. Decided here
    because only here are both moves still known — a line that transposes back into the game
    stands in the game's position with a different last move. A note that was nothing but
    symbols or tags has nothing left to say and is deleted. One whose move is the game's own
    keeps everything.
    """
    emptied: list[int] = []
    for note in leaving:
        if not _is_game_move(line, moves, note.ply):
            if note.symbols:
                note.symbols = []
            if not note.text and not note.shapes:
                emptied.append(note.id)
                session.delete(note)
        # Clears `line_id` and takes the note out of `line.notes`, which sessions that do
        # not expire on commit would otherwise go on listing.
        note.line = None
    return emptied


def _announce_emptied(note_ids: Sequence[int], game_id: int, line_id: int) -> None:
    """`note.deleted` for the notes a line took with it."""
    for note_id in note_ids:
        events_service.emit(
            {
                "event": EVENT_NOTE_DELETED,
                "note_id": note_id,
                "game_id": game_id,
                "line_id": line_id,
            }
        )


def _is_game_move(line: Line, moves: Sequence[str], ply: int | None) -> bool:
    """Whether the line had not left its game by `ply`, so that the move there is the game's."""
    if line.game is None or ply is None or ply <= line.base_ply:
        return False
    played = list(line.game.moves_uci or ())[line.base_ply : ply]
    return played == list(moves)[: ply - line.base_ply]


def _payload(
    session: Session,
    note: Note,
    reach: dict[int, dict[str, int]],
    *,
    symbols: list[str],
    stray: bool,
) -> dict[str, Any]:
    """The note payload proper, over what `note_payloads` has looked up for the whole page."""
    line = note.line
    through = reach.get(note.position_id) if note.position_id is not None else None
    return {
        "id": note.id,
        "text": note.text,
        "tags": list(note.tags or ()),
        "symbols": symbols,
        "shapes": list(note.shapes or ()),
        "game_id": note.game_id,
        "position_id": note.position_id,
        "line_id": note.line_id,
        "ply": note.ply,
        "has_board": bool(note.has_board),
        "stray": stray,
        "source": str(note.source),
        "fen": note.position.fen if note.position is not None else None,
        # A stray's `ply` names whatever the game played there, which the note is not about.
        "move": None if stray else note_move(note),
        "line": line_payload(session, line) if line is not None else None,
        "game": game_brief(note.game) if note.game is not None else None,
        "position_games": through["games"] if through else 0,
        "position_reference_games": through["reference_games"] if through else 0,
        "created_at": note.created_at.isoformat(),
        "updated_at": note.updated_at.isoformat(),
    }


def _move_label(ply: int, san: str, *, on_line: bool = False, shift: int = 0) -> dict[str, Any]:
    """One half-move as a label. `ply` is the count *after* it, so the move is at `ply - 1`.

    `shift` is the game's `ply_offset`: a game set up with Black to move, or from move 20,
    is numbered from its own start, the way the game view numbers it.
    """
    index = int(ply) - 1 + shift
    number = index // 2 + 1
    white = index % 2 == 0
    return {
        "ply": int(ply),
        "move_number": number,
        "color": "white" if white else "black",
        "san": san,
        "label": f"{number}. {san}" if white else f"{number}... {san}",
        "on_line": on_line,
    }


def _from_live(
    game_id: int | None,
    fen: str | None,
    ply: int | None,
    line: dict[str, Any] | None,
) -> tuple[int | None, str | None, int | None, dict[str, Any] | None, NoteSource, str]:
    """The live board as a note's anchors, and in words the moves on it that those do not
    keep. Read-only, and fills only what is missing."""
    # Imported here rather than at the top: the live board reads games, and a note is
    # written from far more places than the one that is watching one.
    from backend.services import live as live_service

    state = live_service.get_state()
    if not state.get("active"):
        raise live_service.NoLivePositionError("there is nothing on the live board")

    if game_id is None and line is not None:
        game_id = line["game_id"]
    # Naming the position that is on the board is still pointing at the board: an assistant
    # that has just read it hands its FEN back.
    if game_id is None and (
        fen is None or normalize_fen(fen)[0] == normalize_fen(state["fen"])[0]
    ):
        game_id = state["game_id"]
        # A line of the caller's own leads to a position of its own.
        fen = state["fen"] if line is None else None
    if line is not None and line["game_id"] is None:
        if game_id is None:
            raise ValueError(LINE_NEEDS_A_GAME)
        line = {**line, "game_id": game_id}

    unkept = state["movetext"]
    # A ply is only an anchor in the stored game the board follows: a pasted PGN carries one
    # too, and the caller may have named another game.
    if game_id is not None and game_id == state["game_id"]:
        board_ply, moves = int(state["ply"]), list(state["moves"])
        if line is None:
            if moves:
                line = {"game_id": game_id, "base_ply": board_ply, "moves": moves}
            if ply is None:
                ply = board_ply + len(moves)
            unkept = ""
        elif not moves or (
            int(line.get("base_ply") or 0) == board_ply
            and list(line["moves"])[: len(moves)] == moves
        ):
            unkept = ""
    return game_id, fen, ply, line, NoteSource.LIVE, unkept


def _kept_board(
    snapshot: dict[str, Any] | None, fen: str | None, game_id: int | None
) -> dict[str, Any] | None:
    """The board a note takes along: none unless the note is about the position it stands at.

    `game` says that the note's own game is the one the board follows. The id is the note's
    column, which is cleared when the game goes.
    """
    if snapshot is None or fen is None:
        return None
    if normalize_fen(fen)[0] != normalize_fen(snapshot["fen"])[0]:
        return None
    return {**snapshot["board"], "game": game_id is not None and game_id == snapshot["game_id"]}


def _line_ply(line: Line, ply: int | None) -> int:
    """A note's ply on a line, defaulting to its tip and clamped to the line."""
    span = len(line.moves or ())
    if ply is None:
        return line.base_ply + span
    value = int(ply)
    if value < line.base_ply or value > line.base_ply + span:
        raise ValueError(
            f"ply {value} is outside line {line.id}, which covers "
            f"{line.base_ply}..{line.base_ply + span}"
        )
    return value


def _fen_at(session: Session, line: Line | None, game_id: int | None, ply: int) -> str | None:
    """The position a note is about, so a mainline or line note is found like a FEN one."""
    if line is not None:
        board = _board_at(line.game, line.base_ply)
        try:
            _replay(board, list(line.moves or ())[: ply - line.base_ply])
        except ValueError:
            return None
        return board.epd()
    if game_id is None:
        return None
    return session.scalar(
        select(Position.fen)
        .join(GamePosition, GamePosition.position_id == Position.id)
        .where(GamePosition.game_id == game_id, GamePosition.ply == ply)
    )


def _scope_condition(scope: str) -> ColumnElement[bool]:
    """A scope name as the shape of anchors it means."""
    name = str(scope).strip().casefold()
    if name == "line":
        return Note.line_id.is_not(None)
    if name == "game":
        return Note.game_id.is_not(None) & Note.line_id.is_(None)
    if name == "position":
        return Note.position_id.is_not(None) & Note.game_id.is_(None) & Note.line_id.is_(None)
    if name == "free":
        return Note.game_id.is_(None) & Note.line_id.is_(None) & Note.position_id.is_(None)
    raise ValueError(f"unknown scope {scope!r}; expected one of {', '.join(SCOPES)}")


def _source(source: str) -> NoteSource:
    """A `source` filter as the enum, or a ValueError naming the ones there are."""
    try:
        return NoteSource(str(source).strip().casefold())
    except ValueError:
        known = ", ".join(str(kind) for kind in NoteSource)
        raise ValueError(f"unknown source {source!r}; expected one of {known}") from None


def _matches_text(session: Session, query: str) -> ColumnElement[bool]:
    """Free text as a condition: the FTS index where there is one, a scan where there isn't."""
    expression = _fts_query(query)
    if expression is not None and _fts_ready(session):
        try:
            rows = session.execute(
                text(f"SELECT rowid FROM {NOTES_FTS} WHERE {NOTES_FTS} MATCH :q"),
                {"q": expression},
            ).scalars()
            return Note.id.in_(list(rows))
        except DatabaseError:
            # An index that answers with an error is an index this process stops trusting.
            session.rollback()
            _FTS_READY[session.get_bind()] = False
    return _contains(Note.text, query)


def _fts_query(query: str) -> str | None:
    """A person's words as an FTS5 MATCH expression, last word taken as a prefix.

    Every token is quoted, which is what makes an apostrophe or a stray `AND` a word to
    look for rather than syntax to obey.
    """
    words = _WORD.findall(query or "")
    if not words:
        return None
    quoted = [f'"{word}"' for word in words[:-1]]
    quoted.append(f'"{words[-1]}"*')
    return " ".join(quoted)


def _fts_ready(session: Session) -> bool:
    """Whether this database has the notes index. Asked once per Engine, then remembered."""
    bind = session.get_bind()
    cached = _FTS_READY.get(bind)
    if cached is not None:
        return cached
    try:
        ready = notes_fts_exists(session.connection())
    except DatabaseError:
        ready = False
    _FTS_READY[bind] = ready
    return ready


def _grouped(
    session: Session, notes: Sequence[Note]
) -> tuple[list[tuple[Game, list[Note]]], list[Note], list[Note]]:
    """An export's notes as its sections: per game, loose positions, then free ones.

    A drawing is only right on the board it was drawn on, so a note with one goes under its
    position where its game has no such board: the move is gone (`strays`), or the note
    names the game and a FEN but no ply. One left with nothing to say at all is skipped.
    """
    gone = strays(session, notes)
    games: dict[int, tuple[Game, list[Note]]] = {}
    positions: list[Note] = []
    free: list[Note] = []
    for note in notes:
        kept = (note.symbols or note.tags) and note.id not in gone
        if not (note.text or note.shapes or kept):
            continue
        game = note.game
        if note.shapes and note.line_id is None and (note.id in gone or note.ply is None):
            positions.append(note)
        elif game is not None:
            games.setdefault(game.id, (game, []))[1].append(note)
        elif note.position_id is not None:
            positions.append(note)
        else:
            free.append(note)

    ordered = sorted(games.values(), key=lambda entry: _sort_key(entry[0]))
    for _game, rows in ordered:
        rows.sort(key=lambda note: (note.ply is None, note.ply or 0, note.id))
    return ordered, positions, free


def _sort_key(game: Game) -> tuple[int, datetime | int]:
    return (0, game.played_at) if game.played_at is not None else (1, game.id)


def _markdown_body(note: Note) -> str:
    """What a note says in Markdown, where a drawing can only be counted."""
    return note.text or note_symbols.shapes_summary(note.shapes or ())


def _markdown_note(note: Note, game: Game, symbols: Sequence[str]) -> list[str]:
    """One note under a game heading: its move, its text, its line, its metadata.

    A note on a variation is labelled by the variation's own move rather than by whatever
    the game happened to play at that ply — the ply is shared, the move is not.
    """
    line = note.line
    sans = line_sans(line) if line is not None else []
    if line is not None and sans:
        label = _line_label(line.base_ply, sans, note.ply, game.ply_offset)
    else:
        context = move_context(game, note.ply)
        label = context["label"] if context is not None else None
    move = note_symbols.annotated(label or "", symbols).strip()
    head = f"**{move}**" if move else ""
    said = " — ".join(part for part in (head, _markdown_body(note)) if part)
    rows = [f"- {said}{_markdown_meta(note)}"]
    if sans and line is not None:
        rows.append(f"  - line: {_san_line(line.base_ply, sans, game.ply_offset)}")
    return rows


def _line_move(
    base_ply: int, sans: Sequence[str], ply: int | None, shift: int = 0
) -> dict[str, Any] | None:
    """The move inside a variation a note is filed under, defaulting to the line's tip."""
    offset = (ply if ply is not None else base_ply + len(sans)) - base_ply
    if offset <= 0 or offset > len(sans):
        return None
    return _move_label(base_ply + offset, sans[offset - 1], on_line=True, shift=shift)


def _line_label(
    base_ply: int, sans: Sequence[str], ply: int | None, shift: int = 0
) -> str | None:
    """The same move, spelled the way a person writes it — what the Markdown export prints."""
    move = _line_move(base_ply, sans, ply, shift)
    return move["label"] if move is not None else None


def _markdown_meta(note: Note) -> str:
    """The trailing "tags · date" a note carries wherever it is rendered."""
    parts = []
    if note.tags:
        parts.append(" ".join(f"#{tag}" for tag in note.tags))
    parts.append(_day(note.created_at))
    return "  _(" + " · ".join(parts) + ")_"


def _san_line(base_ply: int, sans: Sequence[str], shift: int = 0) -> str:
    """A variation as it is written down: "12... Nc6 13. Bb5 a6"."""
    out: list[str] = []
    for offset, san in enumerate(sans):
        index = base_ply + offset + shift
        number = index // 2 + 1
        if index % 2 == 0:
            out.append(f"{number}. {san}")
        elif offset == 0:
            out.append(f"{number}... {san}")
        else:
            out.append(san)
    return " ".join(out)


@dataclass(frozen=True, slots=True)
class _Marks:
    """What a PGN needs to write an export's symbols: who shows which, and what the owner's
    own ones mean. Looked up once for the whole document."""

    by_note: dict[int, list[str]]
    meanings: dict[str, str]

    def words(self, note: Note, *, on_move: bool) -> str:
        """The symbols a comment has to carry: the owner's own, which have no NAG, by their
        meaning, and the shared ones as signs where there is no move to hang a NAG on."""
        return ", ".join(
            self.meanings.get(sign, sign)
            for sign in self.by_note.get(note.id, ())
            if not on_move or sign not in note_symbols.STANDARD
        )


def _marks(session: Session, notes: Sequence[Note]) -> _Marks:
    return _Marks(symbols_of(session, notes), note_symbols.meanings(session))


def _pgn_for_game(
    session: Session,
    game: Game,
    notes: Sequence[Note],
    marks: _Marks,
    adrift: list[Note],
    *,
    lines: Sequence[Line] | None = None,
) -> Any:
    """One stored game with its notes as comments and its lines as variations."""
    import chess.pgn

    pgn_game = chess.pgn.Game()
    pgn_game.setup(_board_at(game, 0))
    pgn_game.headers["Event"] = "Blunderbase notes"
    pgn_game.headers["Site"] = f"/games/{game.id}"
    played = _day(game.played_at).replace("-", ".") if game.played_at is not None else None
    pgn_game.headers["Date"] = played or "????.??.??"
    pgn_game.headers["White"] = game.white_name
    pgn_game.headers["Black"] = game.black_name
    pgn_game.headers["Result"] = str(game.result)
    if game.eco:
        pgn_game.headers["ECO"] = game.eco
    if game.opening_name:
        pgn_game.headers["Opening"] = game.opening_name

    node: Any = pgn_game
    for uci in game.moves_uci or ():
        try:
            move = node.board().parse_uci(uci)
        except ValueError:
            break
        node = node.add_main_variation(move)
    return _annotate_pgn(session, game, notes, marks, adrift, pgn_game, lines=lines)


def _pgn_for_library_game(
    session: Session,
    game: Game,
    notes: Sequence[Note],
    marks: _Marks,
    adrift: list[Note],
    *,
    lines: Sequence[Line],
) -> Any:
    """A stored PGN with Blunderbase's annotations layered onto it.

    Old or hand-built databases can contain a PGN python-chess cannot read even though
    their normalized move lists are usable. Those fall back to the reconstruction used by
    the notes export, so one malformed source document cannot abort a library download.
    """
    import chess.pgn

    try:
        parsed = chess.pgn.read_game(io.StringIO(game.pgn))
    except Exception:
        parsed = None
    if parsed is None or parsed.errors:
        return _pgn_for_game(session, game, notes, marks, adrift, lines=lines)
    return _annotate_pgn(session, game, notes, marks, adrift, parsed, lines=lines)


def _annotate_pgn(
    session: Session,
    game: Game,
    notes: Sequence[Note],
    marks: _Marks,
    adrift: list[Note],
    pgn_game: Any,
    *,
    lines: Sequence[Line] | None = None,
) -> Any:
    """Add notes and kept variations to a PGN whose main line is the stored game.

    A note whose move this document does not reach — its line no longer replays, or the game
    ends before it — becomes a comment on the nearest thing there is. One with a drawing
    cannot: it is added to `adrift`, for the caller to write on a board of its own.
    """
    nodes = [pgn_game, *pgn_game.mainline()]

    def without_a_node(near: Any, note: Note) -> None:
        if note.shapes:
            adrift.append(note)
        else:
            near.comment = _joined(near.comment, _pgn_comment(note, marks, on_move=False))

    on_lines: dict[int, list[Note]] = {}
    for note in notes:
        if note.line_id is not None:
            on_lines.setdefault(note.line_id, []).append(note)
            continue
        if note.ply is not None and note.ply < len(nodes):
            _annotate_node(nodes[note.ply], note, marks)
        else:
            without_a_node(pgn_game, note)

    for line in lines if lines is not None else get_lines(session, game.id):
        if line.base_ply >= len(nodes):
            for note in on_lines.get(line.id, ()):
                without_a_node(pgn_game, note)
            continue
        branch: Any = nodes[line.base_ply]
        variation_nodes = [branch]
        for uci in line.moves or ():
            try:
                move = branch.board().parse_uci(uci)
            except ValueError:
                break
            branch = branch.add_variation(move)
            variation_nodes.append(branch)
        for note in on_lines.get(line.id, ()):
            offset = (note.ply or line.base_ply) - line.base_ply
            if 0 <= offset < len(variation_nodes):
                _annotate_node(variation_nodes[offset], note, marks)
            else:
                without_a_node(variation_nodes[-1], note)
    return pgn_game


def _annotate_node(node: Any, note: Note, marks: _Marks) -> None:
    """One note on the PGN node it is about: comment, NAGs and drawing.

    Whatever an imported PGN already had there stays, with one exception: a move is good or
    bad but not both, so the owner's verdict takes the place of the document's.
    """
    on_move = node.parent is not None
    node.comment = _joined(node.comment, _pgn_comment(note, marks, on_move=on_move))
    if note.shapes:
        _draw_on_node(node, note.shapes)
    if not on_move:
        return
    white_moved = not node.turn()
    for sign in marks.by_note.get(note.id, ()):
        symbol = note_symbols.STANDARD.get(sign)
        if symbol is None:
            continue
        if note_symbols.is_move_mark(sign):
            node.nags -= note_symbols.MOVE_NAGS
        node.nags.add(symbol.white if white_moved else symbol.black)


def _draw_on_node(node: Any, shapes: Sequence[Mapping[str, Any]]) -> None:
    """Add a drawing to the ones already in a node's comment.

    `set_arrows` replaces every arrow of the comment and leaves its words, so what was there
    is handed back to it; the owner's wins between the same two squares.
    """
    import chess
    import chess.svg

    drawn: dict[tuple[int, int], Any] = {
        (arrow.tail, arrow.head): arrow for arrow in node.arrows()
    }
    for shape in shapes:
        tail = chess.parse_square(shape["orig"])
        head = chess.parse_square(shape["dest"]) if shape["dest"] is not None else tail
        drawn[tail, head] = chess.svg.Arrow(tail, head, color=shape["brush"])
    node.set_arrows(drawn.values())


def _without_readings(document: Any) -> None:
    """Take the clock, move time and evaluation tags off every move, variations included."""
    waiting: list[Any] = [document]
    while waiting:
        node = waiting.pop()
        node.set_clock(None)
        node.set_emt(None)
        node.set_eval(None)
        waiting.extend(node.variations)


def _pgn_for_free_notes(notes: Sequence[Note], marks: _Marks) -> Any:
    """Unanchored notes as a PGN entry, so a library export never drops them."""
    import chess.pgn

    loose = chess.pgn.Game()
    loose.headers["Event"] = "Blunderbase notes"
    loose.headers["White"] = "?"
    loose.headers["Black"] = "?"
    loose.headers["Result"] = "*"
    loose.comment = "  ".join(_pgn_comment(note, marks, on_move=False) for note in notes)
    return loose


def _write_pgn(games: Sequence[Any]) -> str:
    """Write independent games without reusing the exporter's accumulating state."""
    import chess.pgn

    def written(game: Any) -> str:
        exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
        return game.accept(exporter)

    if not games:
        return ""
    return "\n\n".join(written(game) for game in games).rstrip() + "\n"


def _pgn_for_position(note: Note, marks: _Marks) -> Any:
    """A position note as a PGN game that is only its position and the note."""
    import chess
    import chess.pgn

    game = chess.pgn.Game()
    game.headers["Event"] = "Blunderbase notes"
    game.headers["White"] = "?"
    game.headers["Black"] = "?"
    game.headers["Result"] = "*"
    node: Any = game
    tree = MoveTree.load(note.board) if note.has_board else None
    # The move it is about can have been taken off its board since (`update_board`), and what
    # it says must not stand at another one.
    if tree is not None and note.position is not None:
        if normalize_fen(tree.board.fen())[0] != normalize_fen(note.position.fen)[0]:
            tree = None
    if tree is not None:
        game.headers.update(note.board["headers"])
        game.setup(tree.start)
        node = tree.onto(game)
    elif note.position is not None:
        game.setup(_board_from(note.position.fen))
    _annotate_node(node, note, marks)
    return game


def _add_board(document: Any, board: Mapping[str, Any]) -> None:
    """The side lines of a note's Board, in the game it followed."""
    tree = MoveTree.load(board)
    if document.board().fen() == tree.start.fen():
        tree.onto(document)


def _pgn_comment(note: Note, marks: _Marks, *, on_move: bool) -> str:
    """A note as PGN comment text. Braces are the one character a comment cannot carry."""
    said = ": ".join(part for part in (marks.words(note, on_move=on_move), note.text) if part)
    body = said.replace("{", "(").replace("}", ")")
    tags = f"[{', '.join(note.tags)}]" if note.tags else ""
    return " ".join(part for part in (body, tags) if part)


def _joined(existing: str, addition: str) -> str:
    return "  ".join(part for part in (existing, addition) if part)


def _board_from(fen: str) -> chess.Board:
    """A stored FEN as a board, only calling it chess960 when standard rules refuse it."""
    import chess

    board = chess.Board()
    try:
        board.set_fen(fen)
    except ValueError:
        board = chess.Board(chess960=True)
        try:
            board.set_fen(fen)
        except ValueError:
            return chess.Board()
    return board


def _board_at(game: Game, ply: int) -> chess.Board:
    """The game's position after `ply` half-moves, replayed from where it started."""
    import chess

    from backend.services.import_service import CHESS960_VARIANTS

    rows = list(game.positions or ())
    initial = rows[0].position.fen if rows and rows[0].ply == 0 else None
    chess960 = (game.variant or "").lower() in CHESS960_VARIANTS
    board = chess.Board(initial, chess960=chess960) if initial else chess.Board(chess960=chess960)
    board.chess960 = board.chess960 or board.has_chess960_castling_rights()
    _replay(board, list(game.moves_uci or ())[:ply])
    return board


def _replay(board: chess.Board, moves: Iterable[str]) -> chess.Board:
    """Push a UCI sequence, raising `ValueError` on the first move that is not legal."""
    for uci in moves:
        board.push(board.parse_uci(uci))
    return board


def _spelled(board: chess.Board, moves: Iterable[str]) -> list[str]:
    """`moves` replayed from `board` and written back as the board spells them.

    python-chess reads castling either way (`e1g1` or `e1h1`) and writes it the way the
    board's rules do: the king's destination in a standard game, king-takes-rook in
    chess960. Raises `ValueError` on the first move that is not legal. `board` is untouched.
    """
    replay = board.copy(stack=False)
    out: list[str] = []
    for uci in moves:
        move = replay.parse_uci(uci)
        out.append(replay.uci(move))
        replay.push(move)
    return out


def _spelled_leniently(board: chess.Board, moves: Iterable[str]) -> list[str]:
    """`_spelled`, keeping the stored spelling from the first move that no longer replays."""
    replay = board.copy(stack=False)
    stored = [str(uci) for uci in moves]
    out: list[str] = []
    for index, uci in enumerate(stored):
        try:
            move = replay.parse_uci(uci)
        except ValueError:
            return out + stored[index:]
        out.append(replay.uci(move))
        replay.push(move)
    return out


def _clean_moves(moves: Sequence[str]) -> list[str]:
    cleaned = [str(uci).strip() for uci in moves or ()]
    return [uci for uci in cleaned if uci]


def _is_prefix(first: Sequence[str], second: Sequence[str]) -> bool:
    """`first` is `second`, or the start of it."""
    return len(first) <= len(second) and all(
        uci == second[index] for index, uci in enumerate(first)
    )


def _day(moment: datetime) -> str:
    return moment.date().isoformat()


def _played(game: Game) -> str:
    return f" ({_day(game.played_at)})" if game.played_at is not None else ""


def _announce(session: Session, event: str, note: Note) -> None:
    """One note write on the `/events` stream, flat, the way every other event is shaped."""
    payload = note_payload(session, note)
    events_service.emit({"event": event, "note_id": payload.pop("id"), **payload})


def _announce_line(session: Session, event: str, line: Line) -> None:
    payload = line_payload(session, line)
    events_service.emit({"event": event, "line_id": payload.pop("id"), **payload})


def _contains(column: ColumnElement[str | None], value: str) -> ColumnElement[bool]:
    escaped = value.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return column.ilike(f"%{escaped}%", escape="\\")
