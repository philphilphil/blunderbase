"""A fresh installation registers the Stockfish it finds, once, and never again.

The finder is stood in for everywhere (`conftest._no_stockfish_on_this_machine` turns it off
for the whole suite), and the binary it "finds" is a scripted fake UCI process, so none of
this needs a real Stockfish.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

import pytest
from fake_uci import STOCKFISH_OPTIONS, fake_engine_command
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import EngineRole
from backend.db.session import get_sessionmaker
from backend.services import app_settings as app_settings_service
from backend.services import engines as engines_service
from backend.services.engines import (
    STOCKFISH_NAME,
    add_engine,
    delete_engine,
    engine_for_role,
    find_stockfish,
    list_engines,
    register_found_stockfish,
)


@pytest.fixture()
def stockfish_path(tmp_path: Path) -> str:
    return fake_engine_command(tmp_path, name="Stockfish 17", options=STOCKFISH_OPTIONS)


def never_called() -> str | None:
    raise AssertionError("nothing should have been looked for")


def test_a_fresh_installation_registers_the_stockfish_it_finds(
    session: Session, stockfish_path: str
) -> None:
    engine = register_found_stockfish(session, locate=lambda: stockfish_path)

    assert engine is not None
    assert engine.name == STOCKFISH_NAME
    assert engine.path == stockfish_path
    assert engine.version == "Stockfish 17"
    # What the Add-engine form would have stored: no options of its own choosing.
    assert engine.options == {}
    assert engine_for_role(session, EngineRole.ANALYSIS) == engine
    assert app_settings_service.get_engine_discovery_done(session)


def test_an_installation_with_engines_is_marked_done_and_given_nothing(
    session: Session, stockfish_path: str
) -> None:
    add_engine(session, "SF", stockfish_path)

    assert register_found_stockfish(session, locate=never_called) is None

    assert [engine.name for engine in list_engines(session)] == ["SF"]
    assert app_settings_service.get_engine_discovery_done(session)


def test_a_deleted_engine_is_not_brought_back_at_the_next_start(
    session: Session, stockfish_path: str
) -> None:
    engine = register_found_stockfish(session, locate=lambda: stockfish_path)
    assert engine is not None
    delete_engine(session, engine.id)

    assert register_found_stockfish(session, locate=lambda: stockfish_path) is None
    assert list_engines(session) == []


def test_finding_nothing_is_not_an_error_and_is_tried_again(
    session: Session, stockfish_path: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger=engines_service.__name__):
        assert register_found_stockfish(session, locate=lambda: None) is None

    assert list_engines(session) == []
    assert not app_settings_service.get_engine_discovery_done(session)
    assert len(caplog.records) == 1
    # Stockfish installed afterwards: the next start finds it.
    assert register_found_stockfish(session, locate=lambda: stockfish_path) is not None


def test_a_binary_that_fails_its_probe_is_logged_and_not_tried_again(
    session: Session, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    missing = str(tmp_path / "not-stockfish")

    with caplog.at_level(logging.WARNING, logger=engines_service.__name__):
        assert register_found_stockfish(session, locate=lambda: missing) is None

    assert list_engines(session) == []
    assert [record.levelno for record in caplog.records] == [logging.WARNING]
    assert missing in caplog.text
    assert app_settings_service.get_engine_discovery_done(session)
    assert register_found_stockfish(session, locate=never_called) is None


def test_the_finder_tries_path_first_and_then_the_well_known_places(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    absent = str(tmp_path / "absent" / "stockfish")
    not_executable = tmp_path / "plain" / "stockfish"
    not_executable.parent.mkdir()
    not_executable.write_text("")
    executable = tmp_path / "games" / "stockfish"
    executable.parent.mkdir()
    executable.write_text("#!/bin/sh\n")
    executable.chmod(0o755)
    monkeypatch.setattr(
        engines_service,
        "STOCKFISH_LOCATIONS",
        (absent, str(not_executable), str(executable)),
    )

    monkeypatch.setattr(engines_service.shutil, "which", lambda name: "/on/path/stockfish")
    assert find_stockfish() == "/on/path/stockfish"

    monkeypatch.setattr(engines_service.shutil, "which", lambda name: None)
    if os.access(not_executable, os.X_OK):  # pragma: no cover - a filesystem without modes
        pytest.skip("this filesystem marks every file executable")
    assert find_stockfish() == str(executable)

    monkeypatch.setattr(engines_service, "STOCKFISH_LOCATIONS", (absent,))
    assert find_stockfish() is None


def test_the_server_registers_it_on_its_first_start(
    settings: Settings, stockfish_path: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.analysis_workers = False
    monkeypatch.setattr(engines_service, "find_stockfish", lambda: stockfish_path)

    with TestClient(create_app(settings)):
        pass

    with get_sessionmaker(settings)() as session:
        engines = list_engines(session)
        assert [engine.name for engine in engines] == [STOCKFISH_NAME]
        assert engine_for_role(session, EngineRole.ANALYSIS) == engines[0]


def test_the_demo_registers_nothing(
    settings: Settings, stockfish_path: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.runtime_mode = "demo"
    looked: list[bool] = []

    def find() -> str:
        looked.append(True)
        return stockfish_path

    monkeypatch.setattr(engines_service, "find_stockfish", find)

    with TestClient(create_app(settings)):
        pass

    assert looked == []
    with get_sessionmaker(settings)() as session:
        assert list_engines(session) == []
        assert not app_settings_service.get_engine_discovery_done(session)
