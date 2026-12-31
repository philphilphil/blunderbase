from __future__ import annotations

import threading
import time
from collections import Counter
from collections.abc import Callable, Iterable, Mapping, Sequence
from concurrent.futures import Future
from dataclasses import dataclass, fields, is_dataclass, replace
from datetime import UTC, datetime, timedelta
from enum import Enum
from typing import Any, NamedTuple

from sqlalchemy import ColumnElement, Integer, and_, case, func, null, or_, select
from sqlalchemy.orm import Session, aliased, undefer

from backend.db.enums import Classification, Color, EngineKind, ErrorKind, RunStatus
from backend.db.models import (
    AnalysisRun,
    Engine,
    Game,
    GameCollection,
    GamePosition,
    MoveEval,
    Position,
)
from backend.services import error_kinds
from backend.services import games as games_service
from backend.services.games import (
    DRAW,
    LOSS,
    WIN,
    GameFilters,
    game_conditions,
    game_summary,
    outcome_from,
    owner_move_condition,
)

# The dimensions `get_stats` knows how to aggregate over.
BY_OPENING = "performance_by_opening"

DIMENSIONS = (
    "blunders_by_kind",
    "blunders_by_phase",
    "blunders_by_piece",
    "performance_by_speed",
    "performance_by_hour",
    BY_OPENING,
    "time_trouble_loss",
    "rating_trend",
)

# Named in the design spec, waiting on tactical motif detection that the engine pipeline
# does not produce yet. Asked for by name it says so, rather than pretending to answer.
PLANNED_DIMENSIONS = ("blunders_by_motif",)

PHASES = ("opening", "middlegame", "endgame")
PIECES = ("pawn", "knight", "bishop", "rook", "queen", "king")

# What kind of mistake a mistake was, in the order every answer lists them, and the bucket
# for the ones nothing could be read off: the last move of a game, mostly, which has no next
# ply to hold the refutation. `services.error_kinds` is the rule.
ERROR_KINDS = tuple(str(kind) for kind in ErrorKind)
UNKNOWN_KIND = "unknown"

# Phase heuristic. Non-pawn material is counted over both sides from the FEN (a full board
# is 62), so a queenless four-piece position is an endgame on move 15 and a game with both
# queens on is not one on move 60.
PIECE_VALUES = {"q": 9, "r": 5, "b": 3, "n": 3}
ENDGAME_MATERIAL = 14
OPENING_PLIES = 24

# Seconds left on the mover's own clock, before the move. The bands below are what
# "time trouble" means here; a caller with a different idea passes its own.
TIME_TROUBLE_THRESHOLDS: tuple[float, ...] = (10.0, 30.0, 60.0)

# How long a stretch of games the Stats page's trend draws by week, and by month; anything
# longer is drawn by year. Half a year is 26 points and three years 36, which is about what
# the chart can hold and still be read.
WEEKLY_TREND = timedelta(days=183)
MONTHLY_TREND = timedelta(days=3 * 366)

# How many of a game's own worst moments its summary keeps. The dashboard asks for five and
# the coach for a handful more, and a moment only reaches that list by being among the worst
# in the whole library — so a game would have to hold twenty-four of the library's worst
# moments by itself before the twenty-fifth could ever be wanted. The cap trims the mildest,
# which are the ones nothing ranks anyway.
STAT_SUMMARY_WORST_MOMENTS = 24

# How many moves' lines are read at once to name their kinds. A chunk rather than a library's
# worth in one IN list, and rather than a query a move.
ERROR_KIND_LOOKUP_CHUNK = 400
# How many positions back a run of captures is followed to where it began. Three captures
# each is as long as a trade gets short of a pile-up on one square.
ERROR_KIND_LOOKBACK_PLIES = 6

# How many games a summary backfill folds before it commits and lets go of the write lock.
STAT_SUMMARY_BACKFILL_CHUNK = 100

# How long the "every summary is current" answer is trusted while it is still False. True is
# kept forever — `analysis.complete_run` is what keeps it true — so this is only the cost of
# noticing that a backfill has finished, paid once a minute for as long as one is running.
SUMMARIES_READY_RECHECK_SECONDS = 60.0

# How many extra games the worst-moments ranking reads past the ones it needs. A game's
# stored maximum is only its own worst moment, so a game can hold several of the answer;
# the margin is what absorbs that.
WORST_MOMENT_GAME_MARGIN = 8

# How the ranking breaks a tie, in SQL and in Python alike. Ties are the common case rather
# than the exotic one — every blunder into a forced mate gives away the same 99.88 — and
# "whatever the scan happened to reach first" is both unstable between refreshes and
# something the folded path could not reproduce. Oldest game first, then earliest ply.
WORST_MOMENT_ORDER = (MoveEval.win_loss.desc(), AnalysisRun.game_id.asc(), MoveEval.ply.asc())

# The two orders a list of blunders is read in, and how many of them one page may hold.
BLUNDER_SORTS = ("worst", "newest")
MAX_BLUNDER_PAGE = 200

BUCKETS = ("day", "week", "month", "year")

SAN_PIECES = {"N": "knight", "B": "bishop", "R": "rook", "Q": "queen", "K": "king"}
FEN_PIECES = {"p": "pawn", "n": "knight", "b": "bishop", "r": "rook", "q": "queen", "k": "king"}

LOSS_CLASSIFICATIONS = (
    Classification.INACCURACY,
    Classification.MISTAKE,
    Classification.BLUNDER,
)
# The same three as they are read off a row and written into a summary: strings.
LOSS_CLASSIFICATION_NAMES = tuple(str(value) for value in LOSS_CLASSIFICATIONS)
# The ones bad enough to have a kind. An inaccuracy is too small to have lost anything.
KIND_CLASSIFICATIONS = (Classification.MISTAKE, Classification.BLUNDER)
KIND_CLASSIFICATION_NAMES = tuple(str(value) for value in KIND_CLASSIFICATIONS)

# Fields that are a level rather than a count, so summing them across buckets is wrong.
NON_ADDITIVE = frozenset({"key", "end_rating", "rating"})

# How long a computed payload is handed out again before the library is read afresh.
#
# Every aggregation here is a scan: `_eval_rows` hydrates every analysed ply of every game
# that matches, and the dashboard asks for every dimension at once. The frontend invalidates
# on a three-second cooldown while an analysis batch runs, so those scans were re-running
# every three seconds to produce the answer they had just produced — and each one holds a
# pooled connection for as long as it takes. Ten seconds is the trade: during a batch the
# numbers lag by at most that, and in exchange the scans stop competing with the batch for
# the pool. Anything that is not a batch (a filter changed, a dimension opened) is a new
# key and is computed immediately.
STATS_CACHE_TTL_SECONDS = 10.0
# Distinct filter sets are unbounded — the games table narrows by opponent, by ECO, by free
# text — so entries are capped and the oldest goes when the cap is reached, rather than the
# cache growing with everything anyone ever asked for.
STATS_CACHE_MAX_ENTRIES = 64
# How many of these scans may be in the database at once, across all keys. Each one holds a
# threadpool thread and a pooled connection for its whole length, and the dashboard asks for
# a dozen keys at a time: letting every expired key scan at once is precisely the pile-up
# that wedged the pool during a backfill. Two, because one would serialise a genuinely cold
# dashboard behind a single slot and the box this runs on has no more scans than that in it.
STATS_CACHE_MAX_CONCURRENT_COMPUTES = 2

# The clock the TTL is measured on. Monotonic, so a system clock adjustment cannot strand
# an entry in the future; named here so a test can hand the cache a clock of its own.
_clock = time.monotonic

_CACHE_LOCK = threading.Lock()
_CACHE: dict[tuple[Any, ...], tuple[float, Any]] = {}
# The key currently being computed, and the future its computer will fill. Guarded by
# `_CACHE_LOCK` — a slot appears and disappears in the same critical section that reads and
# writes the entry beside it, so nobody ever sees a key with neither.
_INFLIGHT: dict[tuple[Any, ...], Future[Any]] = {}
# Bumped under `_CACHE_LOCK`: `_GENERATION` by `reset_stats_cache`, which forgets every key,
# and `_COLLECTION_GENERATION` by `forget_collection_payloads`, which forgets only the keys
# scoped to a collection. A computation remembers the generation its key belongs to when it
# started (`_generation_of`) and publishes nothing if that has moved since: it read the
# library as it was before the write that forgot it.
_GENERATION = 0
_COLLECTION_GENERATION = 0
# The first element of every key `_cache_key` builds out of a filter narrowed to a
# collection, so a membership write can find exactly those keys and leave every other one
# serving. Part of the key rather than a record beside it: the key is the only thing that
# is always there, in the entry, in the in-flight slot and in the computation's hands.
_COLLECTION_SCOPE = "collection-scoped"
_COMPUTE_SLOTS = threading.Semaphore(STATS_CACHE_MAX_CONCURRENT_COMPUTES)

# Whether every game with a primary run has a summary of that run, and when that was last
# asked. Guarded by `_READY_LOCK`, which is never held across the query itself: two callers
# that both look are two identical reads, and the answer they write is the same one.
_READY_LOCK = threading.Lock()
_SUMMARIES_READY = False
_SUMMARIES_CHECKED_AT: float | None = None


class UnknownDimensionError(ValueError):
    """The requested stats dimension is not one this service can compute."""


class EvalRow(NamedTuple):
    """One analysed ply of one of the owner's games, with the position it was played in."""

    game_id: int
    ply: int
    move_san: str | None
    move_uci: str | None
    classification: str | None
    win_loss: float | None
    best_move_uci: str | None
    fen: str | None
    run_id: int
    # The eval row itself, which is what the lines behind a kind are looked up by.
    eval_id: int
    # The mover's win percentage in the position the move was played in.
    win_before: float | None = None


@dataclass(slots=True)
class GameRow:
    """One of the owner's games, reduced to what an aggregation actually reads."""

    id: int
    played_at: datetime | None
    speed: str | None
    time_control: str | None
    outcome: str | None
    rating: int | None
    opponent_rating: int | None
    eco: str | None
    # The game's own folded counts over its primary run, or None where it has no summary.
    # Read here rather than through a second grouped query over every eval in the library.
    owner_moves: int | None = None
    blunders: int | None = None
    hung: int | None = None
    best_win: float | None = None
    opening: str | None = None


def reset_stats_cache() -> None:
    """Forget every cached payload.

    The cache is keyed by what was asked for and by nothing that says which library
    answered, which is what makes it a cache in a process serving one database and a leak
    anywhere a second one appears. Tests call this between libraries.

    The in-flight slots go too: a test that left one behind would hand the next library's
    first caller the previous one's answer — and so does the memo of whether the per-game
    summaries are complete, which is a fact about the database rather than about the
    process, and is emphatically not a fact about the *next* one.
    """
    global _GENERATION
    with _CACHE_LOCK:
        _GENERATION += 1
        _CACHE.clear()
        _INFLIGHT.clear()
    reset_summaries_ready()


def forget_collection_payloads() -> None:
    """Drop the cached answers scoped to a collection, for a write that moved games in or out.

    The TTL is there to absorb an analysis batch's refetch storm, where ten seconds of lag
    is the price of not scanning; a person who has just put games into a collection and
    opens its Stats is not a storm, and should not be shown the collection as it was.

    Only those keys. A collection never hides a game, so an answer about the whole library,
    or about any filter that does not name a collection, is exactly as right after the
    write as before it — and it keeps serving, stale-served and single-flight, rather than
    every open dashboard's dozen keys going cold at once. That wholesale drop, repeated by
    every membership click and every import a rule matched, is the stampede this cache
    exists to prevent.

    A computation of a scoped key already in flight read the library as it was, so it is
    let go rather than waited on: it finishes and is handed to whoever was already waiting
    for it, but it is not cached, and a caller arriving after this starts a computation of
    its own (`_COLLECTION_GENERATION`). Every other computation carries on and publishes.
    The memo of whether the per-game summaries are complete is untouched, because
    membership says nothing about analysis.
    """
    global _COLLECTION_GENERATION
    with _CACHE_LOCK:
        _COLLECTION_GENERATION += 1
        for key in [key for key in _CACHE if _collection_scoped(key)]:
            del _CACHE[key]
        for key in [key for key in _INFLIGHT if _collection_scoped(key)]:
            del _INFLIGHT[key]


