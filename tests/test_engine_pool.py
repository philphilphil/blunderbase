"""The pool: one warm process per engine, one cap on concurrent work, nothing leaked."""

from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from typing import Any

import chess
import chess.engine
import pytest
from fake_uci import STOCKFISH_OPTIONS, commands, fake_engine, read_log

from backend.adapters.pool import (
    IDLE_SECONDS,
    MAIA_KIND,
    EnginePool,
    EngineSpec,
    _SlotGroup,
    build_adapter,
    get_pool,
    shutdown_pool,
)
from backend.adapters.stockfish import EngineError, EngineStartError, StockfishAdapter

STOCKFISH = EngineSpec.build("stockfish", name="Stockfish")
MAIA = EngineSpec.build("lc0 --weights=maia-1500", kind=MAIA_KIND, name="Maia 1500")
# The same Maia, on a machine whose yaml says its one GPU holds one process.
PINNED = EngineSpec.build(
    "lc0 --weights=maia-1500", kind=MAIA_KIND, name="Maia 1500", instances=1
)


class FakeAdapter:
    """Stands in for a started engine process; counts how often it was shut down."""

    def __init__(self, spec: EngineSpec, log: list[str]) -> None:
        self.spec = spec
        self.log = log
        self.closed = 0
        log.append(f"start:{spec.name}")

    def close(self) -> None:
        self.closed += 1
        self.log.append(f"close:{self.spec.name}")


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def build(
    log: list[str], *, concurrency: int = 2, clock: Clock | None = None, **kwargs: Any
) -> EnginePool:
    return EnginePool(
        concurrency=concurrency,
        factory=lambda spec: FakeAdapter(spec, log),  # type: ignore[arg-type,return-value]
        reap_interval=kwargs.pop("reap_interval", 0),
        clock=clock or Clock(),
        **kwargs,
    )


# --- warm processes -------------------------------------------------------


async def test_nothing_starts_until_someone_asks() -> None:
    log: list[str] = []
    pool = build(log)

    assert pool.warm() == []
    assert log == []
    await pool.close()


async def test_the_same_process_serves_every_call_for_one_engine() -> None:
    log: list[str] = []
    pool = build(log)

    async with pool.acquire(STOCKFISH) as first:
        pass
    async with pool.acquire(STOCKFISH) as second:
        pass

    assert first is second
    assert log == ["start:Stockfish"]
    assert pool.warm() == [STOCKFISH.key]
    await pool.close()


async def test_two_engines_are_two_processes() -> None:
    log: list[str] = []
    pool = build(log)

    async with pool.acquire(STOCKFISH):
        pass
    async with pool.acquire(MAIA):
        pass

    assert log == ["start:Stockfish", "start:Maia 1500"]
    assert len(pool.warm()) == 2
    await pool.close()


async def test_editing_the_options_starts_a_different_process() -> None:
    """A warm process is its options. Reusing it after an edit would keep serving the old
    ones, which is exactly what the Settings screen's user thinks they just changed."""
    log: list[str] = []
    pool = build(log)
    before = EngineSpec.build("stockfish", options={"Threads": 1}, name="Stockfish")
    after = EngineSpec.build("stockfish", options={"Threads": 4}, name="Stockfish")

    assert before.key != after.key
    async with pool.acquire(before) as one:
        pass
    async with pool.acquire(after) as two:
        pass

    assert one is not two
    assert len(pool.warm()) == 2
    await pool.close()


def test_a_spec_key_does_not_depend_on_how_the_options_were_ordered() -> None:
    one = EngineSpec.build("stockfish", options={"Hash": 64, "Threads": 2})
    other = EngineSpec.build("stockfish", options={"Threads": 2, "Hash": 64})

    assert one.key == other.key
    assert one.option_dict == {"Hash": 64, "Threads": 2}


def test_capping_the_instances_is_not_a_different_engine() -> None:
    """How many of a process may run is not which process it is. If the cap were part of the
    key, changing it would leave the warm processes stranded under the old one."""
    assert PINNED.key == MAIA.key
    assert (PINNED.instances, MAIA.instances) == (1, None)


# --- concurrency ----------------------------------------------------------


