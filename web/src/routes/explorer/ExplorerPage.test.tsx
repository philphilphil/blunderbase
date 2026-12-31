import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { hostOpenOnBoard } from '@/lib/board/openOnBoard'
import type { ExplorerResponse, PositionOccurrence } from '@/lib/api/types'
import { dayStart, localDay } from '@/lib/days'
import { BOARD_COLUMN } from '@/lib/ui/boardColumns'

import { ExplorerPage } from './ExplorerPage'

// chessground needs a laid-out box jsdom will not give it. What these tests are about is
// the preview *position* fed to the board, not chessground's own rendering, so the board is
// stood in for by its props — the same stand-in `BoardPanel.test.tsx` uses.
//
// The stand-in also publishes a `set` spy through the ref the real `Board` publishes its
// chessground `Api` on, because the page arms the board's legal destinations through it and
// emptying those is how a preview is made undraggable.
const boardSet = vi.fn()
vi.mock('@/components/board/Board', () => ({
  Board: ({
    fen,
    lastMove,
    turnColor,
    viewOnly,
    ref,
  }: {
    fen: string
    lastMove?: string | [string, string] | null
    turnColor?: string
    viewOnly?: boolean
    ref?: { current: unknown }
  }) => {
    if (ref && typeof ref === 'object') ref.current = { set: boardSet }
    return (
      <div
        data-testid="board"
        data-fen={fen}
        data-last-move={typeof lastMove === 'string' ? lastMove : (lastMove?.join('') ?? '')}
        data-turn={turnColor}
        data-view-only={String(!!viewOnly)}
      />
    )
  },
}))

/** The `dests` map of the most recent `set()` the page made on the board. */
function lastDests(): Map<string, string[]> | undefined {
  const calls = boardSet.mock.calls
  return calls.at(-1)?.[0]?.movable?.dests
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
/** After 1.e4 — the position hovering the `1.e4` row would preview. */
const AFTER_E4_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

const TREE: ExplorerResponse = {
  fen: START_FEN,
  side_to_move: 'white',
  path: [],
  totals: { games: 4, wins: 2, draws: 1, losses: 1 },
  moves: [
    { uci: 'e2e4', san: 'e4', games: 4, wins: 2, draws: 1, losses: 1, score: 0.625 },
  ],
  main_line: [{ uci: 'e2e4', san: 'e4', games: 4 }],
  book_depth: 0,
  leaves_book_because: 'novelty',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** A string path, or a full location — how a test hands the page its router state. */
type Entry = NonNullable<ComponentProps<typeof MemoryRouter>['initialEntries']>[number]

function renderPage(entry: Entry = '/explorer') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  })
  return render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/explorer" element={<ExplorerPage />} />
        </Routes>
      </MemoryRouter>
    </Providers>,
  )
}

describe('ExplorerPage hover preview', () => {
  it('plays a hovered continuation on the board and restores the real line on leave', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/explorer/positions')) return json([])
        if (url.includes('/explorer')) return json(TREE)
        return json({ error: 'not_found', detail: url }, 404)
      }),
    )

    renderPage()

    const row = await screen.findByText('1.e4')
    const board = screen.getByTestId('board')
    expect(board).toHaveAttribute('data-fen', START_FEN)
    expect(lastDests()?.size).toBeGreaterThan(0)

    await user.hover(row)
    await waitFor(() => expect(board).toHaveAttribute('data-fen', AFTER_E4_FEN))
    expect(board).toHaveAttribute('data-last-move', 'e2e4')
    expect(board).toHaveAttribute('data-turn', 'black')
    // Nothing is draggable on a position nobody selected — but by emptying the
    // destinations, never by `viewOnly`, which chessground reads only at creation and which
    // would therefore rebuild the board on every hover and leave the rebuilt one unarmed.
    expect(lastDests()?.size).toBe(0)

    await user.unhover(row)
    await waitFor(() => expect(board).toHaveAttribute('data-fen', START_FEN))
    // The real line's destinations come back, so the board still accepts a drag afterwards.
    expect(lastDests()?.size).toBeGreaterThan(0)

    vi.unstubAllGlobals()
  })

  it('never toggles viewOnly, which would rebuild the board mid-hover', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/explorer/positions')) return json([])
        if (url.includes('/explorer')) return json(TREE)
        return json({ error: 'not_found', detail: url }, 404)
      }),
    )

    renderPage()

    const row = await screen.findByText('1.e4')
    const board = screen.getByTestId('board')
    expect(board).toHaveAttribute('data-view-only', 'false')

    await user.hover(row)
    await waitFor(() => expect(board).toHaveAttribute('data-fen', AFTER_E4_FEN))
    expect(board).toHaveAttribute('data-view-only', 'false')

    vi.unstubAllGlobals()
  })
})

