"""`/games` — the games table, the flagship game view, and the routes that take games away."""

from __future__ import annotations

from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response, status

from backend.api.auth import password_source
from backend.api.deps import FiltersDep, SessionDep, SettingsDep, not_found, ply_range
from backend.api.errors import ApiError
from backend.api.schemas import (
    GameDeleteRequest,
    GameDetail,
    GameEngineUpdate,
    GameList,
    GamesDeleted,
    GamesEngineChanged,
    GamesEngineUpdate,
    GamesRemoved,
    GameSummary,
    GamesWipe,
)
from backend.runtime import capabilities_for
from backend.services import auth as auth_service
from backend.services import games as games_service
from backend.services import notes as notes_service

router = APIRouter(prefix="/games", tags=["games"])

MAX_PAGE = 200


@router.get(
    "/export",
    summary="Export the complete game library as PGN",
    response_class=Response,
    responses={200: {"content": {"application/x-chess-pgn": {}}}},
)
def export_library(session: SessionDep) -> Response:
    """Every game plus notes and saved lines, as a portable PGN download."""
    return Response(
        content=notes_service.export_library_pgn(session),
        media_type="application/x-chess-pgn; charset=utf-8",
        headers={
            "content-disposition": 'attachment; filename="blunderbase-library.pgn"'
        },
    )


@router.get("", response_model=GameList, summary="Search games")
def list_games(
    session: SessionDep,
    filters: FiltersDep,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    cards: Annotated[bool, Query(description="add the eval curve and the worst moments")] = False,
    order: Annotated[
        str, Query(description=f"one of: {', '.join(games_service.GAME_ORDERS)}")
    ] = games_service.DEFAULT_ORDER,
    direction: Annotated[str, Query(description="asc | desc")] = games_service.DEFAULT_DIRECTION,
) -> GameList:
    """One page of games, newest first unless `order` says otherwise, with the total.

    The order is the server's rather than the client's because a page is a page: sorting the
    fifty rows a client happens to hold would answer a different question than the one the
    column header asks, which is about the whole filtered library.
    """
    found = games_service.search_games(
        session, filters, limit=limit, offset=offset, order=order, direction=direction
    )
    rows = (
        games_service.game_cards(session, found)
        if cards
        else games_service.game_summaries(session, found)
    )
    return GameList(
        games=rows,
        total=games_service.count_games(session, filters),
        limit=limit,
        offset=offset,
    )


@router.post("/delete-all", response_model=GamesDeleted, summary="Delete every game")
def delete_all_games(
    session: SessionDep, settings: SettingsDep, body: GamesWipe, request: Request
) -> GamesDeleted:
    """Empty the library, rechecking the owner password when this runtime has one.

    A POST rather than a DELETE because the password travels in the body, and a body on a
    DELETE is something clients and proxies disagree about. On a server the password is
    checked the way the login route checks it, lockout and all: a browser that is already
    signed in has proved it is *a* session, not that the person at it meant this. Desktop
    has no owner password; its native session and explicit destructive dialog are the two
    checks instead.

    Accounts, engines, runners and the settings stay; so do notes about a position rather
    than about a game. The sync history goes, so the next sync of a source starts over —
    see `services.games.delete_all_games`.
    """
    if capabilities_for(settings).password_auth and (
        body.password is None
        or not auth_service.verify_password(session, body.password, source=password_source(request))
    ):
        raise ApiError(
            status.HTTP_401_UNAUTHORIZED, "invalid_password", "that is not the password"
        )
    return GamesDeleted(**asdict(games_service.delete_all_games(session)))


@router.post("/delete", response_model=GamesRemoved, summary="Delete the named games")
def delete_games(session: SessionDep, body: GameDeleteRequest) -> GamesRemoved:
    """Delete one game or a selection of them, with everything that was only about them.

    A POST for the reason `delete-all` is one: the ids travel in the body, and a body on a
    DELETE is something clients and proxies disagree about. One id is a batch of one, so the
    row button and the selection footer are the same call and the same receipt.

    No password, unlike the wipe: this deletes what the owner picked out and can see, not
    the library, and the page asks them to confirm the count first. An id that is not there
    takes itself out of the request rather than the rest of the selection with it — what
    comes back is what actually went.
    """
    return GamesRemoved(**asdict(games_service.delete_games(session, body.game_ids)))


@router.post(
    "/engine",
    response_model=GamesEngineChanged,
    summary="Show the engine on the named games, or hold it back again",
)
def post_games_engine(session: SessionDep, body: GamesEngineUpdate) -> GamesEngineChanged:
    """`PUT /games/{id}/engine` over a selection: the games page's "Show the engine".

    A POST for the reason `/games/delete` is one — the ids travel in the body. What comes
    back is how many games changed; one already that way, or not there, is not counted.
    """
    changed = games_service.set_engine_hidden_on(session, body.game_ids, body.hidden)
    return GamesEngineChanged(games=changed)


@router.get("/{game_id}", response_model=GameDetail, summary="One game with its analysis")
def get_game(
    session: SessionDep,
    game_id: int,
    ply_start: Annotated[int | None, Query(ge=0)] = None,
    ply_end: Annotated[int | None, Query(ge=0, description="inclusive")] = None,
    notes: Annotated[bool, Query(description="include the notes attached to the game")] = True,
) -> GameDetail:
    """Moves, merged evals, Maia predictions, the runs behind them and the notes.

    The ply window here is inclusive at both ends: it names moves to show, not the
    half-open window an analysis run is configured with.
    """
    detail = games_service.get_game_detail(
        session,
        game_id,
        ply_range=ply_range(ply_start, ply_end),
        include_notes=notes,
        include_kinds=True,
    )
    if detail is None:
        raise not_found("unknown_game", f"no game with id {game_id}")
    return GameDetail.model_validate(detail)


@router.get(
    "/{game_id}/pgn",
    summary="One game as PGN, with its notes and saved lines",
    response_class=Response,
    responses={200: {"content": {"application/x-chess-pgn": {}}}},
)
def get_game_pgn(session: SessionDep, game_id: int) -> Response:
    """What "Copy PGN" copies: comments, symbols, arrows and pinned variations included."""
    document = notes_service.export_game_pgn(session, game_id)
    if document is None:
        raise not_found("unknown_game", f"no game with id {game_id}")
    return Response(content=document, media_type="application/x-chess-pgn; charset=utf-8")


@router.put(
    "/{game_id}/engine",
    response_model=GameSummary,
    summary="Show the engine on one game, or hold it back again",
)
def put_game_engine(session: SessionDep, game_id: int, body: GameEngineUpdate) -> GameSummary:
    """Flip `engine_hidden` on one game and answer with the game as it now reads.

    This is the "Show the engine" button on a game that an import stored under
    `hide_engine_new_games`. Nothing about the analysis moves — the runs and their evals are
    where they were — only whether the screens show them for this game.
    """
    game = games_service.set_engine_hidden(session, game_id, body.hidden)
    if game is None:
        raise not_found("unknown_game", f"no game with id {game_id}")
    return GameSummary.model_validate(games_service.game_summaries(session, [game])[0])
