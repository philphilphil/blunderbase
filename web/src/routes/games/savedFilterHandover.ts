/**
 * The one-time move of the saved filters a browser used to keep itself.
 *
 * Until they were stored on the server they lived in `localStorage`, one list per browser.
 * The first signed-in load after the update posts that list and then forgets it, so nobody
 * loses a filter and a second browser adds its own to the first's. The key goes only once the
 * server has answered for every entry: a load that is cut off, or a server that is down,
 * leaves the list where it was for the next one. Posting a cut twice is harmless, because the
 * server answers a cut it already has with the row it has.
 *
 * Not on the read-only demo, which would refuse every one of them.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { ApiError } from '@/lib/api/client'
import * as api from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'
import type { StoredFilterCreate } from '@/lib/api/types'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import { legibleFilters, MAX_LABEL_LENGTH } from './savedFilters'

export const SAVED_FILTERS_KEY = 'blunderbase.savedFilters'

/** One stored entry as the server takes it, or null for anything that is not one. */
function parseEntry(value: unknown): StoredFilterCreate | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { label?: unknown; filters?: unknown }
  if (typeof row.label !== 'string' || !row.filters || typeof row.filters !== 'object') return null
  const name = row.label.trim().slice(0, MAX_LABEL_LENGTH)
  const filters = legibleFilters(row.filters)
  return name && filters ? { name, filters: { ...filters } } : null
}

function parseEntries(raw: string): StoredFilterCreate[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map(parseEntry).filter((entry) => entry !== null)
  } catch {
    return []
  }
}

/** Post this browser's list, in its order, then forget it. True when there was one to move. */
export async function handOverSavedFilters(
  save: (body: StoredFilterCreate) => Promise<unknown> = api.saveFilter,
): Promise<boolean> {
  try {
    const raw = window.localStorage.getItem(SAVED_FILTERS_KEY)
    if (raw === null) return false
    for (const entry of parseEntries(raw)) {
      try {
        await save(entry)
      } catch (cause) {
        // One the server will never take must not hold the others back on every load.
        if (!(cause instanceof ApiError && cause.status === 422)) return false
      }
    }
    window.localStorage.removeItem(SAVED_FILTERS_KEY)
    return true
  } catch {
    // Storage disabled: there is no list to move.
    return false
  }
}

/** Mounted by the shell, which is what a signed-in tab mounts. */
export function useSavedFilterHandover(): void {
  const client = useQueryClient()
  const { read_only: demo } = useRuntimeCapabilities()
  useEffect(() => {
    if (demo) return
    void handOverSavedFilters().then((moved) => {
      if (moved) void client.invalidateQueries({ queryKey: queryKeys.savedFilters() })
    })
  }, [client, demo])
}
