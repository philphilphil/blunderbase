"""The built-in Maia: choosing a size, fetching it, and putting it to work.

Three sizes of the same model, all from the Maia team. A bigger one guesses more moves right
and takes longer over every game. How much longer depends on the computer, so nothing is
printed that was not measured on this one (`seconds_per_game`).

Setting Maia up is one act for the owner and four steps here: the download, a trial load, an
engine row holding the human-move role, and the end of the file it replaces. The download
runs on a thread of its own, because it outlives the request that asked for it and the page
that is showing it. There is one per process.

The model is an engine like any other from there on. Its row is recognised by its path, a
known file in the `maia` folder of the data directory, so it survives being renamed.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.adapters.maia_download import (
    PARTIAL_SUFFIX,
    DownloadCancelled,
    DownloadError,
    ModelFile,
    download,
    is_complete,
)
from backend.config import Settings, get_settings
from backend.db.enums import EngineKind, EngineRole
from backend.db.models import Engine, Runner
from backend.db.session import get_sessionmaker
from backend.db.types import utcnow
from backend.services import app_settings as app_settings_service
from backend.services import engines as engines_service
from backend.services import events as events_service

logger = logging.getLogger(__name__)

FOLDER = "maia"
EVENT_MAIA_UPDATED = "maia.updated"
# A game of forty moves, and per position and level one question for the policy and one for
# the result after each move that is kept (`analysis.MAIA_POLICY_MOVES`).
TYPICAL_PLIES = 80


class MaiaModelError(RuntimeError):
    """Anything about setting Maia up that the owner has to be told."""


class UnknownMaiaSizeError(MaiaModelError, ValueError):
    """There is no model of that size."""


class MaiaDownloadRunningError(MaiaModelError):
    """A download is already on its way."""


class MaiaElsewhereError(MaiaModelError):
    """The games are analysed on another machine, and Maia has to be where they are."""


@dataclass(frozen=True, slots=True)
class MaiaModel:
    """One size, as the owner picks it."""

    size: str
    label: str
    file: ModelFile
    # The share of the moves people really played that it puts first: 40,000 moves from games
    # of players rated 1100 to 2600, each asked at the player's own rating, good to half a
    # percentage point.
    guessed: float


MODELS: tuple[MaiaModel, ...] = (
    MaiaModel(
        size="small",
        label="Small",
        file=ModelFile(
            repository="UofTCSSLab/Maia3-5M",
            revision="b6559de2398d7140b985f28fd2c19fb5e47ddabe",
            name="maia3-5m.pt",
            bytes=20_968_049,
            sha256="ba14208b2992d85502f5fb501934abf6aaaeb355e9f3fdf90e326911f562524f",
        ),
        guessed=0.559,
    ),
    MaiaModel(
        size="medium",
        label="Medium",
        file=ModelFile(
            repository="UofTCSSLab/Maia3-23M",
            revision="51a0145a8178046f7de23119160b136672deeb2b",
            name="maia3-23m.pt",
            bytes=91_799_307,
            sha256="bce6cd1af5f0399ac7eed33fabb7a6a2ef6193662c2740f262bf93af7bfb3569",
        ),
        guessed=0.567,
    ),
    MaiaModel(
        size="large",
        label="Large",
        file=ModelFile(
            repository="UofTCSSLab/Maia3-79M",
            revision="a107d6ceb7b298cb04ae1da4edffe2939858b894",
            name="maia3-79m.pt",
            bytes=315_651_851,
            sha256="3fc6181d5db789b45a15305732148757ae74efa3e0028e81ba335b462dac45c2",
        ),
        guessed=0.573,
    ),
)
BY_SIZE = {model.size: model for model in MODELS}
BY_FILE = {model.file.name: model for model in MODELS}


def folder(settings: Settings) -> Path:
    assert settings.data_dir is not None
    return settings.data_dir / FOLDER


def _model_of(engine: Engine) -> MaiaModel | None:
    """Which of the sizes this engine row is, or None for an engine that is not one of them."""
    if engine.runner_id is not None or engine.kind is not EngineKind.MAIA:
        return None
    path = Path(engine.path)
    return BY_FILE.get(path.name) if path.parent.name == FOLDER else None


def _built_in(session: Session) -> Engine | None:
    """The engine row of the built-in Maia, whether or not it is working."""
    rows = session.scalars(select(Engine).where(Engine.runner_id.is_(None)).order_by(Engine.id))
    return next((engine for engine in rows if _model_of(engine) is not None), None)


def _elsewhere(session: Session) -> dict[str, Any] | None:
    """The other machine the games are analysed on, or None because it is this one.

    A run's search and its Maia pass happen in one process (`engines.stranded_maia`), so a
    Maia here would be of no use there, and every analysis would be refused over it.

    A runner that is switched off counts all the same. Its engines serve no role until it is
    back, and by then a Maia set up here would stand in the way of every analysis.
    """
    engine = _on_a_runner(session, EngineRole.ANALYSIS)
    if engine is None:
        return None
    runner = session.get(Runner, engine.runner_id)
    return {
        "name": "" if runner is None else runner.name,
        "browser": bool(runner is not None and runner.browser),
    }


def _on_a_runner(session: Session, role: EngineRole) -> Engine | None:
    """The engine assigned to this role where it lives on a runner, connected or not."""
    engine_id = app_settings_service.get_role_engine_id(session, role)
    engine = None if engine_id is None else session.get(Engine, engine_id)
    return None if engine is None or engine.runner_id is None else engine


def _human(session: Session) -> Engine | None:
    """The Maia in use, or the one that is again once the runner it shares with the analysis
    is back. A Maia left on any other runner that is gone does not count: it is of no use."""
    human = engines_service.engine_for_role(session, EngineRole.HUMAN)
    if human is not None or not app_settings_service.get_maia_enabled(session):
        return human
    away = _on_a_runner(session, EngineRole.HUMAN)
    analysis = _on_a_runner(session, EngineRole.ANALYSIS)
    if away is None or analysis is None or away.runner_id != analysis.runner_id:
        return None
    return away


def status(session: Session) -> dict[str, Any]:
    """What there is to choose from, what is in use, and how the download is getting on."""
    human = _human(session)
    if human is not None and human.runner_id is None:
        # One that is gone from this disk leaves the role free to be set up again.
        if not engines_service.binary_present(human.path):
            human = None
    model = None if human is None else _model_of(human)
    return {
        "sizes": [
            {
                "size": entry.size,
                "bytes": entry.file.bytes,
                "guessed": entry.guessed,
                "page": entry.file.page,
            }
            for entry in MODELS
        ],
        "installed": None if model is None else model.size,
        "other_engine": human.label if human is not None and model is None else None,
        "elsewhere": _elsewhere(session),
        **_SETUP.state(),
    }


def seconds_per_game(session: Session) -> dict[str, float]:
    """How long each size would take over one game of forty moves on this machine.

    Measured with networks of the same shapes that have learned nothing, so it can be asked
    before anything is downloaded. It takes a second or two, and is remembered for a while.
    """
    from backend.adapters.maia3 import SHAPES
    from backend.services.analysis import MAIA_POLICY_MOVES

    questions = (
        TYPICAL_PLIES * len(app_settings_service.get_maia_elos(session)) * (1 + MAIA_POLICY_MOVES)
    )
    if not app_settings_service.get_maia_both_sides(session):
        questions //= 2
    return {model.size: round(_seconds(SHAPES[model.file.name]) * questions, 2) for model in MODELS}


# How long a measurement counts. Not for good, because the computer may have been busy.
MEASURED_FOR = 600.0
_measured: dict[Any, tuple[float, float]] = {}
_measuring = threading.Lock()


def _seconds(shape: Any) -> float:
    from backend.adapters.maia3 import seconds_per_question

    # One at a time: two measurements side by side would each find half a computer.
    with _measuring:
        taken, seconds = _measured.get(shape, (None, 0.0))
        if taken is None or time.monotonic() - taken > MEASURED_FOR:
            seconds = seconds_per_question(shape)
            _measured[shape] = (time.monotonic(), seconds)
        return seconds


def set_up(session: Session, settings: Settings, size: str) -> dict[str, Any]:
    """Start fetching this size, and put it to work when it is here. The status, at once."""
    model = BY_SIZE.get(size)
    if model is None:
        raise UnknownMaiaSizeError(f"Maia comes in {', '.join(BY_SIZE)}, not {size!r}")
    if _elsewhere(session) is not None:
        raise MaiaElsewhereError(
            "the games are analysed on another computer, and Maia has to run on the same one"
        )
    # First, because the thread takes a switched-off Maia for a change of mind.
    app_settings_service.set_value(session, app_settings_service.MAIA_ENABLED, 1)
    _SETUP.start(model, settings)
    return status(session)


def cancel(session: Session) -> dict[str, Any]:
    """Stop the download, if there is one. What was in use before stays in use."""
    _SETUP.cancel()
    return status(session)


def abandon() -> None:
    """Maia was switched off, so a download on its way has nowhere to arrive. No waiting."""
    _SETUP.abandon()


def forget(engine: Engine) -> None:
    """The engine row is gone, so the file it used is too, where it was ours to begin with.

    Ours is what lies in the data directory. The owner may keep the same file in a `maia`
    folder of their own, and that one is not ours to delete.
    """
    path = Path(engine.path)
    if _model_of(engine) is not None and path.parent.resolve() == folder(get_settings()).resolve():
        _remove(path)


def shutdown() -> None:
    """Stop a download the process would otherwise wait for."""
    _SETUP.cancel()


class _Setup:
    """The one download, and what it has to say for itself."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._cancelled = threading.Event()
        self._model: MaiaModel | None = None
        self._received = 0
        self._error: str | None = None

    def state(self) -> dict[str, Any]:
        with self._lock:
            model = self._model
            return {
                "download": None
                if model is None
                else {
                    "size": model.size,
                    "received": self._received,
                    "bytes": model.file.bytes,
                },
                "error": self._error,
            }

    def start(self, model: MaiaModel, settings: Settings) -> None:
        with self._lock:
            if self._model is not None:
                raise MaiaDownloadRunningError("Maia is already being downloaded")
            self._model, self._received, self._error = model, 0, None
            self._cancelled = threading.Event()
            self._thread = threading.Thread(
                target=self._run,
                args=(model, settings, self._cancelled),
                name="maia-download",
                daemon=True,
            )
            self._thread.start()

    def abandon(self) -> None:
        self._cancelled.set()

    def cancel(self) -> None:
        self.abandon()
        self.wait()

    def wait(self, timeout: float = 5.0) -> None:
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _progress(self, received: int) -> None:
        with self._lock:
            self._received = received

    def _run(self, model: MaiaModel, settings: Settings, cancelled: threading.Event) -> None:
        error: str | None = None
        try:
            target = folder(settings) / model.file.name
            if not is_complete(model.file, target):
                target = download(
                    model.file,
                    folder(settings),
                    progress=self._progress,
                    cancelled=cancelled.is_set,
                )
            with get_sessionmaker(settings)() as session:
                if cancelled.is_set() or not app_settings_service.get_maia_enabled(session):
                    # Switched off again while it was on its way.
                    raise DownloadCancelled
                _put_to_work(session, model, target)
            logger.info("Maia (%s) is set up at %s", model.size, target)
        except DownloadCancelled:
            logger.info("the Maia download was cancelled")
        except DownloadError as exc:
            logger.warning("the Maia download failed: %s", exc)
            error = exc.reason
        except Exception:
            # Nobody is waiting for this thread, so whatever it was has to end up on the page.
            logger.exception("Maia could not be set up")
            error = "failed"
        with self._lock:
            self._model, self._error = None, error
        # Whoever is on another page by now has engines and settings to read again.
        events_service.emit({"event": EVENT_MAIA_UPDATED, "at": utcnow().isoformat()})


