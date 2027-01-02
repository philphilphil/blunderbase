/**
 * What runs what — and, now, where it is decided.
 *
 * This was a read-only panel that reported whatever the backend had resolved. Nobody could
 * tell from it why an engine was doing a job, because nothing on the page had assigned it
 * one: the tier was a *preference* the resolution was free to fall back away from. There is
 * no resolution left. Two roles, two engine ids the owner picks here, and nothing falls
 * back — so the panel that reported the answer is the form that writes it.
 *
 * Two rather than one per kind of pass, because there is one pass: the Analysis role is the
 * engine every import and backfill runs on and the one the game's Analyse dialog opens on.
 * The dialog may still pick any enabled engine for one run, which is why this is a default
 * and not a whitelist.
 *
 * One `<select>` per role, listing only the engines whose kind can serve it: a search engine
 * for Analysis, a human-move model for Human moves. Asking a Maia for an evaluation
 * would answer a policy where a score was wanted, and asking Stockfish for a human move
 * would answer the best move rather than the likely one — the backend refuses both, and a
 * dropdown that offered them would be offering a refusal.
 *
 * A broken picker says only that its engine cannot run, and links to that engine. The
 * backend's own sentence (`services.engines.role_status`, the one a run fails with) is
 * printed verbatim on the engine's pane, beside the path or the switch that fixes it: it
 * used to be printed here, a file path wrapping over three lines in a card half the
 * page wide, while the engine it was about showed nothing wrong. Where there is no engine
 * to link to — it was removed from under the setting — the sentence still stands here,
 * because here is the only place left to read it.
 *
 * Unassigned is drawn calmly — dashed and dim, not red. A deployment that has not chosen a
 * human-move model has one fewer column, not a fault. A role that *is* assigned and cannot
 * run is the red one, and it always names the engine that was chosen.
 *
 * It stands above the machines-and-engines split rather than as an item in its list: the two
 * jobs are a fact about the whole deployment, the first thing to understand on the page, and
 * a broken role should be seen without anything being clicked. Each role carries one line
 * saying what the job is, because "Analysis" and "Human moves" alone do not say what an
 * engine chosen for them will be asked to do.
 *
 * The pickers are the form's `NativeSelect` (a sunk field, like every select in a form),
 * and the heading is a section heading in sentence case: it had been spaced caps, which is
 * what a column head looks like.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

import { Skeleton } from '@/components/ui/skeleton'
import { StatusDot } from '@/components/badges/StatusDot'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { TextLink } from '@/components/ui/text-link'
import { useSetEngineRoles } from '@/lib/api/queries'
import {
  ENGINE_ROLES,
  type EngineResponse,
  type EngineRoleName,
  type EngineRolesResponse,
  type EngineRoleStatus,
} from '@/lib/api/types'
import type { EngineHost } from '@/lib/engines/hosts'
import { useFeatures } from '@/lib/features'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { cn } from '@/lib/utils'

import { MaiaSetup } from './MaiaSetup'
import { engineHref } from './machines'
import { roleName } from './roles'

/** How a picker is doing: assigned and working, assigned and broken, or not assigned at all. */
type Tone = 'ok' | 'broken' | 'absent'

/**
 * What each job is, under its label. `RolePicker` is a component, but the table is read in
 * a loop over both roles, so the words are descriptors resolved with the picker's `i18n`.
 */
const ROLE_DESCRIPTION: Record<EngineRoleName, MessageDescriptor> = {
  analysis: msg`Goes over every imported game, and is what Analyse game opens on.`,
  human: msg`Says what a player at your level would have played.`,
}

/** The kind of engine a role can be served by — `services.engines.ROLE_KINDS`. */
function kindFor(role: EngineRoleName): EngineResponse['kind'] {
  return role === 'human' ? 'maia' : 'uci'
}

