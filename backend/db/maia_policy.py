"""Maia's predictions for one position, packed into a few bytes.

`MoveEval.maia_policy` holds five moves at every configured level for every analysed ply.
As JSON that was about 1.5 KB a ply and more than half of a library's file, most of it key
names and figures that follow from others. Packed it is about a tenth of that.

This module is the only place that knows the bytes. The column type hands out and takes the
dicts `PolicyMove.as_dict` makes, so the services, the API, MCP and the runners never see
them:

    {"1500": [{"uci": "e2e4", "san": "e4", "rank": 1, "p": 0.31,
               "expected_score": 0.52, "wdl": [507, 28, 465]}, ...], ...}

The first byte names the format.

- `PACKED`: per level its rating (2 bytes) and number of moves (1), then 9 bytes a move —
  the move itself in 3, and probability in 1/10,000, wins and draws in permille in 2 each.
  The rank is the order, the losses are what is left of 1,000, and the expected score follows
  from the three. The 3 bytes hold what SAN needs beyond the UCI move (which piece, whether
  it takes, checks, and has to be told apart from another), so reading needs no board.
- `PLAIN`: the JSON as it was. `pack` unpacks what it packed and compares, and anything that
  does not come back exactly — an engine with finer probabilities, a move with a key this
  module does not know — is kept this way instead of being rounded into shape.
"""

from __future__ import annotations

import json
import re
import struct
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from sqlalchemy.engine import Dialect
from sqlalchemy.types import UserDefinedType

PACKED = 1
PLAIN = 0

_LEVEL = struct.Struct("<HB")
_FIGURES = struct.Struct("<HHH")
_MOVE_BYTES = 3
_ENTRY_BYTES = _MOVE_BYTES + _FIGURES.size
# A figure the engine did not give. Out of reach of both a probability and a permille.
_ABSENT = 0xFFFF
_P_SCALE = 10_000
_WDL_TOTAL = 1000

_SAN = re.compile(
    r"(?P<piece>[NBRQK]?)(?P<file>[a-h]?)(?P<rank>[1-8]?)(?P<takes>x?)"
    r"[a-h][1-8](?:=[NBRQ])?(?P<check>[+#]?)"
)
_SQUARES = tuple(f"{file}{rank}" for rank in "12345678" for file in "abcdefgh")
_SQUARE_INDEX = {name: index for index, name in enumerate(_SQUARES)}
_PIECES = ("", "N", "B", "R", "Q", "K", "O-O", "O-O-O")
_CASTLES = {"O-O": 6, "O-O-O": 7}
_PROMOTIONS = ("", "n", "b", "r", "q")
_CHECKS = ("", "+", "#")

type Policy = Mapping[str, Sequence[Mapping[str, Any]]]


class _Unpackable(ValueError):
    """The policy holds something the packed format has no place for."""


def pack(policy: Policy) -> bytes:
    """The bytes `unpack` turns back into exactly this policy."""
    try:
        packed = _pack(policy)
        if unpack(packed) == policy:
            return packed
    except (_Unpackable, AttributeError, LookupError, TypeError, ValueError, struct.error):
        pass
    plain = json.dumps(policy, separators=(",", ":"), ensure_ascii=False)
    return bytes([PLAIN]) + plain.encode()


def unpack(raw: bytes) -> dict[str, Any]:
    if raw[0] == PLAIN:
        return json.loads(raw[1:])
    if raw[0] != PACKED:
        raise ValueError(f"unknown Maia policy format {raw[0]}")
    policy: dict[str, Any] = {}
    at = 1
    while at < len(raw):
        level, count = _LEVEL.unpack_from(raw, at)
        at += _LEVEL.size
        moves = []
        for rank in range(1, count + 1):
            moves.append(_unpack_move(raw, at, rank))
            at += _ENTRY_BYTES
        policy[str(level)] = moves
    return policy


def _pack(policy: Policy) -> bytes:
    out = bytearray([PACKED])
    for level, moves in policy.items():
        out += _LEVEL.pack(int(level), len(moves))
        for move in moves:
            out += _pack_move(move["uci"], move["san"]).to_bytes(_MOVE_BYTES, "little")
            p, wdl = move.get("p"), move.get("wdl")
            wins, draws = (_ABSENT, 0) if wdl is None else (wdl[0], wdl[1])
            out += _FIGURES.pack(_ABSENT if p is None else round(p * _P_SCALE), wins, draws)
    return bytes(out)


def _pack_move(uci: str, san: str) -> int:
    """From and to 6 bits each, promotion 3, piece or castling 3, file, rank, takes, check 2."""
    castle = _CASTLES.get(san.rstrip("+#"))
    if castle is not None:
        piece, file, rank, takes, check = castle, 0, 0, 0, san.lstrip("O-")
    else:
        parts = _SAN.fullmatch(san)
        if parts is None:
            raise _Unpackable(san)
        piece = _PIECES.index(parts["piece"])
        file, rank, takes = (int(bool(parts[name])) for name in ("file", "rank", "takes"))
        check = parts["check"]
    return (
        _SQUARE_INDEX[uci[:2]]
        | _SQUARE_INDEX[uci[2:4]] << 6
        | _PROMOTIONS.index(uci[4:]) << 12
        | piece << 15
        | file << 18
        | rank << 19
        | takes << 20
        | _CHECKS.index(check) << 21
    )


def _unpack_move(raw: bytes, at: int, rank: int) -> dict[str, Any]:
    bits = int.from_bytes(raw[at : at + _MOVE_BYTES], "little")
    p, wins, draws = _FIGURES.unpack_from(raw, at + _MOVE_BYTES)
    start, end = _SQUARES[bits & 63], _SQUARES[bits >> 6 & 63]
    promotion = _PROMOTIONS[bits >> 12 & 7]
    piece = _PIECES[bits >> 15 & 7]
    san = piece
    if piece not in _CASTLES:
        if bits >> 18 & 1:
            san += start[0]
        if bits >> 19 & 1:
            san += start[1]
        if bits >> 20 & 1:
            san += "x"
        san += end
        if promotion:
            san += f"={promotion.upper()}"
    move: dict[str, Any] = {
        "uci": start + end + promotion,
        "san": san + _CHECKS[bits >> 21 & 3],
        "rank": rank,
    }
    if p != _ABSENT:
        move["p"] = p / _P_SCALE
    if wins != _ABSENT:
        # Rounded as `adapters.maia._wdl` rounds it.
        move["expected_score"] = round((wins + draws / 2) / _WDL_TOTAL, 4)
        move["wdl"] = [wins, draws, _WDL_TOTAL - wins - draws]
    return move


class MaiaPolicy(UserDefinedType[dict[str, Any]]):
    """A policy as a dict in Python and as `pack`ed bytes in the database. None is SQL NULL.

    The column is still declared `JSON`, as 0001 made it. SQLite keeps bytes as bytes under
    any declared type, and changing the word would copy the largest table of the library.
    """

    cache_ok = True
    hashable = False

    def get_col_spec(self, **_: Any) -> str:
        return "JSON"

    def bind_processor(self, dialect: Dialect) -> Callable[[Any], bytes | None]:
        return lambda policy: None if policy is None else pack(policy)

    def result_processor(
        self, dialect: Dialect, coltype: object
    ) -> Callable[[Any], dict[str, Any] | None]:
        return lambda raw: None if raw is None else unpack(raw)
