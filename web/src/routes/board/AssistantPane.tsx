/**
 * What the owner's assistant has put here, at the foot of the column: its words about the
 * position and the way through the positions it pushed. Named after the assistant because that
 * is who speaks here: Blunderbase has no coach and never writes in it.
 *
 * It opens by itself when there is something of its (`hasSomething`), so the moves have the room
 * the rest of the time. The page's Assistant button opens it at any time, because somebody who
 * has never connected one would not know that this is here: empty, it says what an assistant
 * can do on this board and leads to the page that connects it, or, once one is connected, gives
 * a question to take along. Blunderbase cannot ask it: an assistant calls in over MCP, and
 * nothing here can start it.
 *
 * `annotate(text=…)` replaces the words and `annotate(text="")` clears them,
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
import { TextLink } from '@/components/ui/text-link'
import { useMcpKeys } from '@/lib/api/queries'
import type { LiveState } from '@/lib/api/types'
import { relative } from '@/lib/mcp/status'
import { cn } from '@/lib/utils'
import { CopyButton } from '@/routes/mcp/CopyButton'

/** A comment, or more positions than the one on the board. */
export function hasSomething(state: LiveState | undefined): state is LiveState {
  return Boolean(state?.text) || (state?.position_count ?? 0) > 1
}

export function AssistantPane({
  state,
  enabled,
  pending,
  onPosition,
  className,
}: {
  state: LiveState | undefined
  /** The assistant is switched on (Settings › General › Features). */
  enabled: boolean
  /** Something is on its way to the board. */
  pending: boolean
  /** Put the `index`-th of the pushed positions on the board. */
  onPosition: (index: number) => void
  className?: string
}) {
  const { t } = useLingui()
  const spoken = enabled && hasSomething(state) ? state : undefined
  const index = spoken?.position_index ?? 0
  const count = spoken?.position_count ?? 0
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
        {spoken ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-label text-soft @max-[22rem]:hidden">
              <StatusDot tone="healthy" />
              <Trans>via MCP</Trans>
            </span>
            <Readout num className="@max-[16rem]:hidden">
              {relative(spoken.updated_at)}
            </Readout>
          </>
        ) : null}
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
      {spoken ? null : <Invitation enabled={enabled} />}
      {spoken?.text ? (
        // A long comment scrolls in here: the moves above it are what the column is for.
        <p className="bb-selectable max-h-[9rem] overflow-y-auto px-3 py-2.5 text-data leading-[1.55] whitespace-pre-wrap text-body-2">
          {spoken.text}
        </p>
      ) : null}
    </section>
  )
}

/** What stands here while the assistant has put up nothing. */
function Invitation({ enabled }: { enabled: boolean }) {
  const { t } = useLingui()
  const keys = useMcpKeys({ enabled })
  // Without the switch no key gets in, whatever there is of them.
  if (enabled && keys.isPending) return <div className="h-[4.5rem]" />
  const connected = enabled && (keys.data?.length ?? 0) > 0
  const question = t`Look at my Blunderbase Board and explain the position to me.`

  return (
    <div className="flex flex-col items-start gap-2 px-3 py-2.5 text-data leading-[1.5] text-body-2">
      {connected ? (
        <>
          <p>
            <Trans>
              Nothing from your assistant yet. Ask it about this Board where you chat with it, for
              example:
            </Trans>
          </p>
          <p className="bb-selectable text-ink">{question}</p>
          <CopyButton text={question} label={t`Copy the question`} />
        </>
      ) : (
        <>
          <p>
            <Trans>
              The AI assistant you already use, such as Claude, can work on this Board with you: it
              sees your moves, plays and draws on it, and writes to you here.
            </Trans>
          </p>
          <TextLink to={enabled ? '/settings/ai' : '/settings/general#features'}>
            {enabled ? <Trans>Connect it</Trans> : <Trans>Switch it on in the settings</Trans>}
          </TextLink>
        </>
      )}
    </div>
  )
}
