"""Which MCP tools the owner's assistant is offered, by the features switched on.

An optional feature the owner has left off under Settings › Features is one they have said
they do not use, so its tools are not put in front of their assistant either: a shorter
tool list is one a model reads more carefully, and a tool it can call is a tool it will
reach for. This module is the one place that says which tool goes with which switch, and
the one place that decides, per request, what is offered — `backend.mcp` only asks.

- **The map is total.** Every registered tool is either in one feature's set or in
  `ALWAYS_OFFERED`, and `tests/test_mcp_features.py` fails on a tool that is in neither,
  so a new tool cannot slip past the decision by being forgotten.
- **Asked per request.** The switches are app settings, read when a request arrives, so a
  switch thrown while a client is connected changes what its next request sees, with no
  restart and nothing cached here.
- **A hidden tool is refused by name, with the switch that brings it back.** A client may
  have cached the list from before the switch moved, so a call to a hidden tool gets a
  sentence the model can pass on rather than a bare "unknown tool".
- **Off only stops offering.** The stored repertoire and Maia's stored predictions are
  untouched; the tools come back with everything they wrote the moment the switch is on again.

Correspondence mode has no tools of its own: a correspondence game is read through the
same `search_games` and `get_game` as any other, and its trees and searches are worked in
the app. So `correspondence_enabled` hides nothing here, and gets an entry the day a tool
of its own does. The AI assistant switch is the door itself (`mcp_keys`), and the Board's
tools have no switch, because the Board has none.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy.orm import Session

from backend.services import app_settings as app_settings_service


@dataclass(frozen=True)
class OptionalFeature:
    """One switch of Settings › Features, and the tools that exist only while it is on."""

    key: str
    # The app setting behind the switch, for a client that wants to name it exactly.
    setting: str
    # What the switch is called on Settings › Features, so a refusal can point at it.
    switch: str
    # The feature as a sentence names it: "while the repertoire is switched off".
    noun: str
    tools: frozenset[str]
    enabled: Callable[[Session], bool]


REPERTOIRE = OptionalFeature(
    key="repertoire",
    setting=app_settings_service.REPERTOIRE_ENABLED,
    switch="Repertoire",
    noun="the repertoire",
    tools=frozenset(
        {
            "get_repertoire",
            "repertoire_deviations",
            "add_repertoire_line",
            "set_repertoire_comment",
            "promote_repertoire_move",
            "delete_repertoire_move",
        }
    ),
    enabled=app_settings_service.get_repertoire_enabled,
)

MAIA = OptionalFeature(
    key="maia",
    setting=app_settings_service.MAIA_ENABLED,
    switch="Maia",
    noun="Maia",
    tools=frozenset({"maia_policy", "maia_fill"}),
    enabled=app_settings_service.get_maia_enabled,
)

FEATURES: tuple[OptionalFeature, ...] = (REPERTOIRE, MAIA)

# Offered whatever is switched on: the library, its statistics and explorers, analysis,
# notes, collections, runners and the Board. Spelled out rather than "everything else" so
# that a new tool has to be put somewhere on purpose.
ALWAYS_OFFERED: frozenset[str] = frozenset(
    {
        # The library and what is read off it.
        "get_last_games",
        "get_worst_recent_moments",
        "find_blunders",
        "compare_periods",
        "search_games",
        "get_game",
        "find_positions",
        "get_position",
        "get_player_profile",
        "register_account",
        "opening_explorer",
        "reference_explorer",
        "get_reference_game",
        "import_reference_game",
        "get_stats",
        # Analysis.
        "request_analysis",
        "clear_queue",
        "get_analysis_status",
        "analyze_position",
        "runners_status",
        # Memory.
        "save_note",
        "update_note",
        "save_line",
        "get_lines",
        "export_notes",
        "search_notes",
        # Collections.
        "list_collections",
        "create_collection",
        "add_to_collection",
        "remove_from_collection",
        # The Board, which has no switch of its own.
        "show_positions",
        "show_game",
        "show_position",
        "make_move",
        "annotate",
        "get_live_state",
    }
)


def feature_of(tool: str) -> OptionalFeature | None:
    """The optional feature a tool belongs to, or None for one that is always offered."""
    for feature in FEATURES:
        if tool in feature.tools:
            return feature
    return None


@dataclass(frozen=True)
class ToolOffer:
    """What the assistant is offered on one request: the optional features switched on."""

    switched_on: frozenset[str]

    def withheld(self, tool: str) -> OptionalFeature | None:
        """The switched-off feature that keeps `tool` back, or None when it is offered.

        A name in no feature is offered here: an unknown tool is the SDK's to refuse, in
        its own words, and the map's totality is the test's to keep.
        """
        feature = feature_of(tool)
        if feature is None or feature.key in self.switched_on:
            return None
        return feature

    def offers(self, tool: str) -> bool:
        return self.withheld(tool) is None


def current_offer(session: Session) -> ToolOffer:
    """What is offered right now, read off the switches as they stand."""
    return ToolOffer(
        switched_on=frozenset(feature.key for feature in FEATURES if feature.enabled(session))
    )


def refusal_message(tool: str, feature: OptionalFeature) -> str:
    """Why a hidden tool was refused, and which switch turns it back on."""
    return (
        f"{tool} is not offered while {feature.noun} is switched off; the owner can turn "
        f"it on under Settings › Features › {feature.switch}"
    )
