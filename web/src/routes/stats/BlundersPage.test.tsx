import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { usePageChrome } from '@/components/shell/PageChrome'
import { setEngineHidden } from '@/lib/ui/engineVisibility'
import { rememberBlunders, resetTrail } from '@/routes/games/gameTrail'

import { BlundersPage } from './BlundersPage'

const FEN = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
const blunder = (id: number, san: string, opponent: string, hidden = false) => ({
  game: { id, opponent, played_at: '2026-11-13T10:00:00Z', engine_hidden: hidden },
  ply: 2,
  move_number: 2,
  san,
  uci: 'd1h5',
  win_loss: 41.5,
  fen: FEN,
  best_move_uci: 'g1f3',
  best_move_san: 'Nf3',
  kind: 'hung',
  phase: 'opening',
  clock_left: 78,
})
const ROWS = [blunder(7, 'Qh5', 'Ada'), blunder(8, 'Qg4', 'Ben', true), blunder(9, 'Qf3', 'Cy')]

let asked: URL[] = []
let total = 66
/** Holds back the answer for this sort until it is let go. */
let held: { sort: string; until: Promise<void> } | null = null

class FakeSocket {
  close() {}
}

function Chrome() {
  const { breadcrumb } = usePageChrome()
  return <div data-testid="crumbs">{breadcrumb.map(({ label, to }) => `${label}@${to ?? ''}`).join(' › ')}</div>
}

function Where() {
  const { pathname, search } = useLocation()
  return <span data-testid="where">{pathname + search}</span>
}

function draw(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Chrome />
        <Where />
        <Routes>
          <Route path="/stats/blunders" element={<BlundersPage />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </Providers>,
  )
}

const where = () => screen.getByTestId('where').textContent
const rows = () => within(screen.getByRole('list', { name: 'Blunders' })).getAllByRole('button')
const current = () => rows().findIndex((row) => row.getAttribute('aria-current') === 'true')

beforeEach(() => {
  asked = []
  total = 66
  held = null
  resetTrail()
  setEngineHidden(false)
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/stats/blunders')) {
        asked.push(url)
        if (held?.sort === url.searchParams.get('sort')) await held.until
      }
      const body = url.pathname.endsWith('/stats/blunders')
        ? { total, blunders: ROWS }
        : { collections: [] }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  setEngineHidden(false)
})

