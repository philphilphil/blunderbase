from __future__ import annotations

import asyncio
import json
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from mcp.types import LATEST_PROTOCOL_VERSION
from sqlalchemy.orm import Session, sessionmaker
from starlette.types import Receive, Scope, Send

from backend.api.app import create_app
from backend.config import Settings
from backend.db.migrate import upgrade_to_head
from backend.db.session import get_sessionmaker
from backend.mcp.http import BearerGuard, create_http_app, transport_security
from backend.services import app_settings
from backend.services import auth as auth_service
from backend.services import mcp_keys as mcp_keys_service
from tests.conftest import assistant_on_for, minted_key, minted_key_for

KEY = "not-the-key-you-are-looking-for"
PASSWORD = "the-owners-own-password"
BASE_URL = "http://127.0.0.1:8765"
MCP_HEADERS = {
    "content-type": "application/json",
    "accept": "application/json, text/event-stream",
}
INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": LATEST_PROTOCOL_VERSION,
        "capabilities": {},
        "clientInfo": {"name": "bearer-test", "version": "1"},
    },
}


@pytest.fixture()
def transport_settings(tmp_path: Any) -> Settings:
    """Settings for a transport built over the in-memory `sessions`, not a file."""
    return Settings(root=tmp_path)


def guard(*, switched_on: bool = True) -> BearerGuard:
    """The guard in front of `echo`, with KEY as the one minted key."""
    return BearerGuard(echo, verify=lambda token: token == KEY, enabled=lambda: switched_on)


async def echo(scope: Scope, receive: Receive, send: Send) -> None:
    """The app behind the guard, standing in for the MCP transport."""
    if scope["type"] == "lifespan":
        while True:
            message = await receive()
            if message["type"] == "lifespan.startup":
                await send({"type": "lifespan.startup.complete"})
            elif message["type"] == "lifespan.shutdown":
                await send({"type": "lifespan.shutdown.complete"})
                return
    body = json.dumps({"reached": scope["path"]}).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 200,
            "headers": [(b"content-type", b"application/json")],
        }
    )
    await send({"type": "http.response.body", "body": body})


@asynccontextmanager
async def running(app: Any) -> AsyncIterator[httpx.AsyncClient]:
    """An ASGI app with its lifespan started, and a client pointed at it.

    The streamable-HTTP app runs its session manager in the lifespan, and httpx's ASGI
    transport does not drive lifespan itself, so the protocol is spoken here by hand.
    """
    incoming: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    outgoing: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    task = asyncio.create_task(
        app({"type": "lifespan", "asgi": {"version": "3.0"}}, incoming.get, outgoing.put)
    )
    await incoming.put({"type": "lifespan.startup"})
    started = await outgoing.get()
    assert started["type"] == "lifespan.startup.complete", started
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=BASE_URL
        ) as client:
            yield client
    finally:
        await incoming.put({"type": "lifespan.shutdown"})
        await outgoing.get()
        await task


# --- the guard itself ------------------------------------------------------


async def test_a_request_without_a_key_is_refused() -> None:
    async with running(guard()) as client:
        response = await client.get("/mcp")
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")
    assert response.json()["error"] == "unauthorized"


async def test_a_request_with_the_wrong_key_is_refused() -> None:
    async with running(guard()) as client:
        response = await client.get("/mcp", headers={"authorization": f"Bearer {KEY}x"})
    assert response.status_code == 401


@pytest.mark.parametrize(
    "header",
    ["", KEY, f"Basic {KEY}", f"Bearer{KEY}", "Bearer", "Bearer "],
)
async def test_a_malformed_authorization_header_is_refused(header: str) -> None:
    async with running(guard()) as client:
        response = await client.get("/mcp", headers={"authorization": header})
    assert response.status_code == 401


async def test_the_right_key_reaches_the_app() -> None:
    async with running(guard()) as client:
        response = await client.get("/mcp", headers={"authorization": f"Bearer {KEY}"})
    assert response.status_code == 200
    assert response.json() == {"reached": "/mcp"}


async def test_the_scheme_is_read_case_insensitively() -> None:
    async with running(guard()) as client:
        response = await client.get("/mcp", headers={"authorization": f"bearer {KEY}"})
    assert response.status_code == 200


