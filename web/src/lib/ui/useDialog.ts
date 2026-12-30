/**
 * What every modal dialog does with the keyboard, whatever it looks like: Escape closes it, it
 * takes the focus when it opens, Tab stays inside, and the focus goes back when it closes.
 *
 * Left on the button behind the backdrop, Enter pressed that button again and Tab walked the
 * covered page. It is the dialog itself and not its first field that is focused, because a
 * phone would bring up its keyboard for a field nobody asked for; a dialog that knows better
 * says so with `autoFocus`.
 *
 * Put the ref on the `role="dialog"` element, with `tabIndex={-1}` so it can take the focus and
 * `outline-none`, since a ring around the whole dialog points at nothing.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'

const TAB_STOPS = 'a[href], button, input, select, textarea, [tabindex]'

/** The first and the last stop Tab has inside, in document order. */
function tabStops(node: HTMLElement): HTMLElement[] {
  const found = Array.from(node.querySelectorAll<HTMLElement>(TAB_STOPS)).filter(
    // `checkVisibility` is not in every DOM the tests run on; a file input hidden behind its
    // button is what it is for.
    (stop) => stop.tabIndex >= 0 && !stop.matches(':disabled') && (stop.checkVisibility?.() ?? true),
  )
  return found.length > 0 ? [found[0]!, found[found.length - 1]!] : []
}

/** Whether this is the dialog on top: one may open another, and only that one has the keys. */
function onTop(node: HTMLElement): boolean {
  const open = document.querySelectorAll('[aria-modal="true"]')
  return open[open.length - 1] === node
}

export function useDialog<T extends HTMLElement = HTMLDivElement>(
  onClose: () => void,
): RefObject<T | null> {
  const dialog = useRef<T>(null)

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const node = dialog.current
      if (!node || !onTop(node)) return
      if (event.key === 'Escape') return onClose()
      if (event.key !== 'Tab') return
      const active = document.activeElement
      const [first, last] = tabStops(node)
      const leaving = event.shiftKey ? active === first || active === node : active === last
      if (first && last && !leaving && node.contains(active)) return
      event.preventDefault()
      ;(event.shiftKey ? last : first)?.focus()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

  // Read while the first render runs: an `autoFocus` inside has taken the focus by the effect.
  const [opener] = useState(() => document.activeElement)
  useEffect(() => {
    const node = dialog.current
    if (!node?.contains(document.activeElement)) node?.focus({ preventScroll: true })
    return () => {
      // Only where closing left the focus nowhere: what the dialog did may have placed it.
      if (node?.isConnected || document.activeElement !== document.body) return
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    }
  }, [opener])

  return dialog
}
