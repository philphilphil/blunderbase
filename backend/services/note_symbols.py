"""The signs a note may put on a move, and the arrows and circles it may draw.

The vocabulary is the one every chess book shares, in three groups that behave differently.
A move is good or bad but not both and a position has one assessment, so those two hold one
sign each; what a move is *about* may be several things at once. The web app holds the same
table (`web/src/lib/chess/noteSymbols.ts`) so that a press shows at once; this one has the
last word on what is stored, and is the only one that knows the PGN number of each sign.

Beside them stand the owner's **own symbols**: a sign and what it means, kept in one
`app_settings` row. PGN has no number for those, which is why an export spells them out.
Removing one leaves the notes that carry it alone, so a sign nobody knows any more is a
normal thing to find on a note, and only a *new* one is refused.

Which move a symbol belongs to, and where it may be shown, is `services.notes`'s business.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from backend.services import app_settings

MOVE = "move"
POSITION = "position"
ABOUT = "about"
# The groups a note holds one sign of at a time.
SINGLE = frozenset({MOVE, POSITION})


@dataclass(frozen=True, slots=True)
class Symbol:
    """One shared sign, and its PGN number (NAG) by who made the move it stands on."""

    sign: str
    group: str
    white: int
    black: int


def _symbol(sign: str, group: str, white: int, black: int | None = None) -> Symbol:
    return Symbol(sign, group, white, white if black is None else black)


# In the order they are shown and stored in. The minus in the two "winning" signs is U+2212.
SYMBOLS: tuple[Symbol, ...] = (
    _symbol("!", MOVE, 1),
    _symbol("!!", MOVE, 3),
    _symbol("!?", MOVE, 5),
    _symbol("?!", MOVE, 6),
    _symbol("?", MOVE, 2),
    _symbol("??", MOVE, 4),
    _symbol("□", MOVE, 7),
    _symbol("=", POSITION, 10),
    _symbol("∞", POSITION, 13),
    _symbol("⩲", POSITION, 14),
    _symbol("⩱", POSITION, 15),
    _symbol("±", POSITION, 16),
    _symbol("∓", POSITION, 17),
    _symbol("+−", POSITION, 18),
    _symbol("−+", POSITION, 19),
    _symbol("↑", ABOUT, 36, 37),
    _symbol("→", ABOUT, 40, 41),
    _symbol("⇆", ABOUT, 132, 133),
    _symbol("∆", ABOUT, 140),
    _symbol("=∞", ABOUT, 44, 45),
    _symbol("⨀", ABOUT, 22, 23),
    _symbol("⊕", ABOUT, 138, 139),
    _symbol("N", ABOUT, 146),
)
STANDARD: dict[str, Symbol] = {symbol.sign: symbol for symbol in SYMBOLS}
_ORDER = {symbol.sign: index for index, symbol in enumerate(SYMBOLS)}
# What a keyboard and a language model write for the two signs with a real minus in them.
_SPELLINGS = {"+-": "+−", "-+": "−+"}
# The NAGs that judge a move from good to blunder. Two of them on one move contradict.
MOVE_NAGS = frozenset(range(1, 7))

# On the note box until the owner pins their own choice: signs for either side, and nothing
# the evaluation beside them already says, such as who is better.
DEFAULT_PINS = ("□", "=", "∞", "⊕")

MAX_SYMBOLS = 12
MAX_PINS = 12
MAX_OWN = 24
MAX_SIGN = 3
MAX_MEANING = 40

BRUSHES = ("green", "red", "blue", "yellow")
MAX_SHAPES = 64
_SQUARE = re.compile(r"[a-h][1-8]")


# --- symbols on a note -----------------------------------------------------


def spelled(sign: str) -> str:
    """A sign as it is stored: trimmed, and with the real minus where ASCII was typed."""
    trimmed = str(sign).strip()
    return _SPELLINGS.get(trimmed, trimmed)


def clean_symbols(
    session: Session, symbols: Iterable[str], *, carried: Iterable[str] = ()
) -> list[str]:
    """What a caller put on a move, as it is stored.

    Of two signs that exclude each other the last one given stands, the way pressing `?`
    after `!` replaces it. The shared signs come first, in the vocabulary's order, then the
    owner's own as given. `ValueError` on a sign nobody defined, unless the note already
    carries it (`carried`): one removed from the owner's list has to survive an edit of the
    note's text.
    """
    chosen: dict[str, str] = {}
    own: list[str] = []
    for sign in (spelled(given) for given in symbols):
        if not sign:
            continue
        symbol = STANDARD.get(sign)
        if symbol is not None:
            chosen[symbol.group if symbol.group in SINGLE else sign] = sign
        elif sign not in own:
            own.append(sign)
    if own:
        defined = meanings(session)
        known = {*defined, *carried}
        for sign in own:
            if sign not in known:
                raise ValueError(
                    f"unknown symbol {sign!r}; expected one of {' '.join((*STANDARD, *defined))}"
                )
    cleaned = [*sorted(chosen.values(), key=_ORDER.__getitem__), *own]
    if len(cleaned) > MAX_SYMBOLS:
        raise ValueError(f"a note takes at most {MAX_SYMBOLS} symbols, not {len(cleaned)}")
    return cleaned


def annotated(label: str, symbols: Sequence[str]) -> str:
    """A move with its symbols as a book prints them: `12... Nf6!? ⩲ ★`."""
    on_the_move = [sign for sign in symbols if is_move_mark(sign)]
    rest = [sign for sign in symbols if not is_move_mark(sign)]
    return " ".join([label + "".join(on_the_move), *rest])


def is_move_mark(sign: str) -> bool:
    """Whether a sign is a verdict on the move itself: `!` to `??`, or `□`."""
    symbol = STANDARD.get(sign)
    return symbol is not None and symbol.group == MOVE


# --- shapes ----------------------------------------------------------------


def clean_shapes(shapes: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Arrows and circles as they are stored: `{orig, dest, brush}`, `dest` None for a circle.

    An arrow back to its own square is a circle, and a second one between the same two
    squares replaces the first, because the board would draw it on top anyway.
    """
    drawn: dict[tuple[str, str | None], str] = {}
    for shape in shapes:
        orig, dest, brush = shape.get("orig"), shape.get("dest"), shape.get("brush")
        for square in (orig, dest) if dest is not None else (orig,):
            if not isinstance(square, str) or _SQUARE.fullmatch(square) is None:
                raise ValueError(f"{square!r} is not a square")
        if brush not in BRUSHES:
            raise ValueError(f"unknown colour {brush!r}; expected one of {', '.join(BRUSHES)}")
        drawn[orig, None if dest == orig else dest] = brush
    if len(drawn) > MAX_SHAPES:
        raise ValueError(f"a note takes at most {MAX_SHAPES} arrows and circles, not {len(drawn)}")
    return [{"orig": orig, "dest": dest, "brush": brush} for (orig, dest), brush in drawn.items()]


