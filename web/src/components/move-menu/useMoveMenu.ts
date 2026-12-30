import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

/** Where a menu asked for on a move goes, and what gets the focus back when it closes. */
export interface MenuAnchor {
  x: number
  /** `x` is where the menu ends and not where it starts: it hangs off a button at a line's end. */
  alignEnd?: boolean
  /** The top and the bottom of what the menu stands beside: the line the move is in. */
  top: number
  bottom: number
  trigger: HTMLElement
  /** Asked for with a mouse or a finger. From the keyboard the first entry takes the focus. */
  byPointer: boolean
}

/**
 * Under the whole line and not at the pointer, where the menu would cover the moves that it
 * strikes through to show what a removal takes. A move outside of a line stands for itself.
 */
function beside(trigger: HTMLElement): { top: number; bottom: number } {
  const { top, bottom } = (trigger.closest('[data-line]') ?? trigger).getBoundingClientRect()
  return { top, bottom }
}

/** The place for a menu opened with the `⋯` at the end of a move's line. */
export function anchorAtButton(event: MouseEvent<HTMLElement>): MenuAnchor {
  const trigger = event.currentTarget
  return {
    x: trigger.getBoundingClientRect().right,
    alignEnd: true,
    ...beside(trigger),
    trigger,
    // A click made with Enter or the space bar counts no presses.
    byPointer: event.detail > 0,
  }
}

/** How long a finger rests on a move before it means the menu: what the platforms use. */
const HOLD_MS = 500
/** How far it may drift meanwhile, in pixels, and still be resting. */
const DRIFT = 10

interface Press {
  timer: ReturnType<typeof setTimeout>
  x: number
  y: number
  /** This press has had its menu, so whatever else the browser makes of it is ignored. */
  opened: boolean
}

/**
 * Eats the click some browsers still send when the finger of a long press is lifted. It would
 * land on the move, or on whichever entry the menu has put under the finger. The next press
 * ends it, and a click from the keyboard (which counts no presses) is never one of these.
 */
function swallowClick(): void {
  const stop = () => {
    document.removeEventListener('click', eat, true)
    document.removeEventListener('pointerdown', stop, true)
  }
  const eat = (event: globalThis.MouseEvent) => {
    stop()
    if (event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
  }
  document.addEventListener('click', eat, true)
  document.addEventListener('pointerdown', stop, true)
}

/**
 * The three ways of asking for the menu of a move: a right-click, a long press, and the menu
 * key (or Shift+F10) on the focused move. Hands back the handlers for one move, by whatever
 * number its list knows it (its place in a line, its id in a tree), or null where there is no
 * menu to open, and then the browser keeps its own.
 *
 * The long press is timed here because iOS sends no `contextmenu` at all. Android and Windows
 * do, Android while the finger is down and Windows when it is lifted, so whichever of the two
 * comes first opens the menu and the other is ignored.
 */
export function useMoveMenu(open: ((move: number, anchor: MenuAnchor) => void) | undefined) {
  const press = useRef<Press | null>(null)
  const forget = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => forget, [])
  if (!open) return null

  return (move: number) => {
    const openHeld = (held: Press, trigger: HTMLElement) => {
      clearTimeout(held.timer)
      held.opened = true
      swallowClick()
      open(move, { x: held.x, ...beside(trigger), trigger, byPointer: true })
    }
    const release = () => {
      const held = press.current
      if (!held?.opened) forget()
      // Windows' own `contextmenu` is still to come.
      else held.timer = setTimeout(forget, HOLD_MS)
    }
    return {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        // A second finger is a pinch, not a press.
        const alone = press.current === null || press.current.opened
        forget()
        if (!alone || (event.pointerType !== 'touch' && event.pointerType !== 'pen')) return
        // A pen's side button sends a `contextmenu` of its own.
        if (event.button > 0) return
        const trigger = event.currentTarget
        const held: Press = {
          x: event.clientX,
          y: event.clientY,
          opened: false,
          timer: setTimeout(() => openHeld(held, trigger), HOLD_MS),
        }
        press.current = held
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const held = press.current
        if (!held || held.opened) return
        if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > DRIFT) forget()
      },
      onPointerUp: release,
      // Where the browser takes the finger for a scroll.
      onPointerCancel: release,
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        event.preventDefault()
        const held = press.current
        if (held?.opened) return
        const trigger = event.currentTarget
        if (held) {
          openHeld(held, trigger)
          return
        }
        // The menu key comes with no button, and with coordinates that are nothing or anything.
        const byPointer = event.button === 2 || event.ctrlKey
        const { clientX: x, clientY: y } = event
        const box = trigger.getBoundingClientRect()
        const onMove = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
        open(move, {
          x: byPointer && onMove ? x : box.left,
          ...beside(trigger),
          trigger,
          byPointer,
        })
      },
    }
  }
}