/** A game whose ECO tag is all the page used to have to name a position with. */
const TAGGED: PositionOccurrence[] = [
  {
    game: {
      id: 7,
      source: 'lichess',
      opponent: 'someone',
      played_at: '2016-12-27T12:00:00Z',
      result: '1-0',
      outcome: 'win',
      eco: 'C42',
      opening: 'Petrov Defense',
    },
    ply: 4,
  },
]

describe('ExplorerPage opening name', () => {
  it('sends the line it is standing on and shows what the book calls it', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        seen.push(url)
        if (url.includes('/explorer/positions')) return json([])
        if (url.includes('/explorer')) {
          return json({
            ...TREE,
            opening: { eco: 'C65', name: 'Ruy Lopez: Berlin Defense', ply: 6 },
          })
        }
        return json({ error: 'not_found', detail: url }, 404)
      }),
    )

    renderPage('/explorer?line=e2e4,e7e5,g1f3,b8c6,f1b5,g8f6')

    expect(await screen.findByText('Ruy Lopez: Berlin Defense')).toBeInTheDocument()
    expect(screen.getByText('C65')).toBeInTheDocument()
    // Naming is the backend's job because the book stops a few plies in, so the whole line
    // has to travel — the FEN alone would leave a deep position nameless.
    const tree = seen.find((url) => url.includes('/explorer?'))
    expect(tree).toContain('line=e2e4%2Ce7e5%2Cg1f3%2Cb8c6%2Cf1b5%2Cg8f6')

    vi.unstubAllGlobals()
  })

  it('falls back to the ECO tags on the owner’s own games where the book has nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/explorer/positions')) return json(TAGGED)
        if (url.includes('/explorer')) return json({ ...TREE, opening: null })
        return json({ error: 'not_found', detail: url }, 404)
      }),
    )

    renderPage('/explorer?line=e2e4,e7e5,g1f3,g8f6')

    expect(await screen.findByText('Petrov Defense')).toBeInTheDocument()
    expect(screen.getByText('C42')).toBeInTheDocument()

    vi.unstubAllGlobals()
  })
})

/** A position the owner has a book from: two plies of it, then an improvisation. */
/** What `/reference/explorer` answers for the initial position, masters source. */
const REFERENCE = {
  source: 'masters',
  fen: START_FEN,
  opening: null,
  totals: { games: 400_000, white: 150_000, draws: 160_000, black: 90_000 },
  moves: [
    {
      uci: 'd2d4',
      san: 'd4',
      games: 200_000,
      white: 70_000,
      draws: 90_000,
      black: 40_000,
      average_rating: 2503,
    },
  ],
  top_games: [
    {
      id: 'abcd1234',
      white: { name: 'Kasparov, G', rating: 2812 },
      black: { name: 'Karpov, A', rating: 2775 },
      winner: 'white',
      year: 1990,
      month: '1990-12',
    },
  ],
}

/**
 * `/reference/explorer` before `/explorer`, because the first URL contains the second and
 * the page's whole point is that the two are different databases.
 */