async def test_two_callers_of_one_engine_get_a_process_each() -> None:
    """Every analysis worker resolves the analysis role to the same engine row, so a single
    process per spec would queue the whole pool behind one search and make the
    concurrency cap mean nothing."""
    log: list[str] = []
    pool = build(log, concurrency=2)
    both = asyncio.Event()
    inside = 0

    async def work() -> None:
        nonlocal inside
        async with pool.acquire(STOCKFISH):
            inside += 1
            if inside == 2:
                both.set()
            await asyncio.wait_for(both.wait(), timeout=5)

    await asyncio.gather(work(), work())

    assert both.is_set()
    assert log == ["start:Stockfish", "start:Stockfish"]
    assert pool.warm() == [STOCKFISH.key, STOCKFISH.key]
    await pool.close()


async def test_an_engine_pinned_to_one_instance_is_one_process_its_callers_queue_on() -> None:
    """A Maia holding one GPU cannot be started four times, however many slots the runner
    has. Its callers wait for the process rather than being handed one each."""
    log: list[str] = []
    clock = Clock()
    pool = build(log, concurrency=4, clock=clock)
    inside = 0
    peak = 0
    served = 0

    async def work() -> None:
        nonlocal inside, peak, served
        async with pool.acquire(PINNED):
            inside += 1
            peak = max(peak, inside)
            for _ in range(3):
                await asyncio.sleep(0)  # every other caller gets its turn to run
            served += 1
            inside -= 1

    await asyncio.gather(*(work() for _ in range(4)))

    assert log == ["start:Maia 1500"]
    assert (served, peak) == (4, 1)  # all four ran, one at a time
    assert pool.warm() == [PINNED.key]

    clock.advance(IDLE_SECONDS + 1)
    assert await pool.reap_idle() == [PINNED.key]
    assert pool.warm() == []
    await pool.close()


async def test_a_capped_group_hands_its_shared_process_back_only_once() -> None:
    """The pool cannot show this one: `warm()` counts processes and `reap_idle()` shuts each
    down once, so a free list holding the same process four times looks right from outside —
    until a caller is handed a process somebody else is already inside. Assert the invariant
    where it lives instead."""
    log: list[str] = []
    group = _SlotGroup(
        PINNED,
        lambda spec: FakeAdapter(spec, log),  # type: ignore[arg-type,return-value]
        limit=1,
        idle_seconds=IDLE_SECONDS,
        clock=Clock(),
    )

    async def work() -> None:
        async with group.acquire():
            await asyncio.sleep(0)

    await asyncio.gather(*(work() for _ in range(4)))

    assert log == ["start:Maia 1500"]
    assert len(group.slots) == 1
    assert group.idle == group.slots  # one process, listed once
    for slot in group.slots:
        await slot.close()


async def test_one_engine_starts_no_more_processes_than_the_cap() -> None:
    log: list[str] = []
    pool = build(log, concurrency=2)
    inside = asyncio.Event()
    release = asyncio.Event()
    holding = 0

    async def hold() -> None:
        nonlocal holding
        async with pool.acquire(STOCKFISH):
            holding += 1
            if holding == 2:
                inside.set()
            await release.wait()

    async def third() -> None:
        async with pool.acquire(STOCKFISH):
            pass

    held = [asyncio.create_task(hold()), asyncio.create_task(hold())]
    await inside.wait()
    waiting = asyncio.create_task(third())
    await asyncio.sleep(0)
    assert not waiting.done()  # the cap, not the engine, is what it waits for

    release.set()
    await asyncio.gather(*held, waiting)
    assert log == ["start:Stockfish", "start:Stockfish"]
    await pool.close()


async def test_a_second_caller_waits_when_one_process_is_all_the_cap_allows() -> None:
    log: list[str] = []
    pool = build(log, concurrency=1)
    order: list[str] = []
    inside = asyncio.Event()
    release = asyncio.Event()

    async def first() -> None:
        async with pool.acquire(STOCKFISH):
            order.append("first-in")
            inside.set()
            await release.wait()
            order.append("first-out")

    async def second() -> None:
        async with pool.acquire(STOCKFISH):
            order.append("second-in")

    one = asyncio.create_task(first())
    await inside.wait()
    two = asyncio.create_task(second())
    await asyncio.sleep(0)
    assert not two.done()

    release.set()
    await asyncio.gather(one, two)
    assert order == ["first-in", "first-out", "second-in"]
    assert log == ["start:Stockfish"]
    await pool.close()


# --- the cap moving while callers are inside it ------------------------------