describe('BlundersPage', () => {
  it('lists what the row counted, under the same filters, hidden games included', async () => {
    draw('/stats/blunders?kind=hung&color=white&speed=blitz,rapid')

    expect(await screen.findByRole('heading', { name: '66 blunders' })).toBeInTheDocument()
    expect(rows()).toHaveLength(3)
    expect(screen.getByText('the last 90 days · white · Blitz, Rapid')).toBeInTheDocument()
    expect(screen.getByTestId('crumbs').textContent).toBe(
      'Stats@/stats?color=white&speed=blitz%2Crapid › Hung piece@',
    )
    const sent = asked[0]!.searchParams
    expect(sent.getAll('speed')).toEqual(['blitz', 'rapid'])
    expect([sent.get('days'), sent.get('color'), sent.get('kind'), sent.get('sort')]).toEqual([
      '90', 'white', 'hung', 'worst',
    ])
    // Every row is a hung piece, so what the rows say is the phase.
    expect(screen.getByText('Phase')).toBeInTheDocument()
  })

  it('turns the board with the arrow keys and opens the game on the blunder with Enter', async () => {
    const user = userEvent.setup()
    draw('/stats/blunders?kind=hung')
    await screen.findByRole('heading', { name: '66 blunders' })
    const pane = screen.getByRole('region', { name: 'Selected blunder' })
    expect(current()).toBe(0)
    expect(pane).toHaveTextContent('Best: Nf3')
    expect(pane).toHaveTextContent('Hung piece · Opening · 1:18 left')

    await user.keyboard('{ArrowDown}')
    expect(current()).toBe(1)
    expect(pane).toHaveTextContent('Ben')
    expect(where()).toBe('/stats/blunders?kind=hung')

    await user.keyboard('{Enter}')
    expect(where()).toBe('/games/8?ply=2')
  })

  it('opens the first row with Enter before anything has the focus', async () => {
    const user = userEvent.setup()
    draw('/stats/blunders?kind=hung')
    await screen.findByRole('heading', { name: '66 blunders' })
    await user.keyboard('{Enter}')
    expect(where()).toBe('/games/7?ply=2')
  })

  it('leaves Enter to a control that has the focus', async () => {
    const user = userEvent.setup()
    draw('/stats/blunders?kind=hung')
    await screen.findByRole('heading', { name: '66 blunders' })
    screen.getByRole('button', { name: 'Next page' }).focus()
    await user.keyboard('{Enter}')
    expect(where()).toBe('/stats/blunders?kind=hung&page=2')
  })

  it('shows a clicked row, and opens it from the button', async () => {
    const user = userEvent.setup()
    draw('/stats/blunders?piece=queen')
    await screen.findByRole('heading', { name: '66 blunders' })
    await user.click(rows()[2]!)
    expect(current()).toBe(2)
    await user.click(screen.getByRole('button', { name: 'Open game' }))
    expect(where()).toBe('/games/9?ply=2')
  })

  it('sorts and pages in the address, and starts a new order on its first page', async () => {
    const user = userEvent.setup()
    draw('/stats/blunders?phase=endgame')
    await screen.findByRole('heading', { name: '66 blunders' })
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(asked.at(-1)!.searchParams.get('offset')).toBe('50'))
    expect(where()).toBe('/stats/blunders?phase=endgame&page=2')

    await user.click(screen.getByRole('radio', { name: 'Newest' }))
    await waitFor(() => expect(asked.at(-1)!.searchParams.get('sort')).toBe('newest'))
    expect(where()).toBe('/stats/blunders?phase=endgame&sort=newest')
  })

  it('opens nothing from the old rows while a new order is on its way', async () => {
    const user = userEvent.setup()
    let release = () => {}
    held = { sort: 'newest', until: new Promise((resolve) => (release = resolve)) }
    draw('/stats/blunders?kind=hung')
    await screen.findByRole('heading', { name: '66 blunders' })
    await user.click(screen.getByRole('radio', { name: 'Newest' }))
    expect(screen.getByRole('button', { name: 'Open game' })).toBeDisabled()
    await user.dblClick(rows()[1]!)
    await user.keyboard('{Enter}')
    expect(where()).toBe('/stats/blunders?kind=hung&sort=newest')

    release()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open game' })).toBeEnabled())
    await user.dblClick(rows()[1]!)
    expect(where()).toBe('/games/8?ply=2')
  })

  it('stands on the blunder the reader got to on the game page', async () => {
    rememberBlunders({
      query: {},
      offset: 2,
      gameId: 9,
      ply: 2,
      list: { search: 'kind=hung', rowsPerPage: 50 },
    })
    draw('/stats/blunders?kind=hung')
    await screen.findByRole('heading', { name: '66 blunders' })
    expect(current()).toBe(2)
  })

  it('says nothing the engine thinks while it is hidden, and does not ask', () => {
    setEngineHidden(true)
    draw('/stats/blunders?kind=hung')
    expect(screen.getByText(/The engine is hidden/)).toBeInTheDocument()
    expect(asked).toHaveLength(0)
  })

  it('lists every blunder when the address names no row', async () => {
    draw('/stats/blunders?window=all&kind=nonsense')
    await screen.findByRole('heading', { name: '66 blunders' })
    expect(screen.getByTestId('crumbs').textContent).toContain('All blunders@')
    expect(asked[0]!.searchParams.has('days')).toBe(false)
    expect(asked[0]!.searchParams.has('kind')).toBe(false)
  })
})
