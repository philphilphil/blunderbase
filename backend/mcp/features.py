from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from anyio import to_thread
from mcp.server.context import CallNext, HandlerResult, ServerRequestContext
from mcp.shared.exceptions import MCPError
from mcp.types import INVALID_PARAMS

from backend.mcp.errors import FEATURE_DISABLED
from backend.services import mcp_tools as mcp_tools_service
from backend.services.mcp_tools import ToolOffer

# The requests whose answer depends on what is switched on. Everything else passes through
# without a database read.
LIST_TOOLS = "tools/list"
CALL_TOOL = "tools/call"
# Where the server's instructions travel: the handshake's answer, and the 2026 protocol's
# `server/discover`, which replaces it.
INSTRUCTED = frozenset({"initialize", "server/discover"})

# What is offered right now, read off the switches; and the instructions that fit it.
OfferReader = Callable[[], ToolOffer]
InstructionsFor = Callable[[frozenset[str]], str]


class FeatureGate:
    """SDK middleware that offers the assistant only the tools of features switched on.

    One mechanism for the three places a switched-off feature shows: `tools/list` comes
    back without its tools, `tools/call` naming one is refused, and the instructions sent
    on `initialize` (or `server/discover`) say nothing about it. The decision is the
    service's (`services.mcp_tools`); this only asks it, once per request that needs it,
    so a switch thrown while a client is connected takes effect on its next request.

    Middleware rather than a filter on each tool, because the SDK runs it around every
    inbound message before the handler: the list and the instructions are rewritten on
    the finished answer, and nothing about a tool's own registration changes. It is also
    the only layer that sees `initialize`, which the SDK answers inline from a static
    string — rewriting that answer is how the instructions follow the switches.

    A call to a hidden tool is answered with a JSON-RPC error rather than a tool result:
    to the client it is now a tool that is not on the list, which is what the protocol
    answers with `INVALID_PARAMS`, and the SDK's middleware guide names raising as the
    way to refuse one message. Answering with a result of our own instead would skip the
    envelope the SDK stamps on every handler result. The message says which switch under
    Settings › Features brings the tool back, since the client may have listed it before
    the switch moved.
    """

    def __init__(self, read: OfferReader, instructions: InstructionsFor) -> None:
        self.read = read
        self.instructions = instructions

    async def __call__(
        self, ctx: ServerRequestContext[Any, Any], call_next: CallNext
    ) -> HandlerResult:
        method = ctx.method
        if method == CALL_TOOL:
            await self.refuse_withheld(_tool_name(ctx.params))
            return await call_next(ctx)
        if method != LIST_TOOLS and method not in INSTRUCTED:
            return await call_next(ctx)
        result = await call_next(ctx)
        if not isinstance(result, dict):
            return result
        # The settings are read off the event loop, like every other database touch here.
        offer = await to_thread.run_sync(self.read)
        if method == LIST_TOOLS:
            tools = result.get("tools") or []
            offered = [tool for tool in tools if offer.offers(tool.get("name", ""))]
            return {**result, "tools": offered}
        return {**result, "instructions": self.instructions(offer.switched_on)}

    async def refuse_withheld(self, tool: str | None) -> None:
        """Raise for a tool its feature's switch keeps back; return for anything else."""
        if tool is None or mcp_tools_service.feature_of(tool) is None:
            # Always offered, or no tool at all: the SDK answers it, without a read here.
            return
        offer = await to_thread.run_sync(self.read)
        feature = offer.withheld(tool)
        if feature is None:
            return
        raise MCPError(
            code=INVALID_PARAMS,
            message=mcp_tools_service.refusal_message(tool, feature),
            data={
                "error": FEATURE_DISABLED,
                "tool": tool,
                "feature": feature.key,
                "setting": feature.setting,
            },
        )


def _tool_name(params: Mapping[str, Any] | None) -> str | None:
    """The tool a raw `tools/call` names; middleware runs before the SDK validates it."""
    name = params.get("name") if isinstance(params, Mapping) else None
    return name if isinstance(name, str) else None
