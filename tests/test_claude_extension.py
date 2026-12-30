"""The extension for the Claude app: the file `/claude-extension` hands out, and its bridge.

The bridge is JavaScript, so it runs here the way Claude runs it: as a Node process that an
MCP client talks to over stdin and stdout, in front of the real app on a real port. A machine
without Node skips those; CI's has it.
"""

from __future__ import annotations

import asyncio
import io
import json
import re
import shutil
import socket
import threading
import time
import zipfile
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest
import uvicorn
from fastapi.testclient import TestClient
from mcp import Client, MCPError, StdioServerParameters
from mcp.client.stdio import stdio_client

from backend.api.app import create_app
from backend.config import Settings
from backend.db.session import get_sessionmaker
from backend.services import app_settings, claude_extension
from tests.conftest import API_BASE_URL, minted_key_for, running_app

NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="the bridge runs on Node.js")
BRIDGE = claude_extension.TEMPLATE / "server" / "index.js"


@pytest.fixture()
def api(settings: Settings) -> Iterator[TestClient]:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        yield client


def bundle(data: bytes) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


def address(data: bytes) -> str:
    return json.loads(bundle(data)["manifest.json"])["user_config"]["address"]["default"]


def test_the_file_is_an_installable_bundle(api: TestClient) -> None:
    response = api.post("/claude-extension", json={}, headers={"origin": API_BASE_URL})

    assert response.status_code == 200, response.text
    assert 'filename="blunderbase.mcpb"' in response.headers["content-disposition"]
    files = bundle(response.content)
    manifest = json.loads(files["manifest.json"])
    # Everything the manifest points at is in the file.
    assert manifest["server"]["entry_point"] in files
    assert manifest["icon"] in files
    assert re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"])


@pytest.mark.parametrize(
    ("origin", "public_url", "expected"),
    [
        (API_BASE_URL, "", API_BASE_URL),
        # Behind a proxy the server does not trust, only the browser knows it was https.
        ("https://chess.example.com", "", "https://chess.example.com"),
        ("http://192.168.1.5:8765", "https://chess.example.com/", "https://chess.example.com"),
    ],
)
def test_the_file_knows_the_address_it_was_downloaded_from(
    api: TestClient, origin: str, public_url: str, expected: str
) -> None:
    api.app.state.settings.public_url = public_url

    response = api.post("/claude-extension", json={}, headers={"origin": origin})

    assert address(response.content) == expected


def test_the_file_holds_no_key_and_asks_for_one(settings: Settings, api: TestClient) -> None:
    key = minted_key_for(settings)

    files = bundle(api.post("/claude-extension", json={}).content)

    assert all(key.encode() not in content for content in files.values())
    asked = json.loads(files["manifest.json"])["user_config"]["key"]
    assert asked["required"] is True
    # What makes Claude mask the field and keep the value in the system's key store.
    assert asked["sensitive"] is True
    assert "default" not in asked


def test_a_checkout_without_a_version_still_makes_a_valid_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(claude_extension, "__version__", "0+unknown")

    manifest = json.loads(bundle(claude_extension.build(API_BASE_URL))["manifest.json"])

    assert manifest["version"] == "0.0.0"


def test_a_page_of_another_origin_or_a_plain_link_gets_no_file(api: TestClient) -> None:
    """A file with a stranger's address in it would collect the key pasted beside it."""
    refused = api.post(
        "/claude-extension",
        json={},
        headers={"origin": "https://evil.example", "sec-fetch-site": "cross-site"},
    )
    assert refused.status_code == 403
    assert api.get("/claude-extension").status_code == 405


def test_the_file_needs_the_owner(settings: Settings) -> None:
    with running_app(create_app(settings), password=None) as client:
        assert client.post("/claude-extension", json={}).status_code == 401


# --- the bridge -----------------------------------------------------------


def bridge(url: str, key: str) -> Any:
    """The extension as Claude starts it."""
    assert NODE is not None
    env = {"BLUNDERBASE_ADDRESS": url, "BLUNDERBASE_KEY": key}
    return stdio_client(StdioServerParameters(command=NODE, args=[str(BRIDGE)], env=env))


