/**
 * What the Stats page is counting, as its address: `/stats?window=1y&color=white&speed=blitz`.
 *
 * It was component state, all but the collection, until the rows became links. A list of the
 * 66 hung pieces has to be over the same games as the row that said 66, and Back from it has
 * to land on the page it was opened from, so the filters travel in the URL and both screens
 * read them here. A default is left out, so an untouched page is still `/stats`.
 */
import { SPEEDS } from '@/lib/api/types'
import type { Color, Speed } from '@/lib/api/types'
import { ERROR_KINDS } from '@/lib/chess/errorKinds'
import { paramsFromFilters } from '@/routes/games/filters'

import { DEFAULT_WINDOWS, WINDOW_DAYS, parseCollectionParam, type WindowKey } from './kit/analytics'

export type ColorChoice = 'both' | Color

export interface StatsScope {
  window: WindowKey
  color: ColorChoice
  /** Every speed on is the same question as no speed filter. */
  speeds: readonly Speed[]
  collection: number | null
}

const DEFAULT_WINDOW: WindowKey = '90d'

export function scopeFromParams(params: URLSearchParams): StatsScope {
  const window = params.get('window') as WindowKey
  const color = params.get('color')
  const named = params.get('speed')?.split(',') ?? []
  const speeds = SPEEDS.filter((speed) => named.includes(speed))
  return {
    window: DEFAULT_WINDOWS.includes(window) ? window : DEFAULT_WINDOW,
    color: color === 'white' || color === 'black' ? color : 'both',
    speeds: speeds.length > 0 ? speeds : SPEEDS,
    collection: parseCollectionParam(params.get('collection')),
  }
}

/** Write `scope` into `params`, leaving everything else there alone. */
export function writeScope(params: URLSearchParams, scope: StatsScope): URLSearchParams {
  const put = (key: string, value: string | null) =>
    value === null ? params.delete(key) : params.set(key, value)
  put('window', scope.window === DEFAULT_WINDOW ? null : scope.window)
  put('color', scope.color === 'both' ? null : scope.color)
  put('speed', scope.speeds.length === SPEEDS.length ? null : scope.speeds.join(','))
  put('collection', scope.collection === null ? null : String(scope.collection))
  return params
}

export function windowDays(window: WindowKey): number | undefined {
  return window === 'all' ? undefined : WINDOW_DAYS[window]
}

/** The scope as `/stats/dashboard` and `/stats/blunders` both take it. */
export function scopeQuery({ window, color, speeds, collection }: StatsScope) {
  const days = windowDays(window)
  return {
    ...(days === undefined ? {} : { days }),
    ...(color === 'both' ? {} : { color }),
    ...(speeds.length === SPEEDS.length ? {} : { speed: speeds }),
    ...(collection === null ? {} : { collection }),
  }
}

export function statsPath(scope: StatsScope): string {
  const query = writeScope(new URLSearchParams(), scope).toString()
  return query ? `/stats?${query}` : '/stats'
}

// --- the row a list was opened from ----------------------------------------

/** The cards whose rows are blunders, by the parameter that names a row of theirs. */
export const FACETS = ['kind', 'phase', 'piece', 'clock'] as const
export type Facet = (typeof FACETS)[number]

/** One row: which card, and the backend's key for the row. */
export interface BlunderRow {
  facet: Facet
  key: string
}

const KNOWN: Record<Facet, readonly string[]> = {
  kind: ERROR_KINDS.map(({ key }) => key),
  phase: ['opening', 'middlegame', 'endgame'],
  piece: ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'],
  clock: ['<10s', '<30s', '<60s', '>=60s'],
}

/** The row an address names; null for the list of every blunder. */
export function rowFromParams(params: URLSearchParams): BlunderRow | null {
  for (const facet of FACETS) {
    const key = params.get(facet)
    if (key !== null && KNOWN[facet].includes(key)) return { facet, key }
  }
  return null
}

export function blundersPath(scope: StatsScope, row: BlunderRow): string {
  const params = new URLSearchParams({ [row.facet]: row.key })
  return `/stats/blunders?${writeScope(params, scope).toString()}`
}

/**
 * The games behind a speed row: the library, which filters by speed already. Its dates are
 * whole days, so the first day of the window comes along entire.
 */
export function speedGamesPath(
  scope: StatsScope,
  speed: string,
  since: string | null | undefined,
  until: string | null | undefined,
): string | undefined {
  const known = SPEEDS.find((each) => each === speed)
  if (!known) return undefined
  const params = paramsFromFilters({
    speed: known,
    ...(scope.color === 'both' ? {} : { color: scope.color }),
    ...(scope.collection === null ? {} : { collection: scope.collection }),
    ...(since ? { since: since.slice(0, 10) } : {}),
    ...(until ? { until: until.slice(0, 10) } : {}),
  })
  return `/games?${params.toString()}`
}
