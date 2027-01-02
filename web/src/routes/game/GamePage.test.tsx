import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { usePageChrome } from '@/components/shell/PageChrome'
import { hostOpenOnBoard } from '@/lib/board/openOnBoard'
import { queryKeys } from '@/lib/api/keys'
import type {
  GameDetail,
  LineResponse,
  MoveRow,
  NoteResponse,
  RunResponse,
  RunnersStatus,
} from '@/lib/api/types'
import { LINE_PREVIEW_DEFAULTS } from '@/lib/board/linePreview'
import { setLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import { EventsProvider } from '@/lib/events/EventsProvider'
import { rememberBlunders, rememberTrail, resetTrail } from '@/routes/games/gameTrail'

import { toast } from '@/lib/toast'
import { setEngineHidden } from '@/lib/ui/engineVisibility'
import { MOBILE_QUERY, STACKED_QUERY } from '@/lib/ui/media'
import { COLLAPSED_PANES_KEY, resetCollapsedPanes, setPaneCollapsed } from '@/lib/ui/paneCollapsePrefs'

import { COMPOSER_TEXT_ID } from './components/NoteComposer'
import { GamePage, MOVES_WIDTH_KEY } from './GamePage'
import { moveFigure } from './moveFigure'
import { setMaiaCompare } from './maiaPreferences'
import { readRetryNotes, readRetryOnly, writeRetryNotes, writeRetryOnly } from './retryPreferences'
import { resetSessionVariations } from './sessionVariations'

// A refused run is said in the Analyse dialog now, so nothing here should reach a toast;
// mocked so the tests that care can say so, rather than to see how sonner draws one.
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

// jsdom builds PointerEvents but captures nothing, and the splitter asks for the capture
// before it reads a single delta.
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = function setPointerCapture() {}
  Element.prototype.releasePointerCapture = function releasePointerCapture() {}
  Element.prototype.hasPointerCapture = function hasPointerCapture() {
    return false
  }
}

// The events socket is not what most of these tests are about; a stub that never opens
// keeps the provider quiet. `emit` is there for the one test that does drive it.
class SilentSocket {
  static readonly OPEN = 1
  static instances: SilentSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  constructor() {
    SilentSocket.instances.push(this)
  }
  close() {}
  emit(frame: Record<string, unknown>) {
    act(() => this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(frame) })))
  }
}

function move(ply: number, san: string, uci: string, extra: Partial<MoveRow> = {}): MoveRow {
  return { ply, move_number: Math.floor(ply / 2) + 1, san, uci, ...extra }
}

const DETAIL: GameDetail = {
  game: {
    id: 14,
    source: 'lichess',
    url: 'https://lichess.org/abcd1234',
    played_at: '2016-12-07T12:28:49Z',
    color: 'white',
    result: '0-1',
    outcome: 'loss',
    white: 'phib',
    black: 'lichess AI level 2',
    white_rating: 1500,
    eco: 'B01',
    opening: 'Scandinavian Defense',
    speed: 'correspondence',
    ply_count: 4,
  },
  ply_range: null,
  // The owner's own tree from the starting position: two continuations he has been down
  // before. Keyed by the ply the position precedes, as the service ships it.
  book: {
    0: {
      games: 9,
      moves: [
        { uci: 'e2e4', san: 'e4', games: 6, wins: 3, draws: 1, losses: 2, avg_win_loss: 9 },
        { uci: 'd2d4', san: 'd4', games: 3, wins: 0, draws: 1, losses: 2, avg_win_loss: 16 },
      ],
    },
  },
  moves: [
    move(0, 'e4', 'e2e4', {
      classification: 'best',
      eval_before_cp: 45,
      eval_after_cp: 40,
      win_after: 53.68,
      best_move_uci: 'e2e4',
      best_lines: [{ multipv: 1, cp: 45, mate: null, pv: ['e2e4', 'e7e5'] }],
      run_id: 18,
    }),
    move(1, 'd5', 'd7d5', {
      classification: 'blunder',
      eval_before_cp: -40,
      eval_after_cp: -300,
      win_before: 46.32,
      win_after: 20,
      win_loss: 26.32,
      best_move_uci: 'c7c6',
      best_lines: [{ multipv: 1, cp: 40, mate: null, pv: ['c7c6', 'd2d4'] }],
      run_id: 18,
      maia: { '1500': [{ uci: 'd7d5', san: 'd5', rank: 1, p: 0.62 }] },
    }),
    move(2, 'exd5', 'e4d5', { eval_after_cp: 310, win_after: 80 }),
    move(3, 'Qxd5', 'd8d5', { eval_after_cp: 305, win_after: 21 }),
  ],
  runs: [
    {
      id: 18,
      requested: true,
      status: 'done',
      engine: 'stockfish',
      engine_kind: 'uci',
      nodes: 400_000,
      multipv: 3,
      finished_at: new Date(Date.now() - 3 * 24 * 3600_000).toISOString(),
    },
  ],
  notes: [
    {
      id: 4,
      text: 'The Scandinavian invites the queen out early; you paid for it on move 2.',
      tags: ['opening'],
      ply: 1,
      // Written elsewhere — it names no game — and reaching this one through the position
      // it is about, which is what `scope: 'position'` means. The Notes panel marks such a
      // row as somebody else's, and the composer will not rewrite it.
      scope: 'position',
      created_at: new Date(Date.now() - 2 * 24 * 3600_000).toISOString(),
      updated_at: new Date(Date.now() - 2 * 24 * 3600_000).toISOString(),
    } as GameDetail['notes'] extends (infer T)[] | null | undefined ? T : never,
  ],
}

const QUEUED_RUN: RunResponse = {
  id: 21,
  game_id: 14,
  requested: true,
  status: 'queued',
  depth: 24,
  multipv: 4,
  priority: 10,
  attempts: 0,
  created_at: new Date().toISOString(),
}

/** What the Analyse dialog offers: the one local engine, holding the analysis role. */
const ANALYSIS_ENGINES = [
  { engine_id: 1, name: 'stockfish', default: true, runner_id: null, host: 'this host' },
]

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

let posted: { url: string; body: unknown }[] = []

/**
 * How the next POST is refused, when a test is about the refusal. `null` is the ordinary
 * case, where every write is accepted.
 */
let refusePost: { status: number; body: unknown } | null = null
/**
 * The pinned lines the stubbed backend is holding. Set by the tests that care; the fold of
 * pinned and session lines is exercised as a pure function in `variationRows.test.ts`, so
 * what these tests are about is the wiring — what is drawn, and what is written.
 */
let lineRows: LineResponse[] = []

const NOTE_TAGS = [{ tag: 'opening', notes: 3 }]

/** `POST /notes` answered the way the backend does: the note with its anchors resolved. */
function savedNote(body: Record<string, unknown>): NoteResponse {
  const now = new Date().toISOString()
  return {
    id: 99,
    text: String(body.text ?? ''),
    tags: (body.tags as string[] | undefined) ?? [],
    symbols: (body.symbols as string[] | undefined) ?? [],
    shapes: (body.shapes as NoteResponse['shapes'] | undefined) ?? [],
    game_id: (body.game_id as number | undefined) ?? null,
    ply: (body.ply as number | undefined) ?? null,
    line_id: body.line ? 7 : ((body.line_id as number | undefined) ?? null),
    source: 'web',
    created_at: now,
    updated_at: now,
  }
}
/** Every `/streams` request, method included — an open and a close are not the same call. */
let streamCalls: { method: string; url: string; body: unknown }[] = []

/** What the live Maia endpoint answers after 1.e4 d5, at the deployment's target elo. */
const MAIA_LIVE = {
  elo: 1700,
  policy: [
    { uci: 'e4d5', san: 'exd5', rank: 1, p: 0.71 },
    { uci: 'b1c3', san: 'Nc3', rank: 2, p: 0.12 },
  ],
  rollout: [
    { uci: 'e4d5', san: 'exd5', p: 0.71 },
    { uci: 'd8d5', san: 'Qxd5', p: 0.64 },
  ],
}

/** Who practice can be against: the one local Stockfish, held to a rating, and no Maia. */
const PRACTICE_OPPONENTS = {
  engines: [
    {
      engine_id: 1,
      name: 'stockfish',
      runner_id: null,
      available: true,
      reason: null,
      strength: { min: 1320, max: 3190, default: 1320 },
    },
  ],
  default_engine_id: 1,
  maia: { available: false, reason: 'no human-move model is chosen' },
  movetime_ms: { default: 1000, min: 100, max: 10000 },
}

function stubFetch(
  overrides: Record<string, unknown> = {},
  { maiaStatus = 200 }: { maiaStatus?: number } = {},
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.includes('/maia/policy')) {
      posted.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (maiaStatus !== 200) {
        return json({ error: 'maia_unavailable', detail: 'No local Maia engine.' }, maiaStatus)
      }
      return json(MAIA_LIVE)
    }
    if (url.endsWith('/api/settings')) return json(overrides['/settings'] ?? { maia_enabled: 1 })
    if (url.includes('/practice/opponents')) return json(PRACTICE_OPPONENTS)
    if (url.includes('/practice/move')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as { fen: string }) : null
      posted.push({ url, body })
      // Black's answer to whatever White just played from the start: e5 is legal after any of
      // the first moves these tests type.
      return json({
        uci: 'e7e5',
        san: 'e5',
        engine_id: 1,
        engine: 'stockfish',
        runner_id: null,
        elo: 1700,
        movetime_ms: 1000,
      })
    }
    if (url.includes('/auth/status')) {
      return json({ setup_required: false, authenticated: true, maia_target_elo: 1700 })
    }
    if (url.includes('/streams')) {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      streamCalls.push({ method, url, body })
      if (method === 'DELETE') return new Response(null, { status: 204 })
      if (method === 'POST') {
        if (refusePost) return json(refusePost.body, refusePost.status)
        return json(
          {
            id: 'str_1',
            surface: 'game',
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
    if (url.includes('/notes/tags')) return json(NOTE_TAGS)
    // `/games/14/lines` would otherwise be answered by the `/games/14` fragment below, and
    // a game detail is not a list of lines.
    if (url.includes('/lines') || url.includes('/notes')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      if (method === 'POST') {
        if (refusePost) return json(refusePost.body, refusePost.status)
        posted.push({ url, body })
        return url.includes('/notes')
          ? json(savedNote(body ?? {}), 201)
          : json(lineRows[0] ?? { id: 7, game_id: 14, base_ply: 0, moves: [], sans: [] }, 201)
      }
      if (method === 'PATCH' && url.includes('/lines/')) {
        posted.push({ url, body })
        if (refusePost) return json(refusePost.body, refusePost.status)
        const { length } = body as { length: number }
        const asked = lineRows.find((row) => url.endsWith(`/lines/${row.id}`))!
        const cut = { ...asked, moves: asked.moves.slice(0, length), sans: asked.sans.slice(0, length) }
        lineRows = lineRows.map((row) => (row === asked ? cut : row))
        return json(cut)
      }
      // The note as it is now, its line named: that is what has the lines read again.
      if (method === 'PATCH' && url.includes('/notes')) {
        const held = lineRows.flatMap((row) => row.notes ?? [])[0]
        return json({ ...savedNote(body ?? {}), ...held, ...body, updated_at: new Date().toISOString() })
      }
      if (method === 'DELETE') {
        posted.push({ url, body: null })
        return new Response(null, { status: 204 })
      }
      // Only an override that names this collection: `'/games/14'` is a fragment of
      // `/games/14/lines` too, and a game detail is not a list of lines.
      for (const [fragment, payload] of Object.entries(overrides)) {
        if ((fragment.includes('/lines') || fragment.includes('/notes')) && url.includes(fragment)) {
          return json(payload)
        }
      }
      return json(url.includes('/lines') ? lineRows : [])
    }
    // "Show the engine" on a game imported with it held back: answers with the game as it
    // now reads, and the page refetches the detail through whatever `fetch` is by then.
    if (method === 'PUT' && url.includes('/engine')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as { hidden: boolean }) : null
      posted.push({ url, body })
      return json({ ...DETAIL.game, engine_hidden: body?.hidden ?? false })
    }
    if (method === 'POST') {
      posted.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (refusePost) return json(refusePost.body, refusePost.status)
      return json(QUEUED_RUN, 202)
    }
    if (url.includes('/runners/status')) return json(RUNNERS_STATUS)
    for (const [fragment, payload] of Object.entries(overrides)) {
      if (url.includes(fragment)) return json(payload)
    }
    if (url.includes('/games/14')) return json(DETAIL)
    if (url.includes('/analysis/engines')) return json(ANALYSIS_ENGINES)
    if (url.includes('/analysis/runs')) return json([])
    if (url.includes('/stats/worst-moments')) return json([])
    if (url.includes('/health')) return json({ status: 'ok' })
    if (url.includes('/live')) return json({ active: false, moves: [], arrows: [], squares: [], viewer_count: 0 })
    return json({ error: 'not_found', detail: url }, 404)
  })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * `Providers` no longer carries the `/events` socket — it hangs inside `AuthGate`, so a
 * signed-out browser never dials it. A test that mounts a page on its own is standing in
 * for the authenticated side of that gate, so it supplies the provider the gate would.
 */
/**
 * Stands in for the explorer, and reports the address the page navigated to — the way back
 * to the game rides in router state, which is not in the URL and cannot be read off it.
 */
function ExplorerStub() {
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? ''
  return (
    <div data-testid="explorer-stub" data-search={location.search} data-from={from} />
  )
}

/** What the page asked the titlebar for: its trail (label → address) and the phone's back. */
function ChromeProbe() {
  const { breadcrumb, back } = usePageChrome()
  return (
    <div data-testid="chrome">
      {breadcrumb.map((crumb, index) => (
        <span key={index} data-testid="crumb" data-to={crumb.to ?? ''}>
          {crumb.label}
        </span>
      ))}
      {back ? (
        <span data-testid="back" data-to={back.to}>
          {back.label}
        </span>
      ) : null}
    </div>
  )
}

function renderPage(
  entry: string | { pathname: string; state: unknown } = '/games/14',
  /** The game as an earlier visit left it in the cache: drawn at once, and asked for again. */
  cached?: GameDetail,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  })
  if (cached) client.setQueryData(queryKeys.gameDetail(14, { notes: true }), cached)
  const view = render(
    <Providers client={client}>
      <ChromeProbe />
      <EventsProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/games/:id" element={<GamePage />} />
            <Route path="/explorer" element={<ExplorerStub />} />
          </Routes>
        </MemoryRouter>
      </EventsProvider>
    </Providers>,
  )
  return Object.assign(view, { client })
}

beforeEach(() => {
  posted = []
  refusePost = null
  streamCalls = []
  lineRows = []
  vi.mocked(toast.error).mockClear()
  SilentSocket.instances = []
  // Kept lines are session-scoped, and a test file is one session: each test starts on a
  // game nobody has read yet.
  resetSessionVariations()
  resetTrail()
  // ⇧E is a mode that outlives a route, and it is written down — so it outlives a test, and
  // a whole test file, unless it is put back. Written rather than forgotten: forgetting the
  // cache only re-reads whatever the last test stored, which is how this leaked into the
  // phone-layout tests on CI while passing on a machine whose jsdom has no storage at all.
  setEngineHidden(false)
  moveFigure.set('clock')
  writeRetryOnly('all')
  writeRetryNotes(false)
  vi.stubGlobal('WebSocket', SilentSocket)
  vi.stubGlobal('fetch', stubFetch())
})

afterEach(() => {
  vi.unstubAllGlobals()
  setEngineHidden(false)
  for (const pane of ['engine', 'moves', 'notes', 'evalGraph'] as const) {
    setPaneCollapsed(pane, false)
  }
})

