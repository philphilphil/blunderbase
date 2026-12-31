import { QueryClient } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type {
  CorrespondenceGameDetail,
  CorrespondenceGameSummary,
  CorrespondenceTreeNode,
} from '@/lib/api/types'
import { NOTATION_KEY, resetNotationPrefs, setNotationPrefs } from '@/lib/chess/notationPrefs'
import { toast } from '@/lib/toast'

import { CorrespondenceGamePage } from './CorrespondenceGamePage'

vi.mock('@/lib/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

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

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

function node(patch: Partial<CorrespondenceTreeNode> = {}): CorrespondenceTreeNode {
  return {
    id: 1,
    game_id: 7,
    parent_id: null,
    uci: null,
    san: null,
    epd: 'epd',
    ply: 0,
    move_number: 1,
    rank: 0,
    played: true,
    conditional: false,
    collapsed: false,
    comment: '',
    fen: START,
    turn: 'white',
    frame: 'white',
    evals: [],
    searches: [],
    disagree: false,
    flags: {},
    children: [],
    ...patch,
  }
}

/** A game standing on the initial position, with three candidate first moves in the tree. */
function detail(patch: Partial<CorrespondenceGameSummary> = {}): CorrespondenceGameDetail {
  const nf3 = node({
    id: 4,
    uci: 'g1f3',
    played: false,
    san: 'Nf3',
    ply: 1,
    rank: 2,
    parent_id: 1,
    fen: AFTER_E4,
    turn: 'black',
    own: { cp: 5 },
  })
  const d4 = node({
    id: 3,
    uci: 'd2d4',
    played: false,
    san: 'd4',
    ply: 1,
    rank: 1,
    parent_id: 1,
    fen: AFTER_E4,
    turn: 'black',
    own: { cp: 12 },
    backed: { cp: 40 },
  })
  const e4 = node({
    id: 2,
    uci: 'e2e4',
    played: false,
    san: 'e4',
    ply: 1,
    rank: 0,
    parent_id: 1,
    fen: AFTER_E4,
    turn: 'black',
    own: { cp: 34 },
    backed: { cp: 12 },
  })
  return {
    game: {
      game_id: 7,
      white: 'Baum',
      black: 'Kowalski, Marek',
      owner_color: 'white',
      source: 'iccf',
      source_id: '1258402',
      event: 'WS/M/168',
      result: '*',
      state: 'ongoing',
      finished: false,
      ply_count: 0,
      move_number: 1,
      to_move: 'white',
      your_move: true,
      moves_uci: [],
      moves_san: [],
      start_fen: START,
      reply_due: '2026-09-14T12:00:00+00:00',
      days_left: 3,
      created_at: '2026-06-03T10:00:00+00:00',
      updated_at: '2026-09-08T10:00:00+00:00',
      current_node_id: 1,
      ...patch,
    },
    tree: node({ children: [e4, d4, nf3] }),
    searches: [],
  }
}

/** What the masters book says about the initial position: one move the tree has, one it has not. */
const MASTERS = {
  source: 'masters',
  fen: START,
  totals: { games: 1000, white: 400, draws: 400, black: 200 },
  moves: [
    { uci: 'e2e4', san: 'e4', games: 600, white: 250, draws: 250, black: 100 },
    { uci: 'c2c4', san: 'c4', games: 400, white: 150, draws: 150, black: 100 },
  ],
  top_games: [],
}

/** The capacity strip's answer: one engine on this host, which every picker opens on. */
const STATUS = {
  slots: 2,
  in_use: 0,
  queued: 0,
  paused: 0,
  parked: [],
  hosts: [{ runner_id: null, host: 'this host', slots: 2, in_use: 0, parked: 0 }],
  engines: [
    {
      engine_id: 1,
      name: 'Stockfish 17',
      default: true,
      runner_id: null,
      host: 'this host',
      search_trouble: null,
    },
  ],
}

let payload: CorrespondenceGameDetail
let posted: { path: string; method: string; body: unknown }[]
/** When set, every search write is refused with this sentence, as the service would. */
let refuseSearch: string | null
/** The list page's games, in its order; empty unless a test walks it. */
let listed: CorrespondenceGameSummary[]

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  payload = detail()
  posted = []
  refuseSearch = null
  listed = []
  vi.mocked(toast.error).mockClear()
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      const method = init?.method ?? 'GET'
      if (method !== 'GET') {
        posted.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : null })
        if (refuseSearch && path.includes('/correspondence/searches')) {
          return json({ error: 'engine_unavailable', detail: refuseSearch }, 422)
        }
        if (path.endsWith('/refresh')) return json({ game_id: 7, queued: 1 })
        // A node create answers with the node it walked to, not with the game.
        if (path.includes('/correspondence/nodes')) {
          return json({ game_id: 7, created: 1, tip: node({ id: 9, parent_id: 1, ply: 1 }) })
        }
        return json({ ...payload, queued_runs: [] })
      }
      if (/\/correspondence\/games\/\d+$/.test(path)) return json(payload)
      if (/\/correspondence\/games(\?|$)/.test(path)) return json({ games: listed })
      if (path.includes('/correspondence/status')) return json(STATUS)
      if (path.includes('/notes')) return json([])
      if (path.includes('/reference/token')) return json({ configured: true })
      if (path.includes('/reference/explorer')) return json(MASTERS)
      return json({})
    }),
  )
})