_SETUP = _Setup()


def _put_to_work(session: Session, model: MaiaModel, path: Path) -> None:
    """Give this file the human-move role, in the row it had before where there is one."""
    name = f"Maia 3 {model.label}"
    engine = _built_in(session)
    if engine is None:
        engine = engines_service.add_engine(
            session, _free_name(session, name), str(path), kind=EngineKind.MAIA
        )
    else:
        previous, changes = _model_of(engine), {}
        if previous is not None and engine.name == f"Maia 3 {previous.label}":
            # Still the name it was given here, so it goes with the size.
            changes["name"] = _free_name(session, name, engine.id)
        engine = engines_service.update_engine(
            session, engine.id, path=str(path), enabled=True, **changes
        )
    engines_service.set_role_engine(session, EngineRole.HUMAN, engine.id)
    for other in path.parent.iterdir():
        if other != path and other.name.removesuffix(PARTIAL_SUFFIX) in BY_FILE:
            _remove(other)


def _free_name(session: Session, wanted: str, engine_id: int | None = None) -> str:
    taken = {
        name
        for name, owner in session.execute(select(Engine.name, Engine.id))
        if owner != engine_id
    }
    name, number = wanted, 2
    while name in taken:
        name, number = f"{wanted} {number}", number + 1
    return name


def _remove(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError as exc:
        logger.warning("could not delete %s: %s", path, exc)
