import { QueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type { LiveState, RunnersStatus } from '@/lib/api/types'
import { NOTATION_KEY, resetNotationPrefs } from '@/lib/chess/notationPrefs'
import { EventsProvider } from '@/lib/events/EventsProvider'

import { BoardPage } from './BoardPage'

class FakeSocket {
  static last: FakeSocket | null = null
  opened = false
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeSocket.last = this
  }
  close() {}
}

/** Every `/streams` request, method included — an open and a close are not the same call. */
let streamCalls: { method: string; path: string; body: unknown }[] = []
/** Every write to the board, in order: what the page asked the server to do. */
let liveWrites: { path: string; body: unknown }[] = []
/** What it asked the server to take off the board, query included. */
let removed: string[] = []

/** The settings that switch the assistant on, so its panels are drawn. */
const ASSISTANT_ON = { '/api/settings': { assistant_enabled: 1 } }

/**
 * Method-aware, because the page now opens and closes analysis sessions on the same path.
 * `/runners/status` answers for every case: the panel reads it to fill its engine picker.
 * A `[status, body]` pair answers with that status.
 */
function stubFetch(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0]!
      const method = init?.method ?? 'GET'
      if (method === 'POST' && path.startsWith('/api/live/')) {
        liveWrites.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null })
      }

      if (method === 'DELETE' && path.startsWith('/api/live/')) removed.push(String(input))

      if (path.startsWith('/api/streams')) {
        const body = init?.body ? JSON.parse(String(init.body)) : null
        streamCalls.push({ method, path, body })
        if (method === 'DELETE') return new Response(null, { status: 204 })
        if (method === 'POST') {
          return json(
            {
              id: 'str_1',
              surface: 'live',
              fen: String((body as { fen?: string })?.fen ?? ''),
              multipv: 3,
              engine_id: 1,
              engine: 'stockfish',
              runner_id: null,
              runner: null,
              state: 'starting',
              seq: 0,
              created_at: new Date().toISOString(),
            },
            201,
          )
        }
        return json([])
      }
      if (path === '/api/runners/status') return json(RUNNERS_STATUS)

      const body = routes[path]
      if (body === undefined) return json({ error: 'not_found', detail: path }, 404)
      if (Array.isArray(body) && typeof body[0] === 'number') return json(body[1], body[0])
      return json(body)
    }),
  )
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * `Providers` no longer carries the `/events` socket — it hangs inside `AuthGate`, so a
 * signed-out browser never dials it. A test that mounts a page on its own is standing in
 * for the authenticated side of that gate, so it supplies the provider the gate would.
 */
function renderPage(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <Providers client={client}>
      <EventsProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </EventsProvider>
    </Providers>,
  )
}

/**
 * One frame down the socket. `onopen` fires once, the way a real one does: firing it
 * twice is a *re*connect, which makes the provider invalidate everything on purpose.
 */
function deliver(event: Record<string, unknown>) {
  act(() => {
    const socket = FakeSocket.last
    if (!socket) throw new Error('no socket was opened')
    if (!socket.opened) {
      socket.opened = true
      socket.onopen?.()
    }
    socket.onmessage?.({ data: JSON.stringify(event) } as MessageEvent<string>)
  })
}

const IDLE: LiveState = {
  active: false,
  game_id: null,
  ply: null,
  fen: null,
  turn: null,
  moves: [],
  last_move: null,
  arrows: [],
  squares: [],
  text: null,
  viewer_count: 0,
  updated_at: null,
}

/** Where engine work can run. One local engine, no runners — today's single-host install. */
const RUNNERS_STATUS: RunnersStatus = {
  local: {
    name: 'local',
    slots: 2,
    busy: 0,
    streams: 0,
    workers: true,
    queued: 0,
    running: 0,
    engines: [
      {
        id: 1,
        name: 'stockfish',
        label: 'stockfish',
        kind: 'uci',
        path: '/usr/games/stockfish',
        enabled: true,
        streams: true,
      },
    ],
  },
  runners: [],
  queue: { queued: 0, running: 0 },
}

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'

const SHOWING: LiveState = {
  ...IDLE,
  active: true,
  game_id: 7,
  ply: 1,
  fen: AFTER_E4,
  turn: 'black',
  last_move: 'e2e4',
  arrows: [{ from: 'e2', to: 'e4', color: 'blue' }],
  squares: [{ square: 'f7', color: 'red' }],
  text: 'Nine moves of careful improving, one move of generosity.',
  viewer_count: 1,
  updated_at: '2026-08-26T00:50:19Z',
}

