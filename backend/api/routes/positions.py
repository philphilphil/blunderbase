"""`/positions` — what the owner already knows about one position."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Query

from backend.api.deps import SessionDep
from backend.api.schemas import PositionKnowledge
from backend.services import position_knowledge as position_knowledge_service

router = APIRouter(prefix="/positions", tags=["positions"])


@router.get(
    "/knowledge",
    response_model=PositionKnowledge,
    summary="Notes, games and repertoire at one position",
)
def position_knowledge(
    session: SessionDep,
    fen: Annotated[str, Query(description="the position on the board, as a FEN or an EPD")],
) -> Any:
    """The panel beside a board, asked on every move: the notes on the position, the owner's
    games that reached it and how they went, and what either repertoire says there — each
    matched on the position, so a transposition finds them too. A FEN that is not a
    position is a 422 `invalid_request`, the way every service `ValueError` is.
    """
    return position_knowledge_service.position_knowledge(session, fen)
