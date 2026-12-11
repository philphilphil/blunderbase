/**
 * One engine's pane on Settings › Engines: what it is, what it does, where it runs, and its
 * editor.
 *
 * The header says in one line what the inventory table used to spread over seven columns —
 * kind, role, state — and "Runs on" names its machine as a link, because the machine is the
 * other half of every capacity question: its threads are multiplied there. The editor is
 * `EngineDetail`, unchanged in what it allows; a runner's or a browser's engine stays
 * read-mostly exactly as it was, since its truth is the other machine's.
 *
 * An engine that cannot run says why here, in full. The sentence used to stand only in
 * "What runs what", under the role — a path three lines long above a pane that showed a
 * green dot and nothing wrong. The fault is the engine's and so is the fix, so the
 * sentence is here and the role card links to it.
 */
import { Trans } from '@lingui/react/macro'

import { TextLink } from '@/components/ui/text-link'
import type { EngineResponse } from '@/lib/api/types'
import type { EngineHost } from '@/lib/engines/hosts'

import { EngineDetail } from './EngineDetail'
import { KindBadge, RoleBadge } from './EngineBadges'
import { PaneHeader } from './PaneHeader'
import { engineState, machineHref, type Machine } from './machines'
import { NO_ROLES, type EngineRoles } from './roles'

export function EnginePane({
  engine,
  host,
  hostKnown,
  roles = NO_ROLES,
  problem,
  machine,
  onDeleted,
}: {
  engine: EngineResponse
  host?: EngineHost
  hostKnown: boolean
  roles?: EngineRoles
  /**
   * Why this engine cannot do its work, in the backend's sentence: its own
   * (`engine.problem`, a binary that is gone) or the one its role is refused with
   * (switched off, its runner away). "What runs what" says only that the role is down
   * and links here.
   */
  problem?: string | null
  /** The machine the list puts it under; unknown until `/runners/status` has answered. */
  machine?: Machine
  onDeleted: () => void
}) {
  const state = engineState(engine, host, hostKnown)
  const machineName = machine?.name ?? ''
  return (
    <section data-testid="engine-pane" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <PaneHeader
          dot={state.dot}
          title={engine.label}
          caption={
            <>
              <KindBadge kind={engine.kind} />
              {roles.length > 0 ? <RoleBadge roles={roles} /> : null}
              {engine.version ? (
                <span className="truncate font-mono text-meta text-faint">{engine.version}</span>
              ) : null}
              <span aria-hidden>·</span>
              <span>{state.label}</span>
            </>
          }
        />
        {machine ? (
          <p className="text-label text-dim">
            <Trans>
              Runs on{' '}
              <TextLink to={machineHref(machine.key)} placement="inline">
                {machineName}
              </TextLink>
              .
            </Trans>
          </p>
        ) : null}
      </div>
      {/*
        The whole sentence, path and all, above the editor that fixes it: the path is the
        field a missing binary is repaired in, and the switch the one for an engine that is
        off. The colours are the broken role card's, so the two read as one fault.
      */}
      {problem ? (
        <p
          role="alert"
          data-testid="engine-problem"
          className="rounded-lg border border-mistake/28 bg-mistake/5 px-3 py-2.5 text-label leading-[1.5] break-words text-mistake"
        >
          {problem}
        </p>
      ) : null}
      <EngineDetail
        key={engine.id}
        engine={engine}
        host={host}
        hostKnown={hostKnown}
        roles={roles}
        embedded
        onDeleted={onDeleted}
      />
    </section>
  )
}
