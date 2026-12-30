/**
 * The menu on a move, wherever a move is: a variation in the game's move table and a row of the
 * correspondence tree ask the same kind of thing of it, so they share the panel, the place it
 * opens in and its keys, and each brings its own entries.
 *
 * It is drawn on the body rather than in the pane, because the panes scroll and clip, and it is
 * moved back in where it would leave the window.
 *
 * While it is open every key is the menu's. The pages listen on `window` for Escape, the arrows
 * and a letter for almost everything, so the keys are caught on the way down and not left to
 * bubble.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/utils'

import type { MenuAnchor } from './useMoveMenu'

/** What an open menu leaves between itself and the edge of the window, in pixels. */
const WINDOW_GAP = 8

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta'])

/** Everything that can be chosen: plain entries, and the toggles that share a line. */
const ENTRY = '[role^="menuitem"]:not(:disabled)'

/** The line an entry is on: a `role="group"` where several share one, else the entry itself. */
const lineOf = (entry: Element | null) => entry?.closest('[role="group"]') ?? entry

/** Closes the menu, gives the move its focus back and then does what was chosen. */
export type Choose = (run: () => void) => () => void

export function MoveMenu({
  anchor,
  label,
  testId,
  onClose,
  children,
}: {
  anchor: MenuAnchor
  /** What the menu is about, for a screen reader. */
  label: string
  testId?: string
  onClose: () => void
  /** The entries, which wrap what they do in `choose`. */
  children: (choose: Choose) => ReactNode
}) {
  const menu = useRef<HTMLDivElement>(null)

  const closeToMove = () => {
    onClose()
    // Without scrolling: the reader is looking at the move already.
    if (anchor.trigger.isConnected) anchor.trigger.focus({ preventScroll: true })
  }

  // Under the line, and over it where there is no room below. From its own size
  // and not its rect, which the opening animation is still scaling.
  useLayoutEffect(() => {
    const place = () => {
      const node = menu.current
      if (!node) return
      const right = window.innerWidth - node.offsetWidth - WINDOW_GAP
      const lowest = window.innerHeight - node.offsetHeight - WINDOW_GAP
      const left = anchor.alignEnd ? anchor.x - node.offsetWidth : anchor.x
      const top = anchor.bottom <= lowest ? anchor.bottom : anchor.top - node.offsetHeight
      node.style.left = `${Math.max(WINDOW_GAP, Math.min(left, right))}px`
      node.style.top = `${Math.max(WINDOW_GAP, Math.min(top, lowest))}px`
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])

  // Opened with the pointer, the menu itself takes the focus and no entry does: the first one
  // that can be chosen may be a removal, whose marks would then show before it is pointed at.
  useEffect(() => {
    const node = menu.current
    const first = node?.querySelector<HTMLElement>(ENTRY)
    ;(anchor.byPointer ? node : first)?.focus({ preventScroll: true })
  }, [anchor])

  useEffect(() => {
    const entries = () => [...(menu.current?.querySelectorAll<HTMLElement>(ENTRY) ?? [])]
    /** From line to line. Entries that share one count once, and its first takes the focus. */
    const walk = (to: (at: number, count: number) => number) => {
      const all = entries()
      const lines = [...new Set(all.map(lineOf))]
      const line = lines[to(lines.indexOf(lineOf(document.activeElement)), lines.length)]
      all.find((entry) => lineOf(entry) === line)?.focus()
    }
    /** Along the line the focus is on. */
    const step = (by: number) => {
      const line = entries().filter((entry) => lineOf(entry) === lineOf(document.activeElement))
      const at = line.findIndex((entry) => entry === document.activeElement)
      line[(at + by + line.length) % line.length]?.focus()
    }
    const key = (event: KeyboardEvent) => {
      if (MODIFIERS.has(event.key)) return
      // A command of the browser's or the app's, which goes on without the menu.
      if (event.metaKey || event.ctrlKey || event.altKey) {
        onClose()
        return
      }
      event.stopPropagation()
      switch (event.key) {
        case 'Escape':
          closeToMove()
          break
        case 'Tab':
          // On from the move, and not from the end of the page, where the menu is drawn.
          closeToMove()
          return
        case 'ArrowDown':
          walk((at, count) => (at + 1) % count)
          break
        case 'ArrowUp':
          walk((at, count) => (at <= 0 ? count : at) - 1)
          break
        case 'ArrowRight':
          step(1)
          break
        case 'ArrowLeft':
          step(-1)
          break
        case 'Home':
          walk(() => 0)
          break
        case 'End':
          walk((_at, count) => count - 1)
          break
        default:
          return
      }
      event.preventDefault()
    }
    const away = (event: Event) => {
      const target = event.target as Node
      if (menu.current?.contains(target)) return
      // The button that opened it closes it with its own click, which would otherwise find the
      // menu gone already and open it again.
      const { trigger } = anchor
      const onButton = trigger.getAttribute('aria-haspopup') === 'menu' && trigger.contains(target)
      if (event.type === 'pointerdown' && onButton) return
      onClose()
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', away, true)
    // The wheel scrolls the line away from under its menu, or walks the board.
    document.addEventListener('wheel', away, { capture: true, passive: true })
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('wheel', away, { capture: true })
    }
  })

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      data-testid={testId}
      onContextMenu={(event) => event.preventDefault()}
      className="bb-pop-in fixed top-0 left-0 z-50 w-56 rounded-md border border-edge-strong bg-panel p-1 shadow-[0_0.375rem_1.125rem_var(--bb-shadow)] outline-none select-none"
    >
      {children((run) => () => {
        closeToMove()
        run()
      })}
    </div>,
    document.body,
  )
}

/**
 * One entry, taller where it is a finger that chooses. It lifts to `raised` under the pointer
 * like every row; blue is a choice, never a hover. A disabled one keeps the pointer so its
 * title can say why.
 */
export function MoveMenuItem({
  children,
  disabled,
  danger,
  ...props
}: {
  children: ReactNode
  title?: string
  disabled?: boolean
  danger?: boolean
  onClick: () => void
  onPointerEnter?: () => void
  onPointerLeave?: () => void
  onFocus?: () => void
  onBlur?: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      {...props}
      className={cn(
        'w-full rounded-sm px-2 py-1 text-left text-data transition-colors focus-visible:outline-offset-[-0.125rem] pointer-coarse:py-2',
        disabled ? 'cursor-not-allowed text-faint-2' : 'text-body hover:bg-raised hover:text-ink',
        danger && !disabled && 'text-blunder hover:text-blunder',
      )}
    >
      {children}
    </button>
  )
}

/** The rule between the entries that change something and the one that takes something away. */
export function MoveMenuRule() {
  return <hr className="my-1 border-0 border-t border-line" />
}
