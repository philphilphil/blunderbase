"""The real `blunderbase-runner` against a real server, plus the bits with no server in them.

Two halves, deliberately:

- **End to end.** A `RunnerClient` with a scripted UCI engine, dialling a `create_app` under
  a real uvicorn on a real port. No fakes anywhere in the path: the frames go over a socket,
  the plan is encoded and decoded, the engine is a subprocess, and the assertions are on the
  rows the server wrote. This is what proves the two halves of `protocol.py` agree.
- **With a scripted socket.** Reconnects, cancellations and the fallback to polling are
  about *when* things happen, and staging them through a real server would be a test about
  timing rather than behaviour. `ScriptedSocket` hands the test the runner's outbox and lets
  it write the inbox.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import threading
import time
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager, contextmanager
from dataclasses import replace
from itertools import pairwise
from pathlib import Path
from typing import Any

import httpx
import pytest

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import RunStatus
from backend.db.models import Engine
from backend.db.session import get_sessionmaker
from backend.runners import protocol
from backend.runners.client import (
    DUPLICATE_PAUSE,
    EXIT_CONFIG,
    EXIT_OK,
    EXIT_REFUSED,
    RunnerClient,
    backoff_delays,
)
from backend.runners.config import Reconnect, RunnerConfig
from backend.services import analysis
from backend.services import runners as runners_service
from tests.conftest import OWNER_PASSWORD
from tests.fake_uci import STOCKFISH_OPTIONS, commands, fake_engine_command, read_log

# How long a test waits for something that crosses a thread, a socket and a subprocess.
SETTLE_SECONDS = 30.0
STARTING_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

FAST_RECONNECT = {
    "initial_seconds": 0.02,
    "max_seconds": 0.05,
    "websocket_failures": 2,
    "retry_websocket_seconds": 30.0,
}


# --- a server on a real port -------------------------------------------------


@contextmanager
def serving(app: Any) -> Iterator[str]:
    """The app under uvicorn on its own thread, and the URL it answers on.

    A `TestClient` would not do here: the point of these tests is the client's own socket
    and its own HTTP, and both want a port to dial rather than an ASGI callable.
    """
    import uvicorn

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning"))
    thread = threading.Thread(target=server.run, name="runner-test-server", daemon=True)
    thread.start()
    deadline = time.monotonic() + SETTLE_SECONDS
    while not server.started:
        if time.monotonic() > deadline or not thread.is_alive():  # pragma: no cover - a hang
            raise AssertionError("the test server never started")
        time.sleep(0.02)
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        thread.join(SETTLE_SECONDS)


@pytest.fixture()
def server(settings: Settings) -> Iterator[str]:
    """A Blunderbase with no local workers: every run in here belongs to the runner."""
    settings.analysis_workers = False
    settings.runner_heartbeat_seconds = 1.0
    settings.runner_stale_sweep_seconds = 60.0
    with serving(create_app(settings)) as base_url:
        yield base_url


@pytest.fixture(autouse=True)
def _fresh_limiter() -> Iterator[None]:
    runners_service.reset_limiter()
    yield
    runners_service.reset_limiter()


def register(settings: Settings, name: str = "gpu-box", slots: int = 2) -> str:
    """A runner row and its one-time token, the way `blunderbase runners create` mints one."""
    with get_sessionmaker(settings)() as session:
        _runner, token = runners_service.create_runner(session, name, slots=slots)
        return token


def config_for(
    server: str, token: str, tmp_path: Path, *, engines: list[dict[str, Any]] | None = None,
    **changes: Any,
) -> RunnerConfig:
    if engines is None:
        engines = [{"name": "sf-remote", "path": scripted_engine(tmp_path), "tier": "deep"}]
    return RunnerConfig.from_mapping(
        {
            "server": server,
            "token": token,
            "name": "gpu-box",
            "slots": 2,
            "reconnect": FAST_RECONNECT,
            "engines": engines,
            **changes,
        },
        source="<test>",
    )


def scripted_engine(tmp_path: Path, **scenario: Any) -> str:
    """One fake UCI binary, as a command line an `EngineConfig` can carry."""
    return fake_engine_command(
        tmp_path, name="FakeFish 1", options=STOCKFISH_OPTIONS, **scenario
    )


@asynccontextmanager
async def running(client: RunnerClient) -> AsyncIterator[asyncio.Task[int]]:
    """The client's own loop, stopped and awaited however the test leaves it."""
    task = asyncio.ensure_future(client.run())
    try:
        yield task
    finally:
        await client.stop()
        with contextlib.suppress(BaseException):
            await asyncio.wait_for(task, SETTLE_SECONDS)


async def eventually(check: Callable[[], Any], what: str, timeout: float = SETTLE_SECONDS) -> Any:
    deadline = time.monotonic() + timeout
    last: Any = None
    while time.monotonic() < deadline:
        last = check()
        if last:
            return last
        await asyncio.sleep(0.05)
    raise AssertionError(f"{what} never happened (the last look said {last!r})")


def engine_row(settings: Settings, name: str) -> Engine | None:
    from sqlalchemy import select

    with get_sessionmaker(settings)() as session:
        return session.scalars(select(Engine).where(Engine.name == name)).first()


def enqueue(settings: Settings, engine_id: int) -> int:
    """A one-position run bound to the runner's engine, straight into the queue."""
    with get_sessionmaker(settings)() as session:
        run = analysis.request_analysis(session, fen=STARTING_FEN, engine_id=engine_id)
        return run.id


def run_state(settings: Settings, run_id: int) -> tuple[RunStatus, str | None, str | None]:
    with get_sessionmaker(settings)() as session:
        run = analysis.require_run(session, run_id)
        return run.status, run.error, run.stderr


# --- end to end ---------------------------------------------------------------


