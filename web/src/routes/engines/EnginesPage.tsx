import { Trans, useLingui } from '@lingui/react/macro'
import { Info, Plus } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useEngineRoles, useEngines, useRunnersStatus } from '@/lib/api/queries'
import type { EngineResponse } from '@/lib/api/types'
import { hostByEngineId } from '@/lib/engines/hosts'
import { useFeatures } from '@/lib/features'
import { browserRunnerSupport, useBrowserRunner } from '@/lib/runner'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import { AddEngineForm } from './AddEngineForm'
import { BrowserRunnerPane } from './BrowserRunnerPane'
import { CreateRunnerForm } from './CreateRunnerForm'
import { DemoEngines } from './DemoEngines'
import { EnginePane } from './EnginePane'
import { LocalMachinePane } from './LocalMachinePane'
import { MachineList } from './MachineList'
import {
  LOCAL_SELECTION,
  findMachine,
  localMachineName,
  machineList,
  machineOf,
  readSelection,
  selectionKey,
  selectionSearch,
  type Machine,
  type PaneView,
  type Selection,
} from './machines'
import { RolesForm } from './RolesForm'
import { RunnerPane } from './RunnerPane'
import { engineRoles } from './roles'

/** What the detail pane shows once the address has been checked against what exists. */
type Pane =
  | { kind: 'view'; view: PaneView }
  | { kind: 'engine'; engine: EngineResponse }
  | { kind: 'machine'; machine: Machine }
  | { kind: 'loading' }
  | { kind: 'unreadable' }

/**
 * **Settings › Engines**: which engine does which job, the machines they run on with the
 * engines under each, and one of them open beside the list.
 *
 * It was two pages, Engines and Machines (and before that a rail entry of their own,
 * Compute). The split had to be understood before the first click: what an engine costs
 * per process was on one page, how many processes run at once on the other, every engine
 * was listed on both, and the budget's overrun warning pointed at the other page without
 * saying which engine to change there. One page holds all of it now.
 *
 * Its shape is list-and-detail because that draws the model — machines, each with its
 * engines under it — and gives the editor a fixed place: the list (`MachineList`) stays put
 * and the pane beside it is whatever was picked. The jobs are not an item in that list:
 * "What runs what" stands above the split, always visible, since a role that cannot run is
 * the page's most actionable failure and must be seen without a click.
 *
 * The pane opens on the local machine, whose number most visits are about. What is picked
 * lives in the address (`machines.ts`), so a reload, the rail's engine lines and the links
 * between panes all land on the same item, and anything that no longer exists falls back
 * to the local machine. The two add forms open in the pane over the current pick, and
 * closing one returns to it.
 *
 * Adding an engine is the bar's one primary. A path-based engine is always the local
 * machine's — a runner's engines come from its own yaml and a browser's from its one-press
 * install — so the form has nothing to ask about *where*. Registering a remote runner is a
 * secondary at the foot of the list, under the machines it adds to, with the explainer's ⓘ
 * beside it.
 */
