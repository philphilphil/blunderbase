from __future__ import annotations

import json
import logging
from collections.abc import Callable
from urllib.parse import urlsplit

from anyio import to_thread
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from starlette.applications import Starlette
from starlette.datastructures import Headers
from starlette.routing import Route
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.config import Settings, get_settings
from backend.db.session import get_sessionmaker
from backend.mcp.server import build_server
from backend.services import auth as auth_service
from backend.services import mcp_keys as mcp_keys_service

logger = logging.getLogger(__name__)

# MCP's one door: streamable HTTP at `/mcp` inside the serve process, with a key minted on
# the Assistant page checked on every request in front of it.
MCP_PATH = "/mcp"
SCHEME = "bearer"
# What the SDK answers a Host it does not know with.
MISDIRECTED = 421
UNAUTHORIZED = {
    "error": "unauthorized",
    "message": "this endpoint needs an MCP key from the Assistant page in an Authorization header",
}
ASSISTANT_DISABLED = {
    "error": "assistant_disabled",
    "message": mcp_keys_service.ASSISTANT_DISABLED_MESSAGE,
}

Verifier = Callable[[str], bool]
# Whether the door is open at all right now, asked per request after the key is checked.
Gate = Callable[[], bool]


class BearerGuard:
    """ASGI middleware demanding a minted MCP key of every HTTP request.

    Only keys minted on the Assistant page open it, and `verify` looks each one up in the
    database on every request: a key minted after start-up works at once, and a revoked
    one stops on its next request. Browser passwords are never accepted.

    It sits outside the MCP app so an unauthenticated caller never reaches the protocol at
    all — not even to be told which tools exist. Lifespan and any other scope pass through
    untouched, because the streamable-HTTP app runs its session manager there.

    `enabled` is asked after the key: it is the owner's Settings › Features switch, so a
    right key on a switched-off assistant gets a 403 that says why, and a wrong one still
    gets the plain 401 — a stranger learns nothing about the switch. Asked per request,
    because the route is mounted once at start-up.

    A right key can still be refused behind it, by the Host check of `transport_security`,
    and the client only shows a bare 421. Only the owner's own key gets that far, so the
    guard logs the setting that is missing, once per name.
    """

    def __init__(self, app: ASGIApp, *, verify: Verifier, enabled: Gate) -> None:
        self.app = app
        self.verify = verify
        self.enabled = enabled
        self.named_hosts: set[str] = set()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        token = self.presented(Headers(scope=scope).get("authorization"))
        # Both lookups touch the database, so they stay off the event loop.
        if not token or not await to_thread.run_sync(self.verify, token):
            await self.reject(send)
            return
        if not await to_thread.run_sync(self.enabled):
            await self.refuse(send)
            return

        async def watched(message: Message) -> None:
            if message["type"] == "http.response.start" and message["status"] == MISDIRECTED:
                self.name_host(Headers(scope=scope))
            await send(message)

        await self.app(scope, receive, watched)

    def name_host(self, headers: Headers) -> None:
        """Log the `BLUNDERBASE_PUBLIC_URL` that would let this Host through."""
        host = headers.get("host", "")
        if not host or host in self.named_hosts:
            return
        self.named_hosts.add(host)
        # A proxy that says nothing about the scheme is taken for the usual one, https: the
        # setting also goes into a `runner.yaml`, where http sends the token unencrypted.
        scheme = "http" if headers.get("x-forwarded-proto") == "http" else "https"
        logger.warning(
            "/mcp refused a request for %s. If that is this server's address, "
            "set BLUNDERBASE_PUBLIC_URL=%s://%s",
            host,
            scheme,
            host,
        )

    @staticmethod
    def presented(header: str | None) -> str:
        """The token of a `Bearer …` header, or nothing."""
        scheme, _, presented = (header or "").partition(" ")
        if scheme.strip().casefold() != SCHEME:
            return ""
        return presented.strip()

    async def reject(self, send: Send) -> None:
        await _send_json(
            send, 401, UNAUTHORIZED, [(b"www-authenticate", b'Bearer realm="blunderbase"')]
        )

    async def refuse(self, send: Send) -> None:
        """The key is fine and the door is shut: the assistant is switched off."""
        await _send_json(send, 403, ASSISTANT_DISABLED)


async def _send_json(
    send: Send,
    status: int,
    payload: dict[str, str],
    headers: list[tuple[bytes, bytes]] | None = None,
) -> None:
    body = json.dumps(payload, separators=(",", ":")).encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
                *(headers or []),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


LOOPBACK_BINDS = frozenset({"127.0.0.1", "localhost", "::1"})
LOOPBACK_HOSTS = ("127.0.0.1:*", "localhost:*", "[::1]:*", "127.0.0.1", "localhost", "[::1]")
LOOPBACK_ORIGINS = ("http://127.0.0.1:*", "http://localhost:*", "http://[::1]:*")
DEFAULT_PORTS = {"http": 80, "https": 443}


