/**
 * The model Settings › Engines draws: machines, each with the engines that run on it, and
 * which one of them — or which engine — the detail pane is showing.
 *
 * Kept out of the components for the same reason `runners.ts` and `roles.ts` are: the list,
 * the panes and the role pickers all name the same machines, and one spelling of "This
 * server or PC" read from one place is how they keep agreeing. Pure apart from the global
 * `t`, so the grouping can be asserted on its own.
 *
 * **The selection lives in the URL** (`?engine=<id>`, `?machine=local|browser|<runnerId>`,
 * `?open=add-engine|add-runner|runners-help`), so a reload and a link — the rail's engine
 * lines, a "Runs on" link, the budget warning naming an engine — land on the same item.
 * Anything this page cannot resolve falls back to the local machine, which is also where
 * the page opens: it holds the one number most visits are about.
 */
import { t } from '@lingui/core/macro'

import type { StatusDotTone } from '@/components/badges/StatusDot'
import type { EngineResponse, RunnerResponse, RunnersStatus } from '@/lib/api/types'
import { localMachineName, type EngineHost } from '@/lib/engines/hosts'
import type { BrowserRunnerState, RunnerSupport } from '@/lib/runner'

import { browserInUse, browserTone, type BrowserTone } from './browserRunner'
import { statusLabel, type RunnerTone } from './runners'

/** The page's own address; every selection is a search on it. */
export const ENGINES_PATH = '/settings/engines'

/** Which machine: the host Blunderbase runs on, this browser, or a runner by id. */
export type MachineKey = 'local' | 'browser' | number

/** What the detail pane may hold besides a machine or an engine. */
export type PaneView = 'add-engine' | 'add-runner' | 'runners-help'

const VIEWS: readonly PaneView[] = ['add-engine', 'add-runner', 'runners-help']

export type Selection =
  | { kind: 'machine'; machine: MachineKey }
  | { kind: 'engine'; id: number }
  | { kind: 'view'; view: PaneView }

export const LOCAL_SELECTION: Selection = { kind: 'machine', machine: 'local' }

function positiveInt(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null
  const value = Number.parseInt(raw, 10)
  return value > 0 ? value : null
}

/**
 * What the address asks for, before anything is known about whether it exists. `open`
 * wins over the rest so a form can be opened over whatever was selected and closing it
 * returns there; anything unreadable is the local machine.
 */
export function readSelection(params: URLSearchParams): Selection {
  const view = params.get('open')
  if (view && (VIEWS as readonly string[]).includes(view)) {
    return { kind: 'view', view: view as PaneView }
  }
  const engine = positiveInt(params.get('engine'))
  if (engine !== null) return { kind: 'engine', id: engine }
  const machine = params.get('machine')
  if (machine === 'browser') return { kind: 'machine', machine: 'browser' }
  const runner = positiveInt(machine)
  if (runner !== null) return { kind: 'machine', machine: runner }
  return LOCAL_SELECTION
}

/** The search that selects this; the local machine is the bare page. */
export function selectionSearch(selection: Selection): string {
  if (selection.kind === 'view') return `?open=${selection.view}`
  if (selection.kind === 'engine') return `?engine=${selection.id}`
  if (selection.machine === 'local') return ''
  return `?machine=${selection.machine}`
}

/** A link to one item on the page, from anywhere in the app. */
export function selectionHref(selection: Selection): string {
  return `${ENGINES_PATH}${selectionSearch(selection)}`
}

export function engineHref(id: number): string {
  return selectionHref({ kind: 'engine', id })
}

export function machineHref(machine: MachineKey): string {
  return selectionHref({ kind: 'machine', machine })
}

/** One string per item, so the list can say which row the pane belongs to. */
export function selectionKey(selection: Selection): string {
  if (selection.kind === 'view') return `view:${selection.view}`
  if (selection.kind === 'engine') return `engine:${selection.id}`
  return `machine:${selection.machine}`
}

/** The local host's name is shared with the rest of the app (`lib/engines/hosts`). */
export { localMachineName }

export function browserMachineName(): string {
  return t`This browser`
}

const RUNNER_DOT: Record<RunnerTone, StatusDotTone> = {
  connected: 'healthy',
  degraded: 'degraded',
  away: 'away',
}

const BROWSER_DOT: Record<BrowserTone, StatusDotTone> = {
  connected: 'healthy',
  working: 'working',
  degraded: 'degraded',
  away: 'away',
  bad: 'bad',
}

