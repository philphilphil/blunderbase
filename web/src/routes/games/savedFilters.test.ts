import { describe, expect, it } from 'vitest'

import { savedFiltersFrom, suggestLabel } from './savedFilters'
import { SHIPPED_FILTERS, storedFilter } from './savedFilters.fixtures'

describe('savedFiltersFrom', () => {
  it('reads the rows as they are, in the order they came', () => {
    const wins = storedFilter(5, 'League wins', { collection: 7, rated: true, outcome: 'win' })
    expect(savedFiltersFrom([...SHIPPED_FILTERS, wins])).toEqual([
      { id: 1, name: 'Losses as black', filters: { color: 'black', outcome: 'loss' } },
      { id: 2, name: 'Blunders', filters: { has_blunders: true } },
      { id: 5, name: 'League wins', filters: { collection: 7, rated: true, outcome: 'win' } },
    ])
  })

  /** A row from another version: it must neither crash the rail nor replay as "all games". */
  it('reads a key this build does not have as what is left, and drops a row with nothing left', () => {
    const rows = [
      storedFilter(1, 'Black, no deep', { color: 'black', deep_analyzed: false }),
      storedFilter(2, 'No deep pass', { deep_analyzed: false }),
      storedFilter(3, 'Green', { color: 'green' }),
    ]
    expect(savedFiltersFrom(rows)).toEqual([
      { id: 1, name: 'Black, no deep', filters: { color: 'black' } },
    ])
  })
})

describe('suggestLabel', () => {
  it('reads back what the chips over the table say', () => {
    expect(suggestLabel({ color: 'black', outcome: 'loss' })).toBe('black · loss')
  })

  it('is empty when nothing is filtered', () => {
    expect(suggestLabel({})).toBe('')
  })

  it('suggests the collection by name when the lookup knows it', () => {
    const names = (id: number) => (id === 7 ? '45-45 League' : undefined)
    expect(suggestLabel({ collection: 7, outcome: 'loss' }, names)).toBe('loss · 45-45 League')
  })
})
