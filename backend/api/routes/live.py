"""`/live` — the shared board the page calls Board.

The page reads the shared state on load and follows live.updated events. Every write here
is a shared mutation — reset, position selection, the owner's moves, stepping along the
line, going to a side line, promoting or removing one, and setting up from a paste or from
what another page shows — so the coach sees what the owner did and the owner sees what the
coach did. The paths keep the old name: the MCP tools and the event are `live` too.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Response

from backend.api.deps import SessionDep, not_found
from backend.api.schemas import LiveLine, LiveMove, LiveNote, LiveOpen, LiveSetup, LiveState
from backend.services import live as live_service
from backend.services import notes as notes_service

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


@router.post("/moves/{move_id}", response_model=LiveState, summary="Go to a move in any line")
def go_to_live_move(move_id: int) -> Any:
    try:
        return live_service.go_to_move(move_id)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post(
    "/moves/{move_id}/promote", response_model=LiveState, summary="Make a line the main line"
)
def promote_live_line(move_id: int) -> Any:
    try:
        return live_service.promote_line(move_id)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.delete("/moves/{move_id}", response_model=LiveState, summary="Take moves off the board")
def remove_live_moves(
    move_id: int,
    after: Annotated[bool, Query(description="keep the move, remove what follows it")] = False,
) -> Any:
    try:
        return live_service.remove_moves(move_id, after=after)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.get(
    "/pgn",
    summary="Everything on the board as PGN",
    response_class=Response,
    responses={200: {"content": {"application/x-chess-pgn": {}}}},
)
def export_live_pgn() -> Response:
    try:
        content = live_service.pgn()
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    return Response(content=content, media_type="application/x-chess-pgn; charset=utf-8")


@router.post("/open", response_model=LiveState, summary="Put a game, position or note on the board")
def open_on_board(session: SessionDep, body: LiveOpen) -> Any:
    try:
        return live_service.open_board(session, **body.model_dump())
    except live_service.UnknownLiveGameError as exc:
        raise not_found("unknown_game", str(exc)) from None
    except live_service.UnknownLiveNoteError as exc:
        raise not_found("unknown_note", str(exc)) from None
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.get("/notes", response_model=list[LiveNote], summary="The notes on the board's moves")
def list_live_notes(session: SessionDep) -> Any:
    return notes_service.board_notes(session)


@router.post("/note", response_model=LiveState, summary="Update the note the board belongs to")
def update_live_note(session: SessionDep) -> Any:
    try:
        notes_service.update_board(session)
    except notes_service.NoteNotFoundError as exc:
        raise not_found("unknown_note", str(exc)) from None
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    return live_service.get_state()


@router.post("/setup", response_model=LiveState, summary="Set up from a FEN or a PGN")
def set_up_live(body: LiveSetup) -> Any:
    try:
        return live_service.set_up(body.text)
    except live_service.LiveRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