export function runnerDot(runner: RunnerResponse): StatusDotTone {
  return RUNNER_DOT[statusLabel(runner).tone]
}

export function browserDot(state: BrowserRunnerState, support: RunnerSupport): StatusDotTone {
  return BROWSER_DOT[browserTone(state, support)]
}

export interface EngineState {
  label: string
  dot: StatusDotTone
}

/**
 * Whether an engine is doing its work, as a dot and a word. "On" is deliberately narrower
 * than "available": the roster knows the enabled flag and the runner's connection, but a
 * missing local binary is reported authoritatively by "What runs what" when that engine is
 * assigned, so calling every enabled row "Ready" would overclaim. Until `/runners/status`
 * has answered, nothing is claimed at all.
 */
export function engineState(
  engine: EngineResponse,
  host: EngineHost | undefined,
  hostKnown: boolean,
): EngineState {
  if (!hostKnown) return { label: t`Checking…`, dot: 'away' }
  if (!engine.enabled) return { label: t({ message: 'Off', context: 'engine state' }), dot: 'away' }
  if (host?.runnerId != null && !host.connected) return { label: t`Host away`, dot: 'degraded' }
  if (host?.transport === 'poll' && engine.kind === 'uci') {
    return { label: t`Queue only`, dot: 'degraded' }
  }
  return { label: t({ message: 'On', context: 'engine state' }), dot: 'healthy' }
}

export interface Machine {
  key: MachineKey
  name: string
  dot: StatusDotTone
  /** `used/slots`, the list's one number per machine. */
  inUse: string
  /** The `/engines` rows whose binary is on this machine, roster order. */
  engines: EngineResponse[]
  /** The runner row behind it — a remote runner's, or this browser's once installed. */
  runner?: RunnerResponse
}

/**
 * Every machine the page lists, in the order it lists them: this host, this browser (only
 * where runners exist at all, and also before anything is installed, so its pane can offer
 * the install), then each remote runner. An engine `/runners/status` does not place is
 * this host's — the status read lists every local binary, so that is a row the read has
 * not caught up with, and it is this host that would run it.
 */
export function machineList({
  status,
  engines,
  hosts,
  remoteRunners,
  browser,
  support,
}: {
  status: RunnersStatus
  engines: EngineResponse[]
  hosts: Map<number, EngineHost>
  remoteRunners: boolean
  browser: BrowserRunnerState
  support: RunnerSupport
}): Machine[] {
  const local = status.local
  const used = local.busy + local.streams + (local.searches ?? 0)
  const onRunner = (runnerId: number) =>
    engines.filter((engine) => hosts.get(engine.id)?.runnerId === runnerId)

  const machines: Machine[] = [
    {
      key: 'local',
      name: localMachineName(remoteRunners),
      dot: local.workers ? 'healthy' : 'degraded',
      inUse: `${used}/${local.slots ?? '?'}`,
      engines: engines.filter((engine) => (hosts.get(engine.id)?.runnerId ?? null) === null),
    },
  ]
  if (!remoteRunners) return machines

  const browserRow = status.runners.find((runner) => runner.id === browser.runnerId)
  machines.push({
    key: 'browser',
    name: browserMachineName(),
    dot: browserDot(browser, support),
    inUse: browserInUse(browser, browserRow),
    engines: browser.runnerId === null ? [] : onRunner(browser.runnerId),
    runner: browserRow,
  })
  for (const runner of status.runners) {
    if (runner.id === browser.runnerId) continue
    machines.push({
      key: runner.id,
      name: runner.name,
      dot: runnerDot(runner),
      inUse: `${runner.busy + runner.streams}/${runner.slots}`,
      engines: onRunner(runner.id),
      runner,
    })
  }
  return machines
}

/** The machine an engine is listed under, if the list knows it. */
export function machineOf(machines: Machine[], engineId: number): Machine | undefined {
  return machines.find((machine) => machine.engines.some((engine) => engine.id === engineId))
}

/** A machine by key; a runner this browser holds the token for is `browser`, not a runner. */
export function findMachine(machines: Machine[], key: MachineKey): Machine | undefined {
  return machines.find(
    (machine) =>
      machine.key === key ||
      (typeof key === 'number' && machine.key === 'browser' && machine.runner?.id === key),
  )
}