async def test_a_runner_advertises_its_engines_and_drains_a_run(
    server: str, settings: Settings, tmp_path: Path
) -> None:
    token = register(settings)
    client = RunnerClient(config_for(server, token, tmp_path))

    async with running(client):
        engine = await eventually(
            lambda: engine_row(settings, "sf-remote"), "the engine was registered"
        )
        assert engine.runner_id is not None
        assert engine.path.endswith(".json"), "the ad carries the path on the runner"
        assert engine.version == "FakeFish 1", "the runner's own probe named the binary"
        assert engine.options == {}

        run_id = enqueue(settings, engine.id)
        await eventually(
            lambda: run_state(settings, run_id)[0] is RunStatus.DONE, f"run {run_id} finished"
        )

    with get_sessionmaker(settings)() as session:
        rows = analysis.get_move_evals(session, run_id)
    assert len(rows) == 1
    assert rows[0].best_move_uci == "e2e4"
    assert rows[0].eval_before_cp == 21
    assert rows[0].best_lines == [{"multipv": 1, "cp": 21, "mate": None, "pv": ["e2e4", "e7e5"]}]


async def test_an_engine_that_dies_comes_back_as_a_failure_with_its_last_words(
    server: str, settings: Settings, tmp_path: Path
) -> None:
    token = register(settings)
    path = scripted_engine(tmp_path, go_default={"crash": True, "stderr": "Segmentation fault"})
    client = RunnerClient(
        config_for(server, token, tmp_path, engines=[{"name": "sf-remote", "path": path}])
    )

    async with running(client):
        engine = await eventually(
            lambda: engine_row(settings, "sf-remote"), "the engine was registered"
        )
        run_id = enqueue(settings, engine.id)
        # One retry, so the second crash is what finally fails it.
        await eventually(
            lambda: run_state(settings, run_id)[0] is RunStatus.FAILED, f"run {run_id} failed"
        )

    _status, error, stderr = run_state(settings, run_id)
    assert "analysis failed" in error
    assert "Segmentation fault" in stderr


@pytest.mark.slow
async def test_the_poll_fallback_drains_the_queue_when_the_socket_will_not_open(
    server: str, settings: Settings, tmp_path: Path
) -> None:
    """The socket is broken and the HTTP is not; the work still gets done."""
    token = register(settings)

    async def refused(_config: RunnerConfig) -> Any:
        raise ConnectionRefusedError("this machine cannot hold a socket open")

    config = config_for(server, token, tmp_path, poll_seconds=0.1)
    client = RunnerClient(config, connect=refused)

    async with running(client):
        await eventually(lambda: client.polling, "the runner fell back to polling")
        engine = await eventually(
            lambda: engine_row(settings, "sf-remote"), "the engine was registered over polling"
        )
        run_id = enqueue(settings, engine.id)
        await eventually(
            lambda: run_state(settings, run_id)[0] is RunStatus.DONE, f"run {run_id} finished"
        )

    with get_sessionmaker(settings)() as session:
        assert len(analysis.get_move_evals(session, run_id)) == 1


