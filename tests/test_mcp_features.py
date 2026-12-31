"""The tools an assistant is offered follow the switches of Settings › Features.

Through the served transport, the way a client meets them: `tools/list`, `tools/call` and
the instructions on `initialize`, asked per request of one running app. And the map itself,
which must name every registered tool so a new one cannot dodge the decision.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from mcp.types import INVALID_PARAMS
from sqlalchemy.orm import Session, sessionmaker

from backend.config import Settings
from backend.mcp import server as mcp_server
from backend.mcp.http import create_http_app
from backend.services import app_settings, mcp_tools
from tests.conftest import minted_key
from tests.test_mcp_http import INITIALIZE, MCP_HEADERS, running

REPERTOIRE_TOOLS = {
    "get_repertoire",
    "repertoire_deviations",
    "add_repertoire_line",
    "set_repertoire_comment",
    "promote_repertoire_move",
    "delete_repertoire_move",
}


@pytest.fixture()
def transport_settings(tmp_path: Any) -> Settings:
    return Settings(root=tmp_path)


@pytest.fixture()
def authorized(sessions: sessionmaker[Session]) -> dict[str, str]:
    """Headers carrying a minted key, with the assistant on and every feature left off."""
    with sessions() as session:
        token = minted_key(session)
    return {**MCP_HEADERS, "authorization": f"Bearer {token}"}


def switch(sessions: sessionmaker[Session], feature: mcp_tools.OptionalFeature, on: bool) -> None:
    """Throw a switch under Settings › Features, as the owner does while a client is connected."""
    with sessions() as session:
        app_settings.set_value(session, feature.setting, int(on))


def rpc(method: str, params: dict[str, Any] | None = None, *, ident: int = 2) -> dict[str, Any]:
    message: dict[str, Any] = {"jsonrpc": "2.0", "id": ident, "method": method}
    if params is not None:
        message["params"] = params
    return message


async def listed(client: httpx.AsyncClient, headers: dict[str, str]) -> set[str]:
    response = await client.post("/mcp", json=rpc("tools/list"), headers=headers)
    assert response.status_code == 200, response.text
    return {tool["name"] for tool in response.json()["result"]["tools"]}


async def called(
    client: httpx.AsyncClient, headers: dict[str, str], name: str, **arguments: Any
) -> dict[str, Any]:
    response = await client.post(
        "/mcp", json=rpc("tools/call", {"name": name, "arguments": arguments}), headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


async def instructions_of(client: httpx.AsyncClient, headers: dict[str, str]) -> str:
    response = await client.post("/mcp", json=INITIALIZE, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["result"]["instructions"]


# --- the map ---------------------------------------------------------------


async def test_every_registered_tool_is_assigned_to_a_feature_or_always_offered() -> None:
    """A tool in neither set fails here, and so does a name in the map no tool has."""
    registered = {tool.name for tool in await mcp_server.build_server().list_tools()}
    assigned = [mcp_tools.ALWAYS_OFFERED, *(feature.tools for feature in mcp_tools.FEATURES)]
    assert set().union(*assigned) == registered
    assert sum(len(tools) for tools in assigned) == len(registered), "a tool is in two sets"


def test_the_repertoire_tools_belong_to_the_repertoire_switch() -> None:
    assert mcp_tools.REPERTOIRE.tools == REPERTOIRE_TOOLS
    assert mcp_tools.REPERTOIRE.setting == app_settings.REPERTOIRE_ENABLED


def test_every_instruction_section_names_a_feature_that_exists() -> None:
    keys = {feature.key for feature in mcp_tools.FEATURES}
    for feature, _text in mcp_server.INSTRUCTION_SECTIONS:
        assert feature is None or feature in keys


def test_the_instructions_mention_a_feature_only_while_it_is_on() -> None:
    off = mcp_server.instructions(frozenset())
    on = mcp_server.instructions(frozenset({mcp_tools.REPERTOIRE.key}))
    assert "repertoire" not in off.casefold()
    assert "get_repertoire" in on
    # Everything always offered is said either way.
    assert "reference_explorer" in off and "show_game" in off


def test_the_instructions_mention_maia_only_while_it_is_on() -> None:
    assert "maia" not in mcp_server.instructions(frozenset()).casefold()
    assert "maia_policy" in mcp_server.instructions(frozenset({mcp_tools.MAIA.key}))


# --- through the served transport ------------------------------------------


@pytest.mark.parametrize("feature", mcp_tools.FEATURES, ids=lambda feature: feature.key)
async def test_a_feature_switched_off_leaves_its_tools_off_the_list(
    feature: mcp_tools.OptionalFeature,
    transport_settings: Settings,
    sessions: sessionmaker[Session],
    authorized: dict[str, str],
) -> None:
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    async with running(app) as client:
        off = await listed(client, authorized)
        switch(sessions, feature, True)
        on = await listed(client, authorized)

    assert not off & feature.tools
    assert on >= feature.tools
    assert on - off == feature.tools
    assert off >= mcp_tools.ALWAYS_OFFERED


async def test_a_call_to_a_hidden_tool_is_refused_with_the_switch_that_brings_it_back(
    transport_settings: Settings, sessions: sessionmaker[Session], authorized: dict[str, str]
) -> None:
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    async with running(app) as client:
        answer = await called(client, authorized, "get_repertoire", color="white")

    assert "result" not in answer
    error = answer["error"]
    assert error["code"] == INVALID_PARAMS
    assert "get_repertoire" in error["message"]
    assert "Settings › Features › Repertoire" in error["message"]
    assert error["data"] == {
        "error": "feature_disabled",
        "tool": "get_repertoire",
        "feature": "repertoire",
        "setting": app_settings.REPERTOIRE_ENABLED,
    }


async def test_a_switch_takes_effect_between_two_requests_of_one_running_app(
    transport_settings: Settings, sessions: sessionmaker[Session], authorized: dict[str, str]
) -> None:
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    line = {"color": "white", "ucis": ["e2e4"]}
    async with running(app) as client:
        refused = await called(client, authorized, "add_repertoire_line", **line)
        instructed_off = await instructions_of(client, authorized)

        switch(sessions, mcp_tools.REPERTOIRE, True)
        added = await called(client, authorized, "add_repertoire_line", **line)
        instructed_on = await instructions_of(client, authorized)

        switch(sessions, mcp_tools.REPERTOIRE, False)
        refused_again = await called(client, authorized, "get_repertoire", color="white")
        listed_again = await listed(client, authorized)

        switch(sessions, mcp_tools.REPERTOIRE, True)
        tree = await called(client, authorized, "get_repertoire", color="white")

    assert refused["error"]["data"]["error"] == "feature_disabled"
    assert not added["result"].get("isError"), added
    assert "get_repertoire" not in instructed_off
    assert "get_repertoire" in instructed_on
    assert refused_again["error"]["data"]["error"] == "feature_disabled"
    assert not listed_again & REPERTOIRE_TOOLS
    # Off only stops offering: the line written while it was on is still there after.
    assert "e2e4" in tree["result"]["content"][0]["text"]


async def test_correspondence_mode_hides_no_tool(
    transport_settings: Settings, sessions: sessionmaker[Session], authorized: dict[str, str]
) -> None:
    """It has no tools of its own; its switch leaves the list exactly as it was."""
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    async with running(app) as client:
        off = await listed(client, authorized)
        with sessions() as session:
            app_settings.set_value(session, app_settings.CORRESPONDENCE_ENABLED, 1)
        on = await listed(client, authorized)
    assert on == off


async def test_an_always_offered_tool_is_called_without_the_gate_in_the_way(
    transport_settings: Settings, sessions: sessionmaker[Session], authorized: dict[str, str]
) -> None:
    app = create_http_app(transport_settings, sessions=sessions, json_response=True)
    async with running(app) as client:
        answer = await called(client, authorized, "get_live_state")
        unknown = await called(client, authorized, "no_such_tool")
    assert not answer["result"].get("isError"), answer
    # A name in no set is the SDK's to answer, in its own words, not a switch's.
    assert "feature_disabled" not in str(unknown)