const GAME = {
  game: {
    id: 7,
    source: 'lichess',
    color: 'black',
    white: 'kn1ghtmare',
    black: 'phib',
    opening: 'Sicilian, Alapin',
  },
  moves: [],
  runs: [],
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const FRENCH = 'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'

/** The owner's own line from the initial position: 1.e4 e6, stepped back to after 1.e4. */
const PLAYED: LiveState = {
  ...IDLE,
  active: true,
  fen: AFTER_E4,
  turn: 'black',
  last_move: 'e2e4',
  moves: ['e2e4'],
  root_fen: START,
  line_moves: [
    { uci: 'e2e4', san: 'e4' },
    { uci: 'e7e6', san: 'e6' },
  ],
  line_cursor: 1,
  movetext: '1. e4',
  tree: [
    { id: 1, parent: null, uci: 'e2e4', san: 'e4', given: false },
    { id: 2, parent: 1, uci: 'e7e6', san: 'e6', given: false },
  ],
  at: 1,
  driver: 'owner',
}

beforeEach(() => {
  streamCalls = []
  liveWrites = []
  removed = []
  vi.stubGlobal('WebSocket', FakeSocket as unknown as typeof WebSocket)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  FakeSocket.last = null
})

/** A window this wide: jsdom has no media queries of its own, which reads as a wide one. */
function windowIs(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width <= Number(/max-width: ([\d.]+)px/.exec(query)?.[1] ?? 0),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

/** `GET /positions/knowledge` for a square nothing is known about. */
const KNOWN_NOTHING = {
  fen: START,
  side_to_move: 'white',
  notes: [],
  games: { total: 0, wins: 0, draws: 0, losses: 0, score: null, reference_games: 0, recent: [] },
  repertoire: [],
}

describe('BoardPage', () => {
  it.each([
    [0, false],
    [1, true],
  ])(
    'has a tab for each thing the library knows, the repertoire only while it is on (%i)',
    async (enabled, shown) => {
      stubFetch({
        '/api/live': IDLE,
        '/api/live/notes': [],
        '/api/positions/knowledge': {
          ...KNOWN_NOTHING,
          games: { ...KNOWN_NOTHING.games, reference_games: 2 },
        },
        '/api/settings': { repertoire_enabled: enabled },
      })
      renderPage(<BoardPage />)

      expect(await screen.findByText('No notes on these moves yet.')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: 'Games' }))
      expect(screen.getByText('Also in 2 model games')).toBeInTheDocument()
      expect(screen.queryByText('No notes on these moves yet.')).not.toBeInTheDocument()
      if (shown) {
        await userEvent.click(await screen.findByRole('tab', { name: 'Repertoire' }))
        expect(screen.getByText('Not in your repertoire')).toBeInTheDocument()
      } else {
        expect(screen.queryByRole('tab', { name: 'Repertoire' })).not.toBeInTheDocument()
      }
      // Wide enough for the moves and the engine to stand beside the tabs.
      expect(screen.queryByRole('tab', { name: 'Moves' })).not.toBeInTheDocument()
      expect(screen.getByTestId('move-table')).toBeInTheDocument()
      expect(screen.getByTestId('infinite-analysis')).toBeInTheDocument()
    },
  )

  it('puts the moves in a tab too where the panes have no room beside them', async () => {
    // 24rem: jsdom lays nothing out.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, 0, this.dataset.testid === 'board-panes' ? 384 : 0, 0)
    })
    stubFetch({ '/api/live': PLAYED, '/api/positions/knowledge': KNOWN_NOTHING })
    renderPage(<BoardPage />)
    expect(await screen.findByRole('button', { name: '1. e4' })).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Moves',
      'Notes',
      'Games',
    ])
    expect(screen.getByTestId('infinite-analysis')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
    expect(screen.queryByTestId('move-table')).not.toBeInTheDocument()
    // The key presses this button, so it is there whichever tab is.
    expect(screen.getByRole('button', { name: 'Copy PGN' })).toBeInTheDocument()
  })

  it('leads the moves with the assistant’s words on a phone, and has the engine in a tab', async () => {
    windowIs(390)
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME, ...ASSISTANT_ON })
    renderPage(<BoardPage />)
    const words = await screen.findByText(
      'Nine moves of careful improving, one move of generosity.',
    )
    const moves = screen.getByTestId('move-table')
    expect(words.compareDocumentPosition(moves)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.queryByTestId('infinite-analysis')).not.toBeInTheDocument()
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Engine' }))
    expect(screen.getByRole('switch', { name: 'Live' })).toBeInTheDocument()
    expect(screen.queryByTestId('move-table')).not.toBeInTheDocument()
  })

  it('starts from the initial position, ready to play, with nothing set up', async () => {
    stubFetch({ '/api/live': IDLE })
    renderPage(<BoardPage />)

    const board = await screen.findByTestId('board')
    expect(screen.getByText('Starting position')).toBeInTheDocument()
    // A movable board carries chessground's drag ghost as one more `piece`.
    expect(board.querySelectorAll('piece:not(.ghost)')).toHaveLength(32)
    // Not view-only: chessground marks a board it lets you move on, and this one is played on.
    expect(board).toHaveClass('manipulable')
    expect(
      screen.getByText('Play a move on the board, or set up a position from a FEN or a PGN.'),
    ).toBeInTheDocument()
  })

  it('reads as a plain analysis board while the assistant is off', async () => {
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME })
    renderPage(<BoardPage />)
    await screen.findByText('kn1ghtmare — phib · ply 1')

    // The board and its marks are the board's; everything about the assistant is not drawn.
    expect(screen.getByTestId('board').querySelectorAll('square.last-move')).toHaveLength(2)
    expect(screen.queryByText('on air')).not.toBeInTheDocument()
    expect(screen.queryByText('via MCP')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Nine moves of careful improving, one move of generosity.'),
    ).not.toBeInTheDocument()
    // Saving a note is for everyone.
    expect(screen.getByRole('button', { name: 'Save as note…' })).toBeEnabled()
  })

  it('renders the coach’s board, marks and comment', async () => {
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME, ...ASSISTANT_ON })
    renderPage(<BoardPage />)

    expect(
      await screen.findByText('Nine moves of careful improving, one move of generosity.'),
    ).toBeInTheDocument()
    expect(await screen.findByText('kn1ghtmare — phib · ply 1')).toBeInTheDocument()
    expect(screen.getByText('on air')).toBeInTheDocument()

    const board = screen.getByTestId('board')
    expect(board.querySelectorAll('square.last-move')).toHaveLength(2)
    // The owner played Black, so the board faces the way they saw it.
    expect(board).toHaveClass('orientation-black')
  })

  it('says on air only while the assistant is the one driving', async () => {
    stubFetch({ '/api/live': { ...PLAYED }, ...ASSISTANT_ON })
    renderPage(<BoardPage />)
    await screen.findByText('Starting position + 1 played')
    expect(screen.queryByText('on air')).not.toBeInTheDocument()

    deliver({ event: 'live.updated', ...PLAYED, driver: 'assistant' })
    expect(await screen.findByText('on air')).toBeInTheDocument()
  })

  it('follows live.updated without refetching', async () => {
    stubFetch({ '/api/live': IDLE, '/api/games/7': GAME, ...ASSISTANT_ON })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')

    deliver({ event: 'live.updated', ...SHOWING })

    expect(
      await screen.findByText('Nine moves of careful improving, one move of generosity.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Starting position')).not.toBeInTheDocument()

    deliver({
      event: 'live.updated',
      ...SHOWING,
      ply: 2,
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
      last_move: 'e7e5',
      arrows: [],
      squares: [],
      text: null,
    })
    expect(await screen.findByText('kn1ghtmare — phib · ply 2')).toBeInTheDocument()
    // Its words went with the position they were about, and the pane with them.
    expect(screen.queryByText('via MCP')).not.toBeInTheDocument()
  })

  it('flips the board on request', async () => {
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME })
    renderPage(<BoardPage />)

    await screen.findByText('kn1ghtmare — phib · ply 1')
    expect(screen.getByTestId('board')).toHaveClass('orientation-black')

    await userEvent.click(screen.getByRole('button', { name: 'Flip the board' }))
    expect(screen.getByTestId('board')).toHaveClass('orientation-white')
  })

  it('analyses the initial position before anything is set up', async () => {
    stubFetch({ '/api/live': IDLE })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')

    await userEvent.click(
      screen.getByRole('switch', { name: 'Live' }),
    )
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(streamCalls[0]!.body).toMatchObject({ surface: 'live', fen: START, game_id: null })
  })

  it('analyses the coach’s position when asked', async () => {
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME })
    renderPage(<BoardPage />)
    await screen.findByText('kn1ghtmare — phib · ply 1')

    // At rest the panel offers the switch and says what it is for. Nothing has been asked
    // of the server yet.
    expect(screen.getByText('Analyse this position continuously.')).toBeInTheDocument()
    expect(streamCalls).toHaveLength(0)

    await userEvent.click(
      screen.getByRole('switch', { name: 'Live' }),
    )
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(streamCalls[0]!.body).toMatchObject({
      surface: 'live',
      fen: AFTER_E4,
      game_id: 7,
      ply: 1,
      engine_id: null,
    })
    // The engine picker knows what this deployment can offer.
    expect(
      screen.getByRole('option', { name: 'stockfish · This server or PC' }),
    ).toBeInTheDocument()
  })

  it('says so when the live session cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'internal_error', detail: 'the session is gone' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    )
    renderPage(<BoardPage />)

    expect(await screen.findByText('The board could not be read.')).toBeInTheDocument()
    // Every request fails in this stub, so the position panel reports the same detail
    // for its own read; the board's is the one beside its heading.
    expect(screen.getAllByText('the session is gone')[0]).toHaveClass('font-mono')
  })
})

