"""`services.error_kinds`: the rule on its own, one hand-made position per branch.

Every position is small enough to count by hand. The lines are legal but not all of them
are what an engine would play; the rule reads them, it does not check them.
"""

from __future__ import annotations

from typing import Any

import chess
import pytest

from backend.db.enums import ErrorKind
from backend.services.error_kinds import classify

# A queen that can be put where a pawn takes it.
QUEEN = "4k3/8/4p3/8/8/8/3Q4/4K3 w - - 0 1"
QUEEN_TAKEN = ["e6d5", "e1e2", "e8e7", "e2e3", "e7e6", "e3d4"]
# A knight on b4 that forks the king and the a1 rook from c2.
FORK = "6k1/7p/8/8/1n6/8/7P/R3K3 w - - 0 1"
FORKED = ["b4c2", "e1d2", "c2a1", "d2d3", "a1b3", "d3c3", "b3c5"]
# Black's bishop has just taken a knight on d4, which the e3 pawn can take back.
BEFORE_THE_CAPTURE = "6k1/7p/8/8/3N4/2b1P3/7P/6K1 b - - 0 1"
AFTER_THE_CAPTURE = "6k1/7p/8/8/3b4/4P3/7P/6K1 w - - 0 2"
# White's bishop took a bishop on d5 and the queen took back; e2-c3 now wins that queen.
TRADE = [
    "4k3/8/8/3q4/8/8/4N2P/4K3 w - - 0 1",
    "4k3/3q4/8/3B4/8/8/4N2P/4K3 b - - 0 1",
    "4k3/3q4/8/3b4/8/5B2/4N2P/4K3 w - - 0 1",
    "4k3/3q4/4b3/8/8/5B2/4N2P/4K3 b - - 0 1",
]
# Two rooks facing each other, each covered by its king.
ROOKS = "3rk3/7p/8/8/8/8/7P/3RK3 w - - 0 1"

# Each case is a move of White's; the test plays it again with the colours swapped.
CASES: dict[str, tuple[dict[str, Any], ErrorKind | None]] = {
    "a piece put where it is taken": (
        {"fen": QUEEN, "move_uci": "d2d5", "refutation": QUEEN_TAKEN, "best_line": ["d2d4"]},
        ErrorKind.HUNG,
    ),
    "a line that ends on the capture": (
        {"fen": QUEEN, "move_uci": "d2d5", "refutation": ["e6d5"], "best_line": ["d2d4"]},
        ErrorKind.HUNG,
    ),
    "a quiet fork whose piece falls later": (
        {"fen": FORK, "move_uci": "h2h3", "refutation": FORKED, "best_line": ["e1d2"]},
        ErrorKind.TACTIC,
    ),
    "a piece not taken back": (
        {
            "fen": AFTER_THE_CAPTURE,
            "previous_fens": [BEFORE_THE_CAPTURE],
            "move_uci": "h2h3",
            "refutation": ["d4e5", "g1f2", "h7h6"],
            "best_line": ["e3d4"],
        },
        ErrorKind.HUNG,
    ),
    "the same capture with no ply before it to measure from": (
        {
            "fen": AFTER_THE_CAPTURE,
            "move_uci": "h2h3",
            "refutation": ["d4e5", "g1f2", "h7h6"],
            "best_line": ["e3d4"],
        },
        ErrorKind.MISSED,
    ),
    "a win missed right after an even trade": (
        {
            "fen": TRADE[0],
            "previous_fens": TRADE[1:],
            "move_uci": "h2h3",
            "refutation": ["d5h5"],
            "best_line": ["e2c3", "e8e7", "c3d5"],
        },
        ErrorKind.MISSED,
    ),
    # Knight takes knight, bishop takes, bishop takes: the e3 pawn has the last word.
    "a trade the other side started, left a piece short": (
        {
            "fen": AFTER_THE_CAPTURE,
            "previous_fens": [
                "6k1/7p/8/8/3B4/2b1P3/7P/6K1 b - - 0 1",
                "6k1/B6p/8/8/3n4/2b1P3/7P/6K1 w - - 0 1",
                "6k1/B6p/8/1n6/3N4/2b1P3/7P/6K1 b - - 0 1",
            ],
            "move_uci": "h2h3",
            "refutation": ["d4e5", "g1f2", "h7h6"],
            "best_line": ["e3d4"],
        },
        ErrorKind.HUNG,
    ),
    "an even trade": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["d8d1", "e1d1", "e8e7", "d1e2"],
            "best_line": ["h2h4"],
        },
        ErrorKind.POSITIONAL,
    ),
    "a loss the best line does not avoid either": (
        {
            "fen": FORK,
            "move_uci": "h2h3",
            "refutation": FORKED,
            "best_line": ["h2h4", *FORKED],
        },
        ErrorKind.POSITIONAL,
    ),
    "a best line that wins a piece": (
        {
            "fen": "4k3/8/8/3q4/8/2N5/8/4K3 w - - 0 1",
            "move_uci": "e1e2",
            "refutation": ["d5h5"],
            "best_line": ["c3d5", "e8d7"],
        },
        ErrorKind.MISSED,
    ),
    # Six plies in, White has just taken the rook; the seventh takes back.
    "a best line that is in the middle of a trade at the sixth ply": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["h7h6"],
            "best_line": [
                "e1e2", "h7h6", "e2e1", "h6h5", "e1e2", "h5h4", "d1d8", "e8d8", "h2h3",
            ],
        },
        ErrorKind.POSITIONAL,
    ),
    "mate in one allowed": (
        {"fen": ROOKS, "move_uci": "h2h3", "eval_after_mate": -1, "win_after": 0.1},
        ErrorKind.HUNG,
    ),
    "a longer mate allowed": (
        {"fen": ROOKS, "move_uci": "h2h3", "eval_after_mate": -2, "win_after": 0.1},
        ErrorKind.TACTIC,
    ),
    "a slower mate of one's own is not a mate allowed": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["h7h6"],
            "eval_after_mate": 5,
            "win_after": 99.9,
        },
        ErrorKind.POSITIONAL,
    ),
    "a mate not played": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["h7h6"],
            "eval_before_mate": 3,
            "win_before": 99.9,
            "win_after": 40.0,
        },
        ErrorKind.MISSED,
    ),
    "most of a lead gone": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["h7h6"],
            "win_before": 75.0,
            "win_after": 50.0,
        },
        ErrorKind.MISSED,
    ),
    "a lead that turned into a worse position": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["h7h6"],
            "win_before": 94.0,
            "win_after": 20.0,
        },
        ErrorKind.MISSED,
    ),
    "a lead that went with the piece": (
        {
            "fen": QUEEN,
            "move_uci": "d2d5",
            "refutation": QUEEN_TAKEN,
            "best_line": ["d2d4"],
            "win_before": 94.0,
            "win_after": 20.0,
        },
        ErrorKind.HUNG,
    ),
    "a smaller lead": (
        {
            "fen": ROOKS,
            "move_uci": "h2h3",
            "refutation": ["h7h6"],
            "win_before": 74.9,
            "win_after": 50.0,
        },
        ErrorKind.POSITIONAL,
    ),
    "no refutation": ({"fen": QUEEN, "move_uci": "d2d5", "best_line": ["d2d4"]}, None),
}