/**
 * How one engine reads in the list. Where engines live on more than one machine the host is
 * always named, the local one included: two engines of the same name on two machines is the
 * ordinary case, and "which of these is the one on my other machine" is the question this
 * form exists to answer. With every engine on one machine there is no such question, and a
 * suffix naming the only machine there is would be noise.
 *
 * Not a component, and the `t` macro only rewrites itself inside one — handed `t` as an
 * argument it stays a tagged template and the option renders blank — so the "(off)" is a
 * descriptor resolved with the picker's own `i18n`, and the local name arrives resolved.
 */
function optionLabel(
  engine: EngineResponse,
  host: EngineHost | undefined,
  where: { localName: string; oneMachine: boolean },
  i18n: I18n,
): string {
  const machine =
    host && !where.oneMachine ? (host.runnerId === null ? where.localName : host.runnerName) : null
  const name = machine ? `${engine.label} · ${machine}` : engine.label
  return engine.enabled ? name : i18n._(msg`${name} (off)`)
}

/**
 * One of two equal-width answers to the same question.
 *
 * The label sits above the native select instead of taking width from it: both cards must
 * remain readable in one line, including engine and host names. The reason wraps underneath;
 * the parent grid stretches every card to the same height, so one broken assignment cannot
 * turn the strip into two ragged rows.
 */
function RolePicker({
  status,
  engines,
  hosts,
  where,
  pending,
  error,
  onAssign,
  children,
}: {
  status: EngineRoleStatus
  /** Every engine of a kind this role can use, roster order. */
  engines: EngineResponse[]
  hosts: Map<number, EngineHost>
  where: { localName: string; oneMachine: boolean }
  pending: boolean
  /** Why the last save of *this* picker was refused; the form owns its own errors. */
  error: Error | null
  onAssign: (engineId: number | null) => void
  /** The built-in Maia's setup, under the picker it fills. */
  children?: ReactNode
}) {
  const { t, i18n } = useLingui()
  const tone: Tone = status.available ? 'ok' : status.configured ? 'broken' : 'absent'
  const id = `engine-role-${status.role}`
  const assigned = status.engine_id ?? null
  // An engine that is assigned but cannot serve the role — switched off, on a runner that
  // is away, or deleted out from under the setting — is not in the list above. It is still
  // what is stored, and a select showing something else would be lying about that.
  const missing = assigned !== null && !engines.some((engine) => engine.id === assigned)
  const engineName =
    engines.find((engine) => engine.id === assigned)?.label ?? status.engine_name ?? ''

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1.5 rounded-lg border px-3 py-2.5',
        tone === 'ok' ? 'border-line bg-panel' : '',
        tone === 'broken' ? 'border-mistake/28 bg-mistake/5' : '',
        tone === 'absent' ? 'border-dashed border-edge-strong bg-panel/60' : '',
      )}
    >
      <div className="flex items-center gap-2">
        <StatusDot
          tone={tone === 'ok' ? 'healthy' : tone === 'broken' ? 'degraded' : 'away'}
          label={tone === 'ok' ? t`available` : tone === 'broken' ? t`unavailable` : t`not set up`}
        />
        <Label htmlFor={id}>{roleName(status.role)}</Label>
      </div>
      <p className="text-label leading-[1.5] text-dim">{i18n._(ROLE_DESCRIPTION[status.role])}</p>
      <NativeSelect
        id={id}
        value={assigned === null ? '' : String(assigned)}
        disabled={pending}
        onChange={(event) => onAssign(event.target.value === '' ? null : Number(event.target.value))}
        className="h-8 w-full min-w-0"
      >
        <option value="">{t`Nothing assigned`}</option>
        {missing ? (
          <option value={String(assigned)}>{status.engine_name ?? t`engine ${assigned}`}</option>
        ) : null}
        {engines.map((engine) => (
          <option key={engine.id} value={String(engine.id)}>
            {optionLabel(engine, hosts.get(engine.id), where, i18n)}
          </option>
        ))}
      </NativeSelect>
      {error ? (
        <p className="text-label leading-[1.5] text-blunder">{error.message}</p>
      ) : status.available ? (
        status.apart ? (
          <p className="text-label leading-[1.5] text-mistake">
            <Trans>
              {engineName} is not on the same machine as the analysis engine, so new games get no
              human moves.
            </Trans>
          </p>
        ) : null
      ) : tone === 'broken' && assigned !== null && !missing ? (
        <p className="text-label leading-[1.5] text-mistake">
          <Trans>
            {engineName} cannot run.{' '}
            <TextLink to={engineHref(assigned)} placement="inline">
              See why on the engine
            </TextLink>
          </Trans>
        </p>
      ) : status.reason ? (
        <p
          className={cn(
            'text-label leading-[1.5]',
            tone === 'broken' ? 'text-mistake' : 'text-dim',
          )}
        >
          {status.reason}
        </p>
      ) : null}
      {children}
    </div>
  )
}

