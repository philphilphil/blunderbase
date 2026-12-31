from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Protocol

from sqlalchemy import (
    ColumnElement,
    Delete,
    Integer,
    Select,
    UnaryExpression,
    and_,
    case,
    cast,
    delete,
    exists,
    func,
    or_,
    select,
    update,
)
from sqlalchemy.orm import Session, joinedload

from backend.db.enums import (
    Classification,
    Color,
    JobStatus,
    Platform,
    Result,
    RunStatus,
    Source,
    Speed,
)
from backend.db.models import (
    Account,
    AnalysisRun,
    CollectionRemoval,
    CorrespondenceNode,
    CorrespondenceSearch,
    DeletedGame,
    Game,
    GameCollection,
    GamePosition,
    ImportJob,
    Line,
    MoveEval,
    Note,
)
from backend.services import app_settings as app_settings_service
from backend.services import events as events_service

# What a game was for the owner. `None` for a game no account of theirs played in.
WIN = "win"
LOSS = "loss"
DRAW = "draw"
OUTCOMES = (WIN, LOSS, DRAW)

# Which platform a game's source implies when no account row claims it.
PLATFORM_FOR_SOURCE: dict[Source, Platform] = {
    Source.LICHESS: Platform.LICHESS,
    Source.CHESSCOM: Platform.CHESSCOM,
    Source.FICS: Platform.FICS,
}

# How the games table may be ordered, and the order it takes when nothing says otherwise.
# The expressions themselves are `GAME_ORDERS`, below the helpers they are built from.
SORT_DIRECTIONS = ("asc", "desc")
DEFAULT_ORDER = "played_at"
DEFAULT_DIRECTION = "desc"
# Orders the table no longer offers but an old bookmark may still carry. `tier` sorted by
# which pass a game had, and with one pass there is nothing left to rank, so it reads as
# the default rather than as a 400 on a link somebody saved.
LEGACY_ORDERS = {"tier": DEFAULT_ORDER}

# Rating series are read by a chat model as often as by a chart, so they are downsampled
# before they are handed over rather than after.
PROFILE_MAX_POINTS = 200

# Downsampling never touches the last year of a series, however dense, so a chart's
# 30d/90d windows always have enough points to draw a line rather than a lone dot.
PROFILE_RECENT_WINDOW_DAYS = 365

# However little budget the recent window leaves behind, the older prefix still gets to
# keep at least this many points, so ancient history never fully vanishes from the chart.
PROFILE_MIN_OLD_POINTS = 20

# How many worst moments a stored card keeps. The games table shows three and the coach
# asks for three by default; the few callers that want more than this are served by
# reading the evals, which is what the card exists to avoid for everyone else.
CARD_WORST_MOMENTS = 5

# How many games a card backfill rebuilds before it commits and lets go of the write lock.
CARD_BACKFILL_CHUNK = 200

# How many game ids one delete statement names. SQLite compiles an `IN` list into one bound
# parameter apiece and has a ceiling on those, so a caller with a long list is served by
# several statements rather than by one that would not compile.
DELETE_CHUNK = 500

# How deep into a game its shipped book looks. `explorer.MAX_BOOK_DEPTH` gives up at 40
# plies from the start and the deepest line two of the owner's games ever shared on a real
# 9.5k library was ply 18, so thirty is headroom over anything a repertoire reaches while
# still bounding what one game asks about to thirty positions.
BOOK_MAX_PLY = 30

# Continuations kept per ply. The panel that reads them is a four-column strip a few rows
# tall; the whole tree is the explorer page's job, and it is one click away.
BOOK_MAX_MOVES = 6


@dataclass(slots=True)
class GameFilters:
    """Everything `search_games` can narrow by. All fields are optional and AND-ed."""

    since: datetime | None = None
    until: datetime | None = None
    source: Source | None = None
    color: Color | None = None
    eco: str | None = None
    result: Result | None = None
    # The same game from the owner's side: "win" / "loss" / "draw", whichever colour.
    outcome: str | None = None
    # A set rather than one value: "blitz and rapid" is the ordinary question, and the
    # Stats page asks it by leaving speeds out. An empty tuple is not a filter — it would
    # match no game at all — and is treated as None; a game whose speed was never parsed
    # falls outside any set, which is what naming speeds means.
    speeds: tuple[Speed, ...] | None = None
    # A clock in seconds, as the sources store it: "600+5", and "600" is "600+0".
    time_control: str | None = None
    opponent: str | None = None
    variant: str | None = None
    has_blunders: bool | None = None
    analyzed: bool | None = None
    text: str | None = None
    # Whose games: True is the owner's own (the default everywhere, which is what keeps a
    # game added from the reference books out of every statistic without each one having
    # to remember), False is only those, None is both.
    mine: bool | None = True
    # One collection's games (`services.collections`). A filter like any other: nothing
    # about a game changes by being in one, so every screen built on these filters can be
    # narrowed to a collection without knowing collections exist.
    collection: int | None = None
    # Rated or casual. A game whose source never said is neither, and falls outside both.
    rated: bool | None = None


def search_games(
    session: Session,
    filters: GameFilters,
    limit: int = 50,
    offset: int = 0,
    order: str = DEFAULT_ORDER,
    direction: str = DEFAULT_DIRECTION,
) -> list[Game]:
    """Games matching `filters`, newest first unless another order is asked for."""
    statement = select(Game).where(*game_conditions(filters))
    statement = statement.order_by(*order_clauses(order, direction))
    return list(session.scalars(statement.limit(limit).offset(offset)))


def order_clauses(order: str, direction: str) -> list[UnaryExpression[Any]]:
    """One sortable column as ORDER BY, with the tiebreak that makes paging stable.

    Rows with nothing in the sorted column sink to the bottom whichever way the column
    points: an unanalysed game is not "the least bad". `id` breaks every tie, so two games
    with the same opponent cannot swap places between page 2 and page 3 — an order without
    a total tiebreak is an order that shows a row twice and hides another.
    """
    build = GAME_ORDERS.get(LEGACY_ORDERS.get(order, order))
    if build is None:
        raise ValueError(f"unknown order {order!r}; known orders: {', '.join(GAME_ORDERS)}")
    if direction not in SORT_DIRECTIONS:
        raise ValueError(
            f"unknown direction {direction!r}; known directions: {', '.join(SORT_DIRECTIONS)}"
        )
    column = build()
    sorted_column = column.desc() if direction == "desc" else column.asc()
    return [sorted_column.nulls_last(), Game.id.desc()]


def _opponent_column(white: Any, black: Any) -> ColumnElement[Any]:
    """Whichever of a pair of columns belongs to the opponent, by the owner's colour.

    NULL for a game no account of theirs played in, the way `opponent_name` answers None.
    """
    return case(
        (Game.owner_color == Color.WHITE, black),
        (Game.owner_color == Color.BLACK, white),
    )


def _outcome_column() -> ColumnElement[Any]:
    """The owner's result as the table shows it, falling back to the PGN result.

    Built out of `outcome_condition` rather than beside it, so the order and the `outcome`
    filter can never disagree about what a win is.
    """
    return func.coalesce(
        case(
            (outcome_condition(WIN), WIN),
            (outcome_condition(LOSS), LOSS),
            (outcome_condition(DRAW), DRAW),
        ),
        Game.result,
    )


# Longer than any clock, in seconds: where the correspondence games start in `_duration_column`.
_CORRESPONDENCE_FLOOR = 1_000_000_000


def _duration_column() -> ColumnElement[Any]:
    """About how long a game takes, in seconds: the estimate the importer reads speeds from.

    The stored text cannot be sorted by ("1800+10" comes before "60+1"). A correspondence
    game is longer than any game with a clock: Chess.com's "1/86400" by its seconds per move,
    then the ones that name no such pace. The pace is asked for beside the speed, because a
    PGN file of such a game says nothing else that makes it correspondence. A game with no
    clock is NULL and so sinks.
    """
    from backend.adapters.pgn_import import ESTIMATED_MOVES

    per_move = cast(func.substr(Game.time_control, 3), Integer)
    return case(
        (Game.time_control.like("1/%"), _CORRESPONDENCE_FLOOR + per_move),
        (Game.speed == Speed.CORRESPONDENCE, 2 * _CORRESPONDENCE_FLOOR),
        else_=Game.initial_clock + ESTIMATED_MOVES * func.coalesce(Game.increment, 0),
    )


# The orders `/games` will return, keyed the way the table's columns are named.
#
# Every one of them sorts on the value the cell shows rather than on a near neighbour of
# it: `result` reads the outcome with the raw result behind it exactly as the cell falls
# back, and `worst` reads the same stored card the `Worst` column reads rather than
# `stat_worst_win_loss`, which is the worst *blunder* of the primary run and so a different
# number for a game whose worst moment was a mistake. A game analysed before the card
# column existed has no stored card to read and sorts as though it had nothing — the same
# games `rebuild_game_cards` exists to catch up.
GAME_ORDERS: dict[str, Callable[[], ColumnElement[Any]]] = {
    "played_at": lambda: Game.played_at,
    "opponent": lambda: func.lower(_opponent_column(Game.white_name, Game.black_name)),
    "opponent_rating": lambda: _opponent_column(Game.white_rating, Game.black_rating),
    "color": lambda: Game.owner_color,
    # The two sides as the table now shows them — a game added from the reference books
    # has no opponent, so the library lists both players and sorts by either.
    "white": lambda: func.lower(Game.white_name),
    "white_rating": lambda: Game.white_rating,
    "black": lambda: func.lower(Game.black_name),
    "black_rating": lambda: Game.black_rating,
    "opening": lambda: func.lower(func.coalesce(Game.opening_name, Game.eco)),
    "result": _outcome_column,
    "time_control": _duration_column,
    "ply_count": lambda: Game.ply_count,
    "worst": lambda: Game.card["worst_moments"][0]["win_loss"].as_float(),
    "source": lambda: Game.source,
    # How many notes were written on this game (`note_counts`), as a correlated count so a
    # game with none sorts as 0 rather than sinking with the NULLs.
    "notes": lambda: (
        select(func.count(Note.id))
        .where(Note.game_id == Game.id, _shows_on_its_game())
        .scalar_subquery()
    ),
}


def _shows_on_its_game() -> ColumnElement[bool]:
    """`notes.shows_on_its_game`, imported when asked: `notes` imports this module."""
    from backend.services import notes as notes_service

    return notes_service.shows_on_its_game()


def count_games(session: Session, filters: GameFilters) -> int:
    """How many games match `filters`, for pagination."""
    statement = select(func.count(Game.id)).select_from(Game).where(*game_conditions(filters))
    return int(session.scalar(statement) or 0)