function draw(entry = '/correspondence/7') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/correspondence/:id" element={<CorrespondenceGamePage />} />
        </Routes>
      </MemoryRouter>
    </Providers>,
  )
}

describe('the correspondence game view', () => {
  it('names both players, says whose move it is and when the reply is due', async () => {
    draw()
    expect(await screen.findByText('Kowalski, Marek')).toBeInTheDocument()
    expect(screen.getByText('Your move')).toBeInTheDocument()
    expect(screen.getByLabelText('Reply due')).toHaveValue('2026-09-14')
  })

  it('draws the notes strip as real tabs, the arrow keys moving between them', async () => {
    draw()
    const position = await screen.findByRole('tab', { name: /This position/ })
    expect(position).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'correspondence-notes-tab-position',
    )
    position.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: /This game/ })).toHaveAttribute('aria-selected', 'true')
    // The arrow belonged to the strip: it did not walk the tree as well.
    expect(screen.getByTestId('tree-node-2')).not.toHaveAttribute('data-selected')
  })

  it('says that no engine has been here, which is the whole of step one', async () => {
    draw()
    expect(
      await screen.findByText('No engine has looked at this position yet.'),
    ).toBeInTheDocument()
  })

  it('names the move the board is on in the reader’s notation, as the tree does', async () => {
    setNotationPrefs({ style: 'figurines' })
    try {
      draw()
      await userEvent.click(await screen.findByTestId('tree-node-4'))
      expect(screen.getByText('♞f3 · ply 1')).toBeInTheDocument()
      expect(screen.getByText('· ♞f3')).toBeInTheDocument()
    } finally {
      resetNotationPrefs()
      window.localStorage.removeItem(NOTATION_KEY)
    }
  })

  it('plays the candidate the tree is standing on', async () => {
    draw()
    await userEvent.click(await screen.findByTestId('tree-node-3'))
    await userEvent.click(screen.getByRole('button', { name: 'Play d4' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/games/7/moves')
    expect(posted[0].body).toEqual({ uci: 'd2d4' })
  })

  it('shows a hovered tree row on the board without moving the selection', async () => {
    draw()
    const row = await screen.findByTestId('tree-node-4')
    // The bar beside the board is the board column's, so it says which node the column
    // is drawing: the root has no number, Nf3 has one. (chessground's own highlight is not
    // read here: its animations never finish under jsdom, so its DOM lags a hover behind.)
    const bar = () => screen.getByLabelText(/^Evaluation: /).getAttribute('aria-label')
    expect(bar()).toContain('not analysed')
    await userEvent.hover(row)
    await waitFor(() => expect(bar()).toContain('+0.05'))
    expect(row).not.toHaveAttribute('data-selected')
    await userEvent.unhover(row)
    await waitFor(() => expect(bar()).toContain('not analysed'))
  })

  it('takes the move that arrived by mail in the notation it arrived in', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /Opponent played/ }))
    await userEvent.type(screen.getByLabelText('Move'), 'Nf3')
    await userEvent.click(screen.getByRole('button', { name: 'Play it' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].body).toEqual({ uci: 'g1f3' })
  })

  it('refuses a move that is not legal in the position the game stands in', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /Opponent played/ }))
    await userEvent.type(screen.getByLabelText('Move'), 'Nf6')
    expect(screen.getByText('Not a legal move in this position.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Play it' })).toBeDisabled()
  })

  it('finishes the game with a result and how it ended', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /Finish…/ }))
    await userEvent.click(screen.getByRole('radio', { name: '1-0' }))
    await userEvent.type(screen.getByLabelText('How it ended'), 'Resignation')
    await userEvent.click(screen.getByRole('button', { name: 'Finish game' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/games/7/finish')
    expect(posted[0].body).toEqual({ result: '1-0', termination: 'Resignation' })
  })

  it.each([
    [/Opponent played/],
    [/Finish…/],
  ])('takes the focus into the dialog behind %s and gives it back on Escape', async (name) => {
    draw()
    const opener = await screen.findByRole('button', { name })
    await userEvent.click(opener)
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('writes the deadline back as an instant when the box is changed', async () => {
    draw()
    const box = await screen.findByLabelText('Reply due')
    fireEvent.change(box, { target: { value: '2026-09-20' } })

    await waitFor(() => expect(posted.length).toBeGreaterThan(0))
    const last = posted.at(-1)
    expect(last?.method).toBe('PATCH')
    expect(String((last?.body as { reply_due: string } | undefined)?.reply_due)).toContain(
      '2026-09-20',
    )
  })

  it('shows the opening reference at the selected node, and a row sends its move to the tree', async () => {
    draw()
    await userEvent.click(await screen.findByRole('tab', { name: 'Book' }))
    const table = await screen.findByTestId('correspondence-book-masters')
    expect(within(table).getByText('1.e4')).toBeInTheDocument()

    // c4 is not in the tree, so reading it and keeping it are the same click.
    await userEvent.click(within(table).getByText('1.c4'))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/nodes')
    expect(posted[0].body).toEqual({ parent_id: 1, uci: 'c2c4' })
  })

  it('numbers the book rows with the move that follows the node, not the one into it', async () => {
    // Standing after 1...e5: the node's own move number is 1, and White's continuations are
    // move 2. Half the tree is reached by a Black move, so half of it printed "1.Nf3".
    const e5 = node({
      id: 3,
      parent_id: 2,
      uci: 'e7e5',
      san: 'e5',
      ply: 2,
      move_number: 1,
      turn: 'white',
      played: true,
    })
    const e4 = node({
      id: 2,
      parent_id: 1,
      uci: 'e2e4',
      san: 'e4',
      ply: 1,
      move_number: 1,
      fen: AFTER_E4,
      turn: 'black',
      played: true,
      children: [e5],
    })
    payload = {
      ...detail({
        ply_count: 2,
        to_move: 'white',
        your_move: true,
        moves_uci: ['e2e4', 'e7e5'],
        moves_san: ['e4', 'e5'],
        current_node_id: 3,
      }),
      tree: node({ children: [e4] }),
    }
    draw()
    await userEvent.click(await screen.findByRole('tab', { name: 'Book' }))
    const table = await screen.findByTestId('correspondence-book-masters')
    expect(within(table).getByText('2.e4')).toBeInTheDocument()
    expect(within(table).queryByText('1.e4')).not.toBeInTheDocument()
  })

  it('walks into the branch the tree already has rather than adding it twice', async () => {
    draw()
    await userEvent.click(await screen.findByRole('tab', { name: 'Book' }))
    const table = await screen.findByTestId('correspondence-book-masters')
    await userEvent.click(within(table).getByText('1.e4'))

    expect(posted).toHaveLength(0)
    await waitFor(() =>
      expect(screen.getByTestId('tree-node-2')).toHaveAttribute('data-selected', 'true'),
    )
  })

  it('offers none of the moving verbs once the game is over', async () => {
    payload = detail({ finished: true, state: 'finished', result: '1-0' })
    draw()
    expect(await screen.findByText('Kowalski, Marek')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Opponent played/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Finish…/ })).not.toBeInTheDocument()
  })

  it('writes a move comment while the game runs', async () => {
    draw()
    expect(await screen.findByLabelText('Comment on the move')).toBeInTheDocument()
  })

  it('shows a finished game’s comment as text, because the tree takes no more writes', async () => {
    // The service answers a comment on a finished tree with a 409, so the box is not
    // offered at all — but what was written while the game ran still reads.
    payload = {
      ...detail({ finished: true, state: 'finished', result: '1-0' }),
      tree: node({ comment: 'Sealed the file before the time control.' }),
    }
    draw()
    // Both layouts are in the tree at once and CSS decides which is seen, so the comment
    // is counted rather than found once.
    expect(await screen.findAllByText('Sealed the file before the time control.')).not.toHaveLength(
      0,
    )
    expect(screen.queryByLabelText('Comment on the move')).not.toBeInTheDocument()
  })
})

