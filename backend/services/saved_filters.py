"""Saved filters: named cuts of the library, one click away in the rail and in `⌘K`.

A saved filter is a name and a set of the library's own filters, and nothing else: opening
one is opening `/games` with those filters set. The two a new library starts with, "Losses as
black" and "Blunders", are ordinary rows the migration wrote once; deleting one is final.

The filters are stored the way the page's address spells them (`FILTER_KEYS`), not as
`GameFilters`: `until` is a day, and it is the page that widens it to the end of that day in
the reader's own time zone. They are kept in one form — every key in `FILTER_KEYS` order, no
key that narrows nothing — so that "the same cut" is equality, which the table's unique
constraint enforces. That is what lets a browser hand over the filters it used to keep
itself as often as it likes: a cut that is already here is answered with the row it has.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.db.enums import Color, Result, Source, Speed
from backend.db.models import SavedFilter
from backend.services import events as events_service

EVENT_CHANGED = "saved_filters.changed"

NAME_MAX = 40
TEXT_MAX = 200

# The library's filter vocabulary as the page's address spells it (`LibraryFilters` in
# `web/src/routes/games/filters.ts`), in the order a stored filter keeps its keys.
FILTER_KEYS = (
    "collection",
    "since",
    "until",
    "source",
    "color",
    "eco",
    "result",
    "outcome",
    "speed",
    "time_control",
    "rated",
    "opponent",
    "has_blunders",
    "analyzed",
    "text",
    "whose",
)

_CHOICES: dict[str, frozenset[str]] = {
    "source": frozenset(str(item) for item in Source),
    "color": frozenset(str(item) for item in Color),
    "result": frozenset(str(item) for item in Result),
    "outcome": frozenset({"win", "loss", "draw"}),
    "speed": frozenset(str(item) for item in Speed),
    "whose": frozenset({"mine", "others", "all"}),
}
_FLAGS = frozenset({"rated", "has_blunders", "analyzed"})
_DATES = frozenset({"since", "until"})


class SavedFilterError(ValueError):
    """A saved filter that cannot be written the way it was asked for."""


class UnknownSavedFilterError(LookupError):
    """No saved filter with that id."""


def normalize_filters(filters: Mapping[str, Any]) -> dict[str, Any]:
    """The filters in their stored form; raises on anything the library cannot filter by.

    An absent key, a None and an empty string all mean "not narrowed by this", and so does
    `whose: mine`, which is what the library shows anyway.
    """
    unknown = sorted(set(filters) - set(FILTER_KEYS))
    if unknown:
        raise SavedFilterError(f"the library cannot be filtered by {', '.join(unknown)}")
    stored: dict[str, Any] = {}
    for key in FILTER_KEYS:
        value = filters.get(key)
        if value is None or value == "":
            continue
        value = _filter_value(key, value)
        if (key, value) != ("whose", "mine"):
            stored[key] = value
    if not stored:
        raise SavedFilterError("a saved filter needs at least one filter")
    return stored


def _filter_value(key: str, value: Any) -> Any:
    if key == "collection":
        # `True` is an int in Python and an id nowhere.
        if isinstance(value, bool) or not isinstance(value, int) or value < 1:
            raise SavedFilterError("collection is a collection's id")
        return value
    if key in _FLAGS:
        if not isinstance(value, bool):
            raise SavedFilterError(f"{key} is true or false")
        return value
    if not isinstance(value, str):
        raise SavedFilterError(f"{key} is text")
    if key in _CHOICES:
        if value not in _CHOICES[key]:
            raise SavedFilterError(f"{value!r} is not a {key} the library can be filtered by")
        return value
    if key in _DATES:
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            raise SavedFilterError(f"{key} is a date, YYYY-MM-DD") from None
    text = value.strip()
    if not text:
        raise SavedFilterError(f"{key} cannot be blank")
    if len(text) > TEXT_MAX:
        raise SavedFilterError(f"{key} is too long")
    return text.upper() if key == "eco" else text


def list_filters(session: Session) -> list[SavedFilter]:
    """Every saved filter, in the order they were saved."""
    return list(session.scalars(select(SavedFilter).order_by(SavedFilter.id)))


def add_filter(
    session: Session, *, name: Any, filters: Mapping[str, Any]
) -> tuple[SavedFilter, bool]:
    """Save a cut; the row, and whether it is new.

    A cut that is already saved keeps the name it has. Names are the owner's to repeat.
    """
    if not isinstance(name, str) or not name.strip():
        raise SavedFilterError("a saved filter needs a name")
    cleaned = " ".join(name.split())
    if len(cleaned) > NAME_MAX:
        raise SavedFilterError(f"a saved filter's name is at most {NAME_MAX} characters")
    stored = normalize_filters(filters)
    existing = _same_cut(session, stored)
    if existing is not None:
        return existing, False
    row = SavedFilter(name=cleaned, filters=stored)
    session.add(row)
    try:
        session.commit()
    except IntegrityError:
        # Two tabs saving one cut at once: both read it as new, and the constraint is the
        # only one who knows. The one that lost is answered like any other repeat.
        session.rollback()
        existing = _same_cut(session, stored)
        if existing is None:
            raise
        return existing, False
    _notify()
    return row, True


def delete_filter(session: Session, filter_id: int) -> None:
    row = session.get(SavedFilter, filter_id)
    if row is None:
        raise UnknownSavedFilterError(f"no saved filter {filter_id}")
    session.delete(row)
    session.commit()
    _notify()


def _same_cut(session: Session, stored: dict[str, Any]) -> SavedFilter | None:
    return session.scalars(select(SavedFilter).where(SavedFilter.filters == stored)).first()


def _notify() -> None:
    """Tell every open tab the list moved. No game did, so nothing else is refetched."""
    events_service.emit({"event": EVENT_CHANGED})
