from __future__ import annotations

import hashlib
import logging
import threading
import time
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from importlib import import_module
from typing import Any, Protocol

from sqlalchemy import ColumnElement, and_, func, insert, not_, select, update
from sqlalchemy.orm import Session

from backend.adapters import openings
from backend.db.enums import (
    Color,
    EngineRole,
    JobStatus,
    Result,
    Source,
    Speed,
)
from backend.db.models import (
    Account,
    AnalysisRun,
    Engine,
    Game,
    GamePosition,
    ImportJob,
    Position,
)
from backend.db.session import database_backpressure
from backend.db.types import utcnow
from backend.services import accounts as accounts_service
from backend.services import analysis, app_settings, engines
from backend.services import collections as collections_service
from backend.services import explorer as explorer_service
from backend.services import games as games_service
from backend.services.accounts import AccountIndex, fold
from backend.services.analysis import IMPORT_PRIORITY  # noqa: F401  (the pipeline's own priority)

logger = logging.getLogger(__name__)


class UnknownSourceError(LookupError):
    """The requested source has no registered adapter."""


class SourceNotImplementedError(NotImplementedError):
    """The adapter is registered but has not been written yet."""


class UnknownJobError(LookupError):
    """No import job with that id."""


class JobNotRunningError(RuntimeError):
    """The job is not running, so there is nothing left to stop."""


@dataclass(slots=True)
class ImportResult:
    """What one adapter run did, folded back into the job row by `run_import`."""

    seen: int = 0
    imported: int = 0
    skipped: int = 0
    # Games this run found in `deleted_games` and left alone. Counted apart from `skipped`
    # because the owner can change it: forgetting the deletion lets the next run store them.
    blocked: int = 0
    failed: int = 0
    cursor: str | None = None
    # The games the next sync has to ask for by ID (`ImportJob.unfinished`); None for an
    # adapter that keeps no such list.
    unfinished: list[str] | None = None
    # Set when the run stopped because it was asked to, rather than because the stream ran
    # out. The counts are still what it managed; `run_import` marks the job cancelled.
    cancelled: bool = False
    # One entry per game that could not be parsed or stored: {"ref": ..., "error": ...}.
    errors: list[dict[str, Any]] = field(default_factory=list)


@dataclass(slots=True)
class ParsedGame:
    """One game as an adapter hands it over: source-neutral, still database-free.

    The pipeline replays `moves_uci` itself to extract positions, so an adapter is only
    responsible for producing a legal move list and whatever metadata its source carries.
    """

    source: Source
    white_name: str
    black_name: str
    result: Result
    pgn: str
    moves_uci: list[str] = field(default_factory=list)
    moves_san: list[str] = field(default_factory=list)
    source_id: str | None = None
    white_rating: int | None = None
    black_rating: int | None = None
    termination: str | None = None
    variant: str = "standard"
    rated: bool | None = None
    speed: Speed | None = None
    time_control: str | None = None
    initial_clock: int | None = None
    increment: int | None = None
    eco: str | None = None
    opening_name: str | None = None
    played_at: datetime | None = None
    clocks: list[float | None] | None = None
    # Set when the game does not start from the initial array (chess960, OTB fragments).
    initial_fen: str | None = None
    # How this game is named in an error record or a progress event.
    ref: str | None = None
    # Where this game sits in the source's stream, for a source that can resume from a
    # point. `ingest_games` hands it to the run's cursor once this game has settled — see
    # the `settled` hook there. None for a source with no resumable stream (a PGN upload).
    cursor: str | None = None

    @property
    def reference(self) -> str:
        if self.ref:
            return self.ref
        if self.source_id:
            return f"{self.source}:{self.source_id}"
        return f"{self.white_name} vs {self.black_name}"


@dataclass(slots=True)
class ImportFailure:
    """A game an adapter could not parse. Yielded in place of a `ParsedGame`.

    This is a failure of the game's *content* — an unreadable payload, a variant the
    pipeline cannot replay — so it carries a cursor like any other item: re-fetching it
    every sync would only fail it again.
    """

    ref: str
    error: str
    cursor: str | None = None


@dataclass(slots=True)
class IngestOutcome:
    """The stored game and whether this call is what created it.

    `game` is None for the third answer: a game the owner deleted on purpose, which this
    run refused to store again (`blocked`). There is no row to point at, which is the whole
    reason `deleted_games` exists.
    """

    game: Game | None
    created: bool
    blocked: bool = False
    # The collections whose rule took the new game in, in the same transaction. The caller
    # announces them once the game is committed (`announce_collections`).
    collections: tuple[int, ...] = ()


# A progress subscriber: the WebSocket layer, a CLI printer, a test recorder. It is called
# once per game, once each at the start and the end of a job, and around every wait the source
# asks for; see the EVENT_* shapes.
ProgressHook = Callable[[dict[str, Any]], None]

EVENT_IMPORT_STARTED = "import.started"
EVENT_IMPORT_WAITING = "import.waiting"
EVENT_IMPORT_GAME = "import.game"
EVENT_IMPORT_FINISHED = "import.finished"