async def test_the_switch_is_asked_only_after_the_key() -> None:
    """A right key on a switched-off assistant hears why; a wrong one hears the plain 401,
    so a stranger learns nothing about the switch."""
    async with running(guard(switched_on=False)) as client:
        right = await client.get("/mcp", headers={"authorization": f"Bearer {KEY}"})
        wrong = await client.get("/mcp", headers={"authorization": f"Bearer {KEY}x"})
        none = await client.get("/mcp")
    assert right.status_code == 403
    assert right.json()["error"] == "assistant_disabled"
    assert "reached" not in right.text
    assert wrong.status_code == 401
    assert none.status_code == 401


def test_there_is_no_mcp_command(settings: Settings) -> None:
    """`/mcp` inside `serve` is the only door: no stdio server, no second HTTP process."""
    from backend import cli

    assert "mcp" not in cli.COMMANDS
    with pytest.raises(SystemExit):
        cli.build_parser(settings).parse_args(["mcp"])


# --- browser passwords are refused --------------------------------


async def test_the_owners_password_is_refused(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    with sessions() as session:
        auth_service.set_password(session, PASSWORD)
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)

    async with running(app) as client:
        response = await client.post(
            "/mcp",
            json=INITIALIZE,
            headers={**MCP_HEADERS, "authorization": f"Bearer {PASSWORD}"},
        )

    assert response.status_code == 401
    assert "serverInfo" not in response.text


async def test_an_unknown_token_is_refused(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    with sessions() as session:
        auth_service.set_password(session, PASSWORD)
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)

    async with running(app) as client:
        response = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": "Bearer nearly"}
        )

    assert response.status_code == 401
    assert "serverInfo" not in response.text


async def test_a_minted_key_works_but_the_password_is_refused(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    """The key works; the password remains restricted to browser login."""
    with sessions() as session:
        auth_service.set_password(session, PASSWORD)
        token = minted_key(session)
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)

    async with running(app) as client:
        with_key = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
        )
        with_password = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {PASSWORD}"}
        )
        with_neither = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": "Bearer nearly"}
        )

    assert with_key.status_code == 200
    assert with_password.status_code == 401
    assert with_neither.status_code == 401


# --- minted keys, through the real verifier --------------------------------


async def test_a_stored_key_is_accepted_through_the_real_verifier(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    with sessions() as session:
        auth_service.set_password(session, PASSWORD)
        token = minted_key(session, "laptop")
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)

    async with running(app) as client:
        response = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
        )

    assert response.status_code == 200
    assert response.json()["result"]["serverInfo"]["name"] == "blunderbase"


async def test_a_stored_key_is_refused_while_the_assistant_is_off(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    """The real gate, asked per request: off is a 403 that says why, on again opens."""
    with sessions() as session:
        auth_service.set_password(session, PASSWORD)
        token = minted_key(session, "laptop")
        app_settings.set_value(session, app_settings.ASSISTANT_ENABLED, 0)
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    authorized = {**MCP_HEADERS, "authorization": f"Bearer {token}"}

    async with running(app) as client:
        off = await client.post("/mcp", json=INITIALIZE, headers=authorized)
        with sessions() as session:
            app_settings.set_value(session, app_settings.ASSISTANT_ENABLED, 1)
        on = await client.post("/mcp", json=INITIALIZE, headers=authorized)

    assert off.status_code == 403
    assert off.json()["error"] == "assistant_disabled"
    assert "serverInfo" not in off.text
    assert on.status_code == 200


async def test_a_revoked_key_is_rejected(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    with sessions() as session:
        auth_service.set_password(session, PASSWORD)
        token = minted_key(session, "laptop")
        [key] = mcp_keys_service.list_keys(session)
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)

    async with running(app) as client:
        before = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
        )
        with sessions() as session:
            assert mcp_keys_service.delete_key(session, key.id)
        after = await client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
        )

    assert before.status_code == 200
    assert after.status_code == 401
    assert "serverInfo" not in after.text


async def test_the_mcp_transport_turns_an_unauthorized_client_away(
    transport_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    """And turns it away in front of the protocol: no server info, no tool list."""
    with sessions() as session:
        minted_key(session)
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    async with running(app) as client:
        response = await client.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS)
    assert response.status_code == 401
    assert "serverInfo" not in response.text


# --- the transport inside the API app --------------------------------------


def test_the_transport_is_mounted_in_the_api_app(settings: Settings) -> None:
    """One process for the coach and the browser, which is what live mode needs."""
    settings.analysis_workers = False
    token = minted_key_for(settings)
    app = create_app(settings)
    with TestClient(app, base_url=BASE_URL) as client:
        assert app.state.mcp is not None
        assert client.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS).status_code == 401
        response = client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
        )
    assert response.status_code == 200
    assert '"blunderbase"' in response.text


