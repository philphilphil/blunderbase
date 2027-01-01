/**
 * Walking the game: the four steps, and the jumps between its mistakes.
 *
 * Two pieces rather than one because a phone puts them in two places. On a desktop and a tablet
 * both end the bar under the board. On a phone the steps are docked at the foot of the window,
 * where the thumb of the hand holding it already is (`MobileGameView`'s `dock`), and the jumps
 * stay with the tools.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Flag } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ToolStep, ToolSteps } from '@/components/ui/tool-bar'

export interface MoveStepsProps {
  /** `-1` for the starting position. */
  cursor: number
  plyCount: number
  onSeek: (cursor: number) => void
  onStep?: (delta: number) => void
  /** See `BoardPanelProps.lineGoesOn`. */
  lineGoesOn?: boolean
  /** In a phone's `ToolDock`, where the four share out its width. */
  docked?: boolean
}

/** The key is in the tooltip and not in the name: a screen reader reads a button. */
export function MoveSteps({
  cursor,
  plyCount,
  onSeek,
  onStep,
  lineGoesOn,
  docked,
}: MoveStepsProps) {
  const { t } = useLingui()
  const walk = lineGoesOn === undefined ? undefined : onStep
  const atEnd = cursor >= plyCount - 1
  const first = t`First`
  const previous = t`Previous`
  const next = t`Next`
  const last = t`Last`
  return (
    <ToolSteps label={t`Move navigation`} docked={docked}>
      <ToolStep
        minor
        aria-label={first}
        title={`${first} (Home)`}
        disabled={cursor < 0}
        onClick={() => onSeek(-1)}
      >
        <ChevronsLeft aria-hidden />
      </ToolStep>
      <ToolStep
        aria-label={previous}
        title={`${previous} (←)`}
        disabled={!walk && cursor < 0}
        onClick={() => (walk ? walk(-1) : onSeek(cursor - 1))}
      >
        <ChevronLeft aria-hidden />
      </ToolStep>
      <ToolStep
        aria-label={next}
        title={`${next} (→)`}
        disabled={walk ? !lineGoesOn : atEnd}
        onClick={() => (walk ? walk(1) : onSeek(cursor + 1))}
      >
        <ChevronRight aria-hidden />
      </ToolStep>
      <ToolStep
        minor
        aria-label={last}
        title={`${last} (End)`}
        disabled={atEnd}
        onClick={() => onSeek(plyCount - 1)}
      >
        <ChevronsRight aria-hidden />
      </ToolStep>
    </ToolSteps>
  )
}

/**
 * ‹ ⚑ › over the word "Mistakes". Getting to the blunder is what the page is opened for, and a
 * key with no button (↑ and ↓) is a feature only the person who wrote it knows about.
 *
 * Two buttons under one name: the flag belongs to the forward one, which is the one that is
 * pressed, so a tap in the middle goes on to the next mistake. The word is drawn over both and
 * takes no press of its own.
 */
export function MistakeJumps({
  previous,
  next,
  onSeek,
}: {
  previous?: number | null
  next?: number | null
  onSeek: (cursor: number) => void
}) {
  const { t } = useLingui()
  const back = t`Previous flagged move`
  const on = t`Next flagged move`
  return (
    <div
      role="group"
      aria-label={t`Flagged moves`}
      className="relative flex min-w-18 flex-none items-stretch pointer-coarse:min-w-17"
    >
      <Button
        variant="ghost"
        size="step"
        aria-label={back}
        title={`${back} (↑)`}
        disabled={previous == null}
        onClick={() => previous != null && onSeek(previous)}
        className="min-w-0 flex-2 items-start pt-1.5 pointer-coarse:min-w-0 pointer-coarse:pt-2"
      >
        <ChevronLeft className="size-4.5" aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="step"
        aria-label={on}
        title={`${on} (↓)`}
        disabled={next == null}
        onClick={() => next != null && onSeek(next)}
        className="min-w-0 flex-3 items-start justify-start gap-1 pt-1.5 pointer-coarse:min-w-0 pointer-coarse:pt-2"
      >
        <Flag className="size-4.5" aria-hidden />
        <ChevronRight className="size-4.5" aria-hidden />
      </Button>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-1 text-center text-label font-medium text-soft pointer-coarse:bottom-1.5"
      >
        <Trans context="tool bar">Mistakes</Trans>
      </span>
    </div>
  )
}