function stubSources(
  reference: unknown = REFERENCE,
  status = 200,
  seen: string[] = [],
): string[] {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      seen.push(url)
      if (url.includes('/reference/explorer')) return json(reference, status)
      if (url.includes('/explorer/positions')) return json(TAGGED)
      if (url.includes('/explorer')) return json(TREE)
      return json({ error: 'not_found', detail: url }, 404)
    }),
  )
  return seen
}

describe('ExplorerPage sources', () => {
  it('lets the board give way until the move table has its own minimum width', async () => {
    stubSources()
    renderPage()

    const table = await screen.findByRole('table', { name: 'Continuations' })
    const pane = table.closest('[data-shot="explorer-moves"]')
    // The pane asks for exactly what the table's rows need before they scroll sideways.
    expect(pane).toHaveClass('basis-[27.5rem]')
    expect(within(table).getAllByRole('row')[0]).toHaveClass('min-w-[27.5rem]')
    const divider = screen.getByRole('separator', { name: 'Board width' })
    expect(pane?.previousElementSibling).toBe(divider)
    expect(divider.previousElementSibling).toHaveClass(BOARD_COLUMN, { exact: true })

    vi.unstubAllGlobals()
  })

  it('reads the owner’s own games and asks no outside database by default', async () => {
    const seen = stubSources()
    renderPage()

    expect(await screen.findByText('1.e4')).toBeInTheDocument()
    expect(screen.getByText('Games in this line')).toBeInTheDocument()
    // The wall: nothing leaves for Lichess until the owner asks it a question.
    expect(seen.some((url) => url.includes('/reference/'))).toBe(false)

    vi.unstubAllGlobals()
  })

  it('shows the reference table and drops the owner-only panels on a reference source', async () => {
    const seen = stubSources()
    renderPage('/explorer?source=masters')

    // The reference row, with its own columns.
    expect(await screen.findByText('1.d4')).toBeInTheDocument()
    expect(screen.getByText('2503')).toBeInTheDocument()
    expect(screen.getByText('Model games')).toBeInTheDocument()
    expect(screen.getByText('Kasparov, G')).toBeInTheDocument()

    // Everything that is a statement about the owner's library is gone, not blanked: the
    // games in this line and their own tree's table. The colour scope is the exception —
    // it stays in place beside the source control, inert.
    expect(screen.queryByText('Games in this line')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'as white' })).toBeDisabled()
    expect(screen.queryByText('1.e4')).not.toBeInTheDocument()
    // The note on the position stays — it is about the board, not about a database.
    expect(screen.getByTestId('position-notes')).toBeInTheDocument()

    // And the owner's own tree was never fetched for this position.
    expect(
      seen.some((url) => url.includes('/explorer?') && !url.includes('/reference/')),
    ).toBe(false)

    vi.unstubAllGlobals()
  })

  it('switches source through the URL, and back again', async () => {
    stubSources()
    renderPage('/explorer?source=masters')

    await screen.findByText('1.d4')
    await userEvent.click(screen.getByRole('radio', { name: 'my games' }))

    expect(await screen.findByText('1.e4')).toBeInTheDocument()
    expect(screen.getByText('Games in this line')).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('sends the lichess filters, and only for the lichess database', async () => {
    const seen = stubSources()
    renderPage('/explorer?source=lichess&speeds=blitz&ratings=2000,2200')

    await screen.findByText('1.d4')
    const asked = seen.find((url) => url.includes('/reference/explorer'))
    expect(asked).toContain('source=lichess')
    expect(asked).toContain('speeds=blitz')
    expect(asked).toContain('ratings=2000%2C2200')
    // The pickers are on screen and say what is on: the speed picker names its speeds, and
    // the rating chips are pressed for the bands in force.
    expect(screen.getByRole('button', { name: /^Speed/ })).toHaveTextContent('Speed: Blitz')
    expect(screen.getByRole('button', { name: '2000' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '1600' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    vi.unstubAllGlobals()
  })

  it('narrows the owner’s own tree and its games by speed and period', async () => {
    const seen = stubSources()
    renderPage('/explorer?tc=blitz&period=90d')

    await screen.findByText('1.e4')
    const tree = seen.find((url) => url.includes('/explorer?'))
    const games = seen.find((url) => url.includes('/explorer/positions'))
    const since = `since=${encodeURIComponent(dayStart(localDay(90)))}`
    for (const asked of [tree, games]) {
      expect(asked).toContain('speed=blitz')
      expect(asked).toContain(since)
    }
    expect(screen.getByRole('button', { name: /^Speed/ })).toHaveTextContent('Speed: Blitz')
    await userEvent.click(screen.getByRole('button', { name: /^Speed/ }))
    expect(screen.getByRole('checkbox', { name: 'Blitz' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Correspondence' })).not.toBeChecked()
    expect(screen.getByRole('button', { name: /^Date/ })).toHaveTextContent('Last 90 days')

    vi.unstubAllGlobals()
  })

  it('picks today in the date popover, and shows the pick as its dates', async () => {
    const user = userEvent.setup()
    const seen = stubSources()
    renderPage('/explorer?period=90d')

    await screen.findByText('1.e4')
    await user.click(screen.getByRole('button', { name: /^Date/ }))
    // The pick in force is lit, and the fields say what it means.
    expect(screen.getByRole('button', { name: '90d' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Played from')).toHaveValue(localDay(90))
    await user.click(screen.getByRole('button', { name: 'Today' }))

    const today = localDay()
    await waitFor(() => {
      const asked = seen.filter((url) => url.includes('/explorer?')).at(-1)
      expect(asked).toContain(`since=${encodeURIComponent(dayStart(today))}`)
    })
    // A pick is a finished choice: the popover is gone, and the chip says what is on.
    expect(screen.queryByLabelText('Played from')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Date/ }))
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '90d' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByLabelText('Played from')).toHaveValue(today)
    expect(screen.getByRole('button', { name: /^Date/ })).toHaveTextContent('Today')

    // A date typed by hand is a range of its own: no pick is lit any more.
    await user.clear(screen.getByLabelText('Played from'))
    await user.type(screen.getByLabelText('Played from'), '2026-01-01')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    )
    expect(screen.getByRole('button', { name: /^Date/ })).toHaveTextContent('from 2026-01-01')

    // Clear is inside the panel too, and closes it on every game.
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByLabelText('Played from')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Date/ })).toHaveTextContent('All games')

    vi.unstubAllGlobals()
  })

  it('offers no speed picker or rating chips for the masters database', async () => {
    stubSources()
    renderPage('/explorer?source=masters')

    await screen.findByText('1.d4')
    expect(screen.queryByRole('button', { name: /^Speed/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '2500+' })).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('offers Connect Lichess instead of an error when Lichess is not connected', async () => {
    stubSources({ error: 'lichess_token_missing', detail: 'no token stored' }, 409)
    renderPage('/explorer?source=masters')

    expect(await screen.findByRole('button', { name: 'Connect Lichess' })).toBeInTheDocument()
    // Nothing to paste any more: signing in is the whole of it.
    expect(screen.queryByLabelText('Lichess API token')).not.toBeInTheDocument()
    // Not an error card: there is nothing to retry until Lichess is connected.
    expect(screen.queryByText('Try again')).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('offers a reconnect when Lichess refuses the stored sign-in', async () => {
    stubSources({ error: 'lichess_token_rejected', detail: 'upstream 401' }, 409)
    renderPage('/explorer?source=lichess')

    expect(await screen.findByText('Lichess refused the connection')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconnect Lichess' })).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('plays a reference move into the line the same way the owner’s own table does', async () => {
    const seen = stubSources()
    renderPage('/explorer?source=masters')

    await userEvent.click(await screen.findByText('1.d4'))
    // Still the reference database being asked, now about the position after 1.d4 — the
    // pawn on d4 is `3P4` in the FEN, which the initial position does not contain.
    await waitFor(() =>
      expect(
        seen.some((url) => url.includes('/reference/explorer') && url.includes('3P4')),
      ).toBe(true),
    )

    vi.unstubAllGlobals()
  })
})

describe('ExplorerPage way back to a game', () => {
  function stubTree() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/explorer/positions')) return json([])
        if (url.includes('/explorer')) return json(TREE)
        return json({ error: 'not_found', detail: url }, 404)
      }),
    )
  }

  it('offers the way back to the game that opened it, and keeps it while the reader plays', async () => {
    const user = userEvent.setup()
    stubTree()

    renderPage({ pathname: '/explorer', search: '', state: { from: '/games/7?ply=12' } })

    const back = await screen.findByRole('link', { name: /Back to game/ })
    expect(back).toHaveAttribute('href', '/games/7?ply=12')

    // Playing a move writes a new history entry; the way back has to be handed over with
    // it, or the button disappears the moment anybody uses the page.
    await user.click(await screen.findByText('1.e4'))
    await waitFor(() =>
      expect(screen.getByTestId('board')).toHaveAttribute('data-fen', AFTER_E4_FEN),
    )
    expect(screen.getByRole('link', { name: /Back to game/ })).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('hands the line to the Board, with the moves that led to it', async () => {
    const opened: unknown[] = []
    const unhost = hostOpenOnBoard((request) => opened.push(request))
    stubTree()
    renderPage('/explorer?line=e2e4')
    await userEvent.click(await screen.findByRole('button', { name: 'Open on Board' }))
    expect(opened).toEqual([{ fen: undefined, moves: ['e2e4'] }])
    unhost()
    vi.unstubAllGlobals()
  })

  it('shows no way back where nothing sent the reader here', async () => {
    stubTree()
    renderPage()

    await screen.findByText('1.e4')
    expect(screen.queryByRole('link', { name: /Back to game/ })).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })
})

describe('ExplorerPage collection lens', () => {
  const COLLECTIONS = {
    collections: [
      { id: 3, name: '45-45 League', color: 'good', game_count: 8, created_at: '' },
      { id: 7, name: 'Tough losses', color: 'blunder', game_count: 23, created_at: '' },
    ],
  }

  /** The owner's tree, the collections list, and every URL the page asked for. */
  function stubWithCollections(collections: unknown = COLLECTIONS): string[] {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        seen.push(url)
        if (url.includes('/collections')) return json(collections)
        if (url.includes('/explorer/positions')) return json([])
        if (url.includes('/explorer')) return json(TREE)
        return json({ error: 'not_found', detail: url }, 404)
      }),
    )
    return seen
  }

  const trees = (seen: string[]) => seen.filter((url) => /\/explorer\?/.test(url))

  it('scopes the tree to the collection the URL names', async () => {
    const seen = stubWithCollections()
    renderPage('/explorer?collection=3')

    await screen.findByText('1.e4')
    expect(await screen.findByRole('combobox', { name: 'Collection' })).toHaveValue('3')
    expect(trees(seen).every((url) => url.includes('collection=3'))).toBe(true)

    vi.unstubAllGlobals()
  })

  it('asks again without it once "All games" is picked', async () => {
    const seen = stubWithCollections()
    renderPage('/explorer?collection=3')

    const select = await screen.findByRole('combobox', { name: 'Collection' })
    await userEvent.selectOptions(select, 'All games')

    await waitFor(() => expect(trees(seen).at(-1)).not.toContain('collection='))
    expect(select).toHaveValue('')

    vi.unstubAllGlobals()
  })

  it('draws no collection row for an owner who has none', async () => {
    stubWithCollections({ collections: [] })
    renderPage()

    await screen.findByText('1.e4')
    expect(screen.queryByRole('combobox', { name: 'Collection' })).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })
})