@dataclass(slots=True)
class SyncReset:
    """What `reset_synced_games` removed, in rows."""

    games: int = 0
    runs: int = 0
    notes: int = 0
    import_jobs: int = 0


class SyncRunningError(RuntimeError):
    """A reset asked for while a sync is still storing the games it would remove."""


@dataclass(slots=True)
class Deleted:
    """What `delete_games` removed, in rows, and how many it wrote down as deleted."""

    games: int = 0
    runs: int = 0
    notes: int = 0
    lines: int = 0
    remembered: int = 0


@dataclass(slots=True)
class _Removal:
    """One delete in progress: what it took, and what has to be said once it is committed."""

    deleted: Deleted = field(default_factory=Deleted)
    memberships: int = 0
    game_ids: list[int] = field(default_factory=list)
    # One `correspondence.search` frame per engine that was searching these games.
    searches: list[dict[str, Any]] = field(default_factory=list)


def delete_games(session: Session, game_ids: Sequence[int]) -> Deleted:
    """Delete some games and everything that only exists because of them (`_remove_games`).

    Every game deleted here leaves a `deleted_games` row behind, so an import cannot store
    it again without the owner saying so first — see `record_deletions`. The sync history
    stays: an owner who deleted forty games did not ask for the next sync of that source to
    start over, and `import_service.latest_cursor` is what would send it there.
    `reset_synced_games` is the one that wants both the other way round.
    """
    removal = _Removal()
    _remove_games(session, _unique_ids(game_ids), removal, remember=True)
    _finish_removal(session, removal)
    return removal.deleted


def synced_condition() -> ColumnElement[bool]:
    """The owner's own games off a site a sync reads: what `reset_synced_games` takes.

    Both halves are needed. A game added from the reference explorer carries `LICHESS` as
    its source too, but it is somebody else's and no sync would bring it back. And only a
    sync writes these sources for a game of the owner's: a PGN is `PGN` whatever site it was
    exported from, and a correspondence game is `ICCF` or `MANUAL`.
    """
    return and_(Game.source.in_(tuple(PLATFORM_FOR_SOURCE)), Game.is_owner_game.is_(True))


def count_synced_games(session: Session) -> int:
    """How many games `reset_synced_games` would take, for the page that offers it."""
    return int(session.scalar(select(func.count(Game.id)).where(synced_condition())) or 0)


def reset_synced_games(session: Session) -> SyncReset:
    """Take out the owner's synced games and their sync history, so a sync starts over.

    Everything a sync cannot bring back stays: games from a PGN, typed in, played by
    correspondence or added from the reference books, with all that hangs off them.

    Nothing is written into `deleted_games`, unlike `delete_games`: tombstones would block
    the very sync this is for. The ones already there stay, so a game the owner deleted by
    hand does not come back with the rest.

    The sync history goes because it is where the sites' cursors live
    (`import_service.latest_cursor`, `latest_unfinished`): a sync that found them would
    resume from where the games that are gone left off and import nothing.

    Refused while one of the sites is being synced. That sync read its cursor before the
    reset and writes a new one when it ends, over a history that no longer holds the games
    before it — every later sync would then step over them for good.
    """
    reset = SyncReset()
    # First, because it is a write: from here on this transaction holds SQLite's one write
    # lock, so no sync can start, store a game or finish between the look below and the commit.
    reset.import_jobs = _drop_sync_history(session)
    running = select(ImportJob.id).where(
        ImportJob.source.in_(tuple(PLATFORM_FOR_SOURCE)), ImportJob.status == JobStatus.RUNNING
    )
    if session.scalars(running.limit(1)).first() is not None:
        session.rollback()
        raise SyncRunningError("a sync is running; stop it or wait until it is done")

    removal = _Removal()
    ids = list(session.scalars(select(Game.id).where(synced_condition())))
    _remove_games(session, ids, removal, remember=False)
    # Again for the jobs the games that just went were still holding on to.
    reset.import_jobs += _drop_sync_history(session)
    _finish_removal(session, removal)

    reset.games = removal.deleted.games
    reset.runs = removal.deleted.runs
    reset.notes = removal.deleted.notes
    return reset


def _drop_sync_history(session: Session) -> int:
    """Delete the finished jobs of the synced sites that no stored game names; how many.

    A job a game still names is the one a reference game was added under. It is that game's
    provenance, holds no cursor, and stays with it.
    """
    named = select(Game.import_job_id).where(Game.import_job_id.is_not(None))
    return _deleted(
        session,
        delete(ImportJob).where(
            ImportJob.source.in_(tuple(PLATFORM_FOR_SOURCE)),
            ImportJob.status != JobStatus.RUNNING,
            ImportJob.id.not_in(named),
        ),
    )


def _remove_games(
    session: Session, ids: list[int], removal: _Removal, *, remember: bool
) -> None:
    """Delete these games and what hangs off them, uncommitted; the tally goes into `removal`.

    The schema already cascades — `game_positions`, `analysis_runs` and a game's notes name
    `ondelete="CASCADE"`, and `move_evals` follow their run — but the deletes are spelled
    out child-first anyway. It is what makes the counts real rather than guessed, it is what
    a database whose foreign keys are not enforced needs, and it is the order that drops a
    queued run *before* its game rather than trusting a worker not to claim it in between.

    The explorer's fold is marked dirty for these games' positions, which has to happen
    while the `game_positions` rows that name them are still there to be read. The
    positions themselves stay: they are the shared dictionary every game points into.

    What becomes of the notes written in these games is `notes.release_from_games`: those
    with something to say about a position stay without the game. A kept line belongs to the
    game it branches off and goes with it; a note that named that line but not the game
    survives with its `line_id` cleared, which is what that foreign key is `SET NULL` for.
    Collections stay too, rules and all, and only lose these games.

    A correspondence game's queued tasks go with it, and they have to be found the long
    way round: a task is a run over a FEN, so its `game_id` is NULL and `game_id IN (…)`
    never sees it, while the search row it belongs to cascades away with the node. Left
    behind, each one would still be claimed by a worker or a runner and would spend its
    whole node budget on a position nothing is waiting for — an expansion in flight is a
    dozen of those. So the runs are collected through the searches of the nodes about to
    go, while those rows are still there to be read. The infinite searches are collected
    there as well, because their engines run until somebody says stop.
    """
    # Imported here rather than at the top because all three import this module: the
    # explorer, the correspondence tree and the notes are built on what a game is, and a
    # delete is the one write that has to reach back the other way.
    from backend.services import correspondence as correspondence_service
    from backend.services import explorer as explorer_service
    from backend.services import notes as notes_service

    deleted = removal.deleted
    for chunk in _id_chunks(ids):
        # Only the ids that are really there, so the counts describe this call rather than
        # what it was asked about, and so an unknown id is a no-op rather than a refusal.
        present = list(session.scalars(select(Game.id).where(Game.id.in_(chunk))))
        if not present:
            continue
        if remember:
            deleted.remembered += record_deletions(session, present)
        explorer_service.mark_games_dirty(session, present)
        removal.searches += correspondence_service.closing_events(session, present)
        searches_of_these = (
            select(CorrespondenceSearch.id)
            .join(CorrespondenceNode, CorrespondenceSearch.node_id == CorrespondenceNode.id)
            .where(CorrespondenceNode.game_id.in_(present))
        )
        of_these = select(AnalysisRun.id).where(
            or_(
                AnalysisRun.game_id.in_(present),
                AnalysisRun.correspondence_search_id.in_(searches_of_these),
            )
        )
        _deleted(session, delete(MoveEval).where(MoveEval.run_id.in_(of_these)))
        deleted.runs += _deleted(session, delete(AnalysisRun).where(AnalysisRun.id.in_(of_these)))
        deleted.notes += notes_service.release_from_games(session, present)
        deleted.lines += _deleted(session, delete(Line).where(Line.game_id.in_(present)))
        removal.memberships += _deleted(
            session, delete(GameCollection).where(GameCollection.game_id.in_(present))
        )
        _deleted(
            session, delete(CollectionRemoval).where(CollectionRemoval.game_id.in_(present))
        )
        _deleted(session, delete(GamePosition).where(GamePosition.game_id.in_(present)))
        deleted.games += _deleted(session, delete(Game).where(Game.id.in_(present)))
        removal.game_ids += present


def _finish_removal(session: Session, removal: _Removal) -> None:
    """Commit a delete and tell whoever was still working with the games it took."""
    from backend.services import collections as collections_service
    from backend.services import live as live_service

    session.commit()
    live_service.forget_games(removal.game_ids)
    # Games left collections: their cached summaries would still score them, and other
    # open screens would keep the old counts.
    if removal.memberships:
        collections_service.notify_changed(None, membership=True)
    # After the commit, so the worker that acts on one finds the row already gone.
    for event in removal.searches:
        events_service.emit(event)
    # A bulk delete does not tell the identity map what it took, so a caller that goes on
    # using this Session — a CLI, a test, anything that is not one request — would keep
    # reading the games, notes and lines it has just deleted out of memory. A request-scoped
    # session is about to be closed and does not care either way.
    session.expunge_all()


# --- what an import may not bring back ------------------------------------
#
# A deleted game leaves nothing behind for the importer's duplicate lookup to find, so
# `deleted_games` is what stands in for it. The three functions below are the whole of it:
# one writes the rows, one is what the importer asks, and one is the owner taking it back.


def record_deletions(session: Session, game_ids: Sequence[int]) -> int:
    """Write down the games about to be deleted; how many rows were added.

    Uncommitted, like the rest of `delete_games`: the tombstone and the delete are one
    change, and a reader must never find a library that has lost the game and not yet
    remembered losing it.

    A game already written down — deleted, imported again on purpose, deleted again —
    is not written twice, so the list the owner reads is a list of games rather than a
    list of clicks.
    """
    rows = session.execute(
        select(
            Game.source,
            Game.source_id,
            Game.dedup_hash,
            Game.white_name,
            Game.black_name,
            Game.played_at,
        ).where(Game.id.in_(game_ids))
    ).all()
    written = 0
    for source, source_id, digest, white, black, played_at in rows:
        if identify(session, source, source_id, digest).deleted is not None:
            continue
        session.add(
            DeletedGame(
                source=source,
                source_id=source_id,
                dedup_hash=digest,
                white_name=white,
                black_name=black,
                played_at=played_at,
            )
        )
        # Flushed as it goes, so two identical games in one selection are one row.
        session.flush()
        written += 1
    return written


