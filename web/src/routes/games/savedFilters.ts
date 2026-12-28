/**
 * Design 2b's "Saved filters": the cuts of the library worth one click, in the rail's
 * Filters fold and in `⌘K`, put there by the filter row's "Save filter…".
 *
 * They are rows on the server (`backend/services/saved_filters.py`), so they follow the owner
 * to every browser and are in the backup. "Losses as black" and "Blunders", which a new
 * library starts with, are rows like the rest: nothing here knows them, their names are plain
 * text in every language, and once forgotten they stay gone.
 *
 * A saved filter is only ever a query string over the vocabulary in `./filters`: it is
 * replayed as a link, so it survives a reload and works in a new tab.
 */
import { useMemo } from 'react'

import { useStoredFilters } from '@/lib/api/queries'
import type { StoredFilter } from '@/lib/api/types'

import {
  FILTER_GROUPS,
  filtersFromParams,
  groupSummary,
  paramsFromFilters,
  prune,
  type CollectionNames,
  type LibraryFilters,
} from './filters'

export interface SavedFilter {
  id: number
  name: string
  filters: LibraryFilters
}

/** The server's own limit (`NAME_MAX`). */
export const MAX_LABEL_LENGTH = 40

/**
 * Filters from outside this build — another version's row, an old browser's entry — as what
 * they can still mean here. Through the query string and back rather than trusting the
 * object: that is the one reading that drops a key the table does not have and a value it
 * does not accept. Null when nothing is left, which would be a second "all games".
 */
export function legibleFilters(filters: object): LibraryFilters | null {
  const legible = filtersFromParams(paramsFromFilters(prune(filters as LibraryFilters)))
  return Object.keys(legible).length === 0 ? null : legible
}

export function savedFiltersFrom(rows: readonly StoredFilter[]): SavedFilter[] {
  return rows.flatMap(({ id, name, filters }) => {
    const legible = legibleFilters(filters)
    return legible ? [{ id, name, filters: legible }] : []
  })
}

/** Every saved filter in the order they were saved; undefined until the server answers. */
export function useSavedFilters(): SavedFilter[] | undefined {
  const rows = useStoredFilters().data?.filters
  return useMemo(() => (rows ? savedFiltersFrom(rows) : undefined), [rows])
}

/**
 * The name the save box starts with: what the chips over the table already say, so the
 * common case is one click. `Colour: black` and `Result: loss` become `black · loss`. A cut
 * inside a collection names it, so the lookup the Collection chip uses is passed on.
 */
export function suggestLabel(filters: LibraryFilters, collectionName?: CollectionNames): string {
  const parts = FILTER_GROUPS.map((group) => groupSummary(group, filters, collectionName)).filter(
    (part): part is string => part !== null,
  )
  const suggestion = parts.join(' · ')
  return suggestion.length > MAX_LABEL_LENGTH
    ? `${suggestion.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…`
    : suggestion
}