describe('GamePage', () => {
  it('holds the three-column geometry while the payload is in flight', () => {
    renderPage()
    expect(screen.getByTestId('game-skeleton')).toBeInTheDocument()
  })

  it('renders the header, the board, the moves and the engine lines', async () => {
    renderPage()
    expect(await screen.findByText('Scandinavian Defense')).toBeInTheDocument()
    expect(screen.getByText('B01')).toBeInTheDocument()
    expect(screen.getByText('0–1')).toBeInTheDocument()
    expect(screen.getByText(/analysed .* ago/)).toBeInTheDocument()

    // The players are no longer part of the header line: they are two slim rows flanking
    // the board, one per side, each with its own name and rating. The board is white-side
    // up (the owner's colour), so the black row is the one above it.
    const [top, bottom] = screen.getAllByTestId('player-row')
    expect([top?.dataset.side, bottom?.dataset.side]).toEqual(['black', 'white'])
    expect(within(bottom!).getByText('phib')).toBeInTheDocument()
    expect(within(bottom!).getByText('1500')).toBeInTheDocument()
    expect(within(top!).getByText('lichess AI level 2')).toBeInTheDocument()

    // Board is chessground, at the starting position. The board is playable (a move
    // branches an analysis line off the game), so chessground keeps a drag ghost of its
    // own alongside the 32 real pieces.
    expect(screen.getByTestId('board').querySelectorAll('piece:not(.ghost)')).toHaveLength(32)
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()

    // Engine lines describe the position on the board, from the run that produced them —
    // named, with its spend, over the engine column of the one box that carries them.
    expect(within(screen.getByTestId('maia-panel')).getByText('stockfish')).toBeInTheDocument()
    expect(screen.getByText('MPV 3')).toBeInTheDocument()

    // The analysis trigger lives in the engine pane's title strip, beside the live switch
    // it is fenced off from, and not in the board's transport row.
    const analyse = screen.getByRole('button', { name: 'Analyse game…' })
    expect(within(screen.getByTestId('maia-engine-lines')).getByRole('button', { name: 'Analyse game…' })).toBe(
      analyse,
    )
    // The board's own toggles are not in that row either: they ride the top player row.
    const toggles = screen.getByRole('button', { name: 'Flip the board' }).parentElement
    expect(toggles?.contains(analyse)).toBe(false)
    const [topRow] = screen.getAllByTestId('player-row')
    expect(topRow!.contains(toggles!)).toBe(true)
  })

  it('moves Analyse game… into the board row while the engine is hidden', async () => {
    setEngineHidden(true)
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // ⇧E takes the engine pane away, and asking is what a reader does next.
    expect(screen.queryByTestId('maia-engine-lines')).not.toBeInTheDocument()
    const analyse = screen.getByRole('button', { name: 'Analyse game…' })
    // The board row is the one holding the transport, which is where Analyse game… stands in.
    const row = screen.getByRole('button', { name: 'First' }).closest('div')!.parentElement!
      .parentElement!
    expect(row.contains(analyse)).toBe(true)
  })

  it('puts both players’ Lichess-style totals to the left of the evaluation chart', async () => {
    const counted: GameDetail = {
      ...DETAIL,
      moves: DETAIL.moves.map((row, index) => ({
        ...row,
        by_owner: index % 2 === 0,
        classification:
          index === 0
            ? 'mistake'
            : index === 1 || index === 3
              ? 'blunder'
              : 'inaccuracy',
      })),
    }
    vi.stubGlobal('fetch', stubFetch({ '/games/14': counted }))

    renderPage()
    await screen.findByText('Evaluation')

    const summary = screen.getByTestId('player-summaries')
    const plot = screen.getByTestId('evaluation-plot')
    expect(screen.getByRole('checkbox', { name: 'only mine' })).toBeChecked()

    // Two labelled clusters now, white first — the half of the curve above the axis — each
    // naming its own player rather than saying You/Opponent, and each stating its counts as
    // a glyph-coloured number plus ACPL. The counts stay two-player whatever "only mine"
    // says: that checkbox hides the opponent's marks on the plot, not the arithmetic.
    const [white, black] = within(summary).getAllByRole('group')
    expect(white).toHaveAccessibleName(
      /^phib: 0 blunders, 1 mistakes, 1 inaccuracies, \d+ average centipawn loss$/,
    )
    expect(black).toHaveAccessibleName(
      /^lichess AI level 2: 2 blunders, 0 mistakes, 0 inaccuracies, .* centipawn loss$/,
    )
    // Count and glyph are separate cells, not one token: that is what lets the numbers line
    // up in a column of their own, which is the whole reason the block reads down the page.
    expect(within(white!).getByTitle('1 mistakes')).toHaveTextContent(/^1$/)
    expect(within(black!).getByTitle('2 blunders')).toHaveTextContent(/^2$/)
    expect(within(white!).getByText('??')).toBeInTheDocument()
    expect(within(white!).getByTitle('Average centipawn loss')).toHaveTextContent(/^ACPL$/)
    const tally = within(white!).getByTitle('0 blunders').parentElement!
    expect(
      Array.from(tally.children)
        .map((cell) => cell.getAttribute('title'))
        .filter(Boolean),
    ).toEqual(['0 blunders', '1 inaccuracies', '1 mistakes', 'Average centipawn loss'])
    expect(summary.compareDocumentPosition(plot)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('offers no move-time tab for a game played without a clock', async () => {
    renderPage()
    await screen.findByText('Evaluation')
    expect(screen.queryByRole('tab', { name: 'Move time' })).not.toBeInTheDocument()
  })

  it('reads the clock on the graph pane’s second tab', async () => {
    const user = userEvent.setup()
    // A 3+2 game: the reading after each ply, from which a think is the mover's previous
    // reading plus the increment, less this one — the first move from the initial time.
    const clocked: GameDetail = {
      ...DETAIL,
      game: { ...DETAIL.game, initial_clock: 180, increment: 2 },
      moves: DETAIL.moves.map((row, index) => ({ ...row, clock: [175, 160, 165, 150][index] })),
    }
    vi.stubGlobal('fetch', stubFetch({ '/games/14': clocked }))

    renderPage()
    await screen.findByRole('tab', { name: 'Evaluation' })
    expect(screen.getByRole('tab', { name: 'Evaluation' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('evaluation-plot')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Move time' }))
    expect(screen.getByRole('tab', { name: 'Move time' })).toHaveAttribute('aria-selected', 'true')
    // The plot swaps and so do the tallies: the clock's three figures in the accuracy
    // tallies' place, one cluster per player, white first.
    expect(screen.queryByTestId('evaluation-plot')).not.toBeInTheDocument()
    expect(screen.getByTestId('move-time-plot')).toBeInTheDocument()
    expect(screen.queryByTestId('player-summaries')).not.toBeInTheDocument()
    const [white, black] = within(screen.getByTestId('time-summaries')).getAllByRole('group')
    // The first move of each side is untimed and left out of the average; the clock
    // readings are in the move table's format.
    expect(white).toHaveAccessibleName('phib: 12s per move, longest 12s, 2:45 left')
    expect(black).toHaveAccessibleName('lichess AI level 2: 12s per move, longest 12s, 2:30 left')
    // "only mine" is the pane's, not the tab's: it stays put across the switch.
    expect(screen.getByRole('checkbox', { name: 'only mine' })).toBeChecked()

    await user.click(screen.getByRole('tab', { name: 'Evaluation' }))
    expect(screen.getByTestId('evaluation-plot')).toBeInTheDocument()
    expect(screen.getByTestId('player-summaries')).toBeInTheDocument()
  })

  it('walks a book continuation on the board, as a line like any other', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The board is at the start, where the fixture's book has two continuations. The track
    // opens on Notes, so the book is one tab away.
    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    const row = await screen.findByRole('row', { name: /d4/ })
    await user.click(row)

    // Clicking one walks it: the board leaves the game line and the move joins the list as
    // a variation, exactly as clicking an engine line's first move does.
    expect(await screen.findByTestId('board-column')).toBeInTheDocument()
    expect(screen.getByText('Back to game')).toBeInTheDocument()
  })

  it('puts the multi-PV box over the move table once a pass has run', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const engine = screen.getByTestId('maia-panel')
    const moveButton = screen.getByRole('button', { name: 'Qxd5' })
    // A finished run is in the payload, so the lines lead the column.
    expect(engine.compareDocumentPosition(moveButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('steps through plies with the arrow keys and follows with the board', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}')
    // Never past the starting position.
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()
    await user.keyboard('{End}')
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
  })

  it('jumps between flagged moves with the up and down arrows', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Down is forwards, as it is for the wheel: the next move worth stopping at.
    await user.keyboard('{ArrowDown}')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()

    // And back to it from the end of the game.
    await user.keyboard('{End}')
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()

    // The ends of the game are Home and End now, which is where the arrows used to go.
    await user.keyboard('{Home}')
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()
  })

  it('opens the Analyse dialog with a, and keeps the board keys off while it is up', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.keyboard('a')
    const dialog = await screen.findByRole('dialog', { name: 'Analyse game…' })
    // A key is not a run: nothing is queued until the dialog is answered.
    expect(posted).toHaveLength(0)
    // The engines are radios, which take the arrows themselves, so an arrow pressed on one
    // must not also walk the game hidden behind the dim.
    await user.click(within(dialog).getByRole('radio', { name: /stockfish/ }))
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()
  })

  it('offers only the whole game at the starting position, and a window from a move', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.click(screen.getByRole('button', { name: 'Analyse game…' }))
    let dialog = await screen.findByRole('dialog', { name: 'Analyse game…' })
    expect(within(dialog).getByRole('radio', { name: 'This move' })).toBeDisabled()
    expect(within(dialog).getByRole('radio', { name: 'From here on' })).toBeDisabled()
    expect(within(dialog).getByRole('radio', { name: 'Whole game' })).toHaveAttribute('aria-checked', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    // Two plies in: the board shows the position after 1…d5, so "this move" is 1…d5 —
    // ply 1, the move whose classification is on show.
    await user.keyboard('{ArrowRight}{ArrowRight}')
    await user.click(screen.getByRole('button', { name: 'Analyse game…' }))
    dialog = await screen.findByRole('dialog', { name: 'Analyse game…' })
    await user.click(within(dialog).getByRole('radio', { name: 'This move' }))
    await user.click(within(dialog).getByRole('radio', { name: 'Seconds' }))
    expect(within(dialog).getByLabelText('Limit')).toHaveValue(5)
    await user.click(within(dialog).getByRole('button', { name: 'Analyse' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].body).toEqual({ game_id: 14, engine_id: 1, seconds: 5, ply_start: 1, ply_end: 2 })
  })

  /** The stub, with the server's PGN of the game; `refused` is the server down. */
  function stubPgn(overrides: Record<string, unknown> = {}, refused = false) {
    const rest = stubFetch(overrides)
    const asked = vi.fn()
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/games/14/pgn')) return rest(input, init)
      asked(posted.length)
      return Promise.resolve(
        refused
          ? json({ error: 'internal', detail: 'the disk is full' }, 500)
          : new Response('1. e4 { with notes } d5 *'),
      )
    })
    return asked
  }
  /** After `userEvent.setup()`, which installs a clipboard of its own. */
  function stubClipboard() {
    const copied: string[] = []
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: (text: string) => (copied.push(text), Promise.resolve()) },
    })
    return copied
  }

  it('copies the PGN with c, notes and all, through the button that owns the clipboard', async () => {
    const user = userEvent.setup()
    stubPgn()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const copied = stubClipboard()

    await user.keyboard('c')
    // The button's own flash is the receipt, which is the point of going through it.
    expect(await screen.findByText('PGN copied')).toBeInTheDocument()
    expect(copied).toEqual(['1. e4 { with notes } d5 *'])
  })

  it('asks for the PGN only after the note being written has been saved', async () => {
    const user = userEvent.setup()
    const asked = stubPgn()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    stubClipboard()
    await user.keyboard('{Shift>}N{/Shift}')
    await user.keyboard('hold r 5')
    expect(posted).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Copy PGN' }))
    expect(await screen.findByText('PGN copied')).toBeInTheDocument()
    // The press took the focus out of the box, which sent the note first.
    expect(asked).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('says why there is no PGN, and does not copy the bare moves in its place', async () => {
    const user = userEvent.setup()
    stubPgn({}, true)
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const copied = stubClipboard()
    await user.click(screen.getByRole('button', { name: 'Copy PGN' }))
    expect(await screen.findByText('PGN not copied: the disk is full')).toBeInTheDocument()
    expect(copied).toEqual([])
  })

  it('copies the game without its notes from the menu, where it has any', async () => {
    const user = userEvent.setup()
    const note = { ...savedNote({ text: 'secret', ply: 2, game_id: 14 }), scope: 'game' }
    const asked = stubPgn({ '/games/14': { ...DETAIL, notes: [note] } })
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const copied = stubClipboard()

    await user.click(screen.getByRole('button', { name: 'More for this game' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy PGN without notes' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('PGN copied without notes'))
    expect(copied[0]).toContain('[White "phib"]')
    expect(copied[0]).not.toContain('secret')
    expect(asked).not.toHaveBeenCalled()

    cleanup()
    stubPgn()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.click(screen.getByRole('button', { name: 'More for this game' }))
    expect(
      screen.queryByRole('menuitem', { name: 'Copy PGN without notes' }),
    ).not.toBeInTheDocument()
  })

  it('jumps five moves at a time with shift and an arrow', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Four plies in the fixture, so a jump lands on the clamp at either end — which is the
    // half of this worth pinning down: a jump never leaves the game.
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()
  })

  it('plays the engine’s move onto the board with space', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The fixture's top line at the starting position is 1.e4, so Space walks it — which is
    // leaving the game line, and the page says so.
    await user.keyboard(' ')
    expect(await screen.findByText('Back to game')).toBeInTheDocument()
  })

  it('keeps walking the engine’s line when space is pressed again inside it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The top line at the start is 1.e4 e5: two presses stand two moves into it, so it takes
    // three steps back to leave the line (to its head, then off it). After a single press,
    // two would already have left it.
    await user.keyboard('  ')
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByText('Back to game')).toBeInTheDocument()
    await user.keyboard('{ArrowLeft}')
    expect(screen.queryByText('Back to game')).not.toBeInTheDocument()
  })

  it('plays the game’s next move with enter, leaving an engine line first', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Off a line it is →.
    await user.keyboard('{Enter}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()

    // In one, it goes back to the game and on by a move, rather than along the line.
    await user.keyboard('{ArrowLeft}')
    await user.keyboard(' ')
    expect(await screen.findByText('Back to game')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(screen.queryByText('Back to game')).not.toBeInTheDocument()
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
  })

  it('still plays it after a click has left focus on a button', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Every move in the list is a button, and clicking one leaves it focused. That must not
    // swallow the next Space — it is how the shortcut came to work only sometimes.
    // Scoped to the table: the engine panels draw their PV moves as buttons too.
    // The name carries the classification badge's glyph too, hence the pattern.
    const move = within(screen.getByTestId('move-list')).getByRole('button', { name: /e4/ })
    await user.click(move)
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(document.activeElement).toBe(move)

    await user.keyboard(' ')
    expect(await screen.findByText('Back to game')).toBeInTheDocument()
  })

  it('leaves space to a button the keyboard is actually on', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Tabbed to rather than clicked, so the reader is driving from the keyboard and Space
    // is that button's: the board stays on the game rather than walking the engine's line.
    const flip = screen.getByRole('button', { name: 'Flip the board' })
    flip.focus()
    await user.tab()
    flip.focus()
    await user.keyboard(' ')
    expect(screen.queryByText('Back to game')).not.toBeInTheDocument()
  })

  it('steps along the run the library was showing, with the brackets', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      stubFetch({
        // The window the trail asks for around where the reader stands.
        '/games?': { games: [{ id: 13 }, { id: 14 }, { id: 15 }], total: 120 },
        '/games/15': {
          ...DETAIL,
          game: { ...DETAIL.game, id: 15, opening: 'Sicilian Defense' },
        },
      }),
    )
    // What the games table handed over on the way out of it: the query, and where in it.
    rememberTrail({ query: { order: 'played_at' }, offset: 1, gameId: 14 })
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Both ends of the run are offered, named by the run they walk (the whole library
    // here, so "Games"), and no counter beside them — the run is the whole filtered
    // library, not the page that happened to be up.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Next game in Games' })).toBeEnabled(),
    )
    expect(screen.getByRole('button', { name: 'Previous game in Games' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Next game in Games' })).toHaveAttribute(
      'title',
      'Next game in Games (])',
    )
    expect(screen.queryByText(/^\d+ \/ \d+$/)).not.toBeInTheDocument()

    await user.keyboard(']')
    expect(await screen.findByText('Sicilian Defense')).toBeInTheDocument()
  })

  it('offers no run on a game that was not opened from the library', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Reached from the dashboard, a note or a link: there is no run to step along, so
    // nothing is drawn rather than two dead arrows.
    expect(screen.queryByRole('button', { name: /^Next game/ })).not.toBeInTheDocument()
  })

  it('titles the bar with the players under the list the game came from, and dates the header', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Reached from nowhere in particular: the whole library, linked back, then the players.
    const crumbs = screen.getAllByTestId('crumb')
    expect(crumbs.map((crumb) => crumb.textContent)).toEqual(['Games', 'phib — lichess AI level 2'])
    expect(crumbs[0]).toHaveAttribute('data-to', '/games')
    expect(screen.getByTestId('back')).toHaveTextContent('Games')
    expect(screen.getByTestId('back')).toHaveAttribute('data-to', '/games')
    // The date is not a place: it left the trail and joined the header's facts.
    expect(screen.getByTestId('chrome')).not.toHaveTextContent('2016')
    expect(within(screen.getByTestId('game-header')).getByTestId('game-date')).toHaveTextContent(
      '2016',
    )
    // The opening is the header's first fact, not a second page title.
    expect(within(screen.getByTestId('game-header')).queryByRole('heading')).not.toBeInTheDocument()
  })

  it('names a collection the game was opened from, and goes back to that exact list', async () => {
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/collections': {
          collections: [{ id: 3, name: '45-45 League', color: 'good', game_count: 8, created_at: '' }],
        },
        '/games?': { games: [{ id: 13 }, { id: 14 }, { id: 15 }], total: 8 },
      }),
    )
    rememberTrail({
      query: {},
      offset: 1,
      gameId: 14,
      library: { search: 'collection=3&whose=all', rowsPerPage: 25 },
    })
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await waitFor(() =>
      expect(screen.getAllByTestId('crumb').map((crumb) => crumb.textContent)).toEqual([
        'Collections',
        '45-45 League',
        'phib — lichess AI level 2',
      ]),
    )
    const [collections, league] = screen.getAllByTestId('crumb')
    expect(collections).toHaveAttribute('data-to', '/collections')
    expect(league).toHaveAttribute('data-to', '/games?collection=3&whose=all')
    expect(screen.getByTestId('back')).toHaveTextContent('Collections')
    // The arrows say which run they walk.
    expect(
      await screen.findByRole('button', { name: 'Next game in 45-45 League' }),
    ).toBeInTheDocument()
  })

  it('walks the blunders of a Stats row, two of them in this one game', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/stats/blunders': {
          blunders: [
            { game: { id: 14 }, ply: 1 },
            { game: { id: 14 }, ply: 3 },
          ],
          total: 66,
        },
      }),
    )
    rememberBlunders({
      query: { kind: 'hung', days: 90 },
      offset: 0,
      gameId: 14,
      ply: 1,
      list: { search: 'kind=hung&color=white', rowsPerPage: 50 },
    })
    renderPage('/games/14?ply=1')
    await screen.findByText('Scandinavian Defense')

    const crumbs = screen.getAllByTestId('crumb')
    expect(crumbs.slice(0, 2).map((crumb) => [crumb.textContent, crumb.dataset.to])).toEqual([
      ['Stats', '/stats?color=white'],
      ['Hung piece', '/stats/blunders?kind=hung&color=white'],
    ])
    expect(screen.getByTestId('back')).toHaveAttribute(
      'data-to',
      '/stats/blunders?kind=hung&color=white',
    )
    const next = await screen.findByRole('button', { name: 'Next blunder in Hung piece' })
    await waitFor(() => expect(next).toBeEnabled())
    expect(screen.getByText('1 / 66')).toBeInTheDocument()
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()

    await user.keyboard(']')
    // The same game, further on: the board moved, and nothing was loaded again.
    await waitFor(() => expect(screen.getByText('2 / 66')).toBeInTheDocument())
    expect(screen.getByText('ply 3 / 4')).toBeInTheDocument()
    expect(screen.queryByTestId('game-skeleton')).not.toBeInTheDocument()
  })

  it('opens the board settings with s, and escape closes them again', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.keyboard('s')
    const panel = await screen.findByRole('dialog', { name: 'Board settings' })
    expect(panel).toBeInTheDocument()

    // Escape belongs to whatever is on top: it closes the panel and does not also throw
    // the reader out of a line they were walking.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Board settings' })).not.toBeInTheDocument()
  })

  it('flips the board with f', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The owner had White in the fixture, so the rank strip counts down from 8.
    const ranks = () =>
      Array.from(screen.getByTestId('board').closest('.grid')!.querySelectorAll('span'))
        .map((label) => label.textContent)
        .slice(0, 8)
    expect(ranks()[0]).toBe('8')

    await user.keyboard('f')
    expect(ranks()[0]).toBe('1')
    await user.keyboard('f')
    expect(ranks()[0]).toBe('8')
  })

  it('opens the graph tabs with t and v, and the book with b', async () => {
    const user = userEvent.setup()
    const clocked: GameDetail = {
      ...DETAIL,
      game: { ...DETAIL.game, initial_clock: 180, increment: 2 },
      moves: DETAIL.moves.map((row, index) => ({ ...row, clock: [175, 160, 165, 150][index] })),
    }
    vi.stubGlobal('fetch', stubFetch({ '/games/14': clocked }))
    renderPage()
    await screen.findByRole('tab', { name: 'Evaluation' })

    await user.keyboard('t')
    expect(screen.getByRole('tab', { name: 'Move time' })).toHaveAttribute('aria-selected', 'true')
    // A tab key opens its tab rather than cycling: pressed again, it folds the pane away, and
    // the other tab's key brings the pane back with that tab.
    await user.keyboard('t')
    expect(screen.getByTestId('eval-graph-collapsed')).toHaveTextContent('Evaluation & move time')
    await user.keyboard('v')
    expect(screen.getByRole('tab', { name: 'Evaluation' })).toHaveAttribute('aria-selected', 'true')

    expect(screen.getByRole('tab', { name: /^Notes/ })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('b')
    expect(screen.getByRole('tab', { name: /^Book/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('switches Maia between one level and every level with l', async () => {
    const user = userEvent.setup()
    setMaiaCompare(false)
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // This game carries one level, so "All levels" is only offered while compare is on —
    // which is exactly the state the key has to be able to get into and back out of.
    await user.keyboard('l')
    expect(screen.getByLabelText('Maia level')).toHaveValue('compare')
    await user.keyboard('l')
    expect(screen.queryByLabelText('Maia level')?.getAttribute('value') ?? 'off').not.toBe(
      'compare',
    )
    expect(screen.getByTestId('maia-panel')).not.toHaveTextContent('All levels')
  })

  it('gives the engine lines the whole band while Maia is switched off, and l does nothing', async () => {
    const user = userEvent.setup()
    setMaiaCompare(false)
    vi.stubGlobal('fetch', stubFetch({ '/settings': { maia_enabled: 0 } }))
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const band = screen.getByTestId('maia-panel')
    expect(within(band).getByTestId('maia-engine-lines')).toBeInTheDocument()
    expect(band.children).toHaveLength(1)
    expect(screen.queryByText(/Maia/)).not.toBeInTheDocument()
    await user.keyboard('l')
    expect(band.children).toHaveLength(1)
    expect(within(band).getByTestId('maia-engine-lines')).toBeInTheDocument()
  })

  it('turns hints off and on with h', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const hints = screen.getByRole('button', { name: 'Hints' })
    expect(hints).toHaveAttribute('aria-pressed', 'true')

    await user.keyboard('h')
    expect(hints).toHaveAttribute('aria-pressed', 'false')
    await user.keyboard('h')
    expect(hints).toHaveAttribute('aria-pressed', 'true')
  })

  it('puts the cursor in the note composer with n', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.keyboard('n')
    expect(document.activeElement).toBe(document.getElementById(COMPOSER_TEXT_ID))
  })

  it('has the note box between the moves and the graph while annotating, and only then', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const annotate = () => screen.getByRole('button', { name: 'Annotate' })
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
    expect(annotate()).toHaveAttribute('aria-pressed', 'false')

    // The button leaves the keyboard with the board: the arrows and 1 to 6 go on working.
    await user.click(annotate())
    expect(annotate()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Note text')).not.toHaveFocus()
    const composer = screen.getByTestId('note-composer')
    const box = within(composer).getByLabelText('Note text')
    expect(screen.getByTestId('moves-cell')).not.toContainElement(composer)
    expect(screen.getByTestId('notes-track')).not.toContainElement(composer)
    expect(
      composer.compareDocumentPosition(screen.getByTestId('moves-cell')) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()
    expect(
      composer.compareDocumentPosition(screen.getByRole('tab', { name: 'Evaluation' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    await user.keyboard('n')
    expect(box).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(box).not.toHaveFocus()
    // Out of the text first, out of the mode next.
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()

    // And `N` alone goes all the way in.
    await user.keyboard('n')
    expect(screen.getByLabelText('Note text')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Stop annotating' }))
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
    expect(annotate()).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps the keyboard in the box when the box moves to another place', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const box = () => screen.getByLabelText('Note text')

    // Typed at once: every letter of it is a shortcut of the board's own.
    await user.keyboard('{Shift>}N{/Shift}')
    expect(screen.getByTestId('note-composer')).toHaveTextContent('The whole game')
    expect(box()).toHaveFocus()
    await user.keyboard('hold r 5')
    expect(box()).toHaveValue('hold r 5')

    // The wheel steps the board under a reader who is writing.
    fireEvent.wheel(screen.getByTestId('board'), { deltaY: 120 })
    expect(box()).toHaveValue('')
    expect(box()).toHaveFocus()
    await waitFor(() =>
      expect(posted.find((call) => call.url.endsWith('/notes'))?.body).toMatchObject({
        text: 'hold r 5',
      }),
    )
  })

  it('says a save failed once the box has moved on, and leaves it to the box until then', async () => {
    const user = userEvent.setup()
    refusePost = { status: 500, body: { error: 'internal', detail: 'the disk is full' } }
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const box = () => screen.getByLabelText('Note text')

    await user.keyboard('{Shift>}N{/Shift}')
    await user.keyboard('hold r 5{Enter}')
    expect(await screen.findByText(/^Not saved: .*the disk is full/)).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()

    // Changed again, and saved by stepping on: the box is about another move when it fails.
    await user.type(box(), '!')
    fireEvent.wheel(screen.getByTestId('board'), { deltaY: 120 })
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/^Note not saved \(the game\): .*the disk is full/),
      ),
    )
    expect(box()).toHaveValue('')
  })

  it('says a save failed when the page was left before the answer', async () => {
    const user = userEvent.setup()
    refusePost = { status: 500, body: { error: 'internal', detail: 'the disk is full' } }
    const view = renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{Shift>}N{/Shift}')
    await user.keyboard('hold r 5')
    fireEvent.blur(screen.getByLabelText('Note text'))
    view.unmount()
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  })

  it('opens and closes the live search with e', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const live = () => screen.getByRole('switch', { name: 'Live' })
    expect(live()).not.toBeChecked()

    await user.keyboard('e')
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(live()).toBeChecked()

    // The same key is the way back out — it is one switch, not a way in.
    await user.keyboard('e')
    expect(live()).not.toBeChecked()
  })

  it('leaves an analysis line with escape, keeping it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    await user.click(await screen.findByRole('row', { name: /d4/ }))
    expect(await screen.findByText('Back to game')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByText('Back to game')).not.toBeInTheDocument()
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()
  })

  it('steps the game with the wheel over the board', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const board = screen.getByTestId('board')
    // Down is forwards, and the page underneath must not scroll with it.
    expect(fireEvent.wheel(board, { deltaY: 120 })).toBe(false)
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    fireEvent.wheel(board, { deltaY: 120 })
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()
    fireEvent.wheel(board, { deltaY: -120 })
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
  })

  it('steps the game with the wheel over either tab of the graph pane', async () => {
    // The two tabs are two different elements behind one wheel listener: the listener has
    // to follow the swap, or the wheel scrolls the page over whichever plot came second.
    const user = userEvent.setup()
    const clocked: GameDetail = {
      ...DETAIL,
      game: { ...DETAIL.game, initial_clock: 180, increment: 2 },
      moves: DETAIL.moves.map((row, index) => ({ ...row, clock: [175, 160, 165, 150][index] })),
    }
    vi.stubGlobal('fetch', stubFetch({ '/games/14': clocked }))
    renderPage()
    await screen.findByRole('tab', { name: 'Move time' })

    expect(fireEvent.wheel(screen.getByTestId('evaluation-plot'), { deltaY: 120 })).toBe(false)
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Move time' }))
    expect(fireEvent.wheel(screen.getByTestId('move-time-plot'), { deltaY: 120 })).toBe(false)
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Evaluation' }))
    expect(fireEvent.wheel(screen.getByTestId('evaluation-plot'), { deltaY: -120 })).toBe(false)
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
  })

  it('lands on the flagged move itself with ., the better line under it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // 1…d5 is the game's one blunder, its second half-move.
    await user.keyboard('.')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()
    expect(screen.getByTestId('better-line')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next flagged move' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous flagged move' })).toBeDisabled()

    // The position it was made from: what a human and the engine play there, and the move.
    await user.keyboard('{ArrowLeft}')
    // Maia is a panel under the engine lines now, not a card floating over the board.
    expect(screen.getByTestId('maia-panel')).toHaveTextContent('Maia 1500')
    expect(screen.getByTestId('board').contains(screen.getByTestId('maia-panel'))).toBe(false)
    // Scoped to the panel: the board draws a "played" badge of its own on the arrow when
    // the move the game played is also a move an engine recommends.
    expect(within(screen.getByTestId('maia-panel')).getByText('played')).toBeInTheDocument()
  })

  it('tints the played engine line only where the engine flagged it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Ply 0 was the engine's own top line, so the played row keeps the design's neutral
    // treatment rather than being painted as a verdict.
    const top = screen.getByTestId('engine-played-line')
    expect(top).not.toHaveAttribute('style')
    expect(top.querySelector('span')).toHaveClass('bg-cell-strong')

    // The blunder on ply 1 is tinted in its own colour — mixed from the token, so it
    // survives as CSS and follows the theme.
    await user.keyboard('{ArrowRight}')
    const flagged = screen.getByTestId('engine-played-line')
    expect(flagged.style.background).toBe(
      'color-mix(in srgb, var(--bb-blunder) 6%, transparent)',
    )
    expect(flagged.querySelector('span')?.getAttribute('style')).toContain(
      'color-mix(in srgb, var(--bb-blunder) 13%, transparent)',
    )
    // "played" is a flat readout now, the verdict's colour on the word and no border.
    expect(
      within(screen.getByTestId('maia-panel')).getByText('played').getAttribute('style'),
    ).toContain('color: var(--bb-blunder)')
  })

  it('jumps the board when a move in the list is clicked', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.click(screen.getByRole('button', { name: 'Qxd5' }))
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
  })

  it('posts the dialog’s run and then reflects the queued run in the chrome', async () => {
    const user = userEvent.setup()
    const { rerender } = renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.click(screen.getByRole('button', { name: 'Analyse game…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Analyse game…' })
    // The analysis role's engine is preselected, and the limit opens on depth 24.
    expect(within(dialog).getByRole('radio', { name: /stockfish/ })).toHaveAttribute('aria-checked', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Analyse' }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].url).toContain('/analysis')
    // Blank lines and the whole game send nothing: the deployment and the service decide.
    expect(posted[0].body).toEqual({ game_id: 14, engine_id: 1, depth: 24 })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // The run list now answers with the queued run; the button and the header follow it.
    vi.stubGlobal('fetch', stubFetch({ '/analysis/runs': [QUEUED_RUN] }))
    rerender(<div />)
    renderPage()
    await waitFor(() =>
      expect(screen.getAllByText('Queued').length).toBeGreaterThan(0),
    )
  })

  it('offers inline setup when no engine is switched on at all', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', stubFetch({ '/analysis/engines': [] }))
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('a')
    // The Analyse dialog gives way as soon as the list comes back empty: a form with no
    // engine to pick is not a step anyone can take.
    expect(await screen.findByText('No engine is set up')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Analyse game…' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Engines' })).toHaveAttribute('href', '/settings/engines')
    expect(screen.getByRole('button', { name: 'Set up browser engine' })).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does not bring the dialog back unasked after the setup was cancelled', async () => {
    // An engine list that fills in later — a runner saying hello, an engine added in another
    // tab — must not open a dialog over the board that nobody pressed for.
    const user = userEvent.setup()
    vi.stubGlobal('fetch', stubFetch({ '/analysis/engines': [] }))
    const { client } = renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('a')
    await screen.findByText('No engine is set up')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    vi.stubGlobal('fetch', stubFetch())
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['engines'] })
    })
    expect(screen.queryByRole('dialog', { name: 'Analyse game…' })).not.toBeInTheDocument()

    // Pressed again, it opens with the list as it is now.
    await user.keyboard('a')
    expect(await screen.findByRole('dialog', { name: 'Analyse game…' })).toBeInTheDocument()
  })

  it('does not open the dialog from the key while a requested run is live', async () => {
    // The button is disabled then; the key is the same press and holds the same way.
    const user = userEvent.setup()
    vi.stubGlobal('fetch', stubFetch({ '/analysis/runs': [QUEUED_RUN] }))
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Analyse game…' })).toBeDisabled())
    await user.keyboard('a')
    expect(screen.queryByRole('dialog', { name: 'Analyse game…' })).not.toBeInTheDocument()
  })

  it('says in the dialog why the run was refused', async () => {
    // Nothing falls back: if the engine picked is on a machine that is away, the press is
    // refused with a sentence naming it, and the dialog — where the engine can still be
    // changed — is where it is said.
    const user = userEvent.setup()
    refusePost = {
      status: 409,
      body: {
        error: 'engine_unavailable',
        detail: "'sf-nuc' runs on 'nuc', which is not connected",
      },
    }
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.click(screen.getByRole('button', { name: 'Analyse game…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Analyse game…' })
    await user.click(within(dialog).getByRole('button', { name: 'Analyse' }))

    // The backend's own words, passed through rather than replaced by a generic one.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "'sf-nuc' runs on 'nuc', which is not connected",
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('cannot be pressed into two runs while the run list catches up', async () => {
    // `POST /analysis` never dedupes, and `/analysis/runs` only learns about the run a
    // debounced invalidation and a refetch later. Between the two the button must already
    // be disabled, or an impatient second press queues a whole second run.
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const trigger = screen.getByRole('button', { name: 'Analyse game…' })
    await user.click(trigger)
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Analyse game…' })).getByRole('button', { name: 'Analyse' }),
    )
    await waitFor(() => expect(posted).toHaveLength(1))

    // The run list still answers with [] — only the mutation's own run stands in, and the
    // button is disabled while it is active.
    await waitFor(() => expect(trigger).toBeDisabled())

    // Neither a click nor the key opens a second dialog.
    await user.click(trigger).catch(() => {})
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(posted).toHaveLength(1)
  })

  it('follows only the run the button is tracking through the progress frames', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.click(screen.getByRole('button', { name: 'Analyse game…' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Analyse game…' })).getByRole('button', { name: 'Analyse' }),
    )
    await waitFor(() => expect(posted).toHaveLength(1))
    // The mutation's own run stands in until the run list catches up: run 21, requested.
    // No progress frame has arrived yet, so the button just sits disabled.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Analyse game…' })).toBeDisabled())

    const socket = SilentSocket.instances.at(-1)!
    // The pass an import queued over the same game is not this button's run.
    socket.emit({
      event: 'analysis.progress',
      run_id: 99,
      game_id: 14,
      requested: false,
      status: 'running',
      done: 2,
      total: 4,
    })
    expect(screen.getByRole('button', { name: 'Analyse game…' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '50%' })).toBeNull()

    socket.emit({
      event: 'analysis.progress',
      run_id: 21,
      game_id: 14,
      requested: true,
      status: 'running',
      done: 3,
      total: 4,
    })
    expect(screen.getByRole('button', { name: '75%' })).toBeInTheDocument()

    // …and the import pass finishing does not wipe the requested run's counter.
    socket.emit({
      event: 'analysis.done',
      run_id: 99,
      game_id: 14,
      requested: false,
      status: 'done',
    })
    expect(screen.getByRole('button', { name: '75%' })).toBeInTheDocument()
  })

  it('tells a 404 apart from a failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'unknown_game', detail: 'no game with id 14' }, 404)),
    )
    renderPage()
    expect(await screen.findByText('No such game')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the library' })).toBeInTheDocument()
  })

  it('stays useful for a game nothing has analysed yet', async () => {
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/games/14': {
          ...DETAIL,
          moves: DETAIL.moves.map((row) => ({
            ply: row.ply,
            move_number: row.move_number,
            san: row.san,
            uci: row.uci,
          })),
          runs: [],
          notes: [],
        },
      }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.getByText('Unanalysed')).toBeInTheDocument()
    expect(screen.getByText(/No evaluations yet/)).toBeInTheDocument()
    // An empty column is a bare dash, not a sentence.
    expect(within(screen.getByTestId('maia-panel')).getAllByText('–').length).toBeGreaterThan(0)
    expect(screen.getByText('Not analysed yet')).toBeInTheDocument()
    // A run is the obvious next thing to do, so the button is idle and enabled rather than
    // describing a run that has already happened.
    expect(screen.getByRole('button', { name: 'Analyse game…' })).toBeEnabled()
  })

  it('does not call an analysed game unanalysed at its last move', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Nothing is left to search there, so the pane has no lines, but the game has its run.
    await user.keyboard('{End}')
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
    expect(screen.queryByText('Not analysed yet')).not.toBeInTheDocument()
  })

  it('offers a live search over the stored run, and opens one when asked', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // One pane, two claims: what the run concluded, and what an engine could find now.
    const pane = within(screen.getByTestId('maia-panel'))
    const live = pane.getByRole('switch', { name: 'Live' })
    expect(pane.getByText('stockfish')).toBeInTheDocument()
    expect(live).not.toBeChecked()
    // Nothing is opened until the reader asks.
    expect(streamCalls).toHaveLength(0)

    await user.click(live)
    expect(live).toBeChecked()
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(streamCalls[0]!.body).toMatchObject({
      surface: 'game',
      game_id: 14,
      ply: 0,
      engine_id: null,
      // The starting position, because that is where the board is.
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    })
  })

  it('puts the live lines in place of the stored ones while Live is on', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const pane = () => within(screen.getByTestId('maia-panel'))
    const live = () => pane().getByRole('switch', { name: 'Live' })
    const analyse = () => pane().queryByRole('button', { name: 'Analyse game…' })
    expect(analyse()).toBeInTheDocument()

    // On: the pickers that steer the search, without the run's rows or the run's button.
    await user.click(live())
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(pane().getByRole('combobox', { name: 'Lines' })).toBeInTheDocument()
    expect(pane().queryByTestId('engine-played-line')).not.toBeInTheDocument()
    expect(analyse()).not.toBeInTheDocument()

    // Off: the search is closed and the stored lines are back.
    await user.click(live())
    expect(live()).not.toBeChecked()
    expect(pane().getByTestId('engine-played-line')).toBeInTheDocument()
    expect(pane().queryByRole('combobox', { name: 'Lines' })).not.toBeInTheDocument()
    expect(analyse()).toBeInTheDocument()
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'DELETE')).toHaveLength(1))

    // And on again starts a fresh search.
    await user.click(live())
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(2))
  })

  it('says why Live was refused, over the stored lines it falls back to', async () => {
    const user = userEvent.setup()
    refusePost = {
      status: 409,
      body: { error: 'stream_limit', detail: '3 analysis board(s) can be open at once' },
    }
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const pane = within(screen.getByTestId('maia-engine-lines'))

    await user.click(pane.getByRole('switch', { name: 'Live' }))
    expect(await pane.findByText(/3 analysis board\(s\) can be open at once/)).toBeInTheDocument()
    expect(pane.getByRole('switch', { name: 'Live' })).not.toBeChecked()
    expect(pane.getByTestId('engine-played-line')).toBeInTheDocument()

    await user.click(pane.getByRole('button', { name: 'Dismiss' }))
    expect(pane.queryByText(/can be open at once/)).not.toBeInTheDocument()
    expect(pane.getByTestId('engine-played-line')).toBeInTheDocument()
  })

  it('offers the way back when a live search ends by itself', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const pane = within(screen.getByTestId('maia-engine-lines'))
    const live = pane.getByRole('switch', { name: 'Live' })

    await user.click(live)
    // The engine is named once the session has answered, which is when it can end.
    expect(
      await pane.findByRole('option', { name: 'analysis engine — stockfish · This server or PC' }),
    ).toBeInTheDocument()
    SilentSocket.instances.at(-1)!.emit({
      event: 'stream.ended',
      session_id: 'str_1',
      reason: 'engine_failed',
      error: 'exit code 1',
      engine_id: 1,
      runner_id: null,
    })
    expect(live).not.toBeChecked()
    expect(pane.getByText('The engine on this machine stopped mid-search.')).toBeInTheDocument()
    expect(pane.getByTestId('engine-played-line')).toBeInTheDocument()

    await user.click(pane.getByRole('button', { name: 'Resume on stockfish' }))
    expect(live).toBeChecked()
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(2))
  })

  it('reads the live lines in the same frame as the run beside them', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Ply 1: Black to move, and the stored run says +0.40 — White's frame, the way
    // `MoveEval.best_lines` is written and every other evaluation on this page is drawn.
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Live' }))
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    const { fen } = streamCalls[0]!.body as { fen: string }

    SilentSocket.instances.at(-1)!.emit({
      event: 'stream.snapshot',
      session_id: 'str_1',
      seq: 1,
      engine_id: 1,
      engine: 'stockfish',
      runner_id: null,
      fen,
      multipv: 3,
      depth: 22,
      nodes: 1_000,
      nps: 500,
      time_ms: 1_000,
      // The wire is side-to-move relative: Black, to move, is 0.40 worse off.
      lines: [{ multipv: 1, cp: -40, mate: null, pv: ['c7c6'] }],
      at: new Date().toISOString(),
    })

    const pane = within(screen.getByTestId('maia-engine-lines'))
    expect(pane.getAllByTestId('infinite-analysis-line')).toHaveLength(1)
    // Not −0.40: the same engine may not disagree with itself when the switch is pressed, so
    // the search says what the stored line it stands in for would have said.
    expect(pane.getByText('+0.40')).toBeInTheDocument()
    expect(pane.queryByText('−0.40')).not.toBeInTheDocument()
    // The stored run's own row for this position, unchanged, says the same number.
    await user.click(pane.getByRole('switch', { name: 'Live' }))
    expect(pane.queryByTestId('infinite-analysis-line')).not.toBeInTheDocument()
    expect(pane.getByText('+0.40')).toBeInTheDocument()
  })

  it('follows the live search on the board’s eval bar, not the stored eval', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()

    // Before any live search, the bar says what the game's own run stored for this ply.
    const bar = () => screen.getByRole('img', { name: /Evaluation/ })
    expect(bar()).toHaveAttribute('title', expect.stringContaining('+0.40'))

    await user.click(screen.getByRole('switch', { name: 'Live' }))
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    const { fen } = streamCalls[0]!.body as { fen: string }

    SilentSocket.instances.at(-1)!.emit({
      event: 'stream.snapshot',
      session_id: 'str_1',
      seq: 1,
      engine_id: 1,
      engine: 'stockfish',
      runner_id: null,
      fen,
      multipv: 1,
      depth: 22,
      nodes: 1_000,
      nps: 500,
      time_ms: 1_000,
      // Side-to-move (Black) relative: Black up five pawns — wildly unlike the stored
      // +0.40, so the assertion below can only pass if the bar switched to the live line.
      lines: [{ multipv: 1, cp: 500, mate: null, pv: ['c7c6'] }],
      at: new Date().toISOString(),
    })

    await waitFor(() => expect(bar()).toHaveAttribute('title', expect.stringContaining('−5.00')))
  })

  it('reads the human column at the deployment’s target elo, not at the game’s rating', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/games/14': {
          ...DETAIL,
          moves: DETAIL.moves.map((row) =>
            row.ply === 1
              ? {
                  ...row,
                  maia: {
                    '1500': [{ uci: 'd7d5', san: 'd5', rank: 1, p: 0.62 }],
                    '1700': [{ uci: 'd7d5', san: 'd5', rank: 1, p: 0.55 }],
                  },
                }
              : row,
          ),
        },
      }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')

    // The game was played at 1500 and the blob still carries that band, but the pass was
    // pinned to 1700 — which is the level the panel and the board arrow speak for.
    await waitFor(() => expect(screen.getByTestId('maia-panel')).toHaveTextContent('Maia 1700'))
    expect(screen.getByTestId('maia-panel')).toHaveTextContent('55%')
  })

  it('puts the played move beside the engine’s own moves, and marks it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')

    const panel = screen.getByTestId('maia-panel')
    // 62% of players at this level walk into the blunder — popularity beside cost is the
    // whole reason the two columns are one card.
    expect(panel).toHaveTextContent('62%')
    expect(within(screen.getByTestId('maia-played-row')).getByText('d5')).toHaveClass(
      'text-blunder',
    )
    // The engine's own column is in the same card, over its stored line.
    expect(within(panel).getByText('stockfish')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'c6' })).toBeInTheDocument()
  })

  it('asks Maia nothing about a position off the game line', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    // On the game line the human column is the run's own stored answer, free and instant.
    expect(screen.getByTestId('maia-panel')).toHaveTextContent('Maia 1500')

    await user.click(screen.getByTestId('maia-played-row'))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()

    // Off it, the column goes quiet rather than volunteering a live answer: the engine
    // beside it says nothing about an analysis position until the reader switches the live
    // search on, and one box must not run on two different contracts.
    await waitFor(() =>
      expect(posted.filter((call) => call.url.includes('/maia/policy'))).toHaveLength(0),
    )
    expect(screen.queryByTestId('maia-live')).not.toBeInTheDocument()
    expect(screen.queryByTestId('maia-rollout')).not.toBeInTheDocument()

    // The pane keeps its place and its header through all of it, and the stored answer is
    // back the moment the board is.
    expect(screen.getByTestId('maia-panel')).toHaveTextContent('Maia')
    await user.click(screen.getByRole('button', { name: /Back to game/ }))
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(screen.getByTestId('maia-panel')).toHaveTextContent('Maia 1500')
  })

  it('opens the book position in the explorer, with the way back to where the board stands', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    // Two moves in: the position the arrow has to hand over is this one, not the game's
    // first — and not the URL the reader arrived on, which still says nothing at all.
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()

    // The arrow rides on the Book tab, whether or not the owner's own games reached here:
    // the explorer also holds the reference books, which have plenty to say about a
    // position none of your games ever visited.
    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    await user.click(screen.getByRole('button', { name: 'Open this position in the explorer' }))

    const stub = await screen.findByTestId('explorer-stub')
    expect(stub.getAttribute('data-search')).toContain('fen=')
    // `?ply=2` is what this page reads on arrival: the board comes back where it was left.
    expect(stub).toHaveAttribute('data-from', '/games/14?ply=2')
  })

  it('keeps the eval along a line the run evaluated, and empties it off one', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')

    // On the game line, the bar says the stored eval after 1.e4.
    const bar = () => screen.getByRole('img', { name: /Evaluation/ })
    expect(bar()).toHaveAttribute('title', expect.stringContaining('+0.40'))

    // Playing the human column's own move branches an analysis line off the game — and
    // that move is one the run evaluated, so the bar carries the run's number for it
    // rather than emptying. The chip beside it says the figure belongs to the line.
    await user.click(screen.getByTestId('maia-played-row'))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()
    expect(bar()).toHaveAttribute('title', expect.stringContaining('+3.00'))

    // A move of the reader's own — a book continuation from the start, which no stored line
    // covers. Nothing has evaluated the position on the board now, and a stale number is
    // worse than none.
    await user.click(screen.getByRole('button', { name: /Back to game/ }))
    await user.click(screen.getByRole('button', { name: 'First' }))
    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    await user.click(await screen.findByRole('row', { name: /d4/ }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()
    expect(bar()).toHaveAttribute('title', 'not analysed')
  })

  it('keeps the run’s line in the box while the board walks into it, one move shorter', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    // The run's line at this position is 1…c6 2.d4, at +0.40.
    await user.keyboard('{ArrowRight}')
    const panel = () => within(screen.getByTestId('maia-panel'))
    expect(panel().getByText('+0.40')).toBeInTheDocument()

    await user.click(panel().getByRole('button', { name: 'c6' }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()

    // The box does not empty: it keeps the line, shortened by the move now behind the
    // board, at the eval the run gave it — and says the rows are a continuation.
    expect(panel().getByTestId('maia-engine-along-line')).toBeInTheDocument()
    expect(panel().getByText('+0.40')).toBeInTheDocument()
    expect(panel().getByRole('button', { name: 'd4' })).toBeInTheDocument()
    expect(panel().queryByRole('button', { name: 'c6' })).not.toBeInTheDocument()

    // And its last move is still a move to click: the walk continues along the line.
    await user.click(panel().getByRole('button', { name: 'd4' }))
    expect(screen.getByText('analysis +2')).toBeInTheDocument()

    // Back on the game line the box is the run's own reading of the position again.
    await user.click(screen.getByRole('button', { name: /Back to game/ }))
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(panel().queryByTestId('maia-engine-along-line')).not.toBeInTheDocument()
    expect(panel().getByRole('button', { name: 'c6' })).toBeInTheDocument()
  })

  it('offers what was better under a blunder, and walks into it from the move before', async () => {
    const user = userEvent.setup()
    renderPage('/games/14?ply=2')
    await screen.findByText('Scandinavian Defense')
    // On the blunder itself, 1…d5: no stepping back first to try something else.
    expect(screen.getByTestId('better-line')).toHaveTextContent('1…c62.d4')
    await user.click(within(screen.getByTestId('better-line')).getByRole('button', { name: 'c6' }))

    expect(screen.getByText('analysis +1')).toBeInTheDocument()
    expect(screen.getByTestId('move-variation')).toHaveTextContent('1…c62.d4')
    expect(screen.queryByTestId('better-line')).not.toBeInTheDocument()
  })

  it('walks into a clicked engine line and keeps the rest of it to step through', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    // The position the blunder was played from: the run's line here is 1…c6 2.d4.
    await user.keyboard('{ArrowRight}')

    // Clicking its *first* move puts the board one move in — and keeps the second.
    const panel = () => within(screen.getByTestId('maia-panel'))
    await user.click(panel().getByRole('button', { name: 'c6' }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()

    // The line is in the move table, under 1…d5 — the move it replaces — with the
    // move the board is standing on lit and the rest of it still there.
    const variation = () => within(screen.getByTestId('move-variation'))
    expect(screen.getByTestId('move-variation')).toHaveTextContent('1…c62.d4')
    expect(variation().getByRole('button', { name: 'c6' }).className).toContain('bg-selected')
    expect(variation().getByRole('button', { name: 'd4' }).className).not.toContain('bg-selected')

    // The wheel over the board now walks the line rather than the game: forwards is the
    // rest of the line, and nothing about the game cursor moves.
    fireEvent.wheel(screen.getByTestId('board'), { deltaY: 120 })
    expect(screen.getByText('analysis +2')).toBeInTheDocument()
    expect(variation().getByRole('button', { name: 'd4' }).className).toContain('bg-selected')
    // …and the line ends there: it cannot be wheeled past its own last move.
    fireEvent.wheel(screen.getByTestId('board'), { deltaY: 120 })
    expect(screen.getByText('analysis +2')).toBeInTheDocument()

    // Clicking a move of the line is the same walk by hand.
    await user.click(variation().getByRole('button', { name: 'c6' }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()
  })

  it('steps back out of the line at its head, onto the game position it left', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')

    await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: 'd4' }))
    expect(screen.getByText('analysis +2')).toBeInTheDocument()

    // Back through the line, move by move, to the position it branched from — where the
    // line is still on screen, waiting to be walked again.
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByText('analysis +1')).toBeInTheDocument()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByText('analysis +0')).toBeInTheDocument()
    expect(screen.getByTestId('move-variation')).toBeInTheDocument()

    // One more step back leaves it: the board is on the game, and the line is gone.
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(screen.queryByTestId('move-variation')).not.toBeInTheDocument()

    // …and the game's own transport works again from there.
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()
  })

  it('keeps a walked line in the move list once the board has left it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')

    // The run's line here is 1…c6 2.d4; clicking its first move walks into it.
    await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: 'c6' }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()

    // Leaving it no longer throws it away: it drops to the quiet list, whole — the tail the
    // reader never walked included.
    await user.click(screen.getByRole('button', { name: /Back to game/ }))
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(screen.queryByTestId('move-variation')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('kept-variation')).toHaveLength(1)
    expect(screen.getByTestId('kept-variation')).toHaveTextContent('1…c62.d4')
  })

  it('switches the moves between their clock and the evaluation', async () => {
    const user = userEvent.setup()
    const view = renderPage()
    await screen.findByText('Scandinavian Defense')
    const list = () => within(screen.getByTestId('move-list'))
    expect(list().queryByTestId('move-eval')).not.toBeInTheDocument()
    await user.click(list().getByRole('radio', { name: 'Eval' }))
    expect(list().getAllByTestId('move-eval')[0]).toHaveTextContent('+0.40')
    expect(list().queryByTestId('move-clock')).not.toBeInTheDocument()
    // Remembered for the next game.
    view.unmount()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(list().getByRole('radio', { name: 'Eval' })).toBeChecked()
    // The engine hidden, there is nothing to switch to and nothing of it left in the table.
    act(() => setEngineHidden(true))
    expect(list().queryByRole('radio', { name: 'Eval' })).not.toBeInTheDocument()
    expect(list().queryByTestId('move-eval')).not.toBeInTheDocument()
  })

  it('walks back into a kept line, from wherever the game cursor happens to be', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: 'c6' }))
    await user.click(screen.getByRole('button', { name: /Back to game/ }))

    // Away from its move the line is not in the table: it was not pinned.
    await user.keyboard('{End}')
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
    expect(screen.queryByTestId('kept-variation')).not.toBeInTheDocument()
    // On the move it replaces it is, and that is one past the position it starts from, so the
    // line has to bring the game cursor back there rather than assume it.
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()

    const kept = () => within(screen.getByTestId('kept-variation'))
    await user.click(kept().getByRole('button', { name: 'd4' }))
    // The board lands on the second move of the line, which is what was clicked.
    expect(screen.getByText('analysis +2')).toBeInTheDocument()

    // It is the active line now, drawn once: lit, walkable, and no longer listed twice.
    expect(screen.queryByTestId('kept-variation')).not.toBeInTheDocument()
    const variation = () => within(screen.getByTestId('move-variation'))
    expect(variation().getByRole('button', { name: 'd4' }).className).toContain('bg-selected')

    // …and it walks like a fresh one, back through its head and out onto the game position
    // it hangs off — ply 1, not the ply 2 the cursor was left on.
    fireEvent.wheel(screen.getByTestId('board'), { deltaY: -120 })
    expect(screen.getByText('analysis +1')).toBeInTheDocument()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(screen.getByTestId('kept-variation')).toHaveTextContent('1…c62.d4')
  })

  it('holds the kept lines across a visit to another page and back', async () => {
    const user = userEvent.setup()
    const view = renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: 'c6' }))
    await user.click(screen.getByRole('button', { name: /Back to game/ }))
    expect(screen.getByTestId('kept-variation')).toBeInTheDocument()

    // Navigating away unmounts the whole studio; the lines live outside it, so coming back
    // to the game finds the session's reading still in the table.
    view.unmount()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    expect(await screen.findByTestId('kept-variation')).toHaveTextContent('1…c62.d4')
  })

  it('empties both engine columns when the hints are switched off', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')

    const panel = () => screen.getByTestId('maia-panel')
    expect(panel()).toHaveTextContent('Maia 1500')
    expect(within(panel()).getByText('played')).toBeInTheDocument()

    // One gesture, one meaning: an answer is an answer whichever engine gives it, so the
    // human column and Stockfish's lines go quiet together. Both panes keep their place and
    // their header, so nothing on the page moves.
    await user.click(screen.getByRole('button', { name: 'Hints' }))
    expect(within(panel()).queryByText(/%$/)).not.toBeInTheDocument()
    expect(within(panel()).queryByText('played')).not.toBeInTheDocument()
    expect(within(panel()).getByText('stockfish')).toBeInTheDocument()
    expect(panel()).toHaveTextContent('Maia 1500')
  })

  /*
   * ⇧E, the mode Hints is the momentary version of (`lib/ui/engineVisibility`).
   *
   * Every one of these assertions is about a different route a verdict takes to the glass —
   * the rows, the bar, the chip, the panels — and they are in one test because the claim is
   * that *none* of them gets through, which is only true of all of them together.
   */
  it('says nothing the engine said while it is hidden', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The fixture's second move is a blunder, and the game carries a finished run.
    expect(document.querySelector('[data-classification="blunder"]')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Evaluation:/)).toBeInTheDocument()
    expect(screen.getByTestId('maia-panel')).toBeInTheDocument()
    expect(screen.getByTestId('evaluation-plot')).toBeInTheDocument()

    act(() => setEngineHidden(true))

    expect(document.querySelector('[data-classification]')).toBeNull()
    expect(screen.queryByLabelText(/^Evaluation:/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    expect(screen.queryByTestId('evaluation-plot')).not.toBeInTheDocument()
    // The move table is still the game: the moves, and the note somebody wrote about one.
    expect(screen.getByText('d5')).toBeInTheDocument()
    // And so is what the app has *done* — the run happened, whatever it found: the button
    // that asks for another.
    expect(screen.getByRole('button', { name: 'Analyse game…' })).toBeInTheDocument()

    act(() => setEngineHidden(false))
    expect(document.querySelector('[data-classification="blunder"]')).toBeInTheDocument()
    expect(screen.getByTestId('maia-panel')).toBeInTheDocument()
  })

  it('leaves the live search alone while the engine is hidden', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    act(() => setEngineHidden(true))
    await user.keyboard('e')
    expect(streamCalls).toEqual([])
  })

  /*
   * The per-game twin of ⇧E: a game imported while "Hide the engine on new games" was on
   * carries `engine_hidden`, and says nothing the engine said until the reader presses the
   * button — which clears the flag on the server and lets the verdict through.
   */
  it('holds the engine back on a game imported that way until Show the engine is pressed', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      stubFetch({ '/games/14': { ...DETAIL, game: { ...DETAIL.game, engine_hidden: true } } }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Quiet, the way ⇧E is quiet — and the mode itself is off.
    expect(document.querySelector('[data-classification]')).toBeNull()
    expect(screen.queryByLabelText(/^Evaluation:/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    // The game and the app's bookkeeping stay, and so does the way out.
    expect(screen.getByText('d5')).toBeInTheDocument()
    const show = screen.getByRole('button', { name: 'Show the engine' })

    // Once the flag is cleared the detail is fetched again; from then on it is not hidden.
    vi.stubGlobal('fetch', stubFetch())
    await user.click(show)

    await waitFor(() =>
      expect(posted).toContainEqual({
        url: expect.stringContaining('/games/14/engine'),
        body: { hidden: false },
      }),
    )
    expect(await screen.findByTestId('maia-panel')).toBeInTheDocument()
    expect(document.querySelector('[data-classification="blunder"]')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show the engine' })).not.toBeInTheDocument()
  })

  it('links the header’s source chip to the game on its site', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const link = within(screen.getByTestId('game-header')).getByRole('link', { name: /Lichess/ })
    expect(link).toHaveAttribute('href', 'https://lichess.org/abcd1234')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('shows no such button on a game whose engine was never held back', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.queryByRole('button', { name: 'Show the engine' })).not.toBeInTheDocument()
  })
})