@dataclass(slots=True)
class Identity:
    """What the library already knows about a game that is arriving.

    Three answers, and exactly one of them is true of any game: it is already stored
    (`game`), it was deleted on purpose (`deleted`), or the library has never seen it.
    A stored game wins over a record of a deleted one — a game that is here is here,
    whatever was once thrown away that looks like it.
    """

    game: Game | None = None
    deleted: DeletedGame | None = None

    @property
    def known(self) -> bool:
        return self.game is not None or self.deleted is not None


def identify(
    session: Session, source: Source, source_id: str | None, digest: str
) -> Identity:
    """Does the library know this game — as a game it has, or as one it threw away?

    One function over both tables because it is one question, asked once per game arriving,
    and because the rule that answers it is subtle enough that two copies of it would drift:

    * The source's own ID is the identity where the source names one. A game *this* source
      names differently is a different game however identical it looks — two bullet
      rematches of the same short trap line share every scrap of the hash's material, and
      swallowing the second would lose it for good.
    * The content hash (moves + day + both names) is the fallback for a game that arrives
      by a route with no ID of its own: a PGN export of an already-synced Lichess game
      keeps all three even though its source and its source ID change. That fallback
      deliberately does not match a row this same source named, for the reason above.

    Which is why deleting a game and re-importing its PGN is refused: `deleted_games` is
    matched on exactly the terms `games` is, so the tombstone stands in for the row that is
    gone (`db.models.DeletedGame`).

    At most two statements, and one whenever the game is already stored — which is the case
    on every sync that re-reads an archive it has read before. The exact-ID match is
    preferred inside the statement rather than by asking for it first.
    """
    stored = session.scalars(_identity_query(Game, source, source_id, digest)).first()
    if stored is not None:
        return Identity(game=stored)
    gone = session.scalars(_identity_query(DeletedGame, source, source_id, digest)).first()
    return Identity(deleted=gone)


_IdentityTable = type[Game] | type[DeletedGame]


def _identity_query(
    table: _IdentityTable, source: Source, source_id: str | None, digest: str
) -> Select[Any]:
    """`identify`'s rule as one statement over whichever of the two tables is asked."""
    by_hash = table.dedup_hash == digest
    if not source_id:
        return select(table).where(by_hash).order_by(table.id)
    named = and_(table.source == source, table.source_id == source_id)
    return (
        select(table)
        .where(or_(named, and_(by_hash, or_(table.source != source, table.source_id.is_(None)))))
        # The row this source named is the answer whenever there is one; the hash is what
        # the rest is ranked by, and `id` only keeps the order from being arbitrary.
        .order_by(case((named, 0), else_=1), table.id)
    )


def list_deletions(
    session: Session, limit: int = 50, offset: int = 0
) -> tuple[list[DeletedGame], int]:
    """The games an import is currently refusing, newest deletion first, and how many."""
    rows = list(
        session.scalars(
            select(DeletedGame)
            .order_by(DeletedGame.deleted_at.desc(), DeletedGame.id.desc())
            .limit(limit)
            .offset(offset)
        )
    )
    total = int(session.scalar(select(func.count(DeletedGame.id))) or 0)
    return rows, total


def forget_deletions(session: Session, ids: Sequence[int] | None = None) -> int:
    """Forget some deletions, or all of them; how many records went.

    The game does not come back by itself: what goes is the refusal. The next import that
    offers the game stores it again as a new one, and that is a sync from the beginning or
    its PGN. An ordinary sync starts where the last one stopped and usually offers it no
    more. The new game has none of the old one's analysis, lines or symbols; the notes that
    stayed on its positions show in it again (`notes.release_from_games`).
    """
    forgotten = 0
    if ids is None:
        forgotten = _deleted(session, delete(DeletedGame))
    else:
        wanted = _unique_ids(ids)
        if not wanted:
            return 0
        for chunk in _id_chunks(wanted):
            forgotten += _deleted(session, delete(DeletedGame).where(DeletedGame.id.in_(chunk)))
    session.commit()
    # The bulk delete does not tell the identity map what it took, and SQLite hands the
    # freed primary keys straight back out: a caller that goes on using this Session would
    # otherwise find the next deletion it writes colliding with a record that is gone.
    session.expunge_all()
    return forgotten


def _unique_ids(game_ids: Iterable[int]) -> list[int]:
    """The ids asked for, once each, in the order they were given."""
    return list(dict.fromkeys(int(game_id) for game_id in game_ids))


def _id_chunks(ids: list[int]) -> list[list[int]]:
    """The ids as IN-sized batches: SQLite has a ceiling on bound parameters."""
    return [ids[start : start + DELETE_CHUNK] for start in range(0, len(ids), DELETE_CHUNK)]


def note_counts(session: Session, game_ids: Iterable[int]) -> dict[int, int]:
    """How many notes each of these games carries, in one query per chunk of ids.

    A game's own notes only — the ones written on it (`Note.game_id`): about the game, on a
    move of it, on a line pinned to it. A note written in another game, or in the explorer,
    on a position this game also reached turns up on the game screen, but it is not this
    game's, and a count that included it would grow every game of a popular opening each
    time one of them was annotated. Nor is one the game screen has nothing to show of
    (`notes.shows_on_its_game`). Every id asked about is a key, 0 for none.
    """
    ids = _unique_ids(game_ids)
    found = dict.fromkeys(ids, 0)
    for chunk in _id_chunks(ids):
        statement = (
            select(Note.game_id, func.count(Note.id))
            .where(Note.game_id.in_(chunk), _shows_on_its_game())
            .group_by(Note.game_id)
        )
        for game_id, count in session.execute(statement):
            found[int(game_id)] = int(count)
    return found


def _deleted(session: Session, statement: Delete) -> int:
    """Run one bulk delete and say how many rows it took."""
    return int(session.execute(statement.execution_options(synchronize_session=False)).rowcount)


def game_conditions(filters: GameFilters) -> list[ColumnElement[bool]]:
    """`filters` as WHERE clauses over `games`, for anything that selects games.

    Every one of them is either a column comparison or a correlated EXISTS, so the list
    can be dropped into a `select(Game)`, a `select(count)` or a join without a subquery
    of its own and without changing the row count.
    """
    conditions: list[ColumnElement[bool]] = []
    if filters.since is not None:
        conditions.append(Game.played_at >= filters.since)
    if filters.until is not None:
        conditions.append(Game.played_at <= filters.until)
    if filters.source is not None:
        conditions.append(Game.source == filters.source)
    if filters.color is not None:
        conditions.append(Game.owner_color == filters.color)
    if filters.eco:
        conditions.append(_starts_with(Game.eco, filters.eco))
    if filters.result is not None:
        conditions.append(Game.result == filters.result)
    if filters.outcome:
        conditions.append(outcome_condition(filters.outcome))
    if filters.speeds:
        conditions.append(Game.speed.in_(filters.speeds))
    if filters.time_control:
        conditions.append(time_control_condition(filters.time_control))
    if filters.variant:
        conditions.append(func.lower(Game.variant) == filters.variant.strip().casefold())
    if filters.opponent:
        conditions.append(opponent_condition(filters.opponent))
    if filters.has_blunders is not None:
        blunders = _has_classification(Classification.BLUNDER)
        conditions.append(blunders if filters.has_blunders else ~blunders)
    if filters.analyzed is not None:
        done = _has_done_run()
        conditions.append(done if filters.analyzed else ~done)
    if filters.text:
        conditions.append(_text_condition(filters.text))
    if filters.mine is not None:
        conditions.append(Game.is_owner_game.is_(filters.mine))
    if filters.collection is not None:
        conditions.append(in_collection_condition(filters.collection))
    if filters.rated is not None:
        conditions.append(Game.rated.is_(filters.rated))
    return conditions


def time_control_condition(time_control: str) -> ColumnElement[bool]:
    """The game was played at this clock, however its source spells it.

    Ten minutes without increment is "600+0" on Lichess and "600" on Chess.com, so a clock is
    compared by the numbers stored beside the text. What is no clock ("1/86400",
    "40/9000:1800") has only its text, and so has a game stored without the numbers.
    """
    from backend.adapters.pgn_import import read_time_control

    text = time_control.strip()
    same_text = Game.time_control == text
    initial, increment = read_time_control(text)
    if initial is None:
        return same_text
    same_clock = and_(
        Game.initial_clock == initial, func.coalesce(Game.increment, 0) == increment
    )
    return or_(same_clock, same_text)


def in_collection_condition(collection_id: int) -> ColumnElement[bool]:
    """The game is in this collection.

    An uncorrelated `IN` over the collection's memberships rather than a correlated EXISTS:
    SQLite reads the member list once, off the collection index, and tests each row against
    it with a bloom filter, where the EXISTS probed the membership key once per row. On the
    explorer's live fold, whose rows are every occurrence of a position, that halved a
    collection-scoped step at the root.
    """
    members = select(GameCollection.game_id).where(
        GameCollection.collection_id == int(collection_id)
    )
    return Game.id.in_(members)


def outcome_condition(outcome: str) -> ColumnElement[bool]:
    """"win" / "loss" / "draw" from the owner's side, whichever colour they had."""
    normalised = outcome.strip().casefold()
    if normalised == DRAW:
        return and_(Game.owner_color.is_not(None), Game.result == Result.DRAW)
    if normalised == WIN:
        wins_as = {Color.WHITE: Result.WHITE_WIN, Color.BLACK: Result.BLACK_WIN}
    elif normalised == LOSS:
        wins_as = {Color.WHITE: Result.BLACK_WIN, Color.BLACK: Result.WHITE_WIN}
    else:
        raise ValueError(f"unknown outcome {outcome!r}; known outcomes: {', '.join(OUTCOMES)}")
    return or_(
        *(
            and_(Game.owner_color == color, Game.result == result)
            for color, result in wins_as.items()
        )
    )


def owner_move_condition() -> ColumnElement[bool]:
    """The plies of `move_evals` that are the owner's own moves.

    White moves on the plies where `ply + Game.ply_offset` is even — the same numbering
    `_mover` gives the game view and the card, so a game set up with Black to move counts
    Black's moves as Black's here too. A game whose owner is unknown contributes every ply,
    which is the only honest answer when there is no "you" to filter by — unless the game
    is known not to be theirs at all (a reference game kept for study), which contributes
    none: there the honest answer is that nothing in it was their move.
    """
    parity = (MoveEval.ply + Game.ply_offset) % 2
    return or_(
        and_(Game.owner_color == Color.WHITE, parity == 0),
        and_(Game.owner_color == Color.BLACK, parity == 1),
        and_(Game.owner_color.is_(None), Game.is_owner_game.is_(True)),
    )


def get_game(session: Session, game_id: int) -> Game | None:
    """One game with its move lists; evals are fetched through `get_game_detail`."""
    return session.get(Game, game_id)