def _swapped(arguments: dict[str, Any]) -> dict[str, Any]:
    """The same case with Black to move: the board turned over, the numbers as they are."""

    def flip(uci: str) -> str:
        return "".join(str(9 - int(sign)) if sign.isdigit() else sign for sign in uci)

    turned = dict(arguments)
    turned["fen"] = chess.Board(turned["fen"]).mirror().fen()
    if "previous_fens" in turned:
        turned["previous_fens"] = [
            chess.Board(fen).mirror().fen() for fen in turned["previous_fens"]
        ]
    for name in ("refutation", "best_line"):
        if name in turned:
            turned[name] = [flip(uci) for uci in turned[name]]
    turned["move_uci"] = flip(turned["move_uci"])
    return turned


@pytest.mark.parametrize("mover", ["white", "black"])
@pytest.mark.parametrize("case", CASES)
def test_the_rule(case: str, mover: str) -> None:
    arguments, expected = CASES[case]
    assert classify(**(arguments if mover == "white" else _swapped(arguments))) == expected


def test_a_mate_needs_no_line_and_no_board() -> None:
    assert (
        classify(fen=None, move_uci=None, eval_after_mate=-1, win_after=0.1) is ErrorKind.HUNG
    )


@pytest.mark.parametrize("line", [[], ["e8e1"], ["0000"], ["nonsense"], [None]])
def test_a_refutation_that_cannot_be_played_is_no_refutation(line: list[Any]) -> None:
    assert classify(fen=QUEEN, move_uci="d2d5", refutation=line) is None


def test_a_line_is_read_up_to_the_move_that_cannot_be_played() -> None:
    assert (
        classify(
            fen=QUEEN,
            move_uci="d2d5",
            refutation=["e6d5", "a1a8", "d5d4"],
            best_line=["h7h5"],
        )
        is ErrorKind.HUNG
    )


@pytest.mark.parametrize("fen", [None, "", "not a board", "8/8/8 w - -"])
def test_a_board_that_cannot_be_set_up_has_no_kind(fen: str | None) -> None:
    assert classify(fen=fen, move_uci="d2d5", refutation=["e6d5"]) is None


@pytest.mark.parametrize("move", [None, "", "a1a8", "0000"])
def test_a_move_that_was_not_playable_has_no_kind(move: str | None) -> None:
    assert classify(fen=QUEEN, move_uci=move, refutation=["e6d5"]) is None


def test_a_broken_ply_before_counts_as_none() -> None:
    arguments, expected = CASES["the same capture with no ply before it to measure from"]
    assert classify(**arguments, previous_fens=["not a board"]) is expected


@pytest.mark.parametrize("castling", ["e1g1", "e1h1"])
def test_castling_reads_in_either_spelling(castling: str) -> None:
    fen = "4k3/7p/8/8/8/8/7P/4K2R w K - 0 1"
    assert classify(fen=fen, move_uci=castling, refutation=["h7h6"]) is ErrorKind.POSITIONAL


def test_a_chess960_king_that_castles_onto_its_own_rook() -> None:
    """Black castles e8xc8 and leaves the knight on b4 to the pawn that attacks it."""
    assert (
        classify(
            fen="b1r1k1qr/pp1pp2p/2pbn1p1/5p2/1nP2P2/PP1PP3/3N1QPP/BBRNK2R b KQkq -",
            move_uci="e8c8",
            refutation=["a3b4", "g6g5", "f4g5", "h7h6", "g5g6", "g8g6", "a1h8", "d8h8", "b4b5"],
            best_line=["b4a6", "b3b4", "c6c5", "b4b5", "a6c7", "b5b6", "a7b6", "e1h1"],
        )
        is ErrorKind.HUNG
    )