describe('the board’s controls', () => {
  /** The row under the board: the one holding the transport. */
  const controlRow = () =>
    screen.getByRole('button', { name: 'First' }).closest('div')!.parentElement!.parentElement!

  it('rides the toggles on the top player row and the readouts on the bottom one', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const [top, bottom] = screen.getAllByTestId('player-row')
    // What the board is showing goes with the board, above it — icon-only at the row's own
    // height, each naming its key in its tooltip.
    for (const name of ['Flip the board', 'Hints', 'Type a move (M)']) {
      const button = within(top!).getByRole('button', { name })
      expect(controlRow()).not.toContainElement(button)
      // One square box for the three that act on the board: they are buttons of equal
      // weight side by side, and a wider one among them reads as a difference in kind.
      expect(button).toHaveClass('size-control-xs')
      expect(button.querySelector('svg')).toHaveClass('size-4')
    }
    // The settings gear opens something, so it goes last, at the same height, with a ⌄.
    const settings = within(top!).getByRole('button', { name: 'Board settings' })
    expect(controlRow()).not.toContainElement(settings)
    expect(settings).toHaveClass('h-control-xs')
    expect(settings).toHaveAttribute('aria-haspopup', 'dialog')
    expect(settings.querySelectorAll('svg')).toHaveLength(2)
    expect(settings.parentElement!.lastElementChild).toBe(settings)
    // Where you are and what it is worth, directly above the transport that changes it.
    expect(within(bottom!).getByText('ply 0 / 4')).toBeInTheDocument()
    expect(within(bottom!).getByText(/^[+−-]\d/)).toBeInTheDocument()
    expect(controlRow()).not.toHaveTextContent('ply 0 / 4')
  })

  it('keeps the typed-move box in the row, under the button that opens it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const [top] = screen.getAllByTestId('player-row')
    await user.click(within(top!).getByRole('button', { name: 'Type a move (M)' }))
    const box = screen.getByRole('textbox', { name: 'Type a move' })
    // The player row is one line with a name in it; the box is the width of a move, so it
    // goes where there is room for it.
    expect(controlRow()).toContainElement(box)
  })

  it('opens the game on the Board from ⋯, at the move on the screen', async () => {
    const opened: unknown[] = []
    const unhost = hostOpenOnBoard((request) => opened.push(request))
    const user = userEvent.setup()
    renderPage('/games/14?ply=2')
    await screen.findByText('Scandinavian Defense')
    await user.click(await screen.findByRole('button', { name: 'More for this game' }))
    await user.click(screen.getByRole('menuitem', { name: 'Open on Board' }))
    expect(opened).toEqual([{ game_id: 14, ply: 2, moves: [], lines: [] }])
    unhost()
  })

  it('puts the rare doors behind ⋯, and only two there on an ordinary game', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    // A library game opened from the library has neither a way back to the explorer nor a
    // correspondence tree: behind its ⋯ are the Board and where it is filed.
    await user.click(await screen.findByRole('button', { name: 'More for this game' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Open on Board',
      'Collections…',
    ])

    cleanup()
    // The way back rides in router state, the way `ModelGames` puts it there.
    renderPage({ pathname: '/games/14', state: { from: '/explorer?fen=start' } })
    await screen.findByText('Scandinavian Defense')
    // Arrived from the explorer: the way back is one click behind the ⋯ rather than a
    // button competing with Analyse game… for the row.
    const more = await screen.findByRole('button', { name: 'More for this game' })
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
    await user.click(more)
    expect(screen.getByRole('menuitem', { name: '← Back to explorer' })).toBeInTheDocument()
  })

  it('files the game from ⋯ → Collections…, and shows where it is filed in the header', async () => {
    const user = userEvent.setup()
    const COLLECTIONS = {
      collections: [
        { id: 3, name: '45-45 League', color: 'good', game_count: 8, created_at: '' },
        { id: 7, name: 'Tough losses', color: 'blunder', game_count: 23, created_at: '' },
      ],
    }
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/collections': COLLECTIONS,
        '/games/14': { ...DETAIL, game: { ...DETAIL.game, collections: [3] } },
      }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The chip is a link to the collection's games in the library, in the header's facts.
    const chip = await within(screen.getByTestId('game-header')).findByRole('link', {
      name: /45-45 League/,
    })
    expect(chip).toHaveAttribute('href', '/games?collection=3&whose=all')
    expect(
      within(screen.getByTestId('game-header')).queryByRole('link', { name: /Tough losses/ }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More for this game' }))
    await user.click(screen.getByRole('menuitem', { name: 'Collections…' }))

    const dialog = screen.getByRole('dialog', { name: 'Collections' })
    expect(within(dialog).getByRole('checkbox', { name: /45-45 League/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    const tough = within(dialog).getByRole('checkbox', { name: /Tough losses/ })
    expect(tough).toHaveAttribute('aria-checked', 'false')

    await user.click(tough)
    await waitFor(() =>
      expect(posted).toContainEqual({
        url: expect.stringContaining('/collections/7/games'),
        body: { game_ids: [14] },
      }),
    )
  })

  it('opens the new-collection form with this game in hand from the checklist', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', stubFetch({ '/collections': { collections: [] } }))
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.click(await screen.findByRole('button', { name: 'More for this game' }))
    await user.click(screen.getByRole('menuitem', { name: 'Collections…' }))
    await user.click(screen.getByRole('button', { name: 'New collection…' }))

    expect(screen.queryByRole('dialog', { name: 'Collections' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Name' })).toBeInTheDocument()
  })

  it('offers the way back to a game it was reached from, to the position left there', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.queryByRole('link', { name: 'phib — Hubert2001' })).not.toBeInTheDocument()

    cleanup()
    // What the Notes tab's link to where a note was written carries (`leaving`).
    renderPage({
      pathname: '/games/14',
      state: { from: '/games/9?ply=12', label: 'phib — Hubert2001' },
    })
    await screen.findByText('Scandinavian Defense')
    // A button in the row, named for the game: "Back to game" here already means leaving
    // a variation for this game's own line.
    const back = screen.getByRole('link', { name: 'phib — Hubert2001' })
    expect(back).toHaveAttribute('href', '/games/9?ply=12')
    expect(controlRow()).toContainElement(back)
  })
})

describe('GamePage practice', () => {
  it('plays a position out against the engine, hiding the answers until asked', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{Home}')

    await user.keyboard('p')
    const dialog = await screen.findByRole('dialog', { name: 'Practise from here' })
    // Maia cannot answer here, so the engine is the one preselected, and why Maia is greyed
    // is said rather than left to a tooltip.
    expect(within(dialog).getByRole('radio', { name: 'stockfish' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(dialog).toHaveTextContent('no human-move model is chosen')
    // The slider opens on the reader's target rating, inside the engine's own range.
    expect(within(dialog).getByRole('slider')).toHaveValue('1700')
    await user.click(within(dialog).getByRole('button', { name: 'Play' }))

    const bar = await screen.findByTestId('practice-bar')
    expect(bar).toHaveTextContent('you play White against stockfish 1700')
    expect(bar).toHaveTextContent('Your move.')
    // The evaluation, the engine band and its graph are what practice keeps back.
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()

    await user.keyboard('m')
    await user.type(screen.getByRole('textbox', { name: 'Type a move' }), 'd4')
    await waitFor(() =>
      expect(posted.filter((call) => call.url.includes('/practice/move'))).toHaveLength(1),
    )
    const asked = posted.find((call) => call.url.includes('/practice/move'))!.body as Record<
      string,
      unknown
    >
    expect(asked).toMatchObject({ engine_id: 1, elo: 1700, movetime_ms: 1000 })
    expect(String(asked.fen)).toMatch(/^rnbqkbnr\/pppppppp\/8\/8\/3P4\/8\/PPP1PPPP\/RNBQKBNR b/)
    expect(await screen.findByText('analysis +2')).toBeInTheDocument()
    expect(screen.getByTestId('practice-bar')).toHaveTextContent('Your move.')

    // Take back removes the reply and the move it answered.
    await user.click(screen.getByRole('button', { name: /Take back/ }))
    await waitFor(() => expect(screen.queryByText(/analysis \+/)).not.toBeInTheDocument())

    // H shows the engine without ending the game, as the live search on the board: the
    // stored run never looked at a practice position, so its lines would be an empty pane.
    await user.keyboard('h')
    expect(await screen.findByTestId('maia-panel')).toBeInTheDocument()
    expect(screen.getByTestId('practice-bar')).toBeInTheDocument()
    await waitFor(() => expect(streamCalls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(screen.getByRole('switch', { name: 'Live' })).toBeChecked()

    // Hiding it again stops the search, which would otherwise still be the answer.
    await user.keyboard('h')
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    await user.keyboard('h')
    expect(await screen.findByTestId('maia-panel')).toBeInTheDocument()
    await user.keyboard('p')
    expect(screen.queryByTestId('practice-bar')).not.toBeInTheDocument()
    expect(screen.getByTestId('maia-panel')).toBeInTheDocument()
  })

  it('refuses a move on the computer’s turn and ends the game with Escape', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{Home}')
    await user.click(screen.getByRole('button', { name: /Practise/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Practise from here' })
    await user.click(within(dialog).getByRole('radio', { name: 'Black' }))
    await user.click(within(dialog).getByRole('button', { name: 'Play' }))

    // White is to move and White is the computer's: it answers first.
    await waitFor(() =>
      expect(posted.filter((call) => call.url.includes('/practice/move'))).toHaveLength(1),
    )
    const bar = await screen.findByTestId('practice-bar')
    expect(bar).toHaveTextContent('you play Black against stockfish')

    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('practice-bar')).not.toBeInTheDocument()
  })
})

describe('GamePage retry mistakes', () => {
  /** The same game seen from the other side: 1…d5 is the owner's own blunder. */
  function asBlack(game: Partial<GameDetail['game']> = {}): GameDetail {
    return {
      ...DETAIL,
      game: { ...DETAIL.game, color: 'black', ...game },
      moves: DETAIL.moves.map((entry) => ({
        ...entry,
        by_owner: entry.ply % 2 === 1,
        error_kind: entry.ply === 1 ? 'hung' : null,
      })),
    }
  }

  const bar = () => screen.getByTestId('retry-bar')
  const button = (name: string | RegExp) => within(bar()).getByRole('button', { name })

  async function begin(detail: GameDetail = asBlack()) {
    vi.stubGlobal('fetch', stubFetch({ '/games/14': detail }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.click(await screen.findByRole('button', { name: 'Retry mistakes' }))
    await user.keyboard('m')
    // An evaluation beside the moves would answer questions, whatever the reader reads by.
    act(() => moveFigure.set('eval'))
    expect(screen.queryByTestId('move-eval')).not.toBeInTheDocument()
    return user
  }
  /** The board redraws on the next animation frame, so its pieces are waited for. */
  const pawnOn = (square: string) =>
    waitFor(() =>
      expect(
        [
          ...screen
            .getByTestId('board')
            .querySelectorAll<HTMLElement & { cgKey?: string }>('piece'),
        ].some((piece) => piece.cgKey === square),
      ).toBe(true),
    )
  /** Play a move on the question, the way a keyboard does. */
  async function answer(user: ReturnType<typeof userEvent.setup>, san: string) {
    await user.type(screen.getByRole('textbox', { name: 'Type a move' }), san)
  }
  function frame(extra: Record<string, unknown>) {
    const { fen } = streamCalls.find((call) => call.method === 'POST')!.body as { fen: string }
    SilentSocket.instances.at(-1)!.emit({
      event: 'stream.snapshot',
      session_id: 'str_1',
      seq: 1,
      engine_id: 1,
      engine: 'stockfish',
      runner_id: null,
      fen,
      multipv: 3,
      depth: 20,
      nodes: 1_000,
      nps: 500,
      time_ms: 900,
      at: new Date().toISOString(),
      ...extra,
    })
  }

  it('asks for a good move without giving anything away, then shows the answer', async () => {
    const user = await begin()

    expect(bar()).toHaveTextContent('You played 1…d5 here. Find a good move for Black.')
    // Nothing the engine said is on the screen, and nor is what happened next in the game.
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    expect(screen.getByTestId('move-list')).not.toHaveTextContent('d5')
    expect(screen.getByTestId('move-list')).toHaveTextContent(
      'The rest of the game shows when you stop.',
    )
    expect(bar()).not.toHaveTextContent('Hung piece')
    expect(screen.queryByRole('button', { name: /Practise/ })).not.toBeInTheDocument()

    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))
    expect(bar()).toHaveTextContent('Hung piece')
    expect(bar()).toHaveTextContent('The game move cost −26% win chance')
    expect(screen.getByTestId('move-list')).toHaveTextContent('d5')
    expect(screen.getByTestId('move-list')).not.toHaveTextContent('Qxd5')
    // The run already knew: no engine was asked.
    expect(streamCalls).toHaveLength(0)

    await user.click(button('Summary'))
    expect(bar()).toHaveTextContent('You found a good move in 1 of 1 positions, 1 at the first try.')
    await user.click(button('Done'))
    expect(screen.queryByTestId('retry-bar')).not.toBeInTheDocument()
    expect(screen.getByTestId('maia-panel')).toBeInTheDocument()
    expect(screen.getByTestId('move-list')).toHaveTextContent('Qxd5')
  })

  it('leaves the right move on the board, with what follows it to step into', async () => {
    const user = await begin()
    // Whether the board stands in a line at all is the page's own state, and there at once.
    const inLine =() => screen.queryByText('Back to game') !== null

    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))
    expect(inLine()).toBe(true)
    await pawnOn('c6')
    // On along the line, back to its head, which is the question's own position, and off it.
    // The keys are the board's again once the move field is left.
    act(() => (document.activeElement as HTMLElement).blur())
    await user.keyboard('{ArrowRight}')
    await pawnOn('d4')
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    await pawnOn('c7')
    await user.keyboard('{ArrowLeft}')
    expect(inLine()).toBe(false)

    // An answer that was given away is not the reader's move, so the question stays up.
    await user.click(button('Try again'))
    await user.click(button('Show the answer'))
    expect(bar()).toHaveTextContent('The best move was 1…c6.')
    expect(inLine()).toBe(false)
  })

  it('previews the lines of an answer the way the engine pane previews its own', async () => {
    const user = await begin()
    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))

    // Further along the line on the board, and into the one the board is not on.
    await user.hover(button('d4'))
    expect(screen.getByText('after 2.d4')).toBeInTheDocument()
    await user.hover(button('d5'))
    expect(screen.getByText('after 1…d5')).toBeInTheDocument()
    await user.unhover(button('d5'))
    expect(screen.queryByText(/^after /)).not.toBeInTheDocument()

    // Stopped with the pointer still on a move, the preview goes with the strip.
    act(() => (document.activeElement as HTMLElement).blur())
    await user.hover(button('d5'))
    await user.keyboard('r')
    expect(screen.queryByTestId('retry-bar')).not.toBeInTheDocument()
    expect(screen.queryByText(/^after /)).not.toBeInTheDocument()
  })

  it('plays an answer through under the playthrough setting', async () => {
    setLinePreviewPrefs({ row: 'play', play: { tempo: 100, delay: 0 } })
    try {
      const user = await begin()
      await user.click(button('Show the answer'))
      await user.hover(within(bar()).getByText('best'))
      expect(await screen.findByText('after 1…c6')).toBeInTheDocument()
      expect(await screen.findByText('after 2.d4')).toBeInTheDocument()
    } finally {
      setLinePreviewPrefs(LINE_PREVIEW_DEFAULTS)
    }
  })

  it('has the live search judge a move the run never looked at', async () => {
    const user = await begin()

    await answer(user, 'h6')
    expect(bar()).toHaveTextContent('Checking 1…h6…')
    await waitFor(() => expect(streamCalls.some((call) => call.method === 'POST')).toBe(true))
    // White to move, and six pawns up on the wire's side-to-move score: worse than the game.
    await waitFor(() => {
      frame({ lines: [{ multipv: 1, cp: 600, mate: null, pv: ['d2d4', 'd7d6'] }] })
      expect(bar()).toHaveTextContent('Look again')
    })
    expect(bar()).toHaveTextContent('1…h6')
    // What the search thought is a verdict on the strip and nothing else, and it is over.
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    await waitFor(() => expect(streamCalls.some((call) => call.method === 'DELETE')).toBe(true))

    await user.click(button('Their reply'))
    expect(bar()).toHaveTextContent('After 1…h6 the reply is 2.d4.')
    await user.keyboard('{Escape}')
    expect(bar()).toHaveTextContent('Find a good move for Black.')

    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))
    await user.click(button('Summary'))
    expect(bar()).toHaveTextContent('You found a good move in 1 of 1 positions.')
    expect(bar()).toHaveTextContent('Found later')
  })

  it('does not count a move that could not be checked', async () => {
    const user = await begin()

    await answer(user, 'h6')
    await waitFor(() => expect(streamCalls.some((call) => call.method === 'POST')).toBe(true))
    await waitFor(() => {
      SilentSocket.instances.at(-1)!.emit({
        event: 'stream.ended',
        session_id: 'str_1',
        surface: 'game',
        reason: 'engine_failed',
        error: 'stockfish crashed',
        engine_id: 1,
        runner_id: null,
        at: new Date().toISOString(),
      })
      expect(bar()).toHaveTextContent('could not be checked, so it does not count: stockfish crashed')
    })
    expect(bar()).toHaveTextContent('Find a good move for Black.')

    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))
    await user.click(button('Summary'))
    expect(bar()).toHaveTextContent('First try')
  })

  it('works on a game whose verdict is held back, and ends on showing it', async () => {
    const user = await begin(asBlack({ engine_hidden: true }))
    expect(screen.queryByRole('button', { name: 'Show the engine' })).not.toBeInTheDocument()

    await user.click(button('Show the answer'))
    expect(bar()).toHaveTextContent('The best move was 1…c6.')
    await user.click(button('Summary'))
    expect(bar()).toHaveTextContent('Retry the one you missed')

    await user.click(button('Show the engine'))
    await waitFor(() => expect(screen.queryByTestId('retry-bar')).not.toBeInTheDocument())
    expect(posted.find((call) => call.url.includes('/engine'))?.body).toEqual({ hidden: false })
  })

  it('holds back what was written on the question until it is answered', async () => {
    const note = {
      id: 31,
      text: 'c6 was the move here',
      tags: [],
      ply: 1,
      scope: 'game',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as unknown as NonNullable<GameDetail['notes']>[number]
    const user = await begin({ ...asBlack(), notes: [note] })

    expect(screen.queryByText('c6 was the move here')).not.toBeInTheDocument()
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
    await user.click(button('Show the answer'))
    expect(screen.getAllByText('c6 was the move here').length).toBeGreaterThan(0)
  })

  it('asks about the blunders alone when told to, and remembers it', async () => {
    const both = asBlack()
    both.moves = both.moves.map((entry) =>
      entry.ply === 3
        ? {
            ...entry,
            classification: 'mistake',
            win_before: 40,
            win_loss: 12,
            best_lines: [{ multipv: 1, cp: 110, mate: null, pv: ['g8f6'] }],
          }
        : entry,
    )
    const user = await begin(both)
    const only = (name: string) => within(bar()).getByRole('radio', { name })
    expect(only('All')).toBeChecked()
    expect(within(bar()).getAllByRole('button', { name: /^Mistake \d/ })).toHaveLength(2)

    await user.click(only('Blunders'))
    expect(within(bar()).getAllByRole('button', { name: /^Mistake \d/ })).toHaveLength(1)
    await user.click(button('Stop'))
    await user.click(screen.getByRole('button', { name: 'Retry mistakes' }))
    expect(only('Blunders')).toBeChecked()
  })

  it('offers the mistakes of a game with no blunder, for that game', async () => {
    writeRetryOnly('blunders')
    const mild = asBlack()
    mild.moves = mild.moves.map((entry) =>
      entry.ply === 1 ? { ...entry, classification: 'mistake' } : entry,
    )
    const user = await begin(mild)
    expect(bar()).toHaveTextContent('There is no blunder of yours to retry in this game.')

    await user.click(button('Retry the one mistake'))
    expect(bar()).toHaveTextContent('You played 1…d5 here.')
    expect(readRetryOnly()).toBe('blunders')
  })

  it('starts and stops on R, and says so where there is nothing to retry', async () => {
    const clean = asBlack()
    clean.moves = clean.moves.map((entry) => ({ ...entry, classification: 'good' }))
    vi.stubGlobal('fetch', stubFetch({ '/games/14': clean }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.keyboard('r')
    expect(bar()).toHaveTextContent('There is no mistake or blunder of yours to retry in this game.')
    await user.keyboard('r')
    expect(screen.queryByTestId('retry-bar')).not.toBeInTheDocument()
  })

  it('is not offered on a game the reader did not play', async () => {
    vi.stubGlobal(
      'fetch',
      stubFetch({ '/games/14': { ...DETAIL, game: { ...DETAIL.game, color: null } } }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.getByRole('button', { name: /Practise/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry mistakes' })).not.toBeInTheDocument()
  })

  // --- what a round must not give away, lose or miscall --------------------

  /** `asBlack` with a second question: 2…Qxd5 is a mistake too. */
  function twoMistakes(extra: Partial<GameDetail> = {}): GameDetail {
    const detail = asBlack()
    return {
      ...detail,
      ...extra,
      moves: detail.moves.map((entry) =>
        entry.ply === 3
          ? {
              ...entry,
              classification: 'mistake',
              win_before: 40,
              win_loss: 12,
              best_lines: [{ multipv: 1, cp: 110, mate: null, pv: ['g8f6'] }],
            }
          : entry,
      ),
    }
  }
  function noteOn(ply: number, text: string): NonNullable<GameDetail['notes']>[number] {
    return {
      id: 31,
      text,
      tags: [],
      ply,
      scope: 'game',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as unknown as NonNullable<GameDetail['notes']>[number]
  }
  /** What was posted to `/notes`, in order. */
  const noted = () =>
    posted.filter((call) => call.url.endsWith('/notes')).map((call) => call.body as Record<string, unknown>)
  /** The owner's book at the first question, with what each move cost on average. */
  const BOOK_AT_QUESTION: GameDetail['book'] = {
    1: {
      games: 5,
      moves: [
        { uci: 'd7d5', san: 'd5', games: 3, wins: 0, draws: 1, losses: 2, avg_win_loss: 26 },
        { uci: 'c7c6', san: 'c6', games: 2, wins: 1, draws: 1, losses: 0, avg_win_loss: 0.2 },
      ],
    },
  }
  const leaveField = () => act(() => (document.activeElement as HTMLElement).blur())

  it('keeps a note on a skipped mistake back until that one is answered', async () => {
    const user = await begin(twoMistakes({ notes: [noteOn(1, 'c6 was the move here')] }))
    const note = () => screen.queryAllByText('c6 was the move here')
    expect(note()).toHaveLength(0)

    await user.click(button('Skip'))
    expect(bar()).toHaveTextContent('You played 2…Qxd5 here.')
    expect(note()).toHaveLength(0)
    // The summary offers the skipped one again, so it is still a question there.
    await user.click(button('Show the answer'))
    await user.click(button('Mistake 1: Skipped'))
    await user.click(button('Show the answer'))
    expect(note().length).toBeGreaterThan(0)
  })

  it('leaves the arrow keys to the board after All or Blunders was clicked', async () => {
    const user = await begin(twoMistakes())
    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))

    const only = (name: string) => within(bar()).getByRole('radio', { name })
    await user.click(only('Blunders'))
    await user.keyboard('{ArrowRight}')
    expect(readRetryOnly()).toBe('blunders')
    expect(only('Blunders')).toBeChecked()
    await pawnOn('d4')

    // Reached with the keyboard the choice is what the arrows are for, and the board stays.
    await user.keyboard('{ArrowLeft}')
    await pawnOn('d2')
    await user.tab()
    act(() => only('Blunders').focus())
    await user.keyboard('{ArrowRight}')
    expect(only('All')).toBeChecked()
    await pawnOn('d2')
  })

  it('judges a move clicked in the book like one played on the board', async () => {
    const user = await begin({ ...asBlack(), book: BOOK_AT_QUESTION })
    leaveField()
    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    await user.click(within(screen.getByTestId('book-panel')).getByRole('row', { name: /c6/ }))
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))
  })

  it('has nothing to play in the book while looking back from a question', async () => {
    const user = await begin({ ...asBlack(), book: { ...DETAIL.book, ...BOOK_AT_QUESTION } })
    leaveField()
    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    await user.keyboard('{ArrowLeft}')
    expect(bar()).toHaveTextContent('You are looking back.')
    const row = within(screen.getByTestId('book-panel')).getByRole('row', { name: /e4/ })
    await user.click(row)
    expect(bar()).toHaveTextContent('You are looking back.')
    expect(screen.queryByText('Back to game')).not.toBeInTheDocument()
  })

  it('does not say in the book what the moves were worth while it asks', async () => {
    const user = await begin({ ...asBlack(), book: BOOK_AT_QUESTION })
    leaveField()
    await user.click(screen.getByRole('tab', { name: /^Book/ }))
    const book = () => screen.getByTestId('book-panel')
    expect(book()).toHaveTextContent('c6')
    expect(book()).not.toHaveTextContent('26.0%')
    expect(book()).not.toHaveTextContent('0.2%')

    await user.click(button('Show the answer'))
    expect(book()).toHaveTextContent('26.0%')
  })

  it('keeps the note box, and what is typed in it, when a note on the question is saved', async () => {
    writeRetryNotes(true)
    let detail = asBlack()
    const serve = stubFetch({ '/games/14': detail })
    const user = await begin(detail)
    // The write is answered, and from then on the game carries the note.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/notes') && init?.method === 'POST') {
          detail = { ...detail, notes: [{ ...noteOn(2, 'First thought'), id: 99 }] }
        } else if (String(input).includes('/games/14') && !String(input).includes('/lines')) {
          return json(detail)
        }
        return serve(input, init)
      }),
    )
    const box = () => screen.getByRole('textbox', { name: 'Note text' })
    await user.click(box())
    await user.keyboard('First thought{Enter} second')
    await screen.findByText('First thought')
    expect(screen.queryByText(/You have a note here/)).not.toBeInTheDocument()
    expect(box()).toHaveValue('First thought second')
  })

  it('rewrites a note just written on the better move instead of adding a second one', async () => {
    writeRetryNotes(true)
    const user = await begin()
    await user.click(button('Show the answer'))
    const composer = () => within(screen.getByTestId('note-composer'))
    await user.click(composer().getByRole('radio', { name: 'Better 1…c6' }))

    const now = new Date().toISOString()
    const box = () => composer().getByLabelText('Note text')
    await user.click(box())
    // What the server holds once the note is written: the line, with the note on it.
    lineRows = [
      {
        id: 7,
        game_id: 14,
        base_ply: 1,
        moves: ['c7c6'],
        sans: ['c6'],
        notes: [
          { id: 99, text: 'First', tags: [], game_id: 14, ply: 2, line_id: 7, source: 'web', created_at: now, updated_at: now },
        ],
        created_at: now,
        updated_at: now,
      },
    ]
    await user.keyboard('First{Enter}')
    await composer().findByRole('button', { name: 'Delete this note' })
    lineRows = lineRows.map((row) => ({
      ...row,
      notes: row.notes?.map((note) => ({ ...note, text: 'First second' })),
    }))
    await user.keyboard(' second{Enter}')
    await waitFor(() => expect(box()).toHaveValue('First second'))
    expect(noted()).toHaveLength(1)
  })

  it('keeps a note on the whole game in its box once it is written after an answer', async () => {
    writeRetryNotes(true)
    let detail = asBlack()
    const serve = stubFetch({ '/games/14': detail })
    const user = await begin(detail)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/notes') && init?.method === 'POST') {
          detail = { ...detail, notes: [{ ...noteOn(0, 'Tired.'), ply: null, id: 99 }] }
        } else if (url.includes('/games/14') && !url.includes('/lines')) {
          return json(detail)
        }
        return serve(input, init)
      }),
    )
    await user.click(button('Show the answer'))
    await user.keyboard('{Shift>}N{/Shift}')
    await user.keyboard('Tired.{Enter}')
    // In the Notes tab as well, once the game has been read again.
    await waitFor(() => expect(screen.getAllByText('Tired.').length).toBeGreaterThan(1))
    expect(screen.getByLabelText('Note text')).toHaveValue('Tired.')
  })

  it('offers no note on the game where a round has no box to write it in', async () => {
    await begin()
    expect(screen.queryByText(/What was this game about/)).not.toBeInTheDocument()
  })

  it('keeps the keyboard on the choice between the two moves', async () => {
    writeRetryNotes(true)
    const user = await begin()
    await user.click(button('Show the answer'))
    const move = (name: string) =>
      within(screen.getByTestId('note-composer')).getByRole('radio', { name })
    // By keyboard: after a click the arrows are the board's (`useBoardKeys`).
    await user.tab()
    move('Your move 1…d5').focus()
    await user.keyboard('{ArrowRight}')
    expect(move('Better 1…c6')).toBeChecked()
    expect(move('Better 1…c6')).toHaveFocus()
  })

  it('has the note box on the move that was played, once Notes is on, and remembers that', async () => {
    const user = await begin()
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
    await user.click(within(bar()).getByRole('switch', { name: 'Notes' }))
    expect(readRetryNotes()).toBe(true)

    const composer = within(screen.getByTestId('note-composer'))
    expect(composer.getByRole('heading')).toHaveTextContent('1…d5')
    const box = composer.getByLabelText('Note text')
    expect(box).toHaveAttribute('placeholder', 'Why did you play 1…d5?')
    await user.click(box)
    await user.keyboard('Never saw c6.{Enter}')
    // The move itself, by its place in the game: the board never stood on that position.
    await waitFor(() => expect(noted()).toHaveLength(1))
    expect(noted()[0]).toMatchObject({ text: 'Never saw c6.', ply: 2, game_id: 14 })
    expect(noted()[0]!.fen).toBeUndefined()
  })

  it('shows what was written on this mistake with Notes on, and on no other', async () => {
    writeRetryNotes(true)
    await begin({
      ...twoMistakes(),
      notes: [noteOn(2, 'about this one'), { ...noteOn(4, 'about the next'), id: 32 }],
    })
    expect(screen.getByLabelText('Note text')).toHaveValue('about this one')
    expect(screen.queryByText('about the next')).not.toBeInTheDocument()
  })

  it('lets both moves of an answered mistake be written about, the board following', async () => {
    writeRetryNotes(true)
    const user = await begin()
    await user.click(button('Show the answer'))
    const composer = () => within(screen.getByTestId('note-composer'))
    const box = () => composer().getByLabelText('Note text')
    expect(composer().getByRole('radio', { name: 'Your move 1…d5' })).toBeChecked()

    await user.click(composer().getByRole('radio', { name: 'Better 1…c6' }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()
    expect(box()).toHaveAttribute('placeholder', 'Why is 1…c6 better?')
    await user.click(box())
    await user.keyboard('Keeps the centre.{Enter}')
    await waitFor(() => expect(noted()).toHaveLength(1))
    // Only the noted move is kept, not the engine's play after it.
    expect(noted()[0]).toMatchObject({
      ply: 2,
      line: { game_id: 14, base_ply: 1, moves: ['c7c6'] },
    })

    await user.click(composer().getByRole('radio', { name: 'Your move 1…d5' }))
    expect(screen.queryByText('analysis +1')).not.toBeInTheDocument()
    expect(screen.getByText(/^ply 2 /)).toBeInTheDocument()
    expect(box()).toHaveValue('')
  })

  it('does not take a line off an earlier move for a try at the question', async () => {
    const user = await begin(twoMistakes())
    await answer(user, 'c6')
    await waitFor(() => expect(bar()).toHaveTextContent('1…c6 is the best move.'))
    await user.click(button('Next'))
    expect(bar()).toHaveTextContent('You played 2…Qxd5 here.')

    const table = within(screen.getByTestId('move-list'))
    await user.click(table.getByRole('button', { name: /^d5/ }))
    await user.click(table.getByRole('button', { name: /d4/ }))
    expect(bar()).not.toHaveTextContent('After 2…c6')
    await user.click(button('Back to the question'))
    expect(bar()).toHaveTextContent('Find a good move for Black.')
  })

  /** `twoMistakes` where White found the reply, and the engine's play from there is known. */
  function punished(): GameDetail {
    const detail = twoMistakes()
    return {
      ...detail,
      moves: detail.moves.map((entry) =>
        entry.ply === 2
          ? {
              ...entry,
              best_lines: [{ multipv: 1, cp: 300, mate: null, pv: ['e4d5', 'g8f6', 'd2d4'] }],
            }
          : entry,
      ),
    }
  }

  it('does not answer the next question in the line after the game move', async () => {
    const user = await begin(punished())
    const next = () => screen.getByRole('button', { name: 'Next' })
    await answer(user, 'd5')
    await waitFor(() => expect(bar()).toHaveTextContent('The move from the game'))
    await user.click(button('Their reply'))
    expect(bar()).toHaveTextContent('After 1…d5 the reply is 2.exd5.')
    // The line ends here, so nobody is told to step on.
    expect(bar()).not.toHaveTextContent('Step on')
    expect(next()).toBeDisabled()

    await user.click(button('Back to the question'))
    await user.click(button('Show the answer'))
    expect(bar()).toHaveTextContent('exd5')
    expect(bar()).not.toHaveTextContent('Nf6')

    // Both answered, there is nothing left to keep back.
    await user.click(button('Next'))
    await user.click(button('Show the answer'))
    await user.click(button(/^Mistake 1/))
    expect(bar()).toHaveTextContent('Nf6')
  })

  it('steps along a reply with the buttons under the board', async () => {
    const detail = punished()
    // The one question alone: the line has nothing to stop for.
    detail.moves = detail.moves.map((entry) =>
      entry.ply === 3 ? { ...entry, classification: 'good' } : entry,
    )
    const user = await begin(detail)
    const press = (name: string) => user.click(screen.getByRole('button', { name }))
    await answer(user, 'd5')
    await waitFor(() => expect(bar()).toHaveTextContent('The move from the game'))
    await user.click(button('Their reply'))
    expect(bar()).toHaveTextContent('Step on to see where it leads.')

    await press('Next')
    await pawnOn('d5')
    await press('Next')
    await pawnOn('d4')
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(bar()).not.toHaveTextContent('Step on')

    // Back along the line to the question, and from there along the game as ever.
    for (let moves = 0; moves < 4; moves += 1) await press('Previous')
    expect(bar()).toHaveTextContent('Find a good move for Black.')
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    await press('Previous')
    expect(bar()).toHaveTextContent('You are looking back.')
  })

  it('gives the reader their own Hints setting back when it ends', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/games/14': asBlack() }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const hints = () => screen.getByRole('button', { name: /Hints/ })
    expect(hints()).toHaveAttribute('aria-pressed', 'true')

    await user.keyboard('h')
    expect(hints()).toHaveAttribute('aria-pressed', 'false')
    await user.keyboard('r')
    await user.keyboard('r')
    expect(screen.queryByTestId('retry-bar')).not.toBeInTheDocument()
    expect(hints()).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('GamePage typed moves', () => {
  it('opens the box on M, plays a typed move into a line and keeps the box for the next', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.queryByRole('textbox', { name: 'Type a move' })).not.toBeInTheDocument()

    await user.keyboard('{Home}')
    await user.keyboard('m')
    const box = screen.getByRole('textbox', { name: 'Type a move' })
    expect(box).toHaveFocus()

    // Played the moment it can only mean one move — no Enter needed.
    await user.type(box, 'Nf3')
    expect(await screen.findByRole('button', { name: /Back to game/ })).toBeInTheDocument()
    expect(box).toHaveValue('')
    expect(box).toHaveFocus()

    // Nonsense is answered in the row, not swallowed.
    await user.type(box, 'zz')
    // In the box's own status line (the PGN tool keeps a quiet status region of its own).
    expect(screen.getByText(/No such move/).closest('[role="status"]')).not.toBeNull()

    // Escape closes the box without leaving the line it was typing.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Type a move' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Back to game/ })).toBeInTheDocument()
  })

  it('opens the same box from the keyboard button in the transport row', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    await user.click(screen.getByRole('button', { name: 'Type a move (M)' }))
    expect(screen.getByRole('textbox', { name: 'Type a move' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Type a move (M)' }))
    expect(screen.queryByRole('textbox', { name: 'Type a move' })).not.toBeInTheDocument()
  })
})

/**
 * The clamp is arithmetic over three things jsdom does not have: a laid-out row, a viewport
 * wide enough to be in a band, and a scaled root. `rowWidth` supplies the first two — the
 * row's measured width, and the `innerWidth` the floors are chosen by — and the third is
 * jsdom's own 16px `rem`, so a 1200px row is 75rem here.
 *
 * `viewport` defaults to the row's own width, which is the coherent case. The board-floor
 * test passes a wider one on purpose: below `xl` the board has no floor at all (`BANDS`),
 * so a drag can hand the right column the whole row, and only in the `xl` band and up is
 * there a board floor for the clamp to stop at.
 */
function rowWidth(px: number, viewport = px): HTMLElement {
  const row = screen.getByTestId('moves-column').parentElement!
  row.getBoundingClientRect = () => new DOMRect(0, 0, px, 800)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: viewport })
  return screen.getByRole('separator', { name: 'Moves column width' })
}

function movesColumn(): HTMLElement {
  return screen.getByTestId('moves-column')
}

function boardColumn(): HTMLElement {
  return screen.getByTestId('board-column')
}

/** A whole drag: down where the line is, out to `to`, and let go. */
function drag(splitter: HTMLElement, from: number, to: number) {
  fireEvent.pointerDown(splitter, { button: 0, pointerId: 1, clientX: from })
  fireEvent.pointerMove(splitter, { pointerId: 1, clientX: to })
  fireEvent.pointerUp(splitter, { pointerId: 1, clientX: to })
}

/** jsdom in this setup exposes no `localStorage`, so the tests bring their own. */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}