async def test_check_probes_connects_and_says_what_was_accepted(
    server: str, settings: Settings, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    token = register(settings)
    client = RunnerClient(config_for(server, token, tmp_path))

    status = await client.check()

    printed = capsys.readouterr().out
    assert status == EXIT_OK
    assert "welcomed 'gpu-box'" in printed
    assert "sf-remote: accepted as engine" in printed


async def test_check_refuses_a_token_nobody_minted(
    server: str, settings: Settings, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    client = RunnerClient(config_for(server, "bb_rnr_nonsense", tmp_path))

    status = await client.check()

    assert status == EXIT_CONFIG
    assert "unauthorized" in capsys.readouterr().out


async def test_check_will_not_advertise_an_engine_it_cannot_start(
    server: str, settings: Settings, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    token = register(settings)
    client = RunnerClient(
        config_for(
            server, token, tmp_path, engines=[{"name": "sf-remote", "path": "/nowhere/stockfish"}]
        )
    )

    status = await client.check()

    assert status == EXIT_CONFIG
    assert "nothing to advertise" in capsys.readouterr().out


# --- the reconnect arithmetic --------------------------------------------------


def test_the_backoff_doubles_and_then_holds_at_the_ceiling() -> None:
    delays = backoff_delays(
        Reconnect(initial_seconds=1.0, max_seconds=16.0), rand=lambda: 1.0
    )

    assert [next(delays) for _ in range(7)] == [1.0, 2.0, 4.0, 8.0, 16.0, 16.0, 16.0]


def test_half_of_every_delay_is_jitter() -> None:
    """A fleet coming back together must not dial in lockstep."""
    reconnect = Reconnect(initial_seconds=1.0, max_seconds=16.0)
    earliest = backoff_delays(reconnect, rand=lambda: 0.0)
    latest = backoff_delays(reconnect, rand=lambda: 1.0)

    assert [next(earliest) for _ in range(4)] == [0.5, 1.0, 2.0, 4.0]
    assert [next(latest) for _ in range(4)] == [1.0, 2.0, 4.0, 8.0]


# --- a socket the test writes ---------------------------------------------------


class ScriptedSocket:
    """One connection, with the runner's outbox readable and its inbox writable."""

    def __init__(self) -> None:
        self.incoming: asyncio.Queue[Any] = asyncio.Queue()
        self.sent: list[dict[str, Any]] = []
        self.closed = False

    async def send(self, text: str) -> None:
        self.sent.append(protocol.decode(text))

    async def recv(self) -> str:
        item = await self.incoming.get()
        if isinstance(item, BaseException):
            raise item
        return protocol.encode(item)

    async def close(self) -> None:
        self.closed = True
        # A close has to unblock a receive, exactly as a real socket's does.
        self.incoming.put_nowait(ConnectionResetError("the link was closed"))

    def push(self, frame: dict[str, Any] | BaseException) -> None:
        self.incoming.put_nowait(frame)

    def of_type(self, kind: str) -> list[dict[str, Any]]:
        return [frame for frame in self.sent if frame.get("type") == kind]

    async def wait_for(self, kind: str, timeout: float = 10.0) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            found = self.of_type(kind)
            if found:
                return found[-1]
            await asyncio.sleep(0.01)
        raise AssertionError(f"the runner never sent a {kind} (it sent {self.kinds()})")

    def kinds(self) -> list[str]:
        return [str(frame.get("type")) for frame in self.sent]


class Sockets:
    """Hands out one `ScriptedSocket` per connection attempt, and remembers them all."""

    def __init__(self) -> None:
        self.opened: list[ScriptedSocket] = []
        self.attempts = 0

    async def __call__(self, _config: RunnerConfig) -> ScriptedSocket:
        self.attempts += 1
        socket = ScriptedSocket()
        self.opened.append(socket)
        return socket

    async def latest(self, index: int, timeout: float = 10.0) -> ScriptedSocket:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if len(self.opened) > index:
                return self.opened[index]
            await asyncio.sleep(0.01)
        raise AssertionError(f"only {len(self.opened)} connection(s) were ever opened")


def closed_with(code: int) -> Exception:
    """What websockets raises when the far end hangs up with a close code of its own.

    A refusal at the handshake never gets an `error` frame down the wire — the server just
    closes — so this is the shape the client actually has to read the refusal out of.
    """
    from websockets.exceptions import ConnectionClosedError
    from websockets.frames import Close

    return ConnectionClosedError(Close(code, str(protocol.CLOSE_REASONS.get(code, ""))), None)


def welcome(**changes: Any) -> dict[str, Any]:
    frame = protocol.welcome(
        runner_id=3,
        runner="gpu-box",
        server_version="0.1.0",
        slots=2,
        heartbeat_seconds=0.05,
        engines=[protocol.accepted_engine("sf-remote", 7, True)],
    )
    return {**frame, **changes}


def dispatch(
    run_id: int, token: str, *, engine: str = "sf-remote", **plan_changes: Any
) -> dict[str, Any]:
    plan = analysis.RunPlan(
        run_id=run_id,
        game_id=None,
        fen=STARTING_FEN,
        variant="standard",
        initial_fen=STARTING_FEN,
        moves_uci=(),
        moves_san=(),
        position_ids=(None,),
        ply_start=0,
        ply_end=0,
        nodes=1000,
        depth=None,
        multipv=1,
        thresholds=analysis.Thresholds(inaccuracy=10.0, mistake=20.0, blunder=30.0),
        **plan_changes,
    )
    return protocol.run_dispatch(
        run_id=run_id,
        attempt_token=token,
        engine=engine,
        plan=protocol.encode_plan(plan),
    )


def scripted_client(tmp_path: Path, sockets: Sockets, **scenario: Any) -> RunnerClient:
    config = RunnerConfig.from_mapping(
        {
            "server": "http://127.0.0.1:1",
            "token": "bb_rnr_x",
            "name": "gpu-box",
            "slots": 2,
            "reconnect": FAST_RECONNECT,
            "engines": [{"name": "sf-remote", "path": scripted_engine(tmp_path, **scenario)}],
        },
        source="<test>",
    )
    return RunnerClient(config, connect=sockets)


async def test_the_hello_carries_the_engines_this_machine_probed(
    tmp_path: Path,
) -> None:
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        hello = await socket.wait_for(protocol.HELLO)

    assert hello["proto"] == protocol.PROTO_VERSION
    assert (hello["runner"], hello["slots"], hello["active_runs"]) == ("gpu-box", 2, [])
    advertised = hello["engines"][0]
    assert advertised["name"] == "sf-remote"
    assert advertised["version"] == "FakeFish 1"
    assert advertised["streams"] is True
    assert {option["name"] for option in advertised["declared_options"]} >= {"Threads", "Hash"}


async def test_a_ping_is_answered_with_the_stamp_it_carried(tmp_path: Path) -> None:
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(protocol.ping(1756209600.5))
        pong = await socket.wait_for(protocol.PONG)

    assert pong == {"type": protocol.PONG, "t": 1756209600.5}


async def test_a_run_is_computed_and_answered_with_its_evaluations(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Progress doubles as the run's heartbeat, so it goes out while nothing has moved.

    The search is held until a beat has been seen. A run that is over within one heartbeat
    owes nobody any progress, and on a loaded machine this one sometimes was.
    """
    real = analysis.analyse_plan
    beaten = threading.Event()

    def held(*args: Any, **kwargs: Any) -> Any:
        assert beaten.wait(10.0), "no beat went out while the search was held"
        return real(*args, **kwargs)

    monkeypatch.setattr(analysis, "analyse_plan", held)
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(dispatch(12, "9f3c1a"))
        beat = await socket.wait_for(protocol.RUN_PROGRESS)
        beaten.set()
        answer = await socket.wait_for(protocol.RUN_COMPLETE)

    assert (beat["run_id"], beat["attempt_token"], beat["done"]) == (12, "9f3c1a", 0)
    assert (answer["run_id"], answer["attempt_token"]) == (12, "9f3c1a")
    assert answer["evals"][0]["best_move_uci"] == "e2e4"


async def test_a_fill_with_no_maia_to_ask_is_failed_rather_than_answered(tmp_path: Path) -> None:
    """A fill is nothing but its Maia pass. Answered as done, the server would count its
    levels as asked for and "fill in missing levels" would never try them again."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(dispatch(12, "9f3c1a", maia_only=True, maia_elos=(1500,)))
        failure = await socket.wait_for(protocol.RUN_FAILED)

    assert failure["run_id"] == 12
    assert failure["retry"] is True
    assert not socket.of_type(protocol.RUN_COMPLETE)


async def test_a_run_for_an_engine_this_machine_does_not_have_is_failed_by_name(
    tmp_path: Path,
) -> None:
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(dispatch(12, "9f3c1a", engine="sf-elsewhere"))
        failure = await socket.wait_for(protocol.RUN_FAILED)

    assert "'sf-elsewhere' is not a search engine this runner has" in failure["error"]
    assert failure["retry"] is True


@pytest.mark.slow
async def test_a_cancel_stops_the_search_and_is_confirmed(tmp_path: Path) -> None:
    sockets = Sockets()
    # Long enough that the cancel lands while the engine is still thinking.
    client = scripted_client(tmp_path, sockets, go_default={"delay": 5.0, "bestmove": "e2e4"})

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(dispatch(12, "9f3c1a"))
        await eventually(lambda: 12 in client.runs, "the run reached a slot")
        socket.push(protocol.run_cancel(run_id=12, reason="preempted"))
        confirmed = await socket.wait_for(protocol.RUN_CANCELLED)

    assert confirmed["run_id"] == 12
    assert client.runs == {}
    assert protocol.RUN_COMPLETE not in socket.kinds(), "an abandoned run reports nothing"


@pytest.mark.slow
async def test_a_reconnect_says_what_it_is_still_executing(tmp_path: Path) -> None:
    """The server reconciles against this list; a run left out of it goes back to the queue."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets, go_default={"delay": 5.0, "bestmove": "e2e4"})

    async with running(client):
        first = await sockets.latest(0)
        await first.wait_for(protocol.HELLO)
        first.push(welcome())
        first.push(dispatch(12, "9f3c1a"))
        await eventually(lambda: 12 in client.runs, "the run reached a slot")

        first.push(ConnectionResetError("the socket dropped"))
        second = await sockets.latest(1)
        hello = await second.wait_for(protocol.HELLO)

    assert hello["active_runs"] == [{"run_id": 12, "attempt_token": "9f3c1a"}]


@pytest.mark.slow
async def test_a_run_the_server_takes_back_at_the_welcome_is_dropped(tmp_path: Path) -> None:
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets, go_default={"delay": 5.0, "bestmove": "e2e4"})

    async with running(client):
        first = await sockets.latest(0)
        await first.wait_for(protocol.HELLO)
        first.push(welcome())
        first.push(dispatch(12, "9f3c1a"))
        await eventually(lambda: 12 in client.runs, "the run reached a slot")

        first.push(ConnectionResetError("the socket dropped"))
        second = await sockets.latest(1)
        await second.wait_for(protocol.HELLO)
        second.push(welcome(cancelled_runs=[12]))
        await eventually(lambda: client.runs == {}, "the run was let go")

    assert protocol.RUN_COMPLETE not in second.kinds()


async def test_a_protocol_the_server_will_not_speak_stops_the_process(tmp_path: Path) -> None:
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    task = asyncio.ensure_future(client.run())
    try:
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(
            protocol.error(
                protocol.ERROR_PROTO_MISMATCH, "this server speaks runner protocol 2", fatal=True
            )
        )
        status = await asyncio.wait_for(task, SETTLE_SECONDS)
    finally:
        await client.stop()

    assert status == EXIT_REFUSED, "a version skew is worth telling apart from a bad password"


async def test_a_token_the_server_refuses_stops_the_process(tmp_path: Path) -> None:
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    task = asyncio.ensure_future(client.run())
    try:
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(
            protocol.error(protocol.ERROR_UNAUTHORIZED, "that is not a runner token", fatal=True)
        )
        status = await asyncio.wait_for(task, SETTLE_SECONDS)
    finally:
        await client.stop()

    assert status == EXIT_CONFIG


async def test_a_link_closed_as_unauthorized_stops_the_process(tmp_path: Path) -> None:
    """The same refusal, spelled as a close code: the server hangs up at the handshake."""
    attempts = 0

    async def hung_up(_config: RunnerConfig) -> Any:
        nonlocal attempts
        attempts += 1
        raise closed_with(protocol.WS_CLOSE_UNAUTHORIZED)

    sockets = Sockets()
    client = RunnerClient(scripted_client(tmp_path, sockets).config, connect=hung_up)

    status = await asyncio.wait_for(client.run(), SETTLE_SECONDS)

    assert status == EXIT_CONFIG
    assert attempts == 1, "a token the server does not know is not worth a second dial"


async def test_a_rate_limit_before_any_welcome_stops_the_process(tmp_path: Path) -> None:
    """A lockout on first contact is what a wrong token earns, and retrying only feeds it."""
    attempts = 0

    async def hung_up(_config: RunnerConfig) -> Any:
        nonlocal attempts
        attempts += 1
        raise closed_with(protocol.WS_CLOSE_RATE_LIMITED)

    sockets = Sockets()
    client = RunnerClient(scripted_client(tmp_path, sockets).config, connect=hung_up)

    status = await asyncio.wait_for(client.run(), SETTLE_SECONDS)

    assert status == EXIT_CONFIG
    assert attempts == 1


async def test_a_rate_limit_after_a_welcome_is_only_a_reconnect(tmp_path: Path) -> None:
    """Past the welcome the token is proved good, whatever the server is doing to itself."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client) as task:
        first = await sockets.latest(0)
        await first.wait_for(protocol.HELLO)
        # Welcomed first: the queue is FIFO, so the close lands behind it.
        first.push(welcome())
        first.push(closed_with(protocol.WS_CLOSE_RATE_LIMITED))
        second = await sockets.latest(1)
        await second.wait_for(protocol.HELLO)

        assert not task.done(), "a session that worked is not given up on"


async def test_too_many_wrong_tokens_exit_as_a_wrong_token(tmp_path: Path) -> None:
    """The server says it in an `error` frame first. 2 would read as a version that is off."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    task = asyncio.ensure_future(client.run())
    try:
        socket = await sockets.latest(0)
        socket.push(protocol.error(protocol.ERROR_RATE_LIMITED, "too many attempts", fatal=True))
        status = await asyncio.wait_for(task, SETTLE_SECONDS)
    finally:
        await client.stop()

    assert status == EXIT_CONFIG


async def test_a_runner_whose_place_was_taken_stays_away_for_a_while(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """Two machines on one token would otherwise throw each other out without end."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)
    waited: list[float] = []

    async def pause(seconds: float) -> None:
        waited.append(seconds)

    client._pause = pause  # type: ignore[method-assign]

    async with running(client):
        first = await sockets.latest(0)
        first.push(welcome())
        first.push(closed_with(protocol.WS_CLOSE_DUPLICATE))
        await sockets.latest(1)

    assert waited[0] == DUPLICATE_PAUSE
    assert (
        "another runner connected with this token (4409). Each machine needs its own; "
        "trying again in 60 seconds" in caplog.messages
    )


async def test_a_server_restarting_is_still_only_a_reconnect(tmp_path: Path) -> None:
    """1012 says the server is going away and coming back, which is what dialling again is for."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client) as task:
        first = await sockets.latest(0)
        await first.wait_for(protocol.HELLO)
        first.push(closed_with(1012))
        second = await sockets.latest(1)
        await second.wait_for(protocol.HELLO)

        assert not task.done()


async def test_enough_socket_failures_and_the_runner_starts_polling(tmp_path: Path) -> None:
    attempts = 0

    async def refused(_config: RunnerConfig) -> Any:
        nonlocal attempts
        attempts += 1
        raise ConnectionRefusedError("no socket here")

    posted: list[str] = []

    class Poller:
        async def __aenter__(self) -> Poller:
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def post(self, url: str, json: dict[str, Any]) -> Any:
            posted.append(url)
            raise ConnectionRefusedError("nor here, but the runner keeps trying")

    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)
    client = RunnerClient(client.config, connect=refused, http=lambda _config: Poller())

    async with running(client):
        await eventually(lambda: client.polling, "the runner fell back to polling")
        await eventually(lambda: posted, "the runner polled")

    assert attempts == client.config.reconnect.websocket_failures
    assert posted[0].endswith("/runner/poll")


async def test_a_runner_without_a_limit_makes_room_for_the_servers_number(
    tmp_path: Path,
) -> None:
    """The app says how many jobs, at the welcome and again whenever it changes. A pool that
    stayed at one would take the extra jobs and let them wait behind the first."""
    sockets = Sockets()
    limited = scripted_client(tmp_path, sockets).config
    client = RunnerClient(replace(limited, slots=None), connect=sockets)

    async with running(client):
        socket = await sockets.latest(0)
        hello = await socket.wait_for(protocol.HELLO)
        assert hello["slots"] is None

        socket.push(welcome(slots=2))
        await eventually(lambda: client.pool.concurrency == 2, "the welcome made room")
        socket.push(protocol.set_slots(5))
        await eventually(lambda: client.pool.concurrency == 5, "the change made room")

        # A lowered number is the server's to keep: it hands out less. Shrinking under runs
        # that are still going would make a board wait for all of them.
        socket.push(protocol.set_slots(1))
        socket.push(protocol.ping(7.0))
        await socket.wait_for(protocol.PONG)
        assert client.pool.concurrency == 5


async def test_a_runner_makes_room_for_what_an_older_server_hands_it(tmp_path: Path) -> None:
    """A server from before `set_slots` says nothing when its number is raised. It hands over
    more, and a second run or a board left waiting for the first reads as running forever."""
    sockets = Sockets()
    limited = scripted_client(tmp_path, sockets, go_default={"hold": True, "bestmove": "e2e4"})
    client = RunnerClient(replace(limited.config, slots=None), connect=sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome(slots=1))
        socket.push(dispatch(12, "9f3c1a"))
        socket.push(dispatch(13, "77b0de"))
        await eventually(lambda: client.pool.active == 2, "both runs are searching")
        socket.push(
            protocol.stream_open(
                session_id="str_7f3c", engine="sf-remote", fen=STARTING_FEN, interval_ms=1
            )
        )
        await socket.wait_for(protocol.STREAM_STARTED)


async def test_a_polling_runner_makes_room_for_the_number_in_the_answer(tmp_path: Path) -> None:
    posted: list[dict[str, Any]] = []

    class Answer:
        status_code = 200

        def json(self) -> dict[str, Any]:
            return {"runner_id": 3, "poll_seconds": 0.05, "slots": 4}

    class Poller:
        async def __aenter__(self) -> Poller:
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def post(self, _url: str, json: dict[str, Any]) -> Any:
            posted.append(json)
            return Answer()

    async def refused(_config: RunnerConfig) -> Any:
        raise ConnectionRefusedError("no socket here")

    limited = scripted_client(tmp_path, Sockets()).config
    client = RunnerClient(
        replace(limited, slots=None), connect=refused, http=lambda _config: Poller()
    )

    async with running(client):
        await eventually(lambda: client.pool.concurrency == 4, "the answer made room")

    # Left out, not null: a server from before this would refuse a null.
    assert not {"slots", "free_slots"} & set(posted[0])


async def test_a_number_raised_in_the_app_runs_more_at_once_without_a_restart(
    server: str, settings: Settings, tmp_path: Path
) -> None:
    """End to end: the owner's PATCH, the real server and the real runner. `active` is what
    counts: runs handed over and left waiting for a process would not be any faster."""
    token = register(settings, slots=1)
    path = scripted_engine(tmp_path, go_default={"hold": True, "bestmove": "e2e4"})
    config = config_for(
        server, token, tmp_path, engines=[{"name": "sf-remote", "path": path}], slots=None
    )
    client = RunnerClient(config)

    async with running(client), httpx.AsyncClient(base_url=server) as owner:
        signed_in = await owner.post("/auth/setup", json={"password": OWNER_PASSWORD})
        assert signed_in.status_code == 200, signed_in.text
        engine = await eventually(
            lambda: engine_row(settings, "sf-remote"), "the engine was registered"
        )
        for _ in range(2):
            enqueue(settings, engine.id)
        await eventually(lambda: client.pool.active == 1, "the first run started")
        assert len(client.runs) == 1, "one at once is what the app says"

        raised = await owner.patch(f"/runners/{engine.runner_id}", json={"slots": 2})
        assert raised.status_code == 200, raised.text

        await eventually(lambda: client.pool.active == 2, "both runs are searching")


async def test_a_session_that_was_welcomed_and_then_dropped_is_not_a_socket_failure(
    tmp_path: Path,
) -> None:
    """`websocket_failures` counts failures to *connect*. A server restart closes with 1012
    and a proxy with nothing at all, and neither says the socket does not work — falling
    back on them costs this machine its analysis boards for no reason at all."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)
    drops = client.config.reconnect.websocket_failures * 2

    async with running(client):
        for attempt in range(drops):
            socket = await sockets.latest(attempt)
            await socket.wait_for(protocol.HELLO)
            # Welcomed first: the queue is FIFO, so the drop lands behind it.
            socket.push(welcome())
            socket.push(ConnectionResetError("the server was redeployed"))
        # It kept dialling the socket rather than reaching for the fallback.
        await sockets.latest(drops)
        assert client.polling is False


# --- a proxy in between -----------------------------------------------------------


class Page:
    """An answer that did not come from Blunderbase."""

    def __init__(self, status: int, location: str | None = None) -> None:
        self.status_code = status
        self.headers = {} if location is None else {"location": location}
        self.text = "<!doctype html>"

    def json(self) -> Any:
        return json.loads(self.text)


def polling_client(
    tmp_path: Path, server: str, answer: Callable[[], Any], posted: list[float]
) -> RunnerClient:
    """A runner that cannot open a socket, polling something that answers with `answer()`."""

    class Poller:
        async def __aenter__(self) -> Poller:
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def post(self, _url: str, json: dict[str, Any]) -> Any:
            posted.append(time.monotonic())
            return answer()

    async def refused(_config: RunnerConfig) -> Any:
        raise ConnectionRefusedError("no socket here")

    config = replace(scripted_client(tmp_path, Sockets()).config, server=server, poll_seconds=0.1)
    return RunnerClient(config, connect=refused, http=lambda _config: Poller())


async def test_a_polling_runner_sent_to_another_address_stops_and_names_it(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    posted: list[float] = []
    client = polling_client(
        tmp_path,
        "http://owner:hunter2@blunderbase.example.com",
        lambda: Page(301, "https://blunderbase.example.com/runner/poll"),
        posted,
    )

    status = await asyncio.wait_for(client.run(), SETTLE_SECONDS)

    assert status == EXIT_CONFIG
    assert len(posted) == 1, "every further one would carry the token unencrypted"
    assert (
        "http://blunderbase.example.com redirects to https://blunderbase.example.com. "
        "Change server: in runner.yaml to that address" in caplog.messages
    )


@pytest.mark.parametrize(
    ("server", "answer", "said"),
    [
        (
            "https://blunderbase.example.com",
            Page(302, "https://sign-in.example.com/login?state=secret"),
            "to https://sign-in.example.com, which",
        ),
        # Down to plain http is never the address to write down.
        (
            "https://blunderbase.example.com",
            Page(301, "http://blunderbase.example.com/runner/poll"),
            "to http://blunderbase.example.com, which",
        ),
        ("https://blunderbase.example.com", Page(302, "/runner/poll"), "/runner/ through"),
        ("https://blunderbase.example.com", Page(200), "a page instead of an answer (200)"),
    ],
)
async def test_a_page_in_front_of_the_server_is_waited_out_between_polls(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, server: str, answer: Page, said: str
) -> None:
    posted: list[float] = []
    client = polling_client(tmp_path, server, lambda: answer, posted)

    async with running(client) as task:
        await eventually(lambda: len(posted) >= 3, "the runner kept polling")
        assert not task.done()

    assert posted[2] - posted[0] >= 0.15, "it pauses between polls"
    assert said in caplog.text
    assert "secret" not in caplog.text


async def test_a_poll_session_that_breaks_is_not_started_again_at_once(tmp_path: Path) -> None:
    """An answer nobody can read ends the session; it must not end the waiting too."""
    happened: list[str] = []

    class Nonsense(Page):
        def json(self) -> Any:
            happened.append("poll")
            return {"slots": "a few"}

    client = polling_client(tmp_path, "https://b.example", lambda: Nonsense(200), [])
    pause = client._pause

    async def noted(seconds: float) -> None:
        happened.append("pause")
        await pause(seconds)

    client._pause = noted  # type: ignore[method-assign]

    async with running(client):
        await eventually(lambda: happened.count("poll") >= 4, "the runner tried again")

    assert ("poll", "poll") not in set(pairwise(happened))


@pytest.mark.parametrize("check", [False, True])
async def test_a_redirected_socket_stops_the_runner_at_the_first_dial(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
    check: bool,
) -> None:
    """Over the real library: websockets refuses to follow a redirect from ws to https."""
    asked: list[str] = []

    async def redirect(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        head = (await reader.readuntil(b"\r\n\r\n")).decode()
        path = head.split()[1]
        asked.append(path)
        writer.write(
            f"HTTP/1.1 308 Permanent Redirect\r\nLocation: https://bb.example.com{path}\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n".encode()
        )
        await writer.drain()
        writer.close()

    proxy = await asyncio.start_server(redirect, "127.0.0.1", 0)
    port = proxy.sockets[0].getsockname()[1]
    server = f"http://127.0.0.1:{port}"
    client = RunnerClient(config_for(server, "bb_rnr_token", tmp_path))
    async with proxy:
        status = await asyncio.wait_for(client.check() if check else client.run(), SETTLE_SECONDS)

    assert status == EXIT_CONFIG
    assert asked == ["/runner/ws"]
    said = capsys.readouterr().out if check else caplog.text
    assert (
        f"{server} redirects to https://bb.example.com. "
        "Change server: in runner.yaml to that address" in said
    )


@pytest.mark.slow
async def test_polling_goes_back_to_the_socket_when_the_retry_window_runs_out(
    tmp_path: Path,
) -> None:
    """The fallback is a fallback, not a decision: the socket is worth another try."""
    sockets = Sockets()
    base = scripted_client(tmp_path, sockets)
    config = RunnerConfig.from_mapping(
        {
            "server": base.config.server,
            "token": base.config.token,
            "name": base.config.name,
            "reconnect": {**FAST_RECONNECT, "websocket_failures": 1,
                          "retry_websocket_seconds": 0.05},
            "engines": [{"name": engine.name, "path": engine.path} for engine in
                        base.config.engines],
        },
        source="<test>",
    )

    attempts = 0

    async def refused(_config: RunnerConfig) -> Any:
        nonlocal attempts
        attempts += 1
        raise ConnectionRefusedError("no socket here")

    class Poller:
        async def __aenter__(self) -> Poller:
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def post(self, _url: str, json: dict[str, Any]) -> Any:
            raise ConnectionRefusedError("nor here")

    client = RunnerClient(config, connect=refused, http=lambda _config: Poller())

    async with running(client):
        await eventually(lambda: client.polling, "the runner fell back to polling")
        await eventually(lambda: attempts >= 3, "the socket was tried again")

    assert attempts >= 3


# --- analysis boards --------------------------------------------------------------

AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"

# One reply per `go`, each holding the search open until `stop` — which is what
# `go infinite` looks like — and each answering with a move legal on its own board.
HOLDING = [
    {
        "info": ["depth 12 score cp 31 nodes 4000 nps 8000 time 500 pv e2e4 e7e5"],
        "hold": True,
        "bestmove": "e2e4",
    },
    {
        "info": ["depth 9 score cp -18 nodes 2500 nps 5000 time 500 pv e7e5 g1f3"],
        "hold": True,
        "bestmove": "e7e5",
    },
]


async def snapshot_where(
    socket: ScriptedSocket, check: Callable[[dict[str, Any]], bool], timeout: float = 10.0
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for frame in socket.of_type(protocol.STREAM_SNAPSHOT):
            if check(frame):
                return frame
        await asyncio.sleep(0.02)
    raise AssertionError("no snapshot of that position ever arrived")


async def test_a_board_is_opened_moved_and_closed_on_the_same_engine(tmp_path: Path) -> None:
    """The runner's half of infinite analysis, in the protocol's own vocabulary."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets, go=HOLDING)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(
            protocol.stream_open(
                session_id="str_7f3c",
                engine="sf-remote",
                fen=STARTING_FEN,
                multipv=1,
                interval_ms=1,
            )
        )
        started = await socket.wait_for(protocol.STREAM_STARTED)
        first = await snapshot_where(socket, lambda frame: bool(frame["lines"]))

        socket.push(protocol.stream_restart(session_id="str_7f3c", fen=AFTER_E4))
        moved = await snapshot_where(
            socket, lambda frame: bool(frame["lines"]) and frame["lines"][0]["cp"] == -18
        )

        socket.push(protocol.stream_close(session_id="str_7f3c", reason="closed"))
        closed = await socket.wait_for(protocol.STREAM_CLOSED)

    assert (started["session_id"], started["engine"]) == ("str_7f3c", "sf-remote")
    assert first["depth"] == 12
    assert first["lines"][0] == {"multipv": 1, "cp": 31, "mate": None, "pv": ["e2e4", "e7e5"]}
    # A position change is stop-and-go on the same slot; the runner never gave the engine up.
    assert moved["lines"][0]["pv"] == ["e7e5", "g1f3"]
    assert moved["seq"] > first["seq"]
    assert closed["reason"] == "closed"
    assert client.streams == {}


async def test_a_board_on_an_engine_this_machine_has_not_got_is_refused_at_once(
    tmp_path: Path,
) -> None:
    """A board that cannot be served must be told, not left waiting for a first snapshot."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(
            protocol.stream_open(
                session_id="str_7f3c", engine="sf-elsewhere", fen=STARTING_FEN
            )
        )
        refused = await socket.wait_for(protocol.STREAM_CLOSED)

    assert refused["reason"] == "engine_failed"
    assert "sf-elsewhere" in refused["error"]
    assert protocol.STREAM_STARTED not in socket.kinds()


async def test_closing_a_board_that_is_still_waiting_for_an_engine_does_not_stall_the_link(
    tmp_path: Path,
) -> None:
    """A close is awaited on the receive loop. A task still queued behind the pool's
    semaphore reads neither of the session's flags, so waiting for it would cost this
    runner its pongs — and a runner that stops answering is one the server drops."""
    sockets = Sockets()
    config = RunnerConfig.from_mapping(
        {
            "server": "http://127.0.0.1:1",
            "token": "bb_rnr_x",
            "name": "gpu-box",
            # One slot, so the second board has nowhere to go until the first lets go.
            "slots": 1,
            "reconnect": FAST_RECONNECT,
            "engines": [{"name": "sf-remote", "path": scripted_engine(tmp_path, go=HOLDING)}],
        },
        source="<test>",
    )
    client = RunnerClient(config, connect=sockets)

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(
            protocol.stream_open(
                session_id="str_one", engine="sf-remote", fen=STARTING_FEN, interval_ms=1
            )
        )
        await socket.wait_for(protocol.STREAM_STARTED)

        socket.push(
            protocol.stream_open(
                session_id="str_two", engine="sf-remote", fen=AFTER_E4, interval_ms=1
            )
        )
        await eventually(lambda: "str_two" in client.streams, "the second board was taken on")
        socket.push(protocol.stream_close(session_id="str_two", reason="closed"))
        socket.push(protocol.ping(1756209600.5))

        pong = await socket.wait_for(protocol.PONG)

    assert pong["t"] == 1756209600.5
    assert "str_two" not in client.streams


async def test_the_hello_says_what_this_runner_can_do_beyond_the_baseline(
    tmp_path: Path,
) -> None:
    """A server tells an older runner from a newer one by this list, not by the version."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets)

    async with running(client):
        socket = await sockets.latest(0)
        hello = await socket.wait_for(protocol.HELLO)

    assert set(hello["features"]) == set(protocol.FEATURES)


async def test_a_stream_over_a_shortlist_searches_those_moves_only(tmp_path: Path) -> None:
    """`root_moves` on the frame is UCI `searchmoves` on the engine — a correspondence
    search over the candidates the owner shortlisted."""
    sockets = Sockets()
    log = tmp_path / "engine.log"
    client = scripted_client(tmp_path, sockets, go=HOLDING, log=str(log))

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(
            protocol.stream_open(
                session_id="corr:7",
                engine="sf-remote",
                fen=STARTING_FEN,
                multipv=1,
                interval_ms=1,
                root_moves=["e2e4", "d2d4"],
            )
        )
        await socket.wait_for(protocol.STREAM_STARTED)
        await snapshot_where(socket, lambda frame: bool(frame["lines"]))
        socket.push(protocol.stream_close(session_id="corr:7", reason="closed"))
        await socket.wait_for(protocol.STREAM_CLOSED)

    go = [line for line in commands(log, "go") if "searchmoves" in line]
    assert go, commands(log, "go")
    assert go[0].endswith("searchmoves e2e4 d2d4")


async def test_a_paused_stream_keeps_its_engine_and_resumes_on_the_same_process(
    tmp_path: Path,
) -> None:
    """Warm pause on a runner: the process is parked out of the pool, hash and all, and
    the resume drives that same process rather than starting another."""
    sockets = Sockets()
    log = tmp_path / "engine.log"
    client = scripted_client(tmp_path, sockets, go=HOLDING, log=str(log))

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(
            protocol.stream_open(
                session_id="corr:9", engine="sf-remote", fen=STARTING_FEN, interval_ms=1
            )
        )
        await socket.wait_for(protocol.STREAM_STARTED)
        await snapshot_where(socket, lambda frame: bool(frame["lines"]))

        socket.push(protocol.stream_pause(session_id="corr:9"))
        paused = await socket.wait_for(protocol.STREAM_PAUSED)
        # Parked: still a session here, no longer a process in the pool's count.
        assert "corr:9" in client.streams
        assert client.streams["corr:9"].held is not None
        assert client.pool.warm() == []

        before = len(socket.of_type(protocol.STREAM_STARTED))
        socket.push(protocol.stream_resume(session_id="corr:9", fen=AFTER_E4))
        await eventually(
            lambda: len(socket.of_type(protocol.STREAM_STARTED)) > before, "the resume started"
        )
        moved = await snapshot_where(
            socket, lambda frame: bool(frame["lines"]) and frame["lines"][0]["cp"] == -18
        )

        socket.push(protocol.stream_close(session_id="corr:9", reason="closed"))
        closed = await socket.wait_for(protocol.STREAM_CLOSED)

    assert paused["warm"] is True
    assert moved["lines"][0]["pv"] == ["e7e5", "g1f3"]
    assert closed["reason"] == "closed"
    assert client.streams == {}
    # One process searched the whole of it: the pause kept it, the resume reused it. (The
    # other pid in the log is the probe the runner ran at start-up.)
    assert len({entry["pid"] for entry in read_log(log) if entry["cmd"].startswith("go")}) == 1


async def test_closing_a_parked_stream_quits_the_process_it_kept(tmp_path: Path) -> None:
    sockets = Sockets()
    log = tmp_path / "engine.log"
    client = scripted_client(tmp_path, sockets, go=HOLDING, log=str(log))

    async with running(client):
        socket = await sockets.latest(0)
        await socket.wait_for(protocol.HELLO)
        socket.push(welcome())
        socket.push(
            protocol.stream_open(
                session_id="corr:11", engine="sf-remote", fen=STARTING_FEN, interval_ms=1
            )
        )
        await socket.wait_for(protocol.STREAM_STARTED)
        socket.push(protocol.stream_pause(session_id="corr:11"))
        await socket.wait_for(protocol.STREAM_PAUSED)

        socket.push(protocol.stream_close(session_id="corr:11", reason="closed"))
        closed = await socket.wait_for(protocol.STREAM_CLOSED)
        await eventually(
            lambda: any(entry["cmd"] == "quit" for entry in read_log(log)), "the process quit"
        )

    assert closed["session_id"] == "corr:11"
    assert client.streams == {}


async def test_a_board_does_not_outlive_the_link_it_was_opened_on(tmp_path: Path) -> None:
    """The server ends the session when the runner drops, so holding the engine is waste."""
    sockets = Sockets()
    client = scripted_client(tmp_path, sockets, go=HOLDING)

    async with running(client):
        first = await sockets.latest(0)
        await first.wait_for(protocol.HELLO)
        first.push(welcome())
        first.push(
            protocol.stream_open(
                session_id="str_7f3c", engine="sf-remote", fen=STARTING_FEN, interval_ms=1
            )
        )
        await first.wait_for(protocol.STREAM_STARTED)

        first.push(ConnectionResetError("the socket dropped"))
        await sockets.latest(1)
        await eventually(lambda: client.streams == {}, "the board was given up")


# --- the console script ----------------------------------------------------------


def test_the_entrypoint_refuses_a_configuration_it_cannot_read(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners import entrypoint

    monkeypatch.delenv("BLUNDERBASE_RUNNER_CONFIG", raising=False)

    status = entrypoint.main(["--config", str(tmp_path / "absent.yaml")])

    assert status == EXIT_CONFIG
    assert "no such file" in capsys.readouterr().err


def test_the_entrypoint_answers_version_without_a_configuration() -> None:
    from backend.runners import entrypoint

    with pytest.raises(SystemExit) as exited:
        entrypoint.main(["--version"])

    assert exited.value.code == 0


# --- dialling out ----------------------------------------------------------------


def test_open_socket_only_passes_ssl_for_the_unverified_case(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """websockets>=14 reads an explicit `ssl=None` as "no TLS" and refuses it for wss://,
    so the ordinary verified connection must leave the argument out entirely."""
    import ssl as ssl_module

    import websockets.asyncio.client

    from backend.runners.client import open_socket

    calls: list[tuple[str, dict[str, Any]]] = []

    async def fake_connect(uri: str, **kwargs: Any) -> object:
        calls.append((uri, kwargs))
        return object()

    monkeypatch.setattr(websockets.asyncio.client, "connect", fake_connect)

    def dial(server: str, **changes: Any) -> tuple[str, dict[str, Any]]:
        config = config_for(server, "bb_rnr_token", tmp_path, **changes)
        asyncio.run(open_socket(config))
        return calls[-1]

    uri, kwargs = dial("https://blunderbase.example")
    assert uri == "wss://blunderbase.example/runner/ws"
    assert "ssl" not in kwargs

    uri, kwargs = dial("http://blunderbase.example")
    assert uri == "ws://blunderbase.example/runner/ws"
    assert "ssl" not in kwargs

    uri, kwargs = dial("https://blunderbase.example", verify_tls=False)
    assert isinstance(kwargs["ssl"], ssl_module.SSLContext)
    assert kwargs["ssl"].verify_mode == ssl_module.CERT_NONE
