"""The two opening repertoires: the service, the HTTP surface and the coach's tools.

A repertoire is the one thing in the database that is not a record of something that
happened, so the tests are about the tree's own rules — sibling order, transpositions,
what a delete takes with it — and about nothing being written that could not be played.
"""

from __future__ import annotations

import json
import time
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mcp import Client
from mcp.server import MCPServer
from mcp.types import CallToolResult, TextContent
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session, sessionmaker

from backend.api.app import create_app
from backend.config import Settings
from backend.db.enums import Color
from backend.db.migrate import upgrade_to_head
from backend.db.models import RepertoireMove
from backend.db.session import get_engine
from backend.mcp.server import build_server
from backend.services import app_settings
from backend.services import events as events_service
from backend.services import repertoire as repertoire_service
from tests.conftest import running_app

# Two move orders into the same position: 1.d4 Nf6 2.c4 and 1.c4 Nf6 2.d4. The position
# after White's second move is the same board, which is what a transposition is.
QUEENS_GAMBIT = ["d2d4", "g8f6", "c2c4"]
ENGLISH_INTO_IT = ["c2c4", "g8f6", "d2d4"]
# The EPD both of them reach, keyed the way the explorer keys a position.
TRANSPOSED = "rnbqkb1r/pppppppp/5n2/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq -"


# --- the service -----------------------------------------------------------


def test_a_line_is_stored_move_by_move_with_its_sans(session: Session) -> None:
    added = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5", "g1f3"])

    assert added["created"] == 3
    assert added["tip"]["san"] == "Nf3"
    # The tip is one node, not a tree: nothing claims it has no continuations.
    assert "children" not in added["tip"]

    tree = repertoire_service.tree(session, Color.WHITE)
    assert tree["color"] == "white"
    assert [move["san"] for move in tree["moves"]] == ["e4"]
    assert [move["san"] for move in tree["moves"][0]["children"]] == ["e5"]
    assert tree["moves"][0]["children"][0]["children"][0]["san"] == "Nf3"


def test_the_epd_after_each_move_is_stored(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, QUEENS_GAMBIT)
    tip = repertoire_service.add_line(session, Color.WHITE, ENGLISH_INTO_IT)["tip"]
    assert tip["epd"] == TRANSPOSED


def test_re_adding_a_line_creates_nothing(session: Session) -> None:
    first = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
    again = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])

    assert again["created"] == 0
    assert again["tip"]["id"] == first["tip"]["id"]
    assert session.scalar(select(RepertoireMove.id).where(RepertoireMove.move_uci == "e7e5"))


def test_extending_a_stored_line_only_writes_the_new_moves(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
    longer = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5", "g1f3", "b8c6"])
    assert longer["created"] == 2


def test_the_two_colours_are_two_trees(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4"])
    repertoire_service.add_line(session, Color.BLACK, ["e2e4", "c7c5"])

    assert [move["san"] for move in repertoire_service.tree(session, Color.WHITE)["moves"]] == [
        "e4"
    ]
    black = repertoire_service.tree(session, Color.BLACK)
    assert [move["san"] for move in black["moves"][0]["children"]] == ["c5"]


def test_a_line_that_could_not_be_played_writes_nothing(session: Session) -> None:
    with pytest.raises(repertoire_service.RepertoireError):
        repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e2e4"])
    with pytest.raises(repertoire_service.RepertoireError):
        repertoire_service.add_line(session, Color.WHITE, ["not-a-move"])

    assert repertoire_service.tree(session, Color.WHITE)["moves"] == []


def test_the_null_move_is_not_a_move(session: Session) -> None:
    # python-chess hands `0000` back from `parse_uci` without ever asking whether it is
    # legal, so it is the one "move" that reaches the tree unless it is turned away here.
    with pytest.raises(repertoire_service.RepertoireError):
        repertoire_service.add_line(session, Color.WHITE, ["e2e4", "0000"])

    assert repertoire_service.tree(session, Color.WHITE)["moves"] == []


def test_an_empty_line_is_refused(session: Session) -> None:
    with pytest.raises(repertoire_service.RepertoireError):
        repertoire_service.add_line(session, Color.WHITE, [])
    with pytest.raises(repertoire_service.RepertoireError):
        repertoire_service.add_line(session, Color.WHITE, ["  "])


def test_the_first_sibling_is_the_main_line_and_the_rest_queue_behind_it(
    session: Session,
) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "c7c5"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e6"])

    answers = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    assert [(move["san"], move["rank"]) for move in answers] == [("e5", 0), ("c5", 1), ("e6", 2)]


def test_promoting_a_move_makes_it_the_main_line(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "c7c5"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e6"])
    answers = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    sicilian = next(move for move in answers if move["san"] == "c5")

    promoted = repertoire_service.update_move(session, sicilian["id"], promote=True)
    assert promoted["rank"] == 0

    # The ones it stepped in front of keep their order among themselves.
    after = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    assert [(move["san"], move["rank"]) for move in after] == [("c5", 0), ("e5", 1), ("e6", 2)]


def test_a_comment_is_written_and_cleared(session: Session) -> None:
    tip = repertoire_service.add_line(session, Color.BLACK, ["e2e4", "c7c5"])["tip"]
    assert tip["comment"] == ""

    written = repertoire_service.update_move(session, tip["id"], comment="  play for ...d5  ")
    assert written["comment"] == "play for ...d5"

    cleared = repertoire_service.update_move(session, tip["id"], comment=None)
    assert cleared["comment"] == ""

    # Leaving the argument out is not the same request as clearing it.
    repertoire_service.update_move(session, tip["id"], comment="the plan")
    assert repertoire_service.update_move(session, tip["id"], promote=True)["comment"] == "the plan"


def test_a_move_that_is_not_there_is_a_lookup_error(session: Session) -> None:
    with pytest.raises(LookupError):
        repertoire_service.update_move(session, 9999, comment="x")
    with pytest.raises(LookupError):
        repertoire_service.delete_move(session, 9999)


def test_deleting_a_move_takes_its_whole_subtree(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "c7c5"])
    tree = repertoire_service.tree(session, Color.WHITE)
    open_game = next(
        move for move in tree["moves"][0]["children"] if move["san"] == "e5"
    )

    repertoire_service.delete_move(session, open_game["id"])

    left = repertoire_service.tree(session, Color.WHITE)
    assert [move["san"] for move in left["moves"][0]["children"]] == ["c5"]
    assert session.scalars(select(RepertoireMove.move_uci)).all() == ["e2e4", "c7c5"]


def test_deleting_a_sibling_closes_the_ranks_behind_it(session: Session) -> None:
    for reply in ("e7e5", "c7c5", "e7e6", "c7c6"):
        repertoire_service.add_line(session, Color.WHITE, ["e2e4", reply])
    answers = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    by_san = {move["san"]: move["id"] for move in answers}

    repertoire_service.delete_move(session, by_san["e5"])
    repertoire_service.delete_move(session, by_san["c5"])

    # The set still has a main move in it: rank 0 is what says which one that is.
    left = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    assert [(move["san"], move["rank"]) for move in left] == [("e6", 0), ("c6", 1)]

    # And a move added afterwards is still an alternative *below* them, not between them.
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "d7d5"])
    after = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    assert [(move["san"], move["rank"]) for move in after] == [("e6", 0), ("c6", 1), ("d5", 2)]


