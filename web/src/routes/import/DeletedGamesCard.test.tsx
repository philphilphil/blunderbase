import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type { DeletedGame } from '@/lib/api/types'

import { DeletedGamesCard } from './DeletedGamesCard'

class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  close() {}
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const LICHESS: DeletedGame = {
  id: 1,
  source: 'lichess',
  source_id: 'aBcD1234',
  dedup_hash: '9f2b7c1d4e5a6b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c',
  white_name: 'blunderbase',
  black_name: 'kn1ghtmare',
  played_at: '2026-08-30T18:22:00Z',
  deleted_at: '2026-09-01T09:00:00Z',
}

/** A PGN game has no source ID: the hash is the only identity it ever had. */
const FROM_PGN: DeletedGame = {
  ...LICHESS,
  id: 2,
  source: 'pgn',
  source_id: null,
  white_name: 'someone',
  black_name: 'blunderbase',
}

let listed: DeletedGame[]
/** What `POST /library/deleted-games/forget` refuses with; null while it does its work. */
let refusal: unknown

function stub() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0]!
      if (path.endsWith('/api/library/deleted-games/forget')) {
        if (refusal) return json(refusal, 500)
        const { ids } = JSON.parse(String(init?.body)) as { ids?: number[] }
        const before = listed.length
        listed = ids ? listed.filter((row) => !ids.includes(row.id)) : []
        return json({ forgotten: before - listed.length })
      }
      if (path.endsWith('/api/library/deleted-games')) {
        return json({ games: listed, total: listed.length })
      }
      return json({})
    }),
  )
}

/** Every POST to the forget route, as parsed bodies. */
function forgotten(): Record<string, unknown>[] {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) =>
      String(input).endsWith('/api/library/deleted-games/forget') && init?.method === 'POST',
    )
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
}

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter>
        <DeletedGamesCard />
      </MemoryRouter>
    </Providers>,
  )
}

beforeEach(() => {
  listed = [LICHESS, FROM_PGN]
  refusal = null
  vi.stubGlobal('WebSocket', FakeSocket)
  stub()
})

afterEach(() => vi.unstubAllGlobals())

describe('DeletedGamesCard', () => {
  it('says nothing at all on a library that has deleted nothing', async () => {
    listed = []
    draw()

    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled())
    expect(screen.queryByText('Deleted games')).not.toBeInTheDocument()
  })

  it('names the game behind each record, with the hash standing in for a missing ID', async () => {
    const user = userEvent.setup()
    draw()

    expect(await screen.findByText('Deleted games')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /show list/i }))

    expect(screen.getByText('aBcD1234')).toBeInTheDocument()
    expect(screen.getByText('blunderbase vs kn1ghtmare')).toBeInTheDocument()
    // The PGN row has no ID of its own, so it shows the head of the hash it is matched by.
    expect(screen.getByText('9f2b7c1d4e5a…')).toBeInTheDocument()
  })

  it('says how to get a game back, and does not promise that the next sync brings it', async () => {
    draw()

    const text = await screen.findByText(/Syncs and imports skip these 2 games/)
    expect(text).toHaveTextContent('press “Allow again”, then sync “From the beginning” or import')
  })

  it('allows one game by the id of its record and keeps the rest', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('Deleted games')
    await user.click(screen.getByRole('button', { name: /show list/i }))

    await user.click(
      screen.getByRole('button', { name: 'Allow again: blunderbase vs kn1ghtmare' }),
    )

    expect(await screen.findByRole('status')).toHaveTextContent('1 game allowed again.')
    expect(forgotten()).toEqual([{ ids: [1] }])
    expect(await screen.findByText(/Syncs and imports skip this game/)).toBeInTheDocument()
    expect(screen.queryByText('aBcD1234')).not.toBeInTheDocument()
    expect(screen.getByText('someone vs blunderbase')).toBeInTheDocument()
  })

  it('stays with the next step once the last game is allowed', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('Deleted games')
    await user.click(screen.getByRole('button', { name: /show list/i }))
    await user.click(
      screen.getByRole('button', { name: 'Allow again: blunderbase vs kn1ghtmare' }),
    )
    await screen.findByText(/Syncs and imports skip this game/)

    await user.click(
      screen.getByRole('button', { name: 'Allow again: someone vs blunderbase' }),
    )

    // Both presses are counted, and nothing is left to list or to press.
    await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 games allowed again. Sync “From the beginning” or import their PGN to get them back.',
    )
    expect(screen.getByRole('link', { name: 'Open Import' })).toHaveAttribute(
      'href',
      '/library/import',
    )
    expect(screen.queryByText(/Syncs and imports skip/)).not.toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('allows every game with no ids at all', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('Deleted games')

    await user.click(screen.getByRole('button', { name: 'Allow all' }))

    expect(await screen.findByRole('status')).toHaveTextContent('2 games allowed again.')
    expect(forgotten()).toEqual([{}])
  })

  it('shows what the backend refused rather than dropping it', async () => {
    refusal = { error: 'internal_error', detail: 'the database is locked' }
    const user = userEvent.setup()
    draw()
    await screen.findByText('Deleted games')

    await user.click(screen.getByRole('button', { name: 'Allow all' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('the database is locked')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
