"""Saved filters: what may be stored, what counts as the same cut, and the two that ship."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.api.app import create_app
from backend.config import Settings
from backend.db.migrate import alembic_config, upgrade_to_head
from backend.db.session import get_engine, get_sessionmaker
from backend.services import events as events_service
from backend.services import saved_filters as saved_filters_service
from backend.services.saved_filters import SavedFilterError, UnknownSavedFilterError
from tests.conftest import running_app, socket_headers

CHANGED = {"event": "saved_filters.changed"}
SHIPPED = [
    ("Losses as black", {"color": "black", "outcome": "loss"}),
    ("Blunders", {"has_blunders": True}),
]


@pytest.fixture()
def heard() -> Iterator[list[dict[str, Any]]]:
    events: list[dict[str, Any]] = []
    cancel = events_service.subscribe(events.append)
    yield events
    cancel()


def _listed(session: Session) -> list[tuple[str, dict[str, Any]]]:
    return [(row.name, row.filters) for row in saved_filters_service.list_filters(session)]


# --- the service --------------------------------------------------------------


def test_filters_are_listed_in_the_order_they_were_saved(
    session: Session, heard: list[dict[str, Any]]
) -> None:
    saved_filters_service.add_filter(session, name="Wins", filters={"outcome": "win"})
    row, created = saved_filters_service.add_filter(
        session, name="  Blitz   losses ", filters={"speed": "blitz", "outcome": "loss"}
    )

    assert created
    assert row.name == "Blitz losses"
    assert [name for name, _ in _listed(session)] == ["Wins", "Blitz losses"]
    assert heard == [CHANGED, CHANGED]


def test_the_same_cut_is_not_saved_twice_whatever_order_its_keys_are_in(
    session: Session, heard: list[dict[str, Any]]
) -> None:
    first, _ = saved_filters_service.add_filter(
        session, name="Rapid losses", filters={"speed": "rapid", "outcome": "loss"}
    )
    again, created = saved_filters_service.add_filter(
        session,
        name="The same thing",
        filters={"outcome": "loss", "speed": "rapid", "eco": "", "rated": None, "whose": "mine"},
    )

    assert (again.id, again.name, created) == (first.id, "Rapid losses", False)
    assert len(_listed(session)) == 1
    assert heard == [CHANGED]


def test_two_cuts_may_share_a_name(session: Session) -> None:
    saved_filters_service.add_filter(session, name="Losses", filters={"outcome": "loss"})
    saved_filters_service.add_filter(
        session, name="Losses", filters={"outcome": "loss", "color": "black"}
    )
    assert [name for name, _ in _listed(session)] == ["Losses", "Losses"]


def test_every_filter_the_library_has_can_be_saved(session: Session) -> None:
    everything = {
        "collection": 7,
        "since": "2026-01-01",
        "until": "2026-12-06",
        "source": "lichess",
        "color": "white",
        "eco": "C6",
        "result": "1-0",
        "outcome": "win",
        "speed": "rapid",
        "time_control": "2700+45",
        "rated": False,
        "opponent": "müller",
        "has_blunders": False,
        "analyzed": True,
        "text": "berlin",
        "whose": "all",
    }
    row, _ = saved_filters_service.add_filter(session, name="All of them", filters=everything)
    assert row.filters == everything
    assert tuple(row.filters) == saved_filters_service.FILTER_KEYS


@pytest.mark.parametrize(
    "filters",
    [
        {},
        {"eco": "", "rated": None},
        {"whose": "mine"},
        {"deep_analyzed": False},
        {"color": "green"},
        {"speed": ["blitz", "rapid"]},
        {"rated": "true"},
        {"collection": True},
        {"collection": 0},
        {"since": "yesterday"},
        {"opponent": "   "},
        {"opponent": "x" * 201},
    ],
)
def test_a_cut_the_library_cannot_show_is_refused(
    session: Session, filters: dict[str, Any]
) -> None:
    with pytest.raises(SavedFilterError):
        saved_filters_service.add_filter(session, name="No", filters=filters)
    assert _listed(session) == []


@pytest.mark.parametrize("name", ["", "   ", "x" * 41])
def test_a_filter_needs_a_name_that_fits_the_rail(session: Session, name: str) -> None:
    with pytest.raises(SavedFilterError):
        saved_filters_service.add_filter(session, name=name, filters={"color": "white"})


def test_a_cut_another_tab_saved_in_between_is_answered_with_its_row(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both requests read the cut as new; the constraint decides, and nobody gets an error."""
    first, _ = saved_filters_service.add_filter(session, name="Wins", filters={"outcome": "win"})
    lookup = saved_filters_service._same_cut
    answers = iter([lambda *_: None, lookup])
    monkeypatch.setattr(saved_filters_service, "_same_cut", lambda *args: next(answers)(*args))

    row, created = saved_filters_service.add_filter(session, name="W", filters={"outcome": "win"})
    assert (row.id, row.name, created) == (first.id, "Wins", False)


