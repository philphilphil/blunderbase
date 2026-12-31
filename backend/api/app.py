from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import AsyncIterator, Callable
from contextlib import AsyncExitStack, asynccontextmanager, suppress
from typing import Any

from fastapi import FastAPI
from starlette.middleware.gzip import GZipMiddleware

from backend.api.auth import install_auth
from backend.api.body_limit import install_body_limit
from backend.api.errors import install_error_handlers
from backend.api.events import EventBroker
from backend.api.readonly import install_read_only
from backend.api.routes import CORE_ROUTERS, MCP_ROUTERS, REMOTE_RUNNER_ROUTERS
from backend.api.routes.imports import wait_for_imports
from backend.api.web import install_manual, install_web
from backend.config import Settings, get_settings
from backend.db.migrate import upgrade_to_head
from backend.db.session import get_engine, get_sessionmaker
from backend.runtime import capabilities_for
from backend.services import engines as engines_service
from backend.services import explorer, import_service, maia_live, maia_model, stats
from backend.services import runners as runners_service
from backend.services.practice import PracticeBroker
from backend.services.streams import StreamBroker
from backend.workers import AnalysisWorkers, CorrespondenceSearches
from backend.workers.auto_sync import AutoSync
from backend.workers.lichess_live import LichessLive
from backend.workers.local_streams import LocalStreamBackend
from backend.workers.practice_moves import LocalMoveBackend, RemoteMoveBackend
from backend.workers.runner_gateway import RunnerGateway
from backend.workers.runner_streams import RemoteStreamBackend

TITLE = "Blunderbase"
DESCRIPTION = "A personal chess database. Every route is a thin wrapper over `backend.services`."

# How long the stat-summary folder waits between passes once it has found nothing to fold.
# It is looking for the games an account reconciliation unfolded, which is a rare event and
# not one anybody is watching a clock over, so this is long enough to cost nothing and short
# enough that the dimensions are not left scanning for an afternoon.
STAT_SUMMARY_IDLE_SECONDS = 300.0

# The same, for the explorer's book. Shorter, because unlike a reconciliation this one has
# something to do after every import and every finished run — the positions those touched
# went dirty — and the explorer is a page somebody is looking at rather than a nightly job.
BOOK_IDLE_SECONDS = 60.0