def transport_security(settings: Settings) -> TransportSecuritySettings | None:
    """The SDK's Host/Origin check, told about the name this installation is reached by.

    On a loopback bind the SDK switches DNS-rebinding protection on and, left alone,
    accepts only a localhost Host — so a reverse proxy in front of a source checkout,
    forwarding `Host: blunderbase.example.com`, got 421 for every request. The check
    stays on; `BLUNDERBASE_PUBLIC_URL` (which that setup already needs) joins the
    loopback names on its allow-list. A non-loopback bind returns None and keeps the
    SDK's own answer, which is no Host check: that server is meant to be reached by
    whatever name the network gives it, and the bearer key is its door.
    """
    if settings.host not in LOOPBACK_BINDS:
        return None
    hosts = list(LOOPBACK_HOSTS)
    origins = list(LOOPBACK_ORIGINS)
    public = urlsplit(settings.public_url.strip())
    try:
        port = public.port
    except ValueError:  # "host:abc" — not a URL anything could be reached by
        public = public._replace(netloc="")
        port = None
    if public.scheme in {"http", "https"} and public.netloc:
        netloc = public.netloc.rpartition("@")[2].lower()
        hosts.append(netloc)
        origins.append(f"{public.scheme}://{netloc}")
        if port is None:
            # A proxy may pass the port along in Host even when it is the default one.
            hosts.append(f"{netloc}:*")
        elif port == DEFAULT_PORTS[public.scheme]:
            # `https://host:443/` names the same place as `https://host/`, and clients
            # leave a default port out of Host and Origin — allow the bare forms too.
            bare = netloc.rpartition(":")[0]
            hosts.append(bare)
            origins.append(f"{public.scheme}://{bare}")
    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=hosts,
        allowed_origins=origins,
    )


def create_http_app(
    settings: Settings | None = None,
    *,
    server: MCPServer | None = None,
    sessions: sessionmaker[Session] | None = None,
    path: str = MCP_PATH,
    json_response: bool = False,
) -> ASGIApp:
    """The streamable-HTTP transport behind a minted key and the assistant switch.

    Stateless: every request carries everything it needs, so the owner's client can
    reconnect, or reach a restarted server, without a session to resume.

    Built whether or not setup has happened or a key exists: the guard asks the database
    per request, so a key minted later works without rebuilding anything.
    """
    resolved = settings or get_settings()
    app = (server or build_server(resolved, sessions)).streamable_http_app(
        streamable_http_path=path,
        json_response=json_response,
        stateless_http=True,
        host=resolved.host,
        transport_security=transport_security(resolved),
    )
    return BearerGuard(
        app,
        verify=key_verifier(resolved, sessions),
        enabled=assistant_gate(resolved, sessions),
    )


def assistant_gate(settings: Settings, sessions: sessionmaker[Session] | None = None) -> Gate:
    """Ask the owner's Settings › Features switch on every request.

    A database that cannot be read is a shut door rather than a stack trace, the same
    reading `key_verifier` gives a database without its key table.
    """
    factory = sessions or get_sessionmaker(settings)

    def enabled() -> bool:
        try:
            with factory() as session:
                return mcp_keys_service.assistant_enabled(session)
        except SQLAlchemyError:
            return False

    return enabled


def key_verifier(settings: Settings, sessions: sessionmaker[Session] | None = None) -> Verifier:
    """Check a minted MCP key against the database on every request.

    Keys created after start-up become usable immediately, and revocation takes effect on
    the next request.
    """
    factory = sessions or get_sessionmaker(settings)

    def verify(token: str) -> bool:
        try:
            with factory() as session:
                return auth_service.verify_bearer(session, token)
        except SQLAlchemyError:
            # A database without the key table cannot authenticate a key.
            return False

    return verify


def mount_http_app(
    app: Starlette,
    settings: Settings | None = None,
    *,
    sessions: sessionmaker[Session] | None = None,
    path: str = MCP_PATH,
) -> MCPServer:
    """Add the guarded transport to another app's routes, and hand back its server.

    This is what puts the coach and the browser in one process: the MCP tools that drive
    the live board and the `/events` sockets watching it are then the same
    `services.live` state, and the owner's page follows what the coach does.

    A `Route` rather than a `Mount`, because the transport owns exactly one path and has
    no sub-paths of its own: mounted, `/mcp` would answer with a redirect to `/mcp/` that
    a client posting JSON-RPC has no reason to follow.

    The route exists before setup. Without a minted key the guard answers 401 to
    everyone. A key minted on Assistant works immediately because the route and its task
    group are already there. The route exists whether or not the owner has switched the
    assistant on, for the same reason: the switch is asked per request, so turning it on
    needs no restart.

    The caller keeps `server.session_manager.run()` open for as long as it serves. The
    transport runs its sessions in a task group that context opens, and the host app
    never drives a route's lifespan.

    A session manager runs once and never again, so a second call replaces the route
    rather than adding one: the transport belongs to the lifespan that is serving, and an
    app started twice gets a working transport both times.
    """
    resolved = settings or get_settings()
    server = build_server(resolved, sessions)
    transport = create_http_app(resolved, server=server, sessions=sessions, path=path)
    routes = app.router.routes
    routes[:] = [route for route in routes if not (isinstance(route, Route) and route.path == path)]
    routes.append(Route(path, endpoint=transport))
    return server
