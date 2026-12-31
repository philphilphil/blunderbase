"""The built-in Maia: reading the official file safely, and answering as `MaiaAdapter` does.

The figures of the real models are not checked here, because no test downloads one. They were
compared with PyTorch when this was written. What is checked is everything around them.
"""

from __future__ import annotations

import os
import zipfile
from pathlib import Path

import chess
import numpy as np
import pytest

from backend.adapters import maia3
from backend.adapters.maia import (
    HumanModelUnavailableError,
    MaiaAdapter,
    is_weights_path,
    open_maia,
)
from backend.adapters.pool import EngineSpec, build_adapter
from backend.db.enums import EngineKind
from backend.db.maia_policy import PACKED, pack
from backend.services import engines
from tests.maia_models import TINY, write_model


@pytest.fixture(scope="module")
def model(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return write_model(tmp_path_factory.mktemp("maia") / "maia3-tiny.pt")


@pytest.fixture()
def maia(model: Path) -> maia3.Maia3Adapter:
    return maia3.Maia3Adapter(model)


def played(*moves: str) -> chess.Board:
    board = chess.Board()
    for move in moves:
        board.push_san(move)
    return board


# --- the file ----------------------------------------------------------------


def test_the_arrays_come_back_as_they_were_written(model: Path) -> None:
    weights = maia3.read_weights(model)
    expected = maia3.blank_network(TINY).weights
    assert set(weights) == set(expected)
    assert all(np.array_equal(weights[name], expected[name]) for name in expected)


class _RunsSomething:
    def __init__(self, target: Path) -> None:
        self.target = target

    def __reduce__(self) -> object:
        return os.mkdir, (str(self.target),)


def test_a_file_that_wants_to_run_something_is_refused(tmp_path: Path) -> None:
    target = tmp_path / "ran"
    path = write_model(tmp_path / "bad.pt", extra=_RunsSomething(target))
    with pytest.raises(HumanModelUnavailableError, match="mkdir"):
        maia3.Maia3Adapter(path)
    assert not target.exists()


@pytest.mark.parametrize(
    "damage",
    [
        {"offset": 1},
        {"offset": -4},
        {"stride": (10**9, 1)},
        {"stride": (-8, 1)},
        {"stride": (0, 0), "size": (10**6, 10**6)},
        {"size": (4096,)},
    ],
)
def test_an_array_that_reaches_outside_its_data_is_refused(
    tmp_path: Path, damage: dict[str, object]
) -> None:
    path = write_model(tmp_path / "bad.pt", damage=damage)
    with pytest.raises(HumanModelUnavailableError):
        maia3.Maia3Adapter(path)


def test_a_compressed_file_is_refused(tmp_path: Path) -> None:
    path = write_model(tmp_path / "bad.pt", compression=zipfile.ZIP_DEFLATED)
    with pytest.raises(HumanModelUnavailableError, match="compressed"):
        maia3.Maia3Adapter(path)


def test_something_that_is_no_model_is_refused(tmp_path: Path) -> None:
    (tmp_path / "text.pt").write_text("hello")
    with pytest.raises(HumanModelUnavailableError, match="not a Maia-3 model"):
        maia3.Maia3Adapter(tmp_path / "text.pt")
    with pytest.raises(HumanModelUnavailableError, match="no model at"):
        maia3.Maia3Adapter(tmp_path / "missing.pt")


def test_the_weights_are_shared_and_a_replaced_file_is_read_again(tmp_path: Path) -> None:
    path = write_model(tmp_path / "maia3-tiny.pt")
    first = maia3.load_network(path)
    assert maia3.load_network(path) is first
    os.utime(path, (1, 1))
    assert maia3.load_network(path) is not first


# --- the answers -------------------------------------------------------------


def test_an_answer_has_the_shape_the_library_stores(maia: maia3.Maia3Adapter) -> None:
    policy = maia.policy_at(chess.Board(), [1500, 1900], multipv=5)
    assert list(policy) == ["1500", "1900"]
    for moves in policy.values():
        assert [move.rank for move in moves] == [1, 2, 3, 4, 5]
        shares = [move.probability for move in moves]
        assert shares == sorted(shares, reverse=True)
        for move in moves:
            assert move.win_permille + move.draw_permille + move.loss_permille == 1000
    stored = {level: [move.as_dict() for move in moves] for level, moves in policy.items()}
    assert pack(stored)[0] == PACKED


def test_many_positions_at_once_answer_as_one_by_one(maia: maia3.Maia3Adapter) -> None:
    boards = [played(*"e4 e5 Nf3 Nc6 Bb5 a6".split()[:count]) for count in range(7)]
    together = maia.policies(boards, [1500, 1900])
    alone = [maia.policy_at(board, [1500, 1900]) for board in boards]
    for one, other in zip(together, alone, strict=True):
        for level in ("1500", "1900"):
            for left, right in zip(one[level], other[level], strict=True):
                assert left.uci == right.uci
                assert left.probability == pytest.approx(right.probability, abs=2e-4)
                assert left.win_permille == pytest.approx(right.win_permille, abs=1)


def test_the_moves_before_the_position_count(maia: maia3.Maia3Adapter) -> None:
    with_moves = played("e4", "e5", "Nf3")
    bare = chess.Board(with_moves.fen())
    known = maia3._tokens(maia3._history(with_moves))
    assert known.shape == (64, 96)
    assert not np.array_equal(known, maia3._tokens(maia3._history(bare)))
    # Asking leaves the board as it was.
    maia.policy(with_moves)
    assert len(with_moves.move_stack) == 3


def test_only_the_last_eight_positions_are_read() -> None:
    long = played(*"Nf3 Nf6 Ng1 Ng8 Nc3 Nc6 Nb1 Nb8 e4 e5".split())
    assert len(maia3._history(long)) == 8


def test_black_sees_the_board_from_its_own_end(maia: maia3.Maia3Adapter) -> None:
    white = chess.Board("4k3/2p5/8/8/8/8/P7/4K3 w - - 0 1")
    moves = [(chess.Move.from_uci(m.uci), m.probability) for m in maia.policy(white, multipv=20)]
    mirrored = [(m.uci, m.probability) for m in maia.policy(white.mirror(), multipv=20)]
    turned = [
        (chess.Move(m.from_square ^ 56, m.to_square ^ 56, m.promotion).uci(), share)
        for m, share in moves
    ]
    assert sorted(turned) == sorted(mirrored)


def test_promotions_and_castling_have_places_of_their_own() -> None:
    board = chess.Board("4k3/P7/8/8/8/8/8/R3K2R w KQ - 0 1")
    places = [maia3._move_index(board, move) for move in board.legal_moves]
    assert len(set(places)) == len(places)
    assert max(places) < 64 * 64 + 256
    # Castling is the king's landing square, however chess960 spells it.
    ordinary = maia3._move_index(board, board.parse_san("O-O"))
    board.chess960 = True
    assert maia3._move_index(board, board.parse_san("O-O")) == ordinary


def test_a_finished_game_has_no_moves(maia: maia3.Maia3Adapter) -> None:
    mated = played("f3", "e5", "g4", "Qh4#")
    assert maia.policy_at(mated, [1500]) == {"1500": []}
    answers = maia.policies([mated, chess.Board()], [1500])
    assert answers[0] == {"1500": []} and answers[1]["1500"]


@pytest.mark.parametrize(
    ("fen", "move", "result", "score"),
    [
        ("7k/8/6K1/8/8/8/8/5Q2 w - - 0 1", "f1f7", (0, 1000, 0), 0.5),  # stalemate
        ("7k/8/6K1/8/8/8/8/5Q2 w - - 0 1", "f1f8", (1000, 0, 0), 1.0),  # mate
        ("5q2/8/8/8/8/6k1/8/7K b - - 0 1", "f8f1", (1000, 0, 0), 1.0),  # mate by Black
        ("8/8/8/8/3k4/8/1r6/K7 w - - 0 1", "a1b2", (0, 1000, 0), 0.5),  # bare kings
    ],
)
def test_a_move_that_ends_the_game_is_scored_by_the_rules(
    maia: maia3.Maia3Adapter, fen: str, move: str, result: tuple[int, int, int], score: float
) -> None:
    board = chess.Board(fen)
    for moves in maia.policy_at(board, [1500, 1900], multipv=99).values():
        assert len(moves) == board.legal_moves.count()
        found = next(entry for entry in moves if entry.uci == move)
        assert (found.win_permille, found.draw_permille, found.loss_permille) == result
        assert found.expected_score == score


def test_a_finished_move_does_not_shift_the_results_of_the_others(
    maia: maia3.Maia3Adapter,
) -> None:
    ending, start = chess.Board("7k/8/6K1/8/8/8/8/5Q2 w - - 0 1"), chess.Board()
    together = maia.policies([ending, start], [1500, 1900], multipv=99)
    alone = maia.policy_at(start, [1500, 1900], multipv=99)
    for level, moves in alone.items():
        for left, right in zip(together[1][level], moves, strict=True):
            assert left.uci == right.uci
            assert left.win_permille == pytest.approx(right.win_permille, abs=1)


def test_the_ratings_change_the_answer(model: Path) -> None:
    tokens = maia3._tokens(maia3._history(chess.Board()))
    asked = [(tokens, pair) for pair in ((1100, 1100), (2600, 2600), (1100, 2600))]
    weak, strong, uneven = maia3._run(maia3.load_network(model), asked, 0)
    assert not np.array_equal(weak, strong) and not np.array_equal(weak, uneven)


def test_a_closed_maia_says_so(maia: maia3.Maia3Adapter) -> None:
    maia.close()
    with pytest.raises(HumanModelUnavailableError):
        maia.policy(chess.Board())


# --- where it is used ---------------------------------------------------------


def test_a_weights_file_is_told_from_a_command() -> None:
    assert is_weights_path("/data/maia/maia3-5m.pt")
    assert is_weights_path("C:\\My engines\\MAIA3-5M.PT")
    assert not is_weights_path("maia3-uci --model /data/maia3-5m.pt")
    assert not is_weights_path("lc0 --weights=maia-1500.pb.gz")


def test_the_pool_and_the_probe_take_a_weights_file(model: Path) -> None:
    with build_adapter(EngineSpec.build(str(model), kind="maia")) as adapter:
        assert isinstance(adapter, maia3.Maia3Adapter)
    probed = engines.probe_engine(str(model), EngineKind.MAIA)
    assert probed.name == "Maia-3"
    assert [option.name for option in probed.options] == ["SelfElo", "OppoElo"]
    assert engines.binary_present(str(model))


def test_a_weights_file_is_not_a_search_engine(model: Path) -> None:
    with pytest.raises(engines.EngineProbeError, match="kind maia"):
        engines.probe_engine(str(model), EngineKind.UCI)


def test_any_other_path_is_still_a_process() -> None:
    with pytest.raises(HumanModelUnavailableError, match="could not start"):
        open_maia("/nowhere/lc0")
    assert MaiaAdapter is not None


def test_the_speed_test_answers_for_a_shape() -> None:
    assert maia3.seconds_per_question(TINY) > 0


def test_a_containers_processor_limit_counts(monkeypatch: pytest.MonkeyPatch) -> None:
    """`docker run --cpus 2` on a large host must not start a thread for every core of it."""

    def limited(text: str) -> int:
        monkeypatch.setattr(Path, "read_text", lambda _self: text)
        return maia3._cores()

    monkeypatch.setattr(maia3.os, "process_cpu_count", lambda: 18, raising=False)
    assert limited("200000 100000\n") == 2
    assert limited("50000 100000\n") == 1
    assert limited("max 100000\n") == 18


def test_timing_a_size_does_not_take_the_memory_of_the_model() -> None:
    """A server with 1 GB was killed for opening the table when it did."""
    network = maia3.blank_network(maia3.SHAPES["maia3-79m.pt"])
    held = {id(array): array.nbytes for array in network.weights.values()}
    assert sum(held.values()) < 60_000_000
