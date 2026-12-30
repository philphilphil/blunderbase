"""The HTTP surface: one router per service, each a thin wrapper over it."""

from fastapi import APIRouter

from backend.api.routes import (
    accounts,
    analysis,
    auth,
    claude_extension,
    collections,
    correspondence,
    engines,
    events,
    explorer,
    games,
    imports,
    library,
    lichess,
    lines,
    live,
    maia,
    mcp_keys,
    note_links,
    notes,
    positions,
    practice,
    reference,
    repertoire,
    runner_gateway,
    runners,
    saved_filters,
    search,
    settings,
    stats,
    streams,
)

CORE_ROUTERS: tuple[APIRouter, ...] = (
    auth.router,
    games.router,
    collections.router,
    saved_filters.router,
    accounts.router,
    imports.router,
    library.router,
    analysis.router,
    explorer.router,
    reference.router,
    lichess.router,
    stats.router,
    engines.router,
    notes.router,
    note_links.router,
    lines.router,
    repertoire.router,
    positions.router,
    correspondence.router,
    search.router,
    live.router,
    maia.router,
    practice.router,
    runners.status_router,
    settings.router,
    streams.router,
    events.router,
)

REMOTE_RUNNER_ROUTERS: tuple[APIRouter, ...] = (runner_gateway.router, runners.router)
MCP_ROUTERS: tuple[APIRouter, ...] = (mcp_keys.router, claude_extension.router)

# The complete server surface remains useful to callers that inspect the module. App
# construction chooses the runtime subset below rather than teaching each handler modes.
ROUTERS: tuple[APIRouter, ...] = CORE_ROUTERS + REMOTE_RUNNER_ROUTERS + MCP_ROUTERS

__all__ = ["CORE_ROUTERS", "MCP_ROUTERS", "REMOTE_RUNNER_ROUTERS", "ROUTERS"]
