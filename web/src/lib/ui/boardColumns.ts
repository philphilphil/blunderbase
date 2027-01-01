/**
 * The two columns of a board screen, as the Explorer and the Repertoire share them: the
 * board with what belongs under it on the left, the table it is read beside on the right,
 * and a divider between them that the reader can drag (`useBoardColumn`).
 *
 * **The board grows with the window.** It used to stop at 28.75rem, which on a large screen
 * was a small board beside a lot of nothing. Untouched, it now takes the height the window
 * has once the bar, the line above it, the controls and the top of what stands under it are
 * paid for (18rem), up to half the row, and is never under the old size for want of height.
 *
 * **On a narrow window the board gives way, the table does not.** The board says the same at
 * 420px as at 550, while a table that is too narrow hides columns or squeezes the owner's
 * comments to nothing. So the board column hands over width until the right pane has the
 * basis its page asks for (`basis-[…]` beside `BESIDE_BOARD`, the width that page's table
 * needs); only then does the pane get narrower too. Below 20rem a board is no longer
 * comfortable to play on, so that is the floor, or half the row where the window is
 * narrower still.
 *
 * A width somebody dragged arrives as `--board-column` and replaces the first rule only. It
 * may go up to what leaves the controls under the board in the window (14rem).
 *
 * The columns scroll separately, so what stands under the board stays reachable on a short
 * window. On a phone, and on a tablet held upright, they are one column in the page's own
 * scroll (`stacked:`), there is no divider, and the board is as wide as the page, or on the
 * tablet as wide as leaves the top of the table in the window.
 */

// The numbers in the classes below, for the drag that has to stop where they do.
export const BOARD_MIN_REM = 20
export const BOARD_DEFAULT_REM = 28.75
export const BOARD_CHROME_REM = 14
/** The row's padding and the divider: what neither column gets. */
export const BOARD_ROW_SPENT_REM = 3.5625

/** The row that holds the two columns; the divider's own padding is the gap. */
export const BOARD_ROW =
  'flex min-h-0 flex-1 overflow-hidden px-5 py-[1.125rem] stacked:flex-col stacked:gap-3 stacked:overflow-y-auto max-md:px-3 max-md:py-3'

export const BOARD_COLUMN =
  'flex min-h-0 min-w-[min(20rem,50%)] shrink-[999] grow-0 basis-[min(var(--board-column,max(28.75rem,min(50%,100dvh-18rem))),max(28.75rem,100dvh-14rem))] flex-col gap-3.5 overflow-y-auto *:flex-none stacked:w-full stacked:min-w-0 stacked:flex-none stacked:overflow-visible md:stacked:mx-auto md:stacked:max-w-[calc(100dvh-22rem)]'

/** `ColumnSplitter` between the two. */
export const BOARD_DIVIDER = 'px-[0.5rem]'

/** The pane beside it; the page adds the basis its table needs. */
export const BESIDE_BOARD =
  'flex min-w-0 grow flex-col gap-3.5 overflow-y-auto stacked:flex-none stacked:overflow-visible'