describe('the board/moves splitter', () => {
  let storage: Storage
  const viewport = window.innerWidth

  beforeEach(() => {
    storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
  })

  // `rowWidth` writes `innerWidth`, and the band it puts the page in decides both floors.
  // Left standing it would follow the next test into a different band.
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: viewport })
    vi.restoreAllMocks()
  })

  it('sizes the board column to its board and gives the rest away, until the boundary is moved', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Untouched, the board column is exactly as wide as the board it holds — the panel's own
    // height budget plus the column's padding — and the right column takes what is left. That
    // is what puts the splitter against the board's edge rather than at the end of a column
    // padded out with slack. jsdom applies no CSS, so what is asserted is the class and that
    // nothing has written an inline width.
    expect(boardColumn()).toHaveClass(
      'w-[calc(100dvh-10.8125rem-var(--touch-extra,0rem))]',
      'shrink',
      'grow-0',
    )
    expect(movesColumn()).toHaveClass('flex-1')
    expect(movesColumn().style.flexBasis).toBe('')
  })

  it('hands the width back to the reader once the boundary is dragged', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const splitter = rowWidth(1200)

    // The two swap roles on a drag: the right column takes the width that was chosen and the
    // board column flexes into the remainder, so an explicit choice beats the default.
    drag(splitter, 560, 460)
    expect(boardColumn()).toHaveClass('flex-1')
    expect(boardColumn()).not.toHaveClass('grow-0')
    expect(boardColumn().style.flexBasis).toBe('')
    expect(movesColumn()).toHaveClass('grow-0')
  })

  it('narrows the moves column with the drag, and stores where it settles', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const splitter = rowWidth(1200)

    fireEvent.pointerDown(splitter, { button: 0, pointerId: 1, clientX: 560 })
    fireEvent.pointerMove(splitter, { pointerId: 1, clientX: 624 })
    // Rightwards is the right column getting narrower: 64px is 4rem, off the 36rem a drag
    // starts from where jsdom has laid the column out to nothing (`DEFAULT_RIGHT_REM`).
    expect(movesColumn().style.flexBasis).toBe('32rem')
    expect(movesColumn()).not.toHaveClass('basis-[28rem]')
    // Storage is written where the drag settles, not once per pointer move.
    expect(storage.getItem(MOVES_WIDTH_KEY)).toBeNull()

    fireEvent.pointerUp(splitter, { pointerId: 1, clientX: 624 })
    expect(storage.getItem(MOVES_WIDTH_KEY)).toBe('32')
  })

  it('widens it again when the drag goes the other way', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const splitter = rowWidth(1200)

    drag(splitter, 560, 460)
    // 100px leftwards is 6.25rem onto the 36.
    expect(movesColumn().style.flexBasis).toBe('42.25rem')
    expect(storage.getItem(MOVES_WIDTH_KEY)).toBe('42.25')
  })

  it('narrows it no further than the column’s own floor', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const splitter = rowWidth(1200)

    // One pane across, which is what the column turns into on the way there.
    drag(splitter, 560, 2400)
    expect(movesColumn().style.flexBasis).toBe('20rem')
    expect(storage.getItem(MOVES_WIDTH_KEY)).toBe('20')
  })

  /** jsdom lays nothing out, so the column is as wide as the test says, in `rem`. */
  function columnIs(rem: number) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, 0, this.dataset.testid === 'moves-column' ? rem * 16 : 0, 0)
    })
  }

  it('has the moves beside the notes where the column has room for both', async () => {
    columnIs(31)
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.getByTestId('moves-cell')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Moves' })).not.toBeInTheDocument()
    expect(movesColumn().style.gridTemplateColumns).toBe('17rem minmax(0,1fr)')
  })

  it('has one pane across in a narrower one, the moves as the first tab of the notes', async () => {
    columnIs(24)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.queryByTestId('moves-cell')).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Moves' })).toHaveAttribute('aria-selected', 'true')
    // The divider stays, since it is the way back.
    expect(screen.getByRole('separator', { name: 'Moves column width' })).toBeInTheDocument()

    // The note box takes the graph's place, and the moves stay open over it.
    expect(screen.getByRole('tab', { name: 'Evaluation' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    expect(screen.queryByRole('tab', { name: 'Evaluation' })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Moves' })).toHaveAttribute('aria-selected', 'true')
  })

  it('puts the board over one strip of tabs in a window held upright', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === STACKED_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    const panes = within(screen.getByRole('tablist', { name: 'Panes' }))
    expect(panes.getByRole('tab', { name: 'Eval' })).toBeInTheDocument()
    expect(panes.getByRole('tab', { name: 'Engine' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    expect(panes.getByRole('tab', { name: /^Notes/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('widens it no further than the board’s floor allows', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    // A 1600px viewport, where the board has a floor at all: below `xl` it has none and a
    // drag may hand the right column the whole row.
    const splitter = rowWidth(1200, 1600)

    drag(splitter, 560, -400)
    // 75rem of row, less the 26.25rem the board never drops under.
    expect(movesColumn().style.flexBasis).toBe('48.75rem')
  })

  it('nudges the boundary with the arrow keys without stepping the game', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const splitter = rowWidth(1200)

    fireEvent.keyDown(splitter, { key: 'ArrowRight' })
    expect(movesColumn().style.flexBasis).toBe('35rem')
    fireEvent.keyDown(splitter, { key: 'ArrowLeft' })
    fireEvent.keyDown(splitter, { key: 'ArrowLeft' })
    expect(movesColumn().style.flexBasis).toBe('37rem')
    // The board's own arrows are bound on `window`, and did not see these.
    expect(screen.getByText('ply 0 / 4')).toBeInTheDocument()
  })

  it('forgets the width on a double-click, back to the design’s basis', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const splitter = rowWidth(1200)

    drag(splitter, 560, 624)
    expect(movesColumn().style.flexBasis).toBe('32rem')

    // Back to the default, which is the board column sized to its board and this one taking
    // the remainder — not a stored basis.
    fireEvent.doubleClick(splitter)
    expect(movesColumn()).toHaveClass('flex-1')
    expect(boardColumn()).toHaveClass('shrink', 'grow-0')
    expect(movesColumn().style.flexBasis).toBe('')
    expect(storage.getItem(MOVES_WIDTH_KEY)).toBeNull()
  })

  it('opens on the width the last visit left it at', async () => {
    storage.setItem(MOVES_WIDTH_KEY, '30')
    renderPage()
    await screen.findByText('Scandinavian Defense')

    expect(movesColumn().style.flexBasis).toBe('30rem')
    expect(movesColumn()).not.toHaveClass('basis-[28rem]')
  })

  it('falls back to the default layout where the stored width is not a width', async () => {
    storage.setItem(MOVES_WIDTH_KEY, 'wide-ish')
    renderPage()
    await screen.findByText('Scandinavian Defense')

    expect(movesColumn()).toHaveClass('flex-1')
    expect(boardColumn()).toHaveClass('shrink', 'grow-0')
    expect(movesColumn().style.flexBasis).toBe('')
  })
})

/**
 * The phone layout (`MobileGameView`): a pinned board over one tabbed pane. jsdom lays
 * nothing out and the suite runs with `css: false`, so none of the sizing can be asserted
 * here — what is checked is the structure the media query chooses and the behaviour of the
 * strip: which panel is mounted, that the board never leaves, and that nothing that only
 * makes sense on a desktop is mounted at all.
 */
describe('the game view below md', () => {
  beforeEach(() => {
    // The shared setup answers every query "no". This one answers the phone query "yes";
    // `vi.unstubAllGlobals()` in the file's own `afterEach` puts it back.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === MOBILE_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  })

  /**
   * The phone strip itself. `NotesTrack` has a `Book | Notes` tablist of its own inside the
   * Notes tab, so "the Notes tab" is ambiguous unless the query is scoped to one of them.
   */
  const strip = () => within(screen.getByRole('tablist', { name: 'Game panels' }))

  /** A tab on the phone strip, by the name a screen reader reads — counts included. */
  const tab = (name: RegExp | string) => strip().getByRole('tab', { name })

  it('has the tour point at the menu the board settings are in, not at the unseen button', async () => {
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })
    const anchors = document.querySelectorAll('[data-tour="board-settings"]')
    expect(anchors).toHaveLength(1)
    expect(anchors[0]).toContainElement(screen.getByRole('button', { name: 'More for this game' }))
  })

  it('replaces the two sized panes with a tabbed pane', async () => {
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    expect(screen.getByTestId('mobile-tab-pane')).toBeInTheDocument()
    // Neither sized pane exists, so neither pane's floor can force a sideways scrollbar.
    expect(screen.queryByTestId('board-column')).not.toBeInTheDocument()
    expect(screen.queryByTestId('moves-column')).not.toBeInTheDocument()
  })

  it('leaves the splitter unmounted rather than merely hidden', async () => {
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    // Hiding it with a class would still install its pointer capture and take the body's
    // selection on a drag the phone cannot make.
    expect(screen.queryByRole('separator', { name: 'Moves column width' })).not.toBeInTheDocument()
  })

  it('marks a move with 1 to 6 only while the note box is in sight', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })
    const written = () => posted.filter((call) => call.url.endsWith('/notes'))
    await user.keyboard('.')
    await user.keyboard('5')
    expect(written()).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Note' }))
    // Out of the text, where a 5 is a 5.
    await user.keyboard('{Escape}5')
    await waitFor(() => expect(written()).toHaveLength(1))
    expect(written()[0]!.body).toMatchObject({ symbols: ['?'] })
  })

  it('has the clock or evaluation switch behind the ⋯', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })
    expect(screen.queryByRole('radio', { name: 'Eval' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More for this game' }))
    await user.click(
      await screen.findByRole('menuitem', { name: 'Show the evaluation beside the moves' }),
    )
    expect(screen.getAllByTestId('move-eval')[0]).toHaveTextContent('+0.40')
  })

  it('opens on the moves, with the counts on the tabs that have them', async () => {
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    expect(tab('Moves')).toHaveAttribute('aria-selected', 'true')
    // Four tabs, in reading order: the moves, then the two panels about the position on the
    // board, then the one about what you wrote. There is no Flagged tab any more — the Eval
    // tab carries `FlaggedMoments` under the curve that explains it, and two doors to one
    // room is one too many on a strip this narrow.
    expect(strip().getAllByRole('tab').map((each) => each.textContent)).toEqual([
      'Moves',
      'Eval1',
      'Engine',
      'Notes1',
    ])
    // One blunder and one note in the payload, reported on the strip rather than inside a
    // panel nobody has opened yet. The flagged count rides Eval, where its list now lives.
    expect(tab(/^Eval/)).toHaveTextContent('1')
    expect(tab(/^Notes/)).toHaveTextContent('1')
    expect(screen.getByText('e4')).toBeInTheDocument()
  })

  it('shows one panel at a time, and never takes the board away', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    // The engine box and the live search are in the moves column on a desktop; here they
    // are a tab, and they are not mounted until it is opened.
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    await user.click(tab('Engine'))
    expect(tab('Engine')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('maia-panel')).toBeInTheDocument()
    // The live search is a switch in the engine pane here as on the desktop, not a card of
    // its own under it.
    expect(
      within(screen.getByTestId('maia-panel')).getByRole('switch', { name: 'Live' }),
    ).toBeInTheDocument()
    // Asserted on the table itself rather than on a move: the engine box prints SAN too,
    // so "e4" being on screen says nothing about which panel is open.
    expect(screen.queryByTestId('move-list')).not.toBeInTheDocument()

    await user.click(tab(/^Eval/))
    expect(screen.getByText('Evaluation')).toBeInTheDocument()
    expect(screen.queryByTestId('maia-panel')).not.toBeInTheDocument()
    expect(screen.getByTestId('flagged-moments')).toBeInTheDocument()

    // The whole point of the layout: the board is in the pinned head, so it survives every
    // one of those switches.
    expect(screen.getByTestId('board')).toBeInTheDocument()
  })

  it('reaches the flagged moves through Eval rather than a tab of their own', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    // The rebuild dropped the Flagged tab: its filtered table and the Eval tab's
    // `FlaggedMoments` were the same list of the same moves, reached two ways.
    expect(strip().queryByRole('tab', { name: /^Flagged/ })).not.toBeInTheDocument()

    await user.click(tab(/^Eval/))
    // 1…d5 is the only flagged move; 1.e4 is `best` and is not in the list.
    const moments = within(screen.getByTestId('flagged-moments'))
    expect(moments.getByRole('button', { name: /d5/ })).toBeInTheDocument()
    expect(moments.queryByRole('button', { name: /exd5/ })).not.toBeInTheDocument()
  })

  it('keeps PGN reachable now that the table’s own tab row is gone', async () => {
    const writeText = vi.fn(async () => {})
    const user = userEvent.setup()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    // It moved to the phone header, which is pinned — so it is reachable from every tab.
    await user.click(tab('Engine'))
    await user.click(screen.getByRole('button', { name: 'Copy PGN' }))
    expect(writeText).toHaveBeenCalled()
  })

  it('pairs the curve with a tappable list of what made it', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })
    await user.click(tab(/^Eval/))

    // Curve and list scroll as one column. Split into a fixed curve over a scrolling list,
    // the curve was a `flex-none` box that could not yield and the list was left with 13
    // visible pixels of 426 — so what is asserted is that both sit inside the *same*
    // scroller, and that nothing between it and the list scrolls on its own.
    const scroller = screen.getByTestId('eval-scroll')
    expect(scroller).toHaveClass('overflow-y-auto')
    expect(scroller).toContainElement(screen.getByText('Evaluation'))
    expect(scroller).toContainElement(screen.getByTestId('flagged-moments'))
    for (
      let box = screen.getByTestId('flagged-moments'); box !== scroller; box = box.parentElement!
    ) {
      expect(box.className).not.toContain('overflow-y-auto')
    }

    const moments = screen.getByTestId('flagged-moments')
    const row = within(moments).getByRole('button', { name: /d5/ })
    expect(row).toHaveTextContent('26.3%')

    await user.click(row)
    // The board stands on 1…d5 itself, the game's second half-move.
    expect(within(screen.getByTestId('mobile-header')).getByText('ply 2/4')).toBeInTheDocument()
  })

  it('stacks the engine over Maia, each with the width to itself', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })
    await user.click(tab('Engine'))

    // A quarter of a phone is ~90px and three quarters ~270; side by side, the engine's
    // variations wrapped every second ply. jsdom lays nothing out, so what is asserted is
    // the rule: one column below `md`, over the desktop's quarter/three-quarters pair.
    const split = screen.getByTestId('maia-engine-lines').parentElement
    expect(split).toHaveClass('max-md:grid-cols-1')
    expect(split).toHaveClass('grid-cols-[minmax(8.25rem,22%)_minmax(0,1fr)]')
    // Two panes divided by a rule, not two cards floating with a gap: the divider is on the
    // engine pane's left edge and turns into a bottom edge where the two stack, the engine first.
    expect(split!.className).not.toContain('gap-')
    expect(screen.getByTestId('maia-engine-lines')).toHaveClass(
      'border-l',
      'max-md:order-first',
      'max-md:border-b',
      'max-md:border-l-0',
    )
    // Side by side, Maia is on the left.
    expect(split!.firstElementChild).not.toBe(screen.getByTestId('maia-engine-lines'))
  })

  it('reads the evaluation in the header, not on a line of its own under the board', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })

    // A third wrapped line under the transport spent pinned height — the pane's height — on
    // one chip. The header's second line was already being drawn for the result.
    const header = screen.getByTestId('mobile-header')
    expect(within(header).getByText('+0.45')).toBeInTheDocument()
    expect(within(header).getByText('ply 0/4')).toBeInTheDocument()

    // And it follows the board, which is the whole point of it being on screen.
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(within(header).getByText('ply 1/4')).toBeInTheDocument()
  })

  it('has the note box over the board, clear of the keyboard, whichever tab is open', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('tab', { name: 'Moves' })
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Note' }))
    const box = screen.getByTestId('note-composer')
    expect(
      box.compareDocumentPosition(screen.getByTestId('board')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // Straight into the text, and the tab stays what it was.
    expect(document.getElementById(COMPOSER_TEXT_ID)).toHaveFocus()
    expect(tab('Moves')).toHaveAttribute('aria-selected', 'true')
    await user.click(tab(/^Notes/))
    expect(screen.getAllByTestId('note-composer')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Stop annotating' }))
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
    expect(screen.getByTestId('mobile-header')).toBeInTheDocument()
  })

  it('has the steps in the bar under the board, and no jumps between mistakes', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    const bar = within(screen.getByTestId('board-bar'))
    expect(bar.getByRole('button', { name: 'Previous' })).toBeInTheDocument()
    expect(bar.getByRole('button', { name: 'Next' })).toBeInTheDocument()
    // The Eval tab has the list of them.
    expect(screen.queryByRole('button', { name: 'Next flagged move' })).not.toBeInTheDocument()
  })

  it('has Practise… behind the ⋯ rather than in the bar', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    expect(screen.queryByRole('button', { name: 'Practise…' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More for this game' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Practise…' }))
    expect(await screen.findByRole('dialog', { name: 'Practise from here' })).toBeInTheDocument()
  })
})

