"""`/s` — links to single notes, the one part of the library a stranger can be shown.

Exempt from the session guard (`api/auth.py`), so what each route refuses is decided here
and in `services/note_links.py`: a link this installation did not sign, or one whose note is
gone, is a 404 whoever asks. A good link takes the owner to the note in the app. It takes
everybody else there as well, to the login screen, unless link previews are on — then they
see the note's own small page (`api/note_page.py`) and its board.

Nothing here is kept without asking again (`Cache-Control: no-cache`), so switching previews
off is in force on the next request. What a chat app has already copied is its own.
"""

from __future__ import annotations

from collections.abc import Callable

from fastapi import APIRouter, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy.orm import Session

from backend.api import note_page
from backend.api.auth import signed_in
from backend.api.deps import SessionDep, server_url
from backend.api.errors import ApiError
from backend.services import app_settings as app_settings_service
from backend.services import board_image, note_links

router = APIRouter(prefix=note_links.PREFIX, tags=["note links"])

# On every answer, the refusals and redirects included. The address is itself the key, so it
# must not travel on as a referrer or end up in a search index.
HEADERS = {
    "Cache-Control": "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
}
# One address, different answers: the owner is redirected, and the words follow the language.
PAGE_HEADERS = {**HEADERS, "Vary": "Accept-Language, Cookie"}


@router.head("/{token}", include_in_schema=False)
@router.get("/{token}", response_class=HTMLResponse, summary="Follow a link to a note")
def open_note(request: Request, session: SessionDep, token: str) -> Response:
    return _open(request, session, token, in_game=False)


@router.head("/{token}/game", include_in_schema=False)
@router.get(
    "/{token}/game", response_class=HTMLResponse, summary="Follow a link to a note in its game"
)
def open_note_in_game(request: Request, session: SessionDep, token: str) -> Response:
    return _open(request, session, token, in_game=True)


@router.head("/{token}/board.png", include_in_schema=False)
@router.get("/{token}/board.png", response_class=Response, summary="The linked note's board")
def note_board(session: SessionDep, token: str) -> Response:
    return _picture(session, token, board_image.board_png)


@router.head("/{token}/card.png", include_in_schema=False)
@router.get("/{token}/card.png", response_class=Response, summary="The link preview's picture")
def note_card(session: SessionDep, token: str) -> Response:
    return _picture(session, token, board_image.card_png)


def _open(request: Request, session: Session, token: str, *, in_game: bool) -> Response:
    # Asked before anything is read through `session`: the guard opens one of its own, and a
    # request that waited for a second pooled connection while holding a first is how a busy
    # pool stops moving.
    owner = signed_in(request)
    note = note_links.open_link(session, token)
    if note is None:
        raise _missing()
    app_path = note_links.app_path(session, note, in_game=in_game)
    if owner or not app_settings_service.get_note_previews_enabled(session):
        return RedirectResponse(app_path, status_code=302, headers=PAGE_HEADERS)
    document = note_page.render(
        note_links.shared_note(session, note),
        server=server_url(request),
        path=f"{note_links.PREFIX}/{token}",
        app_path=app_path,
        lang=note_page.language(request.headers.get("accept-language")),
    )
    return HTMLResponse(
        document,
        headers={**PAGE_HEADERS, "Content-Security-Policy": note_page.CONTENT_POLICY},
    )


def _picture(session: Session, token: str, draw: Callable[..., bytes]) -> Response:
    """One of the two pictures; the same 404 for every reason there is none to show."""
    if not app_settings_service.get_note_previews_enabled(session):
        raise _missing()
    note = note_links.open_link(session, token)
    shared = note_links.shared_note(session, note) if note is not None else None
    if shared is None or shared.placement is None:
        raise _missing()
    return Response(
        draw(shared.placement, flipped=shared.flipped), media_type="image/png", headers=HEADERS
    )


def _missing() -> ApiError:
    return ApiError(404, "unknown_link", "this link leads to no note", headers=HEADERS)