@pytest.mark.parametrize(
    ("public_url", "host"),
    [
        ("https://blunderbase.example.com/", "blunderbase.example.com"),
        ("https://blunderbase.example.com/", "blunderbase.example.com:443"),
        # The default port spelled out still names the port-less Host and Origin clients send.
        ("https://blunderbase.example.com:443/", "blunderbase.example.com"),
        ("https://blunderbase.example.com:443/", "blunderbase.example.com:443"),
    ],
)
def test_the_public_hostname_reaches_mcp_on_a_loopback_bind(
    settings: Settings, public_url: str, host: str
) -> None:
    """A source checkout on the default 127.0.0.1 behind a local proxy: the Host the
    client sends is the proxy's name, which BLUNDERBASE_PUBLIC_URL says is this server."""
    settings.analysis_workers = False
    settings.public_url = public_url
    assert settings.host == "127.0.0.1"
    token = minted_key_for(settings)
    app = create_app(settings)
    with TestClient(app, base_url=BASE_URL) as client:
        response = client.post(
            "/mcp",
            json=INITIALIZE,
            headers={
                **MCP_HEADERS,
                "host": host,
                "origin": "https://blunderbase.example.com",
                "authorization": f"Bearer {token}",
            },
        )
    assert response.status_code == 200, response.text
    assert '"blunderbase"' in response.text


def test_the_allow_list_follows_the_public_urls_port(settings: Settings) -> None:
    """A default port in the URL adds the bare name; any other port stays exact."""
    settings.public_url = "http://bb.example.com:80"
    allowed = transport_security(settings)
    assert allowed is not None
    assert {"bb.example.com:80", "bb.example.com"} <= set(allowed.allowed_hosts)
    assert {"http://bb.example.com:80", "http://bb.example.com"} <= set(allowed.allowed_origins)

    settings.public_url = "https://bb.example.com:8443/"
    allowed = transport_security(settings)
    assert allowed is not None
    assert "bb.example.com:8443" in allowed.allowed_hosts
    assert "bb.example.com" not in allowed.allowed_hosts
    assert "https://bb.example.com" not in allowed.allowed_origins

    settings.public_url = "https://bb.example.com:notaport/"
    allowed = transport_security(settings)
    assert allowed is not None
    assert not any("bb.example.com" in host for host in allowed.allowed_hosts)


def test_a_loopback_bind_still_refuses_a_stranger_hostname(settings: Settings) -> None:
    """The DNS-rebinding check stays on: a name that is neither loopback nor the public
    URL is refused before the protocol, key or no key."""
    settings.analysis_workers = False
    settings.public_url = "https://blunderbase.example.com"
    token = minted_key_for(settings)
    app = create_app(settings)
    with TestClient(app, base_url=BASE_URL) as client:
        response = client.post(
            "/mcp",
            json=INITIALIZE,
            headers={**MCP_HEADERS, "host": "evil.example", "authorization": f"Bearer {token}"},
        )
    assert response.status_code == 421


@pytest.mark.parametrize(
    ("forwarded_proto", "address"),
    [
        ("https", "https://blunderbase.example.com"),
        (None, "https://blunderbase.example.com"),
        ("http", "http://blunderbase.example.com"),
    ],
)
def test_a_refused_hostname_is_named_with_the_setting_that_lets_it_in(
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    forwarded_proto: str | None,
    address: str,
) -> None:
    """The client only shows a 421, so the log says what is missing: once, and only for a
    request that carried a right key, which is itself never in the line."""
    settings.analysis_workers = False
    token = minted_key_for(settings)
    headers = {**MCP_HEADERS, "host": "blunderbase.example.com"}
    if forwarded_proto is not None:
        headers["x-forwarded-proto"] = forwarded_proto

    def hints() -> list[str]:
        return [line for line in caplog.messages if "BLUNDERBASE_PUBLIC_URL" in line]

    with TestClient(create_app(settings), base_url=BASE_URL) as client:
        wrong = {**headers, "authorization": "Bearer bb_mcp_nonsense"}
        assert client.post("/mcp", json=INITIALIZE, headers=wrong).status_code == 401
        assert hints() == []
        right = {**headers, "authorization": f"Bearer {token}"}
        for _ in range(2):
            assert client.post("/mcp", json=INITIALIZE, headers=right).status_code == 421
    [hint] = hints()
    assert "/mcp refused a request for blunderbase.example.com." in hint
    assert hint.endswith(f"set BLUNDERBASE_PUBLIC_URL={address}")
    assert token not in caplog.text