def set_engine_hidden(session: Session, game_id: int, hidden: bool) -> Game | None:
    """Show the engine on one game, or hold it back again. None for a game that is not there.

    The one thing about a stored game the owner changes by hand: the flag the import set
    from `hide_engine_new_games` (`Game.engine_hidden`), which is about what the screen
    shows and not about the game — so unlike the move-list mutations below it is safe on any
    game, imported or played, and touches nothing that describes the game itself. Committed
    here, because it is a whole action of its own.
    """
    game = session.get(Game, game_id)
    if game is None:
        return None
    game.engine_hidden = hidden
    session.commit()
    return game


def set_engine_hidden_on(session: Session, game_ids: Sequence[int], hidden: bool) -> int:
    """`set_engine_hidden` over a selection: the games page's footer, for a batch read first.

    Answers with how many games changed. A game already the way it was asked for, or not
    there at all, takes itself out of the count rather than the rest of the selection with
    it — the same receipt a delete of a selection gives.
    """
    result = session.execute(
        update(Game)
        .where(Game.id.in_(game_ids), Game.engine_hidden != hidden)
        .values(engine_hidden=hidden),
        execution_options={"synchronize_session": False},
    )
    session.commit()
    return int(result.rowcount or 0)


# --- the one mutation of a stored game ------------------------------------
#
# A `Game` is written once by the import pipeline and read for ever after: the eval graph,
# the cards, the stats folds, the explorer's book and every deduplication all assume the
# move list they saw last time is the move list there is. Correspondence play is the single
# exception — a game the owner is *playing* grows a move every few days — so the two
# functions below are where that exception lives, next to the immutability they break.
#
# **Nothing but `services.correspondence` may call them.** They are correct only for a game
# that is still being played: an unfinished `Game` whose analysis is its tree rather than a
# run, with no clocks, no source that could re-fetch it and no finished pass to invalidate.
# Calling them on an imported game would leave its runs, its card, its stat fold and its
# `dedup_hash` describing a game that no longer exists, and the next sync of its source
# would import the original again as a new game.
#
# What they keep in step, in one transaction and without committing it: the move lists and
# `ply_count`, the PGN (rebuilt from the headers the game carries and the moves it now
# has), the `dedup_hash` the importer identifies a game by, the `game_positions` rows with
# their `positions` upserted and marked for the explorer's book sweep, and the analysis card
# cleared so it is recomputed rather than read stale.


class GameMutationError(ValueError):
    """A move that cannot be added to or taken off a game."""


class GameFinishedError(GameMutationError):
    """A finished game, which is immutable again the moment it has a result."""


class IllegalMoveError(GameMutationError):
    """A move that cannot be played in the game's current position."""


def start_board(game: Game) -> Any:
    """The `chess.Board` a game begins from: its PGN's `FEN` header, or the initial array.

    The PGN is the one place a game's starting position is written down — there is no
    column for it — so it is the one place this asks.

    A chess960 game gets a chess960 board — by its variant, or by castling rights only a
    chess960 start can have — the same way the importer replayed it, so its moves parse in
    the king-takes-rook spelling they were stored in.
    """
    import chess

    from backend.services.import_service import CHESS960_VARIANTS

    fen = pgn_headers(game).get("FEN")
    chess960 = (game.variant or "").lower() in CHESS960_VARIANTS
    board = chess.Board(fen, chess960=chess960) if fen else chess.Board(chess960=chess960)
    board.chess960 = board.chess960 or board.has_chess960_castling_rights()
    return board


# The PGN's `FEN` tag, read without parsing the game: `game_summary` runs over every row of
# a list, and a full parse per row is exactly what a list cannot afford. Blanks and never
# `\s`: that takes newlines too, and a long run of empty lines in a comment would be read
# again from each of them, with the whole process waiting.
_FEN_HEADER = re.compile(r'^[ \t]*\[FEN[ \t]+"([^"\n]*)"[ \t]*\]', re.MULTILINE)
STANDARD_START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


def start_fen(game: Game) -> str | None:
    """The FEN a game starts from, or None for a game from the initial array.

    A chess960 game, a game set up from a position (an OTB fragment, a Lichess "from
    position" game, a correspondence game started from a FEN) is replayed, numbered and
    exported from here; a PGN that spells out the standard start is a standard game.
    """
    match = _FEN_HEADER.search(game.pgn or "")
    if match is None:
        return None
    fen = " ".join(match.group(1).split())
    if not fen or fen == STANDARD_START_FEN:
        return None
    return fen


def ply_offset(fen: str | None) -> int:
    """How far the numbering of a game from `fen` is shifted from ply 0 being White's move 1.

    Ply `p` of the game is White's move when `(p + offset)` is even, and it is move number
    `(p + offset) // 2 + 1`. Zero for the initial array; one for a game where Black moves
    first; `2 * (n - 1)` more for a start at move `n`.
    """
    if not fen:
        return 0
    fields = fen.split()
    black = len(fields) > 1 and fields[1].lower() == "b"
    try:
        fullmove = max(int(fields[5]), 1) if len(fields) > 5 else 1
    except ValueError:
        fullmove = 1
    return 2 * (fullmove - 1) + (1 if black else 0)


def is_chess960(game: Game) -> bool:
    """Whether a game is replayed as chess960, decided the way `start_board` decides it.

    By its variant, or by a start whose castling rights only a chess960 array can have — a
    Lichess "from position" game set up with a rook off its corner is standard by name and
    chess960 by its moves. The board, the move spelling (king-takes-rook) and the web's
    replay all have to agree on this, so it is said once, here, and sent with the summary.
    A start FEN that will not parse is not chess960: `start_board` would fail on it anyway.
    """
    import chess

    from backend.services.import_service import CHESS960_VARIANTS

    if (game.variant or "").lower() in CHESS960_VARIANTS:
        return True
    fen = start_fen(game)
    if fen is None:
        return False
    try:
        return chess.Board(fen).has_chess960_castling_rights()
    except ValueError:
        return False


def board_now(game: Game) -> Any:
    """The `chess.Board` after every move the game has, replayed from its start position."""
    board = start_board(game)
    for uci in game.moves_uci:
        board.push(board.parse_uci(uci))
    return board


def pgn_headers(game: Game) -> dict[str, str]:
    """The headers the game's stored PGN carries, as a plain dict.

    Empty for a game whose PGN cannot be read at all, which is the honest answer: the
    headers that matter are rewritten from the row on every rebuild anyway.
    """
    import io

    import chess.pgn

    if not (game.pgn or "").strip():
        return {}
    try:
        parsed = chess.pgn.read_game(io.StringIO(game.pgn))
    except Exception:
        return {}
    if parsed is None:
        return {}
    return {key: value for key, value in parsed.headers.items() if value}


def current_headers(game: Game) -> dict[str, str]:
    """The headers a PGN written from this game today has.

    The ones the game already carries are kept — `Event`, `Site` (the ICCF game's page),
    `Round`, `TimeControl`, `SetUp` and `FEN` among them — and the ones the database is the
    authority on are written over the top of them, so a PGN written now can never disagree
    with the row it was written from.
    """
    headers = pgn_headers(game)
    headers["White"] = game.white_name
    headers["Black"] = game.black_name
    headers["Result"] = str(game.result)
    for header, value in (
        ("WhiteElo", game.white_rating),
        ("BlackElo", game.black_rating),
        ("TimeControl", game.time_control),
        ("Termination", game.termination),
        ("ECO", game.eco),
        ("Opening", game.opening_name),
    ):
        if value is not None:
            headers[header] = str(value)
    if game.played_at is not None:
        headers["Date"] = game.played_at.strftime("%Y.%m.%d")
    return headers


def rebuild_pgn(game: Game) -> str:
    """The game's PGN written again from its headers (`current_headers`) and the moves it now
    has. The movetext is the mainline and nothing else: variations belong to the
    correspondence tree, which exports a PGN of its own.
    """
    import chess.pgn

    out = chess.pgn.Game()
    out.headers.update(current_headers(game))

    board = start_board(game)
    node: Any = out
    for uci in game.moves_uci:
        move = board.parse_uci(uci)
        node = node.add_variation(move)
        board.push(move)
    exporter = chess.pgn.StringExporter(headers=True, variations=False, comments=False)
    return str(out.accept(exporter))


def append_move(session: Session, game: Game, uci: str) -> Game:
    """Play one move onto a game that is still being played. Nothing else may call this.

    See the block above for why this function exists at all and why it is the only one of
    its kind. The move is validated by being played — an illegal one is an
    `IllegalMoveError` and writes nothing — and the SAN comes from the board it was played
    on, so a stored SAN can never disagree with the position it was made in.

    A finished game is refused: a result is what makes a game immutable again, and a move
    appended after one would be a game whose result describes a different position.

    Uncommitted on purpose. The caller is `correspondence.play_move`, which has a node to
    mark played in the same breath, and a game whose move list and tree were committed
    separately would be readable in between with the two disagreeing.
    """
    from backend.services import explorer as explorer_service
    from backend.services import import_service

    if game.result is not Result.UNKNOWN:
        raise GameFinishedError(
            f"game {game.id} finished as {game.result}; a finished game takes no more moves"
        )

    board = board_now(game)
    wanted = str(uci or "").strip()
    try:
        move = board.parse_uci(wanted)
    except ValueError as exc:
        raise IllegalMoveError(f"{wanted!r} cannot be played here: {exc}") from None
    # `parse_uci` hands back the null move before it checks legality, and a null move is
    # not something a game can hold — the same rule the repertoire's replay applies.
    if not move:
        raise IllegalMoveError(f"{wanted!r} is not a move")
    san = board.san(move)
    spelled = board.uci(move)
    board.push(move)

    ply = game.ply_count
    tip = session.scalars(
        select(GamePosition).where(GamePosition.game_id == game.id, GamePosition.ply == ply)
    ).first()
    if tip is None:
        raise GameMutationError(f"game {game.id} has no stored position at ply {ply}")
    tip.move_uci = spelled
    tip.move_san = san
    session.add(
        GamePosition(
            game_id=game.id,
            ply=ply + 1,
            position_id=import_service.position_for(session, board.fen()).id,
            move_uci=None,
            move_san=None,
        )
    )

    game.moves_uci = [*game.moves_uci, spelled]
    game.moves_san = [*game.moves_san, san]
    game.ply_count = ply + 1
    _restamp(session, game)
    session.flush()
    explorer_service.mark_positions_dirty(session, game.id)
    return game


