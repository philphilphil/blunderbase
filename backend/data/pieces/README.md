# Chess pieces for the server-drawn board

The twelve pieces `backend/services/board_image.py` draws a link preview's board with, 240×240
PNG with transparency, named by colour and piece (`wK.png`, `bP.png`).

They are the "cburnett" set by Colin M. L. Burnett, the one the web app shows, rasterised
unchanged from the SVGs in `chessground.cburnett.css` of `@lichess-org/chessground` 10.1.1,
which is GPL-3.0-or-later. Blunderbase is AGPL-3.0-or-later, which section 13 of both
licences allows combining with it. To replace them, render each SVG of that file onto a square of
the same size, with a `viewBox` of `0 0 45 45`, and keep the names.
