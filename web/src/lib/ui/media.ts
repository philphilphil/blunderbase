/**
 * A CSS media query as React state.
 *
 * Most of the responsive work in this app is done in CSS, with Tailwind's `max-md:`/`md:`
 * variants — that is cheaper, and it survives a resize without a render. This hook is for
 * the cases CSS cannot reach: a component that must not be *mounted* at all on the other
 * side of the breakpoint. `display: none` still runs effects, and a hidden
 * `ColumnSplitter` would install pointer capture and take the body's selection for a
 * boundary a phone has no way to drag.
 *
 * Guarded the way `theme.tsx` guards its own `matchMedia`: jsdom (and any renderer without
 * a window) has none, and a missing one reads as "does not match" rather than as a crash.
 */
import { useCallback, useSyncExternalStore } from 'react'

/**
 * Tailwind's `md` floor is 768px, so the phone layout is everything strictly under it.
 * Kept in pixels rather than `rem` because that is the unit Tailwind's own `md:` compiles
 * to — the app scales its root font (`lib/ui/scale.ts`), and a `rem` query would resolve
 * against the browser's root size instead and put the two breaks in different places.
 */
export const MOBILE_QUERY = '(max-width: 767.98px)'

/** Under Tailwind's `xl` floor, where the titlebar's own controls lose their words (`TopBar`). */
export const NARROW_QUERY = '(max-width: 1279.98px)'

/** Pressed with a finger: `pointer-coarse:` in CSS. An iPad with a mouse attached still is. */
export const TOUCH_QUERY = '(pointer: coarse)'

/** A phone, or a tablet held upright: one column (`stacked:` in index.css, the same query). */
export const STACKED_QUERY =
  '(max-width: 767.98px), (orientation: portrait) and (max-width: 1279.98px)'

/** So low (a phone on its side) that panes over one another would be two lines each. */
const LOW_QUERY = '(max-height: 619.98px)'

function matchesNow(query: string): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(query).matches
  )
}

/**
 * `true` while the query matches, kept current as the window is resized or rotated.
 *
 * Read through `useSyncExternalStore` rather than an effect that seeds state: the answer
 * is already there at the first render, so a phone never paints the desktop layout for a
 * frame before correcting itself.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {}
      }
      const list = window.matchMedia(query)
      // `addListener` is the pre-2019 spelling; the optional calls are for the stubs a
      // test environment supplies, which need not have either.
      list.addEventListener?.('change', onChange)
      return () => list.removeEventListener?.('change', onChange)
    },
    [query],
  )
  const snapshot = useCallback(() => matchesNow(query), [query])
  // Nothing here is server-rendered, but the server snapshot is what makes that a
  // decision rather than a crash waiting for the day something is.
  return useSyncExternalStore(subscribe, snapshot, () => false)
}

/** Below Tailwind's `md`: one scrolling column, no draggable furniture. */
export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_QUERY)
}

/** One column that scrolls as a whole, with no divider to drag. */
export function useIsStacked(): boolean {
  return useMediaQuery(STACKED_QUERY)
}

export type SinglePane = 'rows' | 'tabs' | 'under'

/**
 * How the panes of a board are arranged where there is room for one across, or null where there
 * is room for two. Null on a phone too, which has a layout of its own: a width measured before
 * the phone was turned upright is still in `room` there.
 *
 * It is the panes' own width that decides (`room`, from `useWidthStep`) and not the device: the
 * rail folded in or the divider dragged is the owner saying which one they want. `needs` is what
 * two panes ask for, in `rem`, more under a finger, where a strip has to be hit and not only
 * read. An unmeasured width is room enough.
 *
 * `rows` has the panes over one another beside the board, `tabs` all behind one strip of tabs
 * beside it, and `under` that strip below it.
 */
export function useSinglePane(
  room: number | null,
  needs: { mouse: number; touch: number },
): SinglePane | null {
  const stacked = useIsStacked()
  const mobile = useIsMobile()
  const touch = useMediaQuery(TOUCH_QUERY)
  const low = useMediaQuery(LOW_QUERY)
  if (mobile) return null
  if (stacked) return 'under'
  if (room === null || room >= (touch ? needs.touch : needs.mouse)) return null
  return low ? 'tabs' : 'rows'
}