describe('the line', () => {
  it('lists the moves, the current one lit, and steps along them on the server', async () => {
    stubFetch({
      '/api/live': PLAYED,
      '/api/live/cursor/2': {
        ...PLAYED,
        fen: FRENCH,
        moves: ['e2e4', 'e7e6'],
        line_cursor: 2,
        at: 2,
      },
      '/api/live/cursor/0': { ...PLAYED, line_cursor: 0, at: null },
    })
    renderPage(<BoardPage />)

    const current = await screen.findByRole('button', { name: '1. e4' })
    expect(current).toHaveAttribute('aria-current', 'step')
    expect(screen.getByTestId('main-line')).toHaveTextContent('1e4e6')

    await userEvent.click(screen.getByRole('button', { name: 'Forward' }))
    await waitFor(() => expect(liveWrites.map((w) => w.path)).toEqual(['/api/live/cursor/2']))
    expect(await screen.findByRole('button', { name: '1… e6' })).toHaveAttribute(
      'aria-current',
      'step',
    )
    expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Back to the start' }))
    await waitFor(() => expect(liveWrites.at(-1)?.path).toBe('/api/live/cursor/0'))
  })

  it('takes back with ← and goes forward with →', async () => {
    stubFetch({
      '/api/live': PLAYED,
      '/api/live/cursor/0': { ...PLAYED, line_cursor: 0 },
      '/api/live/cursor/2': { ...PLAYED, line_cursor: 2 },
    })
    renderPage(<BoardPage />)
    await screen.findByRole('button', { name: '1. e4' })

    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(liveWrites.map((w) => w.path)).toEqual(['/api/live/cursor/0']))
  })

  it('walks to the ends with Home and End, as the game view does', async () => {
    stubFetch({
      '/api/live': PLAYED,
      '/api/live/cursor/0': { ...PLAYED, line_cursor: 0 },
      '/api/live/cursor/2': { ...PLAYED, line_cursor: 2 },
    })
    renderPage(<BoardPage />)
    await screen.findByRole('button', { name: '1. e4' })

    await userEvent.keyboard('{End}')
    await waitFor(() => expect(liveWrites.map((w) => w.path)).toEqual(['/api/live/cursor/2']))
  })

  it('starts and stops the engine with E', async () => {
    stubFetch({ '/api/live': IDLE })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')
    const engine = screen.getByRole('switch', { name: 'Live' })

    await userEvent.keyboard('e')
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    await waitFor(() => expect(engine).toBeChecked())

    await userEvent.keyboard('e')
    await waitFor(() => expect(engine).not.toBeChecked())
  })

  it('flips the board with F and leaves the game-only keys alone', async () => {
    stubFetch({ '/api/live': IDLE })
    renderPage(<BoardPage />)
    const board = await screen.findByTestId('board')
    const flipped = () => board.closest('.orientation-black') !== null

    expect(flipped()).toBe(false)
    await userEvent.keyboard('f')
    await waitFor(() => expect(flipped()).toBe(true))
    // N writes a note about a game's position; there is no game here, so nothing opens.
    await userEvent.keyboard('n')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(liveWrites).toEqual([])
  })

  it('jumps to a move that is clicked', async () => {
    stubFetch({ '/api/live': PLAYED, '/api/live/moves/2': { ...PLAYED, line_cursor: 2, at: 2 } })
    renderPage(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: '1… e6' }))
    await waitFor(() => expect(liveWrites.map((w) => w.path)).toEqual(['/api/live/moves/2']))
  })

  it('plays an engine line up to the move that is clicked, in one write', async () => {
    stubFetch({ '/api/live': IDLE, '/api/live/line': PLAYED })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')
    await userEvent.click(
      screen.getByRole('switch', { name: 'Live' }),
    )
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    deliver({
      event: 'stream.snapshot',
      session_id: 'str_1',
      seq: 1,
      engine_id: 1,
      engine: 'stockfish',
      runner_id: null,
      fen: START,
      multipv: 3,
      depth: 20,
      nodes: 1_000,
      nps: 500,
      time_ms: 2_000,
      lines: [{ multipv: 1, cp: 30, mate: null, pv: ['e2e4', 'e7e5', 'g1f3'] }],
      at: '2026-08-26T10:00:10+00:00',
    })

    // The second move of the line: the board stands after it, and Nf3 stays ahead.
    await userEvent.click(await screen.findByRole('button', { name: 'e5' }))

    await waitFor(() =>
      expect(liveWrites).toEqual([
        { path: '/api/live/line', body: { ucis: ['e2e4', 'e7e5', 'g1f3'], stand: 2 } },
      ]),
    )
  })

  it('says why a step was refused', async () => {
    stubFetch({
      '/api/live': PLAYED,
      '/api/live/cursor/2': [422, { error: 'validation_error', detail: 'move 2 is outside' }],
    })
    renderPage(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Forward' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('move 2 is outside')
  })
})

