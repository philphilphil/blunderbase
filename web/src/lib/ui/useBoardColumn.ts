/**
 * How wide the board is on a board screen (`boardColumns.ts`), and the drag that changes it.
 *
 * One width for the Explorer and the Repertoire: they are walked alike and lead to each
 * other, so a board that changed size on the way would look like a mistake. The Board has
 * game review's columns and a width of its own (`screen`). Kept per browser, because it is
 * about this screen and not about the library.
 *
 * Nobody has to touch it. Until the divider is dragged the width is CSS's own answer, which
 * grows with the window; the hook only holds a width somebody chose. That width is a wish as
 * well: the column's own `min()` and its shrinking still apply, so a board made big on a
 * large screen fits the laptop without the wish being forgotten.
 */
import { useCallback, useRef, useState, type CSSProperties } from 'react'

import {
  BOARD_CHROME_REM,
  BOARD_DEFAULT_REM,
  BOARD_MIN_REM,
  BOARD_ROW_SPENT_REM,
} from './boardColumns'
import { rootPx } from './scale'

export const BOARD_WIDTH_KEY = 'blunderbase.boardColumnWidth'

export interface BoardScreen {
  /** Where the width is kept. */
  key: string
  /** What the window's height loses to everything but the board, less what the column's width
   *  has beside it, in rem. */
  chromeRem: number
  /** What the row gives to neither column, in rem. */
  spentRem: number
}

const SHARED: BoardScreen = {
  key: BOARD_WIDTH_KEY,
  chromeRem: BOARD_CHROME_REM,
  spentRem: BOARD_ROW_SPENT_REM,
}

function read(key: string): number | null {
  try {
    const width = Number(window.localStorage.getItem(key))
    // Missing, truncated or from another build: no width, and the default stands.
    return Number.isFinite(width) && width > 0 ? Math.max(width, BOARD_MIN_REM) : null
  } catch {
    return null
  }
}

function write(key: string, width: number | null): void {
  try {
    if (width === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, String(width))
  } catch {
    // Storage disabled or full: the width still holds until the page is left.
  }
}

/** `paneRem`: what the pane beside the board needs, the `basis-[…]` its page gives it. */
export function useBoardColumn(paneRem: number, screen: BoardScreen = SHARED) {
  const { key, chromeRem, spentRem } = screen
  const column = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState<number | null>(() => read(key))
  const latest = useRef(width)
  /** Deltas are measured from the drag's start, so passing a limit and coming back lines up. */
  const start = useRef(BOARD_DEFAULT_REM)

  /** The same limits the CSS has, so the pointer never runs ahead of a line that stopped. */
  const clamp = useCallback(
    (wanted: number) => {
      const root = rootPx()
      const row = column.current?.parentElement?.clientWidth ?? 0
      const beside =
        row > 0 ? row / root - spentRem - paneRem : Number.POSITIVE_INFINITY
      const tall = Math.max(BOARD_DEFAULT_REM, window.innerHeight / root - chromeRem)
      const most = Math.max(BOARD_MIN_REM, Math.min(beside, tall))
      return Math.round(Math.min(Math.max(wanted, BOARD_MIN_REM), most) * 1000) / 1000
    },
    [paneRem, chromeRem, spentRem],
  )

  const onResizeStart = useCallback(() => {
    // From what is drawn, not from what is remembered: the two differ on a small window.
    const drawn = column.current?.getBoundingClientRect().width ?? 0
    start.current = drawn > 0 ? drawn / rootPx() : (latest.current ?? BOARD_DEFAULT_REM)
  }, [])

  const onResize = useCallback(
    (deltaPx: number) => {
      latest.current = clamp(start.current + deltaPx / rootPx())
      setWidth(latest.current)
    },
    [clamp],
  )

  const onResizeEnd = useCallback(() => write(key, latest.current), [key])

  const onReset = useCallback(() => {
    latest.current = null
    setWidth(null)
    write(key, null)
  }, [key])

  return {
    column: {
      ref: column,
      style: width === null ? undefined : ({ '--board-column': `${width}rem` } as CSSProperties),
    },
    divider: { onResizeStart, onResize, onResizeEnd, onReset },
  }
}