def shapes_summary(shapes: Sequence[Mapping[str, Any]]) -> str:
    """A drawing where there is no board to draw it on: "1 arrow, 2 circles"."""
    circles = sum(1 for shape in shapes if shape["dest"] is None)
    counted = ((len(shapes) - circles, "arrow"), (circles, "circle"))
    return ", ".join(
        f"{count} {word}{'s' if count != 1 else ''}" for count, word in counted if count
    )


# --- the owner's own symbols -----------------------------------------------


def own_symbols(session: Session) -> list[dict[str, str]]:
    """The owner's own signs with their meanings, in the order they were added.

    An entry that could not have been saved is skipped rather than raised: the row is JSON a
    person can edit by hand, and one bad entry must not take every note down with it.
    """
    kept: list[dict[str, str]] = []
    for entry in app_settings.get_note_symbols(session):
        try:
            kept.append(_own_symbol(entry, kept))
        except ValueError:
            continue
    return kept


def set_own_symbols(
    session: Session, entries: Sequence[Mapping[str, Any]]
) -> list[dict[str, str]]:
    """Replace the owner's own signs. Refused whole when any of them cannot be one."""
    if len(entries) > MAX_OWN:
        raise ValueError(f"at most {MAX_OWN} symbols of your own, not {len(entries)}")
    kept: list[dict[str, str]] = []
    for entry in entries:
        kept.append(_own_symbol(entry, kept))
    app_settings.set_note_symbols(session, kept)
    return own_symbols(session)


def pinned_symbols(session: Session) -> list[str]:
    """The signs that stand on the note box beside `!` to `??`, in the order they were pinned.

    A pinned sign of the owner's own that has since been removed is left out, not an error.
    """
    stored = app_settings.get_note_symbol_pins(session)
    known = {*STANDARD, *meanings(session)}
    pins = DEFAULT_PINS if stored is None else stored
    return list(dict.fromkeys(sign for sign in pins if isinstance(sign, str) and sign in known))


def set_pinned_symbols(session: Session, signs: Sequence[str]) -> list[str]:
    """Replace the pinned signs. `!` to `??` cannot be pinned, because they are always there."""
    pins = list(dict.fromkeys(spelled(sign) for sign in signs))
    if len(pins) > MAX_PINS:
        raise ValueError(f"at most {MAX_PINS} symbols can be pinned, not {len(pins)}")
    known = {*STANDARD, *meanings(session)}
    for sign in pins:
        if sign not in known:
            raise ValueError(f"unknown symbol {sign!r}")
        if sign in STANDARD and STANDARD[sign].white in MOVE_NAGS:
            raise ValueError(f"{sign} is always on the note box")
    app_settings.set_note_symbol_pins(session, pins)
    return pinned_symbols(session)


def meanings(session: Session) -> dict[str, str]:
    """What each of the owner's own signs stands for."""
    return {entry["sign"]: entry["meaning"] for entry in own_symbols(session)}


def _own_symbol(entry: object, taken: Sequence[Mapping[str, str]]) -> dict[str, str]:
    """One entry of the list as it is stored, or a `ValueError` saying what is wrong with it."""
    if not isinstance(entry, Mapping):
        raise ValueError("a symbol is a sign and a meaning")
    sign = spelled(entry.get("sign") or "")
    meaning = str(entry.get("meaning") or "").strip()
    if not 1 <= len(sign) <= MAX_SIGN or any(character.isspace() for character in sign):
        raise ValueError(f"a sign is 1 to {MAX_SIGN} characters without a space, not {sign!r}")
    if not 1 <= len(meaning) <= MAX_MEANING:
        raise ValueError(f"the meaning of {sign} is 1 to {MAX_MEANING} characters")
    if sign in STANDARD:
        raise ValueError(f"{sign} already has a meaning of its own")
    if any(other["sign"] == sign for other in taken):
        raise ValueError(f"{sign} is there twice")
    return {"sign": sign, "meaning": meaning}
