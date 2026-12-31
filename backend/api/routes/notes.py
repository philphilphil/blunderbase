"""`/notes` — the coach's memory: write it, search it, tag it, take it with you."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request, Response, status
from sqlalchemy.orm import Session

from backend.api.deps import SessionDep, not_found, public_url
from backend.api.schemas import (
    NoteCreate,
    NoteResponse,
    NoteSymbols,
    NoteSymbolsUpdate,
    NoteUpdate,
    TagCount,
)
from backend.services import note_links, note_symbols
from backend.services import notes as notes_service

router = APIRouter(prefix="/notes", tags=["notes"])

MAX_PAGE = 200
# An export is a document rather than a page of results, so it is not held to `MAX_PAGE`.
EXPORT_LIMIT = notes_service.SCAN_LIMIT


@router.get("", response_model=list[NoteResponse], summary="Search notes")
def search_notes(
    request: Request,
    session: SessionDep,
    query: Annotated[str | None, Query(description="free text over the note")] = None,
    tags: Annotated[list[str] | None, Query(description="notes carrying every tag")] = None,
    symbols: Annotated[
        list[str] | None, Query(description="notes carrying every symbol, e.g. `!` or `⩲`")
    ] = None,
    since: datetime | None = None,
    until: datetime | None = None,
    game_id: int | None = None,
    fen: Annotated[str | None, Query(description="notes on this position")] = None,
    scope: Annotated[
        str | None, Query(description="game | position | line | free — which anchors it has")
    ] = None,
    line_id: Annotated[int | None, Query(description="notes on this variation")] = None,
    has_position: Annotated[
        bool | None, Query(description="only notes that know their position, or only those without")
    ] = None,
    opponent: Annotated[
        str | None, Query(description="notes on games against this player (substring)")
    ] = None,
    outcome: Annotated[
        str | None, Query(description="win | loss | draw — notes on games that went this way")
    ] = None,
    source: Annotated[str | None, Query(description="web | mcp | live — who wrote it")] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE)] = 50,
) -> list[Any]:
    found = _found(
        session,
        query=query,
        tags=tags,
        symbols=symbols,
        since=since,
        until=until,
        game_id=game_id,
        fen=fen,
        scope=scope,
        line_id=line_id,
        has_position=has_position,
        opponent=opponent,
        outcome=outcome,
        source=source,
        limit=limit,
    )
    return _linked(request, session, found, at_position=bool(fen))


@router.post(
    "", response_model=NoteResponse, status_code=status.HTTP_201_CREATED, summary="Write a note"
)
def save_note(request: Request, session: SessionDep, body: NoteCreate) -> Any:
    note = notes_service.save_note(
        session,
        body.text,
        body.tags,
        game_id=body.game_id,
        fen=body.fen,
        ply=body.ply,
        line_id=body.line_id,
        line=body.line.model_dump() if body.line is not None else None,
        source=body.source,
        from_live=body.from_live,
        keep_board=body.keep_board,
        symbols=body.symbols,
        shapes=[shape.model_dump() for shape in body.shapes],
    )
    return _linked(request, session, [note])[0]


@router.get("/tags", response_model=list[TagCount], summary="Every tag in use")
def list_tags(session: SessionDep) -> list[Any]:
    return notes_service.list_tags(session)


@router.get("/symbols", response_model=NoteSymbols, summary="Your own symbols, and those in use")
def get_symbols(session: SessionDep) -> Any:
    return {
        "own": note_symbols.own_symbols(session),
        "pinned": note_symbols.pinned_symbols(session),
        "used": notes_service.list_symbols(session),
    }


@router.put("/symbols", response_model=NoteSymbols, summary="Replace your own or pinned symbols")
def put_symbols(session: SessionDep, body: NoteSymbolsUpdate) -> Any:
    if body.own is not None:
        note_symbols.set_own_symbols(session, [entry.model_dump() for entry in body.own])
    if body.pinned is not None:
        # After `own`, so that a sign can be added and pinned in one go.
        note_symbols.set_pinned_symbols(session, body.pinned)
    return get_symbols(session)


@router.get(
    "/export",
    summary="Export notes as Markdown or PGN",
    response_class=Response,
    responses={200: {"content": {"text/markdown": {}, "application/x-chess-pgn": {}}}},
)
def export_notes(
    session: SessionDep,
    format: Annotated[str, Query(description="md | pgn")] = "md",
    query: str | None = None,
    tags: Annotated[list[str] | None, Query()] = None,
    symbols: Annotated[list[str] | None, Query()] = None,
    since: datetime | None = None,
    until: datetime | None = None,
    game_id: int | None = None,
    fen: str | None = None,
    scope: str | None = None,
    line_id: int | None = None,
    has_position: bool | None = None,
    opponent: str | None = None,
    outcome: str | None = None,
    source: str | None = None,
) -> Response:
    """The notes the same filters would list, as a document to keep.

    Markdown for a person, PGN for a board program — the PGN carries every note as a
    comment at the ply it is about, its symbols as NAGs and its drawing as `[%cal]`/`[%csl]`,
    with kept variations as real PGN variations.
    """
    fmt = format.strip().casefold()
    if fmt not in notes_service.EXPORT_FORMATS:
        raise ValueError(
            f"unknown format {format!r}; expected one of "
            f"{', '.join(sorted(notes_service.EXPORT_FORMATS))}"
        )
    found = _found(
        session,
        query=query,
        tags=tags,
        symbols=symbols,
        since=since,
        until=until,
        game_id=game_id,
        fen=fen,
        scope=scope,
        line_id=line_id,
        has_position=has_position,
        opponent=opponent,
        outcome=outcome,
        source=source,
        limit=EXPORT_LIMIT,
    )
    media_type, filename = notes_service.EXPORT_FORMATS[fmt]
    body = notes_service.export_notes(session, found, fmt=fmt)
    return Response(
        content=body,
        media_type=media_type,
        headers={"content-disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{note_id}", response_model=NoteResponse, summary="One note")
def get_note(request: Request, session: SessionDep, note_id: int) -> Any:
    note = notes_service.get_note(session, note_id)
    if note is None:
        raise not_found("unknown_note", f"no note with id {note_id}")
    return _linked(request, session, [note])[0]


@router.patch("/{note_id}", response_model=NoteResponse, summary="Rewrite a note")
def update_note(
    request: Request, session: SessionDep, note_id: int, body: NoteUpdate
) -> Any:
    note = notes_service.update_note(
        session,
        note_id,
        text=body.text,
        tags=body.tags,
        symbols=body.symbols,
        shapes=(
            [shape.model_dump() for shape in body.shapes] if body.shapes is not None else None
        ),
    )
    return _linked(request, session, [note])[0]


@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Forget a note")
def delete_note(session: SessionDep, note_id: int) -> Response:
    if not notes_service.delete_note(session, note_id):
        raise not_found("unknown_note", f"no note with id {note_id}")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _linked(
    request: Request, session: Session, notes: list[Any], *, at_position: bool = False
) -> list[dict[str, Any]]:
    """The notes as payloads, each with its public link.

    Put on here rather than in `note_payload`, because that payload also goes to the coach
    over MCP, onto `/events` and into every other answer a note is embedded in, and a link
    that opens without the password belongs in none of them.

    It starts with the public address where one is configured, because the owner may be
    copying it on an address only their own network knows. Otherwise it is a bare path and
    the browser puts its own origin in front, which it knows better than a server behind a
    proxy does.
    """
    base = public_url(request)
    payloads = notes_service.note_payloads(session, notes, at_position=at_position)
    for payload, path in zip(payloads, note_links.share_paths(session, notes), strict=True):
        payload["share_url"] = f"{base}{path}" if path is not None else None
    return payloads


def _found(
    session: Session,
    *,
    query: str | None,
    tags: list[str] | None,
    symbols: list[str] | None,
    since: datetime | None,
    until: datetime | None,
    game_id: int | None,
    fen: str | None,
    scope: str | None,
    line_id: int | None,
    has_position: bool | None,
    opponent: str | None,
    outcome: str | None,
    source: str | None,
    limit: int,
) -> list[Any]:
    """The one filter vocabulary, shared by the listing and the export."""
    return notes_service.search_notes(
        session,
        query=query,
        tags=tags or (),
        symbols=symbols or (),
        since=since,
        until=until,
        game_id=game_id,
        fen=fen,
        scope=scope,
        line_id=line_id,
        has_position=has_position,
        opponent=opponent,
        outcome=outcome,
        source=source,
        limit=limit,
    )