describe('the correspondence game view: tasks and expansion', () => {
  it('queues a task from the tree menu on the engine the dialog opened on', async () => {
    draw()
    await userEvent.pointer({
      keys: '[MouseRight]',
      target: await screen.findByTestId('tree-node-2'),
    })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Quick look…' }),
    )
    // The engine picker is the one-of-N `Segmented`: the engine it opened on is the checked radio.
    expect(screen.getByRole('radio', { name: 'Stockfish 17' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Start quick look' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/searches')
    // The engine, and which of the two engine modes; the budget and the line count are
    // the deployment's and are not sent.
    expect(posted[0].body).toEqual({ node_id: 2, kind: 'task', engine_id: 1 })
  })

  it('shows in the dialog why a task could not be queued', async () => {
    refuseSearch = 'no engine holds the analysis role'
    draw()
    await userEvent.pointer({
      keys: '[MouseRight]',
      target: await screen.findByTestId('tree-node-2'),
    })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Quick look…' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Start quick look' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('no engine holds the analysis role')
  })

  it('opens the search picker without the refusal the last task earned', async () => {
    refuseSearch = 'no engine holds the analysis role'
    draw()
    await userEvent.pointer({
      keys: '[MouseRight]',
      target: await screen.findByTestId('tree-node-2'),
    })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Quick look…' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Start quick look' }))
    await screen.findByRole('alert')
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('button', { name: 'Search with…' }))

    expect(screen.queryByText('no engine holds the analysis role')).not.toBeInTheDocument()
  })

  it('expands the selected node from the pane’s own button', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand…' }))
    await userEvent.click(screen.getByRole('radio', { name: '2' }))
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/nodes/1/expand')
    expect(posted[0].body).toEqual({ width: null, stages: 2, tasks: true, engine_id: 1 })
  })

  it('refreshes a subtree from the menu, on the engine the dialog opened on', async () => {
    draw()
    await userEvent.pointer({
      keys: '[MouseRight]',
      target: await screen.findByTestId('tree-node-3'),
    })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Refresh subtree…' }),
    )
    await userEvent.clear(screen.getByLabelText('Minutes'))
    await userEvent.type(screen.getByLabelText('Minutes'), '10')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/nodes/3/refresh')
    // Minutes on the screen, seconds on the wire.
    expect(posted[0].body).toEqual({ engine_id: 1, below_depth: 30, seconds: 600 })
    // One is what a refresh of a single move queues, so it is counted as one.
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('1 position queued for an engine.'),
    )
  })

  it('takes the keyboard from the ⋯ of a move into the dialog it opens, and back', async () => {
    const user = userEvent.setup()
    draw()
    await user.click(await screen.findByTestId('tree-node-2'))
    const more = within(screen.getByTestId('tree-node-2')).getByLabelText('More for this move')
    more.focus()
    await user.keyboard('{Enter}{Enter}')
    expect(screen.getByRole('dialog', { name: 'Search with…' })).toHaveFocus()
    // What had opened the menu over the dialog, and could delete a line from there.
    await user.keyboard('{Enter}')
    expect(screen.queryByTestId('tree-menu')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(more).toHaveFocus()
  })

  it('cancels a waiting task from the engine pane', async () => {
    const queued = {
      id: 21,
      node_id: 2,
      game_id: 7,
      engine_id: 1,
      engine_name: 'Stockfish 17',
      kind: 'task' as const,
      status: 'queued' as const,
      limit_nodes: 40_000_000,
    }
    const base = detail()
    const [e4, ...rest] = base.tree?.children ?? []
    payload = {
      ...base,
      tree: node({
        children: [{ ...e4, searches: [queued], task: { search_id: 21, status: 'queued' } }, ...rest],
      }),
      searches: [queued],
    }
    draw()
    await userEvent.click(await screen.findByTestId('tree-node-2'))
    expect(await screen.findByText('quick look · waiting in the queue')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].path).toContain('/correspondence/searches/21/cancel')
  })

  it('offers no expansion and no tasks once the game is over', async () => {
    payload = detail({ finished: true, state: 'finished', result: '1-0' })
    draw()
    expect(await screen.findByText('Kowalski, Marek')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand…' })).toBeDisabled()
  })

  it('steps to the games either side of this one in the list, by button and by key', async () => {
    const other = (game_id: number, your_move: boolean) => ({ ...payload.game, game_id, your_move })
    listed = [other(5, true), payload.game, other(9, false)]
    draw()
    const next = await screen.findByRole('button', { name: 'Next correspondence game' })
    await waitFor(() => expect(next).toBeEnabled())
    expect(screen.getByRole('button', { name: 'Previous correspondence game' })).toBeEnabled()

    const asked = () => vi.mocked(fetch).mock.calls.map(([input]) => String(input))
    await userEvent.keyboard(']')
    await waitFor(() =>
      expect(asked().some((path) => path.endsWith('/correspondence/games/9'))).toBe(true),
    )
  })

  it('offers no walk on a game the list does not open here', async () => {
    payload = detail({ finished: true, state: 'finished', result: '1-0' })
    listed = [payload.game]
    draw()
    expect(await screen.findByText('Kowalski, Marek')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Next correspondence game' }),
    ).not.toBeInTheDocument()
  })

  it('selects the deep-linked node from the query string and lets clicks move off it', async () => {
    draw('/correspondence/7?node=3')
    const target = await screen.findByTestId('tree-node-3')
    await waitFor(() => expect(target).toHaveAttribute('data-selected', 'true'))

    await userEvent.click(screen.getByTestId('tree-node-2'))
    await waitFor(() =>
      expect(screen.getByTestId('tree-node-2')).toHaveAttribute('data-selected', 'true'),
    )
    expect(target).not.toHaveAttribute('data-selected', 'true')
  })

  it('falls back to the game position when the deep-linked node does not exist', async () => {
    draw('/correspondence/7?node=999')
    const first = await screen.findByTestId('tree-node-2')
    await waitFor(() => expect(first).not.toHaveAttribute('data-selected'))
    expect(screen.getByTestId('tree-node-3')).not.toHaveAttribute('data-selected')
    expect(screen.getByTestId('tree-node-4')).not.toHaveAttribute('data-selected')
  })
})
