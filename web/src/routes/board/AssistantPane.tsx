/**
 * What the owner's assistant has put here, at the foot of the column: its words about the
 * position and the way through the positions it pushed. Named after the assistant because that
 * is who speaks here: Blunderbase has no coach and never writes in it.
 *
 * Only drawn while there is something of its (`hasSomething`), so the moves have the room the
 * rest of the time. `annotate(text=…)` replaces the words and `annotate(text="")` clears them,
 * so they are always the current ones.
 *
 * "via MCP" is where the words come from: a status word with its green dot and no box, and
 * the age a flat readout, so the only things in the strip that look pressable are.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight } from 'lucide-react'

import { StatusDot } from '@/components/badges/StatusDot'
import { Readout } from '@/components/ui/badge'
import { ButtonGroup, ButtonGroupItem } from '@/components/ui/button-group'
import type { LiveState } from '@/lib/api/types'
import { relative } from '@/lib/mcp/status'
import { cn } from '@/lib/utils'

/** A comment, or more positions than the one on the board. */
export function hasSomething(state: LiveState | undefined): state is LiveState {
  return Boolean(state?.text) || (state?.position_count ?? 0) > 1
}

export function AssistantPane({
  state,
  pending,
  onPosition,
  className,
}: {
  state: LiveState
  /** Something is on its way to the board. */
  pending: boolean
  /** Put the `index`-th of the pushed positions on the board. */
  onPosition: (index: number) => void
  className?: string
}) {
  const { t } = useLingui()
  const index = state.position_index ?? 0
  const count = state.position_count ?? 0
  const last = index >= count - 1

  return (
    <section
      aria-label={t`Assistant`}
      className={cn('flex flex-none flex-col bg-surface', className)}
    >
      <div className="bb-pane-title @container">
        <h2 className="pl-0.5 text-data font-medium text-ink">
          <Trans>Assistant</Trans>
        </h2>
        <span className="inline-flex items-center gap-1.5 text-label text-soft @max-[22rem]:hidden">
          <StatusDot tone="healthy" />
          <Trans>via MCP</Trans>
        </span>
        <Readout num className="@max-[16rem]:hidden">{relative(state.updated_at)}</Readout>
        <div className="flex-1" />
        {count > 1 ? (
          <>
            <span className="font-mono text-data text-body tabular">
              {index + 1} / {count}
            </span>
            <ButtonGroup label={t`The assistant's positions`} size="xs">
              <ButtonGroupItem
                aria-label={t`The assistant's previous position`}
                title={
                  index === 0
                    ? t`Already on the assistant's first position`
                    : t`The assistant's previous position`
                }
                disabled={pending || index === 0}
                onClick={() => onPosition(index - 1)}
              >
                <ChevronLeft aria-hidden className="size-3.5" />
              </ButtonGroupItem>
              <ButtonGroupItem
                aria-label={t`The assistant's next position`}
                title={
                  last
                    ? t`Already on the assistant's last position`
                    : t`The assistant's next position`
                }
                disabled={pending || last}
                onClick={() => onPosition(index + 1)}
              >
                <ChevronRight aria-hidden className="size-3.5" />
              </ButtonGroupItem>
            </ButtonGroup>
          </>
        ) : null}
      </div>
      {state.text ? (
        // A long comment scrolls in here: the moves above it are what the column is for.
        <p className="bb-selectable max-h-[9rem] overflow-y-auto px-3 py-2.5 text-data leading-[1.55] whitespace-pre-wrap text-body-2">
          {state.text}
        </p>
      ) : null}
    </section>
  )
}