async def test_raising_the_cap_admits_the_waiting_caller_at_once() -> None:
    """A grow mints permits on the spot, and the group that was built under the old cap
    is allowed a second process rather than queueing the newcomer on the first."""
    log: list[str] = []
    pool = build(log, concurrency=1)
    inside = asyncio.Event()
    release = asyncio.Event()
    second_in = asyncio.Event()

    async def first() -> None:
        async with pool.acquire(STOCKFISH):
            inside.set()
            await release.wait()

    async def second() -> None:
        async with pool.acquire(STOCKFISH):
            second_in.set()
            await release.wait()

    one = asyncio.create_task(first())
    await inside.wait()
    two = asyncio.create_task(second())
    await asyncio.sleep(0)
    assert not second_in.is_set()

    assert pool.resize(2) == 2
    await asyncio.wait_for(second_in.wait(), 1.0)
    assert log == ["start:Stockfish", "start:Stockfish"], "the group kept the old limit"

    release.set()
    await asyncio.gather(one, two)
    await pool.close()


async def test_lowering_the_cap_interrupts_nothing_and_admits_less_afterwards() -> None:
    """Two callers inside a cap of two; the cap drops to one. Both finish; the next caller
    waits until *both* are out, because the first permit handed back is withdrawn rather
    than passed on."""
    log: list[str] = []
    pool = build(log, concurrency=2)
    inside = 0
    both_in = asyncio.Event()
    release_first = asyncio.Event()
    release_second = asyncio.Event()
    third_in = asyncio.Event()

    async def hold(release: asyncio.Event) -> None:
        nonlocal inside
        async with pool.acquire(STOCKFISH):
            inside += 1
            if inside == 2:
                both_in.set()
            await release.wait()

    async def third() -> None:
        async with pool.acquire(STOCKFISH):
            third_in.set()

    one = asyncio.create_task(hold(release_first))
    two = asyncio.create_task(hold(release_second))
    await both_in.wait()

    assert pool.resize(1) == 1
    waiting = asyncio.create_task(third())
    await asyncio.sleep(0)
    assert pool.active == 2, "a shrink must not throw anyone out"

    release_first.set()
    await one
    await asyncio.sleep(0.01)
    assert not third_in.is_set(), "the freed permit was withdrawn, not handed on"

    release_second.set()
    await asyncio.gather(two, waiting)
    assert third_in.is_set()
    await pool.close()


async def test_free_follows_a_shrink_and_recovers_once_the_callers_are_out() -> None:
    """`free` is what the queue reads before claiming a run. Counting the withheld permits
    against the already-lowered cap once read a drained pool as full forever, and the queue
    never claimed again."""
    log: list[str] = []
    pool = build(log, concurrency=3)
    inside = 0
    all_in = asyncio.Event()
    releases = [asyncio.Event() for _ in range(3)]

    async def hold(release: asyncio.Event) -> None:
        nonlocal inside
        async with pool.acquire(STOCKFISH):
            inside += 1
            if inside == 3:
                all_in.set()
            await release.wait()

    held = [asyncio.create_task(hold(release)) for release in releases]
    await all_in.wait()
    assert pool.free == 0

    pool.resize(1)
    await asyncio.sleep(0)
    for task, release in zip(held[:2], releases[:2], strict=True):
        release.set()
        await task
        await asyncio.sleep(0)
        assert pool.free == 0, "one caller still holds the only slot the new cap allows"

    releases[2].set()
    await held[2]
    await asyncio.sleep(0)
    assert pool.free == 1

    async with pool.acquire(STOCKFISH):
        assert pool.free == 0
    assert pool.free == 1
    await pool.close()


async def test_a_grow_calls_off_a_shrink_that_is_still_waiting() -> None:
    log: list[str] = []
    pool = build(log, concurrency=2)
    inside = 0
    both_in = asyncio.Event()
    release = asyncio.Event()
    third_in = asyncio.Event()

    async def hold() -> None:
        nonlocal inside
        async with pool.acquire(STOCKFISH):
            inside += 1
            if inside == 2:
                both_in.set()
            await release.wait()

    async def third() -> None:
        async with pool.acquire(STOCKFISH):
            third_in.set()

    held = [asyncio.create_task(hold()), asyncio.create_task(hold())]
    await both_in.wait()
    pool.resize(1)
    await asyncio.sleep(0)
    # Back to two before anyone finished: the withdrawal has nothing left to withdraw, so
    # the permit the first caller hands back goes straight to the next one in line.
    pool.resize(2)
    waiting = asyncio.create_task(third())
    release.set()
    await asyncio.gather(*held)
    await asyncio.wait_for(waiting, 1.0)
    assert third_in.is_set()
    assert pool.concurrency == 2
    await pool.close()