def test_a_filter_can_be_forgotten_once(session: Session, heard: list[dict[str, Any]]) -> None:
    row, _ = saved_filters_service.add_filter(session, name="Wins", filters={"outcome": "win"})
    saved_filters_service.delete_filter(session, row.id)
    assert _listed(session) == []
    assert heard == [CHANGED, CHANGED]
    with pytest.raises(UnknownSavedFilterError):
        saved_filters_service.delete_filter(session, row.id)
    assert len(heard) == 2


# --- the two that ship ----------------------------------------------------------


def test_a_library_starts_with_two_filters_that_stay_gone_once_deleted(
    settings: Settings,
) -> None:
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        rows = saved_filters_service.list_filters(session)
        assert [(row.name, row.filters) for row in rows] == SHIPPED
        for row in rows:
            saved_filters_service.delete_filter(session, row.id)

    # What every start of the server does.
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        assert _listed(session) == []


def test_the_shipped_filters_are_stored_the_way_the_service_stores_them(
    settings: Settings,
) -> None:
    """Written by hand in the migration, so saving the same cut must find them."""
    upgrade_to_head(settings)
    with get_sessionmaker(settings)() as session:
        for name, filters in SHIPPED:
            row, created = saved_filters_service.add_filter(session, name="Mine", filters=filters)
            assert (row.name, created) == (name, False)


def test_the_migration_goes_both_ways(settings: Settings) -> None:
    upgrade_to_head(settings)
    config = alembic_config(settings)
    command.downgrade(config, "0043_engine_ids")
    command.upgrade(config, "head")
    with get_engine(settings).connect() as connection:
        names = connection.execute(text("SELECT name FROM saved_filters ORDER BY id")).scalars()
        assert list(names) == [name for name, _ in SHIPPED]


# --- the API ----------------------------------------------------------------------


@pytest.fixture()
def api(settings: Settings) -> Iterator[TestClient]:
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        yield client


def test_the_api_lists_saves_and_forgets(api: TestClient) -> None:
    listed = api.get("/saved-filters").json()["filters"]
    assert [(row["name"], row["filters"]) for row in listed] == SHIPPED

    made = api.post("/saved-filters", json={"name": "Wins", "filters": {"outcome": "win"}})
    assert made.status_code == 201
    assert made.json()["filters"] == {"outcome": "win"}
    again = api.post("/saved-filters", json={"name": "Again", "filters": {"outcome": "win"}})
    assert (again.status_code, again.json()) == (200, made.json())

    gone = made.json()["id"]
    assert api.delete(f"/saved-filters/{gone}").status_code == 204
    assert api.delete(f"/saved-filters/{gone}").json()["error"] == "unknown_saved_filter"
    assert len(api.get("/saved-filters").json()["filters"]) == 2


def test_the_api_refuses_a_cut_the_library_does_not_have(api: TestClient) -> None:
    response = api.post("/saved-filters", json={"name": "x", "filters": {"mood": "bad"}})
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_saved_filter"
    assert "mood" in response.json()["detail"]


def test_a_change_is_told_to_every_open_tab(api: TestClient) -> None:
    with api.websocket_connect("/events", headers=socket_headers(api)) as socket:
        api.post("/saved-filters", json={"name": "Wins", "filters": {"outcome": "win"}})
        for _ in range(20):
            event = socket.receive_json()
            if event.get("event") == CHANGED["event"]:
                break
        assert event == CHANGED
