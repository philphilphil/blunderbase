"""`/settings` — analysis configuration shared by the focused UI pages.

Everything the focused pages edit lives here: the Maia levels (a list of one to five), the
two 0/1 flags over the Maia pass itself, the analysis pass's node budget and line count,
the three classification thresholds, whether new games arrive with the engine hidden, the
machine's engine cap, and the four that correspondence mode is configured with — whether it
exists at all, how many lines a search keeps, a task's budget and line count — and the
other switches of Settings › Features: the AI assistant, the repertoire, Maia, note sharing
and its link previews. They are stored settings rather than environment variables because they
are the ones an owner changes as their play changes, and a restart is not a thing to ask of
them for that. `services/app_settings.py` owns what they mean; this is the form's two calls
over it.

A PUT is the whole of the settings, not a patch: a field sent as null — or left out, or an
empty body — clears that setting back to its default. Only the two switches of note sharing
and Maia's stay as they are when left out, so that a stale page cannot reopen links or
switch off the Maia a runner brought along. A value outside
what a setting can mean is clamped rather than refused, so the answer to a PUT is what is
actually in force, which is not always what was sent. The exception is a set of
classification thresholds that does not rise, which is refused whole with a 422 the page
shows against the form.

`/settings/tour` is here too, and is none of that: one flag saying whether the owner has
been through the orientation tour. It hangs off this prefix because it is stored the way
these are and read by nobody else, and it keeps its own pair of routes because the PUT
above rewrites every key it names — a flag about the person has no business being cleared
by a save of a node budget.

`/settings/game-columns` is the same kind of neighbour: which columns the games list shows
and in what order, kept with the library so every device draws the list alike. A PUT is the
whole arrangement and answers with what was kept of it; `order: null` puts the default back.
The public demo refuses the PUT like every write, and its page keeps the choice in the
browser instead.
"""

from __future__ import annotations

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session

from backend.api.deps import SessionDep
from backend.api.schemas import (
    AppSettings,
    AppSettingsUpdate,
    GameColumns,
    GameColumnsUpdate,
    TourState,
    TourUpdate,
)
from backend.services import app_settings as app_settings_service

router = APIRouter(prefix="/settings", tags=["settings"])


@router.get("", response_model=AppSettings, summary="Analysis configuration")
def get_settings(session: SessionDep) -> AppSettings:
    return _answer(session, app_settings_service.read(session))


@router.put("", response_model=AppSettings, summary="Change the settings")
def put_settings(session: SessionDep, body: AppSettingsUpdate, request: Request) -> AppSettings:
    """Answers with what is in force afterwards — the clamped values, or null once cleared.

    The Maia levels are written by their own call, because they are a list rather than one
    of the numbers `replace` handles. A body that names `maia_elos` sets them; one that names
    only the older `maia_target_elo` asks for that single level, which is what it always
    meant; one that names neither clears them back to the default, exactly as a PUT clears
    every other setting it leaves out.

    The queue's cap is the one setting with a live object behind it: the analysis workers
    in this process are resized to what is now in force (`AnalysisWorkers.resize`), so
    **Queue processes** takes effect on save. The environment override wins there as it
    does everywhere — `get_analysis_concurrency` resolves it — so a pinned deployment is
    resized to the number it was already running on.
    """
    # Only what the body named: `replace` tells a key left out from one sent as null.
    values = body.model_dump(include=set(app_settings_service.KEYS), exclude_unset=True)
    stored = app_settings_service.replace(session, values)
    if body.maia_elos is not None:
        app_settings_service.set_maia_elos(session, body.maia_elos)
    elif body.maia_target_elo is not None:
        app_settings_service.set_maia_elos(session, [body.maia_target_elo])
    else:
        app_settings_service.set_maia_elos(session, None)
    workers = getattr(request.app.state, "workers", None)
    if workers is not None and workers.running:
        workers.resize(app_settings_service.get_analysis_concurrency(session))
    return _answer(session, stored)


@router.get("/tour", response_model=TourState, summary="Has the owner seen the tour")
def get_tour(session: SessionDep) -> TourState:
    return TourState(seen=app_settings_service.get_tour_seen(session))


@router.put("/tour", response_model=TourState, summary="Record the tour as seen, or replay it")
def put_tour(session: SessionDep, body: TourUpdate) -> TourState:
    """`seen: false` is "Show the tour again" — the row goes rather than holding a 0."""
    return TourState(seen=app_settings_service.set_tour_seen(session, body.seen))


@router.get("/game-columns", response_model=GameColumns, summary="The games list's columns")
def get_game_columns(session: SessionDep) -> GameColumns:
    """Empty lists mean the owner has not arranged them, and the page shows its default."""
    return GameColumns(**app_settings_service.get_game_columns(session))


@router.put("/game-columns", response_model=GameColumns, summary="Arrange the games list")
def put_game_columns(session: SessionDep, body: GameColumnsUpdate) -> GameColumns:
    """Answers with the arrangement in force: badly formed and repeated ids are dropped,
    hidden ids not in `order` too, and an `order` with nothing left in it is the default."""
    value = None if body.order is None else {"order": body.order, "hidden": body.hidden}
    return GameColumns(**app_settings_service.set_game_columns(session, value))


def _answer(session: Session, values: dict[str, int | float | None]) -> AppSettings:
    """The stored settings as the page reads them.

    The plain numbers answer with the row: null is the page's cue to show the default under
    an empty box. The Maia levels answer with what is in force instead, because there is no
    such thing as a deployment that asks Maia at no rating — cleared, they are pinned to the
    default rather than to a behaviour of their own.
    """
    elos = app_settings_service.get_maia_elos(session)
    return AppSettings(
        **{
            **values,
            app_settings_service.MAIA_TARGET_ELO: elos[0],
            app_settings_service.MAIA_ELOS: elos,
        }
    )
