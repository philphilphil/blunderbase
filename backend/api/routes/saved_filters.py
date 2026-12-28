"""`/saved-filters` — the named cuts of the library, over `services.saved_filters`."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Response, status

from backend.api.deps import SessionDep
from backend.api.schemas import SavedFilterCreate, SavedFilterList, SavedFilterResponse
from backend.services import saved_filters as saved_filters_service

router = APIRouter(prefix="/saved-filters", tags=["saved filters"])


@router.get("", response_model=SavedFilterList, summary="Every saved filter")
def list_saved_filters(session: SessionDep) -> Any:
    """In the order they were saved, which is the order the rail shows them in."""
    return {"filters": saved_filters_service.list_filters(session)}


@router.post(
    "",
    response_model=SavedFilterResponse,
    status_code=status.HTTP_201_CREATED,
    responses={status.HTTP_200_OK: {"description": "This cut was already saved"}},
    summary="Save a filter",
)
def add_saved_filter(session: SessionDep, body: SavedFilterCreate, response: Response) -> Any:
    """A cut that is already saved answers 200 with the row it has, under its old name."""
    row, created = saved_filters_service.add_filter(session, name=body.name, filters=body.filters)
    if not created:
        response.status_code = status.HTTP_200_OK
    return row


@router.delete(
    "/{filter_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Forget a saved filter"
)
def delete_saved_filter(session: SessionDep, filter_id: int) -> Response:
    saved_filters_service.delete_filter(session, filter_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
