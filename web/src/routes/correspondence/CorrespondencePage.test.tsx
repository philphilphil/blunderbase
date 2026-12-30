import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type { CorrespondenceGameSummary } from '@/lib/api/types'
import { ChromeActions } from '@/test/chrome'

import { CorrespondencePage } from './CorrespondencePage'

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

function game(patch: Partial<CorrespondenceGameSummary> = {}): CorrespondenceGameSummary {
  return {
    game_id: 1,
    white: 'Baum',
    black: 'Kowalski, Marek',
    owner_color: 'white',
    source: 'iccf',
    source_id: '1258402',
    event: 'WS/M/168',
    result: '*',
    state: 'ongoing',
    finished: false,
    ply_count: 32,
    move_number: 17,
    to_move: 'white',
    your_move: true,
    moves_uci: [],
    moves_san: [],
    last_move_san: 'Nf6',
    start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    reply_due: '2026-09-14T12:00:00+00:00',
    days_left: 3,
    created_at: '2026-06-03T10:00:00+00:00',
    updated_at: '2026-09-08T10:00:00+00:00',
    ...patch,
  }
}

const LIST = {
  games: [
    game({
      game_id: 1,
      black: 'Kowalski, Marek',
      your_move: true,
      searches: [
        {
          id: 7,
          node_id: 4,
          game_id: 1,
          engine_id: 1,
          engine_name: 'Stockfish 17',
          kind: 'search',
          status: 'running',
          warm: false,
          multipv: 3,
          snapshot: { search_id: 7, seq: 12, depth: 51, nodes: 7_200_000_000, lines: [] },
        },
      ],
    }),
    game({
      game_id: 2,
      black: 'Jansen, Dirk',
      your_move: false,
      days_left: null,
      searches: [
        {
          id: 21,
          node_id: 9,
          game_id: 2,
          engine_id: 9,
          engine_name: 'Stockfish 17 (big)',
          kind: 'task',
          status: 'running',
          limit_nodes: 40_000_000,
        },
      ],
    }),
    game({
      game_id: 3,
      black: 'Haugen, Sven',
      your_move: false,
      finished: true,
      state: 'finished',
      result: '1/2-1/2',
    }),
  ],
  counts: { ongoing: 2, finished: 1, your_move: 1 },
}

const STATUS = {
  slots: 2,
  in_use: 1,
  queued: 0,
  paused: 1,
  tasks: { queued: 5, running: 1 },
  parked: [
    { search_id: 8, node_id: 4, engine_id: 1, engine_name: 'Stockfish 17', hash_mb: 8192 },
  ],
  hosts: [
    { runner_id: null, host: 'this host', slots: 2, in_use: 1, parked: 1 },
    { runner_id: 3, host: 'studio', slots: 2, in_use: 1, parked: 0 },
  ],
  engines: [{ engine_id: 1, name: 'Stockfish 17', version: '17', default: true }],
}

const SEARCHES = {
  searches: [
    {
      id: 7,
      node_id: 4,
      game_id: 1,
      engine_id: 1,
      engine_name: 'Stockfish 17',
      kind: 'search',
      status: 'running',
      warm: false,
      multipv: 3,
      started_at: '2026-09-09T10:00:00+00:00',
      snapshot: {
        search_id: 7,
        seq: 12,
        depth: 51,
        nodes: 7_200_000_000,
        lines: [{ multipv: 1, cp: 34, pv: ['e7e6'] }],
      },
    },
    {
      id: 8,
      node_id: 9,
      game_id: 2,
      engine_id: 1,
      engine_name: 'Stockfish 17',
      kind: 'search',
      status: 'paused',
      warm: true,
      multipv: 3,
    },
    {
      id: 21,
      node_id: 9,
      game_id: 2,
      engine_id: 9,
      engine_name: 'Stockfish 17 (big)',
      kind: 'task',
      status: 'running',
      limit_nodes: 40_000_000,
    },
  ],
}

/** Where each engine lives — engine 9 is the runner's, which is where its tasks run. */
const RUNNERS = {
  local: {
    name: 'this host',
    busy: 0,
    streams: 0,
    workers: true,
    queued: 0,
    running: 0,
    engines: [{ id: 1, name: 'Stockfish 17', kind: 'uci', enabled: true, streams: true }],
  },
  runners: [
    {
      id: 3,
      name: 'studio',
      slots: 2,
      connected: true,
      busy: 1,
      streams: 0,
      free_slots: 1,
      queued_eligible: 0,
      engines: [{ id: 9, name: 'Stockfish 17 (big)', kind: 'uci', enabled: true, streams: false }],
    },
  ],
  queue: { queued: 0, running: 0 },
}