def pop_move(session: Session, game: Game) -> Game:
    """Take the last move back off a game that is still being played. Nothing else may
    call this.

    The undo of `append_move`, with the same rules and the same reasoning: the stored
    position the move led to goes, the position it was played from forgets the move, and
    every derived field is rebuilt rather than patched. A game with no moves and a finished
    game are both refused.
    """
    from backend.services import explorer as explorer_service

    if game.result is not Result.UNKNOWN:
        raise GameFinishedError(
            f"game {game.id} finished as {game.result}; a finished game gives no moves back"
        )
    if not game.moves_uci:
        raise GameMutationError(f"game {game.id} has no moves to take back")

    ply = game.ply_count
    # Before the join row goes: it is that row that says which position to re-fold.
    explorer_service.mark_positions_dirty(session, game.id)
    session.execute(
        delete(GamePosition).where(GamePosition.game_id == game.id, GamePosition.ply == ply)
    )
    parent = session.scalars(
        select(GamePosition).where(GamePosition.game_id == game.id, GamePosition.ply == ply - 1)
    ).first()
    if parent is not None:
        parent.move_uci = None
        parent.move_san = None

    game.moves_uci = list(game.moves_uci[:-1])
    game.moves_san = list(game.moves_san[:-1])
    game.ply_count = ply - 1
    _restamp(session, game)
    session.flush()
    return game


def _restamp(session: Session, game: Game) -> None:
    """Everything a changed move list makes wrong: the opening, the PGN, the identity, the card.

    The `dedup_hash` is recomputed through the importer's own function rather than by a
    second copy of the recipe, so a game whose moves changed is identified by exactly what
    a PGN of those moves would be identified by. The opening comes first, because the PGN
    carries it in its `ECO` and `Opening` headers.
    """
    from backend.services import import_service

    _rename_opening(game)
    game.pgn = rebuild_pgn(game)
    game.dedup_hash = import_service.dedup_hash(
        import_service.ParsedGame(
            source=game.source,
            white_name=game.white_name,
            black_name=game.black_name,
            result=game.result,
            pgn=game.pgn,
            moves_uci=list(game.moves_uci),
            moves_san=list(game.moves_san),
            played_at=game.played_at,
        )
    )
    # NULL is "nobody has built this game's card", which is what a reader falls back to the
    # slow path on. A card built over a different move list would be read as current.
    game.card = None


def _rename_opening(game: Game) -> None:
    """Name the opening from the book, for a game whose moves have just changed.

    Every other game is named once, at ingest, from the deepest position on its line the
    vendored book knows — a game that grows a move at a time would otherwise reach the
    library with no ECO and no opening name at all, missing from the Opening filter, from
    the openings dimension in stats and from its own header.

    The same rule the explorer names positions by, so the two never disagree about a game,
    and re-asked on every change rather than only on the way in: a move taken back has to be
    able to take its name back with it. A name already there survives only where the book
    answers nothing — a game from a thematic position, where whatever the source said is the
    best there is.
    """
    from backend.adapters import openings

    board = start_board(game)
    epds = [board.epd()]
    for uci in game.moves_uci:
        board.push(board.parse_uci(uci))
        epds.append(board.epd())
    named = openings.deepest(epds)
    if named is not None:
        game.eco, game.opening_name = named.eco, named.name


def get_game_detail(
    session: Session,
    game_id: int,
    *,
    ply_range: tuple[int, int] | None = None,
    include_notes: bool = True,
    include_book: bool = True,
    include_kinds: bool = False,
) -> dict[str, Any] | None:
    """One game as the coach reads it: moves, evals, Maia predictions, notes and book.

    Every ply carries the eval of the run that ranks last among those reaching it — a run
    somebody asked for over any import pass, then the newer — so a requested look at the
    endgame shows up for the endgame and the import pass answers everywhere else. Maia's
    policy is merged the same way but separately, because it usually arrives from a run of
    its own. While Maia is switched off neither its predictions nor its fills are in the
    answer, for the browser and for the coach alike; they come back with the switch.

    `book` is the explorer's answer for the positions this game stood in, keyed by ply and
    carried *with* the game rather than fetched as the reader steps through it — see
    `game_book` for why that direction, and for why most games carry only a handful of keys.

    `include_kinds` puts an `error_kind` on the owner's mistakes and blunders
    (`services.error_kinds`), for the screen that names it once the move has been retried.
    Off by default: it reads more lines, and nothing else asks.
    """
    game = session.get(Game, game_id)
    if game is None:
        return None

    runs = analysis_runs(session, game_id)
    maia_enabled = app_settings_service.get_maia_enabled(session)
    if not maia_enabled:
        # A fill evaluated nothing, so with Maia off it has nothing to show.
        runs = [run for run in runs if not run.maia_only]
    evals, maia = merge_run_evals(session, runs, ply_range=ply_range)
    if not maia_enabled:
        maia = {}

    start, end = _ply_bounds(game, ply_range)
    offset = ply_offset(start_fen(game))
    moves = [
        _move_row(game, ply, evals.get(ply), maia.get(ply), offset)
        for ply in range(start, min(end, game.ply_count - 1) + 1)
    ]
    if include_kinds:
        # Imported inside the call: `services.stats` is built on this module.
        from backend.services import stats as stats_service

        own = [move["ply"] for move in moves if move.get("by_owner")]
        kinds = stats_service.error_kinds_of(
            session, game.id, [evals[ply] for ply in own if ply in evals]
        )
        for move in moves:
            if move["ply"] in kinds:
                move["error_kind"] = kinds[move["ply"]]

    from backend.services import collections as collections_service

    memberships = collections_service.collections_of(session, [game.id])
    detail: dict[str, Any] = {
        "game": game_summary(game, collections=memberships[game.id]),
        "ply_range": [start, end] if ply_range is not None else None,
        "moves": moves,
        "runs": [_run_summary(run) for run in runs],
    }
    if include_book:
        detail["book"] = game_book(session, game_id, ply_range=ply_range)
        detail["openings"] = game_openings(game)
    if include_notes:
        detail["notes"] = game_notes(session, game_id)
    return detail


def game_book(
    session: Session, game_id: int, *, ply_range: tuple[int, int] | None = None
) -> dict[int, dict[str, Any]]:
    """The owner's own book along one game: ply -> the tree of the position *before* it.

    Keyed by ply and shipped with the game on purpose. The alternative — a request per
    position as the reader steps — is a fetch per keystroke, which is the exact shape that
    took the server down once already (the stampede in `docs`' meltdown history), and it
    would refetch the same dozen answers every time somebody walked back and forth through
    an opening. Shipping them costs almost nothing because there are almost never many:
    `0017_explorer_book`'s own figure is that 452k of 463k positions in a real library are
    reached by exactly one game, and a position one game reached is not book, so a game
    carries entries for its opening and nothing after it.

    Two caps keep the work bounded whatever the game. Only plies up to `BOOK_MAX_PLY` are
    even looked at — `explorer.book_walk` gives up at 40 plies from the start and on a real
    library the deepest line two games ever shared was ply 18, so past thirty there is
    nothing to find and asking is pure cost. And each entry keeps `BOOK_MAX_MOVES`
    continuations, which is what the panel can draw; the explorer page is where the whole
    tree lives.

    The gate is `explorer.position_books`: at least two of the owner's games reached the
    position. Everything below that produces no key at all rather than an empty one, so a
    game whose positions are all singletons costs the three statements that establish
    exactly that — its plies, their positions, and how many games reached them — and adds
    nothing to the payload.

    Unfiltered by colour, like the explorer's own default view: "have I been here before"
    is a question about the owner's whole library, and the position's side to move already
    says whose choice a continuation was.

    A window narrows the book to it, one ply wider at the top end: the moves `ply_range`
    asks for run `start`..`end`, but the board can stand on the position *after* the last
    of them, and that position is book like any other.
    """
    # Imported inside the call: `services.explorer` builds its trees out of this module's
    # outcome and summary helpers, so the two can only meet here, the way `explorer` itself
    # reaches `services.notes`.
    from backend.services import explorer as explorer_service

    start, end = 0, BOOK_MAX_PLY
    if ply_range is not None:
        start = max(ply_range[0], 0)
        end = min(max(ply_range[1], 0) + 1, BOOK_MAX_PLY)
    if start > end:
        return {}

    rows = session.execute(
        select(GamePosition.ply, GamePosition.position_id).where(
            GamePosition.game_id == game_id,
            GamePosition.ply >= start,
            GamePosition.ply <= end,
        )
    ).all()
    if not rows:
        return {}

    books = explorer_service.position_books(
        session, [position_id for _ply, position_id in rows], limit=BOOK_MAX_MOVES
    )
    # A game that repeats a position gets the same entry under both plies, which is what a
    # reader stepping through it should see: the tree belongs to the position, not the ply.
    return {ply: books[position_id] for ply, position_id in rows if position_id in books}


def game_openings(game: Game) -> list[dict[str, Any]]:
    """Every position along the game the vendored book names, root first, as `ply`/`eco`/`name`.

    What the Book tab heads itself with: the name at a ply is the last entry at or before it,
    the same deepest-ancestor rule `explorer._opening` names a position by. Sparse rather than
    one name per ply because the book stops naming a few plies in, so a game carries a
    handful of entries whatever its length, and a board that has left the game line can still
    be named by the last of them it branched after.

    Worked from `moves_uci` in memory — no query — and only as far as `BOOK_MAX_PLY`, well past
    the deepest position the book names. A move that will not play ends the walk there.
    """
    from backend.adapters import openings

    board = start_board(game)
    named: list[dict[str, Any]] = []
    for ply in range(min(len(game.moves_uci), BOOK_MAX_PLY) + 1):
        if ply > 0:
            try:
                board.push(board.parse_uci(game.moves_uci[ply - 1]))
            except ValueError:
                break
        found = openings.find(board.epd())
        if found is not None:
            named.append({"ply": ply, "eco": found.eco, "name": found.name})
    return named


def analysis_runs(session: Session, game_id: int, done_only: bool = True) -> list[AnalysisRun]:
    """Every run over a game in `run_rank` order, so the one that should answer comes last."""
    statement = select(AnalysisRun).where(AnalysisRun.game_id == game_id)
    if done_only:
        statement = statement.where(AnalysisRun.status == RunStatus.DONE)
    runs = list(session.scalars(statement))
    runs.sort(key=run_rank)
    return runs


def run_rank(run: AnalysisRun) -> tuple[bool, int]:
    """Which of two runs over the same plies answers: the later one by this key wins.

    A run somebody asked for (priority above the import pass) outranks any import pass
    whatever their ages, because a person chose its engine and its limit and an import
    pass that happens to be re-queued afterwards must not quietly replace that answer.
    Among equals the higher id wins. Legacy deep rows carry priority 10, so a library
    analysed under the old tiers ranks the way it always did. `stats.primary_runs` and
    `explorer._ranked_occurrences` order by the same key in SQL.
    """
    return (run.priority > 0, run.id)


