import { describe, expect, it } from 'vitest'

import {
  clearGroup,
  filterCount,
  filtersFromParams,
  groupSummary,
  paramsFromFilters,
  prune,
  toNoteExportQuery,
  toNoteQuery,
  toggleSymbolFilter,
  toggleTag,
} from './filters'

describe('filtersFromParams', () => {
  it('reads every filter the notes route takes', () => {
    const params = new URLSearchParams(
      'q=rook+endgame&tag=endgame&tag=rooks&scope=position&game=412&since=2026-01-01&until=2026-02-01' +
        '&opponent=maia&outcome=loss&source=mcp',
    )
    expect(filtersFromParams(params)).toEqual({
      text: 'rook endgame',
      tags: ['endgame', 'rooks'],
      scope: 'position',
      game_id: 412,
      since: '2026-01-01',
      until: '2026-02-01',
      opponent: 'maia',
      outcome: 'loss',
      source: 'mcp',
    })
  })

  it('drops values it cannot trust rather than passing them to the API', () => {
    const params = new URLSearchParams(
      'q=+&scope=sideways&game=-3&since=yesterday&until=2026-13&opponent=+&outcome=won&source=fax',
    )
    expect(filtersFromParams(params)).toEqual({})
  })

  it('dedupes and trims the tags', () => {
    const params = new URLSearchParams('tag=endgame&tag=+endgame+&tag=&tag=rooks')
    expect(filtersFromParams(params).tags).toEqual(['endgame', 'rooks'])
  })
})

describe('paramsFromFilters', () => {
  it('round-trips through the URL', () => {
    const filters = {
      text: 'zwischenzug',
      tags: ['tactics', 'blunder'],
      symbols: ['+−', '!?', '★'],
      scope: 'line' as const,
      game_id: 7,
      since: '2026-03-01',
      until: '2026-03-31',
      opponent: 'kn1ght',
      outcome: 'draw' as const,
      source: 'live' as const,
    }
    expect(filtersFromParams(paramsFromFilters(filters))).toEqual(filters)
  })

  it('carries the highlighted note along, so a chip change does not lose it', () => {
    const params = paramsFromFilters({ scope: 'game' }, { note: 12 })
    expect(params.get('note')).toBe('12')
    expect(params.get('scope')).toBe('game')
    // …and leaves it out when there is none.
    expect(paramsFromFilters({ scope: 'game' }, { note: null }).has('note')).toBe(false)
    expect(paramsFromFilters({ scope: 'game' }).has('note')).toBe(false)
  })

  it('writes one tag= per tag', () => {
    expect(paramsFromFilters({ tags: ['a', 'b'] }).getAll('tag')).toEqual(['a', 'b'])
  })
})

describe('the symbol filter', () => {
  it('reads and writes one symbol= per sign, trimmed and deduped', () => {
    const params = new URLSearchParams([
      ['symbol', '??'],
      ['symbol', ' ?? '],
      ['symbol', '+−'],
      ['symbol', ''],
    ])
    expect(filtersFromParams(params).symbols).toEqual(['??', '+−'])
    expect(paramsFromFilters({ symbols: ['??', '+−'] }).getAll('symbol')).toEqual(['??', '+−'])
  })

  it('goes to the listing and the export under `symbols`', () => {
    expect(toNoteExportQuery({ symbols: ['!'] })).toEqual({ symbols: ['!'] })
    expect(toNoteQuery({ symbols: ['!'] }, 50)).toEqual({ symbols: ['!'], limit: 50 })
  })

  it('toggles one sign, summarises it and clears the group', () => {
    expect(toggleSymbolFilter({ symbols: ['!'] }, '→').symbols).toEqual(['!', '→'])
    expect(toggleSymbolFilter({ symbols: ['!'] }, '!')).toEqual({})
    expect(groupSummary('symbols', {})).toBeNull()
    expect(groupSummary('symbols', { symbols: ['??'] })).toBe('??')
    expect(groupSummary('symbols', { symbols: ['??', '→'] })).toBe('2 symbols')
    expect(clearGroup({ text: 'pin', symbols: ['??'] }, 'symbols')).toEqual({ text: 'pin' })
  })
})

describe('prune and filterCount', () => {
  it('treats an empty tag list as no filter at all', () => {
    expect(prune({ tags: [] })).toEqual({})
    expect(filterCount({ tags: [], text: '' })).toBe(0)
  })

  it('counts a date range as one filter per end', () => {
    expect(filterCount({ since: '2026-01-01', until: '2026-02-01' })).toBe(2)
  })
})

describe('toNoteQuery', () => {
  it('renames the free text and widens `until` to the end of its day', () => {
    expect(toNoteQuery({ text: 'pin', until: '2026-02-01' }, 50)).toEqual({
      query: 'pin',
      until: '2026-02-01T23:59:59',
      limit: 50,
    })
  })

  it('passes the game filters through under their own names', () => {
    expect(toNoteExportQuery({ opponent: 'maia', outcome: 'win', source: 'web' })).toEqual({
      opponent: 'maia',
      outcome: 'win',
      source: 'web',
    })
  })

  it('exports without a page size — the document is capped by the backend', () => {
    expect(toNoteExportQuery({ scope: 'free' })).toEqual({ scope: 'free' })
    expect('limit' in toNoteExportQuery({ scope: 'free' })).toBe(false)
  })
})

describe('the chips', () => {
  it('summarises a group only when it is set', () => {
    expect(groupSummary('tags', {})).toBeNull()
    expect(groupSummary('tags', { tags: ['endgame'] })).toBe('endgame')
    expect(groupSummary('tags', { tags: ['endgame', 'rooks'] })).toBe('2 tags')
    expect(groupSummary('scope', { scope: 'position' })).toBe('on a position')
    expect(groupSummary('game', { game_id: 9 })).toBe('#9')
    expect(groupSummary('opponent', { opponent: 'maia' })).toBe('maia')
    expect(groupSummary('outcome', { outcome: 'loss' })).toBe('games lost')
    expect(groupSummary('source', { source: 'mcp' })).toBe('assistant')
    expect(groupSummary('date', { since: '2026-01-01' })).toBe('from 2026-01-01')
    expect(groupSummary('date', { until: '2026-01-01' })).toBe('until 2026-01-01')
  })

  it('clears a whole group, both ends of the date included', () => {
    const filters = { text: 'pin', since: '2026-01-01', until: '2026-02-01' }
    expect(clearGroup(filters, 'date')).toEqual({ text: 'pin' })
  })

  it('toggles one tag and keeps the rest', () => {
    expect(toggleTag({ tags: ['a'] }, 'b').tags).toEqual(['a', 'b'])
    expect(toggleTag({ tags: ['a', 'b'] }, 'a').tags).toEqual(['b'])
    expect(toggleTag({ tags: ['a'] }, 'a')).toEqual({})
  })
})