def outcome_summary(session: Session, scope: GameFilters) -> dict[str, Any]:
    """Games, score, opponents and blunder rate over one scope, from the owner's side.

    The one-line summary a collection's card leads with, one collection at a time — what
    `GET /collections/{id}` answers; the screen asks for every card's at once
    (`collection_outcome_summaries`, which is cached). Built from the same game rows and
    the same analysed counts every dimension reads, so the blunders per 100 moves here are
    the number Stats shows for the same filter: owner blunders in each game's primary run,
    over the owner moves in those runs. Uncached: no screen of the app polls it.

    Only games with a side of the owner's count, as in every dimension: somebody else's game
    has no score for the owner, and neither has one of theirs whose side is not known yet
    (a PGN under a name that is no account). A scope that holds such games — a collection a
    reference game was put in by hand — lists more games than this line scores.
    """
    rows = _game_rows(session, scope)
    moves, blunders = _analysed_counts(session, scope, rows)
    return _summary_of(rows, moves, blunders)


def collection_outcome_summaries(
    session: Session, collection_ids: Sequence[int]
) -> dict[int, dict[str, Any]]:
    """`outcome_summary` of each collection, for many collections at once.

    What the Collections screen's cards lead with. Grouped rather than one `outcome_summary`
    per collection: the game rows of every member game are read once — a game in three
    collections is one row, not three — alongside the membership pairs, and each
    collection's line is then folded out of the rows that are its members. That is two
    queries, plus the two grouped eval counts a library that is not folded yet needs,
    whatever the number of collections. The numbers are the ones `outcome_summary` gives
    for `GameFilters(collection=id)`, which is what `GET /collections/{id}` answers.

    Cached like every other stats answer, under a collection-scoped key so a membership
    write (`forget_collection_payloads`) drops it and a rename or a recolour, which moves
    no game, is answered from the cache. Every open Collections screen refetches this on
    the same socket frame, and they join one computation rather than each scanning the
    member games (and, before the folds are ready, their evals) on its own.
    """
    ids = tuple(sorted({int(collection_id) for collection_id in collection_ids}))
    if not ids:
        return {}

    def compute() -> dict[int, dict[str, Any]]:
        return _collection_outcome_summaries(session, ids)

    key = (_COLLECTION_SCOPE, *_cache_key("collection_outcome_summaries", ids))
    return _cached(key, compute)


def _collection_outcome_summaries(
    session: Session, ids: Sequence[int]
) -> dict[int, dict[str, Any]]:
    """The uncached fold behind `collection_outcome_summaries`, over ids that are sorted."""
    # Which collections each member game is in, so the rows are walked once and each one
    # dealt to its collections — not every row scanned once per collection.
    memberships: dict[int, list[int]] = {}
    pairs = session.execute(
        select(GameCollection.game_id, GameCollection.collection_id).where(
            GameCollection.collection_id.in_(ids)
        )
    )
    for game_id, collection_id in pairs:
        memberships.setdefault(game_id, []).append(collection_id)
    scope = GameFilters()
    in_any = Game.id.in_(
        select(GameCollection.game_id).where(GameCollection.collection_id.in_(ids))
    )
    rows = _game_rows(session, scope, where=(in_any,))
    moves, blunders = _analysed_counts(session, scope, rows, where=(in_any,))
    members: dict[int, list[GameRow]] = {collection_id: [] for collection_id in ids}
    for row in rows:
        for collection_id in memberships.get(row.id, ()):
            members[collection_id].append(row)
    return {
        collection_id: _summary_of(member_rows, moves, blunders)
        for collection_id, member_rows in members.items()
    }


def _summary_of(
    rows: Sequence[GameRow], moves: Mapping[int, int], blunders: Mapping[int, int]
) -> dict[str, Any]:
    """The score line over these game rows; the counts may cover more games than the rows."""
    wins = sum(1 for row in rows if row.outcome == WIN)
    draws = sum(1 for row in rows if row.outcome == DRAW)
    losses = sum(1 for row in rows if row.outcome == LOSS)
    opponents = [row.opponent_rating for row in rows if row.opponent_rating is not None]
    analysed = [row.id for row in rows if row.id in moves]
    owner_blunders = sum(blunders.get(game_id, 0) for game_id in analysed)
    played = [row.played_at for row in rows if row.played_at is not None]
    return {
        "games": len(rows),
        "wins": wins,
        "draws": draws,
        "losses": losses,
        "points": wins + 0.5 * draws,
        "avg_opponent_rating": round(sum(opponents) / len(opponents)) if opponents else None,
        "blunders_per_game": _mean(owner_blunders, len(analysed)),
        "blunders_per_100_moves": _rate(
            owner_blunders * 100, sum(moves[game_id] for game_id in analysed)
        ),
        "first_played_at": _stamp(min(played)) if played else None,
        "last_played_at": _stamp(max(played)) if played else None,
    }


def reset_summaries_ready() -> None:
    """Ask the library again whether every game with a run has a current summary.

    For a writer that can make a folded library unfolded: `accounts.reconcile_games`
    throwing away the folds of games it has just learned the owner's colour for. Without
    this the memo would go on saying the folds were complete and those games would be
    quietly left out of every aggregation until the process restarted; with it the
    dimensions go back to the scan, which is the slow answer rather than the wrong one,
    until the sweep has folded them again.
    """
    global _SUMMARIES_READY, _SUMMARIES_CHECKED_AT
    with _READY_LOCK:
        _SUMMARIES_READY = False
        _SUMMARIES_CHECKED_AT = None


def get_stats(
    session: Session,
    dimension: str,
    *,
    since: datetime | None = None,
    until: datetime | None = None,
    filters: GameFilters | None = None,
    **options: Any,
) -> dict[str, Any]:
    """One aggregation over the owner's games. `dimension` must be one of `DIMENSIONS`.

    `since` / `until` are shorthand for the same fields on `filters`, so the coach can ask
    for one dimension over one window without building a filter object, and the UI can
    pass the filter set the games table is already showing.

    The answer is cached for `STATS_CACHE_TTL_SECONDS` and handed out past that for as long
    as its replacement is being computed; an unknown dimension is still rejected before
    anything is looked up, and a handler that raises caches nothing.
    """
    if dimension in PLANNED_DIMENSIONS:
        raise UnknownDimensionError(
            f"{dimension!r} is not implemented yet; known dimensions: {', '.join(DIMENSIONS)}"
        )
    handler = _HANDLERS.get(dimension)
    if handler is None:
        raise UnknownDimensionError(
            f"unknown stats dimension {dimension!r}; known dimensions: {', '.join(DIMENSIONS)}"
        )

    scope = _scope(filters, since, until)

    def compute() -> dict[str, Any]:
        payload = handler(session, scope, options)
        payload["dimension"] = dimension
        payload["since"] = _stamp(scope.since)
        payload["until"] = _stamp(scope.until)
        return payload

    # `options` is part of the key as much as the scope is: `tz_offset` and `thresholds`
    # change the buckets, and two calls that differ only there are two different answers.
    return _cached(_cache_key("get_stats", dimension, scope, options), compute)


def get_dashboard(
    session: Session,
    *,
    days: int | None = None,
    filters: GameFilters | None = None,
    previous: bool = False,
) -> dict[str, Any]:
    """Every dimension the Stats page draws, over one stable, newest-game-anchored window.

    `previous` answers for the equally long window before that one, which is what the page
    sets every number against. The anchor stays the newest game either way, so the two
    windows always meet; all time has nothing before it.

    This is deliberately not one call to :func:`get_stats` per dimension: the three game
    dimensions share one game-row read and the four move dimensions share one summary read.
    Besides removing six HTTP round trips, that prevents the page from repeating the same scans.
    """
    _check_window(days, previous)
    base = _undated(filters)

    def compute() -> dict[str, Any]:
        scope, anchor = _anchored_scope(session, base, days, previous=previous)

        game_rows = _game_rows(session, scope)
        moves, blunders = _analysed_counts(session, scope, game_rows)
        best = _best_wins(session, scope, game_rows)

        speed = _performance_buckets(
            game_rows, blunders, moves, best, lambda row: row.speed or "unknown"
        )
        hour = _performance_by_hour_rows(game_rows, moves, blunders, best, 0.0)

        clock_order = _clock_bucket_order(
            _normalised_thresholds(TIME_TROUBLE_THRESHOLDS)
        )
        if _summaries_ready(session):
            summaries = list(
                session.scalars(
                    select(Game.stat_summary).where(
                        Game.stat_summary.is_not(None), *game_conditions(scope)
                    )
                )
            )
            hung = _folded_hung_counts(game_rows)
            kind = _kinds_from_summaries(summaries)
            phase = _classification_from_summaries(summaries, "phases", PHASES)
            piece = _classification_from_summaries(summaries, "pieces", PIECES)
            clock = _classification_from_summaries(summaries, "clock", clock_order)
        else:
            eval_rows = _eval_rows(session, scope)
            kinds = _kinds_of(session, eval_rows)
            hung = _hung_per_game(eval_rows, kinds)
            kind = _kinds_from_rows(eval_rows, kinds)
            phase = _classification_buckets(
                eval_rows, PHASES, lambda row: phase_of(row.fen, row.ply)
            )
            piece = _classification_buckets(
                eval_rows,
                PIECES,
                lambda row: piece_of(row.move_san, row.move_uci, row.fen),
            )
            clocks = _clock_index(session, scope)
            clock = _classification_buckets(
                eval_rows,
                clock_order,
                lambda row: _clock_bucket(
                    _remaining_clock(clocks.get(row.game_id), row.ply),
                    TIME_TROUBLE_THRESHOLDS,
                ),
            )
        clock["thresholds"] = list(TIME_TROUBLE_THRESHOLDS)
        trend = _rating_trend_rows(
            game_rows, moves, blunders, hung, best, _trend_period(game_rows)
        )

        payloads = {
            "blunders_by_kind": kind,
            "performance_by_speed": speed,
            "blunders_by_phase": phase,
            "blunders_by_piece": piece,
            "time_trouble_loss": clock,
            "performance_by_hour": hour,
            "rating_trend": trend,
        }
        for dimension, payload in payloads.items():
            payload["dimension"] = dimension
            payload["since"] = _stamp(scope.since)
            payload["until"] = _stamp(scope.until)
        return {
            "anchor": _stamp(anchor),
            "since": _stamp(scope.since),
            "until": _stamp(scope.until),
            "dimensions": payloads,
        }

    return _cached(_cache_key("get_dashboard", days, base, previous), compute)


def _check_window(days: int | None, previous: bool = False) -> None:
    if days is not None and days <= 0:
        raise ValueError("days must be positive")
    if previous and days is None:
        raise ValueError("all time has no window before it")


def _undated(filters: GameFilters | None) -> GameFilters:
    """`filters` without its dates, for a caller that owns its time window itself."""
    return replace(filters or GameFilters(), since=None, until=None)


def _anchored_scope(
    session: Session, base: GameFilters, days: int | None, *, previous: bool = False
) -> tuple[GameFilters, datetime]:
    """The Stats page's window as a scope, and the moment it is anchored at.

    One definition for the page and for the list behind one of its rows: a list over "the
    last 90 days" counted from today would not hold the blunders the row counted.
    """
    latest = session.scalar(
        select(func.max(Game.played_at)).where(
            Game.owner_color.is_not(None), *game_conditions(base)
        )
    )
    anchor = _utc(latest) if latest is not None else datetime.now(UTC)
    # All time has no bounds at all. An upper bound at the anchor excludes no dated
    # game — the anchor is the newest of them — but `played_at <= anchor` is false for
    # an undated one (a PGN with `Date "????.??.??"`, common over the board), so it
    # quietly took those out of every card while the games list, a collection's card
    # and the coach's `get_stats` all counted them. A day window drops them anyway:
    # a game with no date is in no stretch of days.
    if days is None:
        return base, anchor
    end = anchor - timedelta(days=days) if previous else anchor
    return replace(base, since=end - timedelta(days=days), until=end), anchor


def compare_periods(
    session: Session,
    dimension: str,
    then: tuple[datetime, datetime],
    now: tuple[datetime, datetime],
    *,
    filters: GameFilters | None = None,
    **options: Any,
) -> dict[str, Any]:
    """The same dimension across two windows: "am I getting better at X?"."""
    before = get_stats(
        session, dimension, since=then[0], until=then[1], filters=filters, **options
    )
    after = get_stats(session, dimension, since=now[0], until=now[1], filters=filters, **options)
    return {
        "dimension": dimension,
        "then": before,
        "now": after,
        "delta": _delta(before, after),
    }


def get_player_profile(session: Session, **options: Any) -> dict[str, Any]:
    """Ratings over time per platform, volume and platforms.

    Defined in `backend.services.games`, where the game row it reads lives; re-exposed
    here because the coach asks for it alongside the other aggregations — and cached here,
    because it hydrates every owned game in the library and `/stats/profile` is refetched
    on the same cooldown as the dimensions beside it.
    """
    return _cached(
        _cache_key("get_player_profile", options),
        lambda: games_service.get_player_profile(session, **options),
    )


