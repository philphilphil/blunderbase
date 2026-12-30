"""One build, three runtime surfaces: server, self-contained desktop, and the public demo."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from backend.api.app import create_app
from backend.api.auth import COOKIE_NAME, DESKTOP_TOKEN_HEADER
from backend.api.body_limit import OPEN_BODY_BYTES
from backend.config import Settings
from tests.conftest import API_BASE_URL, assistant_on_for
from tests.test_mcp_http import INITIALIZE, MCP_HEADERS

TOKEN = "a" * 64
DESKTOP_CAPABILITIES = {
    "password_auth": False,
    "mcp": True,
    "remote_runners": False,
    "read_only": False,
}
# Runners stay on in the demo: a runner dials in with a token only the owner minted, and
# minting one is a write the demo refuses. MCP stays off: no stranger gets a key.
DEMO_CAPABILITIES = {
    **DESKTOP_CAPABILITIES,
    "mcp": False,
    "remote_runners": True,
    "read_only": True,
}


@pytest.fixture()
def desktop(settings: Settings) -> Iterator[TestClient]:
    settings.runtime_mode = "desktop"
    settings.desktop_token = SecretStr(TOKEN)
    settings.analysis_workers = False
    with TestClient(create_app(settings), base_url=API_BASE_URL) as client:
        yield client


@pytest.fixture()
def demo(settings: Settings) -> Iterator[TestClient]:
    settings.runtime_mode = "demo"
    settings.analysis_workers = False
    with TestClient(create_app(settings), base_url=API_BASE_URL) as client:
        yield client


def unlock(client: TestClient) -> None:
    response = client.get("/auth/status", headers={DESKTOP_TOKEN_HEADER: TOKEN})
    assert response.status_code == 200
    assert response.json()["authenticated"] is True


def test_desktop_mode_requires_a_real_launch_secret(tmp_path) -> None:
    with pytest.raises(ValidationError, match="64-character lowercase hexadecimal token"):
        Settings(root=tmp_path, runtime_mode="desktop", desktop_token="guessable")


def test_desktop_advertises_its_runtime_capabilities_and_never_asks_for_setup(
    desktop: TestClient,
) -> None:
    status = desktop.get("/auth/status").json()

    assert status["capabilities"] == DESKTOP_CAPABILITIES
    assert status["setup_required"] is False
    assert status["authenticated"] is False


def test_the_launch_secret_becomes_an_http_only_desktop_session(desktop: TestClient) -> None:
    response = desktop.get("/auth/status", headers={DESKTOP_TOKEN_HEADER: TOKEN})

    assert response.json()["authenticated"] is True
    assert "HttpOnly" in response.headers["set-cookie"]
    assert desktop.cookies[COOKIE_NAME] == TOKEN
    assert desktop.get("/games").status_code == 200


def test_a_wrong_launch_secret_opens_nothing(desktop: TestClient) -> None:
    response = desktop.get("/auth/status", headers={DESKTOP_TOKEN_HEADER: "b" * 64})

    assert response.json()["authenticated"] is False
    assert desktop.get("/games").status_code == 401


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/auth/setup", {"password": "valid-password"}),
        ("/auth/login", {"password": "valid-password"}),
        ("/auth/password", {"current": "valid-password", "new": "other-password"}),
        ("/auth/logout", {}),
    ],
)
def test_password_actions_are_unavailable_on_desktop(
    desktop: TestClient, path: str, body: dict[str, str]
) -> None:
    unlock(desktop)

    response = desktop.post(path, json=body)

    assert response.status_code == 404
    assert response.json()["error"] == "capability_unavailable"


def test_remote_runners_are_absent_but_local_capacity_remains(desktop: TestClient) -> None:
    unlock(desktop)

    assert desktop.get("/api/runners").status_code == 404
    status = desktop.get("/api/runners/status")
    assert status.status_code == 200
    assert status.json()["runners"] == []
    assert status.json()["local"]["name"] == "local"


def test_desktop_mints_a_key_that_opens_mcp_on_loopback(
    desktop: TestClient, settings: Settings
) -> None:
    """No password on desktop, so nothing but a minted key opens `/mcp` — and the desktop
    token guard does not stand in front of it: a client has the key, never the launch secret."""
    assistant_on_for(settings)
    assert desktop.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS).status_code == 401

    unlock(desktop)
    created = desktop.post("/api/mcp-keys", json={"name": "assistant"})
    assert created.status_code == 201
    token = created.json()["token"]
    assert desktop.get("/api/mcp-keys").json()[0]["name"] == "assistant"

    # A fresh client: the webview's session cookie is not what lets it in.
    desktop.cookies.clear()
    refused = desktop.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS)
    assert refused.status_code == 401
    assert "serverInfo" not in refused.text
    launch_secret = desktop.post(
        "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {TOKEN}"}
    )
    assert launch_secret.status_code == 401
    response = desktop.post(
        "/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "authorization": f"Bearer {token}"}
    )
    assert response.status_code == 200, response.text
    assert '"blunderbase"' in response.text


def test_desktop_can_confirm_a_reset_without_a_password(desktop: TestClient) -> None:
    unlock(desktop)

    response = desktop.post("/library/synced-games/reset", json={})

    assert response.status_code == 200
    assert response.json()["games"] == 0


# --- the public demo ---------------------------------------------------------


def test_demo_needs_no_password_and_says_it_is_read_only(demo: TestClient) -> None:
    status = demo.get("/auth/status").json()

    assert status["capabilities"] == DEMO_CAPABILITIES
    assert status["setup_required"] is False
    assert status["authenticated"] is True
    assert "set-cookie" not in demo.get("/auth/status").headers


def test_demo_answers_every_read_to_a_stranger(demo: TestClient) -> None:
    for path in (
        "/games",
        "/collections",
        "/stats/dimensions",
        "/explorer",
        "/notes",
        "/notes/symbols",
        "/settings",
        "/settings/game-columns",
    ):
        assert demo.get(path).status_code == 200, path
    assert demo.get("/api/games").status_code == 200
    with demo.websocket_connect("/events") as socket:
        socket.close()


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/notes", {"text": "a stranger's note"}),
        ("PUT", "/notes/symbols", {"own": []}),
        ("PUT", "/settings", {}),
        ("PUT", "/settings/game-columns", {"order": ["date"], "hidden": []}),
        ("POST", "/library/synced-games/reset", {}),
        ("POST", "/import/lichess", {"username": "somebody"}),
        ("DELETE", "/engines/1", None),
        ("PATCH", "/notes/1", {"text": "x"}),
        ("POST", "/api/notes", {"text": "under the prefix too"}),
        ("POST", "/collections", {"name": "a stranger's league"}),
        ("PATCH", "/collections/1", {"name": "renamed"}),
        ("POST", "/collections/1/games", {"game_ids": [1]}),
        ("DELETE", "/collections/1", None),
        ("POST", "/saved-filters", {"name": "a stranger's cut", "filters": {"color": "white"}}),
        ("DELETE", "/saved-filters/1", None),
    ],
)
def test_demo_refuses_every_write_before_a_handler_sees_it(
    demo: TestClient, method: str, path: str, body: dict[str, object] | None
) -> None:
    response = demo.request(method, path, json=body)

    assert response.status_code == 403
    assert response.json()["error"] == "read_only"


def test_demo_still_answers_the_reads_that_are_spelled_post(demo: TestClient) -> None:
    """The analysis board, Maia and a one-off eval touch no row — they pass the guard and
    fail, if they fail, on the engines this deployment has rather than on the rule."""
    for path, body in (
        ("/maia/policy", {"fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"}),
        ("/analysis/position", {"fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"}),
        ("/streams", {"fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"}),
    ):
        response = demo.post(path, json=body)
        assert response.status_code != 403, path
        assert response.json().get("error") != "read_only", path


def test_demo_hands_out_no_whole_library_download(demo: TestClient) -> None:
    """A backup copies and checks the whole database per request and an export renders
    every game: seconds of CPU and hundreds of megabytes to anyone, so the demo refuses
    them even though they are GETs. The single-game reads beside them stay open."""
    for path in (
        "/library/backup",
        "/library/backup/estimate",
        "/library/backup/prepared/2026-01-01_abcdefghijklmnopqrstuvwxyz012345",
        "/games/export",
        "/api/library/backup",
    ):
        response = demo.get(path)
        assert response.status_code == 403, path
        assert response.json()["error"] == "read_only"
        assert "download" in response.json()["detail"]
    assert demo.get("/games").status_code == 200
    assert demo.get("/library/deleted-games").status_code == 200


@pytest.mark.parametrize(
    "path", ["/library/backup%0A", "/api/library/backup%0A", "/games/export%0A", "/api/games%0A"]
)
def test_demo_reads_no_path_with_a_control_character(demo: TestClient, path: str) -> None:
    """A route's `$` matches before a final newline, so the router would take these for the
    downloads the guard refuses by name."""
    assert demo.get(path).status_code == 404


def test_demo_takes_no_large_body(demo: TestClient) -> None:
    response = demo.post("/analysis/position", content=b" " * (OPEN_BODY_BYTES + 1))
    assert response.status_code == 413


def test_demo_has_no_coach_and_mints_no_runner(demo: TestClient) -> None:
    assert demo.get("/api/mcp-keys").status_code == 404
    # No `/mcp` either: nothing is mounted, so there is no door for any key to open.
    assert demo.app.state.mcp is None
    assert "/mcp" not in {getattr(route, "path", None) for route in demo.app.router.routes}
    assert demo.post("/auth/setup", json={"password": "valid-password"}).status_code == 404
    # The runner door is mounted — the owner's machines may serve the demo's board — but
    # nobody gets a key here: creating a runner is a write, and the demo refuses writes.
    assert demo.get("/api/runners").status_code == 200
    response = demo.post("/api/runners", json={"name": "stranger", "slots": 1})
    assert response.status_code == 403
    assert response.json()["error"] == "read_only"
