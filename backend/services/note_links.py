"""Public links to single notes: who may follow one, where it leads and what it shows.

`/s/12-<signature>` opens note 12, and `/game` after it opens the note inside its game. The
signature is what makes the address unguessable, and it is computed rather than stored: an
HMAC over the note under a secret of this installation's own
(`app_settings.ensure_note_link_secret`). So there is no table of shares and nothing to
manage, and also no way to take back one link — deleting the note is that, and switching
link previews off closes all of them at once.

**What is signed is the note's id and when it was written.** The id alone would not do:
until migration 0054 SQLite handed the highest id out again once its row was deleted, and a
link from then would open whatever note was written next.

**What a stranger is shown is `SharedNote` and nothing else.** It is a list of what is
public rather than a note payload with things taken out, so a field added to a note one day
stays private until somebody adds it here. The game's players, date and result are not on
it, nor are the note's tags. What the owner typed into the note is shown as typed.

Nothing here decides whether the caller is the owner; the route asks the guard for that.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlencode

from sqlalchemy.orm import Session

from backend.db.enums import Color
from backend.db.models import Note
from backend.services import app_settings, note_symbols
from backend.services import notes as notes_service

# Where the links live. `api/auth.py` and `api/web.py` both know this path by name.
PREFIX = "/s"
# What the MAC is for, so that a second thing signed with this secret one day can never be
# passed off as a note link, and so that a changed format can take a new number.
PURPOSE = b"blunderbase note link v1"
# 144 of SHA-256's 256 bits: far past guessing, and a whole number of base64 characters, so
# a signature has exactly one spelling.
SIGNATURE_BYTES = 18
SIGNATURE_LENGTH = 24
# The signature's alphabet contains `-` too; an id is digits, so the first one is the seam.
# Eighteen digits is the most that always fits SQLite's integer.
_TOKEN = re.compile(rf"([1-9][0-9]{{0,17}})-([A-Za-z0-9_-]{{{SIGNATURE_LENGTH}}})")

# How much of a note a chat app is offered beside the picture.
EXCERPT_LENGTH = 200


@dataclass(frozen=True, slots=True)
class SharedNote:
    """Everything a link shows somebody who is not signed in — see the module docstring."""

    text: str
    #: What to read where there is no text: what the owner's own symbols mean and which
    #: squares were drawn on ("e2→e4, d5"), since the picture shows the bare board. Empty
    #: beside a text, and for a note that is only shared signs, which stand in `move`.
    gist: str
    #: The move it was written on with its symbols, "12... Nf6!?", or None where there is no
    #: move to name.
    move: str | None
    #: The piece placement of its position, or None for a note about no position.
    placement: str | None
    #: Black at the bottom: the owner's side, when the note is on a game they played.
    flipped: bool


def share_paths(session: Session, notes: Sequence[Note]) -> list[str | None]:
    """Each note's public link, in order; all None while link previews are off.

    A page of notes at a time, so the switches and the secret are read once for all of them.
    The first link ever asked for is what makes the secret.
    """
    if not notes or not app_settings.get_note_previews_enabled(session):
        return [None] * len(notes)
    secret = app_settings.ensure_note_link_secret(session)
    return [f"{PREFIX}/{note.id}-{_signature(secret, note)}" for note in notes]


def open_link(session: Session, token: str) -> Note | None:
    """The note a link names, or None: malformed, signed by nobody here, or deleted.

    The three are one answer on purpose. A caller who could tell them apart could learn
    which notes exist by trying.
    """
    match = _TOKEN.fullmatch(token)
    if match is None:
        return None
    secret = app_settings.get_note_link_secret(session)
    if secret is None:
        return None
    note = notes_service.get_note(session, int(match[1]))
    if note is None or not hmac.compare_digest(_signature(secret, note), match[2]):
        return None
    return note


def app_path(session: Session, note: Note, *, in_game: bool = False) -> str:
    """Where in the app the note is: on its game's board, or on the Notes page.

    A note about no game has only the Notes page, whichever was asked for, and so does one
    whose variation has been unpinned: its game never reached the position it is about.
    """
    if not in_game or note.game_id is None or notes_service.left_its_line(session, note):
        return f"/notes?{urlencode({'note': note.id})}"
    query: dict[str, int] = {}
    if note.ply is not None and note.ply > 0:
        query["ply"] = note.ply
    if note.line_id is not None:
        query["line"] = note.line_id
    query["note"] = note.id
    return f"/games/{note.game_id}?{urlencode(query)}"


def shared_note(session: Session, note: Note) -> SharedNote:
    """The part of a note its link gives away.

    No move where the note's variation has been unpinned: the game's own move at that ply
    would stand over a board it does not lead to.
    """
    move = None if notes_service.left_its_line(session, note) else notes_service.note_move(note)
    symbols = notes_service.symbols_of(session, [note]).get(note.id, [])
    return SharedNote(
        text=note.text,
        gist="" if note.text else _gist(session, note, symbols),
        move=note_symbols.annotated(move["label"], symbols) if move is not None else None,
        placement=note.position.fen.split(" ", 1)[0] if note.position is not None else None,
        flipped=note.game is not None and note.game.owner_color is Color.BLACK,
    )


def excerpt(text: str, length: int = EXCERPT_LENGTH) -> str:
    """The start of a note on one line, cut between words where there is a space to cut at."""
    flat = " ".join(text.split())
    if len(flat) <= length:
        return flat
    head = flat[:length]
    if flat[length] != " ":
        head = head.rpartition(" ")[0] or head
    return f"{head.rstrip()}…"


def _gist(session: Session, note: Note, symbols: Sequence[str]) -> str:
    """`SharedNote.gist`, in no language but the owner's own words."""
    meanings = note_symbols.meanings(session)
    parts = [meanings[sign] for sign in symbols if sign in meanings]
    for shape in note.shapes or ():
        parts.append("→".join(square for square in (shape["orig"], shape["dest"]) if square))
    return ", ".join(parts)


def _signature(secret: str, note: Note) -> str:
    message = b"\0".join((PURPOSE, str(note.id).encode(), _moment(note.created_at).encode()))
    digest = hmac.new(secret.encode(), message, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest[:SIGNATURE_BYTES]).decode()


def _moment(created_at: datetime) -> str:
    """One spelling of a timestamp, whether the note was just made or read back.

    The column stores naive UTC and hands back aware UTC, so a naive value is UTC here too.
    """
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=UTC)
    return created_at.astimezone(UTC).isoformat(timespec="microseconds")