def test_a_wildcard_bind_takes_any_hostname(settings: Settings) -> None:
    """`serve --host 0.0.0.0` / BLUNDERBASE_HOST=0.0.0.0 is reached by whatever name or
    LAN address the network gives it; the bearer key is the door."""
    settings.analysis_workers = False
    settings.host = "0.0.0.0"
    token = minted_key_for(settings)
    app = create_app(settings)
    with TestClient(app, base_url=BASE_URL) as client:
        response = client.post(
            "/mcp",
            json=INITIALIZE,
            headers={
                **MCP_HEADERS,
                "host": "192.168.1.20:8765",
                "authorization": f"Bearer {token}",
            },
        )
    assert response.status_code == 200, response.text


def test_serve_hands_its_host_flag_to_the_app(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The flag used to change only uvicorn's bind; the app kept the loopback default."""
    import uvicorn

    from backend import cli

    # Set first so monkeypatch restores whatever the command writes over it.
    monkeypatch.setenv("BLUNDERBASE_HOST", "127.0.0.1")
    monkeypatch.setattr(uvicorn, "run", lambda *args, **kwargs: None)
    args = cli.build_parser(settings).parse_args(["serve", "--host", "0.0.0.0"])
    assert cli.command_serve(args, settings) == 0
    assert settings.host == "0.0.0.0"
    assert os.environ["BLUNDERBASE_HOST"] == "0.0.0.0"


def test_the_transport_is_mounted_for_a_password_with_no_key_minted(
    settings: Settings,
) -> None:
    """A deployment set up through the web UI has the route before any key exists."""
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        auth_service.set_password(session, PASSWORD)
    settings.analysis_workers = False
    app = create_app(settings)

    # Nothing at build time: with no key there is nothing to mount around until the
    # lifespan has migrated the database and opened the session manager's task group.
    assert app.state.mcp is None
    with TestClient(app, base_url=BASE_URL) as client:
        assert app.state.mcp is not None
        assert client.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS).status_code == 401
        response = client.post(
            "/mcp",
            json=INITIALIZE,
            headers={**MCP_HEADERS, "authorization": f"Bearer {PASSWORD}"},
        )
    assert response.status_code == 401
    assert "serverInfo" not in response.text


def test_the_transport_refuses_everyone_before_first_run_setup(settings: Settings) -> None:
    """No key and no password yet: the route is there, and it lets nobody past."""
    settings.analysis_workers = False
    app = create_app(settings)
    with TestClient(app, base_url=BASE_URL) as client:
        assert app.state.mcp is not None
        assert client.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS).status_code == 401
        guessed = client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": "Bearer anything"}
        )
    assert guessed.status_code == 401
    assert "serverInfo" not in guessed.text


def test_guessing_at_mcp_does_not_lock_the_owner_out_of_the_browser(
    settings: Settings,
) -> None:
    """`/mcp` is unauthenticated by design — the bearer check is its authentication — so a
    stranger reaching it must not be able to spend the login's lockout on the owner."""
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        auth_service.set_password(session, PASSWORD)
    settings.analysis_workers = False
    app = create_app(settings)

    with TestClient(app, base_url=BASE_URL) as client:
        for guess in range(auth_service.LOCKOUT_THRESHOLD * 3):
            refused = client.post(
                "/mcp",
                json=INITIALIZE,
                headers={**MCP_HEADERS, "authorization": f"Bearer nearly-{guess}"},
            )
            assert refused.status_code == 401

        signed_in = client.post("/auth/login", json={"password": PASSWORD})

    assert signed_in.status_code == 200


def test_a_key_minted_through_the_ui_reaches_mcp_without_a_restart(
    settings: Settings,
) -> None:
    """Setup alone cannot open MCP; minting a key does, without restarting."""
    settings.analysis_workers = False
    assistant_on_for(settings)
    app = create_app(settings)
    with TestClient(app, base_url=BASE_URL) as client:
        before = client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {PASSWORD}"}
        )
        assert before.status_code == 401

        assert client.post("/auth/setup", json={"password": PASSWORD}).status_code == 200

        assert client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {PASSWORD}"}
        ).status_code == 401
        created = client.post("/api/mcp-keys", json={"name": "assistant"})
        assert created.status_code == 201
        token = created.json()["token"]
        after = client.post(
            "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
        )
    assert after.status_code == 200
    assert '"blunderbase"' in after.text