def test_deleting_a_first_move_closes_the_ranks_of_the_roots(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4"])
    repertoire_service.add_line(session, Color.WHITE, ["d2d4"])
    roots = repertoire_service.tree(session, Color.WHITE)["moves"]

    repertoire_service.delete_move(session, roots[0]["id"])

    left = repertoire_service.tree(session, Color.WHITE)["moves"]
    assert [(move["san"], move["rank"]) for move in left] == [("d4", 0)]


def test_subtrees_at_finds_a_transposition(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, [*QUEENS_GAMBIT, "e7e6"])
    repertoire_service.add_line(session, Color.WHITE, [*ENGLISH_INTO_IT, "g7g6"])

    found = repertoire_service.subtrees_at(session, Color.WHITE, TRANSPOSED)

    assert len(found) == 2
    assert [[step["san"] for step in hit["path"]] for hit in found] == [
        ["d4", "Nf6", "c4"],
        ["c4", "Nf6", "d4"],
    ]
    # Each hit carries what the repertoire says from there, which is the point of asking.
    assert [hit["node"]["children"][0]["san"] for hit in found] == ["e6", "g6"]


def test_subtrees_at_answers_nothing_for_a_position_outside_the_tree(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4"])
    assert repertoire_service.subtrees_at(session, Color.WHITE, TRANSPOSED) == []


def test_subtrees_at_refuses_a_position_that_is_not_one(session: Session) -> None:
    with pytest.raises(ValueError):
        repertoire_service.subtrees_at(session, Color.WHITE, "not a fen")


# --- two move orders, one position ------------------------------------------

# The French by its own move order, and the same position by 1.d4.
FRENCH = ["e2e4", "e7e6", "d2d4", "d7d5"]
FRENCH_BY_D4 = ["d2d4", "e7e6", "e2e4", "d7d5"]
FRENCH_EPD = "rnbqkbnr/ppp2ppp/4p3/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq -"
# A move earlier: both pawns are up, and Black has not answered.
AFTER_BOTH_PAWNS = "rnbqkbnr/pppp1ppp/4p3/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq -"


def _lines(session: Session, color: Color = Color.WHITE) -> list[str]:
    """Every stored line, first move to last, as one string of SANs."""

    def under(nodes: list[dict[str, Any]], before: str) -> list[str]:
        found: list[str] = []
        for node in nodes:
            line = f"{before} {node['san']}".strip()
            found += under(node["children"], line) if node["children"] else [line]
        return found

    return under(repertoire_service.tree(session, color)["moves"], "")


def _prepared(session: Session, fen: str) -> list[tuple[str, int]]:
    """The moves held in a position with their ranks, over every branch that reaches it."""
    moves = {
        (move["san"], move["rank"])
        for hit in repertoire_service.subtrees_at(session, Color.WHITE, fen)
        for move in hit["node"]["children"]
    }
    return sorted(moves, key=lambda move: move[1])


def test_a_line_that_transposes_goes_on_in_the_prepared_one(session: Session) -> None:
    knight = repertoire_service.add_line(session, Color.WHITE, [*FRENCH, "b1c3"])["tip"]

    # The three moves that get there are new, and what follows them is not.
    again = repertoire_service.add_line(session, Color.WHITE, [*FRENCH_BY_D4, "b1c3"])
    assert again["created"] == 3
    assert again["tip"]["id"] == knight["id"]
    # A new move there joins the one prepared, below it, by either order.
    repertoire_service.add_line(session, Color.WHITE, [*FRENCH_BY_D4, "b1d2"])

    assert _lines(session) == ["e4 e6 d4 d5 Nc3", "e4 e6 d4 d5 Nd2", "d4 e6 e4"]
    assert _prepared(session, FRENCH_EPD) == [("Nc3", 0), ("Nd2", 1)]


def _two_full_branches(session: Session) -> None:
    """The same position prepared twice over, as a PGN writes it: 3.Nc3 here, 3.Nd2 there."""
    repertoire_service.import_pgn(
        session,
        Color.WHITE,
        "1. e4 e6 2. d4 d5 3. Nc3 *\n\n1. d4 e6 2. e4 d5 3. Nd2 (3. Nc3 Nf6) *\n",
    )


def test_one_move_of_a_position_is_the_main_one_whatever_branch_it_is_in(
    session: Session,
) -> None:
    _two_full_branches(session)
    knight = session.scalars(select(RepertoireMove).where(RepertoireMove.move_san == "Nd2")).one()

    repertoire_service.update_move(session, knight.id, promote=True)

    assert _prepared(session, FRENCH_EPD) == [("Nd2", 0), ("Nc3", 1)]


def test_a_deleted_move_is_gone_from_the_position_by_every_order(session: Session) -> None:
    _two_full_branches(session)
    knights = session.scalars(select(RepertoireMove).where(RepertoireMove.move_san == "Nc3")).all()
    assert len(knights) == 2

    repertoire_service.delete_move(session, knights[0].id)

    assert _prepared(session, FRENCH_EPD) == [("Nd2", 0)]
    assert _lines(session) == ["e4 e6 d4 d5", "d4 e6 e4 d5 Nd2"]


def test_deleting_one_move_order_keeps_what_the_other_still_reaches(session: Session) -> None:
    main = repertoire_service.add_line(session, Color.WHITE, [*FRENCH, "b1c3"])["tip"]
    repertoire_service.update_move(session, main["id"], comment="the Winawer is fine")
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
    repertoire_service.add_line(session, Color.WHITE, FRENCH_BY_D4)
    arrival = repertoire_service.subtrees_at(session, Color.WHITE, AFTER_BOTH_PAWNS)
    by_e4 = next(hit for hit in arrival if hit["path"][0]["san"] == "e4")
    repertoire_service.update_move(session, by_e4["node"]["id"], comment="the French")
    king_pawn = next(
        move
        for move in repertoire_service.tree(session, Color.WHITE)["moves"]
        if move["san"] == "e4"
    )

    repertoire_service.delete_move(session, king_pawn["id"])

    # 1.e4 e5 went with 1.e4; the French is still reached, with both of its comments.
    assert _lines(session) == ["d4 e6 e4 d5 Nc3"]
    comments = {
        row.move_san: row.comment for row in session.scalars(select(RepertoireMove)) if row.comment
    }
    assert comments == {"Nc3": "the Winawer is fine", "e4": "the French"}
    assert repertoire_service.tree(session, Color.WHITE)["moves"][0]["rank"] == 0


def test_deleting_the_move_that_transposes_leaves_the_prepared_line(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, [*FRENCH, "b1c3"])
    # Stored up to 2.e4: 2…d5 is already held in the position it leads to.
    repertoire_service.add_line(session, Color.WHITE, FRENCH_BY_D4)
    first = next(
        move
        for move in repertoire_service.tree(session, Color.WHITE)["moves"]
        if move["san"] == "d4"
    )
    transposes = first["children"][0]["children"][0]
    assert (transposes["san"], transposes["children"]) == ("e4", [])

    repertoire_service.delete_move(session, transposes["id"])

    assert _lines(session) == ["e4 e6 d4 d5 Nc3", "d4 e6"]


def test_a_line_that_repeats_the_start_position_goes_on_from_the_first_moves(
    session: Session,
) -> None:
    # 1.Nf3 Nf6 2.Ng1 Ng8 stands on the start position again, which no node stands for.
    shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"]
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
    assert repertoire_service.add_line(session, Color.WHITE, [*shuffle, "e2e4"])["created"] == 4
    repertoire_service.add_line(session, Color.WHITE, [*shuffle, "d2d4"])

    knight = next(
        move
        for move in repertoire_service.tree(session, Color.WHITE)["moves"]
        if move["san"] == "Nf3"
    )
    repertoire_service.delete_move(session, knight["id"])

    # 2…Ng8 is gone, and 1.d4 was a move from the start position all along.
    assert _lines(session) == ["e4 e5", "d4"]
    ranks = [move["rank"] for move in repertoire_service.tree(session, Color.WHITE)["moves"]]
    assert ranks == [0, 1]


# --- the migration ---------------------------------------------------------


def test_the_migration_builds_the_table_and_its_indexes(settings: Settings) -> None:
    upgrade_to_head(settings)
    inspector = inspect(get_engine(settings))

    assert "repertoire_moves" in inspector.get_table_names()
    indexed = {
        tuple(index["column_names"]) for index in inspector.get_indexes("repertoire_moves")
    }
    assert ("color", "parent_id") in indexed
    assert ("color", "epd") in indexed


# --- the HTTP surface ------------------------------------------------------


def _shape(nodes: list[dict[str, Any]]) -> list[Any]:
    """A tree as nested `[san, comment, children]`, which is what a round trip must keep."""
    return [[node["san"], node["comment"], _shape(node["children"])] for node in nodes]


def test_the_export_is_one_game_with_variations_and_comments(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5", "g1f3"])
    tip = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "c7c5", "c2c3"])["tip"]
    repertoire_service.update_move(session, tip["id"], comment="Alapin")

    pgn = repertoire_service.export_pgn(session, Color.WHITE)

    assert '[Event "White repertoire"]' in pgn
    assert "1. e4 e5 ( 1... c5 2. c3 { Alapin } ) 2. Nf3 *" in pgn


def test_an_empty_repertoire_exports_a_game_with_no_moves(session: Session) -> None:
    pgn = repertoire_service.export_pgn(session, Color.BLACK)
    assert '[Event "Black repertoire"]' in pgn
    assert pgn.rstrip().endswith("*")


def test_an_export_imports_back_as_the_same_tree(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5", "g1f3", "b8c6"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "c7c5", "c2c3"])
    side = repertoire_service.add_line(session, Color.WHITE, ["d2d4", "d7d5"])["tip"]
    repertoire_service.update_move(session, side["id"], comment="only against the French")
    before = _shape(repertoire_service.tree(session, Color.WHITE)["moves"])

    pgn = repertoire_service.export_pgn(session, Color.WHITE)
    done = repertoire_service.import_pgn(session, Color.BLACK, pgn)

    assert done == {"color": "black", "moves": 8, "replaced": 0}
    assert _shape(repertoire_service.tree(session, Color.BLACK)["moves"]) == before


@pytest.mark.parametrize("promoted", [None, "c5", "d4"])
def test_an_export_keeps_the_main_move_two_branches_share(
    session: Session, promoted: str | None
) -> None:
    # 2…d5 stands in the 1.e4 branch and 2…c5 in the 1.d4 one, both in one position.
    repertoire_service.add_line(session, Color.WHITE, [*FRENCH, "b1c3"])
    repertoire_service.add_line(session, Color.WHITE, [*FRENCH_BY_D4[:3], "c7c5"])
    if promoted:
        move = session.scalars(
            select(RepertoireMove)
            .where(RepertoireMove.move_san == promoted)
            .order_by(RepertoireMove.parent_id.is_not(None))
        ).first()
        assert move is not None
        # Promoting 1.d4 puts the branch with the alternative first in the file.
        repertoire_service.update_move(session, move.id, promote=True)
    before = _prepared(session, AFTER_BOTH_PAWNS)
    shape = _shape(repertoire_service.tree(session, Color.WHITE)["moves"])

    pgn = repertoire_service.export_pgn(session, Color.WHITE)
    repertoire_service.import_pgn(session, Color.WHITE, pgn)

    assert before == ([("c5", 0), ("d5", 1)] if promoted == "c5" else [("d5", 0), ("c5", 1)])
    assert _prepared(session, AFTER_BOTH_PAWNS) == before
    # The rank is for the import and never becomes the owner's comment.
    assert _shape(repertoire_service.tree(session, Color.WHITE)["moves"]) == shape
    assert repertoire_service.export_pgn(session, Color.WHITE) == pgn


def test_the_first_move_a_file_has_in_a_position_is_the_main_one(session: Session) -> None:
    repertoire_service.import_pgn(
        session, Color.WHITE, "1. e4 (1. d4 e6 2. e4 c5 (2... d5)) e6 2. d4 d5 *"
    )
    assert _prepared(session, AFTER_BOTH_PAWNS) == [("d5", 0), ("c5", 1)]


def test_an_import_replaces_what_the_colour_held_and_leaves_the_other(session: Session) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["d2d4", "d7d5", "c2c4"])
    repertoire_service.add_line(session, Color.BLACK, ["e2e4", "c7c5"])

    done = repertoire_service.import_pgn(session, Color.WHITE, "1. e4 e5 (1... c5 2. c3) 2. Nf3 *")

    assert done["moves"] == 5
    assert done["replaced"] == 3
    white = repertoire_service.tree(session, Color.WHITE)["moves"]
    assert [move["san"] for move in white] == ["e4"]
    replies = white[0]["children"]
    assert [(move["san"], move["rank"]) for move in replies] == [("e5", 0), ("c5", 1)]
    assert len(repertoire_service.tree(session, Color.BLACK)["moves"]) == 1


def test_an_import_merges_every_game_in_the_file(session: Session) -> None:
    pgn = '[Event "a"]\n\n1. e4 e5 2. Nf3 *\n\n[Event "b"]\n\n1. e4 c5 {second} 2. c3 *\n'

    done = repertoire_service.import_pgn(session, Color.WHITE, pgn)

    assert done["moves"] == 5
    replies = repertoire_service.tree(session, Color.WHITE)["moves"][0]["children"]
    assert [(move["san"], move["comment"]) for move in replies] == [("e5", ""), ("c5", "second")]


def test_an_imported_comment_loses_the_commands_other_programs_write(session: Session) -> None:
    pgn = "1. e4 { [%eval 0.3] [%clk 0:05:00] the  king's pawn } *"
    repertoire_service.import_pgn(session, Color.WHITE, pgn)
    first = repertoire_service.tree(session, Color.WHITE)["moves"][0]
    assert first["comment"] == "the king's pawn"


def test_an_imported_tree_is_found_by_position(session: Session) -> None:
    repertoire_service.import_pgn(session, Color.WHITE, "1. c4 Nf6 2. d4 *")
    assert session.scalars(
        select(RepertoireMove.epd).where(RepertoireMove.move_uci == "d2d4")
    ).one() == TRANSPOSED


@pytest.mark.parametrize(
    "pgn",
    [
        "",
        "not a pgn at all",
        "1. e4 e4 2. Nf3 *",
        '[SetUp "1"]\n[FEN "8/8/8/8/8/4k3/8/4K2R w - - 0 1"]\n\n1. Rh3+ *',
        '[Variant "Atomic"]\n\n1. e4 e5 *',
    ],
)
def test_a_pgn_that_cannot_be_a_repertoire_changes_nothing(session: Session, pgn: str) -> None:
    repertoire_service.add_line(session, Color.WHITE, ["d2d4", "d7d5"])

    with pytest.raises(repertoire_service.RepertoireError):
        repertoire_service.import_pgn(session, Color.WHITE, pgn)

    assert [move["san"] for move in repertoire_service.tree(session, Color.WHITE)["moves"]] == [
        "d4"
    ]


def test_a_game_database_is_not_a_repertoire(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(repertoire_service, "MAX_IMPORT_MOVES", 3)
    with pytest.raises(repertoire_service.RepertoireError, match="more than 3 moves"):
        repertoire_service.import_pgn(session, Color.WHITE, "1. e4 e5 2. Nf3 Nc6 *")
    assert repertoire_service.tree(session, Color.WHITE)["moves"] == []


@pytest.fixture()
def api(settings: Settings) -> Iterator[TestClient]:
    """The app on an empty library: a repertoire needs no games to exist."""
    settings.analysis_workers = False
    with running_app(create_app(settings)) as client:
        yield client


def error_of(response: Any) -> str:
    return response.json()["error"]


def test_an_empty_repertoire_is_an_empty_tree(api: TestClient) -> None:
    assert api.get("/repertoire/white").json() == {"color": "white", "moves": []}
    assert api.get("/repertoire/black").json() == {"color": "black", "moves": []}


def test_a_colour_nobody_plays_is_a_422(api: TestClient) -> None:
    assert api.get("/repertoire/green").status_code == 422


def test_adding_a_line_answers_201_with_the_tip(api: TestClient) -> None:
    response = api.post("/repertoire/white/line", json={"ucis": ["e2e4", "e7e5", "g1f3"]})

    assert response.status_code == 201
    body = response.json()
    assert body["created"] == 3
    assert body["tip"]["san"] == "Nf3"
    assert body["tip"]["comment"] == ""

    tree = api.get("/repertoire/white").json()
    assert tree["moves"][0]["uci"] == "e2e4"
    assert tree["moves"][0]["children"][0]["children"][0]["id"] == body["tip"]["id"]


def test_a_line_that_cannot_be_played_is_a_typed_422(api: TestClient) -> None:
    response = api.post("/repertoire/white/line", json={"ucis": ["e2e4", "e2e4"]})
    assert response.status_code == 422
    assert error_of(response) == "repertoire_invalid_line"
    assert api.get("/repertoire/white").json()["moves"] == []


def test_the_export_is_a_pgn_download_named_after_the_colour(api: TestClient) -> None:
    api.post("/repertoire/black/line", json={"ucis": ["e2e4", "c7c5"]})

    response = api.get("/repertoire/black/pgn")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-chess-pgn")
    assert 'filename="blunderbase-repertoire-black.pgn"' in response.headers["content-disposition"]
    assert "1. e4 c5 *" in response.text


def test_putting_a_pgn_replaces_the_repertoire(api: TestClient) -> None:
    api.post("/repertoire/white/line", json={"ucis": ["d2d4"]})

    response = api.put("/repertoire/white/pgn", json={"pgn": "1. e4 e5 2. Nf3 *"})

    assert response.status_code == 200
    assert response.json() == {"color": "white", "moves": 3, "replaced": 1}
    assert [move["san"] for move in api.get("/repertoire/white").json()["moves"]] == ["e4"]


def test_a_pgn_that_cannot_be_read_is_a_typed_422_and_keeps_the_repertoire(
    api: TestClient,
) -> None:
    api.post("/repertoire/white/line", json={"ucis": ["d2d4"]})

    response = api.put("/repertoire/white/pgn", json={"pgn": "1. e4 e4 *"})

    assert response.status_code == 422
    assert error_of(response) == "repertoire_invalid_line"
    assert [move["san"] for move in api.get("/repertoire/white").json()["moves"]] == ["d4"]


def test_a_line_with_no_moves_is_refused(api: TestClient) -> None:
    response = api.post("/repertoire/white/line", json={"ucis": []})
    assert response.status_code == 422
    assert error_of(response) == "invalid_request"


def test_a_comment_is_patched_onto_a_move_and_cleared_with_null(api: TestClient) -> None:
    tip = api.post("/repertoire/black/line", json={"ucis": ["d2d4", "g8f6"]}).json()["tip"]

    written = api.patch(f"/repertoire/moves/{tip['id']}", json={"comment": "Indian defences"})
    assert written.json()["comment"] == "Indian defences"

    cleared = api.patch(f"/repertoire/moves/{tip['id']}", json={"comment": None})
    assert cleared.json()["comment"] == ""

    # A patch that says nothing about the comment leaves it where it was.
    api.patch(f"/repertoire/moves/{tip['id']}", json={"comment": "back again"})
    kept = api.patch(f"/repertoire/moves/{tip['id']}", json={"promote": True})
    assert kept.json()["comment"] == "back again"


def test_promoting_through_the_api_reorders_the_siblings(api: TestClient) -> None:
    api.post("/repertoire/white/line", json={"ucis": ["e2e4", "e7e5"]})
    api.post("/repertoire/white/line", json={"ucis": ["e2e4", "c7c5"]})
    answers = api.get("/repertoire/white").json()["moves"][0]["children"]
    sicilian = next(move for move in answers if move["san"] == "c5")

    assert api.patch(f"/repertoire/moves/{sicilian['id']}", json={"promote": True}).json()[
        "rank"
    ] == 0
    after = api.get("/repertoire/white").json()["moves"][0]["children"]
    assert [move["san"] for move in after] == ["c5", "e5"]


def test_deleting_a_move_answers_204_and_takes_the_subtree(api: TestClient) -> None:
    api.post("/repertoire/white/line", json={"ucis": ["e2e4", "e7e5", "g1f3"]})
    api.post("/repertoire/white/line", json={"ucis": ["e2e4", "c7c5"]})
    answers = api.get("/repertoire/white").json()["moves"][0]["children"]
    open_game = next(move for move in answers if move["san"] == "e5")

    assert api.delete(f"/repertoire/moves/{open_game['id']}").status_code == 204
    left = api.get("/repertoire/white").json()["moves"][0]["children"]
    assert [move["san"] for move in left] == ["c5"]


def test_a_move_that_is_not_there_is_a_typed_404(api: TestClient) -> None:
    assert error_of(api.patch("/repertoire/moves/9999", json={"comment": "x"})) == "not_found"
    assert error_of(api.delete("/repertoire/moves/9999")) == "not_found"


# --- the coach's tools -----------------------------------------------------


@pytest.fixture()
def coach(sessions: sessionmaker[Session]) -> MCPServer:
    """The coach surface with the repertoire switched on: off, its tools are not offered
    (`services.mcp_tools`, tested in `test_mcp_features.py`)."""
    with sessions() as session:
        app_settings.set_value(session, app_settings.REPERTOIRE_ENABLED, 1)
    return build_server(sessions=sessions)


def text_of(result: CallToolResult) -> str:
    assert result.content, "a tool answered with no content"
    block = result.content[0]
    assert isinstance(block, TextContent)
    return block.text


async def call(coach: MCPServer, name: str, **arguments: Any) -> Any:
    async with Client(coach) as client:
        result = await client.call_tool(name, arguments)
    assert not result.is_error, text_of(result)
    return json.loads(text_of(result))


async def failure(coach: MCPServer, name: str, **arguments: Any) -> dict[str, Any]:
    async with Client(coach) as client:
        result = await client.call_tool(name, arguments)
    assert result.is_error, text_of(result)
    payload = json.loads(text_of(result))
    assert "Traceback" not in payload["message"]
    return payload


async def test_the_repertoire_tools_are_registered_and_describe_themselves(
    coach: MCPServer,
) -> None:
    async with Client(coach) as client:
        listing = (await client.list_tools()).tools
    tools = {tool.name: tool for tool in listing}
    for name in ("get_repertoire", "add_repertoire_line", "set_repertoire_comment"):
        assert name in tools
        assert tools[name].description and len(tools[name].description) > 40
    assert set(tools["get_repertoire"].input_schema.get("required", ())) == {"color"}


async def test_the_coach_adds_a_line_and_reads_the_tree_back(coach: MCPServer) -> None:
    added = await call(coach, "add_repertoire_line", color="white", ucis=["e2e4", "c7c5"])
    assert added["created"] == 2

    tree = await call(coach, "get_repertoire", color="white")
    assert tree["color"] == "white"
    assert tree["moves"][0]["children"][0]["san"] == "c5"


async def test_the_coach_asks_what_the_repertoire_says_in_a_position(coach: MCPServer) -> None:
    await call(coach, "add_repertoire_line", color="white", ucis=[*QUEENS_GAMBIT, "e7e6"])
    await call(coach, "add_repertoire_line", color="white", ucis=[*ENGLISH_INTO_IT, "g7g6"])

    payload = await call(coach, "get_repertoire", color="white", fen=TRANSPOSED)
    assert payload["count"] == 2
    assert [hit["node"]["children"][0]["san"] for hit in payload["matches"]] == ["e6", "g6"]
    by_moves = await call(coach, "get_repertoire", color="white", moves="1. d4 Nf6 2. c4")
    assert by_moves["matches"] == payload["matches"]


async def test_the_coach_writes_a_comment_on_a_move(coach: MCPServer) -> None:
    added = await call(coach, "add_repertoire_line", color="black", ucis=["e2e4", "e7e5"])
    move_id = added["tip"]["id"]

    written = await call(
        coach, "set_repertoire_comment", move_id=move_id, comment="the open game, on purpose"
    )
    assert written["comment"] == "the open game, on purpose"

    tree = await call(coach, "get_repertoire", color="black")
    assert tree["moves"][0]["children"][0]["comment"] == "the open game, on purpose"


async def test_the_coach_replaces_the_main_move(coach: MCPServer) -> None:
    await call(coach, "add_repertoire_line", color="white", ucis=["e2e4", "e7e5", "f1c4"])
    added = await call(coach, "add_repertoire_line", color="white", ucis=["e2e4", "e7e5", "g1f3"])
    assert added["tip"]["rank"] == 1
    promoted = await call(coach, "promote_repertoire_move", move_id=added["tip"]["id"])
    assert (promoted["san"], promoted["rank"]) == ("Nf3", 0)
    held = await call(coach, "get_repertoire", color="white", moves="e4 e5")
    answers = held["matches"][0]["node"]["children"]
    assert [(move["san"], move["rank"]) for move in answers] == [("Nf3", 0), ("Bc4", 1)]


async def test_what_the_coach_deletes_can_be_put_back_from_the_answer(coach: MCPServer) -> None:
    for tail in (["g1f3", "b8c6", "f1b5", "a7a6"], ["g1f3", "g8f6"], ["f1c4"]):
        await call(coach, "add_repertoire_line", color="white", ucis=["e2e4", "e7e5", *tail])
    before = await call(coach, "get_repertoire", color="white")
    knight = before["moves"][0]["children"][0]["children"][0]
    await call(coach, "set_repertoire_comment", move_id=knight["id"], comment="the plan")

    gone = await call(coach, "delete_repertoire_move", move_id=knight["id"])
    assert (gone["move"]["san"], gone["was_main"], gone["removed"]) == ("Nf3", True, 5)
    # The main line first, however long it is: the order is what makes it main again.
    assert gone["lines"] == [
        ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"],
        ["e2e4", "e7e5", "g1f3", "g8f6"],
    ]
    assert gone["comments"] == [{"line": ["e2e4", "e7e5", "g1f3"], "comment": "the plan"}]
    left = await call(coach, "get_repertoire", color="white", moves="e4 e5")
    assert [move["san"] for move in left["matches"][0]["node"]["children"]] == ["Bc4"]

    for line in gone["lines"]:
        await call(coach, "add_repertoire_line", color="white", ucis=line)
    back = await call(coach, "get_repertoire", color="white", moves="e4 e5")
    restored = back["matches"][0]["node"]["children"][1]
    assert [move["san"] for move in restored["children"]] == ["Nc6", "Nf6"]


def test_lines_put_back_keep_the_main_move_two_branches_share(session: Session) -> None:
    """The position after 1.e4 Nf6 2.d4 e6 is reached by 2...e6 and by 1...e6 too, and its
    main move stands in the branch that is itself the alternative."""
    queenside = ["e2e4", "g8f6", "d2d4", "e7e6"]
    kingside = ["e2e4", "e7e6", "d2d4", "g8f6"]
    repertoire_service.add_line(session, Color.WHITE, [*queenside, "b1c3"])
    repertoire_service.add_line(session, Color.WHITE, kingside[:3])
    knight = session.scalars(
        select(RepertoireMove).where(RepertoireMove.move_san == "Nf6")
    ).one()
    french = session.scalars(
        select(RepertoireMove)
        .where(RepertoireMove.move_san == "d4")
        .where(RepertoireMove.parent_id != knight.id)
    ).one()
    # The second way in as an import stores it, with a move of its own that leads.
    shared = session.scalars(select(RepertoireMove).where(RepertoireMove.move_san == "Nc3")).one()
    into = RepertoireMove(
        color=Color.WHITE,
        parent_id=french.id,
        move_uci="g8f6",
        move_san="Nf6",
        epd=session.get(RepertoireMove, shared.parent_id).epd,
        comment="",
        rank=0,
    )
    session.add(into)
    session.flush()
    session.add(
        RepertoireMove(
            color=Color.WHITE,
            parent_id=into.id,
            move_uci="e4e5",
            move_san="e5",
            epd="rnbqkb1r/pppp1ppp/4pn2/4P3/3P4/8/PPP2PPP/RNBQKBNR b KQkq -",
            comment="",
            rank=0,
        )
    )
    shared.rank = 1
    session.commit()
    before = repertoire_service.moves_by_position(session, Color.WHITE)
    assert [move["san"] for move in before[into.epd]] == ["e5", "Nc3"]

    root = repertoire_service.tree(session, Color.WHITE)["moves"][0]
    gone = repertoire_service.delete_move(session, root["id"])
    assert repertoire_service.moves_by_position(session, Color.WHITE) == {}
    for line in gone["lines"]:
        repertoire_service.add_line(session, Color.WHITE, line)
    assert repertoire_service.moves_by_position(session, Color.WHITE) == before


def test_every_write_tells_the_open_pages(session: Session) -> None:
    """The assistant writes here too, and a page left on the old tree offers moves that are
    gone. A line that is already there changes nothing and says nothing."""
    heard: list[dict[str, Any]] = []
    cancel = events_service.subscribe(heard.append)
    changed = {"event": "repertoire.changed"}
    try:
        tip = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])["tip"]
        assert heard == [changed]
        repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e5"])
        assert heard == [changed]
        repertoire_service.update_move(session, tip["id"], comment="the open game")
        repertoire_service.update_move(session, tip["id"], promote=True)
        repertoire_service.delete_move(session, tip["id"])
        repertoire_service.import_pgn(session, Color.WHITE, "1. d4 d5 *")
        assert heard == [changed] * 5
    finally:
        cancel()


