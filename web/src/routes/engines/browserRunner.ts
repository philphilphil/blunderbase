/**
 * Page-local wording for the browser runner, kept out of the component so the sentences it
 * puts on screen can be read — and asserted — on their own. The same split `runners.ts`
 * makes for the machines below it.
 *
 * The engine row is the one line that has to earn its place. A runner in a browser looks
 * exactly like a runner on a machine in every list this app already has, so its row says
 * the three things that are only true here: it is *this browser*, it has as many threads as
 * the page was allowed, and whether it was allowed any. `1 thread (not isolated)` is not a
 * decoration — it is the difference between an engine at full speed and one at an eighth of
 * it, and the cause (a proxy stripping COOP/COEP) is not something the owner would ever
 * guess from a run that is merely slow.
 */
import { plural, t } from '@lingui/core/macro'

import type { RunnerResponse } from '@/lib/api/types'
import type { BrowserRunnerState, RunnerSupport } from '@/lib/runner'

export type BrowserTone = 'connected' | 'working' | 'degraded' | 'away' | 'bad'

export interface BrowserStatus {
  label: string
  tone: BrowserTone
}

/** What the status pill says, and how loudly. */
export function statusLabel(state: BrowserRunnerState): BrowserStatus {
  switch (state.phase) {
    case 'off':
      return { label: t`not running`, tone: 'away' }
    case 'starting':
      return { label: t`loading the engine`, tone: 'working' }
    case 'connecting':
      return { label: t`connecting`, tone: 'working' }
    case 'retrying':
      return { label: t`reconnecting`, tone: 'degraded' }
    case 'refused':
      return { label: t`stopped`, tone: 'bad' }
    default:
      return state.activeRuns > 0
        ? {
            label: plural(state.activeRuns, {
              one: 'analysing a game',
              other: 'analysing # games',
            }),
            tone: 'connected',
          }
        : { label: t`connected · idle`, tone: 'connected' }
  }
}

/**
 * `Stockfish 18 · browser · 8 threads`, or `… · 1 thread (not isolated)`.
 *
 * "browser" where every other engine row shows a path: the backend puts `path_scheme:
 * "wasm"` on the row precisely so no client has to parse `wasm:stockfish-18` and pretend it
 * is a file. There is no filesystem to name here.
 */
export function engineLabel(state: BrowserRunnerState): string {
  const name = state.engineName ?? 'Stockfish'
  const threads = plural(state.threads, { one: '# thread', other: '# threads' })
  // Two whole sentences rather than one plus an appended fragment: "(not isolated)" is the
  // half a translator most needs to see attached to what it qualifies.
  return state.isolated
    ? t`${name} · browser · ${threads}`
    : t`${name} · browser · ${threads} (not isolated)`
}

/** Whether the row can say anything about an engine yet. */
export function hasEngine(state: BrowserRunnerState): boolean {
  return state.engineName !== null
}

/**
 * The dot beside "This browser", in the list and on its pane: grey while there is nothing
 * to be alive (unsupported, or not installed), otherwise the status pill's own tone.
 */
export function browserTone(state: BrowserRunnerState, support: RunnerSupport): BrowserTone {
  if (!support.supported || state.runnerId === null) return 'away'
  return statusLabel(state).tone
}

/**
 * `used/slots` from this browser's own row in `/runners/status` once it is there; an
 * install the server has not reported yet is its one slot, and no install is a dash.
 */
export function browserInUse(state: BrowserRunnerState, runner: RunnerResponse | undefined): string {
  if (state.runnerId === null) return '—'
  if (!runner) return '1'
  return `${runner.busy + runner.streams}/${runner.slots}`
}
