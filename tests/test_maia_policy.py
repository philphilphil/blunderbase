"""The packed form of Maia's predictions: what goes in comes out, to the last digit."""

from __future__ import annotations

import json
from typing import Any

import chess
import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.adapters.maia import PolicyMove
from backend.db.enums import RunStatus
from backend.db.maia_policy import PACKED, PLAIN, pack, unpack
from backend.db.models import AnalysisRun, MoveEval

# Positions with every kind of SAN in them: castling both ways, promotions with and without a
# capture, en passant, mate, and pieces told apart by file, by rank and by both.
POSITIONS = (
    chess.STARTING_FEN,
    "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1",
    "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1",
    "5k2/8/8/8/8/8/8/4K2R w K - 0 1",
    "1n1n3k/2P5/8/8/8/8/2p5/1N1N3K w - - 0 1",
    "1n1n3k/2P5/8/8/8/8/2p5/1N1N3K b - - 0 1",
    "rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3",
    "6k1/5ppp/8/8/8/8/8/R3R2K w - - 0 1",
    "7k/8/8/R7/8/8/8/R6K w - - 0 1",
    "4Q2Q/8/8/8/8/1k6/8/K6Q w - - 0 1",
)


def _moves(board: chess.Board) -> list[dict[str, Any]]:
    """Every legal move as the adapter would have written it."""
    return [
        PolicyMove(
            rank=rank,
            uci=board.uci(move),
            san=board.san(move),
            probability=round(1 / (rank + 1), 4),
            win_permille=500 + rank,
            draw_permille=33,
            loss_permille=467 - rank,
            expected_score=round((500 + rank + 33 / 2) / 1000, 4),
        ).as_dict()
        for rank, move in enumerate(board.legal_moves, 1)
    ]


@pytest.mark.parametrize("fen", POSITIONS)
def test_every_legal_move_survives_packed(fen: str) -> None:
    policy = {"1500": _moves(chess.Board(fen)), "2000": _moves(chess.Board(fen))[:3]}

    raw = pack(policy)

    assert raw[0] == PACKED
    assert json.dumps(unpack(raw)) == json.dumps(policy), "values, their types and their order"


def test_the_positions_cover_every_kind_of_san() -> None:
    """Without this, a FEN edited above could quietly stop testing what it is there for."""
    sans = {move["san"] for fen in POSITIONS for move in _moves(chess.Board(fen))}
    assert {"O-O", "O-O-O", "O-O+", "c8=Q", "cxd8=Q+", "cxb8=N"} <= sans
    assert {"exf6", "Re8#", "Rad1", "R1a3"} <= sans
    assert any(len(san.rstrip("+#")) == 5 and san[0] == "Q" for san in sans), "file and rank"


def test_five_moves_take_nine_bytes_each() -> None:
    policy = {level: _moves(chess.Board())[:5] for level in ("1500", "1750", "2000")}

    assert len(pack(policy)) == 1 + 3 * (3 + 5 * 9)


@pytest.mark.parametrize(
    "absent", [("p",), ("wdl", "expected_score"), ("p", "wdl", "expected_score")]
)
def test_a_figure_the_engine_did_not_give_stays_absent(absent: tuple[str, ...]) -> None:
    moves = [
        {key: value for key, value in move.items() if key not in absent}
        for move in _moves(chess.Board())
    ]

    raw = pack({"1500": moves})

    assert raw[0] == PACKED
    assert unpack(raw) == {"1500": moves}


def _with(**changes: Any) -> dict[str, Any]:
    return {"1500": [{**_moves(chess.Board())[0], **changes}]}


@pytest.mark.parametrize(
    "policy",
    [
        _with(p=0.123456),
        _with(p=7.0),
        _with(p=-0.5),
        _with(wdl=[500, 100, 300]),
        _with(wdl=[1, 2]),
        _with(expected_score=0.1),
        _with(rank=2),
        _with(san="Zz9"),
        _with(san="e5"),
        _with(uci="0000"),
        _with(uci="a7a8k"),
        _with(note="something new"),
        {"1700": [{"uci": "e7e5", "p": 0.31}]},
        {"1700": {"g1h2": 0.42}},
        {"01500": []},
        {"100000": []},
        {"any": []},
    ],
)
def test_what_does_not_fit_is_kept_as_it_was(policy: dict[str, Any]) -> None:
    raw = pack(policy)

    assert raw[0] == PLAIN
    assert unpack(raw) == policy


@pytest.mark.parametrize("policy", [{}, {"1500": []}])
def test_nothing_predicted_is_not_the_same_as_nothing_asked(policy: dict[str, Any]) -> None:
    assert unpack(pack(policy)) == policy


def test_a_format_from_a_newer_version_is_refused() -> None:
    with pytest.raises(ValueError, match="unknown Maia policy format 9"):
        unpack(b"\x09")


def test_the_column_takes_and_hands_out_dicts(session: Session) -> None:
    policy = {"1500": _moves(chess.Board())[:5]}
    run = AnalysisRun(status=RunStatus.DONE, nodes=1, multipv=1)
    session.add(run)
    session.flush()
    session.add_all(
        [
            MoveEval(run_id=run.id, ply=0, maia_policy=policy),
            MoveEval(run_id=run.id, ply=1, maia_policy=None),
        ]
    )
    session.commit()
    session.expire_all()

    rows = session.query(MoveEval).order_by(MoveEval.ply).all()
    assert [row.maia_policy for row in rows] == [policy, None]
    stored = session.execute(
        text("SELECT typeof(maia_policy) FROM move_evals ORDER BY ply")
    ).scalars()
    assert list(stored) == ["blob", "null"]
