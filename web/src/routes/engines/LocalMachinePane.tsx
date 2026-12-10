/**
 * The local machine's pane on Settings › Engines — the host Blunderbase runs on: what it
 * has, how much it may run at once, what that adds up to, and the engines on it.
 *
 * It is the pane the page opens on, because its one number is what most visits are about.
 * **Runs at once** is `analysis_concurrency` — the engine processes this machine runs at
 * once, whatever asked for them: an analysis pass, an analysis board, a correspondence
 * search. There used to be a second box beside it for the searches' own slots; it went
 * because a search is visible wherever slots are counted, and one number beats two to add
 * up. Beside the box the budget line does the sum the manual used to ask the owner to do:
 * runs × the engines' `Threads`, against the cores. A save resizes the running workers, so
 * the number saved is the number in force.
 *
 * This was the always-open card of a separate Machines page, and its overrun warning ended
 * "…an engine's threads on Engines" — the fix was on another page, and the owner had to
 * find which engine there. Now the warning names the engine whose threads set the price
 * and links to it in the list beside this pane, and the engines here are listed under the
 * number with their threads, each a way to its editor.
 *
 * The cap can be pinned from outside (`BLUNDERBASE_ANALYSIS_CONCURRENCY`); then the field
 * is read-only and says so, because a save would change nothing.
 *
 * Saves go through `completeUpdate` like every settings form: `PUT /settings` replaces the
 * lot, so a form that sent only its own two keys would clear what the other pages hold.
 *
 * The status is a dot (green while its workers drain the queue) and the words beside it,
 * the sub-headings are sentence case (spaced caps are for column heads), and the form's one
 * primary is Save.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState, type FormEvent } from 'react'

import { SaveRow, SettingField, type SettingSpec } from '@/components/settings/SettingField'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TextLink } from '@/components/ui/text-link'
import {
  completeUpdate,
  parseSetting as parse,
  settingText as storedText,
  SETTING_DEFAULTS as DEFAULTS,
} from '@/lib/api/appSettings'
import { useAppSettings, useSaveAppSettings } from '@/lib/api/queries'
import type { EngineResponse, LocalHost } from '@/lib/api/types'
import { cn } from '@/lib/utils'

import { MachineEngineList } from './MachineEngineList'
import { PaneHeader } from './PaneHeader'
import { budgetShares, engineThreads, hostBudget } from './capacity'
import { engineHref } from './machines'
import type { EngineRoles } from './roles'

type CapKey = 'analysis_concurrency'

export function LocalMachinePane({
  local,
  name,
  remoteRunners,
  engines,
  roles,
}: {
  local: LocalHost
  /** "This computer" alone, "This server or PC" among runners (`machines.ts`). */
  name: string
  /** Among other machines the caption says which one this is: where Blunderbase runs. */
  remoteRunners: boolean
  /** Every engine the deployment has; the pane keeps the ones whose binary is here. */
  engines: EngineResponse[]
  roles: Map<number, EngineRoles>
}) {
  const { t } = useLingui()
  const settings = useAppSettings()
  const save = useSaveAppSettings({ onSuccess: () => setDraft({}) })
  const [draft, setDraft] = useState<Partial<Record<CapKey, string>>>({})

  const stored = settings.data
  const text = (key: CapKey) => draft[key] ?? storedText(stored, key)
  const pinned = local.slots_source === 'env'
  const inForce = local.slots ?? null
  const configured = local.slots_configured ?? inForce
  // The cores-minus-two default is the server's to know; the pane learns it only while it
  // is what is in force, and otherwise says where the number comes from.
  // The caption under each box is where the box explains itself: what the number counts,
  // and what an empty box means. A paragraph beside the boxes was tried and read as a wall.
  const queueDefault =
    local.slots_source === 'default' && configured !== null
      ? t`Passes, boards and searches · default ${configured}`
      : t`Passes, boards and searches · default cores − 2`
  const queueField: SettingSpec<CapKey> = {
    key: 'analysis_concurrency',
    label: t`Runs at once`,
    min: 1,
    max: 64,
    step: 1,
    unset: queueDefault,
  }
  const dirty =
    stored !== undefined &&
    text('analysis_concurrency') !== storedText(stored, 'analysis_concurrency')

  // The local engines by id: what `/runners/status` says is here, joined to the rows that
  // carry the options. A runner's engines are that machine's budget, not this one's.
  const here = useMemo(() => {
    const ids = new Set(local.engines.map((engine) => engine.id))
    return engines.filter((engine) => ids.has(engine.id))
  }, [engines, local.engines])
  const correspondenceOn =
    (stored?.correspondence_enabled ?? DEFAULTS.correspondence_enabled) === 1
  // The budget follows the box as it is typed, so the owner sees the sum move before
  // saving — the number in force is the field's business, the arithmetic is the draft's.
  const wanted = parse(text('analysis_concurrency')) ?? configured ?? inForce ?? 1
  const budget = useMemo(
    () =>
      hostBudget({
        cores: local.cores,
        processes: wanted,
        correspondenceOn,
        engines: here,
        roles,
      }),
    [local.cores, wanted, correspondenceOn, here, roles],
  )
  const shares = budgetShares(budget)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!stored || !dirty) return
    save.mutate({
      ...completeUpdate(stored),
      // A pinned cap keeps whatever row it has: the field was read-only, so nothing here
      // is the owner's word on it.
      analysis_concurrency: pinned
        ? (stored.analysis_concurrency ?? null)
        : parse(text('analysis_concurrency')),
    })
  }

  // Everything holding a slot right now: the passes, the analysis boards and the
  // correspondence searches, which are the same slots spent three ways.
  const used = local.busy + local.streams + (local.searches ?? 0)
  const searching = local.searches ?? 0
  const cores = local.cores ?? null
  const processes = budget.processes
  const threads = budget.threads
  const total = budget.total
  const coresLabel = cores !== null ? t`${cores} cores` : t`cores unknown`
  const heavy = budget.engine
  const heavyName = heavy?.label ?? ''
  // Threads as each local row stores them, for the engines-here list; a Maia's are not a
  // search's, and a row with none set runs on UCI's one.
  const threadsById = new Map(here.map((engine) => [engine.id, engine]))

  return (
    <section data-testid="local-machine" className="flex flex-col gap-4">
      <PaneHeader
        dot={local.workers ? 'healthy' : 'degraded'}
        title={name}
        caption={
          <>
            {remoteRunners ? (
              <>
                <span>
                  <Trans>Where Blunderbase runs</Trans>
                </span>
                <span aria-hidden>·</span>
              </>
            ) : null}
            <span>
              {cores !== null ? (
                <Plural value={cores} one="# core" other="# cores" />
              ) : (
                <Trans>cores unknown</Trans>
              )}
            </span>
          </>
        }
        status={
          <span
            className={cn(local.workers ? 'text-soft' : 'text-mistake')}
            title={
              !local.workers
                ? t`Runs wait until a worker picks them up.`
                : searching > 0
                  ? t`${searching} held by correspondence searches; the queue works with the rest.`
                  : undefined
            }
          >
            {local.workers ? (
              searching > 0 ? (
                <Trans>
                  {used} of {inForce ?? '?'} in use · {searching} searching
                </Trans>
              ) : (
                <Trans>
                  queue {used} of {inForce ?? '?'} in use
                </Trans>
              )
            ) : (
              <Trans>not draining the queue</Trans>
            )}
          </span>
        }
      />

      {/* The field and its sum side by side, so the sum moves next to what is typed. */}
      <div className="grid items-start gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex flex-col gap-1.5">
              {pinned ? (
                <div className="flex w-36 flex-none flex-col gap-1.5">
                  <Label htmlFor="analysis-concurrency">{queueField.label}</Label>
                  <Input
                    id="analysis-concurrency"
                    readOnly
                    value={inForce ?? ''}
                    className="font-mono text-dim tabular"
                  />
                  <span className="font-mono text-meta text-dim-2">
                    <Trans>Set by BLUNDERBASE_ANALYSIS_CONCURRENCY</Trans>
                  </span>
                </div>
              ) : (
                <SettingField
                  field={queueField}
                  value={text('analysis_concurrency')}
                  onChange={(next) => setDraft({ ...draft, analysis_concurrency: next })}
                />
              )}
            </div>
          </div>
          <p className="text-meta leading-[1.5] text-dim-2">
            {correspondenceOn ? (
              <Trans>
                The passes, the tasks, the analysis boards and the correspondence searches
                share this number — a search holds one for as long as it runs, and the queue
                waits behind it. Saving applies the number at once; a lower one lets the runs
                in flight finish first.
              </Trans>
            ) : (
              <Trans>
                The analysis passes and the analysis boards share this number. Saving applies
                the number at once; a lower one lets the runs in flight finish first.
              </Trans>
            )}
          </p>
          {save.isError ? (
            <p role="alert" className="text-label text-blunder">
              {save.error.message}
            </p>
          ) : null}
          <SaveRow dirty={dirty} pending={save.isPending} onRevert={() => setDraft({})} />
        </form>

        <div
          data-testid="core-budget"
          className={cn(
            'flex flex-col gap-1.5 rounded-md border border-line bg-elevated px-3 py-2.5 text-label leading-[1.6] text-body',
            budget.over && 'border-l-2 border-l-mistake',
          )}
        >
          <p className="font-mono tabular">
            <Trans>
              {processes} at once × {threads} threads ={' '}
              <span className={cn('font-semibold', budget.over ? 'text-mistake' : 'text-ink')}>
                {total} threads
              </span>{' '}
              · {coresLabel}
            </Trans>
          </p>
          <div className="flex h-1.5 overflow-hidden rounded-sm bg-track">
            <div className="bg-accent-teal" style={{ width: `${shares.used}%` }} />
            <div className="bg-blunder" style={{ width: `${shares.over}%` }} />
          </div>
          <p className="text-meta text-dim">
            {budget.over && heavy ? (
              <Trans>
                At full load, more threads than cores. Lower the number, or the threads of{' '}
                <TextLink to={engineHref(heavy.id)} placement="inline">
                  {heavyName}
                </TextLink>
                .
              </Trans>
            ) : budget.over ? (
              <Trans>At full load, more threads than cores. Lower the number.</Trans>
            ) : cores !== null ? (
              <Trans>At full load, everything fits the cores.</Trans>
            ) : (
              <Trans>Threads × runs at once is what has to fit the cores.</Trans>
            )}
            {correspondenceOn ? (
              <>
                {' '}
                <Trans>Every slot is priced at the heaviest engine a search could hold.</Trans>
              </>
            ) : null}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-hairline pt-3">
        <h3 className="text-label font-medium text-dim">
          <Trans>Engines here</Trans>
        </h3>
        {local.engines.length === 0 ? (
          <div className="flex flex-col gap-1 rounded-md border border-dashed border-edge-strong px-3 py-4 text-center">
            <p className="text-data text-soft">
              <Trans>No engines are registered.</Trans>
            </p>
            <p className="text-label text-dim">
              <Trans>Add a path-based engine with Add an engine, at the top of the page.</Trans>
            </p>
          </div>
        ) : (
          <MachineEngineList
            engines={local.engines}
            streamable
            connected
            aside={(engine) => {
              const row = threadsById.get(engine.id)
              if (!row || row.kind !== 'uci') return null
              const count = engineThreads(row)
              return <Plural value={count} one="# thread" other="# threads" />
            }}
          />
        )}
        {local.workers ? (
          <p className="text-meta leading-[1.6] text-dim-2">
            <Trans>
              {local.queued} queued, {local.running} running here.
            </Trans>
          </p>
        ) : null}
      </div>
    </section>
  )
}
