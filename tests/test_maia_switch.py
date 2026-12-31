"""Settings › Features › Maia: what switching it off stops, hides and keeps, and deleting
what Maia has said.

The web app's own hiding is tested beside its components. Here is what a browser cannot get
round: nothing asks Maia, nothing answers with it, and the queue goes on without it.
"""

from __future__ import annotations

from typing import Any

import pytest
from alembic import command
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import EngineKind, EngineRole, RunStatus
from backend.db.migrate import alembic_config, upgrade_to_head
from backend.db.models import AnalysisRun, AppSetting, Engine, Game, MoveEval, Runner
from backend.db.session import get_sessionmaker
from backend.services import analysis, app_settings, engines, games, maia_live, maia_switch
from backend.services.practice import PracticeBroker
from tests.conftest import running_app
from tests.test_analysis_service import _engine, _game

POLICY = {
    "2000": [
        {
            "uci": "e2e4",
            "san": "e4",
            "rank": 1,
            "p": 0.61,
            "expected_score": 0.52,
            "wdl": [320, 400, 280],
        }
    ]
}


def switch(session: Session, on: bool) -> None:
    """The switch as Settings throws it: a save of the whole settings that names it."""
    stored = app_settings.read(session)
    app_settings.replace(session, {**stored, app_settings.MAIA_ENABLED: int(on)})


@pytest.fixture()
def maia(session: Session) -> Engine:
    """A search engine and a Maia on this host, both in their roles, and Maia switched on."""
    _engine(session)
    engine = _engine(session, name="maia", kind=EngineKind.MAIA)
    switch(session, True)
    return engine


def finished(session: Session, game: Game, *, maia_only: bool = False) -> AnalysisRun:
    """A finished run over a game that stored Maia's predictions."""
    run = AnalysisRun(
        game_id=game.id,
        status=RunStatus.DONE,
        maia=True,
        maia_only=maia_only,
        maia_elos=[2000] if maia_only else None,
        nodes=1000,
    )
    run.move_evals = [
        MoveEval(ply=ply, eval_before_cp=None if maia_only else 20, maia_policy=POLICY)
        for ply in range(2)
    ]
    session.add(run)
    session.commit()
    return run


def policies(session: Session) -> int:
    return maia_switch.stored_predictions(session)["positions"]


# --- the default and the upgrade ---------------------------------------------


def test_a_fresh_installation_starts_with_maia_off(session: Session) -> None:
    assert app_settings.get_maia_enabled(session) is False


BEFORE = "0055_packed_maia_policy"
A_MAIA = (
    "INSERT INTO engines (name, kind, path, options, enabled, created_at, streams) "
    "VALUES ('m', 'maia', '/m', '{}', 0, '2026-01-01 00:00:00', 1)"
)
A_STOCKFISH = A_MAIA.replace("'m', 'maia'", "'s', 'uci'")


@pytest.mark.parametrize(
    ("statements", "expected"),
    [
        ([], None),
        ([A_STOCKFISH], None),
        ([A_MAIA], 1),
        (
            [
                A_MAIA,
                "INSERT INTO app_settings (key, value, updated_at) "
                "VALUES ('maia_enabled', '0', '2026-01-01 00:00:00')",
            ],
            0,
        ),
    ],
    ids=["a fresh one", "only Stockfish", "a Maia engine", "a choice already made"],
)
def test_the_migration_keeps_maia_on_for_who_uses_it(
    settings: Settings, statements: list[str], expected: int | None
) -> None:
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, BEFORE)
    with get_sessionmaker(settings)() as session:
        for statement in statements:
            session.execute(text(statement))
        session.commit()

    command.upgrade(config, "head")

    with get_sessionmaker(settings)() as session:
        row = session.get(AppSetting, app_settings.MAIA_ENABLED)
        assert (None if row is None else row.value) == expected


def test_the_migration_keeps_maia_on_for_stored_predictions_alone(settings: Settings) -> None:
    """The engine may be long gone: the predictions it left are still something to lose."""
    upgrade_to_head(settings)
    config = alembic_config(settings)
    with get_sessionmaker(settings)() as session:
        finished(session, _game(session))
    command.downgrade(config, BEFORE)

    command.upgrade(config, "head")

    with get_sessionmaker(settings)() as session:
        assert app_settings.get_maia_enabled(session) is True


# --- registering a Maia turns it on ------------------------------------------


