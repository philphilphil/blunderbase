"""The door in front of the API.

Blunderbase used to bind to loopback and carry no auth at all; deployed on the open
internet that is not a policy, it is an open database. So every route is guarded, and the
short list of things that are not is here rather than spread across the routers:

- `/health`, because the container's healthcheck has no cookie jar;
- `/lichess/callback`, where Lichess sends a browser back after "Connect Lichess". On the
  desktop app that is the person's own browser, which has no session here; the single-use
  state `services/lichess_connection.py` checks is what guards it instead;
- `/auth/*`, because a locked door needs a handle;
- `/mcp`, which has its own bearer guard in front of the protocol itself;
- `/runner`, the transport a remote runner speaks, which carries its own per-runner bearer
  token instead of a cookie. `/runners` — the owner's CRUD over the same rows — is
  deliberately *not* exempt: the rule below is `path == prefix or path.startswith(prefix +
  "/")`, so the plural never falls under the singular's exemption;
- `/manual`, the built manual. It is where an owner reads how to choose their first
  password and how to get back in, so it is no use behind the password; it is static
  markdown that says nothing about this library, so there is nothing there to guard;
- `/s`, the links to single notes (`routes/note_links.py`). The person who was sent one has
  no session, so the signature in the address is what guards it, and with link previews off
  it says nothing at all. The same rule as above keeps `/settings`, `/stats` and `/search`
  out of this: only `/s` itself and what is under `/s/` is exempt;
- the built web app and its `index.html`, because the page has to load in order to show
  the login screen. That one is not a rule here at all — `install_auth` is added to the
  middleware stack *before* `install_web`, so a static file is answered by `WebApp` and
  never reaches this guard, while `/api/...` and the bare router paths do.

An unauthenticated request is always JSON, never a redirect: the client is a fetch call,
and a 302 to a login page it cannot render is worse than a status it can branch on. When
nobody has chosen a password yet the body says `setup_required` instead of `unauthorized`,
which is how the UI knows to show the setup screen rather than the login one.

A cookie says which browser is asking, not which page in it. `SameSite=Lax` keeps other
sites out, but a sibling subdomain or another port on the same host is the *same* site, and
the browser attaches the cookie to what a page there sends. So a write or a socket that the
browser says a page of another origin started is refused (`cross_origin`), the exempt `/auth`
included and only the two bearer-guarded prefixes left out: no browser attaches a bearer
token by itself.

Desktop mode keeps the same guard but replaces the persistent owner password with a
per-launch token supplied by the native shell. Passwordless there means transparent
authentication, not an unguarded loopback API.

Demo mode is the one shape with no door: everyone is the owner of a library that cannot be
changed. The guard lets every request through and `api/readonly.py` is what refuses the
writes — two middlewares rather than one, because "who may look" and "who may touch" are
different questions and only the demo answers both the same way.
"""

from __future__ import annotations

import logging
import secrets

from anyio import to_thread
from fastapi import FastAPI
from starlette.datastructures import Headers
from starlette.requests import HTTPConnection, Request
from starlette.responses import Response
from starlette.types import ASGIApp, Receive, Scope, Send

from backend.api.errors import error_response
from backend.config import Settings
from backend.db.session import get_sessionmaker
from backend.runtime import capabilities_for
from backend.services import auth as auth_service

logger = logging.getLogger(__name__)

COOKIE_NAME = "blunderbase_session"
DESKTOP_TOKEN_HEADER = "x-blunderbase-desktop-token"
COOKIE_MAX_AGE = int(auth_service.SESSION_TTL.total_seconds())
COOKIE_SAMESITE = "lax"

# A `Secure` cookie is dropped by the browser over plain HTTP, so it cannot be the default
# for a developer on `http://localhost`. Everywhere else it is: a deployment reachable by
# name is a deployment that belongs behind TLS. `BLUNDERBASE_COOKIE_SECURE` is the owner
# overriding that rule in either direction — `false` for a private network reached over
# plain HTTP on purpose.
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "[::1]"})

EXEMPT_EXACT = frozenset({"/health", "/lichess/callback"})
EXEMPT_PREFIXES = ("/auth", "/mcp", "/runner", "/manual", "/s")