def test_a_deleted_move_id_finds_nothing_afterwards(session: Session) -> None:
    """Whoever still holds it must not delete the move that was added next."""
    tip = repertoire_service.add_line(session, Color.WHITE, ["e2e4", "c7c5"])["tip"]
    repertoire_service.delete_move(session, tip["id"])
    repertoire_service.add_line(session, Color.WHITE, ["e2e4", "e7e6"])
    with pytest.raises(LookupError):
        repertoire_service.delete_move(session, tip["id"])


async def test_a_repertoire_move_that_is_not_there_is_a_structured_error(
    coach: MCPServer,
) -> None:
    for tool in ("promote_repertoire_move", "delete_repertoire_move"):
        assert (await failure(coach, tool, move_id=9999))["error"] == "not_found"


def test_a_delete_names_only_what_really_went(session: Session) -> None:
    """The line behind 1.d4 is still reached by 1.c4, so only 1.d4 Nf6 2.c4 itself goes."""
    repertoire_service.add_line(session, Color.WHITE, [*QUEENS_GAMBIT, "e7e6"])
    repertoire_service.add_line(session, Color.WHITE, ENGLISH_INTO_IT)
    queen_pawn = repertoire_service.tree(session, Color.WHITE)["moves"][0]
    assert queen_pawn["san"] == "d4"
    gone = repertoire_service.delete_move(session, queen_pawn["id"])
    assert (gone["removed"], gone["lines"]) == (3, [QUEENS_GAMBIT])
    [kept] = repertoire_service.subtrees_at(session, Color.WHITE, TRANSPOSED)
    assert [move["san"] for move in kept["node"]["children"]] == ["e6"]


async def test_a_line_the_coach_cannot_play_is_a_structured_error(coach: MCPServer) -> None:
    payload = await failure(coach, "add_repertoire_line", color="white", ucis=["e2e4", "e2e4"])
    assert payload["error"] == "bad_argument"
    assert (await call(coach, "get_repertoire", color="white"))["moves"] == []


async def test_a_colour_the_coach_invented_is_a_structured_error(coach: MCPServer) -> None:
    payload = await failure(coach, "get_repertoire", color="purple")
    assert payload["error"] == "bad_argument"


def test_a_comment_of_unclosed_commands_is_read_once() -> None:
    """Read again from every `[%`, this one would hold the process for minutes."""
    started = time.perf_counter()
    text = "[%" * 200_000
    assert repertoire_service._plain_comment(text) == text
    assert time.perf_counter() - started < 5
    assert repertoire_service._plain_comment("a [%csl Gd4,Rd5] b [%eval 0.3]") == "a b"
