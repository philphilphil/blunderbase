"""The analysis workers: asyncio tasks that drain the `AnalysisRun` queue.

The division of labour is deliberate. `services/analysis.py` owns every rule — what a run
means, how it is claimed, what a blunder is — and does it all synchronously. This module
owns nothing but the plumbing: N asyncio tasks in the API process, the engine pool's
concurrency cap, and the boundary between the event loop and the two blocking worlds it
has to talk to.

Both blocking worlds leave the event loop, but on deliberately different executors:

- every database transition goes through one queue-owned thread. SQLite has one writer,
  so more threads add connection pressure rather than write throughput; the one-thread
  ceiling also reserves the shared pool for HTTP, imports, MCP and remote runners;
- engine calls use `asyncio.to_thread`, because UCI searches are blocking reads on pipes
  and remain parallel up to `analysis_concurrency`.

One run is up to two passes over the same positions: Stockfish for the evaluation, then —
where the run was queued asking for it — Maia for the human policy. They are sequential
rather than nested because both draw on the same `analysis_concurrency` semaphore, and a
worker holding a slot while waiting for a second one deadlocks the moment that cap is a
single process. A run that carries no Maia pass never opens the process or takes the slot:
the Maia half is 40-70% of an import pass's cost, so skipping it is the whole point of the
flag rather than a detail of it.

A set also says that the runs it holds are alive, every `HEARTBEAT_SECONDS`. That is what
tells another starting process which `running` rows are a dead one's to collect and which
belong to a worker that is still searching.

This set drains the **local** half of the queue: it claims past every run bound to an
engine that lives on a runner, because that machine is the only one that can start the
binary. The remote half is `workers/runner_gateway.py`, and both halves take their work
through the same `claim_next_run` — there is one queue and one claim, only two kinds of
worker reading it.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, TypeVar

from sqlalchemy.orm import Session, sessionmaker

from backend.config import Settings, get_settings
from backend.db.enums import EngineRole, RunStatus
from backend.db.models import Engine
from backend.db.session import database_backpressure, get_sessionmaker
from backend.services import analysis
from backend.services import app_settings as app_settings_service
from backend.services import engines as engines_service

if TYPE_CHECKING:  # pragma: no cover - typing only
    from backend.adapters.pool import Adapter, EnginePool, EngineSpec
    from backend.db.models import MoveEval
    from backend.services.analysis import RunPlan

logger = logging.getLogger(__name__)

# How long `stop()` lets a run finish on its own before the task is cancelled. A node-budget
# pass over one game is well inside this; a depth-30 look is not, and is requeued instead.
STOP_GRACE_SECONDS = 5.0
# How often `wait_idle` looks at the queue.
IDLE_CHECK_SECONDS = 0.02
# How often the runs this set is executing are marked alive. Several beats fit inside
# `analysis.STALE_AFTER_SECONDS`, so a slow beat is not mistaken for a dead process.
HEARTBEAT_SECONDS = 10.0
# How often the running set looks for runs a dead process left `running` (`_beat`). Half
# the staleness window, so an orphan waits at most a minute and a half to be collected.
SWEEP_SECONDS = analysis.STALE_AFTER_SECONDS / 2
# SQLite has one writer. One queue database thread is therefore both the fastest useful
# write concurrency and a hard ceiling on how many connections local analysis can take
# from HTTP, imports, MCP and remote runners. Engine work remains as parallel as before.
DB_THREADS = 1
# A full pool and SQLite's writer lock are backpressure, not failed chess analysis. Retried
# calls sleep outside the database thread so foreground work gets a chance to finish.
DB_RETRY_INITIAL_SECONDS = 0.05
DB_RETRY_MAX_SECONDS = 1.0

T = TypeVar("T")


class EngineFailure(Exception):
    """An engine call that failed, with whatever the process said on its way out."""

    def __init__(self, error: str, stderr: str | None = None) -> None:
        super().__init__(error)
        self.error = error
        self.stderr = stderr


@dataclass(slots=True)
class RunContext:
    """What the loop needs to execute one claimed run, read off the database once."""

    plan: RunPlan
    spec: EngineSpec
    maia_spec: EngineSpec | None = None


class AnalysisWorkers:
    """A pool of asyncio workers draining the analysis queue for one database."""

    def __init__(
        self,
        *,
        settings: Settings | None = None,
        sessions: sessionmaker[Session] | None = None,
        pool: EnginePool | None = None,
        concurrency: int | None = None,
        poll_seconds: float | None = None,
        stop_grace: float = STOP_GRACE_SECONDS,
    ) -> None:
        self.settings = settings or get_settings()
        # Resolved on first use rather than here: with nothing passed in, the cap is the
        # `analysis_concurrency` setting, and reading it is a database read that belongs
        # to `start()`, not to constructing the object.
        self._concurrency = int(concurrency) if concurrency else None
        self.poll_seconds = float(
            poll_seconds if poll_seconds is not None else self.settings.analysis_poll_seconds
        )
        self.stop_grace = stop_grace
        self._sessions = sessions
        self._pool = pool
        self._owns_pool = pool is None
        # The workers by index. Indexed rather than listed because the cap can move while
        # they run (`resize`): a worker whose index is at or past the cap leaves on its own,
        # and a grow fills the indexes that are empty.
        self._tasks: dict[int, asyncio.Task[None]] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._heartbeat: asyncio.Task[None] | None = None
        self._db_executor: ThreadPoolExecutor | None = None
        self._stopping = asyncio.Event()
        self._wake = asyncio.Event()
        self._busy = 0
        # The runs this set has claimed and not yet handed back. What the heartbeat marks
        # alive, so that another process starting up leaves them alone.
        self._inflight: set[int] = set()
        # Each claimed run's execution, on a task of its own so that one run can be stopped
        # (`cancel`) without taking the worker executing it down too.
        self._executions: dict[int, asyncio.Task[None]] = {}

    # --- lifecycle --------------------------------------------------------

    @property
    def concurrency(self) -> int:
        """Engine processes this set runs at once — what was asked for, else the setting."""
        if self._concurrency is None:
            with self.sessions() as session:
                self._concurrency = app_settings_service.get_analysis_concurrency(
                    session, self.settings
                )
        return max(1, self._concurrency)

    @property
    def running(self) -> bool:
        return bool(self._tasks)

    @property
    def busy(self) -> int:
        """Workers executing a run right now."""
        return self._busy

    async def start(self) -> None:
        """Collect what a dead process left behind, then start draining."""
        if self._tasks:
            return
        self._stopping.clear()
        self._db_executor = ThreadPoolExecutor(
            max_workers=DB_THREADS, thread_name_prefix="analysis-db"
        )
        try:
            await self._db(self._requeue_stale)
        except BaseException:
            self._shutdown_db_executor()
            raise
        logger.info(
            "starting %s analysis engine worker(s) with %s database thread(s)",
            self.concurrency,
            DB_THREADS,
        )
        self._loop = asyncio.get_running_loop()
        self._tasks = {index: self._spawn(index) for index in range(self.concurrency)}
        self._heartbeat = asyncio.create_task(self._beat(), name="analysis-heartbeat")

    def _spawn(self, index: int) -> asyncio.Task[None]:
        return asyncio.create_task(self._worker(index), name=f"analysis-worker-{index}")

    async def stop(self) -> None:
        """Ask the workers to finish, then take the queue back from the ones that cannot."""
        self._stopping.set()
        self._wake.set()
        heartbeat, self._heartbeat = self._heartbeat, None
        if heartbeat is not None:
            heartbeat.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await heartbeat
        tasks, self._tasks = list(self._tasks.values()), {}
        if tasks:
            _done, pending = await asyncio.wait(tasks, timeout=self.stop_grace)
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
        if self._owns_pool and self._pool is not None:
            await self._pool.close()
            self._pool = None
        self._shutdown_db_executor()

    async def __aenter__(self) -> AnalysisWorkers:
        await self.start()
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.stop()

    def notify(self) -> None:
        """Wake an idle worker: something was just enqueued."""
        self._wake.set()

    def cancel(self, run_id: int) -> bool:
        """Stop searching a run whose row `analysis.cancel_run` has deleted. Was it here?

        Cancelling the execution unwinds through the engine pool, which shuts the process
        down on the way out (`_Slot.acquire`) — the one way to end a search a blocking
        `analyse` call is in the middle of. The slot starts a fresh engine for the next run.
        Nothing is written: the row is already gone.
        """
        execution = self._executions.get(run_id)
        if execution is None or execution.done():
            return False
        execution.cancel()
        return True

    def resize(self, concurrency: int) -> int:
        """Change how many runs this set executes at once, without stopping it.

        The **Queue processes** setting used to be read once, at `start()`, and the manual
        told the owner to restart; this is what makes a save take effect instead. Safe from
        any thread — the settings route runs on FastAPI's threadpool — because the work is
        handed to the event loop the workers live on. Returns the cap now in force.

        Growing spawns the missing workers and mints the pool's permits at once. Shrinking
        interrupts nothing: a surplus worker leaves between runs (`_worker` checks its index
        against the cap) and the pool withdraws permits as searches finish
        (`EnginePool.resize`), so a long run that is half done is not requeued for it.
        """
        target = max(1, int(concurrency))
        self._concurrency = target
        loop = self._loop
        if loop is not None and self._tasks:
            loop.call_soon_threadsafe(self._apply_resize)
        return target

    def _apply_resize(self) -> None:
        """The loop-thread half of `resize`: the pool's cap, then the worker set."""
        if not self._tasks or self._stopping.is_set():
            return
        target = self.concurrency
        if self._pool is not None:
            self._pool.resize(target)
        self._tasks = {index: task for index, task in self._tasks.items() if not task.done()}
        for index in range(target):
            if index not in self._tasks:
                self._tasks[index] = self._spawn(index)
        # The surplus are asleep in `_idle` as often as not; woken, they see the cap and go.
        self._wake.set()

    async def wait_idle(self, timeout: float = 30.0) -> bool:
        """Block until nothing is queued, running or in flight. For batch runs and tests."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while loop.time() < deadline:
            outstanding = await self._db(self._outstanding)
            if outstanding == 0 and self._busy == 0:
                return True
            await asyncio.sleep(IDLE_CHECK_SECONDS)
        return False

    # --- the loop ---------------------------------------------------------

    async def _worker(self, index: int) -> None:
        while not self._stopping.is_set():
            # A cap lowered under this worker (`resize`): the surplus leaves between runs,
            # never in the middle of one, and the run it was on finished as it would have.
            if index >= self.concurrency:
                return
            # No free engine slot, no claim. The pool is shared with the analysis boards and
            # the correspondence searches, and a search holds its slot for days: a run
            # claimed now would sit `running` on a full pool for as long, when what it is
            # is queued. Advisory (`EnginePool.free`), which is enough — the worst case is
            # one claim that waits in `acquire`, not a queue that lies.
            if self.pool.free == 0:
                self._wake.clear()
                await self._idle()
                continue
            # Cleared before the claim rather than after: a `notify` or `stop` that lands
            # while the claim is on its thread has to still be set when `_idle` looks, or
            # the worker sleeps a whole poll interval on a queue that just grew — and a
            # shutdown waits out the grace on a worker that was only dozing.
            self._wake.clear()
            # The claim commits on a thread, so a cancellation arriving while it does
            # would lose the id of a row that is already `running`. It is written here on
            # the way out of the thread instead of returned, so there is always something
            # to hand back to the queue.
            claimed: list[int] = []
            try:
                run_id = await self._db(self._claim, claimed)
            except asyncio.CancelledError:
                for claimed_id in claimed:
                    self._abandon(claimed_id)
                raise
            except Exception:
                logger.exception("analysis worker could not claim a run")
                await self._idle()
                continue
            if run_id is None:
                await self._idle()
                continue
            self._busy += 1
            self._inflight.add(run_id)
            execution = asyncio.create_task(
                self._execute(run_id), name=f"analysis-run-{run_id}"
            )
            self._executions[run_id] = execution
            try:
                await execution
            except asyncio.CancelledError:
                current = asyncio.current_task()
                if current is not None and current.cancelling() == 0:
                    # Only the run was cancelled (`cancel`): its row is gone and this
                    # worker goes on to the next one.
                    logger.info("analysis run %s was cancelled mid-search", run_id)
                    continue
                # Awaiting anything here would be cancelled again straight away, so the
                # handover back to the queue is the one blocking call this loop makes.
                self._abandon(run_id)
                raise
            except Exception as exc:
                # Nothing else will: an unhandled error here would kill this task without
                # anyone retrieving it, leaving the run `running` for ever and the pool one
                # worker smaller each time it happened.
                logger.exception("analysis run %s died in its worker", run_id)
                await self._release(run_id, _message(exc))
            finally:
                self._executions.pop(run_id, None)
                self._inflight.discard(run_id)
                self._busy -= 1
                # A slot just came free: a sibling dozing on a full pool can look again.
                self._wake.set()

    async def _idle(self) -> None:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._wake.wait(), self.poll_seconds)

    async def _beat(self) -> None:
        """Mark the claimed runs alive, and collect the ones a dead process left behind.

        The collecting is here as well as in `start()` because the one at start cannot see a
        run whose process died less than `analysis.STALE_AFTER_SECONDS` ago: its heartbeat
        still looks fresh. The desktop shell kills its backend on quit, so quit-and-reopen
        inside a minute used to leave those runs `running` for the whole session — on a
        deployment with no runner gateway, whose sweep is the only other one. What this set
        holds itself is never collected: it is beaten here first and excluded besides.
        """
        loop = asyncio.get_running_loop()
        next_sweep = loop.time() + SWEEP_SECONDS
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            run_ids = sorted(self._inflight)
            if run_ids:
                try:
                    gone = await self._db(self._touch, run_ids)
                except Exception:
                    logger.exception("could not mark runs %s alive", run_ids)
                else:
                    # Cancelled by a process that could not reach this one (`cancel`).
                    for run_id in gone:
                        self.cancel(run_id)
            if loop.time() < next_sweep:
                continue
            next_sweep = loop.time() + SWEEP_SECONDS
            try:
                collected = await self._db(self._sweep, sorted(self._inflight))
            except Exception:
                logger.exception("could not collect abandoned analysis runs")
                continue
            if collected:
                logger.info("collected %s abandoned analysis run(s)", collected)
                self._wake.set()

    async def _release(self, run_id: int, error: str) -> None:
        """Hand a run back after its worker fell over, so the row does not stay `running`.

        Best effort by construction: whatever killed the run may well have been the
        database itself, and a second failure here must not take the worker with it. The
        stale-run sweep is what collects a run this could not release.
        """
        try:
            await self._db(self._fail, run_id, error, None, True)
        except Exception:
            logger.exception("could not release analysis run %s", run_id)

    async def _execute(self, run_id: int) -> None:
        try:
            context = await self._db(self._prepare, run_id)
        except analysis.AnalysisError as exc:
            # A run this database cannot describe — no engine, a binary that has moved,
            # a game that is gone. A second attempt would hit exactly the same wall.
            await self._db(self._fail, run_id, str(exc), None, False)
            return
        except Exception as exc:
            await self._db(self._fail, run_id, _message(exc), None, True)
            return
        if context is None:
            return

        try:
            evals = await self._analyse(context)
        except EngineFailure as failure:
            await self._db(self._fail, run_id, failure.error, failure.stderr, True)
            return
        except Exception as exc:
            await self._db(self._fail, run_id, _message(exc), None, True)
            return

        skipped = await self._add_maia(context, evals)
        note = None if skipped is None else f"human-move predictions skipped: {skipped.error}"
        stderr = None if skipped is None else skipped.stderr
        await self._db(self._finish, run_id, evals, note, stderr)

    async def _analyse(self, context: RunContext) -> list[MoveEval]:
        plan = context.plan
        if plan.maia_only:
            # A fill pass has nothing to search: the game was evaluated by the run this one
            # adds Maia levels to. Its rows are empty carriers for the policy.
            return analysis.policy_rows(plan)

        def work(adapter: Adapter) -> list[MoveEval]:
            return analysis.analyse_plan(
                plan,
                adapter,  # type: ignore[arg-type]
                progress=lambda done, total: analysis.emit_run_event(
                    analysis.progress_event(plan, done, total)
                ),
            )

        return await self._with_engine(context.spec, work)

    async def _add_maia(self, context: RunContext, evals: list[MoveEval]) -> EngineFailure | None:
        """Run the human-policy pass. Returns why it did not happen, or None.

        A Maia that will not answer degrades a full run and never fails it; a fill, which is
        nothing but this pass, fails instead — `analysis.finish_run` decides which.
        """
        # A run queued without one is not a degraded run and has nothing to note: no engine
        # is started and no slot is taken, which is the saving the flag exists for.
        if not context.plan.maia or context.maia_spec is None or not evals:
            return None
        plan = context.plan

        def work(adapter: Adapter) -> int:
            # The spec goes along: a fixed-weights Maia's own level is named by its weights
            # file or its options, not only by the process's UCI id.
            return analysis.apply_maia(plan, evals, adapter, context.maia_spec)  # type: ignore[arg-type]

        try:
            await self._with_engine(context.maia_spec, work)
        except EngineFailure as failure:
            return failure
        except Exception as exc:
            return EngineFailure(_message(exc))
        return None

    async def _with_engine(self, spec: EngineSpec, work: Any) -> Any:
        """One blocking engine call on a warm process, with its stderr on the way out."""
        async with self.pool.acquire(spec) as adapter:
            try:
                return await asyncio.to_thread(work, adapter)
            except Exception as exc:
                raise EngineFailure(_message(exc), _stderr_of(adapter)) from exc

    # --- the database side (always on a thread) ---------------------------

    async def _db(self, fn: Callable[..., T], *args: Any) -> T:
        """Run one short database transaction on the queue's single thread.

        Pool exhaustion and SQLite's busy/locked answer mean "try later", not "the engine
        failed". Retrying here preserves the buffered result and its attempt while bounding
        this whole worker set to one checked-out connection. Callers see every other error:
        a missing table or invalid statement is a bug, not backpressure to hide forever.
        """
        loop = asyncio.get_running_loop()
        executor = self._db_executor
        if executor is None:
            raise RuntimeError("analysis database executor is not running")
        delay = DB_RETRY_INITIAL_SECONDS
        waiting = False
        while True:
            try:
                result = await loop.run_in_executor(executor, fn, *args)
            except Exception as exc:
                if not database_backpressure(exc):
                    raise
                if not waiting:
                    logger.warning(
                        "analysis database is busy during %s; retrying without spending "
                        "the run's attempt: %s",
                        getattr(fn, "__name__", type(fn).__name__),
                        _message(exc),
                    )
                    waiting = True
                await asyncio.sleep(delay)
                delay = min(DB_RETRY_MAX_SECONDS, delay * 2)
                continue
            if waiting:
                logger.info(
                    "analysis database available again during %s",
                    getattr(fn, "__name__", type(fn).__name__),
                )
            return result

    def _shutdown_db_executor(self) -> None:
        executor, self._db_executor = self._db_executor, None
        if executor is not None:
            executor.shutdown(wait=False, cancel_futures=True)

    @property
    def pool(self) -> EnginePool:
        """This worker set's own warm processes.

        A private pool rather than the process-wide one: `stop()` then really does stop
        the engines it started, which is what a headless `blunderbase analyze` needs in
        order to exit, and what lets a test start a second set without disturbing the
        first. Pass `pool=` to share one.
        """
        if self._pool is None:
            from backend.adapters.pool import EnginePool

            self._pool = EnginePool(concurrency=self.concurrency)
        return self._pool

    @property
    def sessions(self) -> sessionmaker[Session]:
        if self._sessions is None:
            self._sessions = get_sessionmaker(self.settings)
        return self._sessions

    def _requeue_stale(self) -> int:
        with self.sessions() as session:
            return len(analysis.requeue_stale_runs(session))

    def _sweep(self, holding: list[int]) -> int:
        """The periodic collection: everything stale but this set's own runs and remote ones.

        Remote runs are left to the runner gateway's sweep, which also tells the runner
        holding one to stop; collecting one here would requeue it behind the gateway's back.
        """
        with self.sessions() as session:
            return len(
                analysis.requeue_stale_runs(
                    session,
                    exclude_engine_ids=engines_service.remote_engine_ids(session),
                    exclude_run_ids=holding,
                )
            )

    def _outstanding(self) -> int:
        with self.sessions() as session:
            counts = analysis.queue_depth(session)
        return counts["queued"] + counts["running"]

    def _claim(self, claimed: list[int]) -> int | None:
        with self.sessions() as session:
            run = analysis.claim_next_run(
                session, exclude_engine_ids=engines_service.remote_engine_ids(session)
            )
            if run is None:
                return None
            claimed.append(run.id)
            return run.id

    def _touch(self, run_ids: list[int]) -> set[int]:
        with self.sessions() as session:
            return analysis.heartbeat_runs(session, run_ids)

    def _prepare(self, run_id: int) -> RunContext | None:
        """Turn a claimed row into a plan plus the engines that will serve it."""
        with self.sessions() as session:
            run = analysis.require_run(session, run_id)
            if run.status is not RunStatus.RUNNING:
                return None
            if analysis.cancel_fill_while_off(session, run):
                return None
            named = session.get(Engine, run.engine_id) if run.engine_id else None
            engine = named
            if engine is None or not engine.enabled or engine.runner_id is not None:
                if run.priority > analysis.IMPORT_PRIORITY:
                    # A run somebody asked for named its engine in the Analyse dialog, MCP or
                    # the CLI, and a result from a different engine would answer a question
                    # they did not ask. Failed with a sentence naming it, without a retry: a
                    # second attempt finds the same engine gone.
                    raise analysis.AnalysisError(_named_engine_gone(run.engine_id, named))
                # The queue's own work — an import pass, a backfill, a fill — named whatever
                # held the analysis role at enqueue. That engine has since been deleted,
                # switched off or moved to a runner, and the one holding the role now stands
                # in, where it is on this host. Remote work is claimed by the gateway, not by
                # this set, so a remote engine reaching here is a race, not a job to attempt.
                engine = engines_service.engine_for_role(
                    session, EngineRole.ANALYSIS, local_only=True
                )
            if engine is None:
                # Nothing substitutes for an assignment, so this run is one the deployment
                # cannot serve as configured. Failed with the reason the roles form would
                # show, and without a retry: a second attempt hits the same wall.
                status = engines_service.role_status(session, EngineRole.ANALYSIS)
                raise analysis.AnalysisError(
                    status.reason or "the engine assigned to the analysis role is not on this host"
                )
            if not engines_service.binary_present(engine.path):
                raise analysis.AnalysisError(
                    f"the binary for {engine.label!r} is no longer at {engine.path}"
                )
            plan = analysis.build_plan(session, run)
            maia = engines_service.maia_engine_for_host(session, None)
            if plan.maia_only and maia is None:
                # A fill pass is nothing but its Maia levels, so a host with no model to ask
                # would store a run's worth of empty rows and call it done. Failed without a
                # retry, like every other run this database cannot describe.
                raise analysis.AnalysisError(
                    "this pass asks the human-move model and nothing else, and there is no "
                    "Maia on this host to ask"
                )
            return RunContext(
                plan=plan,
                spec=engines_service.spec_for(engine),
                maia_spec=None if maia is None else engines_service.spec_for(maia),
            )

    def _finish(
        self, run_id: int, evals: list[MoveEval], note: str | None, stderr: str | None
    ) -> None:
        with self.sessions() as session:
            run = analysis.get_run(session, run_id)
            if run is None:
                # Cancelled in the moment between the search ending and this write.
                return
            analysis.finish_run(session, run, evals, note, stderr=stderr)

    def _fail(self, run_id: int, error: str, stderr: str | None, retry: bool) -> None:
        with self.sessions() as session:
            run = analysis.get_run(session, run_id)
            if run is None:
                return
            analysis.fail_run(session, run, error, stderr, retry=retry)

    def _abandon(self, run_id: int) -> None:
        """A cancelled worker gives its run back to the queue rather than stranding it."""
        with self.sessions() as session:
            run = analysis.get_run(session, run_id)
            if run is not None:
                analysis.abandon_run(session, run)


def _named_engine_gone(engine_id: int | None, engine: Engine | None) -> str:
    """Why a requested run cannot be searched on the engine it named, in the owner's words."""
    if engine is None:
        return (
            f"the engine this run was asked for (id {engine_id}) is no "
            f"longer registered; ask for the analysis again on another engine"
        )
    if not engine.enabled:
        return (
            f"{engine.label!r}, the engine this run was asked for, is "
            f"switched off; enable it or ask for the analysis again on another engine"
        )
    return (
        f"{engine.label!r}, the engine this run was asked for, now lives "
        f"on a runner; ask for the analysis again so it is queued there"
    )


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


async def drain(
    settings: Settings | None = None,
    *,
    sessions: sessionmaker[Session] | None = None,
    timeout: float = 3600.0,
) -> None:
    """Run the queue down to empty and stop. This is `blunderbase analyze` headless."""
    workers = AnalysisWorkers(settings=settings, sessions=sessions)
    await workers.start()
    try:
        await workers.wait_idle(timeout)
    finally:
        await workers.stop()
