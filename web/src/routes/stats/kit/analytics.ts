/**
 * The analytics vocabulary the Dashboard and the Stats page share: the time windows the
 * segmented controls offer, the `/stats/compare` binding, and the small numeric helpers
 * every card formats through.
 *
 * It lives under `src/routes/stats/` because Stats is the analytics home; the Dashboard
 * imports it. If a third screen ever needs it, promote the file to `src/lib/stats/`.
 */
import { t } from '@lingui/core/macro'
import { useQuery } from '@tanstack/react-query'

import * as api from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'
import type { GameFilters, StatsBucket, StatsResponse } from '@/lib/api/types'
import { writeDate, writeDayMonth, writeMonth, type DateFormat } from '@/lib/i18n/dateFormat'

// --- windows --------------------------------------------------------------

export type WindowKey = '7d' | '30d' | '90d' | '1y' | 'all'

/** The design's segmented control is 30d · 90d · 1y; `7d` and `all` extend it. */
export const WINDOW_DAYS: Record<Exclude<WindowKey, 'all'>, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '1y': 365,
}

/**
 * The words on the segmented control.
 *
 * Getters rather than plain values: the labels are translated, and a table filled in at
 * import time would freeze them in whichever language the tab was opened in. Read as
 * `WINDOW_LABELS[key]` either way, so nothing at a call site has to know.
 */
export const WINDOW_LABELS: Record<WindowKey, string> = {
  get '7d'() {
    return t`7d`
  },
  get '30d'() {
    return t`30d`
  },
  get '90d'() {
    return t`90d`
  },
  get '1y'() {
    return t`1y`
  },
  get all() {
    return t`All`
  },
}

/** How a window reads in prose when it ends now. */
export function windowProseNow(window: WindowKey): string {
  switch (window) {
    case '7d':
      return t`the last 7 days`
    case '30d':
      return t`the last 30 days`
    case '90d':
      return t`the last 90 days`
    case '1y':
      return t`the last 12 months`
    case 'all':
      return t`all time`
  }
}

export interface Period {
  since?: string
  until?: string
}

const DAY_MS = 86_400_000

/**
 * Where a window ends.
 *
 * Not always now: a database can be years old (the dev one is from 2016), and "my last 30
 * days" should mean the last 30 days *of play*, not 30 empty days. So the anchor is the
 * newest game whenever that is in the past, and the clock otherwise.
 */
export function anchorOf(lastGame: string | null | undefined, now: Date = new Date()): Date {
  const played = lastGame ? Date.parse(lastGame) : Number.NaN
  if (Number.isNaN(played) || played >= now.getTime()) return now
  return new Date(played)
}

/** `30d` -> `{ since, until }` in the ISO form `/stats` and `/games` take. */
export function windowRange(window: WindowKey, anchor: Date = new Date()): Period {
  if (window === 'all') return {}
  const since = new Date(anchor.getTime() - WINDOW_DAYS[window] * DAY_MS)
  return { since: since.toISOString(), until: anchor.toISOString() }
}

/**
 * "the last 30 days", or "the 30 days to 07.12.2016" when the anchor is in the past — the
 * end written in the reader's date format.
 */
export function windowProse(
  window: WindowKey,
  format: DateFormat,
  anchor: Date = new Date(),
  now: Date = new Date(),
): string {
  if (window === 'all') return windowProseNow('all')
  // A day of slack, so "yesterday evening" still reads as the last N days.
  if (now.getTime() - anchor.getTime() <= DAY_MS) return windowProseNow(window)
  const to = writeDate(anchor, format)
  const days = WINDOW_DAYS[window]
  return t`the ${days} days to ${to}`
}

export const DEFAULT_WINDOWS: WindowKey[] = ['all', '1y', '90d', '30d']

/**
 * `?collection=7` as a collection id, or null for anything that is not one — the scope
 * Stats and the explorer both take from the URL, read the same way on both.
 */