let posted: { path: string; body: unknown }[]
/** What `/correspondence/searches` answers with. */
let searches: { searches: unknown[] }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  posted = []
  searches = SEARCHES
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      const method = init?.method ?? 'GET'
      if (method !== 'GET') {
        // Pause searches and Resume searches are bodyless posts; everything else carries JSON.
        posted.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null })
        if (path.includes('/correspondence/searches')) return json({ searches: [] })
        return json({ game: game({ game_id: 42 }), tree: null, searches: [] }, 201)
      }
      if (path.includes('/runners/status')) return json(RUNNERS)
      if (path.includes('/correspondence/status')) return json(STATUS)
      if (path.includes('/correspondence/searches')) return json(searches)
      if (path.includes('/correspondence/games')) return json(LIST)
      return json({})
    }),
  )
})

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter>
        <CorrespondencePage />
        <ChromeActions />
      </MemoryRouter>
    </Providers>,
  )
}

describe('the correspondence list', () => {
  it('files each game under the heading it belongs to', async () => {
    draw()
    expect(await screen.findByText('Kowalski, Marek')).toBeInTheDocument()

    const yours = screen.getByRole('heading', { name: 'Your move' }).closest('section')
    const waiting = screen
      .getByRole('heading', { name: 'Waiting for the opponent' })
      .closest('section')
    const finished = screen.getByRole('heading', { name: 'Finished' }).closest('section')

    expect(within(yours as HTMLElement).getByText('Kowalski, Marek')).toBeInTheDocument()
    expect(within(waiting as HTMLElement).getByText('Jansen, Dirk')).toBeInTheDocument()
    expect(within(finished as HTMLElement).getByText('Haugen, Sven')).toBeInTheDocument()
  })

  it('sends a finished game to the library rather than to a second reader', async () => {
    draw()
    expect(await screen.findByText('Haugen, Sven')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open in Games/ })).toHaveAttribute('href', '/games/3')
  })

  it('reads the capacity strip off the status: slots, parked memory and the other host', async () => {
    draw()
    const strip = await screen.findByTestId('correspondence-capacity')
    await waitFor(() => expect(strip).toHaveTextContent('1 of 2'))
    // 8192 MB is read as GB, because nobody thinks about a hash in megabytes.
    expect(strip).toHaveTextContent('1 paused engine keeps 8 GB')
    expect(strip).toHaveTextContent('studio')
    // The local host is the sentence, not a row: repeating it would say the same thing twice.
    expect(strip).not.toHaveTextContent('this host')
  })

  it('lists every engine on every game under Running now, paused ones with their memory', async () => {
    draw()
    const running = await screen.findByTestId('correspondence-running')
    const live = within(running).getByTestId('running-search-7')
    expect(live).toHaveTextContent('Stockfish 17')
    expect(live).toHaveTextContent('depth 51')
    expect(live).toHaveTextContent('+0.34')
    await waitFor(() =>
      expect(within(running).getByTestId('running-search-8')).toHaveTextContent(
        'paused · keeps 8 GB',
      ),
    )
  })

  it('prints a running search as White’s and names the position it is on', async () => {
    // Black to move after 8.Bd3: the engine's −25 is Black's, so White is better by 0.25,
    // which is what the game's own row and the tree say about the same position.
    const base = { game_id: 1, engine_id: 1, kind: 'search', status: 'running', multipv: 3 }
    const snapshot = (id: number, cp: number) => ({
      search_id: id,
      seq: 1,
      depth: 26,
      lines: [{ multipv: 1, cp, pv: ['a7a6'] }],
    })
    searches = {
      searches: [
        { ...base, id: 31, node_id: 5, san: 'Bd3', turn: 'black', snapshot: snapshot(31, -25) },
        { ...base, id: 32, node_id: 6, san: 'Nbd7', turn: 'white', snapshot: snapshot(32, 38) },
        { ...base, id: 33, node_id: 1, san: null, turn: 'white', snapshot: snapshot(33, 20) },
      ],
    }
    draw()
    const black = await screen.findByTestId('running-search-31')
    expect(black).toHaveTextContent('after Bd3+0.25')
    expect(screen.getByTestId('running-search-32')).toHaveTextContent('after Nbd7+0.38')
    expect(screen.getByTestId('running-search-33')).toHaveTextContent('starting position+0.20')
  })

  it('offers Pause searches while anything is running, and asks the server for it', async () => {
    draw()
    const pause = await screen.findByRole('button', { name: 'Pause searches' })
    // Enabled only once the search list has landed — with nothing running there is nothing
    // to pause, and the button says so by staying off.
    await waitFor(() => expect(pause).toBeEnabled())
    await userEvent.click(pause)
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/searches/pause-all')
  })

  it('names the dialogs its bar opens, and says what Pause searches does', async () => {
    draw()
    // "…" on a command that opens a dialog: the bar says which of its buttons ask first.
    expect(await screen.findByRole('button', { name: 'New game…' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Import PGN…' })).toBeEnabled()
    const pause = screen.getByRole('button', { name: 'Pause searches' })
    await waitFor(() => expect(pause).toBeEnabled())
    expect(pause).toHaveAttribute('title', expect.stringMatching(/Quick looks go on/))
    // Beside the slots it frees, not in the bar with the analysis queue's own Pause.
    expect(screen.getByTestId('titlebar')).not.toContainElement(pause)
    expect(screen.getByTestId('correspondence-capacity').parentElement).toContainElement(pause)
  })

  it('puts an engine chip with its depth on the row that is being searched', async () => {
    draw()
    await screen.findByText('Kowalski, Marek')
    const chip = await screen.findByTestId('engine-chip-7')
    expect(chip).toHaveTextContent('Stockfish 17')
    expect(chip).toHaveTextContent('d51')
  })

  it('counts the tasks in the strip, apart from the slots they do not hold', async () => {
    draw()
    const tasks = await screen.findByTestId('correspondence-tasks')
    expect(tasks).toHaveTextContent('6 quick looks')
    expect(tasks).toHaveTextContent('1 being worked on')
  })

  it('shows a running task under Running now, on the machine its engine lives on', async () => {
    draw()
    const running = await screen.findByTestId('correspondence-running')
    const card = within(running).getByTestId('running-search-21')
    expect(card).toHaveTextContent('quick look')
    expect(card).toHaveTextContent('being worked on')
    // A task sends no snapshots, so what it can say about its size is the budget it was
    // queued with — and the host is where its engine is, which is a runner here.
    expect(card).toHaveTextContent('up to 40M nodes')
    await waitFor(() => expect(card).toHaveTextContent('studio'))
  })

  it('marks a task on the game row with the tree’s own queue mark', async () => {
    draw()
    // Twice on the page now: the row itself, and the card for the task running on it.
    await screen.findAllByText('Jansen, Dirk')
    const chip = await screen.findByTestId('engine-chip-21')
    expect(chip).toHaveTextContent('◌')
    expect(chip).toHaveTextContent('Stockfish 17 (big)')
  })
})

describe('the New game dialog', () => {
  it('will not create a game until it knows which side you are', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /New game/ }))
    await userEvent.type(screen.getByLabelText('White'), 'Baum')
    await userEvent.type(screen.getByLabelText('Black'), 'Kowalski')
    expect(screen.getByRole('button', { name: /Create game/ })).toBeDisabled()
  })

  it('posts the names, the colour and only the optional fields that were filled in', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /New game/ }))
    await userEvent.type(screen.getByLabelText('White'), 'Baum')
    await userEvent.type(screen.getByLabelText('Black'), 'Kowalski')
    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Which one is you' })).getByRole('radio', {
        name: /Baum/,
      }),
    )
    await userEvent.type(screen.getByLabelText('ICCF game number'), '1258402')
    await userEvent.click(screen.getByRole('button', { name: /Create game/ }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/games')
    expect(posted[0].body).toMatchObject({
      white: 'Baum',
      black: 'Kowalski',
      owner_color: 'white',
      iccf_id: '1258402',
      event: null,
      url: null,
      start_fen: null,
      reply_due: null,
    })
  })
})

describe('the Import PGN dialog', () => {
  it('posts the pasted game with the colour, and nothing it was not given', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /Import PGN/ }))
    await userEvent.type(screen.getByLabelText('PGN'), '1. e4 c5')
    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Which one is you' })).getByRole('radio', {
        name: 'I am Black',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: /Import game/ }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/games/import')
    expect(posted[0].body).toMatchObject({
      pgn: '1. e4 c5',
      owner_color: 'black',
      reply_due: null,
    })
  })
})