export function RolesForm({
  roles,
  engines,
  hosts,
  localName,
  isLoading,
  error,
}: {
  roles: EngineRolesResponse | undefined
  /** The whole roster; each row takes the engines of the kind it can use. */
  engines: EngineResponse[]
  /** Where each engine lives, joined from `/runners/status` on engine id. */
  hosts: Map<number, EngineHost>
  /** What the options call an engine on the local machine (`machines.ts`). */
  localName: string
  isLoading: boolean
  error: Error | null
}) {
  // One role is written per change, so the picker that failed is the one that was changed —
  // which is where the refusal has to be read, beside the select that caused it.
  const assign = useSetEngineRoles()
  const { maia } = useFeatures()
  const { read_only: demo } = useRuntimeCapabilities()
  const changed = assign.variables ? (Object.keys(assign.variables)[0] as EngineRoleName) : null
  // Which machines the roster's engines are on; an engine the status read has not placed
  // yet names nothing, so it does not count as a machine of its own.
  const machinesInUse = new Set(
    engines.flatMap((engine) => {
      const host = hosts.get(engine.id)
      return host ? [host.runnerId] : []
    }),
  )
  const where = { localName, oneMachine: machinesInUse.size <= 1 }

  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-2.5 max-md:grid-cols-1" data-testid="roles-loading">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }

  if (error) {
    const reason = error.message
    return (
      <p className="rounded-lg border border-blunder/28 bg-blunder/5 px-3 py-2.5 text-data text-blunder">
        <Trans>What runs what could not be read — {reason}</Trans>
      </p>
    )
  }

  if (!roles) return null

  const byRole = new Map(roles.roles.map((status) => [status.role, status]))

  return (
    <section data-shot="engine-roles" className="flex flex-col gap-1.5">
      {/* A section heading in sentence case: spaced caps are for column heads only. */}
      <h2 className="text-data font-semibold text-ink">
        <Trans>What runs what</Trans>
      </h2>
      <p className="text-label leading-[1.5] text-dim">
        <Trans>
          Each job runs on the engine chosen for it and on no other — nothing falls back, so a
          role left empty simply does not run.
        </Trans>
      </p>
      {/* One picker per row below `md`: half of 375px cannot hold "Stockfish · nuc". */}
      <div
        className={cn('mt-1 grid gap-2.5 max-md:grid-cols-1', maia ? 'grid-cols-2' : 'grid-cols-1')}
      >
        {ENGINE_ROLES.filter((role) => role !== 'human' || maia).map((role) => {
          const status = byRole.get(role)
          if (!status) return null
          return (
            <RolePicker
              key={role}
              status={status}
              engines={engines.filter((engine) => engine.kind === kindFor(role))}
              hosts={hosts}
              where={where}
              pending={assign.isPending && changed === role}
              error={changed === role ? assign.error : null}
              onAssign={(engineId) => assign.mutate({ [role]: engineId })}
            >
              {role === 'human' && !demo ? (
                <div className="mt-1 empty:hidden">
                  <MaiaSetup place="engines" />
                </div>
              ) : null}
            </RolePicker>
          )
        })}
      </div>
    </section>
  )
}