async def test_the_concurrency_cap_holds_across_different_engines() -> None:
    log: list[str] = []
    pool = build(log, concurrency=1)
    peak = 0
    release = asyncio.Event()
    inside = asyncio.Event()

    async def work(spec: EngineSpec) -> None:
        nonlocal peak
        async with pool.acquire(spec):
            peak = max(peak, pool.active)
            inside.set()
            await release.wait()

    one = asyncio.create_task(work(STOCKFISH))
    await inside.wait()
    two = asyncio.create_task(work(MAIA))
    await asyncio.sleep(0)
    assert not two.done()  # a second engine still costs the one slot

    release.set()
    await asyncio.gather(one, two)
    assert peak == 1
    await pool.close()


async def test_engines_run_side_by_side_up_to_the_cap() -> None:
    log: list[str] = []
    pool = build(log, concurrency=2)
    both = asyncio.Event()
    running = 0

    async def work(spec: EngineSpec) -> None:
        nonlocal running
        async with pool.acquire(spec):
            running += 1
            if running == 2:
                both.set()
            await asyncio.wait_for(both.wait(), timeout=5)

    await asyncio.gather(work(STOCKFISH), work(MAIA))
    assert both.is_set()
    await pool.close()


async def test_the_blocking_call_of_run_happens_off_the_event_loop() -> None:
    log: list[str] = []
    pool = build(log)
    seen: list[str] = []

    def work(engine: Any) -> str:
        seen.append(threading_name())
        return "42"

    assert await pool.run(STOCKFISH, work) == "42"
    assert seen and seen[0] != "MainThread"
    await pool.close()


def threading_name() -> str:
    import threading

    return threading.current_thread().name


# --- failure --------------------------------------------------------------


async def test_a_process_that_dies_mid_call_is_dropped_rather_than_kept() -> None:
    """A crashed engine must not stay in the slot: the next caller would refresh its idle
    timer, so the reaper would never collect it and every later call would hit the corpse."""
    log: list[str] = []
    pool = build(log)

    with pytest.raises(chess.engine.EngineTerminatedError):
        async with pool.acquire(STOCKFISH) as engine:
            first = engine
            raise chess.engine.EngineTerminatedError("engine process died")

    assert pool.warm() == []
    assert first.closed == 1
    async with pool.acquire(STOCKFISH) as revived:
        pass
    assert revived is not first
    assert log == ["start:Stockfish", "close:Stockfish", "start:Stockfish"]
    await pool.close()


async def test_a_crash_releases_the_slot_it_was_holding() -> None:
    log: list[str] = []
    pool = build(log, concurrency=1)

    with pytest.raises(RuntimeError):
        async with pool.acquire(STOCKFISH):
            raise RuntimeError("boom")

    assert pool.active == 0
    async with pool.acquire(MAIA):  # would hang forever on a leaked slot
        pass
    await pool.close()


async def test_a_failed_start_leaves_the_slot_cold_and_the_cap_intact() -> None:
    attempts: list[int] = []

    def failing(spec: EngineSpec) -> Any:
        attempts.append(1)
        raise EngineStartError("stockfish is missing")

    pool = EnginePool(concurrency=1, factory=failing, reap_interval=0)
    for _ in range(2):
        with pytest.raises(EngineStartError):
            async with pool.acquire(STOCKFISH):
                pass

    assert len(attempts) == 2
    assert pool.warm() == []
    assert pool.active == 0
    await pool.close()


async def test_a_close_that_fails_still_leaves_the_slot_cold() -> None:
    class Broken(FakeAdapter):
        def close(self) -> None:
            super().close()
            raise OSError("the process is already gone")

    log: list[str] = []
    pool = EnginePool(
        concurrency=1,
        factory=lambda spec: Broken(spec, log),  # type: ignore[arg-type,return-value]
        reap_interval=0,
    )
    with pytest.raises(RuntimeError):
        async with pool.acquire(STOCKFISH):
            raise RuntimeError("boom")

    assert pool.warm() == []
    await pool.close()


async def test_a_cancelled_call_does_not_leave_a_searching_engine_behind() -> None:
    log: list[str] = []
    pool = build(log)
    inside = asyncio.Event()

    async def work() -> None:
        async with pool.acquire(STOCKFISH):
            inside.set()
            await asyncio.sleep(10)

    task = asyncio.create_task(work())
    await inside.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert pool.warm() == []
    assert log == ["start:Stockfish", "close:Stockfish"]
    await pool.close()