def test_a_new_maia_switches_maia_on_and_a_stockfish_does_not(session: Session) -> None:
    engines.put_to_work(session, _engine(session))
    assert app_settings.get_maia_enabled(session) is False

    engines.put_to_work(session, _engine(session, name="maia", kind=EngineKind.MAIA))
    assert app_settings.get_maia_enabled(session) is True


def test_a_runner_switches_it_on_once_and_not_when_it_reconnects(session: Session) -> None:
    from backend.runners.protocol import EngineAd

    runner = Runner(name="box", token_hash="x")
    session.add(runner)
    session.commit()
    ads = [EngineAd(name="maia-box", kind="maia", path="/m")]

    engines.sync_runner_engines(session, runner, ads)
    assert app_settings.get_maia_enabled(session) is True

    switch(session, False)
    engines.sync_runner_engines(session, runner, ads)
    assert app_settings.get_maia_enabled(session) is False


def test_a_save_that_does_not_name_the_switch_leaves_it(session: Session, maia: Engine) -> None:
    """A page opened before a runner brought its Maia along must not switch it off again."""
    app_settings.replace(session, {app_settings.ANALYSIS_NODES: 1000})
    assert app_settings.get_maia_enabled(session) is True

    app_settings.replace(session, {app_settings.MAIA_ENABLED: None})
    assert app_settings.get_maia_enabled(session) is False


# --- while it is off ----------------------------------------------------------


def test_off_no_engine_holds_the_role_and_on_again_the_same_one_does(
    session: Session, maia: Engine
) -> None:
    switch(session, False)

    assert engines.engine_for_role(session, EngineRole.HUMAN) is None
    status = engines.maia_status(session)
    assert (status.available, status.configured, status.engine_id) == (False, False, maia.id)
    assert "Settings › Features › Maia" in (status.reason or "")
    with pytest.raises(maia_live.LiveMaiaUnavailableError, match="switched off"):
        maia_live.live_policy(session, fen="8/8/8/8/8/8/8/K1k5 w - - 0 1")

    switch(session, True)
    assert engines.engine_for_role(session, EngineRole.HUMAN) == maia


def test_off_a_new_run_carries_no_maia_pass_and_asking_for_one_is_refused(
    session: Session, maia: Engine
) -> None:
    game = _game(session)
    switch(session, False)

    assert analysis.request_analysis(session, game_id=game.id).maia is False
    for asked in ({"maia": True}, {"elos": [1500]}):
        with pytest.raises(analysis.AnalysisRequestError, match="switched off"):
            analysis.request_analysis(session, game_id=game.id, **asked)
    with pytest.raises(analysis.AnalysisRequestError, match="switched off"):
        analysis.queue_maia_fill(session)


