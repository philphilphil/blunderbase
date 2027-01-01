import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** The side of the column a pane folds away to, which is where its arrow points. */
export type FoldSide = 'top' | 'right' | 'bottom' | 'left'

const AWAY = { top: ChevronUp, right: ChevronRight, bottom: ChevronDown, left: ChevronLeft }
const BACK = { top: ChevronDown, right: ChevronLeft, bottom: ChevronUp, left: ChevronRight }

/** Last on a pane's strip: folds the pane away (`paneCollapsePrefs`). */
export function FoldButton({
  side,
  label,
  onFold,
}: {
  side: FoldSide
  label: string
  onFold: () => void
}) {
  const Icon = AWAY[side]
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      aria-expanded
      title={label}
      onClick={onFold}
      className="ml-1 flex-none self-center"
    >
      <Icon className="size-3.5" aria-hidden />
    </Button>
  )
}

/**
 * What is left of a folded pane: its name on a strip across the column, or down its side. All
 * of it unfolds the pane, since a strip that does one thing needs no small button to aim at.
 */
export function FoldedPane({
  side,
  label,
  testId,
  onUnfold,
  children,
}: {
  side: FoldSide
  /** What pressing it does; the name on it is `children`. */
  label: string
  testId: string
  onUnfold: () => void
  children: ReactNode
}) {
  const Icon = BACK[side]
  const rail = side === 'left' || side === 'right'
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      data-testid={testId}
      aria-label={label}
      aria-expanded={false}
      title={label}
      onClick={onUnfold}
      className={cn(
        'min-w-0 rounded-none border-0 bg-panel text-dim focus-visible:outline-offset-[-0.125rem]',
        rail
          ? 'h-full w-8 flex-col justify-start gap-2 border-edge-strong px-0 py-2.5'
          : 'col-span-full h-control-sm justify-between border-edge-strong px-3',
        side === 'left' && 'border-r',
        side === 'right' && 'border-l',
        side === 'top' && 'border-b',
        side === 'bottom' && 'border-t',
      )}
    >
      {rail ? <Icon className="size-3.5" aria-hidden /> : null}
      <span className={cn('truncate', rail && '[writing-mode:vertical-rl]')}>{children}</span>
      {rail ? null : <Icon className="size-3.5" aria-hidden />}
    </Button>
  )
}