# Guarded by a bearer token, which a page has to be given before it can send it.
BEARER_PREFIXES = ("/mcp", "/runner")

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

# 4401 rather than 1008: the 4000 range is the application's, and mirroring HTTP's 401
# lets the page tell "you are not signed in" from "the server went away".
WS_CLOSE_UNAUTHORIZED = 4401
WS_CLOSE_CROSS_ORIGIN = 4403

AUTHENTICATED = "authenticated"
SETUP_REQUIRED = "setup_required"
UNAUTHORIZED = "unauthorized"
CROSS_ORIGIN = "cross_origin"

DETAIL = {
    SETUP_REQUIRED: "no password has been set yet; choose one at POST /auth/setup",
    UNAUTHORIZED: "sign in at POST /auth/login",
    CROSS_ORIGIN: "this request came from a page of another origin",
}


def exempt(path: str) -> bool:
    """Whether this path is one of the few that answer without a session."""
    return path in EXEMPT_EXACT or _under(path, EXEMPT_PREFIXES)


def _under(path: str, prefixes: tuple[str, ...]) -> bool:
    return any(path == prefix or path.startswith(f"{prefix}/") for prefix in prefixes)


def cross_origin(headers: Headers) -> bool:
    """Whether the browser says a page of another origin sent this request.

    `Sec-Fetch-Site` is worked out in the browser, against the address the browser used, and
    no page can forge it, so it holds behind any proxy. Where it is missing the request is let
    by: over plain HTTP, on Chrome's sockets, and from what is no page at all (the iOS app, a
    script). Comparing `Origin` with `Host` would cover the first two, but a proxy may rewrite
    `Host` or drop its port, and the owner behind one would be locked out of a server that
    worked before.
    """
    return headers.get("sec-fetch-site", "none") not in ("same-origin", "none")


def cookie_secure(request: Request) -> bool:
    """Whether the session cookie should carry `Secure` for this request's origin."""
    # A request that arrived over TLS always gets the flag: `false` excuses plain HTTP, it
    # does not weaken an installation that is — or later ends up — behind TLS as well.
    if request.url.scheme == "https":
        return True
    configured = request.app.state.settings.cookie_secure
    if configured is not None:
        return configured
    return (request.url.hostname or "").lower() not in LOOPBACK_HOSTS


def password_source(request: Request) -> str:
    """Use only the peer address resolved by the server's trusted-proxy handling."""
    return request.client.host if request.client is not None else "unknown"


def name_untrusted_proxy(request: Request) -> None:
    """Log the `FORWARDED_ALLOW_IPS` this deployment is missing, once per address.

    uvicorn takes the client's address out of `X-Forwarded-For` when it trusts the peer. So a
    client that is not named in that header is the proxy itself, untrusted: every visitor
    then shares its sign-in limit, and a stranger's guesses lock the owner out too.

    Said and never acted on, because the header alone proves nothing: with an open port, a
    stranger can come from the same Docker gateway address as the proxy. And said only after
    the owner's password was right, so that nobody else can put an address into the log for
    the owner to trust.
    """
    peer = request.client.host if request.client is not None else ""
    forwarded = [
        entry.strip()
        for header in request.headers.getlist("x-forwarded-for")
        for entry in header.split(",")
    ]
    if not peer or not any(forwarded):
        return
    # An entry may carry a port: `1.2.3.4:5678`, `[::1]:5678`.
    if any(entry == peer or entry.startswith((f"{peer}:", f"[{peer}]")) for entry in forwarded):
        return
    named: set[str] = request.app.state.named_proxies
    if peer in named:
        return
    named.add(peer)
    logger.warning(
        "You signed in through a proxy at %s that is not trusted, so all visitors share one "
        "sign-in limit. If that is your proxy, and nobody can reach Blunderbase without it, "
        "set FORWARDED_ALLOW_IPS=%s. See https://blunderbase.org/manual/operate/deploy/",
        peer,
        peer,
    )


def set_session_cookie(response: Response, request: Request, token: str) -> None:
    """Hand the browser its session. HTTP-only, so no script of any origin can read it."""
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=COOKIE_MAX_AGE,
        path="/",
        httponly=True,
        samesite=COOKIE_SAMESITE,
        secure=cookie_secure(request),
    )


