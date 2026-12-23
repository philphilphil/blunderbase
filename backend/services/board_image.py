"""A position as a picture: the one board the server draws instead of the browser.

A chat app building a link preview fetches an image and runs no script, so the board it
shows has to arrive as one. Everything else in Blunderbase draws its board with chessground;
this copies its look (the same piece set on the same two square colours) and nothing of its
behaviour.

**There is no image library behind it.** A board is sixty-four squares out of twenty-six
different ones, so drawing it is laying ready-made tiles side by side: the pieces come
already on their square in `backend/data/pieces/tiles.png` (the README there says from
where), and a PNG is a header and compressed rows of pixels, which the standard library
writes. A dependency with a steady run of security fixes would be a lot to carry for that.

Nothing here knows about notes or the database: a piece placement goes in, PNG bytes come
out. Drawing takes some milliseconds of CPU, so call it from a worker thread (a `def`
handler is in one), and the last few pictures are kept, because a preview is fetched by
several machines within seconds of the link being sent.
"""

from __future__ import annotations

import struct
import zlib
from functools import lru_cache
from pathlib import Path

import chess

TILES = Path(__file__).resolve().parents[1] / "data" / "pieces" / "tiles.png"
# The sheet's columns; its rows are the light square and the dark one.
TILE_ORDER = "KQRBNPkqrbnp"

# `--bb-board-light`, `--bb-board-dark` and `--bb-void` of the dark theme, which is the
# default one (`web/src/index.css`). The first two are also what the tiles stand on.
LIGHT_SQUARE = bytes.fromhex("a9b2b8")
DARK_SQUARE = bytes.fromhex("616d75")
GROUND = bytes.fromhex("1d1e1f")

SQUARE = 72
BOARD_SIZE = 8 * SQUARE
# The size every chat app crops nothing off: 1.91:1. The board stands in the middle with a
# margin, because some of them cut the corners round.
CARD_SIZE = (1200, 630)

# Pictures kept, each a few tens of kilobytes. Enough for the handful of links that are
# being opened at any one time, and a bound on what a stranger can make the process hold.
CACHED_IMAGES = 32

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
# Bit depth 8, colour type 2 (RGB), and the only compression, filter and interlace methods
# this module reads or writes.
PNG_FORMAT = bytes((8, 2, 0, 0, 0))
RGB = 3


@lru_cache(maxsize=CACHED_IMAGES)
def board_png(placement: str, *, flipped: bool = False) -> bytes:
    """The board on its own, `BOARD_SIZE` square, Black at the bottom when `flipped`.

    `placement` is the first field of a FEN. `ValueError` on one that is not a board.
    """
    return _png(BOARD_SIZE, BOARD_SIZE, _board(placement, flipped))


@lru_cache(maxsize=CACHED_IMAGES)
def card_png(placement: str, *, flipped: bool = False) -> bytes:
    """The same board centred on a `CARD_SIZE` ground: what a link preview shows."""
    width, height = CARD_SIZE
    side = GROUND * ((width - BOARD_SIZE) // 2)
    margin = [GROUND * width] * ((height - BOARD_SIZE) // 2)
    board = [side + row + side for row in _board(placement, flipped)]
    return _png(width, height, [*margin, *board, *margin])


def _board(placement: str, flipped: bool) -> list[bytes]:
    """The board as rows of RGB pixels, top to bottom."""
    pieces = chess.BaseBoard(placement).piece_map()
    tiles = _tiles()
    # As the picture reads: the eighth rank first and the a-file first, or both reversed.
    ranks = range(8) if flipped else range(7, -1, -1)
    files = range(7, -1, -1) if flipped else range(8)
    rows: list[bytes] = []
    for rank in ranks:
        squares = []
        for file in files:
            piece = pieces.get(chess.square(file, rank))
            dark = (file + rank) % 2 == 0
            squares.append(tiles[piece.symbol() if piece is not None else "", dark])
        rows.extend(b"".join(slices) for slices in zip(*squares, strict=True))
    return rows


@lru_cache(maxsize=1)
def _tiles() -> dict[tuple[str, bool], list[bytes]]:
    """Every square a board can have, by piece symbol ("" for none) and whether it is dark."""
    sheet = _read_rows(TILES.read_bytes(), len(TILE_ORDER) * SQUARE, 2 * SQUARE)
    tiles = {
        ("", False): [LIGHT_SQUARE * SQUARE] * SQUARE,
        ("", True): [DARK_SQUARE * SQUARE] * SQUARE,
    }
    width = SQUARE * RGB
    for column, symbol in enumerate(TILE_ORDER):
        for dark in (False, True):
            top = SQUARE if dark else 0
            tiles[symbol, dark] = [
                row[column * width : (column + 1) * width] for row in sheet[top : top + SQUARE]
            ]
    return tiles


def _png(width: int, height: int, rows: list[bytes]) -> bytes:
    # The zero before each row is its filter type: none.
    pixels = zlib.compress(b"".join(b"\0" + row for row in rows))
    header = struct.pack(">II", width, height) + PNG_FORMAT
    return PNG_SIGNATURE + b"".join(
        struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        for kind, data in ((b"IHDR", header), (b"IDAT", pixels), (b"IEND", b""))
    )


def _read_rows(png: bytes, width: int, height: int) -> list[bytes]:
    """The rows of a PNG shaped like the ones `_png` writes, which `tiles.png` is.

    Only ever our own file, so anything else about it is a mistake in the build and is said
    out loud instead of being drawn.
    """
    header, pixels, at = b"", b"", len(PNG_SIGNATURE)
    while at < len(png):
        (length,) = struct.unpack_from(">I", png, at)
        kind, data = png[at + 4 : at + 8], png[at + 8 : at + 8 + length]
        if kind == b"IHDR":
            header = data
        elif kind == b"IDAT":
            pixels += data
        at += length + 12
    stride = 1 + width * RGB
    raw = zlib.decompress(pixels)
    if (
        header != struct.pack(">II", width, height) + PNG_FORMAT
        or len(raw) != stride * height
        or any(raw[::stride])
    ):
        raise ValueError(f"{TILES.name} is not an unfiltered {width}x{height} RGB PNG")
    return [raw[start + 1 : start + stride] for start in range(0, len(raw), stride)]
