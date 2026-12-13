/**
 * The owner's own-games lenses — speed, days, collection — read from the URL and written
 * back to it, for every screen that counts the owner's games through a position.
 *
 * It began inline in the Explorer. The Repertoire now asks the same question of the same
 * games ("what was played against me here, in blitz, this year"), and two screens parsing
 * the same five params separately is how one of them ends up meaning something else by
 * `period`. So the reading lives here once, and `controls` is exactly what `OwnFilters`
 * takes, so the two screens also show the same three pickers.
 *
 * The params are the Explorer's own (`tc`, `period`, `from`, `to`, `collection`), which is
 * what lets a link between the two screens carry the lens across unchanged — see
 * `OWN_LENS_PARAMS`.
 */
import { useMemo } from 'react'

import { useCollections } from '@/lib/api/queries'
import { SPEEDS } from '@/lib/api/types'
import type { Speed } from '@/lib/api/types'
import type { DayPreset } from '@/lib/days'
import { parseCollectionParam } from '@/routes/stats/kit/analytics'

import {
  formatCsv,
  ownFilterQuery,
  parseDayRange,
  parseOwnSpeeds,
  parsePeriod,
  type DayRange,
} from './reference'

/** The params the lens rides in, for a link that carries it to the other screen. */
export const OWN_LENS_PARAMS = ['tc', 'period', 'from', 'to', 'collection'] as const

/** `changes` onto the URL as lenses: a value sets the param, null removes it. */
export type SetLenses = (changes: Record<string, string | null>) => void

export function useOwnLens(params: URLSearchParams, setLenses: SetLenses) {
  // In params of their own rather than the reference book's (`parseOwnSpeeds` says why).
  const tc = params.get('tc')
  const speeds = useMemo(() => parseOwnSpeeds(tc), [tc])
  const period = parsePeriod(params.get('period'))
  // `?from=&to=`, days typed into the date popover; when set they win over the pick.
  const fromParam = params.get('from')
  const toParam = params.get('to')
  const range = useMemo(() => parseDayRange(fromParam, toParam), [fromParam, toParam])
  // `?collection=`. A collection the list no longer has (deleted since the link was made)
  // is read as none once the list is in, rather than as an empty tree.
  const collectionList = useCollections().data?.collections
  const requested = parseCollectionParam(params.get('collection'))
  const collection =
    collectionList === undefined || collectionList.some((entry) => entry.id === requested)
      ? requested
      : null
  const filter = useMemo(
    () => ownFilterQuery(speeds, period, collection, range),
    [speeds, period, collection, range],
  )

  return {
    /** What `/explorer` and `/positions/occurrences` are sent. */
    filter,
    period,
    range,
    /** Whether any lens narrows the games at all. */
    narrowed: Object.keys(filter).length > 0,
    /** `OwnFilters`' props, whole. */
    controls: {
      speeds,
      period,
      range,
      collections: collectionList,
      collection,
      onSpeeds: (next: Speed[]) =>
        setLenses({ tc: next.length === SPEEDS.length ? null : formatCsv(next) }),
      // A quick pick and typed days are one lens: choosing either clears the other.
      onPeriod: (next: DayPreset | null) => setLenses({ period: next, from: null, to: null }),
      onRange: (next: DayRange | null) =>
        setLenses({ period: null, from: next?.from ?? null, to: next?.to ?? null }),
      onCollection: (next: number | null) =>
        setLenses({ collection: next === null ? null : String(next) }),
    },
  }
}