def test_switching_off_takes_the_fills_out_of_the_queue_and_leaves_the_rest(
    session: Session, maia: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    closed: list[bool] = []
    monkeypatch.setattr(maia_live, "shutdown", lambda: closed.append(True))
    game = _game(session)
    full = analysis.request_analysis(session, game_id=game.id)
    fill = AnalysisRun(game_id=game.id, status=RunStatus.QUEUED, maia=True, maia_only=True)
    session.add(fill)
    session.commit()

    switch(session, False)

    assert list(session.scalars(select(AnalysisRun.id))) == [full.id]
    assert closed == [True]
    # Off already: another save has nothing to stop.
    switch(session, False)
    assert closed == [True]


def test_a_run_already_asking_maia_stores_no_prediction(session: Session, maia: Engine) -> None:
    run = analysis.request_analysis(session, game_id=_game(session).id)
    assert analysis.claim_next_run(session) is run
    switch(session, False)

    analysis.finish_run(session, run, [MoveEval(ply=0, eval_before_cp=20, maia_policy=POLICY)])

    assert run.status is RunStatus.DONE
    assert session.scalars(select(MoveEval.eval_before_cp)).all() == [20]
    assert policies(session) == 0


def test_a_fill_already_running_is_dropped_rather_than_failed(
    session: Session, maia: Engine
) -> None:
    fill = AnalysisRun(
        game_id=_game(session).id, status=RunStatus.RUNNING, maia=True, maia_only=True
    )
    session.add(fill)
    session.commit()
    switch(session, False)

    analysis.finish_run(session, fill, [MoveEval(ply=0, maia_policy=POLICY)])

    assert session.scalars(select(AnalysisRun)).all() == []
    assert policies(session) == 0


def test_a_failed_fill_is_not_retried_and_a_full_run_is_retried_without_maia(
    session: Session, maia: Engine
) -> None:
    game = _game(session)
    engine_id = engines.engine_for_role(session, EngineRole.ANALYSIS).id
    for maia_only in (False, True):
        session.add(
            AnalysisRun(
                game_id=game.id,
                engine_id=engine_id,
                status=RunStatus.FAILED,
                nodes=1000,
                maia=True,
                maia_only=maia_only,
            )
        )
    session.commit()
    switch(session, False)

    assert analysis.retry_failed(session) == {"queued": 1, "skipped": 1}
    retried = session.scalars(
        select(AnalysisRun).where(AnalysisRun.status == RunStatus.QUEUED)
    ).one()
    assert (retried.maia, retried.maia_only) == (False, False)


def test_a_game_shows_its_predictions_only_while_maia_is_on(session: Session, maia: Engine) -> None:
    game = _game(session)
    full, fill = finished(session, game), finished(session, game, maia_only=True)

    def seen() -> tuple[bool, list[int]]:
        detail = games.get_game_detail(session, game.id)
        assert detail is not None
        assert detail["moves"][0]["eval_before_cp"] == 20
        return "maia" in detail["moves"][0], sorted(run.id for run in _runs(detail))

    assert seen() == (True, [full.id, fill.id])
    switch(session, False)
    assert seen() == (False, [full.id])
    switch(session, True)
    assert seen() == (True, [full.id, fill.id])


def _runs(detail: dict[str, Any]) -> list[Any]:
    return [type("Run", (), run) if isinstance(run, dict) else run for run in detail["runs"]]


def test_practice_does_not_offer_maia_while_it_is_off(session: Session, maia: Engine) -> None:
    practice = PracticeBroker(settings=Settings())
    assert practice._maia(session)["available"] is True
    switch(session, False)
    assert practice._maia(session) == {"available": False, "reason": None}


# --- deleting what is stored ---------------------------------------------------


def test_the_predictions_are_deleted_only_while_maia_is_off(session: Session, maia: Engine) -> None:
    finished(session, _game(session))
    with pytest.raises(maia_switch.MaiaStillOnError):
        maia_switch.delete_predictions(session)
    assert policies(session) == 2


def test_deleting_takes_every_prediction_and_keeps_the_evaluations(
    session: Session, maia: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """In batches smaller than the library, and down to the last row of the last one."""
    monkeypatch.setattr(maia_switch, "DELETE_BATCH", 3)
    game = _game(session)
    kept = [finished(session, game).id for _ in range(4)]
    finished(session, game, maia_only=True)
    assert analysis.maia_fill_status(session)["missing_games"] == 0
    switch(session, False)

    deleted = maia_switch.delete_predictions(session)

    assert deleted["positions"] == 10
    assert deleted["bytes"] > 0
    assert maia_switch.stored_predictions(session) == {"positions": 0, "bytes": 0}
    assert sorted(session.scalars(select(AnalysisRun.id))) == kept
    assert session.scalars(select(MoveEval.eval_before_cp)).all() == [20] * 8

    # On again, the levels are missing rather than settled: a fill brings them back.
    switch(session, True)
    assert analysis.maia_fill_status(session)["missing_games"] == 1
    assert analysis.queue_maia_fill(session)["queued"] == 1


def test_the_endpoints_say_how_much_there_is_and_delete_it(settings: Settings) -> None:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        with get_sessionmaker(settings)() as session:
            finished(session, _game(session))
            app_settings.set_value(session, app_settings.MAIA_ENABLED, 1)

        assert client.get("/maia/predictions").json()["positions"] == 2
        refused = client.delete("/maia/predictions")
        assert (refused.status_code, refused.json()["error"]) == (409, "maia_enabled")

        saved = client.put("/settings", json={"maia_enabled": 0}).json()
        assert saved["maia_enabled"] == 0
        deleted = client.delete("/maia/predictions")
        assert deleted.status_code == 200, deleted.text
        assert (deleted.json()["positions"], deleted.json()["compacted"]) == (2, True)
        assert client.get("/maia/predictions").json() == {"positions": 0, "bytes": 0}


def test_a_library_that_cannot_be_shrunk_is_still_rid_of_them(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    upgrade_to_head(settings)
    monkeypatch.setattr("backend.services.backups.has_room", lambda *_: False)
    with get_sessionmaker(settings)() as session:
        finished(session, _game(session))
        assert maia_switch.delete_predictions(session)["compacted"] is False
        assert policies(session) == 0