# Below this a gzip member's own header and trailer cost more than the compression saves,
# so a short body is sent as it is. Every payload worth the trade — a page of game cards, a
# stats dimension, the built JavaScript — is far above it.
GZIP_MINIMUM_SIZE = 1000

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Bring the database to head, then run the analysis workers for as long as we do.

    The queue is `AnalysisRun` rows, so nothing is lost across a restart: starting the
    workers is also what collects the runs the previous process left `running`. The runner
    gateway is the same story a connection at a time — `disconnect_all` clears the
    `connected` flags a dead process left set, before anything reads them.

    A fresh installation registers the Stockfish it finds here, once
    (`engines.register_found_stockfish`); the read-only demo owns no engine and skips it.
    """
    settings: Settings = app.state.settings
    upgrade_to_head(settings)
    logger.info("database pool ready: %s", get_engine(settings).pool.status())
    _clear_stale_connections(settings)
    capabilities = capabilities_for(settings)
    if not capabilities.read_only:
        with get_sessionmaker(settings)() as session:
            recovered = import_service.recover_interrupted_jobs(session)
        if recovered:
            logger.info("recovered %s interrupted import(s)", recovered)
        # Before the workers, so a fresh installation's first import is analysed by it. In a
        # thread because the probe starts the binary; Stockfish answers in milliseconds.
        await asyncio.to_thread(_register_found_stockfish, settings)
    if capabilities.mcp:
        _mount_mcp(app, settings)
    app.state.loop = asyncio.get_running_loop()
    events: EventBroker = app.state.events
    events.start()
    workers = AnalysisWorkers(settings=settings)
    app.state.workers = workers
    if settings.analysis_workers and not settings.demo:
        await workers.start()
    gateway = RunnerGateway(settings=settings) if capabilities.remote_runners else None
    app.state.gateway = gateway
    if gateway is not None:
        await gateway.start()
    streams = _analysis_boards(settings, workers, gateway)
    app.state.streams = streams
    await streams.start()
    practice, stop_practice = _practice(settings, workers, gateway)
    app.state.practice = practice
    # Correspondence searches draw on the workers' pool — one number of engine processes on
    # this host, whatever asked for them — and they start even when the mode is switched
    # off: a deployment that turns it off with searches in flight has rows that still have
    # to be recovered, parked and answered for. `analysis_workers` covers both sets,
    # because it is the answer to "does this process drive engines at all".
    searches = (
        CorrespondenceSearches(settings=settings, gateway=gateway, pool=workers.pool)
        if settings.analysis_workers and not capabilities.read_only and not settings.demo
        else None
    )
    app.state.searches = searches
    if searches is not None:
        await searches.start()
    # The scheduled sync is the Sync button on a clock, so it has no business in a library
    # nothing may write to. Off by default everywhere else; the import page switches it on.
    auto_sync = AutoSync(settings=settings, broker=events) if not capabilities.read_only else None
    app.state.auto_sync = auto_sync
    if auto_sync is not None:
        await auto_sync.start()
    # The live Lichess import is the same Sync button, pressed by a finished game. It idles
    # until the owner has connected Lichess and synced that account.
    lichess_live = (
        LichessLive(settings=settings, broker=events) if not capabilities.read_only else None
    )
    app.state.lichess_live = lichess_live
    if lichess_live is not None:
        await lichess_live.start()
    summaries = asyncio.create_task(_backfill_stat_summaries(settings))
    books = asyncio.create_task(_backfill_position_books(settings))
    try:
        async with AsyncExitStack() as stack:
            # The mounted transport keeps its sessions in a task group this context opens.
            # It is a route rather than a sub-application, so nothing else would ever
            # start it.
            if app.state.mcp is not None:
                await stack.enter_async_context(app.state.mcp.session_manager.run())
            yield
    finally:
        # Cancelled first, and between chunks: every chunk it has finished is committed, so
        # there is nothing here to wait for and nothing to lose by stopping now.
        summaries.cancel()
        books.cancel()
        with suppress(asyncio.CancelledError):
            await summaries
        with suppress(asyncio.CancelledError):
            await books
        # Before the manual syncs are waited for: nothing may start one now.
        if auto_sync is not None:
            await auto_sync.stop()
        app.state.auto_sync = None
        if lichess_live is not None:
            await lichess_live.stop()
        app.state.lichess_live = None
        await wait_for_imports(app.state.imports)
        # Before the streams, the gateway and the workers: a search holds a process of its
        # own and its own database thread, and both are this set's to shut down.
        if searches is not None:
            await searches.stop()
        app.state.searches = None
        # Before the gateway and the workers, in that order: an analysis board holds a slot
        # on one of them, and both have to still be there for it to give the slot back to.
        await streams.stop()
        app.state.streams = None
        stop_practice()
        app.state.practice = None
        if gateway is not None:
            await gateway.stop()
        app.state.gateway = None
        await workers.stop()
        # The warm Maia the analysis board queries is a process this one started and
        # nothing else will collect.
        await asyncio.to_thread(maia_live.shutdown)
        await asyncio.to_thread(maia_model.shutdown)
        events.stop()
        app.state.loop = None


def _register_found_stockfish(settings: Settings) -> None:
    """The first start's one look for a Stockfish, which must never stop the server starting.

    The service already turns a missing or broken binary into a log line; this is the
    backstop for anything else — a locked database, say — because an installation that
    cannot register an engine is still one the owner can register an engine in by hand.
    """
    try:
        with get_sessionmaker(settings)() as session:
            engines_service.register_found_stockfish(session)
    except Exception:
        logger.exception("could not look for a Stockfish to register")


async def _backfill_stat_summaries(settings: Settings) -> None:
    """Fold the per-game stat summaries of any game that is missing one, a chunk at a time.

    A finished run folds its own game, so on a library that has always had these columns
    this finds nothing and says nothing. What it is for is the two ways a game can be left
    unfolded: a library imported and analysed before the columns existed, and the games
    `accounts.reconcile_games` throws the folds of away when it learns whose side is whose.
    Until every game is folded the stats dimensions answer by scanning every analysed ply
    of every one of them, which is exactly what this exists to stop — so it runs on its
    own rather than waiting for the owner to find a CLI command.

    It idles rather than finishing, because the second case can happen at any time and a
    library that healed only on the next restart is not healed. Idling costs one indexed
    lookup every `IDLE_SECONDS`.

    Each chunk is one committed transaction in a thread, so it takes SQLite's single writer
    for a moment at a time and hands it back; the loop is cancelled between chunks at
    shutdown and whatever it had folded stands. Nothing here may take the server down with
    it: a library that cannot be folded is a slow one, not a broken one.
    """
    sessions = get_sessionmaker(settings)

    def fold() -> int:
        with sessions() as session:
            return stats.rebuild_stat_summaries(session)

    while True:
        started = time.monotonic()
        folded = 0
        try:
            while done := await asyncio.to_thread(fold):
                if not folded:
                    logger.info("folding the stat summaries of games that are missing one")
                folded += done
        except asyncio.CancelledError:
            if folded:
                logger.info("stat summary backfill stopped after %s game(s)", folded)
            raise
        except Exception:
            logger.exception("stat summary backfill failed after %s game(s)", folded)
        else:
            if folded:
                logger.info(
                    "stat summaries folded for %s game(s) in %.1fs",
                    folded,
                    time.monotonic() - started,
                )
        await asyncio.sleep(STAT_SUMMARY_IDLE_SECONDS)


async def _backfill_position_books(settings: Settings) -> None:
    """Settle the positions the explorer's book does not describe yet, a chunk at a time.

    Unlike the stat summaries, nothing folds a position on its own: an import, a finished
    run, a reconciliation and a delete all mark positions dirty and leave the folding here,
    because one game's positions are shared with every other game that reached them and a
    run cannot afford to refold a thousand of them inside its commit.

    So this idles rather than finishing, and on a busy library it finds work most times it
    wakes. Each chunk is one committed transaction in a thread, so it takes SQLite's single
    writer for a moment at a time and hands it back; the loop is cancelled between chunks at
    shutdown and whatever it settled stands. A position it has not reached folds live, so
    nothing here may take the server down with it — a book that cannot be built is a slow
    explorer, not a broken one.
    """
    sessions = get_sessionmaker(settings)

    def settle() -> int:
        with sessions() as session:
            return explorer.rebuild_position_books(session)

    while True:
        started = time.monotonic()
        settled = 0
        try:
            while done := await asyncio.to_thread(settle):
                if not settled:
                    logger.info("building the explorer book of positions that are missing one")
                settled += done
        except asyncio.CancelledError:
            if settled:
                logger.info("explorer book backfill stopped after %s position(s)", settled)
            raise
        except Exception:
            logger.exception("explorer book backfill failed after %s position(s)", settled)
        else:
            if settled:
                logger.info(
                    "explorer book settled for %s position(s) in %.1fs",
                    settled,
                    time.monotonic() - started,
                )
        await asyncio.sleep(BOOK_IDLE_SECONDS)


def _analysis_boards(
    settings: Settings, workers: AnalysisWorkers, gateway: RunnerGateway | None
) -> StreamBroker:
    """The infinite-analysis broker, wired to both hosts it can serve a board on.

    The local backend shares the workers' engine pool on purpose: an infinite search and a
    queue pass are the same machine's cores, and `analysis_concurrency` is where that is
    counted. The remote one plugs into the gateway's handler seam and is what makes a
    board on a runner indistinguishable from one here.
    """
    broker = StreamBroker(settings=settings)
    broker.register_backend(
        LocalStreamBackend.name, LocalStreamBackend(broker, pool=workers.pool, settings=settings)
    )
    if gateway is not None:
        remote = RemoteStreamBackend(gateway, broker, settings=settings)
        remote.install()
        broker.register_backend(RemoteStreamBackend.name, remote)
    return broker


def _practice(
    settings: Settings, workers: AnalysisWorkers, gateway: RunnerGateway | None
) -> tuple[PracticeBroker, Callable[[], None]]:
    """The practice broker, on the same two hosts an analysis board is served on.

    The local backend shares the workers' pool for the reason the board does: a practice
    reply is a search on this machine's cores, and `analysis_concurrency` counts them.
    Returns the broker and the way to stop listening to the gateway.
    """
    broker = PracticeBroker(settings=settings)
    broker.register_backend(LocalMoveBackend.name, LocalMoveBackend(workers.pool))
    if gateway is None:
        return broker, _nothing
    remote = RemoteMoveBackend(gateway)
    broker.register_backend(RemoteMoveBackend.name, remote)
    return broker, remote.install()


def _nothing() -> None:
    return None


def _clear_stale_connections(settings: Settings) -> None:
    """Nobody is dialled in yet, whatever the last process left the rows saying."""
    with get_sessionmaker(settings)() as session:
        cleared = runners_service.disconnect_all(session)
    if cleared:
        logger.info("cleared %s runner connection(s) a previous process left set", cleared)


def _mount_mcp(app: FastAPI, settings: Settings) -> None:
    """Serve `/mcp` for as long as we serve anything, key or no key, password or none yet.

    The route and its session task group are opened before setup. Without a minted key
    the guard refuses every caller. Keys created later on Assistant work
    immediately. Mounting on demand is not an option: only the lifespan can open the
    session manager's task group, and it runs exactly once.

    Which is why this is the only place that mounts, key or no key. A transport built in
    `create_app` would be one whose sessions nothing ever runs.
    """
    from backend.mcp.http import mount_http_app

    app.state.mcp = mount_http_app(app, settings)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title=TITLE, description=DESCRIPTION, lifespan=lifespan)
    app.state.settings = settings
    app.state.events = EventBroker()
    # Syncs run in worker threads under their own transaction; the tasks are held here so
    # nothing collects them mid-flight and shutdown can wait on them.
    imports: set[asyncio.Task[Any]] = set()
    app.state.imports = imports
    app.state.workers = None
    app.state.gateway = None
    app.state.streams = None
    app.state.practice = None
    app.state.searches = None
    app.state.auto_sync = None
    app.state.lichess_live = None
    app.state.loop = None
    app.state.mcp = None

    install_error_handlers(app)
    capabilities = capabilities_for(settings)
    routers = list(CORE_ROUTERS)
    if capabilities.remote_runners:
        routers.extend(REMOTE_RUNNER_ROUTERS)
    if capabilities.mcp:
        routers.extend(MCP_ROUTERS)
    for router in routers:
        app.include_router(router)

    @app.get("/health", tags=["meta"])
    async def health() -> dict[str, str]:
        """Whether this process is answering, and nothing more.

        `async` on purpose, and touching neither the database nor a service: a `def` route
        is run in Starlette's threadpool, so the container's healthcheck would queue behind
        whatever has filled it — a backfill's worth of analysis requests, say — and time
        out while the process was perfectly alive. Answered on the event loop it cannot be
        starved by work in the pool, which is the one thing a healthcheck must not be.
        """
        return {"status": "ok"}

    # `/mcp` is mounted by the lifespan rather than here — see `_mount_mcp`.

    # Added before the web app so the page and its assets are answered in front of the
    # guard — the UI has to load in order to show the login screen — and so the `/api`
    # prefix has already been stripped from the paths the guard matches.
    install_auth(app, settings)
    # The demo's second rule, in the same position for the same reason: it sees the bare
    # paths, and it answers before a handler could have touched anything.
    if capabilities.read_only:
        install_read_only(app)
    # In front of both, and for the paths they let a stranger through on.
    install_body_limit(app, demo=settings.demo)
    # The manual is a mounted route rather than middleware, and independent of whether the
    # page was built: in development the Vite dev server proxies `/manual` here.
    app.state.manual = install_manual(app, settings.manual_dir)
    app.state.web = install_web(
        app, settings.web_dist, isolate=settings.cross_origin_isolation
    )
    # Added last so it runs first, outside the page and the guard both: everything this
    # process sends leaves compressed, the API's JSON and the build's assets alike.
    #
    # It is a pool fix as much as a bandwidth one. A handler's Session is released by the
    # dependency teardown, which FastAPI runs only once the response has been written out,
    # so a payload that takes seconds to reach a browser on the other side of a network is
    # a pooled connection held for those seconds. These payloads compress about tenfold and
    # the hold shrinks with them, which is what stops a batch of analysis requests draining
    # the pool while the answers are still in flight.
    #
    # `text/event-stream` is in Starlette's own exclusion list and a non-HTTP scope is
    # passed straight through, so neither the MCP transport's streams nor the `/events`
    # socket are buffered by this.
    app.add_middleware(GZipMiddleware, minimum_size=GZIP_MINIMUM_SIZE)
    return app


app = create_app()