/** 1. e4 e6 with 1... c5 2. Nf3 beside it, and the board after 1... c5. */
const TWO_LINES: LiveState = {
  ...PLAYED,
  fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
  turn: 'white',
  last_move: 'c7c5',
  moves: ['e2e4', 'c7c5'],
  line_moves: [
    { uci: 'e2e4', san: 'e4' },
    { uci: 'c7c5', san: 'c5' },
    { uci: 'g1f3', san: 'Nf3' },
  ],
  line_cursor: 2,
  movetext: '1. e4 c5',
  tree: [
    { id: 1, parent: null, uci: 'e2e4', san: 'e4', given: false },
    { id: 2, parent: 1, uci: 'e7e6', san: 'e6', given: false },
    { id: 3, parent: 1, uci: 'c7c5', san: 'c5', given: false },
    { id: 4, parent: 3, uci: 'g1f3', san: 'Nf3', given: false },
  ],
  at: 3,
}

describe('the side lines', () => {
  const inMoves = (name: string) => screen.getByRole('button', { name })
  const menuOn = async (name: string) => {
    fireEvent.contextMenu(inMoves(name), { button: 2 })
    return screen.findByRole('menu')
  }

  it('draws one under the move it replaces and goes back into it on a click', async () => {
    stubFetch({ '/api/live': TWO_LINES, '/api/live/moves/4': { ...TWO_LINES, line_cursor: 3, at: 4 } })
    renderPage(<BoardPage />)

    const side = await screen.findByTestId('side-line')
    expect(side).toHaveTextContent('1…c52.Nf3')
    expect(screen.getByTestId('main-line')).toHaveTextContent('1e4e6')
    expect(inMoves('1… c5')).toHaveAttribute('aria-current', 'step')
    // What → brings back is quieter than the moves that lead to the board.
    expect(inMoves('2. Nf3')).toHaveClass('text-soft')

    await userEvent.click(inMoves('2. Nf3'))
    await waitFor(() => expect(liveWrites.map((w) => w.path)).toEqual(['/api/live/moves/4']))
    await waitFor(() => expect(inMoves('2. Nf3')).toHaveAttribute('aria-current', 'step'))
  })

  it('removes a side line from the menu of any of its moves, showing first what goes', async () => {
    stubFetch({ '/api/live': TWO_LINES, '/api/live/moves/3': PLAYED })
    renderPage(<BoardPage />)
    await screen.findByTestId('side-line')

    await menuOn('2. Nf3')
    // There is no game to pin a line to, and nothing comes after the last move.
    expect(screen.queryByRole('menuitem', { name: 'Pin up to here' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Remove moves after this' })).toBeDisabled()
    const remove = screen.getByRole('menuitem', { name: 'Remove line' })
    await userEvent.hover(remove)
    expect(inMoves('1… c5')).toHaveAttribute('data-going')
    expect(inMoves('2. Nf3')).toHaveAttribute('data-going')
    expect(inMoves('1… e6')).not.toHaveAttribute('data-going')

    await userEvent.click(remove)
    await waitFor(() => expect(screen.queryByTestId('side-line')).not.toBeInTheDocument())
    expect(removed).toEqual(['/api/live/moves/3?after=false'])
  })

  it('promotes a side line to the main line', async () => {
    const [e4, e6, c5, nf3] = TWO_LINES.tree!
    stubFetch({
      '/api/live': TWO_LINES,
      '/api/live/moves/4/promote': { ...TWO_LINES, tree: [e4!, c5!, nf3!, e6!] },
    })
    renderPage(<BoardPage />)
    await screen.findByTestId('side-line')

    await menuOn('1… e6')
    expect(screen.getByRole('menuitem', { name: 'Promote to main' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')

    await menuOn('2. Nf3')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Promote to main' }))
    await waitFor(() => expect(screen.getByTestId('side-line')).toHaveTextContent('1…e6'))
    expect(liveWrites.map((write) => write.path)).toEqual(['/api/live/moves/4/promote'])
  })

  it('offers a game that stands aside only its way back', async () => {
    const [e4, e6, c5, nf3] = TWO_LINES.tree!
    const tree = [{ ...e4!, given: true }, c5!, nf3!, { ...e6!, given: true }]
    stubFetch({ '/api/live': { ...TWO_LINES, tree } })
    renderPage(<BoardPage />)
    await screen.findByTestId('side-line')
    await menuOn('1… e6')
    expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual([
      'Promote to main',
    ])
  })

  it('cuts off what comes after a move and keeps the move', async () => {
    stubFetch({ '/api/live': TWO_LINES, '/api/live/moves/3': TWO_LINES })
    renderPage(<BoardPage />)
    await screen.findByTestId('side-line')
    await menuOn('1… c5')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove moves after this' }))
    await waitFor(() => expect(removed).toEqual(['/api/live/moves/3?after=true']))
  })

  it('has no menu on the moves the board was set up with', async () => {
    const given = TWO_LINES.tree!.map((move) => ({ ...move, given: move.id < 3 }))
    stubFetch({ '/api/live': { ...TWO_LINES, tree: given } })
    renderPage(<BoardPage />)
    await screen.findByTestId('side-line')
    fireEvent.contextMenu(inMoves('1… e6'), { button: 2 })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(await menuOn('1… c5')).toBeInTheDocument()
  })

  it('copies everything on the board with C', async () => {
    const pgn = '1. e4 e6 ( 1... c5 2. Nf3 ) *'
    stubFetch({ '/api/live': TWO_LINES, '/api/live/pgn': pgn })
    renderPage(<BoardPage />)
    await screen.findByTestId('side-line')
    const user = userEvent.setup()
    await user.keyboard('c')
    expect(await screen.findByText('PGN copied')).toBeInTheDocument()
    expect(await navigator.clipboard.readText()).toContain(pgn)
  })

  it('fills a note with the moves in the notation they are listed in', async () => {
    localStorage.setItem(NOTATION_KEY, JSON.stringify({ style: 'figurines' }))
    resetNotationPrefs()
    try {
      stubFetch({ '/api/live': { ...TWO_LINES, line_cursor: 3, movetext: '1. e4 c5 2. Nf3', at: 4 } })
      renderPage(<BoardPage />)
      expect(await screen.findByTestId('side-line')).toHaveTextContent('2.♞f3')
      await userEvent.click(screen.getByRole('button', { name: 'Save as note…' }))
      expect(screen.getByLabelText('Note about this position')).toHaveValue('1. e4 c5 2. ♞f3\n')
    } finally {
      localStorage.removeItem(NOTATION_KEY)
      resetNotationPrefs()
    }
  })

  it('updates the note the board belongs to', async () => {
    const changed = { ...TWO_LINES, note_id: 5, note_saved: false }
    stubFetch({ '/api/live': changed, '/api/live/note': { ...changed, note_saved: true } })
    renderPage(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Update note' }))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Update note' })).not.toBeInTheDocument()
  })

  it('has nothing to copy on an empty board', async () => {
    stubFetch({ '/api/live': IDLE })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')
    expect(screen.queryByRole('button', { name: 'Copy PGN' })).not.toBeInTheDocument()
  })
})

describe('setting up', () => {
  it('sets the board up from a paste and closes', async () => {
    stubFetch({
      '/api/live': IDLE,
      '/api/live/setup': { ...PLAYED, ply: 2, line_cursor: 2, moves: [], driver: 'owner' },
    })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')

    await userEvent.click(screen.getByRole('button', { name: /Set up/ }))
    await userEvent.type(screen.getByLabelText('FEN or PGN to set up'), '1. e4 e6')
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }))

    await waitFor(() =>
      expect(liveWrites).toEqual([{ path: '/api/live/setup', body: { text: '1. e4 e6' } }]),
    )
    expect(await screen.findByText('PGN · ply 2')).toBeInTheDocument()
    expect(screen.queryByLabelText('FEN or PGN to set up')).not.toBeInTheDocument()
  })

  it('says inline what is wrong with a paste, and keeps it to fix', async () => {
    stubFetch({
      '/api/live': IDLE,
      '/api/live/setup': [
        422,
        { error: 'validation_error', detail: 'that is neither a FEN nor a PGN' },
      ],
    })
    renderPage(<BoardPage />)
    await screen.findByTestId('board')

    await userEvent.click(screen.getByRole('button', { name: /Set up/ }))
    await userEvent.type(screen.getByLabelText('FEN or PGN to set up'), 'hello')
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('that is neither a FEN nor a PGN')
    expect(screen.getByLabelText('FEN or PGN to set up')).toHaveValue('hello')
  })
})

it('navigates queued positions and resets the shared session', async () => {
  const first = { ...SHOWING, position_index: 0, position_count: 2 }
  stubFetch({ '/api/live': first, '/api/games/7': GAME,
    '/api/live/positions/1': { ...first, position_index: 1 },
    '/api/live/positions/0': first, '/api/live/reset': IDLE, ...ASSISTANT_ON })
  renderPage(<BoardPage />)
  expect(await screen.findByText('1 / 2')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: "The assistant's previous position" })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: "The assistant's next position" }))
  expect(await screen.findByText('2 / 2')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: "The assistant's next position" })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: "The assistant's previous position" }))
  expect(await screen.findByText('1 / 2')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
  expect(await screen.findByText('Starting position')).toBeInTheDocument()
})