export function EnginesPage() {
  const { t } = useLingui()
  const capabilities = useRuntimeCapabilities()
  const { maia } = useFeatures()
  const engines = useEngines()
  const roles = useEngineRoles()
  const status = useRunnersStatus()
  const browser = useBrowserRunner()
  const [params, setParams] = useSearchParams()
  const hosts = useMemo(() => hostByEngineId(status.data), [status.data])
  // The assignment is read once for the page: the list, the panes and the form use the same
  // map, so one engine can never be described two ways in two places.
  const byRole = useMemo(() => engineRoles(roles.data), [roles.data])

  if (capabilities.read_only) return <DemoEngines />

  const remote = capabilities.remote_runners
  // While Maia is switched off its engines do nothing, so the page is about the others; the
  // rows stay on the server and are back with the switch.
  const list = (engines.data ?? []).filter((engine) => maia || engine.kind !== 'maia')
  const hostKnown = status.isSuccess
  const localName = localMachineName(remote)
  const machines = status.data
    ? machineList({
        status: status.data,
        engines: list,
        hosts,
        remoteRunners: remote,
        browser,
        support: browserRunnerSupport(),
      })
    : null

  const asked = readSelection(params)
  const select = (selection: Selection) => setParams(new URLSearchParams(selectionSearch(selection)))
  // A form opens over whatever is picked, and closing it goes back there.
  const toggleView = (view: PaneView) => {
    const next = new URLSearchParams(params)
    if (next.get('open') === view) next.delete('open')
    else next.set('open', view)
    setParams(next)
  }
  const closeView = () => {
    const next = new URLSearchParams(params)
    next.delete('open')
    setParams(next)
  }

  const localPane = (): Pane =>
    machines
      ? { kind: 'machine', machine: machines[0]! }
      : status.isError
        ? { kind: 'unreadable' }
        : { kind: 'loading' }

  const pane = ((): Pane => {
    if (asked.kind === 'view') {
      if (asked.view === 'add-engine' || remote) return { kind: 'view', view: asked.view }
      return localPane()
    }
    if (asked.kind === 'engine') {
      if (engines.isPending) return { kind: 'loading' }
      const engine = list.find((row) => row.id === asked.id)
      return engine ? { kind: 'engine', engine } : localPane()
    }
    if (asked.machine === 'local' || (asked.machine === 'browser' && !remote)) return localPane()
    if (!machines) return status.isError ? localPane() : { kind: 'loading' }
    const machine = findMachine(machines, asked.machine)
    return machine ? { kind: 'machine', machine } : localPane()
  })()

  const selected =
    pane.kind === 'view'
      ? null
      : pane.kind === 'engine'
        ? selectionKey({ kind: 'engine', id: pane.engine.id })
        : pane.kind === 'machine'
          ? selectionKey({ kind: 'machine', machine: pane.machine.key })
          : pane.kind === 'loading'
            ? selectionKey(asked)
            : selectionKey(LOCAL_SELECTION)

  let detail: ReactNode
  if (pane.kind === 'view' && pane.view === 'add-engine') {
    detail = (
      <AddEngineForm
        onCancel={closeView}
        onAdded={(engine) => select({ kind: 'engine', id: engine.id })}
      />
    )
  } else if (pane.kind === 'view' && pane.view === 'add-runner') {
    detail = <CreateRunnerForm onCancel={closeView} />
  } else if (pane.kind === 'view') {
    detail = <RemoteRunnerInfo />
  } else if (pane.kind === 'engine') {
    const machine = machines ? machineOf(machines, pane.engine.id) : undefined
    detail = (
      <EnginePane
        engine={pane.engine}
        host={hosts.get(pane.engine.id)}
        hostKnown={hostKnown}
        roles={byRole.get(pane.engine.id)}
        // Its own fault first (a binary that is gone); else whatever its role is refused
        // with — switched off, its runner away — which the role card links here for.
        problem={
          pane.engine.problem ??
          roles.data?.roles.find(
            (role) => role.engine_id === pane.engine.id && role.configured && !role.available,
          )?.reason
        }
        machine={machine}
        onDeleted={() => select({ kind: 'machine', machine: machine?.key ?? 'local' })}
      />
    )
  } else if (pane.kind === 'machine' && pane.machine.key === 'local' && status.data) {
    detail = (
      <LocalMachinePane
        local={status.data.local}
        name={localName}
        remoteRunners={remote}
        engines={list}
        roles={byRole}
      />
    )
  } else if (pane.kind === 'machine' && pane.machine.key === 'browser') {
    detail = <BrowserRunnerPane runner={pane.machine.runner} />
  } else if (pane.kind === 'machine' && pane.machine.runner) {
    detail = (
      <RunnerPane
        key={pane.machine.runner.id}
        runner={pane.machine.runner}
        onRevoked={() => select(LOCAL_SELECTION)}
      />
    )
  } else if (pane.kind === 'unreadable') {
    detail = (
      <p className="text-label text-dim">
        <Trans>Nothing to show here until the machines can be read.</Trans>
      </p>
    )
  } else {
    detail = (
      <div className="flex flex-col gap-3" data-testid="pane-loading">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  const viewOpen = (view: PaneView) => pane.kind === 'view' && pane.view === view

  return (
    <PageBody>
      <SetPageChrome
        breadcrumb={[{ label: t`Settings`, to: '/settings' }, { label: t`Engines` }]}
        manual="operate/engines"
        actions={
          <Button
            type="button"
            size="sm"
            aria-expanded={viewOpen('add-engine')}
            onClick={() => toggleView('add-engine')}
          >
            <Plus aria-hidden />
            <Trans>Add an engine</Trans>
          </Button>
        }
      />

      <div className="flex max-w-5xl flex-col gap-5">
        <RolesForm
          roles={roles.data}
          engines={list}
          hosts={hosts}
          localName={localName}
          isLoading={roles.isPending}
          error={roles.error}
        />

        {/*
          Headed the way "What runs what" is, so the page reads as two named sections and the
          panel does not start without saying what its list is or that its rows are pressable.
        */}
        <section className="flex flex-col gap-1.5">
          <h2 className="text-data font-semibold text-ink">
            <Trans>Machines and engines</Trans>
          </h2>
          <p className="text-label leading-[1.5] text-dim">
            <Trans>
              Every machine with the engines that run on it. Select one to see and change its
              settings beside the list.
            </Trans>
          </p>
        {/* One panel, two panes; below `md` the list stacks above the pane. */}
        <div
          data-tour="engines"
          className="mt-1 grid overflow-hidden rounded-lg border border-line bg-panel md:min-h-[30rem] md:grid-cols-[17rem_minmax(0,1fr)]"
        >
          <MachineList
            machines={machines}
            engines={list}
            hosts={hosts}
            hostKnown={hostKnown}
            roles={byRole}
            selected={selected}
            onSelect={select}
            statusError={status.error}
            onRetryStatus={() => void status.refetch()}
            enginesError={engines.error}
            onRetryEngines={() => void engines.refetch()}
            footer={
              remote ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-expanded={viewOpen('add-runner')}
                    onClick={() => toggleView('add-runner')}
                  >
                    <Plus aria-hidden />
                    <Trans>Remote runner</Trans>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    aria-label={t`How remote runners work`}
                    title={t`How remote runners work`}
                    aria-expanded={viewOpen('runners-help')}
                    onClick={() => toggleView('runners-help')}
                  >
                    <Info aria-hidden />
                  </Button>
                </>
              ) : undefined
            }
          />
          <div className="flex min-w-0 flex-col gap-4 bg-surface px-4 py-4">{detail}</div>
        </div>
        </section>
      </div>
    </PageBody>
  )
}

/**
 * The remote setup model in one place: an outbound connection, a one-time bearer token and
 * yaml owned by the other machine. The manual chapter has the long form; the screen still
 * needs enough to make the Remote runner button understandable before it is pressed.
 */
function RemoteRunnerInfo() {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-heading font-semibold text-ink">
        <Trans>How remote runners work</Trans>
      </h2>
      <p className="text-label leading-[1.6] text-dim">
        <Trans>
          A runner is a small process on another machine that connects outward to this
          Blunderbase deployment. Registering one mints a token shown once and a paste-ready{' '}
          <span className="font-mono text-soft">runner.yaml</span>. Copy both to that machine,
          set its engine paths in the yaml, and start the runner. It then appears in the list
          with the engines it advertises under it; their paths and options remain read-only
          here because the yaml on that machine is the source of truth.
        </Trans>
      </p>
      <p className="text-label text-faint">
        <Trans>The manual chapter behind Manual, at the foot of the rail, has the setup and the troubleshooting.</Trans>
      </p>
    </section>
  )
}
