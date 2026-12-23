"""A position as a picture: the one board the server draws instead of the browser.

A chat app building a link preview fetches an image and runs no script, so the board it
shows has to arrive as one. Everything else in Blunderbase draws its board with chessground;
this copies its look — the same piece set, rasterised into `backend/data/pieces/` (the
README there says from where), on the same two square colours — and nothing of its
behaviour.

Nothing here knows about notes or the database: a piece placement goes in, PNG bytes come
out. Drawing takes some tens of milliseconds of CPU, so call it from a worker thread — a
`def` handler is in one — and the last few pictures are kept, because a preview is fetched
by several machines within seconds of the link being sent.
"""

from __future__ import annotations

import io
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:  # pragma: no cover - typing only
    from PIL import Image

PIECES_DIR = Path(__file__).resolve().parents[1] / "data" / "pieces"

# `--bb-board-light`, `--bb-board-dark` and `--bb-void` of the dark theme, which is the
# default one (`web/src/index.css`).
LIGHT_SQUARE = "#a9b2b8"
DARK_SQUARE = "#616d75"
GROUND = "#1d1e1f"

BOARD_SQUARE = 120
BOARD_SIZE = 8 * BOARD_SQUARE
# The size every chat app crops nothing off: 1.91:1. The board stands in the middle with a
# margin, because some of them cut the corners round.
CARD_SIZE = (1200, 630)
CARD_SQUARE = 72

# Pictures kept, each around fifty kilobytes. Enough for the handful of links that are
# being opened at any one time, and a bound on what a stranger can make the process hold.
CACHED_IMAGES = 32


@lru_cache(maxsize=CACHED_IMAGES)
def board_png(placement: str, *, flipped: bool = False) -> bytes:
    """The board on its own, `BOARD_SIZE` square, Black at the bottom when `flipped`.

    `placement` is the first field of a FEN. `ValueError` on one that is not a board.
    """
    return _png(_board(placement, flipped, BOARD_SQUARE))


@lru_cache(maxsize=CACHED_IMAGES)
def card_png(placement: str, *, flipped: bool = False) -> bytes:
    """The same board centred on a `CARD_SIZE` ground: what a link preview shows."""
    from PIL import Image

    board = _board(placement, flipped, CARD_SQUARE)
    card = Image.new("RGB", CARD_SIZE, GROUND)
    card.paste(board, ((card.width - board.width) // 2, (card.height - board.height) // 2))
    return _png(card)


def _board(placement: str, flipped: bool, square: int) -> Image.Image:
    # Imported here rather than at the top, both of them: this module is loaded with the
    # app, and an installation that never shares a note should not pay for either.
    import chess
    from PIL import Image, ImageDraw

    pieces = chess.BaseBoard(placement).piece_map()
    image = Image.new("RGB", (8 * square, 8 * square), LIGHT_SQUARE)
    draw = ImageDraw.Draw(image)
    for index in chess.SQUARES:
        file, rank = chess.square_file(index), chess.square_rank(index)
        left = (7 - file if flipped else file) * square
        top = (rank if flipped else 7 - rank) * square
        if (file + rank) % 2 == 0:
            draw.rectangle((left, top, left + square - 1, top + square - 1), fill=DARK_SQUARE)
        piece = pieces.get(index)
        if piece is not None:
            drawn = _piece(piece.symbol(), square)
            image.paste(drawn, (left, top), drawn)
    return image


# Both colours of six pieces, at the two sizes a square is drawn in.
@lru_cache(maxsize=24)
def _piece(symbol: str, square: int) -> Image.Image:
    from PIL import Image

    name = f"{'w' if symbol.isupper() else 'b'}{symbol.upper()}.png"
    with Image.open(PIECES_DIR / name) as source:
        return source.convert("RGBA").resize((square, square), Image.Resampling.LANCZOS)


def _png(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()
