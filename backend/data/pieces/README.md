# Chess pieces for the server-drawn board

`tiles.png` is what `backend/services/board_image.py` lays a link preview's board out of: the
twelve pieces in the order `KQRBNPkqrbnp`, once on a light square and under that once on a
dark one, 72×72 pixels each. The square colours are part of the picture, so a change of the
board's colours in `board_image.py` needs a new sheet.

The file is read by a few lines there rather than by an image library, so it has to stay an
8-bit RGB PNG, not interlaced, with filter type 0 on every row. Most tools write other
filters by default; the reader refuses such a file rather than drawing it wrong.

They are the "cburnett" set by Colin M. L. Burnett, the one the web app shows, rasterised
unchanged from the SVGs in `chessground.cburnett.css` of `@lichess-org/chessground` 10.1.1,
which is GPL-3.0-or-later. Blunderbase is AGPL-3.0-or-later, which section 13 of both
licences allows combining with it.
