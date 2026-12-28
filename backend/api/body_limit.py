"""How much a caller nobody has checked may send.

FastAPI reads a request's whole body into memory before a handler, a dependency or the login
limiter runs. Behind the session guard that is the owner's own business — a PGN of a hundred
megabytes is a library being imported — but on the routes that answer without a session it
lets a stranger fill the memory of the one process there is. So those have a limit, and the
rest have none.

`/runner` needs a larger one, since a finished run carries a game's worth of evaluations: the
same 16 MB a frame may have on the socket, which is uvicorn's own default. `/mcp` is left out
because its bearer guard stands in front of anything that reads a body. In the demo everybody
is a stranger, so everything it answers is limited.
"""

from __future__ import annotations

from fastapi import FastAPI
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.api.auth import exempt
from backend.api.errors import ApiError, error_response

OPEN_BODY_BYTES = 64 * 1024
RUNNER_BODY_BYTES = 16 * 1024 * 1024

TOO_LARGE = "too_large"
DETAIL = "the request body is too large"


def limit_for(path: str, *, demo: bool) -> int | None:
    """The most bytes a body sent to this path may have, or None for no limit."""
    if path == "/mcp" or path.startswith("/mcp/"):
        return None
    if path == "/runner" or path.startswith("/runner/"):
        return RUNNER_BODY_BYTES
    return OPEN_BODY_BYTES if demo or exempt(path) else None


class BodyLimit:
    """ASGI middleware answering 413 to a body over its path's limit.

    `Content-Length` settles it before a byte is read. A chunked body does not announce its
    size, so what arrives is counted as well; the error raised from `receive` then comes out
    of the handler's own read and is answered like any other `ApiError`.
    """

    def __init__(self, app: ASGIApp, *, demo: bool) -> None:
        self.app = app
        self.demo = demo

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        limit = limit_for(scope["path"], demo=self.demo) if scope["type"] == "http" else None
        if limit is None:
            await self.app(scope, receive, send)
            return
        announced = Headers(scope=scope).get("content-length", "")
        if announced.isdecimal() and int(announced) > limit:
            response = error_response(413, TOO_LARGE, DETAIL)
            # The rest of the body is still on its way, and nobody is going to read it.
            response.headers["Connection"] = "close"
            await response(scope, receive, send)
            return
        received = 0

        async def counted() -> Message:
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise ApiError(413, TOO_LARGE, DETAIL, headers={"Connection": "close"})
            return message

        await self.app(scope, counted, send)


def install_body_limit(app: FastAPI, *, demo: bool) -> None:
    """Add the limit. After the guards, so it runs before them and sees the same bare paths."""
    app.add_middleware(BodyLimit, demo=demo)
