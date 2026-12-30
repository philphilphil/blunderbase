/**
 * What can be done to a variation from one of its moves: pin it that far, cut off what comes
 * after, or take the whole line away (#76).
 *
 * It looks like the correspondence tree's menu, which asks the same kind of thing of a move.
 * It is drawn on the body rather than in the pane, because the move table scrolls and clips,
 * and it is moved back in where it would leave the window.
 *
 * The clicked move stays, as in ChessBase and unlike on Lichess, where "delete from here" takes
 * it as well. Since a reader may expect either, the entries that remove say so before they are
 * chosen: pointing at one (or reaching it with the arrow keys) strikes through the moves that
 * would go (`onPreview`), which is Lichess's idea.
 *
 * The Board opens it on its own moves too, without the pin: there is no game there to keep a
 * line with.
 *
 * While it is open every key is the menu's. The page listens on `window` for Escape ("Back to
 * game"), the arrows and a letter for almost everything, so the keys are caught on the way down
 * and not left to bubble.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/utils'

import type { MenuAnchor } from '../useMoveMenu'

/** Which moves an entry would take away: those after the clicked one, or the whole line. */
export type Removal = 'after' | 'line'

/** What an open menu leaves between itself and the edge of the window, in pixels. */
const WINDOW_GAP = 8

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta'])

export function VariationMenu({
  anchor,
  pinned = false,
  last,
  onPin,
  onRemove,
  onPreview,
  onClose,
}: {
  anchor: MenuAnchor
  /** The line is already kept as far as this move, or further. */
  pinned?: boolean
  /** Nothing comes after this move. */
  last: boolean
  /** Without it the menu has no such entry. */
  onPin?: () => void
  onRemove: (removal: Removal) => void
  /** The removal being pointed at, or null: the move list marks the moves it would take. */
  onPreview: (removal: Removal | null) => void
  onClose: () => void
}) {
  const { t } = useLingui()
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
      const top = anchor.bottom <= lowest ? anchor.bottom : anchor.top - node.offsetHeight
      node.style.left = `${Math.max(WINDOW_GAP, Math.min(anchor.x, right))}px`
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
    const first = node?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
    ;(anchor.byPointer ? node : first)?.focus({ preventScroll: true })
  }, [anchor])

  useEffect(() => {
    const walk = (to: (at: number, count: number) => number) => {
      const entries = [
        ...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
      ]
      const at = entries.findIndex((entry) => entry === document.activeElement)
      entries[to(at, entries.length)]?.focus()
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
      if (!menu.current?.contains(event.target as Node)) onClose()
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

  const choose = (run: () => void) => () => {
    closeToMove()
    run()
  }
  const marks = (removal: Removal) => ({
    onPointerEnter: () => onPreview(removal),
    onPointerLeave: () => onPreview(null),
    onFocus: () => onPreview(removal),
    onBlur: () => onPreview(null),
  })

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={t`This line`}
      tabIndex={-1}
      data-testid="variation-menu"
      onContextMenu={(event) => event.preventDefault()}
      className="bb-pop-in fixed top-0 left-0 z-50 w-56 rounded-md border border-edge-strong bg-panel p-1 shadow-[0_0.375rem_1.125rem_var(--bb-shadow)] outline-none select-none"
    >
      {onPin ? (
        <Entry
          disabled={pinned}
          title={pinned ? t`The line is already pinned this far` : undefined}
          onClick={choose(onPin)}
        >
          <Trans>Pin up to here</Trans>
        </Entry>
      ) : null}
      <Entry
        disabled={last}
        title={last ? t`This is the last move of the line` : undefined}
        onClick={choose(() => onRemove('after'))}
        {...marks('after')}
      >
        <Trans>Remove moves after this</Trans>
      </Entry>
      <hr className="my-1 border-0 border-t border-line" />
      <Entry danger onClick={choose(() => onRemove('line'))} {...marks('line')}>
        <Trans>Remove line</Trans>
      </Entry>
    </div>,
    document.body,
  )
}

/** One entry, as the tree's menu draws them, and taller where it is a finger that chooses. */
function Entry({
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