def merge_run_evals(
    session: Session,
    runs: Sequence[AnalysisRun],
    *,
    ply_range: tuple[int, int] | None = None,
) -> tuple[dict[int, MoveEval], dict[int, dict[str, Any]]]:
    """Fold a game's runs into one eval per ply and one Maia policy per ply.

    `runs` is applied in order, so whatever comes last wins; a run that only covers a ply
    window only overwrites that window. A run that carries no Maia policy leaves the
    policy from an earlier run in place, which is what makes a Stockfish pass over a game
    Maia has already seen additive rather than destructive — and a run that carries only
    some of the levels adds those levels rather than dropping the rest.
    """
    if not runs:
        return {}, {}
    statement = select(MoveEval).where(MoveEval.run_id.in_([run.id for run in runs]))
    if ply_range is not None:
        statement = statement.where(MoveEval.ply >= ply_range[0], MoveEval.ply <= ply_range[1])

    by_run: dict[int, list[MoveEval]] = {}
    for row in session.scalars(statement):
        by_run.setdefault(row.run_id, []).append(row)

    evals: dict[int, MoveEval] = {}
    maia: dict[int, dict[str, Any]] = {}
    for run in runs:
        for row in by_run.get(run.id, ()):
            if _carries_eval(row) or row.ply not in evals:
                evals[row.ply] = row
            if row.maia_policy:
                # Merged by level rather than replaced: a later run that computed only the
                # levels the game was missing — what `analysis.queue_maia_fill` queues —
                # adds its columns to the ones an older run already stored, and a run that
                # recomputed a level it shares wins that level alone.
                maia[row.ply] = {**maia.get(row.ply, {}), **row.maia_policy}
    return evals, maia


def _carries_eval(row: MoveEval) -> bool:
    """Whether a row says anything about the move, or is only a carrier for a policy."""
    return any(
        value is not None
        for value in (
            row.eval_before_cp,
            row.eval_before_mate,
            row.eval_after_cp,
            row.eval_after_mate,
            row.win_after,
            row.classification,
            row.best_move_uci,
        )
    )


def game_notes(session: Session, game_id: int) -> list[dict[str, Any]]:
    """Notes on the game, plus notes on any position the game reached.

    A note that names a ply or a variation carries them here too: the move list draws a
    marker where a note hangs, and it has no second call to find out where that is.

    A `position` note is somebody's thinking about a board this game happened to arrive at,
    written somewhere else — in another game, or in the explorer on a position nobody had
    played yet. Those rows carry where they came from (`game_id`, a `game` brief and the
    `move` it was written on) because the panel has to say so: unattributed advice appearing
    under a game the reader is working through reads as advice about *this* game, and for a
    note made on somebody else's moves that is simply false. Its symbols stay behind for the
    same reason: they judge the move of the other game, and a note that is nothing else is
    not listed here at all.

    The game's own notes lose symbols and drawings where the game no longer stands in their
    position (`notes.strays`): both would land on another board. One left empty is dropped,
    and one with words says `stray`, so that no reader takes it for the note on the move the
    game does have there. A `position` note says it too when the game it was written on never
    stood in the position itself, and then names no move.
    """
    # Imported here rather than at the top: `explorer` imports this module, and `notes`
    # imports `explorer`, so a module-level import would close the ring.
    from backend.services import notes as notes_service

    rows: list[dict[str, Any]] = []
    own = list(session.scalars(select(Note).where(Note.game_id == game_id)))
    gone = notes_service.strays(session, own)
    for note in own:
        scope = "line" if note.line_id is not None else "game"
        row = _note_row(note, scope=scope, ply=note.ply)
        if note.id in gone:
            if not note.text:
                continue
            row["symbols"], row["shapes"], row["stray"] = [], [], True
        rows.append(row)

    attached = (
        select(Note, func.min(GamePosition.ply))
        .join(GamePosition, GamePosition.position_id == Note.position_id)
        .where(
            GamePosition.game_id == game_id,
            Note.position_id.is_not(None),
            or_(Note.game_id.is_(None), Note.game_id != game_id),
            notes_service.says_something_anywhere(),
        )
        # The game each of these was written on is read for every row, so it is joined in
        # rather than lazy-loaded one note at a time.
        .options(joinedload(Note.game), joinedload(Note.line), joinedload(Note.position))
        .group_by(Note.id)
    )
    found = session.execute(attached).all()
    gone = notes_service.off_the_board(session, [note for note, _ in found])
    for note, reached in found:
        # `reached` and not `note.ply`: the query above excludes this game's own notes, so
        # the note's ply counts half-moves into *another* game and says nothing about where
        # this one arrived. Same-game notes carry their own ply, from the loop above.
        row = _note_row(note, scope="position", ply=reached)
        row["symbols"] = []
        row["game_id"] = note.game_id
        # A note with no game was written on the position itself (the explorer, the live
        # board, an assistant over MCP), and the position is where the panel links it back to.
        row["fen"] = note.position.fen if note.position is not None else None
        if note.game is not None:
            row["game"] = notes_service.game_brief(note.game)
            # That game does not stand in this position, so it has no move that led here.
            if note.id in gone:
                row["stray"] = True
            else:
                row["move"] = notes_service.note_move(note)
        rows.append(_compact(row))

    rows.sort(key=lambda row: row["created_at"], reverse=True)
    return rows


def get_last_games(
    session: Session, amount: int = 5, source: Source | None = None, speed: Speed | None = None
) -> list[Game]:
    """The newest games, the way the coach is usually asked for them."""
    return search_games(
        session,
        GameFilters(source=source, speeds=(speed,) if speed is not None else None),
        limit=max(amount, 0),
    )


def game_card(
    session: Session,
    game: Game,
    *,
    worst: int = 3,
    collections: Sequence[int] | None = None,
    notes: int | None = None,
    queued: bool | None = None,
) -> dict[str, Any]:
    """A game as a compact card: the summary, the eval curve and its worst moments.

    `queued` says an analysis run over the game is waiting or running, so a list can say
    "in queue" rather than offer to queue it again. A caller with many cards looks it up
    for all of them at once (`game_cards`); left out, it is looked up for this one.

    The expensive half is read off `Game.card`, written whenever the game's finished runs
    changed, so a page of fifty of these is fifty rows rather than a hundred queries over
    every MoveEval behind them. Two things still compute it here: a game analysed before
    the column existed, whose card is NULL, and a caller asking for more worst moments than
    a card keeps. Neither writes what it computed — this is what GET handlers call, and
    they do not commit.
    """
    stored = _stored_card(game, worst)
    card = stored if stored is not None else build_card(session, game, worst=max(worst, 0))
    return {
        **game_summary(game, collections=collections, notes=notes),
        "analyzed": card["analyzed"],
        # A card folded before there was one pass says `deep` instead; a deep run then was
        # exactly what a requested run is now, and refolding every card to rename the key
        # would be a library-wide write for nothing.
        "requested": bool(card.get("requested", card.get("deep", False))),
        "queued": queued if queued is not None else game.id in queued_games(session, [game.id]),
        "eval_curve": card["eval_curve"],
        "worst_moments": card["worst_moments"][: max(worst, 0)],
    }


def game_cards(session: Session, games: Iterable[Game], *, worst: int = 3) -> list[dict[str, Any]]:
    """`game_card` over a list, which is what `get_last_games` is usually followed by.

    Each card carries the collections its game is in, how many notes were written on it and
    whether a run over it is queued, each looked up once for the whole list.
    """
    from backend.services import collections as collections_service

    rows = list(games)
    ids = [game.id for game in rows]
    memberships = collections_service.collections_of(session, ids)
    notes = note_counts(session, ids)
    waiting = queued_games(session, ids)
    return [
        game_card(
            session,
            game,
            worst=worst,
            collections=memberships.get(game.id, []),
            notes=notes.get(game.id, 0),
            queued=game.id in waiting,
        )
        for game in rows
    ]


def queued_games(session: Session, game_ids: Sequence[int]) -> set[int]:
    """Which of these games have an analysis run waiting in the queue or running now.

    A Maia fill is left out: it only adds human levels to a game already evaluated, so it
    is not the pass a "queue the analysis" button would be asking for.
    """
    if not game_ids:
        return set()
    statement = select(AnalysisRun.game_id).where(
        AnalysisRun.game_id.in_(list(game_ids)),
        AnalysisRun.status.in_([RunStatus.QUEUED, RunStatus.RUNNING]),
        AnalysisRun.maia_only.is_(False),
    )
    return {game_id for game_id in session.scalars(statement.distinct()) if game_id is not None}


def build_card(session: Session, game: Game, *, worst: int = CARD_WORST_MOMENTS) -> dict[str, Any]:
    """The analysis half of a game's card, folded out of every finished run over it.

    Only the analysis: the game's own metadata is read live from the row by `game_card`, so
    a stored card can never go stale against a re-imported or re-attributed game — the
    only thing that ages it is analysis, and analysis is what rewrites it.

    The eval curve is one point per evaluated ply and stays that way. Whoever draws it
    decides how many points they want; a card that had already thinned it could not be
    un-thinned, and the API shape is the full curve.
    """
    runs = analysis_runs(session, game.id)
    evals, _maia = merge_run_evals(session, runs)
    curve = [
        {"ply": ply, "win": evals[ply].win_after}
        for ply in sorted(evals)
        if evals[ply].win_after is not None
    ]
    offset = ply_offset(start_fen(game))
    owned = (
        row
        for row in evals.values()
        if row.win_loss is not None and _is_owner_ply(game, row.ply, offset)
    )
    ranked = sorted(owned, key=lambda row: row.win_loss or 0.0, reverse=True)
    return {
        "analyzed": bool(runs),
        "requested": any(run.priority > 0 for run in runs),
        "eval_curve": curve,
        "worst_moments": [_moment_row(game, row, offset) for row in ranked[:worst]],
    }


def refresh_card(session: Session, game: Game) -> dict[str, Any]:
    """Recompute a game's stored card, leaving the commit to the caller.

    Deliberately without one: this belongs inside the transaction that changed the game's
    finished runs, so the card and the evals it describes become visible together and a
    reader can never catch one without the other.
    """
    card = build_card(session, game)
    game.card = card
    return card