@pytest.fixture()
def served(settings: Settings) -> Iterator[str]:
    """The app under uvicorn on its own thread, and the URL it answers on."""
    settings.analysis_workers = False
    server = uvicorn.Server(
        uvicorn.Config(create_app(settings), host="127.0.0.1", port=0, log_level="warning")
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        assert thread.is_alive()
        time.sleep(0.02)
    yield f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}"
    server.should_exit = True
    thread.join(timeout=10)


@needs_node
@pytest.mark.parametrize("mode", ["auto", "legacy"])
async def test_a_client_reaches_the_tools_through_the_bridge(
    settings: Settings, served: str, mode: Any
) -> None:
    """`auto` asks for the newer protocol first and has to find its way to the handshake."""
    key = minted_key_for(settings)
    # The line separator is legal inside a JSON string and must not be read as a line's end.
    text = "Grüße \u2028 ♞"

    # A typed address may end in a slash or already name the endpoint.
    async with Client(bridge(f"{served}/mcp/", key), mode=mode) as client:
        tools = (await client.list_tools()).tools
        assert "get_last_games" in {tool.name for tool in tools}
        saved = await client.call_tool("save_note", {"text": text})
        assert not saved.is_error
        found = await client.call_tool("search_notes", {"query": "Grüße"})
        assert text in json.loads(found.content[0].text)["notes"][0]["text"]


async def refusal(url: str, key: str) -> str:
    """What Claude shows when the extension cannot connect."""
    with pytest.raises(ExceptionGroup) as caught:
        async with Client(bridge(url, key), mode="legacy"):
            pass
    error: BaseException = caught.value
    while isinstance(error, BaseExceptionGroup):
        error = error.exceptions[0]
    assert isinstance(error, MCPError)
    return str(error)


@needs_node
async def test_the_bridge_says_what_is_wrong(settings: Settings, served: str) -> None:
    key = minted_key_for(settings)
    assert "refused the key" in await refusal(served, "bb_mcp_not-a-key")

    with get_sessionmaker(settings)() as session:
        app_settings.set_value(session, app_settings.ASSISTANT_ENABLED, 0)
    assert "switched off" in await refusal(served, key)


@needs_node
async def test_the_bridge_says_when_blunderbase_is_not_there() -> None:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        closed = f"http://127.0.0.1:{probe.getsockname()[1]}"
    assert f"cannot be reached at {closed}/mcp" in await refusal(closed, "key")


class Slow(BaseHTTPRequestHandler):
    """A server whose first tool never finishes its answer and whose others do at once."""

    def do_POST(self) -> None:
        message = json.loads(self.rfile.read(int(self.headers["content-length"])))
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        if message["method"] == "slow":
            self.wfile.write(b": still here\n\n")
            self.wfile.flush()
            type(self).release.wait(10)
            return
        answer = {"jsonrpc": "2.0", "id": message["id"], "result": {}}
        self.wfile.write(b"event: message\r\ndata: " + json.dumps(answer).encode() + b"\r\n\r\n")

    def log_message(self, *args: Any) -> None:
        pass

    release = threading.Event()


@needs_node
async def test_a_slow_tool_holds_up_nothing_and_a_cut_answer_is_an_error() -> None:
    Slow.release.clear()
    server = ThreadingHTTPServer(("127.0.0.1", 0), Slow)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    assert NODE is not None
    process = await asyncio.create_subprocess_exec(
        NODE,
        str(BRIDGE),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        env={
            "BLUNDERBASE_ADDRESS": f"http://127.0.0.1:{server.server_port}",
            "BLUNDERBASE_KEY": "key",
        },
    )
    assert process.stdin and process.stdout
    try:
        for number, method in enumerate(("slow", "ping"), start=1):
            message = {"jsonrpc": "2.0", "id": number, "method": method}
            process.stdin.write(json.dumps(message).encode() + b"\n")
        first = json.loads(await asyncio.wait_for(process.stdout.readline(), 10))
        assert first["id"] == 2

        Slow.release.set()
        second = json.loads(await asyncio.wait_for(process.stdout.readline(), 10))
        assert second["id"] == 1
        assert "did not finish its answer" in second["error"]["message"]

        # Claude closes stdin to end it.
        process.stdin.close()
        assert await asyncio.wait_for(process.wait(), 10) == 0
    finally:
        if process.returncode is None:
            process.kill()
        server.shutdown()
        server.server_close()