def get_worst_recent_moments(
    session: Session,
    *,
    days: int | None = None,
    amount: int = 5,
    filters: GameFilters | None = None,
    classifications: Sequence[Classification] = (Classification.BLUNDER,),
    kind: ErrorKind | str | None = None,
) -> list[dict[str, Any]]:
    """Recent blunders ranked by eval swing, with the position and the better move.

    Ranked by win percentage given away rather than by centipawns, so a swing from +8 to
    +4 does not outrank one from equal to lost.

    ONE MOMENT PER GAME, and it is the worst one. A game that fell apart holds the top of
    this ranking on its own otherwise — a missed mate in one, missed again on the next move
    and the one after that, is three moments that give away 99.9% each and are the same
    mistake seen three times. Whoever reads this list, the dashboard or the coach, is asking
    what to work on next; three views of one collapse answer that once and crowd out the two
    other games that would have answered it differently. The rest of a bad game is not lost,
    it is one click away on the game itself.

    `kind` ranks only the blunders of one `ErrorKind`, and a game then offers the worst of
    that kind, which need not be its worst. A kind there is no such thing as is a
    `ValueError`. Every moment says its own kind, asked for or not.

    Cached like the dimensions are, and keyed on `days` rather than on the moment that
    window starts at: the start moves with every call and the ranking does not, so keying
    on the derived timestamp would be a key that never repeats.

    Blunders — what everyone but a caller that says otherwise asks for — are ranked off the
    games' own stored worst move once the library is folded. Any other set of
    classifications is a question the folds do not answer, and takes the scan.
    """
    wanted_kind = _error_kind(kind)
    if amount <= 0:
        return []

    def compute() -> list[dict[str, Any]]:
        # A game keeps its own worst `STAT_SUMMARY_WORST_MOMENTS` and no more, so a caller
        # asking for more moments than that could be asking for one the fold trimmed. The
        # worst of each kind is kept beside that list, so no cap stands between a kind and
        # its ranking.
        foldable = tuple(classifications) == (Classification.BLUNDER,) and (
            wanted_kind is not None or amount <= STAT_SUMMARY_WORST_MOMENTS
        )
        if foldable and _summaries_ready(session):
            return _worst_moments_from_summaries(session, days, amount, filters, wanted_kind)
        return _worst_recent_moments(
            session, days, amount, filters, classifications, wanted_kind
        )

    return _cached(
        _cache_key(
            "get_worst_recent_moments", days, amount, filters, classifications, wanted_kind
        ),
        compute,
    )


def _error_kind(value: ErrorKind | str | None) -> str | None:
    """The kind a caller named, as it is stored; a `ValueError` for one there is not."""
    if value is None:
        return None
    if value not in ERROR_KINDS:
        raise ValueError(f"unknown kind {value!r}; known kinds: {', '.join(ERROR_KINDS)}")
    return str(value)


def _worst_recent_moments(
    session: Session,
    days: int | None,
    amount: int,
    filters: GameFilters | None,
    classifications: Sequence[Classification],
    kind: str | None = None,
) -> list[dict[str, Any]]:
    """The ranking off the evals themselves, for a question the folds cannot answer.

    One game can hold any number of the top rows, and only the first of them is kept, so
    the number of rows to read is not the number of moments wanted. The window widens until
    it holds `amount` distinct games or the query runs out of rows to give — normally one
    pass, and a game that blundered its way through fifty plies costs a doubling rather
    than a short answer. Narrowed to a `kind` it widens the same way, since a kind is not
    something SQL can filter by here; only the rows a wider window added are read for theirs.
    """
    since = None
    if days is not None:
        since = datetime.now(UTC) - timedelta(days=days)
    scope = _scope(filters, since, None)

    conditions = [MoveEval.win_loss.is_not(None)]
    if classifications:
        conditions.append(MoveEval.classification.in_(list(classifications)))

    wanted = max(amount, 0)
    if wanted == 0:
        return []
    limit = wanted + WORST_MOMENT_GAME_MARGIN
    kinds: dict[int, str | None] = {}
    while True:
        rows = _eval_rows(
            session,
            scope,
            extra_conditions=conditions,
            order_by=WORST_MOMENT_ORDER,
            limit=limit,
        )
        candidates = rows
        if kind is not None:
            kinds.update(_kinds_of(session, [row for row in rows if row.eval_id not in kinds]))
            candidates = [row for row in rows if kinds.get(row.eval_id) == kind]
        best = _first_per_game(candidates)
        # Enough distinct games, or there were no more rows to read: either way this is the
        # whole answer and a wider window would return the same one.
        if len(best) >= wanted or len(rows) < limit:
            break
        limit *= 2
    best = best[:wanted]
    if not best:
        return []
    if kind is None:
        kinds = _kinds_of(session, best)

    stored = {
        game.id: game
        for game in session.scalars(select(Game).where(Game.id.in_({row.game_id for row in best})))
    }
    moments = []
    for row in best:
        game = stored.get(row.game_id)
        if game is None:
            continue
        moments.append(_moment_of(game, _worst_entry(row, kinds.get(row.eval_id)), row.run_id))
    return moments


def _first_per_game(rows: Sequence[EvalRow]) -> list[EvalRow]:
    """The first row of each game, in the order they arrived — which is the ranking's own,
    so the row kept for a game is that game's worst moment."""
    seen: set[int] = set()
    kept = []
    for row in rows:
        if row.game_id in seen:
            continue
        seen.add(row.game_id)
        kept.append(row)
    return kept


def _worst_moments_from_summaries(
    session: Session,
    days: int | None,
    amount: int,
    filters: GameFilters | None,
    kind: str | None = None,
) -> list[dict[str, Any]]:
    """The same ranking, off the games' own worst move rather than off every eval there is.

    `stat_worst_win_loss` is the worst blunder in a game, which — now that a game may only
    contribute its worst blunder — is exactly the moment this ranking would keep for it. So
    ordering the games by `(that column desc, id asc)`, the tie-break the ranking itself
    uses, orders the moments, and the first `amount` games hold the whole answer. The margin
    past that costs a few rows and is there for the arithmetic being wrong.

    With a `kind` the same is true of the game's worst blunder of that kind, which its fold
    keeps under `worst_by_kind`. That one is ranked by reading it out of the JSON, in SQL,
    so only the games that are the answer are hydrated.
    """
    since = None if days is None else datetime.now(UTC) - timedelta(days=days)
    scope = _scope(filters, since, None)
    ranked_by: ColumnElement[Any] = Game.stat_worst_win_loss.expression
    if kind is not None:
        ranked_by = func.json_extract(Game.stat_summary, f"$.worst_by_kind.{kind}.win_loss")
    statement = (
        select(Game)
        # `stat_summary` is deferred for every other reader; this is the one that wants it,
        # and asking for it here is one fetch for the whole page rather than one per game.
        .options(undefer(Game.stat_summary))
        .where(ranked_by.is_not(None), *game_conditions(scope))
        .order_by(ranked_by.desc(), Game.id.asc())
        .limit(amount + WORST_MOMENT_GAME_MARGIN)
    )
    ranked = []
    for game in session.scalars(statement):
        summary = game.stat_summary or {}
        if kind is None:
            blunders = [
                entry
                for entry in summary.get("worst", ())
                if entry["classification"] == str(Classification.BLUNDER)
            ]
        else:
            blunders = [
                entry
                for name, entry in summary.get("worst_by_kind", {}).items()
                if name == kind
            ]
        if not blunders:
            continue
        # By the ranking's own key rather than by the order the summary happens to be
        # stored in, so a summary written before that order was settled still ranks right.
        entry = min(
            blunders,
            key=lambda row: _worst_moment_key(row["win_loss"], game.id, row["ply"]),
        )
        key = _worst_moment_key(entry["win_loss"], game.id, entry["ply"])
        ranked.append((key, _moment_of(game, entry, summary["run_id"])))
    ranked.sort(key=lambda pair: pair[0])
    return [moment for _key, moment in ranked[:amount]]


def _worst_moment_key(win_loss: float, game_id: int, ply: int) -> tuple[float, int, int]:
    """`WORST_MOMENT_ORDER` as a sort key, for the ranking that reads the folds."""
    return (-win_loss, game_id, ply)


def _worst_entry(row: EvalRow, kind: str | None) -> dict[str, Any]:
    """One move a game gave something away on, in the fields a summary keeps of it."""
    return {
        "ply": row.ply,
        "san": row.move_san,
        "uci": row.move_uci,
        "classification": row.classification,
        "win_loss": row.win_loss,
        "fen": row.fen,
        "best_move_uci": row.best_move_uci,
        "kind": kind,
    }


def _moment_of(game: Game, entry: Mapping[str, Any], run_id: int) -> dict[str, Any]:
    """One ranked moment as every caller reads it, built from those same fields.

    The board-derived halves — the phase, the piece, the engine's move in SAN — are worked
    out here rather than stored, because they are a pure function of the FEN and cost
    nothing for the handful of moments that are actually handed out.
    """
    return {
        "game": game_summary(game),
        "ply": entry["ply"],
        "move_number": (entry["ply"] + game.ply_offset) // 2 + 1,
        "san": entry["san"],
        "uci": entry["uci"],
        "classification": entry["classification"],
        "win_loss": entry["win_loss"],
        "phase": phase_of(entry["fen"], entry["ply"]),
        "piece": piece_of(entry["san"], entry["uci"], entry["fen"]),
        "fen": entry["fen"],
        "best_move_uci": entry["best_move_uci"],
        "best_move_san": best_move_san(entry["fen"], entry["best_move_uci"]),
        "kind": entry["kind"],
        "run_id": run_id,
    }


# ------------------------------------------------------------- the blunders behind a row


class BlunderRef(NamedTuple):
    """Where one blunder is, which is all a list has to hold of the rows not on its page."""

    game_id: int
    ply: int