/**
 * Notes and pinned lines on the game screen. The folding of pinned, kept and walked lines is
 * a pure function with its own file (`variationRows.test.ts`), and so is where a note hangs
 * (`notesModel.test.ts`); what is tested here is the wiring — what reaches the screen, what
 * is written to the server, and where a link drops the reader.
 */
describe('GamePage retry mistakes below md', () => {
  it('puts the round in a tab of its own, and goes back to the moves when it stops', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === MOBILE_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    const detail: GameDetail = {
      ...DETAIL,
      game: { ...DETAIL.game, color: 'black' },
      moves: DETAIL.moves.map((entry) => ({ ...entry, by_owner: entry.ply % 2 === 1 })),
    }
    vi.stubGlobal('fetch', stubFetch({ '/games/14': detail }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Retry mistakes' }))

    const tabs = () => within(screen.getByRole('tablist', { name: 'Game panels' }))
    expect(tabs().getByRole('tab', { name: 'Retry' })).toHaveAttribute('aria-selected', 'true')
    expect(tabs().queryByRole('tab', { name: 'Engine' })).not.toBeInTheDocument()
    expect(screen.getByTestId('mobile-tab-pane')).toContainElement(screen.getByTestId('retry-bar'))

    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(tabs().queryByRole('tab', { name: 'Retry' })).not.toBeInTheDocument()
    expect(tabs().getByRole('tab', { name: 'Moves' })).toHaveAttribute('aria-selected', 'true')
  })
})

describe('GamePage notes', () => {
  /** The pinned line 1…c6 2.d4 off the position the blunder was played from. */
  const PINNED: LineResponse = {
    id: 7,
    game_id: 14,
    base_ply: 1,
    moves: ['c7c6', 'd2d4'],
    sans: ['c6', 'd4'],
    created_at: '2026-08-01T09:00:00Z',
    updated_at: '2026-08-01T09:00:00Z',
  }

  /**
   * The Notes tab of the right column's second track. It is a `tab` in the track's own
   * `Book | Notes` tablist now, not the move table's tab row — that row's third tab is
   * gone, and so is the count it used to carry: the track prints "1 note" on the right of
   * the same row instead.
   */
  function notesTab() {
    return within(screen.getByRole('tablist', { name: 'Book and notes' })).getByRole('tab', {
      name: /^Notes/,
    })
  }

  function noteBodies(): { url: string; body: Record<string, unknown> }[] {
    return posted
      .filter((call) => call.url.includes('/notes') && !call.url.includes('/notes/tags'))
      .map((call) => ({ url: call.url, body: call.body as Record<string, unknown> }))
  }

  it('lists the game’s notes in the Notes tab, with the move each is about', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // The payload's one note sits at count 1 — the position after 1.e4 — and the Notes tab
    // carries how many there are on its name, readable before the tab is opened.
    expect(notesTab()).toHaveTextContent('Notes1')
    await user.click(notesTab())

    // A row is where the note hangs and the note itself, clamped. Its tags are not repeated
    // here: clicking the row loads it into the composer below, which is where they are read
    // and edited.
    const list = within(screen.getByTestId('game-notes'))
    expect(list.getByText(/The Scandinavian invites the queen out early/)).toBeInTheDocument()
    expect(list.getByText('1.e4')).toBeInTheDocument()
  })

  it('jumps to the ply a note is about when it is clicked', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.click(notesTab())

    await user.click(screen.getByText(/The Scandinavian invites the queen out early/))
    // Count 1 is the position after one half-move, which is `ply 1 / 4` on the transport.
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
  })

  it('marks the mainline move a note hangs off', async () => {
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // 1.e4 produced the noted position, so it is e4 that is marked, not d5 — and pointing
    // at it reads the note itself, while d5 has no tooltip at all.
    const cell = (san: string) =>
      within(screen.getByTestId('move-list')).getByRole('button', { name: new RegExp(`^${san}`) })
    expect(cell('e4')).toHaveAttribute(
      'title',
      expect.stringContaining('The Scandinavian invites the queen out early'),
    )
    expect(cell('d5')).not.toHaveAttribute('title')
  })

  it('marks the move on the board with 1 to 6, and takes the mark off with the same key', async () => {
    const user = userEvent.setup()
    // A server that holds the one note, so the page reads back what it wrote.
    let held: NonNullable<GameDetail['notes']> = []
    const sent: string[] = []
    const serve = stubFetch()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        const now = new Date().toISOString()
        if (/\/notes(\/99)?$/.test(url) && init?.method && init.method !== 'GET') {
          sent.push(`${init.method} ${JSON.stringify(body.symbols ?? null)}`)
          if (init.method === 'DELETE') {
            held = []
            return new Response(null, { status: 204 })
          }
          const note = { ...(held[0] ?? savedNote(body)), ...body, updated_at: now }
          held = [{ ...note, scope: 'game' } as (typeof held)[number]]
          return json(held[0])
        }
        if (/\/games\/14(\?|$)/.test(url)) return json({ ...DETAIL, notes: held })
        return serve(input, init)
      }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('.')
    // The keys are the mode's: somebody only reading the game marks nothing by accident.
    await user.keyboard('5')
    expect(sent).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    const mark = (name: string) =>
      within(screen.getByTestId('note-composer')).getByRole('button', { name })

    await user.keyboard('5')
    expect(mark('Mistake')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(held[0]).toMatchObject({ text: '', symbols: ['?'], ply: 2 }))
    // One mark to a move: the next replaces it.
    await user.keyboard('6')
    expect(mark('Mistake')).toHaveAttribute('aria-pressed', 'false')
    expect(mark('Blunder')).toHaveAttribute('aria-pressed', 'true')
    // The reader's mark stands in the move list, where the engine's would.
    expect(within(screen.getByTestId('move-list')).getByLabelText(/Blunder/)).toHaveTextContent(
      '??',
    )
    await user.keyboard('6')
    expect(mark('Blunder')).toHaveAttribute('aria-pressed', 'false')
    // Nothing is left on the move, so there is no note.
    await waitFor(() => expect(sent).toEqual(['POST ["?"]', 'PATCH ["??"]', 'DELETE null']))
  })

  it('keeps a symbol beside the six once it is pinned, and a new one of the owner’s own', async () => {
    const user = userEvent.setup()
    let held = { own: [] as unknown[], pinned: ['□'], used: [] }
    const sent: unknown[] = []
    const serve = stubFetch()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).endsWith('/notes/symbols')) return serve(input, init)
        if (init?.method === 'PUT') {
          const change = JSON.parse(String(init.body)) as Partial<typeof held>
          sent.push(change)
          held = { ...held, ...change }
        }
        return json(held)
      }),
    )
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    const row = () =>
      within(screen.getByRole('group', { name: 'Symbols' }))
        .getAllByRole('button')
        .slice(6)
        .map((button) => button.textContent)
    expect(row()).toEqual(['□'])

    await user.click(screen.getByRole('button', { name: 'More symbols' }))
    // One press after the other: the second must not lose the first.
    await user.click(screen.getByRole('button', { name: 'Pin →' }))
    await user.click(screen.getByRole('button', { name: 'Pin ±' }))
    expect(row()).toEqual(['□', '→', '±'])
    await user.click(screen.getByRole('button', { name: 'Unpin □' }))
    await waitFor(() => expect(sent).toHaveLength(3))
    expect(sent.at(-1)).toEqual({ pinned: ['→', '±'] })

    await user.type(screen.getByRole('textbox', { name: 'Symbol' }), '★')
    await user.type(screen.getByRole('textbox', { name: 'What it means' }), 'Again{Enter}')
    await waitFor(() => expect(row()).toEqual(['→', '±', '★']))
    expect(sent.at(-1)).toEqual({
      own: [{ sign: '★', meaning: 'Again' }],
      pinned: ['→', '±', '★'],
    })
  })

  it('writes a note about the position on the board', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    // The board on the position 1…d5 was played from.
    await user.keyboard('{ArrowRight}')

    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    const composer = within(screen.getByTestId('note-composer'))

    await user.type(composer.getByLabelText('Note text'), 'Play c6 here, not d5.')
    await user.type(composer.getByLabelText('Tags'), 'scandinavian{Enter}')
    await user.click(composer.getByRole('button', { name: /Save note/ }))

    await waitFor(() => expect(noteBodies()).toHaveLength(1))
    expect(noteBodies()[0]!.body).toMatchObject({
      text: 'Play c6 here, not d5.',
      tags: ['scandinavian'],
      game_id: 14,
      ply: 1,
      source: 'web',
    })
    // On the game's own line nothing is pinned.
    expect(noteBodies()[0]!.body.line).toBeNull()
    // The composer closes on a save rather than leaving the text sitting there.
    // The composer stays on screen after a save: the note is read where it was written.
    expect(screen.getByTestId('note-composer')).toBeInTheDocument()
  })

  it('saves a half-written note to its position before the wheel moves the board', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    const composer = within(screen.getByTestId('note-composer'))
    await user.type(composer.getByLabelText('Note text'), 'Play c6 here, not d5.')

    // The wheel moves nothing but the board — no click, no focus change — so the composer
    // has to be told it is being left. The note lands on ply 1, where it was typed.
    fireEvent.wheel(screen.getByTestId('board'), { deltaY: 120 })
    expect(screen.getByText('ply 2 / 4')).toBeInTheDocument()

    await waitFor(() => expect(noteBodies()).toHaveLength(1))
    expect(noteBodies()[0]!.body).toMatchObject({ text: 'Play c6 here, not d5.', ply: 1 })
  })

  it('pins the line first when the note is written inside a variation', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    // Walk one move into the run's line 1…c6 2.d4.
    await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: 'c6' }))
    expect(screen.getByText('analysis +1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Annotate' }))
    expect(screen.getByTestId('note-composer')).toHaveTextContent('keeps the line up to here')
    await user.type(screen.getByLabelText('Note text'), 'The Caro is the move.')
    await user.click(screen.getByRole('button', { name: /Save note/ }))

    await waitFor(() => expect(noteBodies()).toHaveLength(1))
    expect(noteBodies()[0]!.body).toMatchObject({
      ply: 2,
      // As far as the move the board stands on, and not what the line goes on with.
      line: { game_id: 14, base_ply: 1, moves: ['c7c6'] },
    })
  })

  it('offers the composer’s tag suggestions from the tags already in use', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.click(screen.getByRole('button', { name: 'Annotate' }))

    // The suggestions are offered to the tag box while it is being used: over a composer
    // this short they would otherwise be sitting on top of the note itself.
    await user.click(screen.getByLabelText('Tags'))
    const suggestions = await screen.findByTestId('tag-suggestions')
    await user.click(within(suggestions).getByRole('button', { name: 'opening' }))
    await user.type(screen.getByLabelText('Note text'), 'Book move.')
    await user.click(screen.getByRole('button', { name: /Save note/ }))

    await waitFor(() => expect(noteBodies()).toHaveLength(1))
    expect(noteBodies()[0]!.body.tags).toEqual(['opening'])
  })

  it('pins a line the session walked, and hands it over to the server', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await user.keyboard('{ArrowRight}')
    await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: 'c6' }))

    await user.click(screen.getByRole('button', { name: 'Pin this line' }))
    await waitFor(() =>
      expect(posted.filter((call) => call.url.endsWith('/lines'))).toHaveLength(1),
    )
    expect(posted.find((call) => call.url.endsWith('/lines'))?.body).toEqual({
      game_id: 14,
      base_ply: 1,
      moves: ['c7c6', 'd2d4'],
    })
  })

  it('draws a line the server holds, and unpins it on request', async () => {
    lineRows = [PINNED]
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')

    // Pinned lines arrive with the game rather than having to be walked again.
    const row = await screen.findByTestId('kept-variation')
    expect(row).toHaveTextContent('1…c62.d4')
    expect(row.dataset.pinned).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Unpin this line' }))
    await waitFor(() =>
      expect(posted.some((call) => call.url.includes('/lines/7'))).toBe(true),
    )
  })

  it('walks into a line the server holds like one of the session’s own', async () => {
    lineRows = [PINNED]
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await screen.findByTestId('kept-variation')

    await user.click(
      within(screen.getByTestId('kept-variation')).getByRole('button', { name: 'd4' }),
    )
    expect(screen.getByText('analysis +2')).toBeInTheDocument()
    // Drawn once, lit, and no longer listed as a line the board has left.
    expect(screen.queryByTestId('kept-variation')).not.toBeInTheDocument()
    expect(screen.getByTestId('move-variation')).toHaveTextContent('1…c62.d4')
  })

  describe('editing a line from the menu on its moves', () => {
    const UCIS = ['c7c6', 'd2d4', 'd7d5', 'b1c3']
    const SANS = ['c6', 'd4', 'd5', 'Nc3']
    const LONG: LineResponse = { ...PINNED, moves: UCIS, sans: SANS }
    const now = '2026-08-02T10:00:00Z'
    const noteOnLine = (ply: number, over: Partial<NoteResponse> = {}) =>
      ({
        id: 12,
        text: 'The point.',
        tags: [],
        game_id: 14,
        line_id: 7,
        ply,
        created_at: now,
        updated_at: now,
        ...over,
      }) as NoteResponse

    /** The game with the engine going on as long as `UCIS` at 1…d5. */
    const longer = (): GameDetail => ({
      ...DETAIL,
      moves: DETAIL.moves.map((entry) =>
        entry.ply === 1
          ? { ...entry, best_lines: [{ multipv: 1, cp: 40, mate: null, pv: UCIS }] }
          : entry,
      ),
    })
    const line = () => screen.getByTestId(/^(kept|move)-variation$/)
    // A sign on the move is part of its button's name.
    const at = (san: string) =>
      within(line()).getByRole('button', { name: new RegExp(`^${san}`) })
    const menu = async (user: ReturnType<typeof userEvent.setup>, san: string, name: string) => {
      await user.pointer({ target: at(san), keys: '[MouseRight]' })
      await user.click(screen.getByRole('menuitem', { name }))
    }
    const lineCalls = () => posted.filter((call) => /\/lines(\/\d+)?$/.test(call.url))
    async function begin(entry = '/games/14') {
      vi.stubGlobal('fetch', stubFetch({ '/games/14': longer() }))
      const user = userEvent.setup()
      renderPage(entry)
      await screen.findByText('Scandinavian Defense')
      return user
    }
    /** Walk the engine's line up to `san`; it is longer than that. */
    async function walk(san: string) {
      const user = await begin()
      await user.keyboard('{ArrowRight}')
      await user.click(within(screen.getByTestId('maia-panel')).getByRole('button', { name: san }))
      return user
    }

    it('pins up to the move, and the rest is still there to be walked', async () => {
      const user = await walk('Nc3')
      await user.click(screen.getByRole('button', { name: /Back to game/ }))
      lineRows = [PINNED]
      await menu(user, 'd4', 'Pin up to here')
      await waitFor(() => expect(lineCalls()).toHaveLength(1))
      expect(lineCalls()[0]!.body).toEqual({ game_id: 14, base_ply: 1, moves: ['c7c6', 'd2d4'] })
      await waitFor(() => expect(line().dataset.pinned).toBe('true'))
      expect(line()).toHaveTextContent('1…c62.d4d53.Nc3')
      await user.click(at('Nc3'))
      expect(screen.getByText('analysis +4')).toBeInTheDocument()
      // Pinned that far already: nothing left to do there.
      await user.pointer({ target: at('d4'), keys: '[MouseRight]' })
      expect(screen.getByRole('menuitem', { name: 'Pin up to here' })).toBeDisabled()
    })

    it('says why where a pin was refused', async () => {
      const user = await walk('c6')
      refusePost = { status: 500, body: { error: 'internal', detail: 'the disk is full' } }
      await menu(user, 'd4', 'Pin up to here')
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Line not pinned: the disk is full'),
      )
      expect(line()).toHaveTextContent('1…c62.d4d53.Nc3')
    })

    it('cuts a walked line without asking the server, and brings the board back to its end', async () => {
      const user = await walk('Nc3')
      expect(screen.getByText('analysis +4')).toBeInTheDocument()
      await menu(user, 'd4', 'Remove moves after this')
      expect(screen.getByText('analysis +2')).toBeInTheDocument()
      expect(line()).toHaveTextContent('1…c62.d4')
      expect(line()).not.toHaveTextContent('Nc3')
      // Stepped out of and back into, it is still that short.
      await user.click(screen.getByRole('button', { name: /Back to game/ }))
      expect(line()).toHaveTextContent('1…c62.d4')
      expect(line()).not.toHaveTextContent('Nc3')
      expect(screen.queryByTestId('better-line')).not.toBeInTheDocument()
      expect(lineCalls()).toEqual([])
    })

    it('does not move a board that stands before the cut', async () => {
      const user = await walk('c6')
      await menu(user, 'd4', 'Remove moves after this')
      expect(screen.getByText('analysis +1')).toBeInTheDocument()
      expect(line()).not.toHaveTextContent('Nc3')
    })

    it('cuts a line that is pinned, walked further and on the board in all three places', async () => {
      lineRows = [{ ...PINNED, moves: UCIS.slice(0, 3), sans: SANS.slice(0, 3) }]
      const user = await walk('Nc3')
      // Out and in again, so that the session has its own copy of it as well.
      await user.click(screen.getByRole('button', { name: /Back to game/ }))
      await user.click(at('Nc3'))

      // Past the pin, only the walk is cut.
      await menu(user, 'd5', 'Remove moves after this')
      expect(line()).toHaveTextContent('1…c62.d4d5')
      expect(line()).not.toHaveTextContent('Nc3')
      expect(lineCalls()).toEqual([])

      await menu(user, 'c6', 'Remove moves after this')
      await waitFor(() => expect(lineCalls()).toHaveLength(1))
      expect(lineCalls()[0]).toMatchObject({ body: { length: 1 } })
      expect(lineCalls()[0]!.url).toContain('/lines/7')
      await waitFor(() => expect(line()).not.toHaveTextContent('d4'))
      expect(screen.getByText('analysis +1')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /Back to game/ }))
      expect(line()).toHaveTextContent('1…c6')
      expect(line()).not.toHaveTextContent('d4')
      expect(line().dataset.pinned).toBe('true')
    })

    it('changes nothing where the server refuses', async () => {
      lineRows = [LONG]
      const user = await begin('/games/14?line=7')
      await screen.findByText('analysis +4')
      refusePost = { status: 500, body: { error: 'internal', detail: 'the disk is full' } }
      await menu(user, 'c6', 'Remove moves after this')
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Moves not removed: the disk is full'),
      )
      expect(screen.getByText('analysis +4')).toBeInTheDocument()
      expect(line()).toHaveTextContent('1…c62.d4d53.Nc3')
    })

    it('asks first where a removed move has something written on it', async () => {
      lineRows = [{ ...LONG, notes: [noteOnLine(4, { text: '', symbols: ['!'] })] }]
      const user = await begin('/games/14?line=7')
      await screen.findByText('analysis +4')
      // The note is on 2…d5, which stays.
      await menu(user, 'd5', 'Remove moves after this')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await waitFor(() => expect(lineCalls()).toHaveLength(1))
      await waitFor(() => expect(line()).not.toHaveTextContent('Nc3'))

      await menu(user, 'd4', 'Remove moves after this')
      const dialog = () => screen.getByRole('dialog', { name: 'Remove the moves after 2.d4?' })
      expect(dialog()).toHaveTextContent('kept as notes on the game, and symbols are lost')
      // Escape closes the dialog and leaves the board in the line.
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByText('analysis +3')).toBeInTheDocument()
      expect(lineCalls()).toHaveLength(1)

      await menu(user, 'd4', 'Remove moves after this')
      await user.click(within(dialog()).getByRole('button', { name: 'Remove' }))
      await waitFor(() => expect(lineCalls()).toHaveLength(2))
      expect(lineCalls()[1]!.body).toEqual({ length: 2 })
      await waitFor(() => expect(screen.getByText('analysis +2')).toBeInTheDocument())
    })

    it('removes a whole line and takes the board out of it', async () => {
      const user = await walk('d4')
      await menu(user, 'c6', 'Remove line')
      expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
      expect(screen.queryByTestId('move-variation')).not.toBeInTheDocument()
      expect(screen.queryByTestId('kept-variation')).not.toBeInTheDocument()
      expect(lineCalls()).toEqual([])
    })

    it('unpins a pinned line on removing it', async () => {
      lineRows = [LONG]
      const user = await begin()
      await screen.findByTestId('kept-variation')
      await user.pointer({ target: at('d4'), keys: '[MouseRight]' })
      lineRows = []
      await user.click(screen.getByRole('menuitem', { name: 'Remove line' }))
      await waitFor(() => expect(screen.queryByTestId('kept-variation')).not.toBeInTheDocument())
      expect(lineCalls()).toEqual([{ url: expect.stringContaining('/lines/7'), body: null }])
    })

    it('leaves the line beside it alone, and can still walk that one', async () => {
      lineRows = [
        LONG,
        { ...PINNED, id: 8, moves: ['c7c6', 'g1f3'], sans: ['c6', 'Nf3'] },
      ]
      const user = await begin('/games/14?line=7')
      await screen.findByText('analysis +4')
      // Taken over by the other line, as the server does with what is only the start of one.
      const serve = stubFetch({ '/games/14': longer() })
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          if (init?.method !== 'PATCH') return serve(input, init)
          lineRows = lineRows.slice(1)
          return json(lineRows[0])
        }),
      )
      const own = screen.getByTestId('move-variation')
      await user.pointer({
        target: within(own).getByRole('button', { name: 'c6' }),
        keys: '[MouseRight]',
      })
      await user.click(screen.getByRole('menuitem', { name: 'Remove moves after this' }))
      await screen.findByText('analysis +1')
      expect(line()).toHaveTextContent('1…c62.Nf3')
      await user.click(at('Nf3'))
      expect(screen.getByText('analysis +2')).toBeInTheDocument()
    })

    it('keeps the page’s keys out of the open menu', async () => {
      const user = await walk('d4')
      await user.pointer({ target: at('d4'), keys: '[MouseRight]' })
      await user.keyboard('{ArrowDown}{ArrowLeft}f')
      expect(screen.getByText('analysis +2')).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(screen.getByText('analysis +2')).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    })

    it('has no menu while a practice game is played', async () => {
      const user = await walk('d4')
      await user.keyboard('p')
      const dialog = await screen.findByRole('dialog', { name: 'Practise from here' })
      await user.click(within(dialog).getByRole('button', { name: 'Play' }))
      await screen.findByTestId('practice-bar')
      expect(fireEvent.contextMenu(within(screen.getByTestId('move-variation')).getByRole('button', { name: 'c6' }))).toBe(true)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })

    it('keeps the moves after a noted one in the session', async () => {
      const user = await walk('d4')
      await user.click(screen.getByRole('button', { name: /Back to game/ }))
      await user.click(at('d4'))
      await user.click(screen.getByRole('button', { name: 'Annotate' }))
      await user.type(screen.getByLabelText('Note text'), 'The point.')
      lineRows = [{ ...PINNED, notes: [noteOnLine(3)] }]
      await user.click(screen.getByRole('button', { name: /Save note/ }))
      await waitFor(() => expect(noteBodies()).toHaveLength(1))
      expect(noteBodies()[0]!.body).toMatchObject({
        ply: 3,
        line: { game_id: 14, base_ply: 1, moves: ['c7c6', 'd2d4'] },
      })
      await waitFor(() => expect(line().dataset.pinned).toBe('true'))
      expect(line()).toHaveTextContent('1…c62.d4d53.Nc3')
      await user.click(screen.getByRole('button', { name: /Back to game/ }))
      expect(line()).toHaveTextContent('1…c62.d4d53.Nc3')
      // And from the note in the Notes tab the line goes on into them too.
      await user.click(notesTab())
      await user.click(within(screen.getByTestId('game-notes')).getByText('The point.'))
      expect(screen.getByText('analysis +2')).toBeInTheDocument()
      await user.click(at('Nc3'))
      expect(screen.getByText('analysis +4')).toBeInTheDocument()
    })

    it('finds the note on a shared move from a line that leaves the pinned one after it', async () => {
      lineRows = [{ ...LONG, notes: [noteOnLine(2)] }]
      const user = await begin('/games/14?line=7&ply=2')
      await screen.findByText('analysis +1')
      await user.keyboard('m')
      await user.type(screen.getByRole('textbox', { name: 'Type a move' }), 'Nf3')
      expect(await screen.findByText('analysis +2')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Annotate' }))
      expect(screen.getByLabelText('Note text')).toHaveValue('')
      fireEvent.wheel(screen.getByTestId('board'), { deltaY: -120 })
      await waitFor(() => expect(screen.getByLabelText('Note text')).toHaveValue('The point.'))
    })
  })

  it('marks the line move a pinned note hangs off, and lists it after the game’s own', async () => {
    lineRows = [
      {
        ...PINNED,
        notes: [
          {
            id: 12,
            text: 'This is the whole point of the Caro.',
            tags: [],
            game_id: 14,
            line_id: 7,
            ply: 2,
            created_at: '2026-08-02T10:00:00Z',
            updated_at: '2026-08-02T10:00:00Z',
          },
        ],
      },
    ]
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    const row = await screen.findByTestId('kept-variation')

    // Count 2 is one move into a line off ply 1, so it is 1…c6 that carries the mark.
    expect(within(row).getByRole('button', { name: 'c6' }).title).toBe('This is the whole point of the Caro.')
    expect(within(row).getByRole('button', { name: 'd4' })).not.toHaveAttribute('title')

    await user.click(notesTab())
    const list = within(screen.getByTestId('game-notes'))
    // The row labels itself with the move inside the line — 1…c6, not the game's 1…d5 —
    // and says which of the two kinds of `1…` that is.
    expect(list.getByTitle('On a pinned variation')).toHaveTextContent('1…c6')
    expect(
      list.getByTitle('About this position'),
    ).toHaveTextContent('1.e4')
    // The game's own note leads; the variation's is the aside under it.
    const bodies = screen.getByTestId('game-notes').textContent ?? ''
    expect(bodies.indexOf('Scandinavian invites')).toBeLessThan(
      bodies.indexOf('whole point of the Caro'),
    )
  })

  it('walks into the line a note pinned when that note is clicked', async () => {
    lineRows = [
      {
        ...PINNED,
        notes: [
          {
            id: 12,
            text: 'This is the whole point of the Caro.',
            tags: [],
            game_id: 14,
            line_id: 7,
            ply: 3,
            created_at: '2026-08-02T10:00:00Z',
            updated_at: '2026-08-02T10:00:00Z',
          },
        ],
      },
    ]
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Scandinavian Defense')
    await screen.findByTestId('kept-variation')
    await user.click(notesTab())

    await user.click(screen.getByText('This is the whole point of the Caro.'))
    // Count 3 off a line based at ply 1 is two moves in.
    expect(screen.getByText('analysis +2')).toBeInTheDocument()
  })

  it('opens on the ply a link named', async () => {
    renderPage('/games/14?ply=3')
    await screen.findByText('Scandinavian Defense')
    expect(screen.getByText('ply 3 / 4')).toBeInTheDocument()
  })

  it('opens inside the line a link named, at the position it named', async () => {
    lineRows = [PINNED]
    renderPage('/games/14?ply=2&line=7')
    await screen.findByText('Scandinavian Defense')
    await waitFor(() => expect(screen.getByText('analysis +1')).toBeInTheDocument())
    expect(screen.getByTestId('move-variation')).toHaveTextContent('1…c62.d4')
  })

  it('falls back to the ply where the line a link named is no longer pinned', async () => {
    renderPage('/games/14?ply=2&line=7')
    await screen.findByText('Scandinavian Defense')
    await waitFor(() => expect(screen.getByText('ply 2 / 4')).toBeInTheDocument())
  })
})

