/**
 * The frame every engine dialog wears, and the labelled field inside it.
 *
 * The correspondence dialogs — new game, import PGN, the opponent's move, search with…,
 * expand… — and the game's Analyse game… all stand on it, and they must not each invent their
 * own overlay: a reader who has learned that Escape closes one, that the backdrop closes
 * it, and that the title is what the screen reader announces has learned it for all of
 * them. It lives outside either screen because both use it.
 *
 * `role="dialog"` is load-bearing beyond accessibility: the game board's keys stand down
 * while one is open (`useBoardKeys`), so a key pressed on a chip here never moves the board.
 *
 * The frame takes the focus when it opens and gives it back when it closes. Left on the button
 * behind it, Enter pressed that button again and Tab walked the covered page. It is the frame
 * and not its first field that is focused, because a phone would bring up its keyboard for a
 * field nobody asked for; a dialog that knows better says so with `autoFocus`.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

export function Frame({
  title,
  description,
  labelledBy,
  onClose,
  children,
  className,
}: {
  title: ReactNode
  description: ReactNode
  labelledBy: string
  onClose: () => void
  children: ReactNode
  className?: string
}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

  const frame = useRef<HTMLDivElement>(null)
  // Read while the first render runs: an `autoFocus` inside has taken the focus by the effect.
  const [opener] = useState(() => document.activeElement)
  useEffect(() => {
    const node = frame.current
    if (!node?.contains(document.activeElement)) node?.focus({ preventScroll: true })
    return () => {
      // Only where closing left the focus nowhere: what the dialog did may have placed it.
      if (node?.isConnected || document.activeElement !== document.body) return
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    }
  }, [opener])

  return (
    <div
      className="bb-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-void/75 px-6 pt-[8vh] pb-8 max-md:px-4 max-md:pt-6"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={frame}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={cn(
          'bb-card bb-rise-in flex w-full max-w-[34rem] flex-col gap-4 px-5 py-5 shadow-[0_1rem_3rem_var(--bb-shadow)] outline-none',
          className,
        )}
      >
        <div className="flex flex-col gap-1.5">
          <h2 id={labelledBy} className="text-heading font-semibold text-ink">
            {title}
          </h2>
          <p className="text-data leading-[1.65] text-dim">{description}</p>
        </div>
        {children}
      </div>
    </div>
  )
}

/**
 * The row of buttons that ends every engine dialog: Cancel (`secondary`) and then the one
 * primary, right-aligned with `gap-2` (docs/design/README.md, "Controls"). One component so
 * Cancel is drawn one way and stands in one place in every dialog; it had been an outline
 * here and a ghost there. Children are the buttons, Cancel first.
 */
export function DialogFooter({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap items-center justify-end gap-2', className)}>{children}</div>
}

/** The label is tied to its box by id, so the form reads as a form to anything but a mouse. */
export function Field({
  id,
  label,
  children,
  className,
}: {
  id: string
  label: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}