export function parseCollectionParam(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

// --- comparison -----------------------------------------------------------

/**
 * The window immediately before the one `filters` describes, of the same length.
 *
 * Derived from the filters rather than from the clock so that the query key is stable
 * across renders — `new Date()` inside a hook body would rebuild the key every time and
 * refetch forever. Returns null when the filters are not a bounded window.
 */
export function precedingWindow(filters: GameFilters): CompareWindows | null {
  if (!filters.since || !filters.until) return null
  const since = Date.parse(filters.since)
  const until = Date.parse(filters.until)
  if (Number.isNaN(since) || Number.isNaN(until) || until <= since) return null
  const span = until - since
  return {
    then_start: new Date(since - span).toISOString(),
    then_end: filters.since,
    now_start: filters.since,
    now_end: filters.until,
  }
}

export interface CompareWindows {
  then_start: string
  then_end: string
  now_start: string
  now_end: string
}

/**
 * One dimension over the window `filters` names and over the window before it.
 *
 * `/stats/compare` answers with `then`, `now` and a `delta` of every numeric field, so a
 * card reads `now` for its bars and `delta` for the movement next to a number. Disabled
 * when the filters are unbounded — all time has nothing before it.
 */
export function useCompare(
  dimension: string,
  filters: GameFilters = {},
  options: { enabled?: boolean } = {},
) {
  const { enabled = true } = options
  const windows = precedingWindow(filters)
  const query = windows ? { ...filters, dimension, ...windows } : null

  return useQuery({
    queryKey: query ? queryKeys.compare(query) : ['stats', 'compare', 'disabled', dimension],
    queryFn: () => api.comparePeriods(query as NonNullable<typeof query>),
    enabled: enabled && query !== null,
  })
}

// --- reading a bucket -----------------------------------------------------

/**
 * One numeric field off a stats bucket (or off any other open payload — `volume`, a
 * comparison's `delta`). Every dimension is `extra="allow"` on the backend and drops
 * nulls, so a field is read by name and defaulted rather than destructured.
 */
export function num(
  bucket: Record<string, unknown> | undefined | null,
  field: string,
): number | null {
  const value = bucket?.[field]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function numOr(
  bucket: Record<string, unknown> | undefined | null,
  field: string,
  fallback = 0,
): number {
  return num(bucket, field) ?? fallback
}

export function buckets(response: StatsResponse | undefined | null): StatsBucket[] {
  return response?.buckets ?? []
}

export function total(response: StatsResponse | undefined | null): StatsBucket | undefined {
  return response?.total
}

/**
 * Under this many moves a blunder rate is mostly luck: at a usual 7 per 100, anything from 7
 * to 21 blunders in 200 moves is chance. Such a row is drawn faint and never singled out.
 */
export const FEW_MOVES = 200

/** The same for a rate per game, in analysed games. */
export const FEW_GAMES = 10

/** How far over the average a rate has to be before a card makes a point of it, in red. */
export const STANDS_OUT = 1.1

/** Blunders per 100 moves in a classification bucket, or null where nothing was played. */
export function blundersPer100(bucket: StatsBucket | undefined): number | null {
  const moves = numOr(bucket, 'moves')
  return moves > 0 ? (numOr(bucket, 'blunder') / moves) * 100 : null
}

// --- numbers --------------------------------------------------------------

/** `0.4831` -> `48.3` — the backend reports scores and rates as fractions. */
export function asPercent(value: number | null | undefined, digits = 1): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  return Number((value * 100).toFixed(digits))
}

/** `1.6` against a `2.0` baseline -> `−0.4`, with the typographic minus. */
export function formatDelta(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const rounded = Number(value.toFixed(digits))
  if (rounded === 0) return `±${(0).toFixed(digits)}`
  return rounded > 0 ? `+${rounded.toFixed(digits)}` : `−${Math.abs(rounded).toFixed(digits)}`
}

/**
 * Which way a change should read. Fewer blunders is progress, a higher score is progress,
 * so the direction is the caller's to declare.
 */
export function deltaTone(
  value: number | null | undefined,
  lowerIsBetter: boolean,
): 'good' | 'blunder' | 'dim' {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return 'dim'
  const improving = lowerIsBetter ? value < 0 : value > 0
  return improving ? 'good' : 'blunder'
}

/** `12` -> `12`, `1284` -> `1,284`. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString()
}

/**
 * `2016-12-07T13:17:53Z` -> `07.12.` — the day without its year, in the reader's date format,
 * for a tick or a line whose year is plain from around it.
 */
export function shortDate(value: string | null | undefined, format: DateFormat): string {
  if (!value) return '—'
  const stamp = new Date(value)
  if (Number.isNaN(stamp.getTime())) return '—'
  return writeDayMonth(stamp, format)
}

/** `2016-12-07T13:17:53Z` -> `Dec 2016` — the tick for a window long enough that a day
 * without a year says nothing (`writeMonth`). */
export function monthYear(value: string | null | undefined): string {
  if (!value) return '—'
  const stamp = new Date(value)
  if (Number.isNaN(stamp.getTime())) return '—'
  return writeMonth(stamp)
}

/**
 * `2016-12-07T13:17:53Z` -> `07.12.2016` — the tooltip, where there is room to be exact, in
 * the reader's date format.
 */
export function fullDate(value: string | null | undefined, format: DateFormat): string {
  if (!value) return '—'
  const stamp = new Date(value)
  if (Number.isNaN(stamp.getTime())) return '—'
  return writeDate(stamp, format)
}

// --- a trend's periods ----------------------------------------------------

const WEEK_KEY = /^(\d{4})-W(\d{2})$/
const MONTH_KEY = /^(\d{4})-(\d{2})$/
const YEAR_KEY = /^\d{4}$/

/** The Monday an ISO week (`2026-W38`) starts on, as UTC midnight. */
function mondayOf(year: number, week: number): Date {
  // The 4th of January is always in week 1.
  const fourth = new Date(Date.UTC(year, 0, 4))
  const monday = fourth.getUTCDate() - ((fourth.getUTCDay() + 6) % 7) + (week - 1) * 7
  return new Date(Date.UTC(year, 0, monday))
}

/** The key of the period after this one, or null for a key that is not a period's. */
function nextPeriod(key: string): string | null {
  const weekly = WEEK_KEY.exec(key)
  if (weekly) {
    const monday = mondayOf(Number(weekly[1]), Number(weekly[2])).getTime() + 7 * DAY_MS
    // A week belongs to the year its Thursday is in.
    const year = new Date(monday + 3 * DAY_MS).getUTCFullYear()
    const week = Math.round((monday - mondayOf(year, 1).getTime()) / (7 * DAY_MS)) + 1
    return `${year}-W${String(week).padStart(2, '0')}`
  }
  const monthly = MONTH_KEY.exec(key)
  if (monthly) {
    const [year, month] = [Number(monthly[1]), Number(monthly[2])]
    return month === 12
      ? `${year + 1}-01`
      : `${monthly[1]}-${String(month + 1).padStart(2, '0')}`
  }
  return YEAR_KEY.test(key) ? String(Number(key) + 1).padStart(4, '0') : null
}

/**
 * Every period from the first key to the last. The backend answers only for the ones with a
 * game in them, and an axis built from those puts March right after January.
 */
export function everyPeriod(keys: readonly string[]): string[] {
  const last = keys[keys.length - 1]
  if (last === undefined) return []
  const all = [keys[0]!]
  while (all[all.length - 1] !== last) {
    const next = nextPeriod(all[all.length - 1]!)
    // A key this does not know, or one that never reaches the last, is drawn as it came.
    if (next === null || next > last) return [...keys]
    all.push(next)
  }
  return all
}

/**
 * A `rating_trend` bucket key as a tick: `2026-W38` -> the week's Monday in the reader's
 * date format, `2016-12` -> `Dec 2016` (`writeMonth`), a year as it is.
 */
export function periodLabel(key: string, format: DateFormat): string {
  const weekly = WEEK_KEY.exec(key)
  if (weekly) {
    const monday = mondayOf(Number(weekly[1]), Number(weekly[2]))
    return writeDayMonth(
      new Date(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate()),
      format,
    )
  }
  const monthly = MONTH_KEY.exec(key)
  if (monthly) return writeMonth(new Date(Number(monthly[1]), Number(monthly[2]) - 1, 1))
  return key
}

/**
 * Round ticks from at or under `low` to at or over `high`, about `count` steps of them. The
 * chart's domain is their two ends, so the top line is always a labelled one.
 */
export function axisTicks(low: number, high: number, count = 3): number[] {
  const raw = (high - low) / count || Math.max(Math.abs(high), 1) / count
  const size = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((each) => each * size).find((each) => each >= raw * 0.999)!
  const first = Math.floor(low / step + 1e-9)
  const last = Math.max(Math.ceil(high / step - 1e-9), first + 1)
  return Array.from({ length: last - first + 1 }, (_, index) =>
    Number(((first + index) * step).toFixed(6)),
  )
}

/** `"07"` (a `performance_by_hour` key) -> `07:00`. */
export function hourLabel(key: string): string {
  return /^\d{1,2}$/.test(key) ? `${key.padStart(2, '0')}:00` : key
}