async def abandon_start(pool: EnginePool, entered: threading.Event) -> None:
    """Ask for an engine and give up while its process is still coming up."""

    async def work() -> None:
        async with pool.acquire(STOCKFISH):
            raise AssertionError("the caller was gone before the engine was up")

    task = asyncio.create_task(work())
    assert await asyncio.to_thread(entered.wait, 5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


def held_start(log: list[str]) -> tuple[EnginePool, threading.Event, threading.Event, Clock]:
    entered, let_go, clock = threading.Event(), threading.Event(), Clock()

    def factory(spec: EngineSpec) -> FakeAdapter:
        entered.set()
        assert let_go.wait(5)
        return FakeAdapter(spec, log)

    pool = EnginePool(factory=factory, reap_interval=0, clock=clock)  # type: ignore[arg-type]
    return pool, entered, let_go, clock


async def test_giving_up_during_a_start_leaves_the_process_to_the_next_caller() -> None:
    """A board opened and closed over and over must not cost a process each time."""
    log: list[str] = []
    pool, entered, let_go, clock = held_start(log)

    for _ in range(3):
        await abandon_start(pool, entered)
    await pool.reap_idle()
    assert log == []
    let_go.set()
    async with pool.acquire(STOCKFISH):
        pass

    assert log == ["start:Stockfish"]
    clock.advance(IDLE_SECONDS)
    assert await pool.reap_idle() == [STOCKFISH.key]
    assert log == ["start:Stockfish", "close:Stockfish"]
    await pool.close()


async def test_closing_the_pool_ends_a_process_nobody_waited_for() -> None:
    log: list[str] = []
    pool, entered, let_go, _clock = held_start(log)
    await abandon_start(pool, entered)

    closing = asyncio.create_task(pool.close())
    await asyncio.sleep(0)
    let_go.set()
    await closing

    assert log == ["start:Stockfish", "close:Stockfish"]


# --- idle reaping and shutdown -------------------------------------------


async def test_an_idle_process_is_shut_down_after_ten_minutes() -> None:
    log: list[str] = []
    clock = Clock()
    pool = build(log, clock=clock)

    async with pool.acquire(STOCKFISH) as engine:
        pass

    clock.advance(IDLE_SECONDS - 1)
    assert await pool.reap_idle() == []
    assert pool.warm() == [STOCKFISH.key]

    clock.advance(2)
    assert await pool.reap_idle() == [STOCKFISH.key]
    assert pool.warm() == []
    assert engine.closed == 1

    async with pool.acquire(STOCKFISH) as revived:
        pass
    assert revived is not engine
    assert log == ["start:Stockfish", "close:Stockfish", "start:Stockfish"]
    await pool.close()


async def test_a_busy_process_is_never_reaped_out_from_under_its_caller() -> None:
    log: list[str] = []
    clock = Clock()
    pool = build(log, clock=clock)

    async with pool.acquire(STOCKFISH) as engine:
        clock.advance(IDLE_SECONDS * 10)
        assert await pool.reap_idle() == []
        assert engine.closed == 0
    await pool.close()


async def test_the_reaper_runs_on_its_own_and_stops_with_the_pool() -> None:
    log: list[str] = []
    closed = threading.Event()

    class Watched(FakeAdapter):
        def close(self) -> None:
            super().close()
            closed.set()

    pool = EnginePool(
        concurrency=2,
        factory=lambda spec: Watched(spec, log),  # type: ignore[arg-type,return-value]
        idle_seconds=0.0,
        reap_interval=0.01,
        clock=Clock(),
    )

    async with pool.acquire(STOCKFISH):
        pass
    # Wait on the shutdown itself rather than polling `warm()`: what this test is about is
    # that the process was closed without anyone asking, and a runner slow enough to lose
    # a polling race would not change that.
    assert await asyncio.to_thread(closed.wait, 5.0)
    assert log == ["start:Stockfish", "close:Stockfish"]

    await pool.close()
    assert pool.warm() == []
    assert log == ["start:Stockfish", "close:Stockfish"]
    assert [task for task in asyncio.all_tasks() if task.get_name() == "engine-pool-reaper"] == []


async def test_closing_the_pool_waits_for_a_process_the_reaper_is_still_shutting_down() -> None:
    """A reaped process is not gone the moment the reaper takes it out of circulation: its
    `close()` runs off the event loop and takes as long as the engine takes to quit. Stopping
    the reaper before that finishes would leave a process running with nothing holding it."""
    log: list[str] = []
    entered = threading.Event()
    release = threading.Event()

    class Slow(FakeAdapter):
        def close(self) -> None:
            entered.set()
            release.wait(5.0)
            super().close()

    pool = EnginePool(
        concurrency=1,
        factory=lambda spec: Slow(spec, log),  # type: ignore[arg-type,return-value]
        idle_seconds=0.0,
        reap_interval=0.01,
        clock=Clock(),
    )

    async with pool.acquire(STOCKFISH):
        pass
    assert await asyncio.to_thread(entered.wait, 5.0)

    closing = asyncio.create_task(pool.close())
    await asyncio.sleep(0.05)
    assert not closing.done()  # the pool waits for the shutdown it interrupted

    release.set()
    await asyncio.wait_for(closing, timeout=5)
    assert log == ["start:Stockfish", "close:Stockfish"]
    assert pool.warm() == []


async def test_close_shuts_every_process_down() -> None:
    log: list[str] = []
    pool = build(log)

    async with pool.acquire(STOCKFISH):
        pass
    async with pool.acquire(MAIA):
        pass
    await pool.close()

    assert pool.warm() == []
    assert log.count("close:Stockfish") == 1
    assert log.count("close:Maia 1500") == 1


# --- against real processes ----------------------------------------------


async def test_the_pool_keeps_one_real_engine_process_warm(tmp_path: Path) -> None:
    log_path = tmp_path / "engine.log"
    command = fake_engine(
        tmp_path,
        options=STOCKFISH_OPTIONS,
        log=str(log_path),
        go_default={"info": ["depth 8 score cp 11 pv e2e4"], "bestmove": "e2e4"},
    )
    spec = EngineSpec.build(" ".join(command), name="FakeFish")
    pool = EnginePool(concurrency=1, reap_interval=0)

    def analyse(engine: Any) -> Any:
        assert isinstance(engine, StockfishAdapter)
        return engine.analyse(chess.Board(), chess.engine.Limit(nodes=100))

    first = await pool.run(spec, analyse)
    second = await pool.run(spec, analyse)
    await pool.close()

    assert first.score.cp == second.score.cp == 11
    assert [entry["cmd"] for entry in read_log(log_path)].count("start") == 1
    assert commands(log_path, "quit") == ["quit"]


async def test_a_real_engine_that_dies_is_replaced_on_the_next_call(tmp_path: Path) -> None:
    log_path = tmp_path / "engine.log"
    command = fake_engine(
        tmp_path,
        options=STOCKFISH_OPTIONS,
        log=str(log_path),
        go=[{"crash": True}],
        crash_once=str(tmp_path / "crashed"),
        go_default={"info": ["depth 8 score cp 11 pv e2e4"], "bestmove": "e2e4"},
    )
    spec = EngineSpec.build(" ".join(command), name="FakeFish")
    pool = EnginePool(concurrency=1, reap_interval=0)

    def analyse(engine: Any) -> Any:
        return engine.analyse(chess.Board(), chess.engine.Limit(nodes=100))

    with pytest.raises(EngineError):
        await pool.run(spec, analyse)
    assert pool.warm() == []

    result = await pool.run(spec, analyse)
    await pool.close()

    assert result.score.cp == 11
    assert [entry["cmd"] for entry in read_log(log_path)].count("start") == 2


def test_the_default_factory_picks_the_adapter_for_the_kind(tmp_path: Path) -> None:
    from backend.adapters.maia import MaiaAdapter

    command = " ".join(fake_engine(tmp_path, options=STOCKFISH_OPTIONS))
    with build_adapter(EngineSpec.build(command)) as uci:
        assert isinstance(uci, StockfishAdapter)
    with build_adapter(EngineSpec.build(command, kind=MAIA_KIND)) as maia:
        assert isinstance(maia, MaiaAdapter)


async def test_the_process_wide_pool_is_one_pool_sized_by_the_settings(settings: Any) -> None:
    pool = get_pool(settings, concurrency=3)

    assert get_pool(settings) is pool
    assert pool.concurrency == 3
    await shutdown_pool()
    assert get_pool(settings) is not pool
    await shutdown_pool()
