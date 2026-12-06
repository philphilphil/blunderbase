"""Correspondence searches on this host: one asyncio task per engine on a position.

A second owner of the machinery `workers/local_streams.py` drives, with different rules.
An analysis board is one search per surface, replaced on the next click and reaped when
nobody is looking; a correspondence search is one engine on one node for three days with
nobody looking at all, and the broker's policies are exactly wrong for it. So this set
drives the engines itself and the stream broker is left alone — but the *pool* is the one
the analysis workers and the boards use, because an engine process is an engine process
whatever asked for it, and the machine has one number of them.

**It reacts to events, not to a queue.** `services/correspondence.py` writes the row and
emits `correspondence.search` on every transition; this subscribes to that hub and acts on
what arrives. The alternative — polling the table — would need a second source of truth
about which rows this process is already running, a poll interval to argue about, and a
lag between pressing Pause and the engine stopping. The rows are still the durable state:
nothing here is lost across a restart, because `recover_at_boot` reads them back.

**A slot is one of the machine's engine slots, and the pool is where a warm process
lives.** Every search holds one of the shared pool's permits from start to pause — the same
permits the analysis runs and the analysis boards take, capped by **Queue
processes** on the Machines page. There used to be a second cap, `correspondence_slots`,
with a pool and a semaphore of its own, so that a days-long search could never take a slot
the import pass was counting on; it went because a search *is* visible — on the page, in
the capacity strip, on the Machines card — and one number an owner can see beats two they
have to add. A search holding a slot means the queue waits; that is what the owner asked
for. A fresh search takes its process from the pool (so the next search on the same engine
starts with a hash full of relevant entries), a paused one takes its process *out* of the
pool — the pool's idle reaper would otherwise quit the very thing a pause exists to keep —
and a resumed one drives that kept process while holding a permit and no pooled process
(`EnginePool.reserve`), so it still counts.

**Two destinations for a snapshot, at two rates.** Every picture the driver throttles out
goes to `/events` as `correspondence.snapshot` — the live pane, never written to the
database — and a checkpoint goes to `services.correspondence.checkpoint` on one dedicated
database thread when the depth has gone up or a minute has passed, whichever comes first.
A search at depth 48 therefore writes a row every few minutes and holds SQLite's writer for
milliseconds at a time.

**Limits are a watchdog on the snapshot**, not a UCI `go depth`: depth, nodes or seconds
reached means stop, a final checkpoint, `done`, and the slot back. One driver for every
case, and a limit that is checked where the numbers already are.

**A search on a runner's engine is the same search over a socket.** It goes out as a
`stream_open` on that runner's link with `corr:<search id>` as its session id, holds one
of the *runner's* slots — never one of this host's, and never by preempting a queue run,
which is what `reserve_slot(preempt=False)` is for — and its snapshots come back through
the gateway's handler seam into the same `_on_snapshot` the local searches use, so the
checkpoints, the limits and the live pane cannot tell the two apart. Pause is a
`stream_pause` on a runner that announced it can park a process, and a `stream_close`
with a cold resume on one that cannot. A runner that drops off leaves the row `running`
and the search waiting here for its link; the reconnect opens it again, cold, from the
last checkpoint. The analysis-board broker is not involved: this worker is the second
owner of the stream frames, keyed on its own session ids.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from functools import partial
from typing import TYPE_CHECKING, Any, TypeVar

from sqlalchemy.orm import Session, sessionmaker

from backend.config import Settings, get_settings
from backend.db.enums import SearchKind, SearchStatus
from backend.db.session import database_backpressure, get_sessionmaker
from backend.runners import protocol
from backend.services import app_settings as app_settings_service
from backend.services import correspondence as correspondence_service
from backend.services import events as events_service
from backend.services import runners as runners_service

if TYPE_CHECKING:  # pragma: no cover - typing only
    from collections.abc import Mapping

    from backend.adapters.infinite import Snapshot
    from backend.adapters.pool import Adapter, EnginePool
    from backend.workers.runner_gateway import RunnerGateway, RunnerState

logger = logging.getLogger(__name__)

# One database thread, for `workers/analysis_queue.py`'s reason: SQLite has one writer, so
# more threads add connection pressure rather than write throughput, and checkpoints are
# short transactions that must never queue behind each other.
DB_THREADS = 1
# How long a checkpoint waits for the depth to rise before writing anyway. A search that
# has been on depth 47 for twenty minutes is still learning — more nodes, a better line —
# and a restart that lost all of it would have lost the afternoon.
CHECKPOINT_SECONDS = 60.0
# How long `stop()` gives a search to notice and let go of its slot before it is cancelled.
# An engine answers `stop` in milliseconds; one that has not in this long never will.
STOP_GRACE_SECONDS = 10.0
# How long a process being quit is given before it is left to the garbage collector. Same
# budget the pool gives one of its own.
CLOSE_TIMEOUT = 5.0
# SQLite's one writer is backpressure rather than a failure, so a transaction that finds it
# busy sleeps outside the database thread and tries again, backing off to this ceiling.
DB_RETRY_INITIAL_SECONDS = 0.05
DB_RETRY_MAX_SECONDS = 1.0
# How long a search waiting for a runner's slot sleeps between looks when no runner event
# wakes it. The events are what make it prompt; this is the backstop for a missed one.
RUNNER_WAIT_SECONDS = 5.0
# The session id a search travels under on a runner's link, apart from the analysis
# boards' ids so neither owner ever mistakes the other's frame for its own.
SESSION_PREFIX = "corr:"
# Why a stream ended, as the runner and the gateway say it (`protocol.STREAM_REASONS`).
REASON_RUNNER_GONE = "runner_gone"

# The statuses that mean a search is over, as they arrive on the event — spelled once so
# the worker and the service cannot come to disagree about which those are.
_TERMINAL = {member.value for member in correspondence_service.TERMINAL_SEARCH_STATES}
# The runner events a search on a runner is waiting to hear.
_RUNNER_EVENTS = {
    runners_service.EVENT_RUNNER_CONNECTED,
    runners_service.EVENT_RUNNER_UPDATED,
    runners_service.EVENT_RUNNER_DISCONNECTED,
}

T = TypeVar("T")


@dataclass(slots=True)
class _Run:
    """One search this process is executing, and everything its two threads share.

    Read and written on the event loop only. The engine thread reaches it through
    `call_soon_threadsafe`, which is what makes the plain attributes safe.
    """

    search_id: int
    context: dict[str, Any] | None = None
    task: asyncio.Task[None] | None = None
    stop: threading.Event | None = None
    # Inside one of this machine's engine slots. A run out on a runner never is, and a local
    # one is not until the pool lets it in, so this and not `_runs` is what a slot count reads.
    slotted: bool = False
    # Asked for by the owner: park the process and give the slot back.
    pausing: bool = False
    # Asked for by the owner (or by shutdown): the search is over.
    closing: bool = False
    # Reached its own limit, which is a `done` rather than a `stopped`.
    limit_hit: bool = False
    seq: int = 0
    started: float = 0.0
    last_depth: int = 0
    last_checkpoint: float = 0.0
    # How much of this stretch's clock the eval row has already been credited with, so a
    # checkpoint adds the time since the last one rather than the time since `go`.
    credited_ms: int = 0
    checkpointing: bool = False
    # The picture waiting to be written, if one arrived while a write was in flight.
    pending: dict[str, Any] | None = None
    # A resume that arrived while this stretch was stopping: the row is queued again, so a
    # new task has to be started once this one is out of the way.
    relaunch: bool = False
    frame: dict[str, Any] | None = None
    snapshot: dict[str, Any] | None = None
    # A process this run owns outright — one it took back out of the parked dictionary and
    # has neither parked again nor closed. Whatever happens to the task, this is quit.
    held: Adapter | None = None
    error: str | None = None
    stderr: str | None = None
    background: set[asyncio.Task[Any]] = field(default_factory=set)
    # The remote half: which runner, under which session id, and what its link has said.
    # `signal` is what the task sleeps on — a frame, a runner event or an owner's verb
    # sets it — and `outcome` is what the last stretch ended in: `paused`, `closed`, or
    # `lost` (the link went, and the search waits for it to come back).
    runner_id: int | None = None
    session: str | None = None
    signal: asyncio.Event | None = None
    outcome: str | None = None
    # A frame is out on the runner for this stretch: a pause or a stop has to be sent.
    open: bool = False
    # What the runner answered a pause with: whether it kept the process.
    paused_warm: bool = False
    ended_error: str | None = None


@dataclass(slots=True)
class _RemoteHold:
    """A search parked warm on a runner: the process is over there, under this session."""

    runner_id: int
    session: str


class CorrespondenceSearches:
    """The searches running on this host: a task each, inside one pool and one cap."""

    def __init__(
        self,
        *,
        settings: Settings | None = None,
        sessions: sessionmaker[Session] | None = None,
        pool: EnginePool | None = None,
        owns_pool: bool | None = None,
        stop_grace: float = STOP_GRACE_SECONDS,
        checkpoint_seconds: float = CHECKPOINT_SECONDS,
        gateway: RunnerGateway | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.stop_grace = stop_grace
        self.checkpoint_seconds = checkpoint_seconds
        self.gateway = gateway
        self._sessions = sessions
        # The app hands in the analysis workers' pool, so searches, passes and boards stand
        # in one line, and that pool is the workers' to close. A set built without one
        # (tests, a headless process) makes its own, sized by the same setting, at `start()`
        # and closes it at `stop()`; `owns_pool` says so explicitly for a set handed a pool
        # nobody else will close.
        self._pool = pool
        self._owns_pool = pool is None if owns_pool is None else owns_pool
        self._runs: dict[int, _Run] = {}
        # The processes of paused searches: warm, holding their hash, outside the pool and
        # outside the cap. Nothing but a resume, a stop or this process ending touches one.
        self._parked: dict[int, Adapter] = {}
        # The searches out on runners, by session id, and the ones parked warm over there.
        self._remote: dict[str, _Run] = {}
        self._remote_parked: dict[int, _RemoteHold] = {}
        self._cancel_handlers: list[Callable[[], None]] = []
        self._db_executor: ThreadPoolExecutor | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._cancel_events: Callable[[], None] | None = None
        self._closing = False
        self._background: set[asyncio.Task[Any]] = set()

    # --- lifecycle --------------------------------------------------------

    @property
    def running(self) -> bool:
        return self._db_executor is not None

    @property
    def slots(self) -> int:
        """The machine's engine slots — the shared pool's cap, which searches draw on like
        everything else. Moves when **Queue processes** is saved, since the pool is resized."""
        return self.pool.concurrency if self._pool is not None else 1

    @property
    def busy(self) -> int:
        """The searches holding one of this machine's engine slots right now."""
        return sum(1 for run in self._runs.values() if run.slotted)

    @property
    def parked(self) -> int:
        return len(self._parked)

    async def start(self) -> None:
        """Take the rows back from the process that died, then start listening."""
        if self._db_executor is not None:
            return
        self._closing = False
        self._loop = asyncio.get_running_loop()
        self._db_executor = ThreadPoolExecutor(
            max_workers=DB_THREADS, thread_name_prefix="correspondence-db"
        )
        try:
            if self._pool is None:
                from backend.adapters.pool import EnginePool

                self._pool = EnginePool(concurrency=await self._db(self._read_concurrency))
            # Subscribed before the recovery, so a row it queues is launched by its own
            # event; the explicit launch below is what makes that not a requirement.
            self._cancel_events = events_service.subscribe(self._on_event)
            if self.gateway is not None:
                register = self.gateway.register_handler
                self._cancel_handlers = [
                    register(protocol.STREAM_STARTED, self._on_started),
                    register(protocol.STREAM_SNAPSHOT, self._on_remote_snapshot),
                    register(protocol.STREAM_PAUSED, self._on_paused),
                    register(protocol.STREAM_CLOSED, self._on_closed),
                ]
            correspondence_service.register_snapshots(self.snapshots)
            correspondence_service.register_capacity(self.capacity)
            recovered = await self._service(correspondence_service.recover_at_boot)
        except BaseException:
            await self.stop()
            raise
        logger.info(
            "correspondence: searches share this host's %s engine slot(s) with the queue",
            self.slots,
        )
        for search_id in recovered["relaunch"]:
            self._launch(int(search_id))

    async def stop(self) -> None:
        """Ask every search to let go, then quit what is left — parked processes included."""
        self._closing = True
        cancel, self._cancel_events = self._cancel_events, None
        if cancel is not None:
            cancel()
        for cancel_handler in self._cancel_handlers:
            cancel_handler()
        self._cancel_handlers = []
        correspondence_service.clear_snapshots()
        correspondence_service.clear_capacity()

        runs = list(self._runs.values())
        for run in runs:
            run.closing = True
            if run.stop is not None:
                run.stop.set()
            if run.signal is not None:
                run.signal.set()
        tasks = [run.task for run in runs if run.task is not None]
        if tasks:
            _done, pending = await asyncio.wait(tasks, timeout=self.stop_grace)
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
        if self._background:
            await asyncio.gather(*list(self._background), return_exceptions=True)
        self._runs.clear()
        # A process parked on a runner is that runner's to keep or drop: the link goes down
        # with this process, and the runner quits what it held when the link goes.
        self._remote.clear()
        self._remote_parked.clear()

        for search_id in list(self._parked):
            await self._quit_parked(search_id)
        if self._owns_pool and self._pool is not None:
            await self._pool.close()
            self._pool = None
        executor, self._db_executor = self._db_executor, None
        if executor is not None:
            executor.shutdown(wait=False, cancel_futures=True)
        self._loop = None

    async def __aenter__(self) -> CorrespondenceSearches:
        await self.start()
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.stop()

    async def wait_idle(self, timeout: float = 30.0) -> bool:
        """Block until no search is executing here. For tests and a headless shutdown."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while loop.time() < deadline:
            if not self._runs:
                return True
            await asyncio.sleep(0.01)
        return False

    def snapshots(self) -> dict[int, dict[str, Any]]:
        """The last picture of every search running here, for `list_searches` to merge."""
        return {
            search_id: run.snapshot
            for search_id, run in self._runs.items()
            if run.snapshot is not None
        }

    def capacity(self) -> dict[str, Any]:
        """What this machine is sized to and what is in it, for `status` to print.

        `slots` is the shared pool's cap as it stands — resized live when **Queue processes**
        is saved — `in_use` the searches holding one of them here, `busy` everything holding
        one (passes, boards and searches together), so the strip can say that the queue, and
        not another search, is what a waiting search is behind.
        """
        pool = self._pool
        return {
            "slots": self.slots,
            "in_use": self.busy,
            "busy": pool.active if pool is not None else self.busy,
            "parked": len(self._parked),
        }

    @property
    def pool(self) -> EnginePool:
        """The machine's warm processes — the analysis workers' pool, handed in by the app.

        Shared on purpose: a search is one more engine on this host, and the owner sees it
        as one of the same slots the analysis pass uses. A set built without one is given its
        own at `start()`, sized by the same setting.
        """
        if self._pool is None:  # pragma: no cover - `start()` always makes one
            from backend.adapters.pool import EnginePool

            self._pool = EnginePool(concurrency=1)
        return self._pool

    @property
    def sessions(self) -> sessionmaker[Session]:
        if self._sessions is None:
            self._sessions = get_sessionmaker(self.settings)
        return self._sessions

    # --- reacting ---------------------------------------------------------

    def _on_event(self, event: dict[str, Any]) -> None:
        """One `correspondence.search` event, from whichever thread wrote the row — or a
        runner coming or going, which the searches on it are waiting to hear."""
        name = event.get("event")
        if name in _RUNNER_EVENTS:
            loop = self._loop
            runner_id = event.get("runner_id")
            if loop is None or loop.is_closed() or not isinstance(runner_id, int):
                return
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(self._runner_event, str(name), runner_id)
            return
        if name != correspondence_service.EVENT_SEARCH:
            return
        if event.get("kind") not in (None, SearchKind.SEARCH.value):
            # A `task`: an `AnalysisRun` in the ordinary queue, which the analysis workers
            # and the runners serve. It travels on the same event because the tree draws
            # both from it, and this pool has nothing to do with it. None is a row from
            # before the kind was carried, which could only ever be a search.
            return
        loop = self._loop
        search_id = event.get("search_id")
        if loop is None or loop.is_closed() or not isinstance(search_id, int):
            return
        status = str(event.get("status") or "")
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(self._react, search_id, status)

    def _react(self, search_id: int, status: str) -> None:
        """Make this process agree with the row.

        Idempotent, because the worker's own writes come back through here too: launching a
        search that is already running, pausing one that is already stopping and quitting a
        process that is already gone are all no-ops.
        """
        if self._closing:
            return
        run = self._runs.get(search_id)
        if status == SearchStatus.QUEUED.value:
            if run is not None:
                # A resume that landed while the last stretch was still letting go of its
                # slot: that task is the only one that can start the next stretch, because
                # `_launch` refuses an id that is still in `_runs`. Marked here rather than
                # read back in `_park`, whose answer is a picture from before this event.
                run.relaunch = True
            else:
                self._launch(search_id)
        elif status == SearchStatus.PAUSED.value:
            if run is not None:
                run.pausing = True
                if run.stop is not None:
                    run.stop.set()
                if run.session is not None:
                    self._spawn(self._remote_pause(run))
        elif status in _TERMINAL:
            if run is not None:
                run.closing = True
                run.relaunch = False
                if run.stop is not None:
                    run.stop.set()
                if run.session is not None:
                    self._spawn(self._remote_close(run))
            # Not an `elif`: a run that has already parked its process is still in `_runs`
            # until its task's `finally`, and in that window the process it left behind is
            # nobody's to quit but this — a stop would otherwise leave it holding its hash
            # for the life of the server, with the capacity strip saying nothing is parked.
            if search_id in self._parked:
                self._spawn(self._quit_parked(search_id))
            if search_id in self._remote_parked:
                self._spawn(self._quit_remote_parked(search_id))

    def _launch(self, search_id: int) -> None:
        if self._closing or search_id in self._runs:
            return
        run = _Run(search_id=search_id)
        self._runs[search_id] = run
        run.task = asyncio.create_task(self._serve(run), name=f"correspondence-search-{search_id}")

    # --- one search -------------------------------------------------------

    async def _serve(self, run: _Run) -> None:
        """Hold a slot and drive one engine, until it is paused, stopped or done."""
        search_id = run.search_id
        # Out of the parked dictionary and into this run's hands the moment it is taken:
        # every way out of here below either hands the process to somebody else — the pool,
        # the parked dictionary — or leaves it here for `finally` to quit. A process that
        # was neither would be memory nothing accounts for and nothing ever frees.
        adapter = self._parked.pop(search_id, None)
        run.held = adapter
        try:
            try:
                context = await self._service(correspondence_service.search_context, search_id)
            except Exception as exc:
                await self._fail(run, _message(exc))
                return
            if context is None:
                # Stopped, or already running: the row moved on while this was starting.
                # The process goes back only if the row is one a resume would still want;
                # a row that went terminal in that window has already been told its memory
                # is free, so `finally` quits the process rather than parking it again.
                state = await self._service(correspondence_service.search_state, search_id)
                if adapter is not None and state == SearchStatus.PAUSED.value:
                    self._parked[search_id] = adapter
                    run.held = None
                return
            run.context = context
            if context.get("runner_id") is not None:
                # On somebody else's machine: no local slot, no process of ours.
                await self._serve_remote(run)
                return

            # One of the machine's engine slots, the same line the queue stands in. A run
            # that kept its process from a park owes the count and nothing else
            # (`reserve`); a fresh one takes a warm process with the slot (`acquire`).
            slot = (
                self.pool.reserve()
                if adapter is not None
                else self.pool.acquire(context["spec"])
            )
            async with slot as pooled_engine:
                run.slotted = True
                if run.closing:
                    # Stopped while it was queueing: `finally` quits whatever it took.
                    return
                if run.pausing:
                    # Paused while it was queueing for a slot: it never searched, so there
                    # is nothing to flush and nothing to say but that it is parked. A pooled
                    # process it may have started goes back warm on the way out.
                    await self._park(run, adapter, pooled=False)
                    return
                if adapter is not None:
                    await self._drive(run, adapter, pooled=False)
                elif pooled_engine is not None:
                    await self._drive(run, pooled_engine, pooled=True)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            await self._fail(run, run.error or _message(exc), run.stderr)
        finally:
            if run.background:
                await asyncio.gather(*list(run.background), return_exceptions=True)
            held, run.held = run.held, None
            if held is not None:
                # Whatever ended this task — a stop, a failure, a cancelled shutdown —
                # a process nobody else owns must not outlive it. Spawned rather than
                # awaited because a `finally` reached through cancellation cannot wait.
                self._spawn(self._close(held))
            self._runs.pop(search_id, None)
            if run.relaunch and not self._closing:
                self._launch(search_id)

    async def _drive(self, run: _Run, adapter: Adapter, *, pooled: bool) -> None:
        """One stretch of searching on one process, and what is done with it afterwards."""
        from backend.adapters.infinite import InfiniteSearch
        from backend.services.explorer import read_fen

        context = run.context or {}
        loop = asyncio.get_running_loop()
        # A pooled process is the pool's to dispose of; one that came back from a park is
        # this run's, until it is parked again or quit.
        run.held = None if pooled else adapter
        # Before the row says `running`, and re-armed after: a pause that arrives in the
        # moment between the two would otherwise be a stop event nobody holds — the flag
        # set on a run whose event did not exist yet, and an engine that then searches on
        # with nothing able to stop it.
        run.stop = threading.Event()
        await self._service(correspondence_service.mark_running, run.search_id)
        if run.pausing or run.closing:
            run.stop.set()
        run.started = time.monotonic()
        run.last_checkpoint = run.started
        run.credited_ms = 0
        driver = InfiniteSearch(adapter, interval=self.settings.stream_snapshot_interval)

        def emit(snapshot: Snapshot) -> None:
            # On the engine thread: everything this worker does with a picture belongs to
            # the loop, so nothing but the handover happens here.
            loop.call_soon_threadsafe(self._on_snapshot, run, snapshot.as_dict())

        try:
            await asyncio.to_thread(
                driver.run,
                read_fen(context["fen"]),
                multipv=context["multipv"],
                root_moves=context["root_moves"],
                on_snapshot=emit,
                stop=run.stop,
            )
        except Exception as exc:
            run.error = _message(exc)
            run.stderr = _stderr_of(adapter)
            # Out through `pool.acquire`, which drops the process: an engine that failed
            # once is not one to hand to the next search. A process this run owns is quit
            # by `_serve`'s `finally`, which holds it either way.
            raise

        await self._flush(run)
        if self._closing:
            # The process is going down, not the search. The row is left exactly as the
            # owner left it — `running`, or `paused` if a pause was in flight — because
            # `stop()` sets `closing` on every run to make the engines let go, and a
            # `stopped` written from that would be a search `recover_at_boot` never starts
            # again: a plain restart would quietly end every search on the machine.
            return
        if run.pausing and not run.closing:
            await self._park(run, adapter, pooled=pooled)
            return
        if not pooled:
            # Resumed from a park and now over: this process is nobody's, so it is quit
            # here. A pooled one goes back warm instead, which is the win a sibling
            # position's search collects for free.
            run.held = None
            await self._close(adapter)
        await self._service(
            correspondence_service.mark_finished,
            run.search_id,
            status=SearchStatus.STOPPED if run.closing else SearchStatus.DONE,
        )

    async def _park(self, run: _Run, adapter: Adapter | None, *, pooled: bool) -> None:
        """Give the slot back and keep the process, hash and all."""
        if adapter is not None:
            if pooled:
                # Out of the pool, or its reaper would quit the one thing a pause keeps.
                self.pool.detach(adapter)
            self._parked[run.search_id] = adapter
            run.held = None
        answer = await self._service(
            correspondence_service.mark_parked, run.search_id, warm=adapter is not None
        )
        # Resumed while the engine was stopping: the row never went paused, and this task
        # is the only one that can start the next stretch — `_launch` refuses while it runs.
        # Only ever set, never cleared: a resume that lands after the commit inside
        # `mark_parked` is invisible to this answer and arrives as a `queued` event, which
        # sets the same flag; clearing it here would lose whichever of the two got there
        # first and leave the row queued with nothing in this process to start it.
        if bool(answer) and answer.get("status") == SearchStatus.QUEUED.value:
            run.relaunch = True

    async def _quit_parked(self, search_id: int) -> None:
        adapter = self._parked.pop(search_id, None)
        if adapter is not None:
            await self._close(adapter)

    async def _close(self, adapter: Adapter) -> None:
        with contextlib.suppress(Exception, TimeoutError):
            await asyncio.wait_for(asyncio.to_thread(adapter.close), CLOSE_TIMEOUT)

    async def _fail(self, run: _Run, error: str, stderr: str | None = None) -> None:
        logger.info("correspondence search %s failed: %s", run.search_id, error)
        with contextlib.suppress(Exception):
            await self._service(
                correspondence_service.mark_finished,
                run.search_id,
                status=SearchStatus.FAILED,
                error=error,
                stderr=stderr,
            )

    # --- on a runner ------------------------------------------------------

    async def _serve_remote(self, run: _Run) -> None:
        """One search on a runner's engine: open it over the link, follow what the link
        says, and wait the link out when it goes.

        Each pass of the loop is one stretch on the runner. It ends `paused` (the owner's
        pause, answered by the runner), `closed` (the owner's stop, the search's own limit,
        or the engine failing over there), or `lost` (the link went) — and only the last
        comes back round, to wait for the runner and open the search again from its last
        checkpoint.
        """
        context = run.context or {}
        search_id = run.search_id
        runner_id = int(context["runner_id"])
        session = f"{SESSION_PREFIX}{search_id}"
        run.runner_id = runner_id
        run.session = session
        run.signal = asyncio.Event()
        self._remote[session] = run
        gateway = self.gateway
        try:
            if gateway is None:
                await self._fail(run, "this process has no runner gateway to reach the engine with")
                return
            while not self._closing:
                if run.closing:
                    await self._service(
                        correspondence_service.mark_finished,
                        search_id,
                        status=SearchStatus.STOPPED,
                    )
                    return
                if run.pausing:
                    # Paused before anything was sent: nothing to park over there.
                    await self._park_remote(run, warm=False)
                    return
                state = await self._await_runner(run, runner_id)
                if state is None:
                    continue
                root_moves = context.get("root_moves")
                if root_moves and protocol.FEATURE_ROOT_MOVES not in state.features:
                    gateway.release_slot(runner_id, session)
                    await self._fail(
                        run,
                        f"runner {state.name!r} is too old to search a shortlist of moves; "
                        f"update the runner, or search the whole position",
                    )
                    return
                hold = self._remote_parked.pop(search_id, None)
                warm = hold is not None and hold.runner_id == runner_id
                frame = (
                    protocol.stream_resume(
                        session_id=session,
                        fen=context["fen"],
                        multipv=context["multipv"],
                        root_moves=root_moves,
                    )
                    if warm
                    else protocol.stream_open(
                        session_id=session,
                        engine=str(context.get("engine_name") or ""),
                        fen=context["fen"],
                        multipv=context["multipv"],
                        interval_ms=max(1, int(self.settings.stream_snapshot_interval * 1000)),
                        root_moves=root_moves,
                    )
                )
                run.outcome = None
                run.paused_warm = False
                run.ended_error = None
                run.signal.clear()
                run.started = time.monotonic()
                run.last_checkpoint = run.started
                run.credited_ms = 0
                run.open = True
                if not await gateway.send(runner_id, frame):
                    run.open = False
                    gateway.release_slot(runner_id, session)
                    continue
                outcome = await self._remote_wait(run)
                run.open = False
                gateway.release_slot(runner_id, session)
                if self._closing:
                    # The process is going down, not the search: the row is left as the
                    # owner left it, for `recover_at_boot` — the same rule as a local one.
                    await self._flush(run)
                    return
                if outcome == "paused":
                    await self._flush(run)
                    if run.paused_warm and not run.closing:
                        self._remote_parked[search_id] = _RemoteHold(runner_id, session)
                    await self._park_remote(run, warm=run.paused_warm and not run.closing)
                    return
                if outcome == "closed":
                    await self._flush(run)
                    if run.ended_error and not run.closing and not run.limit_hit:
                        await self._fail(run, run.ended_error)
                        return
                    await self._service(
                        correspondence_service.mark_finished,
                        search_id,
                        status=SearchStatus.STOPPED if run.closing else SearchStatus.DONE,
                    )
                    return
                # `lost`: the link went. The row stays `running` and the page says "waiting
                # for host"; the loop waits for the runner and opens the search again cold —
                # the process over there died with the link, so there is nothing to resume.
                await self._flush(run)
                self._remote_parked.pop(search_id, None)
        finally:
            self._remote.pop(session, None)

    async def _await_runner(self, run: _Run, runner_id: int) -> RunnerState | None:
        """Sleep until the runner is attached and has a slot to give, and take it.

        Wakes on every runner event and on the owner's verbs; None means the owner spoke
        (pause, stop) rather than the runner, and the caller looks at the flags. A free
        slot is taken without preempting: nobody is waiting at this search, and a run
        on that machine is not this search's to take away.
        """
        gateway = self.gateway
        signal = run.signal
        if gateway is None or signal is None:  # pragma: no cover - set by the caller
            return None
        while not self._closing and not run.closing and not run.pausing:
            state = gateway.state(runner_id)
            if (
                state is not None
                and state.ready
                and gateway.reserve_slot(runner_id, run.session or "", preempt=False)
            ):
                return state
            signal.clear()
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(signal.wait(), RUNNER_WAIT_SECONDS)
        return None

    async def _remote_wait(self, run: _Run) -> str:
        """Until the link says how this stretch ended, or stops answering a verb.

        An owner's pause or stop has been sent down the link and is answered by a frame;
        one that is not answered within the stop grace is taken as `closed` — the same
        budget a local engine gets to answer `stop`, and a runner that has gone quiet in
        that long is one whose link is about to be dropped anyway.
        """
        signal = run.signal
        if signal is None:  # pragma: no cover - set by the caller
            return "lost"
        while True:
            budget = self.stop_grace if (run.closing or run.pausing or self._closing) else None
            try:
                await asyncio.wait_for(signal.wait(), budget)
            except TimeoutError:
                return "lost" if self._closing else "closed"
            signal.clear()
            if run.outcome is not None:
                return run.outcome
            if self._closing:
                return "lost"

    async def _park_remote(self, run: _Run, *, warm: bool) -> None:
        answer = await self._service(
            correspondence_service.mark_parked, run.search_id, warm=warm
        )
        if bool(answer) and answer.get("status") == SearchStatus.QUEUED.value:
            run.relaunch = True

    async def _remote_pause(self, run: _Run) -> None:
        """The owner pressed Pause on a search that is out on a runner."""
        gateway = self.gateway
        if gateway is None or run.session is None or run.runner_id is None:
            return
        if not run.open:
            # Waiting for the runner or its slot: the wait sees the flag and parks it.
            if run.signal is not None:
                run.signal.set()
            return
        state = gateway.state(run.runner_id)
        if state is not None and protocol.FEATURE_STREAM_PAUSE in state.features:
            frame: Mapping[str, Any] = protocol.stream_pause(session_id=run.session)
        else:
            # A runner from before there was a pause: closed, and opened again on resume
            # from the last checkpoint. Cold, but nothing about the tree is lost.
            frame = protocol.stream_close(session_id=run.session, reason="closed")
        if not await gateway.send(run.runner_id, frame):
            run.outcome = "lost"
            if run.signal is not None:
                run.signal.set()

    async def _remote_close(self, run: _Run) -> None:
        """The owner pressed Stop, or the search reached its limit, out on a runner."""
        gateway = self.gateway
        if gateway is None or run.session is None or run.runner_id is None:
            return
        if not run.open:
            if run.signal is not None:
                run.signal.set()
            return
        sent = await gateway.send(
            run.runner_id, protocol.stream_close(session_id=run.session, reason="closed")
        )
        if not sent:
            run.outcome = "lost"
            if run.signal is not None:
                run.signal.set()

    async def _quit_remote_parked(self, search_id: int) -> None:
        """A stop on a search parked warm over there: the runner quits what it kept."""
        hold = self._remote_parked.pop(search_id, None)
        if hold is None or self.gateway is None:
            return
        await self.gateway.send(
            hold.runner_id, protocol.stream_close(session_id=hold.session, reason="closed")
        )

    def _runner_event(self, name: str, runner_id: int) -> None:
        """A runner came, went or changed: wake the searches that are waiting on it.

        A runner that went takes its processes with it: every search open on it is `lost`
        (its row stays `running`, and the reconnect reopens it), and one parked warm there
        is parked cold now — the row says so, or the strip would count memory that is gone.
        """
        if self._closing:
            return
        gone = name == runners_service.EVENT_RUNNER_DISCONNECTED
        for run in list(self._remote.values()):
            if run.runner_id != runner_id:
                continue
            if gone and run.open and run.outcome is None:
                run.outcome = "lost"
            if run.signal is not None:
                run.signal.set()
        if gone:
            for search_id, hold in list(self._remote_parked.items()):
                if hold.runner_id == runner_id:
                    self._remote_parked.pop(search_id, None)
                    self._spawn(
                        self._service(correspondence_service.mark_parked, search_id, warm=False)
                    )

    # --- what the runner says ---------------------------------------------

    def _owned(self, runner_id: int, frame: Mapping[str, Any]) -> _Run | None:
        """The search this frame is about, if it is one of ours and on that runner."""
        session_id = frame.get("session_id")
        if not isinstance(session_id, str) or not session_id.startswith(SESSION_PREFIX):
            return None
        run = self._remote.get(session_id)
        if run is None or run.runner_id != runner_id:
            return None
        return run

    async def _on_started(self, runner_id: int, frame: Mapping[str, Any]) -> None:
        run = self._owned(runner_id, frame)
        if run is None or not run.open:
            return
        await self._service(correspondence_service.mark_running, run.search_id)

    async def _on_remote_snapshot(self, runner_id: int, frame: Mapping[str, Any]) -> None:
        run = self._owned(runner_id, frame)
        if run is None or not run.open:
            return
        # The runner numbered it and named the session; the picture is the rest, in the
        # shape the local driver hands over.
        picture = {
            key: value
            for key, value in frame.items()
            if key not in ("type", "session_id", "seq")
        }
        self._on_snapshot(run, picture)

    async def _on_paused(self, runner_id: int, frame: Mapping[str, Any]) -> None:
        run = self._owned(runner_id, frame)
        if run is None or not run.open or run.outcome is not None:
            return
        run.paused_warm = bool(frame.get("warm", True))
        run.outcome = "paused"
        if run.signal is not None:
            run.signal.set()

    async def _on_closed(self, runner_id: int, frame: Mapping[str, Any]) -> None:
        run = self._owned(runner_id, frame)
        if run is None or not run.open or run.outcome is not None:
            return
        reason = str(frame.get("reason") or "closed")
        error = frame.get("error")
        if reason == REASON_RUNNER_GONE:
            run.outcome = "lost"
        else:
            run.ended_error = None if error is None else str(error)
            # A close the runner answered because it was told to pause (a runner without
            # warm pause) is a pause: the row goes `paused`, cold.
            run.outcome = "paused" if run.pausing and not run.closing else "closed"
        if run.signal is not None:
            run.signal.set()

    # --- snapshots and checkpoints ---------------------------------------

    def _on_snapshot(self, run: _Run, frame: dict[str, Any]) -> None:
        """One picture, on the loop: out to `/events`, and to the database when it is due."""
        if run.search_id not in self._runs:
            return
        context = run.context or {}
        run.seq += 1
        run.frame = frame
        run.snapshot = {
            "search_id": run.search_id,
            "node_id": context.get("node_id"),
            "game_id": context.get("game_id"),
            "engine_id": context.get("engine_id"),
            "engine_name": context.get("engine_label") or context.get("engine_name"),
            "seq": run.seq,
            **frame,
        }
        events_service.emit(
            {"event": correspondence_service.EVENT_SNAPSHOT, **(run.snapshot or {})}
        )

        depth = frame.get("depth")
        depth = depth if isinstance(depth, int) else 0
        if self._limit_reached(run, frame) and not run.limit_hit:
            run.limit_hit = True
            if run.stop is not None:
                run.stop.set()
            elif run.session is not None:
                self._spawn(self._remote_close(run))
        now = time.monotonic()
        if depth > run.last_depth or now - run.last_checkpoint >= self.checkpoint_seconds:
            run.last_depth = max(run.last_depth, depth)
            run.last_checkpoint = now
            self._checkpoint(run, frame)

    def _checkpoint(self, run: _Run, frame: dict[str, Any]) -> None:
        """Write this picture into the eval row, on the database thread, one at a time.

        Writes never overlap and never queue up: a picture that arrives while one is in
        flight replaces whatever was waiting, and the writer takes it when it comes back.
        Dropping it instead would be wrong in the case that matters — the last depth of a
        search that then thinks for an hour would be the depth nobody wrote.
        """
        run.pending = frame
        if run.checkpointing:
            return
        run.checkpointing = True

        async def write() -> None:
            try:
                while run.pending is not None:
                    picture, run.pending = run.pending, None
                    await self._service(
                        correspondence_service.checkpoint,
                        run.search_id,
                        picture,
                        time_delta_ms=self._credit(run, picture),
                    )
            except Exception:
                logger.exception("correspondence search %s could not checkpoint", run.search_id)
            finally:
                run.checkpointing = False

        task = asyncio.create_task(write(), name=f"correspondence-checkpoint-{run.search_id}")
        run.background.add(task)
        task.add_done_callback(run.background.discard)

    async def _flush(self, run: _Run) -> None:
        """The last picture, written before the row stops being `running`."""
        while run.checkpointing:
            await asyncio.sleep(0.01)
        with contextlib.suppress(Exception):
            await self._service(
                correspondence_service.checkpoint,
                run.search_id,
                run.frame,
                time_delta_ms=self._credit(run, run.frame or {}),
                final=True,
            )

    def _credit(self, run: _Run, frame: dict[str, Any]) -> int:
        """How long this stretch has run since the last checkpoint, in milliseconds.

        The engine's own clock, which restarts at every `go`: the delta since the last
        credit is what an eval's accumulated time is owed, and it is counted here rather
        than in the service because only this side knows which stretch a picture is from.
        """
        elapsed = frame.get("time_ms")
        if not isinstance(elapsed, int) or elapsed < run.credited_ms:
            return 0
        delta = elapsed - run.credited_ms
        run.credited_ms = elapsed
        return delta

    def _limit_reached(self, run: _Run, frame: dict[str, Any]) -> bool:
        """Whether this search has arrived where it was told to stop.

        Checked on the snapshot rather than asked of the engine, so one driver serves the
        limited and the unlimited case alike. The seconds limit is therefore checked when a
        picture arrives — twice a second while an engine is searching, which is as precise
        as a three-day search needs anybody to be.
        """
        context = run.context or {}
        depth, nodes = frame.get("depth"), frame.get("nodes")
        wanted_depth = context.get("limit_depth")
        wanted_nodes = context.get("limit_nodes")
        wanted_seconds = context.get("limit_seconds")
        if wanted_depth and isinstance(depth, int) and depth >= int(wanted_depth):
            return True
        if wanted_nodes and isinstance(nodes, int) and nodes >= int(wanted_nodes):
            return True
        return bool(wanted_seconds) and time.monotonic() - run.started >= float(wanted_seconds)

    # --- the database side (always on its one thread) ---------------------

    async def _service(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        """One service call in one transaction, on the worker's database thread."""
        return await self._db(partial(self._with_session, fn, *args, **kwargs))

    def _with_session(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        with self.sessions() as session:
            return fn(session, *args, **kwargs)

    async def _db(self, work: Callable[[], T]) -> T:
        """One transaction on that thread, retried while the database is merely busy.

        SQLite has one writer and this process is full of them — a request, an import, the
        analysis queue — so "the database is locked" means later, not failed. A checkpoint
        that gave up on it would lose an hour of depth; a `mark_running` that did would fail
        a search that is perfectly healthy. Every other error is a bug and reaches the
        caller on the first try, which is `workers/analysis_queue.py`'s rule as well.
        """
        loop = asyncio.get_running_loop()
        executor = self._db_executor
        if executor is None:
            raise RuntimeError("the correspondence database executor is not running")
        delay = DB_RETRY_INITIAL_SECONDS
        while True:
            try:
                return await loop.run_in_executor(executor, work)
            except Exception as exc:
                if not database_backpressure(exc):
                    raise
                await asyncio.sleep(delay)
                delay = min(DB_RETRY_MAX_SECONDS, delay * 2)

    def _read_concurrency(self) -> int:
        """The machine's engine cap, for a set that has to size its own pool."""
        with self.sessions() as session:
            return app_settings_service.get_analysis_concurrency(session, self.settings)

    def _spawn(self, coroutine: Any) -> asyncio.Task[Any]:
        task = asyncio.ensure_future(coroutine)
        self._background.add(task)
        task.add_done_callback(self._background.discard)
        return task


def _stderr_of(adapter: Any) -> str | None:
    tail = getattr(adapter, "stderr_tail", None)
    if tail is None:
        return None
    try:
        return tail()
    except Exception:
        return None


def _message(exc: BaseException) -> str:
    text = str(exc).strip()
    return f"{type(exc).__name__}: {text}" if text else type(exc).__name__
