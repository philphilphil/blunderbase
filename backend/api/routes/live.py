"""`/live` — the shared board the page calls Board.

The page reads the shared state on load and follows live.updated events. Every write here
is a shared mutation — reset, position selection, the owner's moves, stepping along the
line and setting up from a paste — so the coach sees what the owner did and the owner sees
what the coach did. The paths keep the old name: the MCP tools and the event are `live` too.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

from backend.api.schemas import LiveLine, LiveMove, LiveSetup, LiveState
from backend.services import live as live_service

router = APIRouter(prefix="/live", tags=["live"])


@router.get("", response_model=LiveState, summary="The live session")
def get_live_state() -> Any:
    return live_service.get_state()


@router.post("/reset", response_model=LiveState)
def reset_live() -> Any:
    return live_service.clear()


@router.post("/positions/{index}", response_model=LiveState)
def select_live_position(index: int) -> Any:
    try:
        return live_service.select_position(index)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post("/move", response_model=LiveState, summary="Play a move on the board")
def make_live_move(body: LiveMove) -> Any:
    try:
        return live_service.make_move(body.uci, by=live_service.OWNER)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post("/line", response_model=LiveState, summary="Play several moves on the board")
def play_live_line(body: LiveLine) -> Any:
    """An engine line clicked on the page: all of it or none of it, in one state."""
    try:
        return live_service.play_line(body.ucis, stand=body.stand, by=live_service.OWNER)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post("/cursor/{cursor}", response_model=LiveState, summary="Step along the line")
def step_live_line(cursor: int) -> Any:
    try:
        return live_service.go_to(cursor)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post("/setup", response_model=LiveState, summary="Set up from a FEN or a PGN")
def set_up_live(body: LiveSetup) -> Any:
    try:
        return live_service.set_up(body.text)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