def refresh_cards(session: Session, game_ids: Sequence[int]) -> int:
    """Refold the stored cards of these games; how many were rewritten.

    For the other writer that changes what a card says — `accounts.reconcile_games`,
    learning whose side of a game is whose, which is what decides the plies `build_card` is
    allowed to call the owner's worst moments. A card folded while the owner was unknown
    kept every ply and so lists the opponent's blunders as theirs, and unlike the stat
    summaries beside it there is no sweep that would notice: `rebuild_game_cards` is a
    command somebody has to run. So it is refolded here, in the transaction that recoloured
    the games, and the commit is left to that caller.

    A game with no stored card is left alone. NULL is what `game_card` folds live, so it
    already answers with the colour the row has now, and writing one here would only make
    the repair walk the evals of games nothing has asked about.
    """
    rebuilt = 0
    for game_id in game_ids:
        game = session.get(Game, game_id)
        if game is None or game.card is None:
            continue
        refresh_card(session, game)
        rebuilt += 1
    return rebuilt


def rebuild_game_cards(session: Session, *, chunk: int = CARD_BACKFILL_CHUNK) -> int:
    """Rewrite the stored card of every game with a finished run; how many were rebuilt.

    Only a library analysed before the cards existed needs this — from then on the runs
    keep their own game's card current. It is a convenience rather than a requirement:
    `game_card` computes what it does not find, so an un-backfilled library is slow, not
    wrong.

    Committing per chunk is what lets it run beside a live server: SQLite has one writer,
    and a single transaction over thousands of games would hold it for the whole sweep.
    """
    game_ids = list(session.scalars(select(Game.id).where(_has_done_run()).order_by(Game.id)))
    rebuilt = 0
    for start in range(0, len(game_ids), max(chunk, 1)):
        for game_id in game_ids[start : start + max(chunk, 1)]:
            game = session.get(Game, game_id)
            if game is not None:
                refresh_card(session, game)
                rebuilt += 1
        session.commit()
        # Nothing here needs the games again, and a sweep over a large library would
        # otherwise keep every one of them — PGN and all — in the identity map.
        session.expunge_all()
    return rebuilt


def _stored_card(game: Game, worst: int) -> dict[str, Any] | None:
    """The stored card, when it holds enough worst moments to answer `worst`.

    A card is cut at `CARD_WORST_MOMENTS`; one holding fewer than that held everything the
    game had to give, so slicing it stays complete however many were asked for.
    """
    card = game.card
    if card is None:
        return None
    kept = card["worst_moments"]
    if worst > len(kept) and len(kept) >= CARD_WORST_MOMENTS:
        return None
    return card


# A `Link` or `Site` header holding a web address — chess.com writes the game's page into
# `Link`, Lichess into `Site`, and a PGN exported from either keeps it. Matched on the raw
# PGN text rather than through a parse: this runs once per row of a games page.
_LINKED_HEADER = re.compile(r'\[(?:Link|Site)\s+"(https?://[^"\s]+)"\]')
LICHESS_GAME_URL = "https://lichess.org/{id}"


def game_url(game: Game) -> str | None:
    """Where this game lives on the site it came from, or None for a game that lives nowhere.

    A Lichess game is `lichess.org/<id>` by construction — the id is its `source_id` — and
    every other game is whatever web address its PGN carries in `Link` or `Site`: chess.com
    puts the game page there, and a file exported from either site keeps the header, so an
    uploaded PGN links back too. A FICS game, an OTB game and a hand-typed correspondence
    game have no page anywhere and answer None; a `Site` of "Chess.com" or "?" is not an
    address and is skipped.
    """
    if game.source == Source.LICHESS and game.source_id:
        return LICHESS_GAME_URL.format(id=game.source_id)
    match = _LINKED_HEADER.search(game.pgn or "")
    return match.group(1) if match else None


def game_summaries(session: Session, games: Iterable[Game]) -> list[dict[str, Any]]:
    """`game_summary` over a page of games, each with its collections and its note count.

    Both are one query for the whole page rather than one per row, which is the difference
    between a list of fifty games and a hundred and one queries.
    """
    from backend.services import collections as collections_service

    rows = list(games)
    ids = [game.id for game in rows]
    memberships = collections_service.collections_of(session, ids)
    notes = note_counts(session, ids)
    return [
        game_summary(game, collections=memberships.get(game.id, []), notes=notes.get(game.id, 0))
        for game in rows
    ]


def game_summary(
    game: Game,
    *,
    collections: Sequence[int] | None = None,
    notes: int | None = None,
) -> dict[str, Any]:
    """The compact form of a game every payload in the service layer embeds.

    `collections` is the ids of the collections the game is in, and `notes` how many notes
    were written on it (`note_counts`), for the callers that have looked them up
    (`game_summaries`, `game_cards`; `get_game_detail` for the collections); left out, the
    key is absent rather than a value that would claim the game is in none, or has none.
    """
    summary = _compact(
        {
            "id": game.id,
            "source": str(game.source),
            "source_id": game.source_id,
            "url": game_url(game),
            "played_at": _stamp(game.played_at),
            "color": str(game.owner_color) if game.owner_color else None,
            "is_owner_game": game.is_owner_game,
            "engine_hidden": game.engine_hidden,
            "result": str(game.result),
            "outcome": outcome_of(game),
            "white": game.white_name,
            "black": game.black_name,
            "white_rating": game.white_rating,
            "black_rating": game.black_rating,
            "opponent": opponent_name(game),
            "opponent_rating": opponent_rating(game),
            "rating": owner_rating(game),
            "speed": str(game.speed) if game.speed else None,
            "time_control": game.time_control,
            "initial_clock": game.initial_clock,
            "increment": game.increment,
            "rated": game.rated,
            "variant": game.variant if game.variant != "standard" else None,
            "start_fen": start_fen(game),
            "chess960": True if is_chess960(game) else None,
            "eco": game.eco,
            "opening": game.opening_name,
            "termination": game.termination,
            "ply_count": game.ply_count,
        }
    )
    if collections is not None:
        summary["collections"] = list(collections)
    if notes is not None:
        summary["note_count"] = notes
    return summary


def outcome_of(game: Game) -> str | None:
    """"win" / "loss" / "draw" from the owner's side, or None when they did not play."""
    return outcome_from(game.owner_color, game.result)


def outcome_from(color: Color | None, result: Result) -> str | None:
    """The same rule as `outcome_of` for callers that selected the two columns."""
    if color is None:
        return None
    if result == Result.DRAW:
        return DRAW
    if result == Result.WHITE_WIN:
        return WIN if color == Color.WHITE else LOSS
    if result == Result.BLACK_WIN:
        return WIN if color == Color.BLACK else LOSS
    return None


def score_from(outcome: str | None) -> float | None:
    return {WIN: 1.0, DRAW: 0.5, LOSS: 0.0}.get(outcome or "")


def owner_rating(game: Game) -> int | None:
    if game.owner_color == Color.WHITE:
        return game.white_rating
    if game.owner_color == Color.BLACK:
        return game.black_rating
    return None


def opponent_name(game: Game) -> str | None:
    if game.owner_color == Color.WHITE:
        return game.black_name
    if game.owner_color == Color.BLACK:
        return game.white_name
    return None


def opponent_rating(game: Game) -> int | None:
    if game.owner_color == Color.WHITE:
        return game.black_rating
    if game.owner_color == Color.BLACK:
        return game.white_rating
    return None


@dataclass(slots=True)
class ProfileRow:
    """One of the owner's games, reduced to what the profile actually reads."""

    id: int
    played_at: datetime | None
    source: Source
    speed: Speed | None
    result: Result
    owner_color: Color | None
    white_rating: int | None
    black_rating: int | None
    white_account_id: int | None
    black_account_id: int | None

    @property
    def account_id(self) -> int | None:
        """The account on the owner's side of the board, where a row names one."""
        return self.white_account_id if self.owner_color == Color.WHITE else self.black_account_id

    @property
    def rating(self) -> int | None:
        """The owner's rating in this game — `owner_rating` off the same two columns."""
        if self.owner_color == Color.WHITE:
            return self.white_rating
        if self.owner_color == Color.BLACK:
            return self.black_rating
        return None


class PlacedRow(Protocol):
    """What `platform_of` needs of a game: where it came from, and whose account played it."""

    @property
    def source(self) -> Source | None: ...

    @property
    def account_id(self) -> int | None: ...


def platform_of(row: PlacedRow, accounts: dict[int, Account]) -> str | None:
    """Where a game was played: the owner's account if one claims it, else its source."""
    account = accounts.get(row.account_id) if row.account_id is not None else None
    if account is not None:
        return str(account.platform)
    platform = PLATFORM_FOR_SOURCE.get(row.source) if row.source is not None else None
    return str(platform) if platform is not None else None


def get_player_profile(
    session: Session, *, max_points: int = PROFILE_MAX_POINTS
) -> dict[str, Any]:
    """Ratings over time per platform, volume and platforms for the owner's accounts.

    Rating series are per platform *and* speed, because a bullet rating and a classical
    rating on the same site are two different numbers and averaging them says nothing.

    This is the one read that walks the *whole* library, so it selects the ten columns it
    adds up rather than hydrating games: a `select(Game)` would parse every one of their
    PGNs, cards and stat summaries to count a rating and a result, which on a library of a
    few thousand games is seconds of a worker thread the rest of the app is queueing for.
    """
    accounts = {
        account.id: account for account in session.scalars(select(Account).order_by(Account.id))
    }
    statement = (
        select(
            Game.id,
            Game.played_at,
            Game.source,
            Game.speed,
            Game.result,
            Game.owner_color,
            Game.white_rating,
            Game.black_rating,
            Game.white_account_id,
            Game.black_account_id,
        )
        .where(Game.owner_color.is_not(None))
        .order_by(Game.played_at.asc().nulls_last(), Game.id.asc())
    )
    games = [
        ProfileRow(
            id=row.id,
            played_at=row.played_at,
            source=row.source,
            speed=row.speed,
            result=row.result,
            owner_color=row.owner_color,
            white_rating=row.white_rating,
            black_rating=row.black_rating,
            white_account_id=row.white_account_id,
            black_account_id=row.black_account_id,
        )
        for row in session.execute(statement)
    ]

    series: dict[tuple[str | None, str | None], list[dict[str, Any]]] = {}
    volume: dict[str, dict[str, int]] = {"source": {}, "speed": {}, "platform": {}, "year": {}}
    counts = {WIN: 0, DRAW: 0, LOSS: 0}
    per_account: dict[int, dict[str, Any]] = {}
    first: datetime | None = None
    last: datetime | None = None

    for game in games:
        platform = platform_of(game, accounts)
        speed = str(game.speed) if game.speed else None
        _bump(volume["source"], str(game.source))
        _bump(volume["speed"], speed or "unknown")
        _bump(volume["platform"], platform or "unknown")
        if game.played_at is not None:
            _bump(volume["year"], str(game.played_at.year))
            first = game.played_at if first is None else min(first, game.played_at)
            last = game.played_at if last is None else max(last, game.played_at)
        outcome = outcome_from(game.owner_color, game.result)
        if outcome is not None:
            counts[outcome] += 1

        rating = game.rating
        if rating is not None and game.played_at is not None:
            series.setdefault((platform, speed), []).append(
                {"at": _stamp(game.played_at), "rating": rating, "game_id": game.id}
            )

        account_id = game.account_id
        if account_id is not None:
            entry = per_account.setdefault(account_id, {"games": 0, "first": None, "last": None})
            entry["games"] += 1
            if game.played_at is not None:
                entry["first"] = min(entry["first"] or game.played_at, game.played_at)
                entry["last"] = max(entry["last"] or game.played_at, game.played_at)

    ratings = []
    for (platform, speed), points in sorted(
        series.items(), key=lambda item: (item[0][0] or "", item[0][1] or "")
    ):
        values = [point["rating"] for point in points]
        ratings.append(
            {
                "platform": platform,
                "speed": speed,
                "games": len(points),
                "current": values[-1],
                "min": min(values),
                "max": max(values),
                "points": _downsample(points, max_points),
            }
        )

    played = len(games)
    return {
        "accounts": [
            {
                "id": account.id,
                "platform": str(account.platform),
                "username": account.username,
                "display_name": account.display_name,
                "is_owner": account.is_owner,
                "games": per_account.get(account.id, {}).get("games", 0),
                "first_game": _stamp(per_account.get(account.id, {}).get("first")),
                "last_game": _stamp(per_account.get(account.id, {}).get("last")),
            }
            for account in accounts.values()
        ],
        "ratings": ratings,
        "volume": {
            "games": played,
            "wins": counts[WIN],
            "draws": counts[DRAW],
            "losses": counts[LOSS],
            "score": _ratio(counts[WIN] + 0.5 * counts[DRAW], played),
            "first_game": _stamp(first),
            "last_game": _stamp(last),
            "by_source": dict(sorted(volume["source"].items())),
            "by_speed": dict(sorted(volume["speed"].items())),
            "by_platform": dict(sorted(volume["platform"].items())),
            "by_year": dict(sorted(volume["year"].items())),
        },
    }