/**
 * Arriving by a copied link to a note (`&note=`). The board goes where the link says, as for
 * any link; what is tested here is that the composer then stands on *that* note, that it is
 * shown rather than opened, and that nothing pulls a reader who has already moved on.
 */
describe('GamePage reached by a link to a note', () => {
  const own = (id: number, text: string, over: Record<string, unknown> = {}) =>
    ({
      id,
      text,
      tags: [],
      scope: 'game',
      source: 'web',
      created_at: `2026-08-${String(id).padStart(2, '0')}T10:00:00Z`,
      updated_at: `2026-08-${String(id).padStart(2, '0')}T10:00:00Z`,
      ...over,
    }) as NoteResponse
  /** Two on one position, of which the newest is the one the box picks by itself. */
  const OLDER = own(10, 'The queen comes out too early.', { ply: 4 })
  const NEWER = own(11, 'Develop with tempo here.', { ply: 4 })
  const WHOLE = own(12, 'Played this on two hours of sleep.')
  const ON_LINE = own(13, 'This is the whole point of the Caro.', { ply: 2, line_id: 7 })
  const WITH_NOTES = {
    ...DETAIL,
    notes: [...DETAIL.notes!, OLDER, NEWER, WHOLE, { ...ON_LINE, scope: 'line' }],
  } as GameDetail
  const PINNED: LineResponse = {
    id: 7,
    game_id: 14,
    base_ply: 1,
    moves: ['c7c6', 'd2d4'],
    sans: ['c6', 'd4'],
    notes: [ON_LINE],
    created_at: '2026-08-01T09:00:00Z',
    updated_at: '2026-08-01T09:00:00Z',
  }

  const text = () => screen.getByLabelText('Note text')
  const loaded = () => screen.findByText('Scandinavian Defense')

  /** The answer to one request held back until `arrive`, everything else as usual. */
  function hold(path: string, overrides: Record<string, unknown>) {
    const usual = stubFetch(overrides)
    let arrive = () => {}
    const held = new Promise<void>((resolve) => (arrive = resolve))
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).split('?')[0]!.endsWith(path)) await held
        return usual(input, init)
      }),
    )
    return () => act(async () => arrive())
  }

  it('stands on the note named, not on the newest of its position, and does not open it', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/games/14': WITH_NOTES }))
    renderPage('/games/14?ply=4&note=10')
    await loaded()

    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
    await waitFor(() => expect(text()).toHaveValue(OLDER.text))
    expect(text()).not.toHaveFocus()
  })

  it('stands on the note of a variation, inside it', async () => {
    lineRows = [PINNED]
    vi.stubGlobal('fetch', stubFetch({ '/games/14': WITH_NOTES }))
    renderPage('/games/14?ply=2&line=7&note=13')
    await loaded()

    await waitFor(() => expect(screen.getByText('analysis +1')).toBeInTheDocument())
    await waitFor(() => expect(text()).toHaveValue(ON_LINE.text))
  })

  it('points the box at the game for a note on the game entire, until the board moves', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', stubFetch({ '/games/14': WITH_NOTES }))
    renderPage('/games/14?note=12')
    await loaded()

    await waitFor(() => expect(text()).toHaveValue(WHOLE.text))
    expect(text()).not.toHaveFocus()
    // Read once: the first step is about the board again.
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
    expect(text()).toHaveValue('')
  })

  it('does not let its own seek undo that, should the link name a move as well', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/games/14': WITH_NOTES }))
    renderPage('/games/14?ply=4&note=12')
    await loaded()

    await waitFor(() => expect(text()).toHaveValue(WHOLE.text))
    expect(screen.getByText('ply 4 / 4')).toBeInTheDocument()
  })

  it.each([
    ['nobody wrote', 999],
    ['belongs to another game', 4],
  ])('ignores a note that %s, and still opens on the move', async (_which, id) => {
    vi.stubGlobal('fetch', stubFetch({ '/games/14': WITH_NOTES }))
    renderPage(`/games/14?ply=1&note=${id}`)
    await loaded()

    await waitFor(() => expect(screen.getByText('ply 1 / 4')).toBeInTheDocument())
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
  })

  it('waits for a note the cached game does not have yet', async () => {
    const arrive = hold('/games/14', { '/games/14': WITH_NOTES })
    renderPage('/games/14?note=12', DETAIL)
    await loaded()
    expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()

    await arrive()
    await waitFor(() => expect(text()).toHaveValue(WHOLE.text))
  })

  it.each([
    ['moved the board', '{ArrowRight}{ArrowLeft}', false],
    ['gone to the composer', 'n', true],
  ])('leaves a reader alone who has %s before the note came', async (_what, keys, box) => {
    const user = userEvent.setup()
    const arrive = hold('/games/14', { '/games/14': WITH_NOTES })
    renderPage('/games/14?note=12', DETAIL)
    await loaded()
    await user.keyboard(keys)

    await arrive()
    // The notes are in — the tab lists it — and the box has not turned to it.
    await screen.findByText(WHOLE.text)
    if (box) expect(text()).toHaveValue('')
    else expect(screen.queryByTestId('note-composer')).not.toBeInTheDocument()
  })

  it('does not pull a reader into a variation that arrives after they have moved', async () => {
    const user = userEvent.setup()
    lineRows = [PINNED]
    const arrive = hold('/games/14/lines', { '/games/14': WITH_NOTES })
    renderPage('/games/14?ply=2&line=7&note=13')
    await loaded()
    await user.keyboard('{ArrowRight}')

    await arrive()
    await screen.findByTestId('kept-variation')
    expect(screen.getByText('ply 1 / 4')).toBeInTheDocument()
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === MOBILE_QUERY,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
      vi.stubGlobal('fetch', stubFetch({ '/games/14': WITH_NOTES }))
    })
    const panel = (name: RegExp) =>
      within(screen.getByRole('tablist', { name: 'Game panels' })).getByRole('tab', { name })

    it.each([
      ['on a move', '/games/14?ply=4&note=10', OLDER.text],
      ['on the game entire', '/games/14?note=12', WHOLE.text],
    ])('opens the box on a note %s, without the keyboard', async (_what, link, words) => {
      renderPage(link)
      await waitFor(() => expect(text()).toHaveValue(words))
      expect(text()).not.toHaveFocus()
    })

    it('stays on the moves for a note that is not there', async () => {
      renderPage('/games/14?ply=4&note=999')
      await screen.findByRole('tab', { name: 'Moves' })
      // Long enough for the lines to have answered too, which is when it is given up.
      await waitFor(() =>
        expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/lines'))).toBe(true),
      )
      expect(panel(/^Moves/)).toHaveAttribute('aria-selected', 'true')
    })
  })

  describe('collapsible desktop panes', () => {
    beforeEach(() => {
      window.localStorage.removeItem(COLLAPSED_PANES_KEY)
      resetCollapsedPanes()
    })

    afterEach(() => {
      window.localStorage.removeItem(COLLAPSED_PANES_KEY)
      resetCollapsedPanes()
    })

    it('folds and unfolds the engine band, notes track, and evaluation graph', async () => {
      const user = userEvent.setup()
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')

      await user.click(screen.getByRole('button', { name: 'Collapse engine band' }))
      expect(screen.getByTestId('maia-panel-collapsed')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Expand engine band' }))
      expect(screen.getByTestId('maia-panel')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Collapse notes & book' }))
      expect(screen.getByTestId('notes-track-collapsed')).toBeInTheDocument()
      expect(screen.getByTestId('moves-column').style.gridTemplateColumns).toBe(
        'minmax(0,1fr) 2rem',
      )
      await user.click(screen.getByRole('button', { name: 'Expand notes & book' }))
      expect(screen.queryByTestId('notes-track-collapsed')).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /^Collapse evaluation/ }))
      expect(screen.getByTestId('eval-graph-collapsed')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Expand evaluation/ }))
      expect(screen.queryByTestId('eval-graph-collapsed')).not.toBeInTheDocument()
    })

    it('gives the notes the width of the folded moves, and keeps one of the two open', async () => {
      const user = userEvent.setup()
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      const tracks = () => screen.getByTestId('moves-column').style.gridTemplateColumns

      await user.click(screen.getByRole('button', { name: 'Collapse moves' }))
      expect(screen.getByTestId('moves-collapsed')).toBeInTheDocument()
      expect(screen.queryByTestId('moves-cell')).not.toBeInTheDocument()
      expect(tracks()).toBe('2rem minmax(0,1fr)')

      await user.click(screen.getByRole('button', { name: 'Collapse notes & book' }))
      expect(screen.getByTestId('moves-cell')).toBeInTheDocument()
      expect(tracks()).toBe('minmax(0,1fr) 2rem')
    })

    it('folds and unfolds by the key of the tab in it', async () => {
      const user = userEvent.setup()
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      // From the notes to the book first, and only then away.
      const book = () => screen.getByRole('tab', { name: /^Book/ })
      await user.keyboard('b')
      expect(book()).toHaveAttribute('aria-selected', 'true')
      await user.keyboard('b')
      expect(screen.getByTestId('notes-track-collapsed')).toHaveTextContent('Notes & book')
      await user.keyboard('b')
      expect(book()).toHaveAttribute('aria-selected', 'true')

      await user.keyboard('v')
      expect(screen.getByTestId('eval-graph-collapsed')).toBeInTheDocument()
      await user.keyboard('v')
      expect(screen.getByRole('tab', { name: 'Evaluation' })).toBeInTheDocument()
    })

    it('leaves the notes as a tab where one pane is across, folded or not', async () => {
      window.localStorage.setItem(
        COLLAPSED_PANES_KEY,
        JSON.stringify({ engine: true, notes: true, evalGraph: true }),
      )
      resetCollapsedPanes()
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        return new DOMRect(0, 0, this.dataset.testid === 'moves-column' ? 384 : 0, 0)
      })
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      expect(screen.getByRole('tab', { name: /^Notes/ })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Collapse notes & book' })).not.toBeInTheDocument()
      // The two that have a row of their own stay folded.
      expect(screen.getByTestId('maia-panel-collapsed')).toBeInTheDocument()
      expect(screen.getByTestId('eval-graph-collapsed')).toBeInTheDocument()
      vi.restoreAllMocks()
    })

    it('copies the PGN with c while the moves are folded away', async () => {
      const user = userEvent.setup()
      const copied: string[] = []
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: (text: string) => (copied.push(text), Promise.resolve()) },
      })
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      await user.click(screen.getByRole('button', { name: 'Collapse moves' }))
      expect(screen.queryByRole('button', { name: 'Copy PGN' })).not.toBeInTheDocument()

      await user.keyboard('c')
      await waitFor(() => expect(copied).toHaveLength(1))
    })

    it('unfolds the engine band with l rather than switching the levels unseen', async () => {
      const user = userEvent.setup()
      setMaiaCompare(false)
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      await user.click(screen.getByRole('button', { name: 'Collapse engine band' }))

      await user.keyboard('l')
      expect(screen.getByLabelText('Maia level')).toHaveValue('compare')
      await user.keyboard('l')
      expect(screen.getByTestId('maia-panel')).not.toHaveTextContent('All levels')
    })

    it('keeps the note box in sight when the window is turned upright', async () => {
      const user = userEvent.setup()
      let upright = false
      const turned = new Set<(event: { matches: boolean }) => void>()
      vi.stubGlobal('matchMedia', (query: string) => ({
        get matches() {
          return upright && query === STACKED_QUERY
        },
        media: query,
        addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => turned.add(listener),
        removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => turned.delete(listener),
      }))
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      await user.click(screen.getByRole('button', { name: 'Annotate' }))
      expect(screen.getByTestId('note-composer')).toBeInTheDocument()

      upright = true
      act(() => turned.forEach((listener) => listener({ matches: false })))
      expect(screen.getByRole('tab', { name: /^Notes/ })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByTestId('note-composer')).toBeInTheDocument()
    })

    it('opens the tab of the key where one strip has them all, and leaves the folds alone', async () => {
      const user = userEvent.setup()
      setMaiaCompare(false)
      window.localStorage.setItem(COLLAPSED_PANES_KEY, JSON.stringify({ evalGraph: true }))
      resetCollapsedPanes()
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === STACKED_QUERY,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
      renderPage('/games/14')
      await screen.findByText('Scandinavian Defense')
      const tab = (name: string) => screen.getByRole('tab', { name })
      expect(tab('Moves')).toHaveAttribute('aria-selected', 'true')

      await user.keyboard('v')
      expect(tab('Eval')).toHaveAttribute('aria-selected', 'true')
      expect(JSON.parse(window.localStorage.getItem(COLLAPSED_PANES_KEY)!)).toMatchObject({
        evalGraph: true,
      })

      await user.keyboard('l')
      expect(tab('Maia')).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByLabelText('Maia level')).toHaveValue('compare')
      setMaiaCompare(false)
    })
  })
})