GAME_IMPORTED = "imported"
GAME_SKIPPED = "skipped"
# A game that is not here because the owner deleted it, not because it is already stored.
GAME_BLOCKED = "blocked"
GAME_FAILED = "failed"

CHESS960_VARIANTS = frozenset({"chess960", "fischerandom", "fischerrandom"})

# SQLite's default parameter limit is the tighter of the two back ends; a game never has
# this many distinct positions, but a lookup is chunked rather than assumed to be small.
LOOKUP_CHUNK = 400

# SQLite has one writer, and something else can hold it past the connection's busy timeout:
# the explorer's book sweep, a library-wide enqueue, a second sync. That is backpressure,
# not a game this pipeline cannot store, so the game's transaction is tried again on its own
# clock instead of being written off. Bounded, because a sync is somebody waiting: a game
# that never gets in is recorded as a failure, and the run's cursor is left behind it so the
# next sync asks for it again.
DB_RETRY_ATTEMPTS = 6
DB_RETRY_INITIAL_SECONDS = 0.05
DB_RETRY_MAX_SECONDS = 1.0

# Told which item has settled, in stream order, so the adapter's cursor advances over games
# the database has actually answered for rather than over games it was merely handed.
SettledHook = Callable[[ParsedGame | ImportFailure], None]


class ImportAdapter(Protocol):
    """What every source module exposes as `run`.

    The adapter owns fetching and parsing; it turns what it fetched into `ParsedGame`s
    (and `ImportFailure`s for what it could not parse) and hands them to `ingest_games`,
    which does the storing. It never aborts the whole sync for one bad game — that goes
    into `ImportResult.errors`.

    `**options` are the CLI flags and API fields the caller passed, plus `progress` and
    `analyze`, which the adapter forwards to `ingest_games`. Every adapter accepts
    `**options` so a flag it does not know about is ignored rather than raising.
    """

    def __call__(self, session: Session, job: ImportJob, **options: Any) -> ImportResult: ...


# Source name -> the dotted path of its adapter's `run`. Registration is by path rather
# than by import so that adding a source never means editing an import list, and so that
# an adapter that is still a stub fails when it is called rather than at start-up.
SOURCES: dict[str, str] = {
    Source.LICHESS: "backend.adapters.lichess:run",
    Source.CHESSCOM: "backend.adapters.chesscom:run",
    Source.FICS: "backend.adapters.fics:run",
    Source.PGN: "backend.adapters.pgn_import:run",
}


def register_source(source: str, target: str) -> None:
    """Point a source name at `module:attribute`. Overwrites an existing registration."""
    SOURCES[source] = target


def get_adapter(source: str) -> ImportAdapter:
    """Resolve a registered source to its callable, importing the module on first use."""
    try:
        target = SOURCES[source]
    except KeyError:
        known = ", ".join(sorted(SOURCES))
        raise UnknownSourceError(
            f"unknown import source {source!r}; known sources: {known}"
        ) from None
    module_name, _, attribute = target.partition(":")
    module = import_module(module_name)
    adapter = getattr(module, attribute, None)
    if adapter is None:
        raise SourceNotImplementedError(f"{target} is not implemented yet")
    return adapter


# Job ids that have been asked to stop. An import runs as a thread inside the process
# that serves the API, so the request to stop it and the loop that reads this are always
# the same process — a set behind a lock is the whole mechanism, and nothing is written to
# the row, because a stop signal that outlived the process would have nothing left to stop.
_cancelling: set[int] = set()
_cancel_lock = threading.Lock()


def cancel_job(session: Session, job_id: int) -> ImportJob:
    """Ask a running import to stop, and answer with the job it signalled.

    The run ends after the game it is on: a PGN of fifty thousand games is a loop over one
    game at a time, and stopping between two of them is what keeps everything already
    stored stored. That is also why stopping costs nothing — the next run of the same
    source skips every game this one got in, so it picks up where this one left off.

    The row still says `running` when this returns; the loop marks it cancelled when it
    notices, and the `import.finished` frame is what says so.
    """
    job = get_job(session, job_id)
    if job is None:
        raise UnknownJobError(f"no import job with id {job_id}")
    if job.status != JobStatus.RUNNING:
        raise JobNotRunningError(f"import job {job_id} is {job.status} and cannot be stopped")
    with _cancel_lock:
        _cancelling.add(job_id)
    return job


def cancel_requested(job_id: int | None) -> bool:
    """Whether this job has been asked to stop. Read once per game by `ingest_games`."""
    if job_id is None:
        return False
    with _cancel_lock:
        return job_id in _cancelling


def _forget_cancel(job_id: int | None) -> None:
    """Drop a finished job's signal, so a stop asked for late cannot outlive its run."""
    if job_id is None:
        return
    with _cancel_lock:
        _cancelling.discard(job_id)


def recover_interrupted_jobs(session: Session) -> int:
    """Close imports left running by the previous installation process at startup.

    Games commit individually and survive the interruption. Keep their counts and errors;
    a retry deduplicates those games and uses only the last DONE job's cursor. Run before
    accepting imports or starting scheduled syncs, never as a sweep over live workers.

    `finished_at` stays empty: nobody knows when the process died, and the time of this
    start would claim the hours the app was closed as time spent syncing.
    """
    recovered = session.execute(
        update(ImportJob)
        .where(ImportJob.status == JobStatus.RUNNING)
        .values(
            status=JobStatus.FAILED,
            message="Import interrupted by a restart. Imported games were kept; retry the import.",
        )
    ).rowcount
    session.commit()
    return recovered


