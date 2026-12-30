/**
 * The two columns of a board screen, as the Explorer and the Repertoire share them: the
 * board with what belongs under it on the left, the table it is read beside on the right.
 *
 * **The board gives way, the table does not.** The board says the same at 420px as at 550,
 * while a table that is too narrow hides columns or squeezes the owner's comments to
 * nothing. So the board column starts at its full 31.25rem and hands over width until the
 * right pane has the basis its page asks for (`basis-[…]` beside `BESIDE_BOARD`, the width
 * that page's table needs); only then does the pane get narrower too. Below 20rem a board
 * is no longer comfortable to play on, so that is the floor, or half the row where the
 * window is narrower still. A wide window changes nothing: the board stops at 28.75rem and
 * the pane takes the rest.
 *
 * The columns scroll separately, so what stands under the board stays reachable on a short
 * window. Below `md` they are one column in the page's own scroll, and the board is as wide
 * as the phone.
 */
export const BOARD_COLUMN =
  'flex min-h-0 min-w-[min(20rem,50%)] shrink-[999] grow-0 basis-[31.25rem] flex-col gap-3.5 overflow-y-auto *:flex-none max-md:w-full max-md:min-w-0 max-md:flex-none max-md:overflow-visible'

/** The board inside `BOARD_COLUMN`. */
export const BOARD_FACE = 'w-full max-w-[28.75rem] max-md:max-w-none'

/** The pane beside it; the page adds the basis its table needs. */
export const BESIDE_BOARD =
  'flex min-w-0 grow flex-col gap-3.5 overflow-y-auto max-md:flex-none max-md:overflow-visible'