def list_blunders(
    session: Session,
    *,
    days: int | None = None,
    filters: GameFilters | None = None,
    kind: ErrorKind | str | None = None,
    phase: str | None = None,
    piece: str | None = None,
    clock: str | None = None,
    sort: str = "worst",
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """Every blunder a row of the Stats page counts, a page at a time.

    `kind`, `phase`, `piece` and `clock` are the bucket keys of the dimensions, so
    `total` is the `blunder` count of the bucket with that key under the same filters. More
    than one narrows to the blunders in all of them. Unlike `get_worst_recent_moments` a
    game is not cut down to its worst: the row said how many there are, and this is them.

    `days` is the Stats page's window, ending at the newest matching game. Without it the
    filters' own dates stand.

    `worst` first is by win percentage given away, `newest` by when the game was played and
    then in the order of its moves. Each entry is a moment as `get_worst_recent_moments`
    gives it, with the seconds left on the owner's clock once it was played.
    """
    _check_window(days)
    wanted = {
        "kind": _one_of("kind", kind, (*ERROR_KINDS, UNKNOWN_KIND)),
        "phase": _one_of("phase", phase, PHASES),
        "piece": _one_of("piece", piece, (*PIECES, "unknown")),
        "clock": _one_of("clock", clock, CLOCK_BANDS),
    }
    order = _one_of("sort", sort, BLUNDER_SORTS)
    base = _undated(filters) if days is not None else (filters or GameFilters())
    limit = max(1, min(limit, MAX_BLUNDER_PAGE))
    offset = max(offset, 0)

    def compute() -> list[BlunderRef]:
        scope = base if days is None else _anchored_scope(session, base, days)[0]
        return _blunder_refs(session, scope, wanted, order)

    # The whole ordering is what is cached, as bare references, so turning a page or
    # stepping from one blunder to the next slices it rather than ranking the library again.
    refs = _cached(
        _cache_key("list_blunders", days, base, *wanted.values(), order), compute
    )
    return {
        "total": len(refs),
        "blunders": _blunder_entries(session, refs[offset : offset + limit]),
    }


def _one_of(name: str, value: Any, known: Sequence[str]) -> str | None:
    if value is None:
        return None
    if value not in known:
        raise ValueError(f"unknown {name} {value!r}; known: {', '.join(known)}")
    return str(value)


def _blunder_refs(
    session: Session, scope: GameFilters, wanted: Mapping[str, str | None], order: str | None
) -> list[BlunderRef]:
    """The matching blunders of a scope in the order asked for.

    Read off the folds' `worst` lists, which hold a game's blunders with their kinds: they
    are cut at `STAT_SUMMARY_WORST_MOMENTS`, mildest first, and every blunder costs more than
    any mistake. A game with more blunders than that is read from its evals, and so is
    everything while the library is not folded yet.
    """
    clocked = wanted["clock"] is not None
    found: list[tuple[Any, float, BlunderRef]] = []

    def add(
        game_id: int, played_at: datetime | None, clocks: Any, entries: Iterable[Mapping[str, Any]]
    ) -> None:
        for entry in entries:
            if _in_buckets(entry, clocks, wanted):
                found.append((played_at, entry["win_loss"], BlunderRef(game_id, entry["ply"])))

    if _summaries_ready(session):
        statement = select(
            Game.id,
            Game.played_at,
            Game.clocks if clocked else null(),
            Game.initial_clock,
            Game.stat_blunders,
            Game.stat_summary["worst"],
        ).where(Game.stat_blunders > 0, *game_conditions(scope))
        for game_id, played_at, clocks, initial, count, worst in session.execute(statement):
            entries = [row for row in worst or () if row["classification"] == _BLUNDER]
            if len(entries) != count:
                entries = _blunders_of_game(session, game_id)
            add(game_id, played_at, (clocks, initial), entries)
    else:
        rows = _eval_rows(session, scope, extra_conditions=_IS_BLUNDER)
        kinds = _kinds_of(session, rows) if wanted["kind"] is not None else {}
        clock_index = _clock_index(session, scope) if clocked else {}
        played = {row.id: row.played_at for row in _game_rows(session, scope)}
        for row in rows:
            entry = _worst_entry(row, kinds.get(row.eval_id))
            add(row.game_id, played.get(row.game_id), clock_index.get(row.game_id), [entry])

    if order == "newest":
        # Undated games last, as in the games list.
        found.sort(
            key=lambda row: (
                row[0] is None,
                0.0 if row[0] is None else -_utc(row[0]).timestamp(),
                -row[2].game_id,
                row[2].ply,
            )
        )
    else:
        found.sort(key=lambda row: _worst_moment_key(row[1], *row[2]))
    return [ref for _played_at, _loss, ref in found]


_BLUNDER = str(Classification.BLUNDER)
_IS_BLUNDER = (MoveEval.classification == Classification.BLUNDER, MoveEval.win_loss.is_not(None))


def _in_buckets(
    entry: Mapping[str, Any], clocks: Any, wanted: Mapping[str, str | None]
) -> bool:
    """Whether a blunder is in every bucket asked for, by the functions that fill them."""
    kind, phase, piece, clock = (wanted[name] for name in ("kind", "phase", "piece", "clock"))
    return (
        (kind is None or (entry["kind"] or UNKNOWN_KIND) == kind)
        and (phase is None or phase_of(entry["fen"], entry["ply"]) == phase)
        and (piece is None or piece_of(entry["san"], entry["uci"], entry["fen"]) == piece)
        and (
            clock is None
            or _clock_bucket(_remaining_clock(clocks, entry["ply"]), TIME_TROUBLE_THRESHOLDS)
            == clock
        )
    )


def _blunders_of_game(session: Session, game_id: int) -> list[dict[str, Any]]:
    """One game's blunders off its evals, in the fields a summary keeps."""
    rows = _eval_rows(session, GameFilters(), game=game_id, extra_conditions=_IS_BLUNDER)
    kinds = _kinds_of(session, rows)
    return [_worst_entry(row, kinds.get(row.eval_id)) for row in rows]


def _blunder_entries(session: Session, refs: Sequence[BlunderRef]) -> list[dict[str, Any]]:
    """The moments behind one page of references. One whose game has gone since is left out.

    Read as the references were: while the library is not folded yet a game may still carry
    the fold of an older run, so then each game on the page is read from its evals.
    """
    if not refs:
        return []
    folded = _summaries_ready(session)
    games = {
        game.id: game
        for game in session.scalars(
            select(Game)
            .options(undefer(Game.stat_summary))
            .where(Game.id.in_({ref.game_id for ref in refs}))
        )
    }
    entries: dict[int, dict[int, Mapping[str, Any]]] = {}
    run_ids: dict[int, int | None] = {}
    for game in games.values():
        summary = game.stat_summary or {}
        kept = {
            row["ply"]: row
            for row in (summary.get("worst", ()) if folded else ())
            if row["classification"] == _BLUNDER
        }
        run_ids[game.id] = summary.get("run_id")
        if any(ref.game_id == game.id and ref.ply not in kept for ref in refs):
            kept = {row["ply"]: row for row in _blunders_of_game(session, game.id)}
            run_ids[game.id] = primary_run_id(session, game.id)
        entries[game.id] = kept

    page = []
    for ref in refs:
        entry = entries.get(ref.game_id, {}).get(ref.ply)
        run_id = run_ids.get(ref.game_id)
        if entry is None or run_id is None:
            continue
        game = games[ref.game_id]
        page.append(
            {
                **_moment_of(game, entry, run_id),
                "clock_left": _remaining_clock((game.clocks, game.initial_clock), ref.ply),
            }
        )
    return page


def phase_of(fen: str | None, ply: int) -> str:
    """opening / middlegame / endgame, by ply and by what is left on the board."""
    if fen:
        placement = fen.split(" ", 1)[0].lower()
        material = sum(value * placement.count(piece) for piece, value in PIECE_VALUES.items())
        if material <= ENDGAME_MATERIAL:
            return "endgame"
    return "opening" if ply < OPENING_PLIES else "middlegame"


def piece_of(san: str | None, uci: str | None, fen: str | None) -> str:
    """Which piece was moved. SAN says so directly; a FEN answers when it does not."""
    if san:
        if san.startswith("O-O") or san.startswith("0-0"):
            return "king"
        head = san[0]
        if head in SAN_PIECES:
            return SAN_PIECES[head]
        if head.isalpha() and head.islower():
            return "pawn"
    if uci and fen and len(uci) >= 4:
        piece = _piece_at(fen, uci[:2])
        if piece is not None:
            return piece
    return "unknown"


def best_move_san(fen: str | None, uci: str | None) -> str | None:
    """The engine's move in the notation a human reads. None when it cannot be played."""
    if not fen or not uci:
        return None
    import chess

    board = chess.Board(chess960=True)
    try:
        board.set_fen(fen)
        return board.san(board.parse_uci(uci))
    except ValueError:
        return None


def _blunders_by_kind(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    """The owner's mistakes and blunders by what kind they were (`services.error_kinds`)."""
    if _summaries_ready(session):
        statement = select(Game.stat_summary).where(
            Game.stat_summary.is_not(None), *game_conditions(scope)
        )
        return _kinds_from_summaries(session.scalars(statement))
    rows = _eval_rows(session, scope)
    return _kinds_from_rows(rows, _kinds_of(session, rows))


def _blunders_by_phase(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    if _summaries_ready(session):
        return _summary_classification_buckets(session, scope, "phases", PHASES)
    rows = _eval_rows(session, scope)
    return _classification_buckets(rows, PHASES, lambda row: phase_of(row.fen, row.ply))


def _blunders_by_piece(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    if _summaries_ready(session):
        return _summary_classification_buckets(session, scope, "pieces", PIECES)
    rows = _eval_rows(session, scope)
    return _classification_buckets(
        rows, PIECES, lambda row: piece_of(row.move_san, row.move_uci, row.fen)
    )


def _performance_by_speed(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    rows = _game_rows(session, scope)
    moves, blunders = _analysed_counts(session, scope, rows)
    best = _best_wins(session, scope, rows)
    return _performance_buckets(
        rows, blunders, moves, best, lambda row: row.speed or "unknown"
    )


def _performance_by_opening(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    """By ECO code, most played first, each with the name most of its games carry.

    By code and not by name: the names go down to the variation, so a bucket per name is
    mostly buckets of one game. Both colours are in one bucket, because a code says which
    opening it was and not who chose it; a caller who means one of them filters by colour.
    """
    rows = _game_rows(session, scope)
    moves, blunders = _analysed_counts(session, scope, rows)
    best = _best_wins(session, scope, rows)
    payload = _performance_buckets(rows, blunders, moves, best, lambda row: row.eco or "unknown")
    names: dict[str, Counter[str]] = {}
    for row in rows:
        if row.eco and row.opening:
            names.setdefault(row.eco, Counter())[row.opening] += 1
    for bucket in payload["buckets"]:
        counted = names.get(bucket["key"])
        bucket["name"] = counted.most_common(1)[0][0] if counted else None
    return payload


def _performance_by_hour(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    """Time of day, bucketed in Python.

    The hour is read off the timestamp here rather than in SQL: the interesting hour is
    the owner's local one, which the database does not know at all. `tz_offset` is in
    hours east of UTC.
    """
    tz_offset = float(options.get("tz_offset", 0.0))
    rows = _game_rows(session, scope)
    moves, blunders = _analysed_counts(session, scope, rows)
    best = _best_wins(session, scope, rows)
    return _performance_by_hour_rows(rows, moves, blunders, best, tz_offset)


def _performance_by_hour_rows(
    rows: Sequence[GameRow],
    moves: dict[int, int],
    blunders: dict[int, int],
    best: Mapping[int, float],
    tz_offset: float,
) -> dict[str, Any]:
    offset = timedelta(hours=tz_offset)
    dated = [row for row in rows if row.played_at is not None]
    payload = _performance_buckets(
        dated,
        blunders,
        moves,
        best,
        lambda row: f"{(row.played_at + offset).hour:02d}",
        order=None,
    )
    payload["buckets"].sort(key=lambda bucket: bucket["key"])
    payload["tz_offset"] = tz_offset
    return payload


def _time_trouble_loss(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    """Eval given away by how much clock the mover had left when they moved.

    A summary carries the default bands and only those, so a caller asking about bands of
    its own is asking a question the folds cannot answer and gets the scan. Which is the
    right trade: the dashboard asks the default question, and a custom one is asked by hand.
    """
    thresholds = _normalised_thresholds(options.get("thresholds", TIME_TROUBLE_THRESHOLDS))
    order = _clock_bucket_order(thresholds)
    default = thresholds == _normalised_thresholds(TIME_TROUBLE_THRESHOLDS)
    if default and _summaries_ready(session):
        payload = _summary_classification_buckets(session, scope, "clock", order)
    else:
        rows = _eval_rows(session, scope)
        clocks = _clock_index(session, scope)
        payload = _classification_buckets(
            rows,
            order,
            lambda row: _clock_bucket(
                _remaining_clock(clocks.get(row.game_id), row.ply), thresholds
            ),
        )
    payload["thresholds"] = list(thresholds)
    return payload


def _normalised_thresholds(values: Iterable[float]) -> tuple[float, ...]:
    """Time-trouble bands as they are compared and labelled: floats, ascending."""
    return tuple(sorted(float(value) for value in values))


def _clock_bucket_order(thresholds: Sequence[float]) -> tuple[str, ...]:
    """The bands' labels, tightest first, with the catch-alls last."""
    order = [f"<{_seconds(threshold)}" for threshold in thresholds]
    if thresholds:
        order.append(f">={_seconds(thresholds[-1])}")
    order.append("unknown")
    return tuple(order)


def _clock_bucket(remaining: float | None, thresholds: Sequence[float]) -> str:
    """Which band a move played with `remaining` seconds left belongs in."""
    if remaining is None:
        return "unknown"
    for threshold in thresholds:
        if remaining < threshold:
            return f"<{_seconds(threshold)}"
    return f">={_seconds(thresholds[-1])}" if thresholds else "any"


def _rating_trend(
    session: Session, scope: GameFilters, options: dict[str, Any]
) -> dict[str, Any]:
    """Rating and blunder rate over time, in whatever period the caller asked for."""
    period = str(options.get("bucket", "month"))
    if period not in BUCKETS:
        raise ValueError(f"unknown bucket {period!r}; known buckets: {', '.join(BUCKETS)}")

    rows = _game_rows(session, scope)
    moves, blunders = _analysed_counts(session, scope, rows)
    hung = _hung_counts(session, scope, rows)
    best = _best_wins(session, scope, rows)
    return _rating_trend_rows(rows, moves, blunders, hung, best, period)


def _rating_trend_rows(
    rows: Sequence[GameRow],
    moves: dict[int, int],
    blunders: dict[int, int],
    hung: dict[int, int],
    best: Mapping[int, float],
    period: str,
) -> dict[str, Any]:
    dated = [row for row in rows if row.played_at is not None]

    buckets: dict[str, dict[str, Any]] = {}
    for row in dated:
        key = _period_key(row.played_at, period)
        bucket = buckets.setdefault(
            key,
            {
                "key": key,
                "games": 0,
                "wins": 0,
                "draws": 0,
                "losses": 0,
                "ratings": [],
                "end_rating": None,
                "owner_moves": 0,
                "blunders": 0,
                "hung": 0,
                "analyzed_games": 0,
                "winning_games": 0,
                "winning_games_won": 0,
            },
        )
        bucket["games"] += 1
        if row.outcome == WIN:
            bucket["wins"] += 1
        elif row.outcome == DRAW:
            bucket["draws"] += 1
        elif row.outcome == LOSS:
            bucket["losses"] += 1
        if row.rating is not None:
            bucket["ratings"].append(row.rating)
            bucket["end_rating"] = row.rating
        if row.id in moves:
            bucket["analyzed_games"] += 1
            bucket["owner_moves"] += moves[row.id]
            bucket["blunders"] += blunders.get(row.id, 0)
            bucket["hung"] += hung.get(row.id, 0)
        _count_winning(bucket, row, best)

    ordered = []
    for key in sorted(buckets):
        bucket = buckets.pop(key)
        ratings = bucket.pop("ratings")
        ordered.append(
            {
                **bucket,
                "score": _score(bucket),
                "avg_rating": _mean(sum(ratings), len(ratings)),
                "blunders_per_100_moves": _rate(bucket["blunders"] * 100, bucket["owner_moves"]),
                "hung_per_game": _mean(bucket["hung"], bucket["analyzed_games"]),
                "winning_games_won_rate": _won_rate(bucket),
            }
        )
    total = _totals_of(ordered)
    total["hung"] = total.get("hung", 0)
    total["hung_per_game"] = _mean(total["hung"], total.get("analyzed_games", 0))
    return {"bucket": period, "buckets": ordered, "total": total}


def _trend_period(rows: Sequence[GameRow]) -> str:
    """How finely a trend over these games is drawn: by week, by month or by year.

    Read off the games and not off the window asked for, so "all time" over a library three
    months old is a dozen weeks and not one dot for the year.
    """
    played = [row.played_at for row in rows if row.played_at is not None]
    span = max(played) - min(played) if played else timedelta()
    if span <= WEEKLY_TREND:
        return "week"
    return "month" if span <= MONTHLY_TREND else "year"


_HANDLERS = {
    "blunders_by_kind": _blunders_by_kind,
    "blunders_by_phase": _blunders_by_phase,
    "blunders_by_piece": _blunders_by_piece,
    "performance_by_speed": _performance_by_speed,
    "performance_by_hour": _performance_by_hour,
    BY_OPENING: _performance_by_opening,
    "time_trouble_loss": _time_trouble_loss,
    "rating_trend": _rating_trend,
}


def _scope(
    filters: GameFilters | None, since: datetime | None, until: datetime | None
) -> GameFilters:
    scope = replace(filters) if filters is not None else GameFilters()
    if since is not None:
        scope.since = since
    if until is not None:
        scope.until = until
    return scope


def _cached(key: tuple[Any, ...], compute: Callable[[], Any]) -> Any:
    """`compute()`'s answer, computed by one caller at a time and stale-served to the rest.

    Every caller is handed the *same* object rather than a copy. That is safe because
    everything cached here is built out of plain dicts, lists and scalars — no ORM row
    survives into a payload — and because nothing downstream writes to what it was given:
    the routes hand the payload to a response model, and the MCP tools copy the fields they
    want into a payload of their own.

    An entry is kept past its TTL rather than treated as absent, which is the whole point.
    A payload inside the window is simply returned. Past it, exactly one caller recomputes,
    on its own request thread, and everyone else arriving meanwhile is handed the entry it
    is replacing — slightly out of date, immediately, off no connection at all. Expiry used
    to mean "absent", so every request that arrived during a scan started a scan of its
    own; with a dozen live keys, a ten-second TTL and a multi-second scan apiece, the
    dashboard's refetch storm during a backfill kept dozens of them running at once, each
    pinning a threadpool thread and a pooled connection until both pools wedged. That is
    the failure this shape exists to make impossible.

    A key nobody has ever computed has nothing to serve stale, so those callers do queue —
    on the one future, not on a scan each. `STATS_CACHE_MAX_CONCURRENT_COMPUTES` then caps
    how many *distinct* keys may scan at once, which is the same bound across the dimensions
    the dashboard opens together.

    A compute that raises leaves the stale entry exactly where it was, still servable, and
    reaches only the caller that ran it (and anyone queued on that first computation). The
    slot is freed either way, so the next caller may try again.

    Deadlock is avoided by never nesting the three: a compute slot is taken only after the
    lock is dropped, and a caller waiting on someone else's future holds neither.
    """
    now = _clock()
    with _CACHE_LOCK:
        entry = _CACHE.get(key)
        if entry is not None and entry[0] > now:
            return entry[1]
        ticket = _INFLIGHT.get(key)
        ours = ticket is None
        if ticket is None:
            ticket = _INFLIGHT[key] = Future()
        generation = _generation_of(key)
    if ours:
        return _refresh(key, compute, ticket, generation)
    if entry is not None:
        return entry[1]
    return ticket.result()


def _refresh(
    key: tuple[Any, ...],
    compute: Callable[[], Any],
    ticket: Future[Any],
    generation: tuple[int, int],
) -> Any:
    """Run the one computation for `key`, publish it and free the slot.

    The caller has already claimed `key` by putting `ticket` in `_INFLIGHT`; this is the
    claim being honoured, outside the lock. A computation that `reset_stats_cache` or, for
    a collection-scoped key, `forget_collection_payloads` overtook (`generation` is no
    longer its key's current one) answers its own waiters and nobody else: its slot may
    already belong to a newer computation, and its payload is the old library.
    """
    try:
        with _COMPUTE_SLOTS:
            payload = compute()
    except BaseException as error:
        with _CACHE_LOCK:
            if _INFLIGHT.get(key) is ticket:
                _INFLIGHT.pop(key)
        ticket.set_exception(error)
        raise
    with _CACHE_LOCK:
        # The entry and the slot move together, so a caller under the lock sees either a
        # computation in flight beside the payload it is replacing, or a fresh payload and
        # no computation — never a key with neither.
        if _INFLIGHT.get(key) is ticket:
            _INFLIGHT.pop(key)
        if generation == _generation_of(key):
            # Re-inserted rather than assigned, so a refreshed entry goes to the back of the
            # queue and the cap drops what has genuinely been idle longest.
            _CACHE.pop(key, None)
            _CACHE[key] = (_clock() + STATS_CACHE_TTL_SECONDS, payload)
            while len(_CACHE) > STATS_CACHE_MAX_ENTRIES:
                _CACHE.pop(next(iter(_CACHE)))
    ticket.set_result(payload)
    return payload


def _cache_key(name: str, *parts: Any) -> tuple[Any, ...]:
    """The name of what was computed, and a stable reading of everything it was given.

    A key built from a filter narrowed to a collection starts with `_COLLECTION_SCOPE`, so
    `forget_collection_payloads` can tell it from the rest by looking at it.
    """
    key = (name, *(_hashable(part) for part in parts))
    if any(_names_a_collection(part) for part in parts):
        return (_COLLECTION_SCOPE, *key)
    return key


def _names_a_collection(value: Any) -> bool:
    """Whether a key's part is, or holds, a `GameFilters` narrowed to one collection."""
    if isinstance(value, GameFilters):
        return value.collection is not None
    if isinstance(value, Mapping):
        return any(_names_a_collection(item) for item in value.values())
    if isinstance(value, str | bytes):
        return False
    if isinstance(value, Sequence):
        return any(_names_a_collection(item) for item in value)
    return False


def _collection_scoped(key: tuple[Any, ...]) -> bool:
    return bool(key) and key[0] == _COLLECTION_SCOPE


def _generation_of(key: tuple[Any, ...]) -> tuple[int, int]:
    """What has to stay the same for a computation of `key` to publish; under the lock.

    Every key moves with a whole reset; only a collection-scoped one moves with a
    membership write, which is what lets every other computation finish and be kept.
    """
    return (_GENERATION, _COLLECTION_GENERATION if _collection_scoped(key) else 0)


def _hashable(value: Any) -> Any:
    """A key's worth of a value: hashable, stable across calls, different when it differs.

    A dataclass goes in field by field, so two `GameFilters` that narrow the same way key
    the same whichever call built them. A datetime goes in as its ISO form and an enum as
    its string value, so the key does not depend on a tzinfo object's identity. The
    mapping and sequence arms are for `**options`, which arrives as whatever a caller
    passed — `thresholds=[150]` is a list, and a list cannot be part of a dict key.
    """
    if isinstance(value, Enum):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if is_dataclass(value) and not isinstance(value, type):
        return tuple(_hashable(getattr(value, field.name)) for field in fields(value))
    if isinstance(value, Mapping):
        return tuple((key, _hashable(item)) for key, item in sorted(value.items()))
    # Before the sequence arm: a string is a sequence, and unrolling it into characters
    # would key `eco="C6"` the same as `eco=("C", "6")`.
    if isinstance(value, str | bytes):
        return value
    if isinstance(value, Sequence):
        return tuple(_hashable(item) for item in value)
    return value


# What a requested run's id is lifted by when `primary_runs` ranks runs in one integer.
_REQUESTED_LIFT = 1 << 40


def primary_runs(game_id: int | ColumnElement[int] | None = None) -> Any:
    """The one run per game that stats read: the last done full-game UCI pass by rank.

    Rank is `games.run_rank`, `(priority > 0, id)`: a whole-game run somebody asked for
    beats every import pass, and among equals the newer one wins. SQL has no tuple max, so
    the key is folded into one integer — the id, lifted by `_REQUESTED_LIFT` for a
    requested run — and the lift is taken off again with a modulo. Ids never come near
    2**40, so the fold cannot mix the two halves up.

    A run over a ply range is deliberately excluded — a requested look at the endgame would
    otherwise shadow the import pass for the plies it covers and leave the game's numbers
    half from one engine budget and half from another. Maia runs are excluded too: they
    predict a human move, they do not judge one. That is two conditions and not one, because
    a Maia pass wears the engine it was queued under: a `maia_only` fill runs on the
    analysis role's Stockfish row, so only the flag says it stored policies and no
    evaluations. Were it allowed to become primary, filling in a level would silently empty
    out every number folded from the search that came before it.

    `game_id` narrows the same definition to one game, which is what turns a fold of one
    game's summary from a grouped pass over every run in the library into an index lookup.
    Only a narrowing: what it selects for that game is exactly what the unrestricted form
    selects for it. It may also be `Game.id`, which correlates the subquery on the game
    row of an enclosing query — how `games`' has-blunders filter asks the same question.
    """
    conditions = [] if game_id is None else [AnalysisRun.game_id == game_id]
    ranked = case(
        (AnalysisRun.priority > 0, AnalysisRun.id + _REQUESTED_LIFT), else_=AnalysisRun.id
    )
    return (
        select(func.max(ranked) % _REQUESTED_LIFT)
        .select_from(AnalysisRun)
        .outerjoin(Engine, AnalysisRun.engine_id == Engine.id)
        .where(
            AnalysisRun.status == RunStatus.DONE,
            AnalysisRun.game_id.is_not(None),
            AnalysisRun.ply_start.is_(None),
            AnalysisRun.ply_end.is_(None),
            AnalysisRun.maia_only.is_(False),
            or_(Engine.id.is_(None), Engine.kind == EngineKind.UCI),
            *conditions,
        )
        .group_by(AnalysisRun.game_id)
        .scalar_subquery()
    )


def primary_run_id(session: Session, game_id: int) -> int | None:
    """Which run a game's stats are read from, or None when no pass has finished over it."""
    return session.scalar(select(primary_runs(game_id)))


def _eval_rows(
    session: Session,
    scope: GameFilters,
    *,
    game: int | None = None,
    extra_conditions: Sequence[Any] = (),
    order_by: Sequence[Any] = (),
    limit: int | None = None,
) -> list[EvalRow]:
    """The owner's own analysed moves, with the FEN each was played in.

    `game` restricts the whole thing to one game — the primary-run subquery included, so
    the narrow form costs a lookup rather than a grouped pass over every run there is. It
    is what a summary is folded from, which is what makes a summary and a scan of the same
    library agree about which rows count: there is one query here, not two.

    The position comes from the eval row where the engine recorded one and from the game's
    own position index where it did not, so a run written before that column was filled in
    still answers "what did the board look like".

    The aggregation itself happens in Python. The bucket a move belongs to depends on the
    board (phase) or on the game's clock list (time trouble), and neither is something
    SQL could work out at all — narrow tuples over a personal archive are the cheaper
    half of that trade.
    """
    position_id = func.coalesce(MoveEval.position_id, GamePosition.position_id)
    statement = (
        select(
            AnalysisRun.game_id,
            MoveEval.ply,
            MoveEval.move_san,
            MoveEval.move_uci,
            MoveEval.classification,
            MoveEval.win_loss,
            MoveEval.best_move_uci,
            Position.fen,
            AnalysisRun.id,
            MoveEval.id,
            MoveEval.win_before,
        )
        .select_from(MoveEval)
        .join(AnalysisRun, MoveEval.run_id == AnalysisRun.id)
        .join(Game, AnalysisRun.game_id == Game.id)
        .outerjoin(
            GamePosition,
            and_(GamePosition.game_id == Game.id, GamePosition.ply == MoveEval.ply),
        )
        .outerjoin(Position, Position.id == position_id)
        .where(
            AnalysisRun.id.in_(primary_runs(game)),
            owner_move_condition(),
            *([] if game is None else [Game.id == game]),
            *game_conditions(scope),
            *extra_conditions,
        )
    )
    if order_by:
        statement = statement.order_by(*order_by)
    if limit:
        statement = statement.limit(limit)

    return [
        EvalRow(
            game_id=row[0],
            ply=row[1],
            move_san=row[2],
            move_uci=row[3],
            classification=str(row[4]) if row[4] else None,
            win_loss=row[5],
            best_move_uci=row[6],
            fen=row[7],
            run_id=row[8],
            eval_id=row[9],
            win_before=row[10],
        )
        for row in session.execute(statement)
    ]


def _kinds_of(session: Session, rows: Iterable[EvalRow]) -> dict[int, str | None]:
    """What kind of mistake each mistake and blunder among `rows` was, by eval id.

    None for one nothing can be read off, and a row that was neither is not in the answer.

    The rule wants more than the row it judges: the refutation is the engine's own line on
    the ply after it in the same run, and the boards a trade is followed back over are the
    game's own few plies before. Those lines are the widest thing in the table, so they are
    fetched for the moves that need them, a chunk at a time, and never for a whole game or a
    whole scan.
    The fold and the scan both come through here, which is what keeps them agreeing.
    """
    errors = {
        row.eval_id: row for row in rows if row.classification in KIND_CLASSIFICATION_NAMES
    }
    following = aliased(MoveEval)
    statement = (
        select(
            MoveEval.id,
            MoveEval.best_lines,
            following.best_lines,
            MoveEval.eval_before_mate,
            MoveEval.eval_after_mate,
            MoveEval.win_before,
            MoveEval.win_after,
        )
        .select_from(MoveEval)
        .outerjoin(
            following,
            and_(following.run_id == MoveEval.run_id, following.ply == MoveEval.ply + 1),
        )
    )
    boards = (
        select(MoveEval.id, MoveEval.ply - GamePosition.ply, Position.fen)
        .select_from(MoveEval)
        .join(AnalysisRun, MoveEval.run_id == AnalysisRun.id)
        .join(
            GamePosition,
            and_(
                GamePosition.game_id == AnalysisRun.game_id,
                GamePosition.ply >= MoveEval.ply - ERROR_KIND_LOOKBACK_PLIES,
                GamePosition.ply < MoveEval.ply,
            ),
        )
        .join(Position, Position.id == GamePosition.position_id)
    )
    kinds: dict[int, str | None] = {}
    ids = list(errors)
    for start in range(0, len(ids), ERROR_KIND_LOOKUP_CHUNK):
        chunk = ids[start : start + ERROR_KIND_LOOKUP_CHUNK]
        earlier: dict[int, dict[int, str]] = {}
        for eval_id, back, fen in session.execute(boards.where(MoveEval.id.in_(chunk))):
            earlier.setdefault(eval_id, {})[back] = fen
        for (
            eval_id,
            best_lines,
            next_lines,
            before_mate,
            after_mate,
            win_before,
            win_after,
        ) in session.execute(statement.where(MoveEval.id.in_(chunk))):
            row = errors[eval_id]
            fens = earlier.get(eval_id, {})
            kind = error_kinds.classify(
                fen=row.fen,
                move_uci=row.move_uci,
                previous_fens=[
                    fens.get(back) for back in range(1, ERROR_KIND_LOOKBACK_PLIES + 1)
                ],
                refutation=_first_line(next_lines),
                best_line=_first_line(best_lines),
                eval_before_mate=before_mate,
                eval_after_mate=after_mate,
                win_before=win_before,
                win_after=win_after,
            )
            kinds[eval_id] = None if kind is None else str(kind)
    return kinds


def error_kinds_of(session: Session, game_id: int, evals: Iterable[MoveEval]) -> dict[int, str]:
    """What kind of mistake each mistake and blunder among one game's evals was, by ply.

    For the game page, which names the kind once a mistake has been retried. The same lookup
    the folds use, so a kind there and a kind on Stats are one answer; a move nothing can be
    read off is left out rather than carried as nothing.
    """
    errors = [
        row
        for row in evals
        if row.classification and str(row.classification) in KIND_CLASSIFICATION_NAMES
    ]
    if not errors:
        return {}
    # The board each was played on, read off the game's own plies as `_eval_rows` reads it.
    boards = (
        select(GamePosition.ply, Position.fen)
        .join(Position, Position.id == GamePosition.position_id)
        .where(
            GamePosition.game_id == game_id,
            GamePosition.ply.in_([row.ply for row in errors]),
        )
    )
    fens = {ply: fen for ply, fen in session.execute(boards)}
    rows = [
        EvalRow(
            game_id=game_id,
            ply=row.ply,
            move_san=row.move_san,
            move_uci=row.move_uci,
            classification=str(row.classification),
            win_loss=row.win_loss,
            best_move_uci=row.best_move_uci,
            fen=fens.get(row.ply),
            run_id=row.run_id,
            eval_id=row.id,
        )
        for row in errors
    ]
    kinds = _kinds_of(session, rows)
    return {row.ply: kind for row in rows if (kind := kinds.get(row.eval_id)) is not None}


def _first_line(lines: Any) -> list[str] | None:
    """The moves of the engine's first choice out of a row's stored lines, if it has one."""
    if not isinstance(lines, list):
        return None
    for line in lines:
        # A line that does not number itself is the only one there was.
        if isinstance(line, Mapping) and line.get("multipv", 1) == 1:
            moves = line.get("pv")
            return moves if isinstance(moves, list) else None
    return None


# ----------------------------------------------------------- the per-game summaries
#
# What a game contributes to every aggregation above, folded once and kept on the game row.
# The fold is the same query the scan uses, narrowed to one game, so the two can never
# disagree about which plies count; the reading paths above merge the folds instead of
# hydrating the plies, and fall back to the scan whenever the library is not fully folded.


def refresh_game_stats(session: Session, game: Game) -> dict[str, Any] | None:
    """Recompute a game's stored stat summary, leaving the commit to the caller.

    Deliberately without one, exactly as `games.refresh_card` is: this belongs inside the
    transaction that changed the game's finished runs, so the summary and the evals it
    describes become visible together and no reader can catch one without the other.

    A game whose primary run has gone — the whole library re-imported, say — is written
    back to nothing rather than left describing a run that no longer answers for it.
    """
    run_id = primary_run_id(session, game.id)
    rows = [] if run_id is None else _eval_rows(session, GameFilters(), game=game.id)
    kinds = _kinds_of(session, rows)
    summary = None if run_id is None else _summarise(game, run_id, rows, kinds)
    given_away = [
        row.win_loss
        for row in rows
        if row.win_loss is not None and row.classification == str(Classification.BLUNDER)
    ]
    game.stat_summary = summary
    game.stat_owner_moves = None if summary is None else summary["owner_moves"]
    game.stat_blunders = (
        None if summary is None else summary["counts"][str(Classification.BLUNDER)]
    )
    game.stat_hung = (
        None if summary is None else _hung_per_game(rows, kinds).get(game.id, 0)
    )
    game.stat_worst_win_loss = max(given_away) if given_away else None
    # Without a side of the owner's the rows are both players', and somebody is always winning.
    mine = rows if game.owner_color is not None else []
    game.stat_best_win = max(
        (row.win_before for row in mine if row.win_before is not None), default=None
    )
    return summary


def _summarise(
    game: Game, run_id: int, rows: Sequence[EvalRow], kinds: Mapping[int, str | None]
) -> dict[str, Any]:
    """One game's analysed owner moves, added up every way a dimension asks for.

    Every group a dimension buckets by is here — phase, piece, clock band — because the
    bucket a move belongs to is a property of the move, and a game's own moves do not move
    between buckets when the filters change. What the filters choose is which games are
    added up, and that is a predicate over game rows.

    The clock bands are the default `TIME_TROUBLE_THRESHOLDS` ones. A caller with its own
    idea of time trouble is asking a question these buckets cannot answer, and gets the
    scan.

    `kinds` is `_kinds_of` the same rows. Besides the counts, the worst blunder of each kind
    is kept on its own (`worst_by_kind`): ranking the library by one kind has to find it
    even in a game whose two dozen worst moments were all of another.
    """
    clocks = (game.clocks, game.initial_clock)
    counts = dict.fromkeys(LOSS_CLASSIFICATION_NAMES, 0)
    summary: dict[str, Any] = {
        "run_id": run_id,
        "owner_moves": 0,
        "evaluated": 0,
        "loss_sum": 0.0,
        "counts": counts,
        "phases": {},
        "pieces": {},
        "clock": {},
        "kinds": _count_kinds(rows, kinds),
    }
    worst: list[dict[str, Any]] = []
    for row in rows:
        summary["owner_moves"] += 1
        if row.win_loss is not None:
            summary["evaluated"] += 1
            summary["loss_sum"] += row.win_loss
        if row.classification in counts:
            counts[row.classification] += 1
        for group, name in (
            ("phases", phase_of(row.fen, row.ply)),
            ("pieces", piece_of(row.move_san, row.move_uci, row.fen)),
            (
                "clock",
                _clock_bucket(
                    _remaining_clock(clocks, row.ply),
                    _normalised_thresholds(TIME_TROUBLE_THRESHOLDS),
                ),
            ),
        ):
            _count_into(summary[group].setdefault(name, _summary_bucket()), row)
        if row.win_loss is not None and row.classification in counts:
            worst.append(_worst_entry(row, kinds.get(row.eval_id)))
    # Ranked the way the library-wide ranking ranks, so the cap trims the moments that
    # ranking would have reached last.
    worst.sort(key=lambda moment: _worst_moment_key(moment["win_loss"], game.id, moment["ply"]))
    summary["worst"] = worst[:STAT_SUMMARY_WORST_MOMENTS]
    worst_by_kind: dict[str, dict[str, Any]] = {}
    for entry in worst:
        if entry["kind"] and entry["classification"] == str(Classification.BLUNDER):
            worst_by_kind.setdefault(entry["kind"], entry)
    summary["worst_by_kind"] = worst_by_kind
    return summary


def _summary_bucket() -> dict[str, Any]:
    """One group of one game's moves, in the fields an aggregate is built out of."""
    return {
        "moves": 0,
        "evaluated": 0,
        "loss_sum": 0.0,
        **dict.fromkeys(LOSS_CLASSIFICATION_NAMES, 0),
    }


def _count_into(bucket: dict[str, Any], row: EvalRow) -> None:
    """Add one move to a group, counting exactly what `_classification_buckets` counts."""
    bucket["moves"] += 1
    if row.win_loss is not None:
        bucket["evaluated"] += 1
        bucket["loss_sum"] += row.win_loss
    if row.classification in LOSS_CLASSIFICATION_NAMES:
        bucket[row.classification] += 1


def _stale_summary_ids(session: Session, limit: int) -> list[int]:
    """Games whose stored summary is missing, or describes a run that is no longer theirs.

    The one definition of "not folded yet": the readiness check asks it for one row and the
    backfill asks it for a chunk, so a library the sweep says it has finished is a library
    the dimensions are allowed to read the fold of.

    Deliberately unordered. Which games come back does not matter — every chunk fixes the
    ones it is handed, so any order finishes — and an ORDER BY would make the readiness
    check sort the whole library to answer a question about its first row.
    """
    described = func.json_extract(Game.stat_summary, "$.run_id").cast(Integer)
    statement = (
        select(Game.id)
        .select_from(AnalysisRun)
        .join(Game, AnalysisRun.game_id == Game.id)
        .where(
            AnalysisRun.id.in_(primary_runs()),
            or_(Game.stat_summary.is_(None), described != AnalysisRun.id),
        )
        .limit(max(limit, 1))
    )
    return list(session.scalars(statement))


def _summaries_ready(session: Session) -> bool:
    """Whether every game with a primary run has a summary of that run.

    Which is the whole precondition for reading the folds instead of the plies: a game
    missing its summary would simply be left out of the answer, and one describing an older
    run would be counted at the wrong budget.

    Memoised, in two halves, because the answer changes in one direction only. Once true it
    is true forever: `analysis.complete_run` writes the summary inside the same commit that
    makes the run primary, so nothing this process can do makes a folded library unfolded
    again. While it is false — a library imported before the columns existed, with the
    backfill still walking it — the question costs a query, so it is asked at most once
    every `SUMMARIES_READY_RECHECK_SECONDS` and every dimension in between takes the scan
    it was taking anyway.
    """
    global _SUMMARIES_READY, _SUMMARIES_CHECKED_AT
    with _READY_LOCK:
        if _SUMMARIES_READY:
            return True
        checked = _SUMMARIES_CHECKED_AT
    if checked is not None and _clock() - checked < SUMMARIES_READY_RECHECK_SECONDS:
        return False
    ready = not _stale_summary_ids(session, limit=1)
    with _READY_LOCK:
        _SUMMARIES_READY = _SUMMARIES_READY or ready
        _SUMMARIES_CHECKED_AT = _clock()
        return _SUMMARIES_READY


def rebuild_stat_summaries(
    session: Session, *, limit: int = STAT_SUMMARY_BACKFILL_CHUNK
) -> int:
    """Fold up to `limit` games that have not been folded yet; how many were. 0 means done.

    Only a library analysed before the summaries existed needs this — from then on every
    finished run folds its own game — and it is a convenience rather than a requirement:
    the dimensions scan the evals until it has finished, so an un-swept library is slow,
    not wrong.

    One chunk per call rather than a sweep with a loop inside it, so the caller decides
    when to stop: the one the server starts at boot is cancelled between chunks at
    shutdown, and each chunk is a committed step nothing has to redo. Committing per chunk
    is also what lets it run beside a live server, SQLite having one writer.
    """
    rebuilt = 0
    for game_id in _stale_summary_ids(session, limit=limit):
        game = session.get(Game, game_id)
        if game is not None:
            refresh_game_stats(session, game)
            rebuilt += 1
    session.commit()
    # Nothing here needs the games again, and a sweep over a large library would otherwise
    # keep every one of them — PGN and all — in the identity map.
    session.expunge_all()
    return rebuilt


def _game_rows(
    session: Session, scope: GameFilters, *, where: Sequence[ColumnElement[bool]] = ()
) -> list[GameRow]:
    """The game rows of a scope; `where` narrows it by something `GameFilters` cannot say."""
    statement = (
        select(
            Game.id,
            Game.played_at,
            Game.speed,
            Game.time_control,
            Game.owner_color,
            Game.result,
            Game.white_rating,
            Game.black_rating,
            Game.eco,
            Game.opening_name,
            Game.stat_owner_moves,
            Game.stat_blunders,
            Game.stat_hung,
            Game.stat_best_win,
        )
        .where(Game.owner_color.is_not(None), *game_conditions(scope), *where)
        .order_by(Game.played_at.asc().nulls_last(), Game.id.asc())
    )
    rows = []
    for (
        game_id,
        played_at,
        speed,
        time_control,
        owner_color,
        result,
        white_rating,
        black_rating,
        eco,
        opening,
        owner_moves,
        blunders,
        hung,
        best_win,
    ) in session.execute(statement):
        owner_white = owner_color == Color.WHITE
        rows.append(
            GameRow(
                id=game_id,
                played_at=played_at,
                speed=str(speed) if speed else None,
                time_control=time_control,
                outcome=outcome_from(owner_color, result),
                rating=white_rating if owner_white else black_rating,
                opponent_rating=black_rating if owner_white else white_rating,
                eco=eco,
                owner_moves=owner_moves,
                blunders=blunders,
                hung=hung,
                best_win=best_win,
                opening=opening,
            )
        )
    return rows


def _analysed_counts(
    session: Session,
    scope: GameFilters,
    rows: Sequence[GameRow],
    *,
    where: Sequence[ColumnElement[bool]] = (),
) -> tuple[dict[int, int], dict[int, int]]:
    """Analysed owner moves and owner blunders per game: `(moves, blunders)`.

    Off the game rows already in hand where the library is folded, and off two grouped
    queries over every eval in it where it is not.

    A game is in both dicts or in neither, and it is in them only when its primary run
    actually holds an owner move — which is what a grouped count over the evals emits, and
    what `analyzed_games` means downstream. A folded game with no owner move in its run is
    therefore left out exactly as the group-by leaves it out.
    """
    if not _summaries_ready(session):
        return (
            _owner_move_counts(session, scope, where=where),
            _blunder_counts(session, scope, where=where),
        )
    moves = {row.id: row.owner_moves for row in rows if row.owner_moves}
    blunders = {row.id: row.blunders or 0 for row in rows if row.owner_moves}
    return moves, blunders


def _blunder_counts(
    session: Session, scope: GameFilters, *, where: Sequence[ColumnElement[bool]] = ()
) -> dict[int, int]:
    """Owner blunders per game, over the runs stats read."""
    statement = (
        select(AnalysisRun.game_id, func.count(MoveEval.id))
        .select_from(MoveEval)
        .join(AnalysisRun, MoveEval.run_id == AnalysisRun.id)
        .join(Game, AnalysisRun.game_id == Game.id)
        .where(
            AnalysisRun.id.in_(primary_runs()),
            MoveEval.classification == Classification.BLUNDER,
            owner_move_condition(),
            *game_conditions(scope),
            *where,
        )
        .group_by(AnalysisRun.game_id)
    )
    return {game_id: count for game_id, count in session.execute(statement)}


def _owner_move_counts(
    session: Session, scope: GameFilters, *, where: Sequence[ColumnElement[bool]] = ()
) -> dict[int, int]:
    """Analysed owner moves per game, which is what a rate is per."""
    statement = (
        select(AnalysisRun.game_id, func.count(MoveEval.id))
        .select_from(MoveEval)
        .join(AnalysisRun, MoveEval.run_id == AnalysisRun.id)
        .join(Game, AnalysisRun.game_id == Game.id)
        .where(
            AnalysisRun.id.in_(primary_runs()),
            owner_move_condition(),
            *game_conditions(scope),
            *where,
        )
        .group_by(AnalysisRun.game_id)
    )
    return {game_id: count for game_id, count in session.execute(statement)}


def _hung_counts(
    session: Session, scope: GameFilters, rows: Sequence[GameRow]
) -> dict[int, int]:
    """Owner mistakes and blunders of kind `hung` per game, folded or scanned.

    Apart from `_analysed_counts`, because the scan behind it is not a grouped count: a kind
    is worked out in Python from the lines, and only the trend asks for it.
    """
    if _summaries_ready(session):
        return _folded_hung_counts(rows)
    errors = _eval_rows(
        session,
        scope,
        extra_conditions=(MoveEval.classification.in_(KIND_CLASSIFICATIONS),),
    )
    return _hung_per_game(errors, _kinds_of(session, errors))


def _best_wins(
    session: Session, scope: GameFilters, rows: Sequence[GameRow]
) -> dict[int, float]:
    """The best win percentage the owner had with the move in hand, per analysed game.

    Read where it was the owner's turn, as every eval row is: a win the opponent's last move
    handed over counts from the moment the owner could have taken it.
    """
    if _summaries_ready(session):
        return {row.id: row.best_win for row in rows if row.best_win is not None}
    statement = (
        select(AnalysisRun.game_id, func.max(MoveEval.win_before))
        .select_from(MoveEval)
        .join(AnalysisRun, MoveEval.run_id == AnalysisRun.id)
        .join(Game, AnalysisRun.game_id == Game.id)
        .where(
            AnalysisRun.id.in_(primary_runs()),
            MoveEval.win_before.is_not(None),
            owner_move_condition(),
            *game_conditions(scope),
        )
        .group_by(AnalysisRun.game_id)
    )
    return {game_id: best for game_id, best in session.execute(statement)}


def _count_winning(
    bucket: dict[str, Any], row: GameRow, best: Mapping[int, float]
) -> None:
    """Add a game to the ones the owner was winning, by the lead a missed chance is read by.

    A game with no result has not been won or let slip yet, so it is not one of them.
    """
    if row.outcome is None or best.get(row.id, 0.0) < error_kinds.WINNING:
        return
    bucket["winning_games"] += 1
    if row.outcome == WIN:
        bucket["winning_games_won"] += 1


def _won_rate(bucket: Mapping[str, Any]) -> float | None:
    return _rate(bucket["winning_games_won"], bucket["winning_games"])


def _folded_hung_counts(rows: Iterable[GameRow]) -> dict[int, int]:
    return {row.id: row.hung or 0 for row in rows if row.owner_moves}


def _hung_per_game(
    rows: Iterable[EvalRow], kinds: Mapping[int, str | None]
) -> dict[int, int]:
    counts: dict[int, int] = {}
    for row in rows:
        if kinds.get(row.eval_id) == str(ErrorKind.HUNG):
            counts[row.game_id] = counts.get(row.game_id, 0) + 1
    return counts


def _clock_index(session: Session, scope: GameFilters) -> dict[int, tuple[Any, int | None]]:
    statement = select(Game.id, Game.clocks, Game.initial_clock).where(
        Game.clocks.is_not(None), *game_conditions(scope)
    )
    return {
        game_id: (clocks, initial) for game_id, clocks, initial in session.execute(statement)
    }


def _remaining_clock(entry: tuple[Any, int | None] | None, ply: int) -> float | None:
    """What the clock read when `ply` was played: the source's own reading after the move.

    The reading Lichess and chess.com print beside the move, and the one the game screen's
    move table prints — a blunder "under 20 seconds" here is a blunder whose row shows under
    20 seconds there. It used to be the mover's previous reading, the time they had when
    they sat down to choose the move; that read as a different number from every other
    clock a player sees, so the whole app now agrees on the one the PGN carries.
    """
    if entry is None:
        return None
    clocks, _initial = entry
    if not clocks or ply < 0 or ply >= len(clocks):
        return None
    value = clocks[ply]
    return float(value) if value is not None else None


def _classification_buckets(
    rows: Iterable[EvalRow], order: Sequence[str], key: Any
) -> dict[str, Any]:
    buckets: dict[str, dict[str, Any]] = {}
    overall = _empty_classification_bucket("total")
    for row in rows:
        name = key(row)
        for bucket in (buckets.setdefault(name, _empty_classification_bucket(name)), overall):
            bucket["moves"] += 1
            if row.win_loss is not None:
                bucket["evaluated"] += 1
                bucket["loss_sum"] += row.win_loss
            if row.classification in bucket["counts"]:
                bucket["counts"][row.classification] += 1

    return _finish_classification_buckets(buckets, overall, order)


def _summary_classification_buckets(
    session: Session, scope: GameFilters, group: str, order: Sequence[str]
) -> dict[str, Any]:
    """The payload `_classification_buckets` builds, added up out of the stored folds.

    One row per game instead of one per analysed ply, and the same finishing arithmetic on
    the way out, so which path answered is not something a caller can tell. A game with no
    summary has no primary run and so contributed no rows to the scan either.
    """
    statement = select(Game.stat_summary).where(
        Game.stat_summary.is_not(None), *game_conditions(scope)
    )
    return _classification_from_summaries(session.scalars(statement), group, order)


def _classification_from_summaries(
    summaries: Iterable[Mapping[str, Any]], group: str, order: Sequence[str]
) -> dict[str, Any]:
    buckets: dict[str, dict[str, Any]] = {}
    overall = _empty_classification_bucket("total")
    for summary in summaries:
        for name, counted in summary[group].items():
            _merge_classification_bucket(
                buckets.setdefault(name, _empty_classification_bucket(name)), counted
            )
            _merge_classification_bucket(overall, counted)
    return _finish_classification_buckets(buckets, overall, order)


def _merge_classification_bucket(bucket: dict[str, Any], counted: Mapping[str, Any]) -> None:
    """Add one game's group to a bucket the aggregate is accumulating."""
    bucket["moves"] += counted["moves"]
    bucket["evaluated"] += counted["evaluated"]
    bucket["loss_sum"] += counted["loss_sum"]
    for name in LOSS_CLASSIFICATION_NAMES:
        bucket["counts"][name] += counted[name]


def _finish_classification_buckets(
    buckets: dict[str, dict[str, Any]], overall: dict[str, Any], order: Sequence[str]
) -> dict[str, Any]:
    """The known buckets in the order they are named, then whatever else turned up."""
    ordered = [
        _finish_classification_bucket(buckets[name])
        for name in list(order) + [name for name in sorted(buckets) if name not in order]
        if name in buckets
    ]
    return {"buckets": ordered, "total": _finish_classification_bucket(overall)}


def _empty_classification_bucket(name: str) -> dict[str, Any]:
    return {
        "key": name,
        "moves": 0,
        "evaluated": 0,
        "loss_sum": 0.0,
        "counts": {str(value): 0 for value in LOSS_CLASSIFICATIONS},
    }


def _finish_classification_bucket(bucket: dict[str, Any]) -> dict[str, Any]:
    counts = bucket["counts"]
    return {
        "key": bucket["key"],
        "moves": bucket["moves"],
        "evaluated": bucket["evaluated"],
        **counts,
        "blunder_rate": _rate(counts[str(Classification.BLUNDER)], bucket["moves"]),
        "avg_win_loss": _mean(bucket["loss_sum"], bucket["evaluated"]),
    }


def _count_kinds(
    rows: Iterable[EvalRow], kinds: Mapping[int, str | None]
) -> dict[str, dict[str, Any]]:
    """The mistakes and blunders among `rows`, counted by kind. Both paths count here."""
    buckets: dict[str, dict[str, Any]] = {}
    for row in rows:
        if row.classification not in KIND_CLASSIFICATION_NAMES:
            continue
        name = kinds.get(row.eval_id) or UNKNOWN_KIND
        bucket = buckets.setdefault(name, _empty_kind_bucket())
        bucket[row.classification] += 1
        if row.win_loss is not None:
            bucket["evaluated"] += 1
            bucket["loss_sum"] += row.win_loss
    return buckets


def _empty_kind_bucket() -> dict[str, Any]:
    return {**dict.fromkeys(KIND_CLASSIFICATION_NAMES, 0), "evaluated": 0, "loss_sum": 0.0}


def _kinds_from_rows(
    rows: Sequence[EvalRow], kinds: Mapping[int, str | None]
) -> dict[str, Any]:
    return _finish_kind_buckets(
        _count_kinds(rows, kinds),
        moves=len(rows),
        analyzed_games=len({row.game_id for row in rows}),
    )


def _kinds_from_summaries(summaries: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """`_kinds_from_rows`, added up out of the stored folds.

    A folded game with no owner move in its run is not an analysed one, as in
    `_analysed_counts`: it has no row for the scan to count it by.
    """
    buckets: dict[str, dict[str, Any]] = {}
    moves = analyzed_games = 0
    for summary in summaries:
        if summary["owner_moves"]:
            moves += summary["owner_moves"]
            analyzed_games += 1
        for name, counted in summary["kinds"].items():
            bucket = buckets.setdefault(name, _empty_kind_bucket())
            for field, value in counted.items():
                bucket[field] += value
    return _finish_kind_buckets(buckets, moves=moves, analyzed_games=analyzed_games)


def _finish_kind_buckets(
    buckets: Mapping[str, Mapping[str, Any]], *, moves: int, analyzed_games: int
) -> dict[str, Any]:
    """The kinds that turned up, in their own order, with the unread ones last.

    Counted in errors rather than moves, unlike the dimensions beside it: a good move has no
    kind, so there are no moves of a kind to divide by. `blunders_per_100_moves` is over every
    analysed owner move instead, so the kinds add up to the owner's whole rate. `per_game` is
    over the analysed games, which is what "hung pieces per game" means.
    """

    def counted(key: str, mistakes: int, blunders: int) -> dict[str, Any]:
        errors = mistakes + blunders
        return {
            "key": key,
            str(Classification.MISTAKE): mistakes,
            str(Classification.BLUNDER): blunders,
            "errors": errors,
            "per_game": _mean(errors, analyzed_games),
            "blunders_per_100_moves": _rate(blunders * 100, moves),
        }

    ordered = []
    mistakes = blunders = 0
    for name in (*ERROR_KINDS, UNKNOWN_KIND):
        bucket = buckets.get(name)
        if bucket is None:
            continue
        mistakes += bucket[str(Classification.MISTAKE)]
        blunders += bucket[str(Classification.BLUNDER)]
        ordered.append(
            {
                **counted(
                    name,
                    bucket[str(Classification.MISTAKE)],
                    bucket[str(Classification.BLUNDER)],
                ),
                "avg_win_loss": _mean(bucket["loss_sum"], bucket["evaluated"]),
            }
        )
    total = {
        **counted("total", mistakes, blunders),
        "moves": moves,
        "analyzed_games": analyzed_games,
    }
    return {"buckets": ordered, "total": total}


def _performance_buckets(
    rows: Iterable[GameRow],
    blunders: dict[int, int],
    moves: dict[int, int],
    best: Mapping[int, float],
    key: Any,
    *,
    order: Sequence[str] | None = (),
) -> dict[str, Any]:
    """Games grouped by `key`, scored from the owner's side.

    `analyzed_games` counts the games an engine has been over, not the ones it found
    something in, so a bucket of clean games reads as a rate of 0 rather than as no data.
    `owner_moves` are the owner's moves in those games. The rate per 100 of them is the one
    to compare buckets by: a bullet game is short, so it holds fewer blunders than a blitz
    game even where the owner blunders more often.

    `winning_games` are the analysed games the owner was winning at some point
    (:func:`_best_wins`), and `winning_games_won_rate` is the share of them they went on to
    win. A draw is not a win here, and a game won without ever being ahead on the board, on
    time or by a resignation, is in neither count.
    """
    buckets: dict[str, dict[str, Any]] = {}
    for row in rows:
        name = key(row)
        bucket = buckets.setdefault(
            name,
            {
                "key": name,
                "games": 0,
                "wins": 0,
                "draws": 0,
                "losses": 0,
                "blunders": 0,
                "owner_moves": 0,
                "analyzed_games": 0,
                "winning_games": 0,
                "winning_games_won": 0,
                "_ratings": [],
                "_opponents": [],
            },
        )
        bucket["games"] += 1
        if row.outcome == WIN:
            bucket["wins"] += 1
        elif row.outcome == DRAW:
            bucket["draws"] += 1
        elif row.outcome == LOSS:
            bucket["losses"] += 1
        if row.rating is not None:
            bucket["_ratings"].append(row.rating)
        if row.opponent_rating is not None:
            bucket["_opponents"].append(row.opponent_rating)
        if row.id in moves:
            bucket["analyzed_games"] += 1
            bucket["owner_moves"] += moves[row.id]
            bucket["blunders"] += blunders.get(row.id, 0)
        _count_winning(bucket, row, best)

    names = sorted(buckets, key=lambda name: -buckets[name]["games"])
    if order:
        names = [name for name in order if name in buckets] + [
            name for name in names if name not in order
        ]
    ordered = []
    for name in names:
        bucket = buckets[name]
        ratings = bucket.pop("_ratings")
        opponents = bucket.pop("_opponents")
        ordered.append(
            {
                **bucket,
                "score": _score(bucket),
                "avg_rating": _mean(sum(ratings), len(ratings)),
                "avg_opponent_rating": _mean(sum(opponents), len(opponents)),
                "blunders_per_game": _mean(bucket["blunders"], bucket["analyzed_games"]),
                "blunders_per_100_moves": _rate(bucket["blunders"] * 100, bucket["owner_moves"]),
                "winning_games_won_rate": _won_rate(bucket),
            }
        )
    return {"buckets": ordered, "total": _totals_of(ordered)}


def _totals_of(buckets: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """The same fields summed, so a caller never has to add the buckets up itself.

    Counts add up; a rating does not, so anything that is a level rather than a count is
    recomputed below or left out.
    """
    total: dict[str, Any] = {"key": "total"}
    for bucket in buckets:
        for field, value in bucket.items():
            if field in NON_ADDITIVE:
                continue
            if isinstance(value, int) and not isinstance(value, bool):
                total[field] = total.get(field, 0) + value
    if "wins" in total:
        total["score"] = _score(total)
    if total.get("moves"):
        total["blunder_rate"] = _rate(total.get("blunder", 0), total["moves"])
    if total.get("analyzed_games"):
        total["blunders_per_game"] = _mean(total.get("blunders", 0), total["analyzed_games"])
    if total.get("owner_moves"):
        total["blunders_per_100_moves"] = _rate(
            total.get("blunders", 0) * 100, total["owner_moves"]
        )
    if "winning_games" in total:
        total["winning_games_won_rate"] = _won_rate(total)
    return total


def _delta(before: dict[str, Any], after: dict[str, Any]) -> dict[str, Any]:
    """Bucket-for-bucket movement between two windows, keyed the way the buckets are."""
    then_buckets = {bucket["key"]: bucket for bucket in before.get("buckets", ())}
    now_buckets = {bucket["key"]: bucket for bucket in after.get("buckets", ())}
    then_absent, now_absent = _absent_bucket(before), _absent_bucket(after)
    buckets = []
    for key in list(now_buckets) + [key for key in then_buckets if key not in now_buckets]:
        buckets.append(
            {
                "key": key,
                **_numeric_delta(
                    then_buckets.get(key, then_absent), now_buckets.get(key, now_absent)
                ),
            }
        )
    return {
        "buckets": buckets,
        "total": _numeric_delta(before.get("total", {}), after.get("total", {})),
    }


def _absent_bucket(window: dict[str, Any]) -> dict[str, Any]:
    """What a bucket this window does not have still says about it.

    Nothing, for most dimensions: a speed nobody played has no rate. A kind's rates are over
    all the moves and games of the window, so a kind that never happened there has a rate of
    zero, unless nothing was analysed and the window has no rate at all.
    """
    if window.get("dimension") != "blunders_by_kind":
        return {}
    return {
        field: 0.0
        for field in ("per_game", "blunders_per_100_moves")
        if window["total"][field] is not None
    }


def _numeric_delta(before: dict[str, Any], after: dict[str, Any]) -> dict[str, Any]:
    """Field-for-field movement, with a bucket missing from one window read as zero.

    Only for counts: no games in a window is genuinely zero blunders, but it is not a
    score of zero or an average of zero, so a rate that one side does not have stays
    `None` rather than inventing a drop to nothing.
    """
    delta: dict[str, Any] = {}
    for field in sorted(set(before) | set(after)):
        if field == "key":
            continue
        old, new = before.get(field), after.get(field)
        if not _is_number(old) and not _is_number(new):
            continue
        if old is None and isinstance(new, int):
            old = 0
        elif new is None and isinstance(old, int):
            new = 0
        if old is None or new is None:
            delta[field] = None
            continue
        delta[field] = round(new - old, 4)
    return delta


def _piece_at(fen: str, square: str) -> str | None:
    """The piece standing on a square, read straight off the FEN's placement field."""
    if len(square) != 2 or not square[1].isdigit():
        return None
    file_index = ord(square[0].lower()) - ord("a")
    rank_index = int(square[1]) - 1
    if not 0 <= file_index <= 7 or not 0 <= rank_index <= 7:
        return None
    ranks = fen.split(" ", 1)[0].split("/")
    if len(ranks) != 8:
        return None
    row = ranks[7 - rank_index]
    index = 0
    for character in row:
        if character.isdigit():
            index += int(character)
        else:
            if index == file_index:
                return FEN_PIECES.get(character.lower())
            index += 1
        if index > file_index:
            return None
    return None


def _period_key(moment: datetime, period: str) -> str:
    if period == "year":
        return f"{moment.year:04d}"
    if period == "month":
        return f"{moment.year:04d}-{moment.month:02d}"
    if period == "week":
        year, week, _day = moment.isocalendar()
        return f"{year:04d}-W{week:02d}"
    return moment.date().isoformat()


def _score(bucket: dict[str, Any]) -> float | None:
    decided = bucket.get("wins", 0) + bucket.get("draws", 0) + bucket.get("losses", 0)
    if not decided:
        return None
    points = bucket.get("wins", 0) + 0.5 * bucket.get("draws", 0)
    return round(points / decided, 4)


def _seconds(value: float) -> str:
    return f"{int(value)}s" if float(value).is_integer() else f"{value}s"


# The bands the Stats page and every stored fold count in, by their keys.
CLOCK_BANDS = _clock_bucket_order(TIME_TROUBLE_THRESHOLDS)


def _rate(numerator: float, denominator: float) -> float | None:
    return round(numerator / denominator, 4) if denominator else None


def _mean(total: float, count: int) -> float | None:
    return round(total / count, 4) if count else None


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _stamp(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _utc(value: datetime) -> datetime:
    """SQLite returns stored UTC datetimes without tzinfo; normalise both DB backends."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)
