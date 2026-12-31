import { useEffect, useRef, type RefObject } from 'react'

/** Minimum horizontal finger travel (CSS pixels) for a swipe to step a move. */
export const SWIPE_MIN_PX = 48
/** Horizontal travel must clearly dominate vertical scroll to avoid firing while scrolling. */
const SWIPE_AXIS_RATIO = 1.5
/** Swipes are quick gestures; a slow drag-and-hold is not a move step. */
const SWIPE_MAX_MS = 700

interface SwipeSeeking {
  /** The ply the surface is standing on; `-1` for the starting position. */
  cursor: number
  /** Where a step lands when the surface has no stepper of its own. */
  onSeek: (cursor: number) => void
  /** The page's own stepper, which knows about branches; preferred where it is given. */
  onStep?: (delta: number) => void
  /**
   * When true, touches already claimed by a child listener (via `preventDefault()`, such as
   * chessground handling a piece drag or a tap while a piece is selected) are ignored so
   * playing a move on a touch screen never collides with stepping through moves.
   */
  interactiveBoard?: boolean
  /** Off, swipes are left alone (for example while Draw mode is active). On by default. */
  enabled?: boolean
}

const INTERACTIVE_CONTROL = 'button, a, input, textarea, select, [role="slider"]'

/**
 * Horizontal touch swipes over the board column step the game on phones, tablets, and touch
 * laptops: swipe left for the next move, swipe right for the previous move.
 *
 * Mirrors `useWheelStep`'s contract and ref-rebinding behavior so the board answers touch
 * swipes the same way it answers the wheel. Ignores multi-touch gestures, touches starting
 * inside controls, touches already claimed by chessground (`event.defaultPrevented`) when the
 * board accepts moves, and all touches when `enabled` is false (such as while drawing arrows
 * on a phone).
 */
export function useSwipeStep(ref: RefObject<HTMLElement | null>, seeking: SwipeSeeking): void {
  const live = useRef(seeking)
  useEffect(() => {
    live.current = seeking
  })

  const bound = useRef<{ node: HTMLElement; detach: () => void } | null>(null)

  useEffect(() => {
    const node = ref.current
    if (node === (bound.current?.node ?? null)) return
    bound.current?.detach()
    bound.current = null
    if (!node) return

    let start: { x: number; y: number; time: number } | null = null

    function onTouchStart(event: TouchEvent) {
      if (live.current.enabled === false || event.touches.length !== 1) {
        start = null
        return
      }
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest(INTERACTIVE_CONTROL)) {
        start = null
        return
      }
      // Chessground sets `pointer-events: none` on `<piece>` so the touch target is `cg-board`,
      // and calls `preventDefault()` on touches it claims (piece drags or active selections).
      if (live.current.interactiveBoard && event.defaultPrevented) {
        start = null
        return
      }
      const touch = event.touches[0]!
      start = { x: touch.clientX, y: touch.clientY, time: Date.now() }
    }

    function onTouchCancel() {
      start = null
    }

    function onTouchEnd(event: TouchEvent) {
      const origin = start
      start = null
      if (live.current.enabled === false || !origin || event.changedTouches.length !== 1) return
      const touch = event.changedTouches[0]!
      const dx = touch.clientX - origin.x
      const dy = touch.clientY - origin.y
      const elapsed = Date.now() - origin.time
      if (elapsed > SWIPE_MAX_MS) return
      if (Math.abs(dx) < SWIPE_MIN_PX) return
      if (Math.abs(dx) < Math.abs(dy) * SWIPE_AXIS_RATIO) return

      // Left swipe advances forward (+1), right swipe steps back (-1).
      const step = dx < 0 ? 1 : -1
      const { onStep, onSeek, cursor } = live.current
      if (onStep) onStep(step)
      else onSeek(cursor + step)
    }

    node.addEventListener('touchstart', onTouchStart, { passive: true })
    node.addEventListener('touchend', onTouchEnd, { passive: true })
    node.addEventListener('touchcancel', onTouchCancel, { passive: true })
    bound.current = {
      node,
      detach: () => {
        node.removeEventListener('touchstart', onTouchStart)
        node.removeEventListener('touchend', onTouchEnd)
        node.removeEventListener('touchcancel', onTouchCancel)
      },
    }
  })

  useEffect(
    () => () => {
      bound.current?.detach()
      bound.current = null
    },
    [],
  )
}
