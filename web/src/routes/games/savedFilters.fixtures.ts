/** The two saved filters a new library starts with, as the server answers them. */
import type { StoredFilter } from '@/lib/api/types'

export function storedFilter(
  id: number,
  name: string,
  filters: Record<string, unknown>,
): StoredFilter {
  return { id, name, filters, created_at: '2026-12-28T18:00:00Z' }
}

export const SHIPPED_FILTERS: StoredFilter[] = [
  storedFilter(1, 'Losses as black', { color: 'black', outcome: 'loss' }),
  storedFilter(2, 'Blunders', { has_blunders: true }),
]