it('keeps the assistant’s queue out of sight while the assistant is off', async () => {
  stubFetch({ '/api/live': { ...SHOWING, position_index: 0, position_count: 2 }, '/api/games/7': GAME })
  renderPage(<BoardPage />)
  await screen.findByText('kn1ghtmare — phib · ply 1')
  expect(screen.queryByText('1 / 2')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: "The assistant's next position" })).not.toBeInTheDocument()
})

/** The bodies of the notes that were written, in order. */
function savedNotes(): Record<string, unknown>[] {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => String(input) === '/api/notes' && init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
}

describe('annotating', () => {
  const NOTHING_KNOWN = {
    fen: AFTER_E4,
    side_to_move: 'black',
    notes: [],
    games: { total: 0, wins: 0, draws: 0, losses: 0, score: null, reference_games: 0, recent: [] },
    repertoire: [],
  }
  const written = {
    id: 5,
    text: 'x',
    tags: [],
    created_at: '2026-12-31T09:00:00Z',
    updated_at: '2026-12-31T09:00:00Z',
  }

  it('writes a note about the position, which takes the Board along', async () => {
    stubFetch({ '/api/live': PLAYED, '/api/positions/knowledge': NOTHING_KNOWN, '/api/notes': written })
    renderPage(<BoardPage />)
    await screen.findByText('Starting position + 1 played')
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Annotate' }))
    const text = await screen.findByLabelText('Note text')
    await waitFor(() => expect(text).not.toHaveAttribute('readonly'))
    // A sign judges a move of a game, and there is none here.
    expect(screen.queryByRole('group', { name: 'Symbols' })).not.toBeInTheDocument()
    await userEvent.type(text, 'Best by test{Enter}')
    await waitFor(() => expect(savedNotes()).toHaveLength(1))
    expect(savedNotes()[0]).toMatchObject({ text: 'Best by test', fen: AFTER_E4, keep_board: true })
    expect(savedNotes()[0]).not.toHaveProperty('game_id')
  })

  it('marks the move of the game on the Board', async () => {
    stubFetch({
      '/api/live': SHOWING,
      '/api/games/7': GAME,
      '/api/games/7/lines': [],
      '/api/positions/knowledge': NOTHING_KNOWN,
      '/api/notes': written,
    })
    renderPage(<BoardPage />)
    await screen.findByText('kn1ghtmare — phib · ply 1')
    await userEvent.keyboard('n')
    expect(await screen.findByLabelText('Note text')).toHaveFocus()
    const signs = await screen.findByRole('group', { name: 'Symbols' })
    await waitFor(() => expect(screen.getByLabelText('Note text')).not.toHaveAttribute('readonly'))
    await userEvent.click(within(signs).getByRole('button', { name: 'Mistake' }))
    await waitFor(() => expect(savedNotes()).toHaveLength(1))
    expect(savedNotes()[0]).toMatchObject({ symbols: ['?'], game_id: 7, ply: 1, keep_board: true })
  })

  it('lists the notes of every move, and goes to one and into its box', async () => {
    const on = (id: number, move_id: number, text: string, fen: string) => ({
      move_id,
      note: { ...written, id, text, fen, scope: 'position' },
    })
    const older = { ...written, id: 6, text: 'an older one', fen: AFTER_E4 }
    stubFetch({
      '/api/live': { ...PLAYED, at: 2, line_cursor: 2, fen: FRENCH },
      '/api/live/notes': [on(8, 1, 'Best by test', AFTER_E4), on(6, 1, 'an older one', AFTER_E4)],
      '/api/live/moves/1': PLAYED,
      '/api/positions/knowledge': { ...NOTHING_KNOWN, notes: [{ ...older, id: 8 }, older] },
    })
    renderPage(<BoardPage />)
    // The board stands a move further on.
    const row = await screen.findByRole('button', { name: /an older one/ })
    expect(row).toHaveTextContent('1.e4')
    expect(screen.getByRole('button', { name: /Best by test/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Notes/ })).toHaveTextContent('2')

    await userEvent.click(row)
    expect(liveWrites).toContainEqual({ path: '/api/live/moves/1', body: null })
    // The one that was clicked, not the newest there.
    await waitFor(() => expect(screen.getByLabelText('Note text')).toHaveValue('an older one'))
  })

  it('has the box over the board on a phone, whichever tab is open', async () => {
    windowIs(390)
    stubFetch({ '/api/live': PLAYED, '/api/positions/knowledge': NOTHING_KNOWN })
    renderPage(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Note' }))
    expect(screen.getByLabelText('Note text')).toHaveFocus()
    const box = screen.getByTestId('note-composer')
    expect(
      box.compareDocumentPosition(screen.getByTestId('board-column')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Moves' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
    expect(screen.getAllByTestId('note-composer')).toHaveLength(1)
  })
})

describe('the Assistant button', () => {
  it('says what an assistant could do here, and where to switch it on', async () => {
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME })
    renderPage(<BoardPage />)
    const button = await screen.findByRole('button', { name: 'Assistant' })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(button)
    expect(screen.getByRole('link', { name: 'Switch it on in the settings' })).toHaveAttribute(
      'href',
      '/settings/general#features',
    )
    // What one wrote before it was switched off stays out of sight.
    expect(screen.queryByText(SHOWING.text!)).not.toBeInTheDocument()
  })

  it('leads to the keys while there are none, and has a question to take along once there are', async () => {
    stubFetch({ '/api/live': PLAYED, '/api/mcp-keys': [], ...ASSISTANT_ON })
    const { unmount } = renderPage(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Assistant' }))
    expect(await screen.findByRole('link', { name: 'Connect it' })).toHaveAttribute('href', '/settings/ai')
    unmount()

    const key = { id: 1, name: 'claude', created_at: '2026-12-31T09:00:00Z' }
    stubFetch({ '/api/live': PLAYED, '/api/mcp-keys': [key], ...ASSISTANT_ON })
    renderPage(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Assistant' }))
    expect(await screen.findByRole('button', { name: 'Copy the question' })).toBeInTheDocument()
  })

  it('closes over the words, and opens again with new ones', async () => {
    stubFetch({ '/api/live': SHOWING, '/api/games/7': GAME, ...ASSISTANT_ON })
    renderPage(<BoardPage />)
    await screen.findByText(SHOWING.text!)
    await userEvent.click(screen.getByRole('button', { name: 'Assistant' }))
    expect(screen.queryByText(SHOWING.text!)).not.toBeInTheDocument()
    deliver({ event: 'live.updated', ...SHOWING, driver: 'assistant', text: 'Look again.' })
    expect(await screen.findByText('Look again.')).toBeInTheDocument()
  })
})
