import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  advanceBlunders,
  advanceTrail,
  blunderLeftAt,
  rememberBlunders,
  rememberTrail,
  resetTrail,
  useBlunderTrail,
  useGameTrail,
  useLibraryAddress,
  useLibraryOrigin,
} from './gameTrail'

/** The library, in the order the table put it in. The stub serves windows of this. */
const LIBRARY = [11, 12, 13, 14, 15]
let asked: URL[] = []

function stubFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    asked.push(url)
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 25)
    const games = LIBRARY.slice(offset, offset + limit).map((id) => ({ id }))
    return new Response(JSON.stringify({ games, total: LIBRARY.length }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return createElement(QueryClientProvider, { client }, children)
}

async function at(id: number | null) {
  const { result } = renderHook(() => useGameTrail(id), { wrapper })
  await waitFor(() => expect(result.current).not.toBeUndefined())
  return result
}

beforeEach(() => {
  asked = []
  resetTrail()
  vi.stubGlobal('fetch', stubFetch())
})

afterEach(() => vi.unstubAllGlobals())

describe('the game trail', () => {
  it('says nothing until a run has been opened from', async () => {
    const result = await at(14)
    expect(result.current).toBeNull()
    // And asks the backend nothing at all.
    expect(asked).toHaveLength(0)
  })

  it('names the games either side, asking for a window of three', async () => {
    rememberTrail({ query: { order: 'played_at' }, offset: 2, gameId: 13 })
    const result = await at(13)

    await waitFor(() => expect(result.current).toEqual({ previous: 12, next: 14 }))
    expect(asked[0]!.searchParams.get('offset')).toBe('1')
    expect(asked[0]!.searchParams.get('limit')).toBe('3')
    // The sort the table was showing goes with it, or "the next game" would mean something
    // else on the game screen than it did in the table.
    expect(asked[0]!.searchParams.get('order')).toBe('played_at')
  })

  it('offers nothing backwards at the top of the library', async () => {
    rememberTrail({ query: {}, offset: 0, gameId: 11 })
    const result = await at(11)

    await waitFor(() => expect(result.current).toEqual({ previous: null, next: 12 }))
    expect(asked[0]!.searchParams.get('offset')).toBe('0')
  })

  it('offers nothing forwards at the end of it', async () => {
    rememberTrail({ query: {}, offset: 4, gameId: 15 })
    const result = await at(15)

    await waitFor(() => expect(result.current).toEqual({ previous: 14, next: null }))
  })

  it('walks off the end of the page it started on', async () => {
    // Opened from a 3-row page: the last row of it, offset 2. Stepping on twice leaves that
    // page behind and keeps going, which is the whole point of holding the query and not
    // the page's ids.
    rememberTrail({ query: {}, offset: 2, gameId: 13 })
    advanceTrail(1, 14)
    const result = await at(14)

    await waitFor(() => expect(result.current).toEqual({ previous: 13, next: 15 }))
  })

  it('offers nothing for a game that is not the one the run is about', async () => {
    rememberTrail({ query: {}, offset: 2, gameId: 13 })

    // Opened from the dashboard, a note, the palette or a link.
    expect((await at(77)).current).toBeNull()
    expect((await at(null)).current).toBeNull()
  })

  it('says nothing rather than guessing when the game has moved out of the window', async () => {
    // A stale offset — games imported or deleted since the table was drawn. The window
    // comes back without this game in it, and two arrows pointing at strangers would be
    // worse than none.
    rememberTrail({ query: {}, offset: 0, gameId: 14 })
    const result = await at(14)

    await waitFor(() => expect(result.current).toEqual({ previous: null, next: null }))
  })
})

describe('the library address', () => {
  function address(id: number | null) {
    return renderHook(() => useLibraryAddress(id)).result
  }

  it('is the bare library for a game not opened from it', () => {
    expect(address(14).current).toBe('/games')
    rememberTrail({ query: {}, offset: 2, gameId: 13 })
    // A run without an address (or about another game) still leads to the bare library.
    expect(address(13).current).toBe('/games')
    expect(address(77).current).toBe('/games')
  })

  it('goes back to the filters, sort and page the game was opened from', () => {
    rememberTrail({
      query: {},
      offset: 27,
      gameId: 13,
      library: { search: 'color=black&order=black&page=2', rowsPerPage: 25 },
    })
    expect(address(13).current).toBe('/games?color=black&order=black&page=2')
  })

  it('follows the reader onto the page the run has stepped to', () => {
    rememberTrail({
      query: {},
      offset: 24,
      gameId: 13,
      library: { search: 'color=black', rowsPerPage: 25 },
    })
    expect(address(13).current).toBe('/games?color=black')
    // `]` off the end of the first page: the crumb now names the second.
    advanceTrail(1, 14)
    expect(address(14).current).toBe('/games?color=black&page=2')
  })

  it('hands over the query to name the place by, with the address', () => {
    expect(renderHook(() => useLibraryOrigin(14)).result.current).toEqual({
      address: '/games',
      search: '',
    })
    rememberTrail({
      query: {},
      offset: 3,
      gameId: 13,
      library: { search: 'collection=4&whose=all', rowsPerPage: 25 },
    })
    expect(renderHook(() => useLibraryOrigin(13)).result.current).toEqual({
      address: '/games?collection=4&whose=all',
      search: 'collection=4&whose=all',
    })
  })
})

describe('the run of blunders', () => {
  /** The list in its order; the second game holds two of them in a row. */
  const BLUNDERS = [
    [11, 40],
    [12, 18],
    [12, 22],
    [13, 7],
  ] as const
  const LIST = { search: 'kind=hung&page=9', rowsPerPage: 2 }

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://localhost')
        asked.push(url)
        const offset = Number(url.searchParams.get('offset'))
        const rows = BLUNDERS.slice(offset, offset + Number(url.searchParams.get('limit')))
        const blunders = rows.map(([id, ply]) => ({ game: { id }, ply }))
        return new Response(JSON.stringify({ blunders, total: BLUNDERS.length }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }),
    )
  })

  it('steps to a second blunder in the same game, and knows how far down it is', async () => {
    rememberBlunders({ query: { kind: 'hung' }, offset: 1, gameId: 12, ply: 18, list: LIST })
    const { result } = renderHook(() => useBlunderTrail(12), { wrapper })
    await waitFor(() => expect(result.current?.next).toEqual({ gameId: 12, ply: 22 }))
    expect(result.current).toMatchObject({
      previous: { gameId: 11, ply: 40 },
      place: 2,
      total: 4,
      // The page is where the reader stands, not the one the address was copied with.
      address: '/stats/blunders?kind=hung',
    })
    expect(asked[0]!.pathname + asked[0]!.search).toContain('/stats/blunders?kind=hung')

    advanceBlunders(2, { gameId: 12, ply: 22 })
    await waitFor(() => expect(result.current?.next).toEqual({ gameId: 13, ply: 7 }))
    expect(result.current).toMatchObject({ place: 3, address: '/stats/blunders?kind=hung&page=2' })
    // What the list stands on when the reader comes back to it, on whichever page.
    expect(blunderLeftAt('page=2&kind=hung')).toEqual({ gameId: 12, ply: 22 })
    expect(blunderLeftAt('kind=tactic')).toBeNull()
  })

  it('finds its place again when new blunders have landed above it', async () => {
    // Opened as the first of the list, before the two games above it were analysed.
    rememberBlunders({ query: {}, offset: 0, gameId: 12, ply: 22, list: LIST })
    const { result } = renderHook(() => useBlunderTrail(12), { wrapper })
    await waitFor(() => expect(result.current?.next).toEqual({ gameId: 13, ply: 7 }))
    expect(result.current).toMatchObject({
      previous: { gameId: 12, ply: 18 },
      place: 3,
      address: '/stats/blunders?kind=hung&page=2',
    })
  })

  it('is one run with the games: the last list a game was opened from wins', async () => {
    rememberTrail({ query: {}, offset: 1, gameId: 12 })
    rememberBlunders({ query: {}, offset: 1, gameId: 12, ply: 18, list: LIST })
    expect(renderHook(() => useGameTrail(12), { wrapper }).result.current).toBeNull()

    rememberTrail({ query: {}, offset: 1, gameId: 12 })
    expect(renderHook(() => useBlunderTrail(12), { wrapper }).result.current).toBeNull()
  })
})
