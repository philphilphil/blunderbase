"""What kind of mistake a mistake was: read off the lines a finished run already stored.

A pure function of one move — its board, two engine lines and a few numbers — with no
Session and no engine. `services.stats` fetches those for the moves worth asking about and
folds the answer; nothing about a run, its evals or the runner protocol knows a kind exists.

The question is mostly one of material, counted from the mover's side. Two lines answer it:
the *refutation* (the engine's best play from the position the move led to) and the *best
line* (its best play instead of the move). Where each of them settles, set against what was
on the board before, says whether something was lost, how soon, and whether there was
something to be won.
"""

from __future__ import annotations

from collections.abc import Sequence

import chess

from backend.db.enums import ErrorKind

# How deep into a line its balance is read. Six half-moves is three of each side's: long
# enough for a fork to be cashed in, short enough that the tail of an engine line — which
# nobody would have played — does not decide what the mistake was.
SETTLE_PLIES = 6
# A minor piece, or as much as one: less than this is a pawn or two, which is a worse
# position rather than a lost piece.
PIECE_LOSS = 3
# How much of a loss the move itself has to be to blame for. Less, and the piece was going
# whatever was played.
AVOIDABLE_LOSS = 2
# A position at least this good is a lead, and a mistake in it is a chance missed even where
# no single piece says so. How bad the position is afterwards does not matter: a win thrown
# away completely is no less of a missed one than a win that became a draw.
WINNING = 75.0
# Below this the mover is the worse side, so a mate on the board is the other side's.
EVEN = 50.0

_PIECE_VALUES = (
    (chess.PAWN, 1),
    (chess.KNIGHT, 3),
    (chess.BISHOP, 3),
    (chess.ROOK, 5),
    (chess.QUEEN, 9),
)


def classify(
    *,
    fen: str | None,
    move_uci: str | None,
    previous_fens: Sequence[str | None] = (),
    refutation: Sequence[str] | None = None,
    best_line: Sequence[str] | None = None,
    eval_before_mate: int | None = None,
    eval_after_mate: int | None = None,
    win_before: float | None = None,
    win_after: float | None = None,
) -> ErrorKind | None:
    """The kind of a move already judged a mistake or a blunder; None when it cannot be read.

    `fen` is the position the move was played in and `previous_fens` the ones before it, the
    latest first: the board before the opponent's last move, then before the mover's own, and
    so on for as far as the caller has them. `refutation` starts after the move, `best_line`
    before it, both in UCI. Every number is the mover's. The first rule that matches names
    the kind:

    1. The move walked into a forced mate: `hung` for mate in one, `tactic` for a longer one.
    2. There is no refutation to read (the game's last move): no kind.
    3. A piece is lost that the best line would have kept: `hung` when it is gone at once
       and stays gone, `tactic` when it falls later.
    4. The best line won material, or a mate, or the position was winning: `missed`.
    5. Anything else is `positional`.

    Loss comes before chance, so a move that hung a piece and missed a win is `hung`: that
    keeps the number of hung pieces whole.

    Loss is measured from the better of the board before the move and the board before the
    opponent's last one. Without the second, failing to take back would read as losing
    nothing: the piece was already off the board when the move was played. Where that last
    move only answered a capture of the mover's, the trade is measured from its start.

    Never raises for what it is given. A line stops at the first move that cannot be played,
    and a board that cannot be set up has no kind.
    """
    if eval_after_mate is not None and win_after is not None and win_after < EVEN:
        return ErrorKind.HUNG if abs(eval_after_mate) <= 1 else ErrorKind.TACTIC

    board = _board(fen)
    if board is None or not refutation:
        return None
    mover = board.turn
    before = _balance(board, mover)
    after = board.copy(stack=False)
    if not _push(after, move_uci):
        return None
    lost = _walk(after, refutation, mover)
    if not lost:
        # A line whose first move is not playable here says no more than a missing one.
        return None

    base = max(before, _balance_to_keep(previous_fens, before, mover))
    settled = lost[-1]
    # An empty best line leaves the balance where it started.
    best = (_walk(board, best_line or (), mover) or [before])[-1]

    if base - settled >= PIECE_LOSS and best - settled >= AVOIDABLE_LOSS:
        return ErrorKind.HUNG if _gone_at_once(lost, base) else ErrorKind.TACTIC
    if (
        best - settled >= PIECE_LOSS
        or (eval_before_mate is not None and eval_before_mate > 0)
        or (win_before is not None and win_before >= WINNING)
    ):
        return ErrorKind.MISSED
    return ErrorKind.POSITIONAL


def _balance_to_keep(
    previous_fens: Sequence[str | None], before: int, mover: chess.Color
) -> int:
    """What the mover had before the opponent's last move, less what they were about to repay.

    Halfway through a trade the side that took first is a piece up, and that piece was never
    theirs to lose: a finished trade would read as a piece hung on the next mistake. So the
    captures are followed back to the board they started from, a move that took nothing
    being where they stop, and the lower of the two balances counts.
    """
    balances = [before]
    for fen in previous_fens:
        board = _board(fen)
        if board is None:
            break
        balance = _balance(board, mover)
        if balance == balances[-1]:
            break
        balances.append(balance)
    return before if len(balances) == 1 else min(balances[1], balances[-1])


def _gone_at_once(balances: Sequence[int], base: int) -> bool:
    """Whether the loss is on the board from the first reply to the sixth ply.

    Staying lost is what tells a hung piece from an exchange: a recapture brings the balance
    back, however far down it was for a moment. The first reply is the only ply it can start
    on and be "at once": the second is the mover's own move, which never costs them material.
    """
    return all(base - balance >= PIECE_LOSS for balance in balances[:SETTLE_PLIES])


def _walk(board: chess.Board, line: Sequence[str], mover: chess.Color) -> list[int]:
    """The balance after each ply of a line, up to where it settles. Plays on `board`.

    It settles `SETTLE_PLIES` in, or later if that is the middle of something: the walk goes
    on while the last move was a capture, a promotion or a check, so that a line cut between
    a capture and the recapture is not read as a piece won. The last entry is the answer.
    """
    balances: list[int] = []
    balance = _balance(board, mover)
    for uci in line:
        move = _parse(board, uci)
        if move is None:
            break
        forcing = board.is_capture(move) or move.promotion is not None
        board.push(move)
        if forcing:
            balance = _balance(board, mover)
        balances.append(balance)
        if len(balances) >= SETTLE_PLIES and not forcing and not board.is_check():
            break
    return balances


def _balance(board: chess.Board, color: chess.Color) -> int:
    """Material on the board, `color`'s minus the other side's, in pawns."""
    return sum(
        value
        * (
            board.pieces_mask(piece, color).bit_count()
            - board.pieces_mask(piece, not color).bit_count()
        )
        for piece, value in _PIECE_VALUES
    )


def _board(fen: str | None) -> chess.Board | None:
    """The position, castling read either way it is spelled; None when it is not one."""
    if not fen:
        return None
    board = chess.Board(None, chess960=True)
    try:
        board.set_fen(fen)
    except ValueError:
        return None
    return board


def _push(board: chess.Board, uci: str | None) -> bool:
    move = _parse(board, uci)
    if move is None:
        return False
    board.push(move)
    return True


def _parse(board: chess.Board, uci: str | None) -> chess.Move | None:
    """A legal move, or None. `parse_uci` lets the null move through, which is not one."""
    try:
        return board.parse_uci(str(uci)) or None
    except ValueError:
        return None
