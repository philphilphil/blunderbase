"""What the owner already knows about one position, for the panel beside the board.

The board asks this on every move, so it is an assembly of answers other services already
give rather than a definition of anything new: which notes belong to a position is
`notes.search_notes(fen=…)`'s rule, which games reached it and how they went is the
explorer's (`find_positions`, `position_totals`), how many model games pass through it is
`notes.reach_by_position`'s, and what the repertoire says there is `repertoire.subtrees_at`'s.
A note card, the explorer and the repertoire page can therefore never disagree with this
panel about the same square.

Everything is keyed by the normalised EPD, never by a path, so a position reached by a
different move order — a transposition — finds the same notes, the same games and the same
preparation. One lookup per fact, each on an indexed key: the position row by its EPD, the
notes by `position_id`, the games through `game_positions.position_id` (or the stored book
for a hot position), and the two repertoire trees, which are hundreds of rows at most.

Reference games are a count and nothing more. The local library knows how many model games
stand in the position (`reach_by_position`), but nothing lists them by position without a
new query, and the reference *books* are a remote call to Lichess that has no place in a
request made per move.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from backend.db.enums import Color
from backend.db.models import Position
from backend.services import app_settings
from backend.services import explorer as explorer_service
from backend.services import notes as notes_service
from backend.services import repertoire as repertoire_service

# How many of the games through a position come back as rows; the total is always the
# whole count. A panel beside a board has room for a handful, and the way to all of them
# is the explorer.
GAMES_LIMIT = 8

# The games block for a position no stored game ever reached.
_EMPTY_TOTALS: dict[str, Any] = {"total": 0, "wins": 0, "draws": 0, "losses": 0, "score": None}


def position_knowledge(
    session: Session, fen: str, *, games_limit: int = GAMES_LIMIT
) -> dict[str, Any]:
    """The owner's notes, games and repertoire at one position, however it was reached.

    `ValueError` on a FEN that is not a position — the explorer's own `normalize_fen`
    refuses it, and the HTTP layer turns that into a 422 like every other bad request.
    A legal position nothing is known about answers with every section empty rather than
    with an error: "you have never been here" is an answer.
    """
    epd, _zobrist, side = explorer_service.normalize_fen(fen)
    position = explorer_service.find_position(session, epd)
    return {
        "fen": epd,
        "side_to_move": str(side),
        "notes": _notes(session, position, epd),
        "games": _games(session, position, epd, games_limit),
        "repertoire": _repertoire(session, epd),
    }


def _notes(session: Session, position: Position | None, epd: str) -> list[dict[str, Any]]:
    """Every note on the position, newest first, as every other surface renders a note.

    Without symbols, and without the notes that are nothing else: they judge the move of the
    game they were written in, and here only the position is shared.

    No position row means no note: writing a note on a position creates its row
    (`notes.save_note`), so the lookup is skipped rather than made to find nothing.
    """
    if position is None:
        return []
    found = notes_service.search_notes(session, fen=epd, limit=0)
    return notes_service.note_payloads(session, found, at_position=True)


def _games(session: Session, position: Position | None, epd: str, limit: int) -> dict[str, Any]:
    """How many of the owner's games stood here, how they scored, and the newest few.

    The score is the owner's, from the explorer's totals — the same number the explorer's
    root row shows for the position — and the rows are `find_positions`' rows, newest first
    with the cap applied by the database.
    """
    if position is None:
        return {**_EMPTY_TOTALS, "reference_games": 0, "recent": []}
    totals = explorer_service.position_totals(session, position)
    recent = (
        explorer_service.find_positions(session, epd, limit=limit)
        if totals["games"] and limit > 0
        else []
    )
    reach = notes_service.reach_by_position(session, [position.id]).get(position.id, {})
    return {
        "total": totals["games"],
        "wins": totals["wins"],
        "draws": totals["draws"],
        "losses": totals["losses"],
        "score": totals["score"],
        "reference_games": reach.get("reference_games", 0),
        "recent": recent,
    }


def _repertoire(session: Session, epd: str) -> list[dict[str, Any]]:
    """What each repertoire says here: one entry per colour whose tree holds the position.

    The moves are the repertoire's continuations from here in rank order (rank 0 the main
    line); `comment` is the one written on the move that reached the position, and `line`
    is the UCI path the tree reaches it by, which is how the repertoire page is opened at it.
    A tree may reach one position by two of its own move orders; their continuations are
    merged, the first path found is the one linked to.

    The start position is no node — the tree has no root row, because it is not a choice —
    so there the first moves stand in as its continuations. A colour whose tree does not
    hold the position is left out rather than reported empty: "not in your repertoire" is
    the absence of an entry.
    """
    entries: list[dict[str, Any]] = []
    # Switched off under Settings › Features, the repertoire is not there at all: the panel
    # shows no section for it, so the trees are not read just to be thrown away. The key
    # stays, empty, so the response keeps one shape whichever way the switch is set.
    if not app_settings.get_repertoire_enabled(session):
        return entries
    for color in (Color.WHITE, Color.BLACK):
        hits = repertoire_service.subtrees_at(session, color, epd)
        if epd == explorer_service.START_EPD:
            roots = repertoire_service.tree(session, color)["moves"]
            if roots:
                hits.insert(0, {"path": [], "node": {"comment": "", "children": roots}})
        if not hits:
            continue
        moves: list[dict[str, Any]] = []
        seen: set[str] = set()
        children = [child for hit in hits for child in hit["node"]["children"]]
        # Rank counts across the branches that reach a position, so it orders their moves.
        for child in sorted(children, key=lambda child: (child["rank"], child["id"])):
            if child["uci"] in seen:
                continue
            seen.add(child["uci"])
            moves.append({key: value for key, value in child.items() if key != "children"})
        entries.append(
            {
                "color": str(color),
                "line": [step["uci"] for step in hits[0]["path"]],
                "comment": next(
                    (hit["node"]["comment"] for hit in hits if hit["node"]["comment"]), ""
                ),
                "moves": moves,
            }
        )
    return entries
