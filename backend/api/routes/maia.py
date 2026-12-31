"""`/maia` — what a human of a given rating plays in a position nobody has stored.

The game panel needs none of this: a game's human-move data was computed by the batch pass
and is read back off the row. This is the analysis board, where the position is whatever
someone just made up, so the only way to answer is to ask a warm Maia — see
`services/maia_live.py` for why there is exactly one of those and where it lives.

A deployment with no local Maia answers 409 with the reason. That is a hidden section in
the UI, not an error banner: the board still has Stockfish.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from backend.api.deps import SessionDep, SettingsDep
from backend.api.schemas import (
    MaiaModelRequest,
    MaiaModelResponse,
    MaiaModelSpeed,
    MaiaPolicyRequest,
    MaiaPolicyResponse,
    MaiaPredictions,
    MaiaPredictionsDeleted,
)
from backend.services import maia_live as maia_live_service
from backend.services import maia_model as maia_model_service
from backend.services import maia_switch as maia_switch_service

router = APIRouter(prefix="/maia", tags=["maia"])


@router.post("/policy", response_model=MaiaPolicyResponse, summary="Ask Maia about a position")
def policy(session: SessionDep, settings: SettingsDep, body: MaiaPolicyRequest) -> Any:
    """One position's policy per level, and optionally the line two humans would play.

    Every level the deployment is configured for in one call — `levels` keyed by the level,
    and the first of them at the top of the answer as well, which is what the board read
    before there was more than one. One call because it is one warm process behind one lock:
    asking for five levels one request at a time would serialise the same work five times.

    A plain `def`, so FastAPI runs it in a worker thread: the query holds a lock and talks
    to a subprocess, and a debounced board must not be able to stall the loop while it
    waits its turn.
    """
    if settings.demo:
        raise maia_live_service.LiveMaiaUnavailableError(
            "the demo does not run engines on the server"
        )
    return maia_live_service.live_policy(
        session,
        fen=body.fen,
        elo=body.elo,
        elos=body.elos,
        moves=body.moves,
        rollout_plies=body.rollout_plies,
    )


@router.get(
    "/predictions", response_model=MaiaPredictions, summary="How much Maia's predictions take"
)
def predictions(session: SessionDep) -> Any:
    return maia_switch_service.stored_predictions(session)


@router.delete(
    "/predictions",
    response_model=MaiaPredictionsDeleted,
    summary="Delete every stored Maia prediction",
)
def delete_predictions(session: SessionDep) -> Any:
    """Only while Maia is switched off; 409 otherwise. Answers once the space is given back,
    which takes seconds on a large library. The games and their evaluations stay."""
    return maia_switch_service.delete_predictions(session)


@router.get("/model", response_model=MaiaModelResponse, summary="The built-in Maia")
def model(session: SessionDep) -> Any:
    """The sizes there are, the one in use, and the download while one is running."""
    return maia_model_service.status(session)


@router.post("/model", response_model=MaiaModelResponse, summary="Set up the built-in Maia")
def set_up_model(session: SessionDep, settings: SettingsDep, body: MaiaModelRequest) -> Any:
    """Starts the download and answers at once; `GET /maia/model` says how far it is. When it
    is done the model holds the human-move role, and a size used before is deleted."""
    return maia_model_service.set_up(session, settings, body.size)


@router.delete(
    "/model/download", response_model=MaiaModelResponse, summary="Cancel the Maia download"
)
def cancel_model_download(session: SessionDep) -> Any:
    return maia_model_service.cancel(session)


@router.get(
    "/model/speed", response_model=MaiaModelSpeed, summary="Time each Maia size on this machine"
)
def model_speed(session: SessionDep, settings: SettingsDep) -> Any:
    """Takes a second or two the first time. Nothing is downloaded for it."""
    if settings.demo:
        raise maia_live_service.LiveMaiaUnavailableError(
            "the demo does not run engines on the server"
        )
    return {"seconds": maia_model_service.seconds_per_game(session)}