def clear_session_cookie(response: Response, request: Request) -> None:
    """Take it back. The attributes have to match the ones it was set with."""
    response.delete_cookie(
        COOKIE_NAME,
        path="/",
        httponly=True,
        samesite=COOKIE_SAMESITE,
        secure=cookie_secure(request),
    )


class AuthGuard:
    """ASGI middleware demanding a session cookie of every request that is not exempt.

    Middleware rather than a dependency so that a route added later is guarded by having
    been added, and so that the `/events` WebSocket — which a `Depends` would reach only
    after the handshake — is refused by the same rule as everything else.

    The check is a database read and the loop must not do one: it goes out to a worker
    thread, the same place a `def` handler's queries run — and because those threads are
    the scarce thing under load, a token the database has just confirmed is taken on trust
    for a few seconds (`auth_service.token_recently_validated`) rather than costing that
    thread and those two reads again on the very next request of the same burst.
    """

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if self.foreign(scope):
            if scope["type"] == "websocket":
                await _deny_socket(receive, send, CROSS_ORIGIN, WS_CLOSE_CROSS_ORIGIN)
                return
            await error_response(403, CROSS_ORIGIN, DETAIL[CROSS_ORIGIN])(scope, receive, send)
            return
        if scope["type"] not in ("http", "websocket") or exempt(scope["path"]):
            await self.app(scope, receive, send)
            return
        token = HTTPConnection(scope).cookies.get(COOKIE_NAME)
        state = await to_thread.run_sync(self.state, token)
        if state == AUTHENTICATED:
            await self.app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            await _deny_socket(receive, send, state)
            return
        await error_response(401, state, DETAIL[state])(scope, receive, send)

    def foreign(self, scope: Scope) -> bool:
        """Whether this is a write or a socket that another origin's page started."""
        if scope["type"] == "http":
            if scope["method"] in SAFE_METHODS:
                return False
        elif scope["type"] != "websocket":
            return False
        return not _under(scope["path"], BEARER_PREFIXES) and cross_origin(Headers(scope=scope))

    def state(self, token: str | None, *, cached: bool = True) -> str:
        """Whether this cookie gets in, and if not, which of the two reasons it is.

        A cookie confirmed moments ago answers without a Session at all; anything else —
        an unknown cookie, no cookie, a deployment nobody has set a password on — is
        decided by the database, and only the yes is worth remembering.
        """
        if self.settings.demo:
            return AUTHENTICATED
        capabilities = capabilities_for(self.settings)
        if not capabilities.password_auth:
            expected = self.settings.desktop_token.get_secret_value()
            return (
                AUTHENTICATED
                if token is not None and secrets.compare_digest(token, expected)
                else UNAUTHORIZED
            )
        if cached and auth_service.token_recently_validated(token):
            return AUTHENTICATED
        with get_sessionmaker(self.settings)() as session:
            if auth_service.setup_required(session):
                return SETUP_REQUIRED
            if not token or not auth_service.validate_session(session, token):
                return UNAUTHORIZED
        auth_service.remember_valid_token(token)
        return AUTHENTICATED


def signed_in(request: Request) -> bool:
    """Whether this caller would have passed the guard, for an exempt route that answers the
    owner differently from a stranger. Reads the database, so it belongs in a `def` handler."""
    guard = AuthGuard(request.app, request.app.state.settings)
    return guard.state(request.cookies.get(COOKIE_NAME)) == AUTHENTICATED


async def _deny_socket(
    receive: Receive, send: Send, state: str, code: int = WS_CLOSE_UNAUTHORIZED
) -> None:
    """Accept, then close with the reason.

    Closing before the accept would reject the handshake with a bare HTTP 403 and no code
    at all; a browser learns nothing from that, and the page needs to know it should show
    the login screen rather than retry the connection.
    """
    message = await receive()
    if message["type"] != "websocket.connect":
        return
    await send({"type": "websocket.accept"})
    await send({"type": "websocket.close", "code": code, "reason": state})


def install_auth(app: FastAPI, settings: Settings) -> None:
    """Add the guard. Must be added before `install_web`, so the page is served in front
    of it and the `/api` prefix has already come off the paths it sees."""
    app.add_middleware(AuthGuard, settings=settings)
    app.state.named_proxies = set()