def run_import(
    session: Session, source: str, *, progress: ProgressHook | None = None, **options: Any
) -> ImportJob:
    """Create an ImportJob, run the source's adapter under it and record the outcome.

    Failures of individual games land in `ImportJob.errors`; only an adapter-level error
    marks the job failed. That error is not re-raised, because the job row is the record
    of what happened and rolling it back would lose it.
    """
    adapter = get_adapter(source)
    job = ImportJob(source=Source(source), status=JobStatus.RUNNING, started_at=utcnow())
    session.add(job)
    session.commit()
    _emit(progress, {"event": EVENT_IMPORT_STARTED, **_job_fields(job), "at": _stamp()})

    try:
        result = adapter(session, job, progress=progress, **options)
        _reconcile(session, job)
    except Exception as exc:
        session.rollback()
        job.status = JobStatus.FAILED
        job.message = f"{type(exc).__name__}: {exc}"
    else:
        _apply(job, result)
        job.status = JobStatus.CANCELLED if result.cancelled else JobStatus.DONE
        # A cancelled run keeps no cursor. The adapters advance theirs as the stream yields,
        # so the last thing it named is a game this run stopped short of storing; resuming
        # from it would step over that game for good. Every reader of a cursor asks for a
        # DONE job, so the next run starts where the last finished one did and skips its way
        # back to here.
        if result.cursor is not None and not result.cancelled:
            job.cursor = result.cursor
        # The same goes for the games still to be asked for by ID: a stopped run may not
        # have reached them, and the list the last finished run left names them all still.
        if result.unfinished is not None and not result.cancelled:
            job.unfinished = result.unfinished
    job.finished_at = utcnow()
    session.commit()
    _forget_cancel(job.id)

    _emit(progress, _finished_event(job))
    return job


def _reconcile(session: Session, job: ImportJob) -> None:
    """Re-derive the owner's side over this account's games, now that the sync has run.

    An adapter that names an account registers it before it stores anything, so a healthy
    sync finds nothing left to fill in. What this catches is everything that was stored
    before the account existed: games from an earlier sync of the same username, and games
    of it that arrived through a PGN.
    """
    if job.account_id is None:
        return
    account = session.get(Account, job.account_id)
    if account is not None:
        accounts_service.reconcile_games(session, account)


