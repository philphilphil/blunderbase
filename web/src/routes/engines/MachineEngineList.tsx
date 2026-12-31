/**
 * The engines on one machine, inside that machine's pane, listed the same way whether the
 * machine is the local host or a runner — what it is, what it runs, and whether it can
 * drive a board.
 *
 * Each name is a link that selects that engine on the same page: the list beside the pane
 * already holds these engines, and this is the way to one of them from the machine the
 * owner is reading about. Roles are deliberately absent: a role is a fact about the
 * deployment's policy (which engine analyses, which predicts human moves), not about a
 * machine, and belongs to "What runs what" at the top of the page.
 *
 * Apart from the name every part of a line is readout: a status dot, a borderless kind tint,
 * where it applies a borderless `queue only` warning, and at the end the path — or, where
 * the caller has something more useful to say there, its own `aside` (the local machine
 * prints each engine's threads, the number its budget multiplies). Nothing but the link is
 * pressable, so the line does not lift under the pointer.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

import { StatusDot } from '@/components/badges/StatusDot'
import { Badge } from '@/components/ui/badge'
import { TextLink } from '@/components/ui/text-link'
import type { RunnerEngine } from '@/lib/api/types'
import { useFeatures } from '@/lib/features'

import { KindBadge } from './EngineBadges'
import { engineHref } from './machines'

export function MachineEngineList({
  engines,
  streamable,
  connected,
  aside,
}: {
  engines: RunnerEngine[]
  /** Whether this host's transport can open an analysis board at all. */
  streamable: boolean
  connected: boolean
  /** What closes each line instead of its path. */
  aside?: (engine: RunnerEngine) => ReactNode
}) {
  const { maia } = useFeatures()
  // An advertised Maia is not listed while Maia is switched off, as on the page around it.
  const shown = engines.filter((engine) => maia || engine.kind !== 'maia')
  if (shown.length === 0) {
    return (
      <p className="text-label text-dim-2">
        <Trans>Nothing has been advertised.</Trans>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-px">
      {shown.map((engine) => (
        <MachineEngineRow
          key={engine.id}
          engine={engine}
          streamable={streamable}
          connected={connected}
          aside={aside}
        />
      ))}
    </div>
  )
}

function MachineEngineRow({
  engine,
  streamable,
  connected,
  aside,
}: {
  engine: RunnerEngine
  streamable: boolean
  connected: boolean
  aside?: (engine: RunnerEngine) => ReactNode
}) {
  // The same rule `HostBadge` follows: "queue only" is a machine that takes queue work and
  // refuses a board. One that is simply away takes no queue work either — its backlog is
  // counted against it precisely because nothing is draining it — and the status caption
  // beside the row's name has already said so.
  const queueOnly = connected && !(engine.streams && streamable)
  const { t } = useLingui()
  return (
    // No hover: the line is a fact about the machine; only its name is pressable.
    <div className="flex items-center gap-2 px-1 py-1.5">
      <StatusDot tone={engine.enabled ? 'healthy' : 'away'} />
      {/* The name is what the row is read for, so the path gives way first: a `m…` beside
          forty characters of path was the row saying the least important thing. */}
      <TextLink
        to={engineHref(engine.id)}
        tone="quiet"
        className="max-w-[60%] min-w-0 flex-none text-data"
      >
        <span className="truncate">{engine.label}</span>
      </TextLink>
      <KindBadge kind={engine.kind} />
      {queueOnly ? (
        <Badge
          variant="warn"
          className="flex-none"
          title={
            engine.streams
              ? t`this link takes queue work but cannot open an analysis board`
              : t`answers with a policy rather than a search`
          }
        >
          <Trans>queue only</Trans>
        </Badge>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-right font-mono text-label text-faint">
        {aside ? aside(engine) : engine.path}
      </span>
    </div>
  )
}