def _has_classification(classification: Classification) -> ColumnElement[bool]:
    """An owner move of this class in the game's primary run, the one Stats read.

    Only that run, not any finished one: a blunder in a shallow import pass that a deeper
    requested run has since called a mistake is not a blunder any more. Matching every done
    run kept such a game under "has blunders" while Stats counted none in it and its card
    said "mistake". A run over a ply window ("analyse from here") is not a primary run, so
    what it says about its window shows on the card and the game page, which merge every
    run, but is counted neither by Stats nor by this filter — the two agree with each other,
    which is the promise the library's filter makes.
    Correlated on the game, so each row costs an index lookup, not a pass over every run.
    """
    from backend.services import stats as stats_service

    return exists(
        select(MoveEval.id)
        .where(
            MoveEval.run_id == stats_service.primary_runs(Game.id).correlate(Game),
            MoveEval.classification == classification,
            owner_move_condition(),
        )
        .correlate(Game)
    )


def _has_done_run() -> ColumnElement[bool]:
    return exists(
        select(AnalysisRun.id)
        .where(AnalysisRun.game_id == Game.id, AnalysisRun.status == RunStatus.DONE)
        .correlate(Game)
    )


def opponent_condition(name: str) -> ColumnElement[bool]:
    """Whoever was on the other side of the board — either name when there is no owner."""
    return or_(
        and_(Game.owner_color == Color.WHITE, _contains(Game.black_name, name)),
        and_(Game.owner_color == Color.BLACK, _contains(Game.white_name, name)),
        and_(
            Game.owner_color.is_(None),
            or_(_contains(Game.white_name, name), _contains(Game.black_name, name)),
        ),
    )


def _text_condition(text: str) -> ColumnElement[bool]:
    """Free text over the metadata a game is actually looked up by.

    Deliberately not over the raw PGN: a substring scan of every game's moves is the one
    query on this table that does not stay cheap, and the move list is what the explorer
    and the position index are for.
    """
    return or_(
        _contains(Game.white_name, text),
        _contains(Game.black_name, text),
        _contains(Game.opening_name, text),
        _contains(Game.eco, text),
        _contains(Game.termination, text),
    )


def _contains(column: ColumnElement[str | None], value: str) -> ColumnElement[bool]:
    return column.ilike(f"%{_escape_like(value)}%", escape="\\")


def _starts_with(column: ColumnElement[str | None], value: str) -> ColumnElement[bool]:
    return column.ilike(f"{_escape_like(value)}%", escape="\\")


def _escape_like(value: str) -> str:
    return value.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _ply_bounds(game: Game, ply_range: tuple[int, int] | None) -> tuple[int, int]:
    if ply_range is None:
        return 0, max(game.ply_count - 1, 0)
    start, end = ply_range
    return max(start, 0), max(end, 0)


def _mover(ply: int, offset: int = 0) -> Color:
    """Who plays ply `ply` of a game whose numbering is shifted by `offset` (`ply_offset`)."""
    return Color.WHITE if (ply + offset) % 2 == 0 else Color.BLACK


def _is_owner_ply(game: Game, ply: int, offset: int = 0) -> bool:
    if game.owner_color is None:
        return True
    return _mover(ply, offset) == game.owner_color


def _move_row(
    game: Game,
    ply: int,
    row: MoveEval | None,
    maia: dict[str, Any] | None,
    offset: int = 0,
) -> dict[str, Any]:
    san = game.moves_san[ply] if ply < len(game.moves_san) else None
    uci = game.moves_uci[ply] if ply < len(game.moves_uci) else None
    clocks = game.clocks or []
    move: dict[str, Any] = {
        "ply": ply,
        "move_number": (ply + offset) // 2 + 1,
        "color": str(_mover(ply, offset)),
        "san": san,
        "uci": uci,
        "clock": clocks[ply] if ply < len(clocks) else None,
        "by_owner": _is_owner_ply(game, ply, offset) if game.owner_color is not None else None,
    }
    if row is not None:
        move.update(
            {
                "eval_before_cp": row.eval_before_cp,
                "eval_before_mate": row.eval_before_mate,
                "eval_after_cp": row.eval_after_cp,
                "eval_after_mate": row.eval_after_mate,
                "win_before": row.win_before,
                "win_after": row.win_after,
                "win_loss": row.win_loss,
                "classification": str(row.classification) if row.classification else None,
                "best_move_uci": row.best_move_uci,
                "best_lines": row.best_lines,
                "run_id": row.run_id,
            }
        )
    if maia:
        move["maia"] = maia
    return _compact(move)


def _moment_row(game: Game, row: MoveEval, offset: int = 0) -> dict[str, Any]:
    san = game.moves_san[row.ply] if row.ply < len(game.moves_san) else row.move_san
    return _compact(
        {
            "ply": row.ply,
            "move_number": (row.ply + offset) // 2 + 1,
            "san": san,
            "uci": row.move_uci,
            "win_loss": row.win_loss,
            "classification": str(row.classification) if row.classification else None,
            "best_move_uci": row.best_move_uci,
        }
    )


def _run_summary(run: AnalysisRun) -> dict[str, Any]:
    engine = run.engine
    return _compact(
        {
            "id": run.id,
            "engine_id": run.engine_id,
            # False rather than dropped by `_compact`: whether a person asked for this run
            # is what the badge colours by, so it is always said.
            "requested": run.priority > 0,
            "seconds": run.seconds,
            "maia": run.maia,
            # None rather than False, so `_compact` leaves the key off every ordinary
            # pass: a run that searched is the reader's default, a fill is what is said.
            "maia_only": True if run.maia_only else None,
            "status": str(run.status),
            "engine": engine.label if engine is not None else None,
            "engine_kind": str(engine.kind) if engine is not None else None,
            "depth": run.depth,
            "nodes": run.nodes,
            "multipv": run.multipv,
            "ply_start": run.ply_start,
            "ply_end": run.ply_end,
            "finished_at": _stamp(run.finished_at),
        }
    )


def _note_row(note: Note, *, scope: str, ply: int | None) -> dict[str, Any]:
    return _compact(
        {
            "id": note.id,
            "text": note.text,
            "tags": list(note.tags or ()),
            "symbols": list(note.symbols or ()),
            "shapes": list(note.shapes or ()),
            "scope": scope,
            "ply": ply,
            # Whether `ply` names a move the note is not about; `game_notes` knows.
            "stray": False,
            "line_id": note.line_id,
            "source": str(note.source),
            "created_at": _stamp(note.created_at),
            "updated_at": _stamp(note.updated_at),
        }
    )


def _downsample(points: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """Thin a series to roughly `limit` points without starving recent history.

    Every point within the last `PROFILE_RECENT_WINDOW_DAYS` days before the series'
    *last* point is kept untouched, however dense that stretch is. The older prefix is
    uniformly thinned into whatever budget remains, with a floor of
    `PROFILE_MIN_OLD_POINTS` so ancient history never fully disappears -- which can push
    the result a little past `limit`. If the recent window alone exceeds `limit`, it is
    kept in full anyway: recent fidelity wins over the cap. The first and last points of
    the whole series are always kept, and the result stays chronologically sorted.
    """
    if limit <= 0 or len(points) <= limit:
        return points

    cutoff = datetime.fromisoformat(points[-1]["at"]) - timedelta(days=PROFILE_RECENT_WINDOW_DAYS)
    split = next(
        (
            index
            for index, point in enumerate(points)
            if datetime.fromisoformat(point["at"]) >= cutoff
        ),
        len(points),
    )
    old, recent = points[:split], points[split:]
    if len(recent) >= limit:
        return recent

    old_budget = min(max(PROFILE_MIN_OLD_POINTS, limit - len(recent)), len(old))
    return _uniform_downsample(old, old_budget) + recent


def _uniform_downsample(points: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """Thin a series to at most `limit` points, always keeping the first and the last."""
    if limit <= 0 or len(points) <= limit:
        return points
    step = len(points) / limit
    kept = [points[int(index * step)] for index in range(limit - 1)]
    kept.append(points[-1])
    return kept


def _bump(counter: dict[str, int], key: str) -> None:
    counter[key] = counter.get(key, 0) + 1


def _ratio(numerator: float, denominator: float) -> float | None:
    if not denominator:
        return None
    return round(numerator / denominator, 4)


def _stamp(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _compact(payload: dict[str, Any]) -> dict[str, Any]:
    """Drop the keys that carry nothing: every one of these payloads is read by a model."""
    return {key: value for key, value in payload.items() if value is not None}
