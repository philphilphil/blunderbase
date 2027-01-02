"""Setting up the built-in Maia: the download, the engine row it becomes, and changing size."""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import EngineKind, EngineRole
from backend.db.migrate import upgrade_to_head
from backend.db.models import Engine, Runner
from backend.db.session import get_sessionmaker
from backend.services import app_settings, engines, events, maia_model
from tests.conftest import running_app
from tests.maia_models import write_model
from tests.test_analysis_service import _engine


@pytest.fixture()
def session(settings: Settings) -> Iterator[Session]:
    """A library in a file, because the download writes to it from a thread of its own."""
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        yield session


@pytest.fixture()
def files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    """The three sizes, each a tiny model with a checksum of its own."""
    contents, models = {}, []
    for index, model in enumerate(maia_model.MODELS):
        raw = write_model(tmp_path / "source" / model.file.name, extra=index).read_bytes()
        contents[model.size] = raw
        file = replace(model.file, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        models.append(replace(model, file=file))
    monkeypatch.setattr(maia_model, "MODELS", tuple(models))
    monkeypatch.setattr(maia_model, "BY_SIZE", {model.size: model for model in models})
    monkeypatch.setattr(maia_model, "BY_FILE", {model.file.name: model for model in models})
    monkeypatch.setattr(maia_model, "_SETUP", maia_model._Setup())
    return contents


@pytest.fixture()
def hub(files: dict[str, bytes]) -> Iterator[respx.MockRouter]:
    with respx.mock(assert_all_called=False) as router:
        for size, raw in files.items():
            router.get(maia_model.BY_SIZE[size].file.url).respond(content=raw)
        yield router


def set_up(session: Session, settings: Settings, size: str) -> dict[str, Any]:
    maia_model.set_up(session, settings, size)
    maia_model._SETUP.wait(20)
    session.expire_all()
    return maia_model.status(session)


def folder(settings: Settings) -> list[str]:
    path = maia_model.folder(settings)
    return sorted(entry.name for entry in path.iterdir()) if path.exists() else []


def test_the_pinned_files_are_whole_addresses() -> None:
    for model in maia_model.MODELS:
        assert len(model.file.sha256) == 64 and len(model.file.revision) == 40
        assert model.file.url == (
            f"https://huggingface.co/{model.file.repository}/resolve/"
            f"{model.file.revision}/{model.file.name}"
        )


def test_setting_up_downloads_registers_and_switches_on(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    assert maia_model.status(session)["installed"] is None
    after = set_up(session, settings, "small")

    assert (after["installed"], after["download"], after["error"]) == ("small", None, None)
    assert app_settings.get_maia_enabled(session)
    engine = engines.engine_for_role(session, EngineRole.HUMAN)
    assert engine is not None and engine.name == "Maia 3 Small"
    assert engine.path == str(maia_model.folder(settings) / "maia3-5m.pt")
    assert engine.declared_options and folder(settings) == ["maia3-5m.pt"]


def test_another_size_takes_over_the_row_and_the_old_file_goes(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    set_up(session, settings, "small")
    first = engines.engine_for_role(session, EngineRole.HUMAN)
    after = set_up(session, settings, "large")

    engine = engines.engine_for_role(session, EngineRole.HUMAN)
    assert after["installed"] == "large"
    assert first is not None and engine is not None and engine.id == first.id
    assert engine.name == "Maia 3 Large"
    assert folder(settings) == ["maia3-79m.pt"]


def test_a_renamed_engine_keeps_its_name(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    set_up(session, settings, "small")
    engine = engines.engine_for_role(session, EngineRole.HUMAN)
    assert engine is not None
    engines.update_engine(session, engine.id, name="club players")
    set_up(session, settings, "medium")
    session.refresh(engine)
    assert engine.name == "club players"


def test_it_takes_the_role_from_a_maia_that_cannot_run(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    """The owner pressed the button, and the engine they had is gone from the disk."""
    old = _engine(session, name="maia", kind=EngineKind.MAIA)
    engines.set_role_engine(session, EngineRole.HUMAN, old.id)
    app_settings.set_value(session, app_settings.MAIA_ENABLED, 1)
    assert maia_model.status(session)["other_engine"] is None

    set_up(session, settings, "small")
    assert engines.engine_for_role(session, EngineRole.HUMAN).id != old.id  # type: ignore[union-attr]
    assert session.get(Engine, old.id) is not None


def test_a_file_that_is_already_there_is_not_fetched_again(
    settings: Settings, session: Session, files: dict[str, bytes]
) -> None:
    path = maia_model.folder(settings) / "maia3-5m.pt"
    path.parent.mkdir(parents=True)
    path.write_bytes(files["small"])
    with respx.mock:
        assert set_up(session, settings, "small")["installed"] == "small"


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        ({"side_effect": httpx.ConnectError("no route")}, "network"),
        ({"return_value": httpx.Response(503)}, "network"),
        ({"return_value": httpx.Response(200, content=b"something else")}, "damaged"),
    ],
)
def test_a_download_that_fails_says_why_and_leaves_nothing(
    settings: Settings,
    session: Session,
    hub: respx.MockRouter,
    answer: dict[str, Any],
    reason: str,
) -> None:
    set_up(session, settings, "small")
    hub.get(maia_model.BY_SIZE["large"].file.url).mock(**answer)
    after = set_up(session, settings, "large")
    # And the size that was in use still is.
    assert (after["installed"], after["error"]) == ("small", reason)
    assert folder(settings) == ["maia3-5m.pt"]


def test_the_end_of_a_download_is_announced(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    """A page that is not showing the download has engines to read again."""
    seen: list[str] = []
    cancel = events.subscribe(lambda event: seen.append(event["event"]))
    try:
        set_up(session, settings, "small")
    finally:
        cancel()
    assert seen == ["maia.updated"]


def test_a_full_disk_is_said_before_anything_is_fetched(
    settings: Settings, session: Session, hub: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("backend.adapters.maia_download.SPARE_BYTES", 10**18)
    assert set_up(session, settings, "small")["error"] == "disk_full"
    assert not hub.calls


class _Slow(httpx.SyncByteStream):
    """The start of a file, and then a wait until the test says go."""

    def __init__(self, raw: bytes) -> None:
        self.raw, self.started, self.go = raw, threading.Event(), threading.Event()

    def __iter__(self) -> Iterator[bytes]:
        yield self.raw[: len(self.raw) // 2]
        self.started.set()
        self.go.wait(20)
        yield self.raw[len(self.raw) // 2 :]


@pytest.fixture()
def slow(
    hub: respx.MockRouter, files: dict[str, bytes], monkeypatch: pytest.MonkeyPatch
) -> Iterator[_Slow]:
    monkeypatch.setattr("backend.adapters.maia_download.CHUNK", None)
    stream = _Slow(files["small"])
    hub.get(maia_model.BY_SIZE["small"].file.url).mock(
        return_value=httpx.Response(200, stream=stream)
    )
    yield stream
    stream.go.set()
    maia_model._SETUP.wait(20)


def test_a_running_download_reports_itself_and_can_be_cancelled(
    settings: Settings, session: Session, slow: _Slow
) -> None:
    maia_model.set_up(session, settings, "small")
    assert slow.started.wait(20)
    download = maia_model.status(session)["download"]
    assert download["size"] == "small" and download["received"] < download["bytes"]
    with pytest.raises(maia_model.MaiaDownloadRunningError):
        maia_model.set_up(session, settings, "large")

    threading.Timer(0.1, slow.go.set).start()
    after = maia_model.cancel(session)
    assert (after["download"], after["installed"], after["error"]) == (None, None, None)
    assert folder(settings) == []


def test_switching_maia_off_stops_the_download(
    settings: Settings, session: Session, slow: _Slow
) -> None:
    maia_model.set_up(session, settings, "small")
    assert slow.started.wait(20)
    stored = app_settings.read(session)
    app_settings.replace(session, {**stored, app_settings.MAIA_ENABLED: 0})
    slow.go.set()
    maia_model._SETUP.wait(20)
    session.expire_all()
    assert not app_settings.get_maia_enabled(session)
    assert engines.list_engines(session) == [] and folder(settings) == []


@pytest.mark.parametrize("place", ["mine", "mine/maia"])
def test_removing_the_engine_removes_its_file_and_no_other(
    settings: Settings, session: Session, hub: respx.MockRouter, tmp_path: Path, place: str
) -> None:
    set_up(session, settings, "small")
    engine = engines.engine_for_role(session, EngineRole.HUMAN)
    own = write_model(tmp_path / place / "maia3-5m.pt")
    mine = engines.add_engine(session, "mine", str(own), kind=EngineKind.MAIA)
    assert engine is not None
    engines.delete_engine(session, engine.id)
    engines.delete_engine(session, mine.id)
    assert folder(settings) == [] and own.is_file()


def test_it_is_refused_where_the_games_are_analysed_elsewhere(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    """Every analysis would be refused over it: a run needs both engines on one machine."""
    runner = Runner(name="gaming-pc", token_hash="x", connected=True)
    session.add(runner)
    session.commit()
    search = _engine(session)
    search.runner_id = runner.id
    session.commit()
    engines.set_role_engine(session, EngineRole.ANALYSIS, search.id)

    assert maia_model.status(session)["elsewhere"] == {"name": "gaming-pc", "browser": False}
    with pytest.raises(maia_model.MaiaElsewhereError):
        maia_model.set_up(session, settings, "small")
    assert not app_settings.get_maia_enabled(session)


def test_a_runner_that_is_switched_off_still_counts(
    settings: Settings, session: Session, hub: respx.MockRouter
) -> None:
    """A Maia set up while the computer sleeps would block every analysis once it is back."""
    runner = Runner(name="gaming-pc", token_hash="x", connected=True)
    session.add(runner)
    session.commit()
    search = _engine(session)
    maia = _engine(session, name="maia-pc", kind=EngineKind.MAIA)
    search.runner_id = maia.runner_id = runner.id
    session.commit()
    engines.set_role_engine(session, EngineRole.ANALYSIS, search.id)
    engines.set_role_engine(session, EngineRole.HUMAN, maia.id)
    app_settings.set_value(session, app_settings.MAIA_ENABLED, 1)
    connected = maia_model.status(session)
    assert connected["other_engine"] is not None

    engines.disable_runner_engines(session, runner.id)
    session.expire_all()
    away = maia_model.status(session)
    assert (away["other_engine"], away["elsewhere"]) == (
        connected["other_engine"],
        {"name": "gaming-pc", "browser": False},
    )
    with pytest.raises(maia_model.MaiaElsewhereError):
        maia_model.set_up(session, settings, "small")
    assert app_settings.get_role_engine_id(session, EngineRole.HUMAN) == maia.id


def test_the_time_per_game_follows_the_levels(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(maia_model, "_seconds", lambda shape: 0.001)
    app_settings.set_maia_elos(session, [1500])
    one = maia_model.seconds_per_game(session)
    app_settings.set_maia_elos(session, [1500, 1700, 1900])
    three = maia_model.seconds_per_game(session)
    assert set(one) == {"small", "medium", "large"}
    assert one["small"] == pytest.approx(0.48) and three["small"] == pytest.approx(1.44)


def test_the_api_sets_maia_up(
    settings: Settings, hub: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(maia_model, "_seconds", lambda shape: 0.001)
    hub.route(host="127.0.0.1").pass_through()
    with running_app(create_app(settings)) as client:
        before = client.get("/maia/model").json()
        assert [entry["size"] for entry in before["sizes"]] == ["small", "medium", "large"]
        assert before["sizes"][0]["page"] == "https://huggingface.co/UofTCSSLab/Maia3-5M"
        assert client.post("/maia/model", json={"size": "huge"}).status_code == 422
        assert client.post("/maia/model", json={"size": "small"}).status_code == 200
        maia_model._SETUP.wait(20)
        assert client.get("/maia/model").json()["installed"] == "small"
        assert client.get("/maia/model/speed").json()["seconds"]["large"] > 0
        assert client.delete("/maia/model/download").json()["installed"] == "small"
        answer = client.post("/maia/policy", json={"fen": engines.STARTING_FEN, "elos": [1500]})
        assert answer.status_code == 200 and answer.json()["levels"]["1500"]["policy"]
    with get_sessionmaker(settings)() as session:
        assert app_settings.get_maia_enabled(session)