def ingest_games(
    session: Session,
    job: ImportJob,
    games: Iterable[ParsedGame | ImportFailure],
    *,
    progress: ProgressHook | None = None,
    accounts: AccountIndex | None = None,
    analyze: bool = True,
    presume_owner: bool = True,
    settled: SettledHook | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> ImportResult:
    """Store a stream of parsed games under one job: dedup, positions, the analysis pass.

    Every game is its own transaction, so a sync that dies half-way keeps what it got and
    one unstorable game costs exactly that game. The counters and the error list are
    written back to the job after each one, which is what makes a long sync's progress
    visible to anything reading the row.

    `settled` is how an adapter that resumes from a cursor learns what it may resume past.
    It is called once per item, in stream order, for everything that reached a verdict —
    stored, already known, deleted on purpose, or refused for what it contained — and stops
    being called for good at the first game the *database* would not take. A cursor that
    moved over such a game would never ask for it again, and only a full resync would ever
    notice; a cursor left behind it costs the next sync a handful of duplicates it skips.

    `analyze=False` stores the games and stops there — no analysis pass is queued, and the
    owner asks for one later over the games they care about. `presume_owner=False` says the
    stream is somebody else's games — see `ingest_game`. `sleep` is what the retries wait
    with, injected so a test can fake the clock.
    """
    if job.id is None:
        session.add(job)
        session.commit()
    if accounts is None:
        accounts = AccountIndex.load(session)
    # Read once for the stream rather than per game: a sync of a few thousand games is a
    # few thousand games stored under one answer, and the setting is the answer at the
    # moment the stream started, the way a run's budget is the budget when it was queued.
    hide_engine_from = app_settings.get_hide_engine_new_games(session)
    # The collection rules, read once for the stream too — but, unlike the setting, read
    # again at the next game whenever a rule is written meanwhile (`RuleBook.current`).
    rules = collections_service.RuleBook()

    result = ImportResult()
    # The collections a rule filled during this stream. Announced once, when the stream
    # ends however it ends, rather than once per game: a first sync of a few hundred league
    # games would otherwise be a few hundred `collections.changed` frames, each one a
    # refetch of the collection list and of the Collections screen's cards in every tab.
    joined: set[int] = set()
    try:
        _ingest_stream(
            session,
            job,
            games,
            result,
            joined,
            progress=progress,
            accounts=accounts,
            analyze=analyze,
            presume_owner=presume_owner,
            hide_engine_from=hide_engine_from,
            rules=rules,
            settled=settled,
            sleep=sleep,
        )
    finally:
        announce_collections(joined)
    return result


def _ingest_stream(
    session: Session,
    job: ImportJob,
    games: Iterable[ParsedGame | ImportFailure],
    result: ImportResult,
    joined: set[int],
    *,
    progress: ProgressHook | None,
    accounts: AccountIndex,
    analyze: bool,
    presume_owner: bool,
    hide_engine_from: int,
    rules: collections_service.RuleBook,
    settled: SettledHook | None,
    sleep: Callable[[float], None],
) -> None:
    """`ingest_games`' loop: every game its own commit, the rule memberships into `joined`."""
    # Whether the stream is still settling: it stops at the first game the database could
    # not take, and never starts again, because every later game in the stream sits after
    # that one and resuming from any of them would step over it.
    settling = True
    for item in games:
        # Between two games and nowhere else: everything before this point is committed and
        # everything after it has not started, so a stopped import is a whole prefix of the
        # stream rather than a half-written game.
        if cancel_requested(job.id):
            result.cancelled = True
            break
        result.seen += 1
        stored: IngestOutcome | None = None
        if isinstance(item, ImportFailure):
            _record_failure(result, item.ref, item.error)
            event = _game_event(job, item.ref, GAME_FAILED, result, error=item.error)
        else:
            try:
                outcome = _ingest_with_retries(
                    session,
                    job,
                    item,
                    accounts,
                    analyze=analyze,
                    presume_owner=presume_owner,
                    hide_engine_from=hide_engine_from,
                    rules=rules,
                    sleep=sleep,
                )
            except Exception as exc:
                error = f"{type(exc).__name__}: {exc}"
                if database_backpressure(exc):
                    settling = False
                _record_failure(result, item.reference, error)
                event = _game_event(job, item.reference, GAME_FAILED, result, error=error)
            else:
                stored = outcome
                if outcome.blocked:
                    result.blocked += 1
                    status = GAME_BLOCKED
                elif outcome.created:
                    result.imported += 1
                    status = GAME_IMPORTED
                else:
                    result.skipped += 1
                    status = GAME_SKIPPED
                event = _game_event(
                    job,
                    item.reference,
                    status,
                    result,
                    game_id=outcome.game.id if outcome.game is not None else None,
                )
        _apply(job, result)
        session.commit()
        if stored is not None:
            joined.update(stored.collections)
        if settled is not None and settling:
            settled(item)
        _emit(progress, event)


def _ingest_with_retries(
    session: Session,
    job: ImportJob,
    parsed: ParsedGame,
    accounts: AccountIndex,
    *,
    analyze: bool,
    presume_owner: bool,
    hide_engine_from: int,
    rules: collections_service.RuleBook,
    sleep: Callable[[float], None],
) -> IngestOutcome:
    """`ingest_game`, tried again while it is the database that is failing, not the game.

    Everything else — an illegal move, a payload the schema refuses — raises on the first
    try, exactly as before, because trying it again would only fail it again.
    """
    delay = DB_RETRY_INITIAL_SECONDS
    attempt = 1
    while True:
        try:
            return ingest_game(
                session,
                job,
                parsed,
                accounts,
                analyze=analyze,
                presume_owner=presume_owner,
                hide_engine_from=hide_engine_from,
                rules=rules,
            )
        except Exception as exc:
            session.rollback()
            if attempt >= DB_RETRY_ATTEMPTS or not database_backpressure(exc):
                raise
            logger.warning(
                "the database was busy storing %s; trying again (%d of %d): %s",
                parsed.reference,
                attempt,
                DB_RETRY_ATTEMPTS,
                exc,
            )
            sleep(delay)
            delay = min(DB_RETRY_MAX_SECONDS, delay * 2)
            attempt += 1


def ingest_game(
    session: Session,
    job: ImportJob,
    parsed: ParsedGame,
    accounts: AccountIndex | None = None,
    *,
    analyze: bool = True,
    presume_owner: bool = True,
    hide_engine_from: int | None = None,
    owner_side: Color | None = None,
    rules: collections_service.RuleBook | None = None,
) -> IngestOutcome:
    """Store one parsed game, or report the one that is already there.

    Raises whatever the move list is wrong about — `ingest_games` turns that into a
    per-game error record. `analyze=False` skips the automatic analysis pass; a game that was
    already stored never gets one either way, because this call did not create it.

    `presume_owner` is what a sync does: a game it brings is the owner's even when neither
    name resolves to an account yet, and reconciliation fills the side in later. A game
    fetched from the reference books is the opposite case — somebody else's unless an owner
    account is recognised in it — and passes False. A PGN upload is the one route that can
    be either, so the person uploading it says which.

    `hide_engine_from` is the speed at which a game arrives with its engine held back
    (`Game.engine_hidden`), read by `app_settings.hides_engine`: 0 never, otherwise that rank
    on the `Speed` ladder and everything slower. None asks the `hide_engine_new_games`
    setting, which is what every import route means; a stream reads it once and passes the
    answer down. A game that is not the owner's is never hidden — there is nothing of theirs
    to review first.

    `owner_side` is a side the caller knows is the owner's whatever the names say — a
    correspondence game, whose handle need not be an account here at all. It outranks the
    account match and makes the game the owner's, and it is set before the collection rules
    look at the game, so a rule that names a colour sees the side the game really has.

    `rules` is the stream's `collections.RuleBook`, so a sync reads the collection rules
    once rather than once per game; None reads them here, for a single game.
    """
    if accounts is None:
        accounts = AccountIndex.load(session)
    if hide_engine_from is None:
        hide_engine_from = app_settings.get_hide_engine_new_games(session)

    digest = dedup_hash(parsed)
    # One question — "does the library know this game?" — asked once, over the games and
    # over the record of the ones the owner deleted. Asked here rather than in the adapters
    # so that every route in, a sync or a PGN or a paste, is answered on the same terms.
    known = games_service.identify(session, parsed.source, parsed.source_id, digest)
    if known.game is not None:
        return IngestOutcome(game=known.game, created=False)
    if known.deleted is not None:
        return IngestOutcome(game=None, created=False, blocked=True)

    rows = position_rows(parsed)
    # A source that names the opening itself (Lichess, chess.com) is believed as it is. When
    # either the ECO code or the opening name is missing — a PGN without Opening tags, a
    # masters game, or a thematic game whose source sent only `[ECO]` — the missing half is
    # filled from the vendored book by the deepest position on the game's line the book knows,
    # which is the same rule the explorer names positions by.
    eco, opening_name = parsed.eco, parsed.opening_name
    if not eco or not opening_name:
        named = openings.deepest([row[0] for row in rows])
        if named is not None:
            eco = eco or named.eco
            opening_name = opening_name or named.name
    white_account, white_is_owner = accounts.match(parsed.source, parsed.white_name)
    black_account, black_is_owner = accounts.match(parsed.source, parsed.black_name)
    owner_color: Color | None = None
    if white_is_owner:
        owner_color = Color.WHITE
    elif black_is_owner:
        owner_color = Color.BLACK
    if owner_side is not None:
        owner_color = owner_side
    is_owner_game = presume_owner or owner_color is not None

    game = Game(
        source=parsed.source,
        source_id=parsed.source_id,
        dedup_hash=digest,
        white_name=parsed.white_name,
        black_name=parsed.black_name,
        white_rating=parsed.white_rating,
        black_rating=parsed.black_rating,
        white_account_id=white_account,
        black_account_id=black_account,
        owner_color=owner_color,
        is_owner_game=is_owner_game,
        engine_hidden=is_owner_game and app_settings.hides_engine(hide_engine_from, parsed.speed),
        result=parsed.result,
        termination=parsed.termination,
        variant=parsed.variant,
        rated=parsed.rated,
        speed=parsed.speed,
        time_control=parsed.time_control,
        initial_clock=parsed.initial_clock,
        increment=parsed.increment,
        eco=eco,
        opening_name=opening_name,
        played_at=parsed.played_at,
        pgn=parsed.pgn,
        moves_uci=list(parsed.moves_uci),
        moves_san=list(parsed.moves_san),
        clocks=list(parsed.clocks) if parsed.clocks else None,
        ply_count=len(parsed.moves_uci),
        import_job_id=job.id,
    )
    # From the PGN, which is where `build_card` and the game view read the start from too.
    game.ply_offset = games_service.ply_offset(games_service.start_fen(game))
    session.add(game)
    session.flush()

    store_positions(session, game, rows)
    if analyze:
        enqueue_import_analysis(session, game)
    # Here rather than in each route in, for the reason the dedup lookup is: a sync, the
    # live stream, a PGN and a single game added by hand all store through this function,
    # so a collection's rule sees every one of them. In the game's own transaction, so a
    # game never exists without the memberships its rules gave it. A rule only ever takes
    # the owner's own games, so somebody else's is not worth the query.
    joined = (
        collections_service.assign_on_import(session, [game.id], rules=rules)
        if is_owner_game
        else []
    )
    return IngestOutcome(game=game, created=True, collections=tuple(joined))


def announce_collections(collection_ids: Iterable[int]) -> None:
    """Tell the screens that committed games moved in these collections by rule, if any did.

    One call per import — a whole sync's stream, or one game added by name — and so one
    `collections.changed` and one drop of the collection-scoped stats however many games the
    rules took in: a collection's Stats is right the moment the import is over, and the
    import never turns into a refetch per game. A move of a correspondence game that changed
    its opening is the other caller, for the one game it moved.
    """
    touched = sorted(set(collection_ids))
    if not touched:
        return
    collections_service.notify_changed(
        touched[0] if len(touched) == 1 else None, membership=True
    )


def dedup_hash(parsed: ParsedGame) -> str:
    """A stable identity for a game that carries no source ID.

    Moves plus the calendar day plus both player names, which is what stays the same when
    the same game arrives twice by two routes — a PGN export of an already-synced Lichess
    game keeps all three even though its source and its source ID change.
    """
    day = parsed.played_at.date().isoformat() if parsed.played_at else ""
    material = "|".join(
        (
            fold(parsed.white_name),
            fold(parsed.black_name),
            day,
            " ".join(parsed.moves_uci),
        )
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def position_rows(parsed: ParsedGame) -> list[tuple[str, str, Color, str | None, str | None]]:
    """Replay the game into one row per position reached, the last one after the last move.

    The key is the normalised FEN — piece placement, side to move, castling rights and a
    legal en-passant square. The move and halfmove counters are deliberately dropped, so
    the same position reached by two move orders is one row.
    """
    # Imported here rather than at module scope: registration by path keeps `chess` out of
    # a process that only serves `/health`, and this is the one function that needs it.
    import chess
    import chess.polyglot

    chess960 = parsed.variant.lower() in CHESS960_VARIANTS
    if parsed.initial_fen:
        board = chess.Board(parsed.initial_fen, chess960=chess960)
    else:
        board = chess.Board(chess960=chess960)
    board.chess960 = board.chess960 or board.has_chess960_castling_rights()

    def key() -> tuple[str, str, Color]:
        side = Color.WHITE if board.turn else Color.BLACK
        return board.epd(), f"{chess.polyglot.zobrist_hash(board):016x}", side

    rows: list[tuple[str, str, Color, str | None, str | None]] = []
    for index, uci in enumerate(parsed.moves_uci):
        san = parsed.moves_san[index] if index < len(parsed.moves_san) else None
        rows.append((*key(), uci, san))
        board.push(board.parse_uci(uci))
    rows.append((*key(), None, None))
    return rows


def store_positions(
    session: Session,
    game: Game,
    rows: Sequence[tuple[str, str, Color, str | None, str | None]],
) -> None:
    """Insert the positions this game reached that are new, then the join rows in one go."""
    keys: dict[str, tuple[str, Color]] = {}
    for fen, zobrist, side, _uci, _san in rows:
        keys.setdefault(fen, (zobrist, side))

    stored: dict[str, int] = {}
    fens = list(keys)
    for start in range(0, len(fens), LOOKUP_CHUNK):
        chunk = fens[start : start + LOOKUP_CHUNK]
        found = session.execute(
            select(Position.fen, Position.id).where(Position.fen.in_(chunk))
        ).all()
        stored.update({fen: identifier for fen, identifier in found})

    missing = [
        Position(fen=fen, zobrist_key=zobrist, side_to_move=side)
        for fen, (zobrist, side) in keys.items()
        if fen not in stored
    ]
    if missing:
        session.add_all(missing)
        session.flush()
        stored.update({position.fen: position.id for position in missing})

    session.execute(
        insert(GamePosition),
        [
            {
                "game_id": game.id,
                "ply": ply,
                "position_id": stored[fen],
                "move_uci": uci,
                "move_san": san,
            }
            for ply, (fen, _zobrist, _side, uci, san) in enumerate(rows)
        ],
    )
    # A position one more game has reached counts one more game, so whatever the explorer
    # had folded about it is now short by this game. Inside the transaction that stored the
    # join rows, so nothing can read a book that disagrees with them.
    explorer_service.mark_positions_dirty(session, game.id)


def position_for(session: Session, fen: str) -> Position:
    """The row for one position, stored if the library has never reached it before.

    `store_positions`' unit of one, for the one writer that adds a position to a game that
    is already stored: `games.append_move`, on a correspondence game the owner is playing.
    Same key, same normalisation and the same upsert, so a position reached by a move
    played today is the same row as the same position reached by a game imported last year.

    Uncommitted, like everything else in this pipeline: the caller owns the transaction.
    """
    epd, zobrist, side = explorer_service.normalize_fen(fen)
    position = session.scalars(select(Position).where(Position.fen == epd)).first()
    if position is None:
        position = Position(fen=epd, zobrist_key=zobrist, side_to_move=side)
        session.add(position)
        session.flush()
    return position


def import_one(
    session: Session,
    parsed: ParsedGame,
    *,
    progress: ProgressHook | None = None,
    presume_owner: bool = True,
    analyze: bool = True,
    hide_engine_from: int | None = None,
    owner_side: Color | None = None,
) -> IngestOutcome:
    """Store one game the owner asked for by name, under a job of its own.

    The "add this game" path, as opposed to a sync's stream: the game gets an `ImportJob`
    row like any other so its provenance reads the same in the library, the same events go
    out so the page refreshes the same way, and the analysis pass is queued the same way.

    A tombstone for this game is forgotten first. A deletion exists to stop a *sync* from
    quietly bringing a game back; the owner naming the game and asking for it is the undo,
    and refusing them here would leave no way to ever have it again.

    A game that will not store is recorded on the job as a failure and re-raised: this is
    one game a person is waiting on, not a stream where one bad game must not stop the rest.

    `analyze=False` stores the game without the automatic analysis pass, which is what a
    correspondence game being created is: it has no moves yet, its analysis is the tree
    while it is played, and a pass over it would be redone after every move.
    `hide_engine_from` is `ingest_game`'s: None asks the setting, and a correspondence game
    passes `HIDE_ENGINE_NEVER`, because a game played *with* the engine is not one to be
    read before it speaks. `owner_side` is `ingest_game`'s too: the side a correspondence
    game says is the owner's.
    """
    known = games_service.identify(session, parsed.source, parsed.source_id, dedup_hash(parsed))
    if known.deleted is not None:
        games_service.forget_deletions(session, [known.deleted.id])

    job = ImportJob(source=parsed.source, status=JobStatus.RUNNING, started_at=utcnow())
    session.add(job)
    session.commit()
    _emit(progress, {"event": EVENT_IMPORT_STARTED, **_job_fields(job), "at": _stamp()})

    result = ImportResult(seen=1)
    try:
        outcome = ingest_game(
            session,
            job,
            parsed,
            presume_owner=presume_owner,
            analyze=analyze,
            hide_engine_from=hide_engine_from,
            owner_side=owner_side,
        )
    except Exception as exc:
        session.rollback()
        error = f"{type(exc).__name__}: {exc}"
        _record_failure(result, parsed.reference, error)
        _apply(job, result)
        job.status = JobStatus.FAILED
        job.message = error
        job.finished_at = utcnow()
        session.commit()
        _emit(progress, _game_event(job, parsed.reference, GAME_FAILED, result, error=error))
        _emit(progress, _finished_event(job))
        raise

    if outcome.created:
        result.imported = 1
        status = GAME_IMPORTED
    else:
        result.skipped = 1
        status = GAME_SKIPPED
    _apply(job, result)
    job.status = JobStatus.DONE
    job.finished_at = utcnow()
    session.commit()
    announce_collections(outcome.collections)
    _emit(
        progress,
        _game_event(
            job,
            parsed.reference,
            status,
            result,
            game_id=outcome.game.id if outcome.game is not None else None,
        ),
    )
    _emit(progress, _finished_event(job))
    return outcome


def announced_wait(
    job: ImportJob, progress: ProgressHook | None, sleep: Callable[[float], None]
) -> Callable[[float], None]:
    """`sleep`, told to whoever is watching the job: what an adapter waits for its source with.

    A rate-limited sync can stand still for minutes, and without a word it looks stuck. The
    frame says for how long; a second one with 0 seconds says the wait is over, because the
    next game may be a long request away or never come.
    """
    fields = _job_fields(job)

    def wait(seconds: float) -> None:
        for remaining in (seconds, 0):
            _emit(
                progress,
                {
                    "event": EVENT_IMPORT_WAITING,
                    **fields,
                    "seconds": remaining,
                    "at": _stamp(),
                },
            )
            if remaining:
                sleep(remaining)

    return wait


def _finished_event(job: ImportJob) -> dict[str, Any]:
    return {
        "event": EVENT_IMPORT_FINISHED,
        **_job_fields(job),
        "status": str(job.status),
        **_counts(job),
        "message": job.message,
        "at": _stamp(),
    }


def enqueue_import_analysis(session: Session, game: Game) -> AnalysisRun | None:
    """Queue the automatic analysis pass over a freshly imported game.

    The run is built by `analysis.request_analysis`, so it lands in the queue the way every
    run does — one enqueue path, one set of defaults. At import priority and with no limit
    given, which is what makes it the import pass: `analysis_nodes` and `analysis_multipv`,
    behind anything somebody asked for by hand.

    No enabled engine to run it with means no run: an import must not fail because the
    engine list is empty, and a run pointing at nothing would only fail later. The commit
    is left to `ingest_games`, which owns the transaction this game is being written in.

    A configuration `request_analysis` refuses — a search engine and a Maia model on two
    different machines — is the same story: the games still import, and the refusal is
    logged rather than raised. An owner who asks for a pass by hand is told exactly why.
    """
    engine = analysis_role_engine(session)
    if engine is None:
        return None
    try:
        return analysis.request_analysis(
            session,
            game_id=game.id,
            engine_id=engine.id,
            priority=analysis.IMPORT_PRIORITY,
            commit=False,
        )
    except analysis.AnalysisRequestError as exc:
        logger.warning("game %s was imported without an analysis pass: %s", game.id, exc)
        return None


def analysis_role_engine(session: Session) -> Engine | None:
    """The engine holding the analysis role, if it can run. None means no pass is queued."""
    return engines.engine_for_role(session, EngineRole.ANALYSIS)


# Sources only `import_one` writes: a correspondence game the owner starts, and a masters
# game added from the reference explorer. The job row stays, because the game points at it,
# but it is one game somebody asked for and no sync, so the sync history leaves it out. Told
# by the source rather than by the game, because the row outlives a deleted game. The
# explorer's Lichess games share their source with real syncs: `_in_history` tells those.
ADDED_BY_HAND: tuple[Source, ...] = (Source.MANUAL, Source.ICCF, Source.MASTERS)


def get_job(session: Session, job_id: int) -> ImportJob | None:
    """One import job with its counts and per-game errors."""
    return session.get(ImportJob, job_id)


def list_jobs(
    session: Session, source: str | None = None, limit: int = 50, offset: int = 0
) -> list[ImportJob]:
    """One page of the sync history, newest first, optionally for one source.

    Without a source it is every sync and import, and not the games added one by one; a
    caller that names a source still gets every row of it.

    `id` breaks the tie under `created_at` for the same reason the games table's order
    does: two jobs written in the same second must not swap places between one page and
    the next, which is how a page shows a row twice and hides another.
    """
    statement = select(ImportJob).order_by(ImportJob.created_at.desc(), ImportJob.id.desc())
    return list(session.scalars(statement.where(_in_history(source)).limit(limit).offset(offset)))


def count_jobs(session: Session, source: str | None = None) -> int:
    """How many syncs the history holds, for the pager under it."""
    statement = select(func.count(ImportJob.id)).where(_in_history(source))
    return int(session.scalar(statement) or 0)


def _in_history(source: str | None) -> ColumnElement[bool]:
    """Which rows the history holds: one rule for the page and for the pager's total.

    A Lichess sync writes down whose games it reads before it reads any, so a finished
    Lichess row that names nobody and has no cursor is a game from the explorer.
    """
    if source is not None:
        return ImportJob.source == Source(source)
    from_the_explorer = and_(
        ImportJob.source == Source.LICHESS,
        ImportJob.status == JobStatus.DONE,
        ImportJob.account_id.is_(None),
        ImportJob.message.is_(None),
        ImportJob.cursor.is_(None),
    )
    return and_(ImportJob.source.not_in(ADDED_BY_HAND), not_(from_the_explorer))


def latest_cursor(session: Session, source: str, account_id: int | None = None) -> str | None:
    """The cursor of the last successful sync of this source, for an incremental run."""
    statement = (
        select(ImportJob.cursor)
        .where(
            ImportJob.source == Source(source),
            ImportJob.status == JobStatus.DONE,
            ImportJob.cursor.is_not(None),
        )
        .order_by(ImportJob.created_at.desc(), ImportJob.id.desc())
    )
    if account_id is not None:
        statement = statement.where(ImportJob.account_id == account_id)
    return session.scalars(statement.limit(1)).first()


def latest_unfinished(session: Session, source: str, account_id: int) -> list[str] | None:
    """The games the last successful sync of this account left to be asked for by ID.

    None when no finished sync of the account has kept such a list yet — a job from before
    there were any — which the adapter reads as "nothing is known, ask the site".
    """
    statement = (
        select(ImportJob.unfinished)
        .where(
            ImportJob.source == Source(source),
            ImportJob.status == JobStatus.DONE,
            ImportJob.account_id == account_id,
            ImportJob.unfinished.is_not(None),
        )
        .order_by(ImportJob.created_at.desc(), ImportJob.id.desc())
    )
    remembered = session.scalars(statement.limit(1)).first()
    if remembered is None:
        return None
    return [str(game_id) for game_id in remembered if isinstance(game_id, str) and game_id]


def account_cursor(session: Session, source: str, username: str) -> str | None:
    """The cursor of the last successful sync of this username's account on this source.

    Two accounts on one site have two archives, and resuming one from the other's cursor
    would skip everything before it, so the lookup is by the account the job names — the
    whole history, not a window of recent jobs that a busy second account could push the
    answer out of. A job from before syncs named their account carries the username in its
    message instead, and is matched on that when no job names the account.
    """
    platform = accounts_service.PLATFORM_FOR_SOURCE[Source(source)]
    account = accounts_service.find_account(session, platform, username)
    if account is not None:
        cursor = latest_cursor(session, source, account.id)
        if cursor is not None:
            return cursor
    legacy = (
        select(ImportJob.cursor)
        .where(
            ImportJob.source == Source(source),
            ImportJob.status == JobStatus.DONE,
            ImportJob.cursor.is_not(None),
            ImportJob.account_id.is_(None),
            func.lower(func.trim(ImportJob.message)) == fold(username),
        )
        .order_by(ImportJob.created_at.desc(), ImportJob.id.desc())
    )
    return session.scalars(legacy.limit(1)).first()


def _stamp() -> str:
    return utcnow().isoformat()


def _job_fields(job: ImportJob) -> dict[str, Any]:
    return {"job_id": job.id, "source": str(job.source)}


def _counts(job: ImportJob) -> dict[str, int]:
    return {
        "seen": job.games_seen,
        "imported": job.games_imported,
        "skipped": job.games_skipped,
        "blocked": job.games_blocked,
        "failed": job.games_failed,
    }


def _record_failure(result: ImportResult, ref: str, error: str) -> None:
    result.failed += 1
    result.errors.append({"ref": ref, "error": error})


def _game_event(
    job: ImportJob,
    ref: str,
    status: str,
    result: ImportResult,
    *,
    game_id: int | None = None,
    error: str | None = None,
) -> dict[str, Any]:
    return {
        "event": EVENT_IMPORT_GAME,
        **_job_fields(job),
        "ref": ref,
        "status": status,
        "game_id": game_id,
        "error": error,
        "seen": result.seen,
        "imported": result.imported,
        "skipped": result.skipped,
        "blocked": result.blocked,
        "failed": result.failed,
    }


def _apply(job: ImportJob, result: ImportResult) -> None:
    job.games_seen = result.seen
    job.games_imported = result.imported
    job.games_skipped = result.skipped
    job.games_blocked = result.blocked
    job.games_failed = result.failed
    job.errors = list(result.errors)


def _emit(progress: ProgressHook | None, event: dict[str, Any]) -> None:
    """Hand one event to the subscriber. A subscriber must never be able to abort a sync."""
    if progress is None:
        return
    try:
        progress(event)
    except Exception:
        return
