import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type {
  ExplorerMove,
  NoteResponse,
  RepertoireNode,
  RepertoireTree,
} from '@/lib/api/types'
import { queryKeys } from '@/lib/api/keys'
import { toast } from '@/lib/toast'
import { BOARD_COLUMN } from '@/lib/ui/boardColumns'
import { buildLine, epdOf } from '@/routes/explorer/line'

import { RepertoirePage } from './RepertoirePage'
import { pathOf } from './tree'
import { REPERTOIRE_VIEW_KEY, resetRepertoireView } from './viewMode'

// chessground needs a laid-out box jsdom will not give it, and what these tests are about
// is the position and the writes, not chessground's rendering — so the board is stood in
// for by its props, the same stand-in `ExplorerPage.test.tsx` uses. It also exposes the
// `onMove` callback as a button, which is how "the owner played a move" is expressed here
// without dragging a piece through a fake DOM.
const boardSet = vi.fn()
let playMove: ((orig: string, dest: string) => void) | undefined
vi.mock('@/components/board/Board', () => ({
  Board: ({
    fen,
    orientation,
    lastMove,
    arrows,
    onMove,
    ref,
  }: {
    fen: string
    orientation?: string
    lastMove?: string | [string, string] | null
    arrows?: { from: string; to: string; color?: string }[]
    onMove?: (orig: string, dest: string) => void
    ref?: { current: unknown }
  }) => {
    if (ref && typeof ref === 'object') ref.current = { set: boardSet }
    playMove = onMove
    return (
      <div
        data-testid="board"
        data-fen={fen}
        data-orientation={orientation}
        data-last-move={typeof lastMove === 'string' ? lastMove : (lastMove?.join('') ?? '')}
        data-arrows={(arrows ?? []).map((arrow) => `${arrow.from}${arrow.to}:${arrow.color}`).join(' ')}
      />
    )
  },
}))

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** The position after a line, keyed as the backend stores it on the last move. */
const after = (...ucis: string[]) => epdOf(buildLine(ucis).fen)

/** 1.e4 e5 2.Nf3, with 1…c5 as a commented sideline — the shape the contract describes. */
const WHITE_TREE: RepertoireTree = {
  color: 'white',
  moves: [
    {
      id: 10,
      uci: 'e2e4',
      san: 'e4',
      comment: 'the move I actually play',
      rank: 0,
      epd: after('e2e4'),
      children: [
        {
          id: 20,
          uci: 'e7e5',
          san: 'e5',
          comment: '',
          rank: 0,
          epd: after('e2e4', 'e7e5'),
          children: [
            {
              id: 40,
              uci: 'g1f3',
              san: 'Nf3',
              comment: '',
              rank: 0,
              epd: after('e2e4', 'e7e5', 'g1f3'),
              children: [],
            },
          ],
        },
        {
          id: 30,
          uci: 'c7c5',
          san: 'c5',
          comment: '',
          rank: 1,
          epd: after('e2e4', 'c7c5'),
          children: [],
        },
      ],
    },
  ],
}

/** The French as the owner entered it, 1.e4 e6 2.d4 d5 3.Nc3, with a comment on 2.d4. */
const FRENCH_TREE: RepertoireTree = {
  color: 'white',
  moves: buildLine(['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1c3']).steps.reduceRight<RepertoireNode[]>(
    (children, { uci, san, epd }, index) => [
      {
        id: index + 1,
        uci,
        san,
        epd,
        rank: 0,
        comment: uci === 'd2d4' ? 'the French' : '',
        children,
      },
    ],
    [],
  ),
}


function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * Every request the page can make, with the tree read answering from one fixture.
 *
 * `gate` holds the POSTs open, which is how a write still being in flight is expressed: the
 * page's own ordering rules are about what it does before an answer comes back.
 */
function stubApi(
  tree: RepertoireTree = WHITE_TREE,
  gate?: Promise<unknown>,
  /** The notes the position panel's endpoint reports for whatever position is asked. */
  notes: NoteResponse[] = [],
  /** What the owner's games hold at whatever position is asked: twelve of them went 1.e4. */
  played: ExplorerMove[] = [
    { uci: 'e2e4', san: 'e4', games: 12, wins: 7, draws: 1, losses: 4, score: 0.625 },
  ],
) {
  const seen: { url: string; method: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      seen.push({
        url,
        method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      })
      if (method === 'POST' && url.includes('/repertoire/')) {
        if (gate) await gate
        return json({ created: 1, tip: { id: 99, uci: 'd2d4', san: 'd4', comment: '', rank: 1, epd: 'epd-d4' } }, 201)
      }
      if (method === 'PATCH' && url.includes('/repertoire/moves/')) {
        if (!pathOf(tree.moves, Number(url.split('/').at(-1)))) {
          return json({ error: 'unknown_move', detail: 'no such move' }, 404)
        }
        return json({ id: 10, uci: 'e2e4', san: 'e4', comment: 'noted', rank: 0, epd: 'epd-e4' })
      }
      if (method === 'DELETE' && url.includes('/repertoire/moves/')) {
        return new Response(null, { status: 204 })
      }
      if (url.includes('/positions/knowledge')) {
        return json({
          fen: START_FEN,
          side_to_move: 'white',
          notes,
          games: { total: 0, wins: 0, draws: 0, losses: 0, score: null, reference_games: 0, recent: [] },
          repertoire: [],
        })
      }
      if (url.includes('/repertoire/')) return json(tree)
      if (url.includes('/explorer')) {
        return json({
          path: [],
          totals: { games: 12 },
          moves: played,
          main_line: [],
          book_depth: 0,
        })
      }
      return json({ error: 'not_found', detail: url }, 404)
    }),
  )
  return seen
}

function newClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  })
}

function renderPage(entry = '/repertoire', client = newClient()) {
  return render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/repertoire" element={<RepertoirePage />} />
        </Routes>
      </MemoryRouter>
    </Providers>,
  )
}

// The view is a per-browser preference held in a module; a test that switches it must not
// hand the next one the tree.
afterEach(() => {
  try {
    window.localStorage.removeItem(REPERTOIRE_VIEW_KEY)
  } catch {
    // No storage in this environment: the module's cache is all there is to forget.
  }
  resetRepertoireView()
})

describe('RepertoirePage', () => {
  it('shows what follows the board, with the note, the lines and the games of each move', async () => {
    const seen = stubApi()
    renderPage('/repertoire?color=white')

    const row = await screen.findByRole('row', { name: /1\.e4/ })
    // The move's own comment, the two lines that run through it, and the owner's games.
    expect(row).toHaveTextContent('the move I actually play')
    expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('2')
    await waitFor(() => expect(within(row).getAllByRole('cell')[3]).toHaveTextContent('12'))
    expect(screen.getByText('Your move here')).toBeInTheDocument()
    // Only the moves from this position: the replies are a move away.
    expect(screen.queryByText(/e5/)).not.toBeInTheDocument()
    expect(seen.some((call) => call.url.includes('/repertoire/white'))).toBe(true)
    expect(seen.some((call) => call.url.includes('/explorer') && call.url.includes('color=white'))).toBe(true)
    // The board looks at the repertoire's own colour without being flipped, and a page
    // opened with no line stands on the initial array.
    expect(screen.getByTestId('board')).toHaveAttribute('data-orientation', 'white')
    expect(screen.getByTestId('board')).toHaveAttribute('data-fen', START_FEN)

    vi.unstubAllGlobals()
  })

  it('shares the explorer’s board column, and drops Score before the comment gets narrow', async () => {
    stubApi()
    renderPage('/repertoire?color=white')

    const table = await screen.findByRole('table', { name: 'Repertoire moves from here' })
    const pane = table.closest('[data-shot="repertoire-lines"]')
    const divider = screen.getByRole('separator', { name: 'Board width' })
    expect(pane?.previousElementSibling).toBe(divider)
    expect(divider.previousElementSibling).toHaveClass(BOARD_COLUMN, { exact: true })
    // Measured on the table: the window says nothing about how wide the pane is.
    expect(table).toHaveClass('@container')
    expect(within(table).getByText('Score')).toHaveClass('hidden', '@min-[27.5rem]:block')
    // The pickers answer to a container of their own on the explorer, so there is none here.
    expect(screen.getByRole('button', { name: /^Date/ }).closest('[class~="@container"]')).toBeNull()

    vi.unstubAllGlobals()
  })

  it('plays a move from its row, and names the replies as replies', async () => {
    const user = userEvent.setup()
    stubApi()
    renderPage('/repertoire')

    await user.click(await screen.findByRole('row', { name: /1\.e4/ }))

    expect(await screen.findByText('Replies you have prepared for')).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /1…e5/ })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /1…c5/ })).toBeInTheDocument()
    expect(screen.getByTestId('board')).toHaveAttribute('data-last-move', 'e2e4')

    vi.unstubAllGlobals()
  })

  it('lists what the games hold here and the repertoire does not, and adds a move when its row is pressed', async () => {
    const user = userEvent.setup()
    const seen = stubApi(WHITE_TREE, undefined, [], [
      { uci: 'e2e4', san: 'e4', games: 12, wins: 7, draws: 1, losses: 4, score: 0.625 },
      { uci: 'd2d4', san: 'd4', games: 3, wins: 1, draws: 0, losses: 2, score: 0.333 },
    ])
    renderPage('/repertoire?color=white')

    // White's own move at the start, so the gap is where the games left the repertoire.
    expect(await screen.findByText('You also played here')).toBeInTheDocument()
    const gap = await screen.findByRole('table', { name: 'Other moves you played here' })
    // Only 1.d4: 1.e4 is prepared, and is in the table above.
    expect(within(gap).getAllByRole('row')).toHaveLength(1)
    const row = within(gap).getByRole('row', { name: /1\.d4/ })
    expect(row).toHaveTextContent('3')

    await user.click(row)

    await waitFor(() => expect(seen.some((call) => call.method === 'POST')).toBe(true))
    expect(seen.find((call) => call.method === 'POST')?.body).toEqual({ ucis: ['d2d4'] })
    await waitFor(() =>
      expect(screen.getByTestId('board')).toHaveAttribute('data-last-move', 'd2d4'),
    )

    vi.unstubAllGlobals()
  })

  it('says so when every move from the games is prepared', async () => {
    stubApi()
    renderPage('/repertoire?color=white')

    expect(await screen.findByText('Your games never left the repertoire here.')).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('marks a prepared reply that has no answer yet', async () => {
    stubApi()
    renderPage('/repertoire?line=e2e4')

    // 1…c5 is a leaf; 1…e5 is answered by 2.Nf3.
    expect(await screen.findByRole('row', { name: /1…c5/ })).toHaveTextContent('No answer yet')
    expect(screen.getByRole('row', { name: /1…e5/ })).not.toHaveTextContent('No answer yet')

    vi.unstubAllGlobals()
  })

  it('counts the games the lens in the URL names, and carries it to the explorer', async () => {
    const seen = stubApi()
    renderPage('/repertoire?color=white&line=e2e4&tc=blitz')

    await waitFor(() =>
      expect(
        seen.some((call) => call.url.includes('/explorer') && call.url.includes('speed=blitz')),
      ).toBe(true),
    )
    expect(screen.getByRole('link', { name: /Open in Explorer/ })).toHaveAttribute(
      'href',
      '/explorer?color=white&line=e2e4&tc=blitz',
    )

    vi.unstubAllGlobals()
  })

  it('keeps the lens to the unprepared list, whose pickers stand under its heading', async () => {
    const seen = stubApi()
    renderPage('/repertoire?color=white&line=e2e4&tc=blitz')

    const heading = await screen.findByText('Played against you, not prepared')
    const speed = screen.getByRole('button', { name: /^Speed/ })
    expect(heading.compareDocumentPosition(speed)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    // The prepared rows count every game, so the position is also asked without the lens.
    const asked = () => seen.filter((call) => /\/explorer\?.*fen=/.test(call.url))
    await waitFor(() => {
      expect(asked().some((call) => call.url.includes('speed=blitz'))).toBe(true)
      expect(asked().some((call) => !call.url.includes('speed='))).toBe(true)
    })

    vi.unstubAllGlobals()
  })

  it('walks to the next fork in one press', async () => {
    const user = userEvent.setup()
    stubApi()
    renderPage('/repertoire?line=e2e4,e7e5')

    await user.click(await screen.findByRole('button', { name: 'Next fork' }))

    // 2.Nf3 is the only move, and the line ends on it.
    await waitFor(() =>
      expect(screen.getByTestId('board')).toHaveAttribute('data-last-move', 'g1f3'),
    )
    expect(screen.getByText(/The line ends here/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next fork' })).toBeDisabled()

    vi.unstubAllGlobals()
  })

  it('prints the whole repertoire as a tree that only branches at forks', async () => {
    const user = userEvent.setup()
    stubApi()
    renderPage('/repertoire')

    await user.click(await screen.findByRole('radio', { name: 'All lines' }))

    expect(screen.getByRole('button', { name: /^1\.e4\s*has a comment$/ })).toBeInTheDocument()
    // The reply and the answer to it share a row; the sideline has its own.
    const reply = screen.getByRole('button', { name: '1…e5' })
    expect(reply.parentElement).toContainElement(screen.getByRole('button', { name: '2.Nf3' }))
    expect(reply.parentElement).not.toContainElement(screen.getByRole('button', { name: '1…c5' }))
    expect(screen.getByText('2 lines')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '2.Nf3' }))
    await waitFor(() =>
      expect(screen.getByTestId('board')).toHaveAttribute('data-last-move', 'g1f3'),
    )
    const lines = within(screen.getByRole('group', { name: 'Repertoire lines' }))
    expect(lines.getByRole('button', { name: '2.Nf3' })).toHaveAttribute('aria-current', 'true')

    vi.unstubAllGlobals()
  })

  it('filters the tree to the lines with no answer yet, and folds a fork', async () => {
    const user = userEvent.setup()
    stubApi()
    renderPage('/repertoire')

    await user.click(await screen.findByRole('radio', { name: 'All lines' }))
    // 1…c5 is where the white repertoire stops on Black's move.
    await user.click(screen.getByRole('button', { name: 'No answer yet' }))
    // With one reply left, 1.e4 c5 is a single row and the reply takes no number.
    expect(screen.getByRole('button', { name: 'c5' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /e5/ })).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 lines')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'No answer yet' }))
    await user.click(screen.getByRole('button', { name: 'Fold this branch' }))
    expect(screen.queryByRole('button', { name: '1…e5' })).not.toBeInTheDocument()
    expect(screen.getByText('2 lines folded')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Unfold all' }))
    expect(screen.getByRole('button', { name: '1…e5' })).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('finds a line by a word from its note', async () => {
    const user = userEvent.setup()
    stubApi()
    renderPage('/repertoire')

    await user.click(await screen.findByRole('radio', { name: 'All lines' }))
    await user.type(screen.getByRole('textbox', { name: /Filter lines/ }), 'nf3')
    expect(screen.getByRole('button', { name: '2.Nf3' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '1…c5' })).not.toBeInTheDocument()

    await user.clear(screen.getByRole('textbox', { name: /Filter lines/ }))
    await user.type(screen.getByRole('textbox', { name: /Filter lines/ }), 'no such thing')
    expect(screen.getByText('No line matches.')).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('shows the notes written on the position under the comment box, and nothing else of the panel', async () => {
    const written = {
      id: 7,
      text: 'the Alapin keeps it simple',
      tags: [],
      fen: 'x',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as NoteResponse
    const seen = stubApi(WHITE_TREE, undefined, [written])
    renderPage('/repertoire?color=white&line=e2e4,c7c5')

    expect(await screen.findByText('the Alapin keeps it simple')).toBeInTheDocument()
    expect(screen.getByText('Your notes on this position')).toBeInTheDocument()
    expect(screen.queryByText('What you know here')).not.toBeInTheDocument()
    expect(screen.queryByText('None of your games reached this position')).not.toBeInTheDocument()
    // Asked for the position on the board: after 1.e4 c5.
    const asked = seen.find((call) => call.url.includes('/positions/knowledge'))
    expect(decodeURIComponent(asked!.url.replace(/\+/g, ' '))).toContain(
      'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq',
    )

    vi.unstubAllGlobals()
  })

  it('says nothing about notes while the position has none', async () => {
    stubApi()
    renderPage('/repertoire?color=white&line=e2e4')

    expect(await screen.findByText(/Repertoire comment on/)).toBeInTheDocument()
    expect(screen.queryByText('Your notes on this position')).not.toBeInTheDocument()
    expect(screen.queryByText('No notes on this position')).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('offers the empty repertoire an explanation rather than an empty pane', async () => {
    stubApi({ color: 'black', moves: [] })
    renderPage('/repertoire?color=black')

    expect(
      await screen.findByText(/Play moves on the board to start your black repertoire/),
    ).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('draws the continuations as arrows, the main move in the strong brush', async () => {
    stubApi()
    renderPage()

    const board = await screen.findByTestId('board')
    await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'e2e4:accent'))

    // One ply in, the two replies are drawn apart: the main one accented, the sideline pale.
    await userEvent.click(screen.getByText('1.e4'))
    await waitFor(() =>
      expect(board).toHaveAttribute('data-arrows', 'e7e5:accent c7c5:paleAccent'),
    )

    vi.unstubAllGlobals()
  })

  it('extends the line without writing anything when the move is already in the tree', async () => {
    const seen = stubApi()
    renderPage()

    const board = await screen.findByTestId('board')
    await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'e2e4:accent'))

    playMove?.('e2', 'e4')
    await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'e2e4'))
    expect(seen.some((call) => call.method === 'POST')).toBe(false)

    vi.unstubAllGlobals()
  })

  it('posts the whole path when the move played is new to the repertoire', async () => {
    const seen = stubApi()
    renderPage()

    const board = await screen.findByTestId('board')
    await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'e2e4:accent'))

    playMove?.('d2', 'd4')
    await waitFor(() => expect(seen.some((call) => call.method === 'POST')).toBe(true))
    const post = seen.find((call) => call.method === 'POST')
    expect(post?.url).toContain('/repertoire/white/line')
    expect(post?.body).toEqual({ ucis: ['d2d4'] })
    // The line moved anyway — the URL does not wait for the write. Waited for, because the
    // POST is seen the moment it is sent and the navigation's render lands a tick later.
    await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'd2d4'))

    vi.unstubAllGlobals()
  })

  it('sends the full path from the initial array, not just the new move', async () => {
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,e7e5')

    const board = await screen.findByTestId('board')
    await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'g1f3:accent'))

    playMove?.('b1', 'c3')
    await waitFor(() => expect(seen.some((call) => call.method === 'POST')).toBe(true))
    expect(seen.find((call) => call.method === 'POST')?.body).toEqual({
      ucis: ['e2e4', 'e7e5', 'b1c3'],
    })

    vi.unstubAllGlobals()
  })

  it('saves the selected move’s comment when the box loses focus', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,e7e5')

    const box = await screen.findByLabelText('Comment on e5')
    await user.click(box)
    await user.type(box, 'the open game')
    await user.tab()

    await waitFor(() => expect(seen.some((call) => call.method === 'PATCH')).toBe(true))
    const patch = seen.find((call) => call.method === 'PATCH')
    expect(patch?.url).toContain('/repertoire/moves/20')
    expect(patch?.body).toEqual({ comment: 'the open game' })
    expect(await screen.findByRole('status')).toHaveTextContent('saved')

    vi.unstubAllGlobals()
  })

  it('saves a comment to its own move when a move is played before the box loses focus', async () => {
    // chessground swallows the mousedown, so playing a move never blurs the box: the
    // draft has to be written on the selection change, and to the move it was typed on.
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,e7e5')

    const box = await screen.findByLabelText('Comment on e5')
    await user.click(box)
    await user.type(box, 'the open game')

    act(() => playMove?.('g1', 'f3'))

    const next = await screen.findByLabelText('Comment on Nf3')
    expect(next).toHaveValue('')
    await waitFor(() => expect(seen.some((call) => call.method === 'PATCH')).toBe(true))
    const patches = seen.filter((call) => call.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0]?.url).toContain('/repertoire/moves/20')
    expect(patches[0]?.body).toEqual({ comment: 'the open game' })

    // The blur that finally comes finds the new move's box unchanged and writes nothing.
    await user.tab()
    expect(seen.filter((call) => call.method === 'PATCH')).toHaveLength(1)

    vi.unstubAllGlobals()
  })

  it('writes a comment once when the box is left and then a move is played', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,e7e5')

    const box = await screen.findByLabelText('Comment on e5')
    await user.click(box)
    await user.type(box, 'the open game')
    await user.tab()
    await waitFor(() => expect(seen.some((call) => call.method === 'PATCH')).toBe(true))

    act(() => playMove?.('g1', 'f3'))
    await screen.findByLabelText('Comment on Nf3')

    expect(seen.filter((call) => call.method === 'PATCH')).toHaveLength(1)

    vi.unstubAllGlobals()
  })

  it('keeps what is being typed when the assistant comments on the same move', async () => {
    const user = userEvent.setup()
    const tree = structuredClone(WHITE_TREE)
    const seen = stubApi(tree)
    const client = newClient()
    renderPage('/repertoire?line=e2e4,e7e5', client)

    const box = await screen.findByLabelText('Comment on e5')
    await user.type(box, 'the open game')
    tree.moves[0].children![0].comment = 'from the assistant'
    await act(() => client.invalidateQueries({ queryKey: queryKeys.repertoire() }))

    expect(box).toHaveValue('the open game')
    // Escape goes back to what is stored now, not to what was when the box was opened.
    await user.keyboard('{Escape}')
    expect(box).toHaveValue('from the assistant')
    expect(seen.some((call) => call.method === 'PATCH')).toBe(false)

    await user.type(box, ', and mine')
    await user.tab()
    await waitFor(() =>
      expect(seen.find((call) => call.method === 'PATCH')?.body).toEqual({
        comment: 'from the assistant, and mine',
      }),
    )

    vi.unstubAllGlobals()
  })

  it('shows a comment written elsewhere when nothing is being typed', async () => {
    const tree = structuredClone(WHITE_TREE)
    stubApi(tree)
    const client = newClient()
    renderPage('/repertoire?line=e2e4,e7e5', client)

    const box = await screen.findByLabelText('Comment on e5')
    tree.moves[0].children![0].comment = 'from the assistant'
    await act(() => client.invalidateQueries({ queryKey: queryKeys.repertoire() }))
    await waitFor(() => expect(box).toHaveValue('from the assistant'))

    vi.unstubAllGlobals()
  })

  it('hands the text back when its move is deleted elsewhere', async () => {
    const user = userEvent.setup()
    const keep = vi.spyOn(toast, 'keep').mockReturnValue('')
    const tree = structuredClone(WHITE_TREE)
    stubApi(tree)
    const client = newClient()
    renderPage('/repertoire?line=e2e4,e7e5', client)

    await user.type(await screen.findByLabelText('Comment on e5'), 'the open game')
    tree.moves[0].children!.shift()
    await act(() => client.invalidateQueries({ queryKey: queryKeys.repertoire() }))

    await waitFor(() =>
      expect(keep).toHaveBeenCalledWith('Comment not saved', 'the open game', 'Close'),
    )
    expect(keep).toHaveBeenCalledTimes(1)

    keep.mockRestore()
    vi.unstubAllGlobals()
  })

  it('writes nothing when the box is opened and left unchanged', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4')

    const box = await screen.findByLabelText('Comment on e4')
    expect(box).toHaveValue('the move I actually play')
    await user.click(box)
    await user.tab()

    expect(seen.some((call) => call.method === 'PATCH')).toBe(false)

    vi.unstubAllGlobals()
  })

  it('promotes a sideline, and offers no such button on a move that is already main', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,c7c5')

    await user.click(await screen.findByText('Promote to main'))
    await waitFor(() => expect(seen.some((call) => call.method === 'PATCH')).toBe(true))
    const patch = seen.find((call) => call.method === 'PATCH')
    expect(patch?.url).toContain('/repertoire/moves/30')
    expect(patch?.body).toEqual({ promote: true })

    // The mainline reply has nothing to promote.
    await user.click(screen.getByRole('radio', { name: 'All lines' }))
    await user.click(screen.getByRole('button', { name: '1…e5' }))
    await waitFor(() => expect(screen.queryByText('Promote to main')).not.toBeInTheDocument())

    vi.unstubAllGlobals()
  })

  it('takes two clicks to delete a branch, and walks back off it', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,c7c5')

    const button = await screen.findByText('Delete branch')
    await user.click(button)
    expect(seen.some((call) => call.method === 'DELETE')).toBe(false)

    await user.click(screen.getByText('Confirm — delete branch'))
    await waitFor(() => expect(seen.some((call) => call.method === 'DELETE')).toBe(true))
    expect(seen.find((call) => call.method === 'DELETE')?.url).toContain('/repertoire/moves/30')
    // The line cannot stay standing on a move that no longer exists.
    await waitFor(() =>
      expect(screen.getByTestId('board')).toHaveAttribute('data-last-move', 'e2e4'),
    )

    vi.unstubAllGlobals()
  })

  it('writes two moves played back to back one after the other, not at once', async () => {
    let open = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const seen = stubApi(WHITE_TREE, gate)
    renderPage()
    const posts = () => seen.filter((call) => call.method === 'POST')

    const board = await screen.findByTestId('board')
    await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'e2e4:accent'))

    playMove?.('d2', 'd4')
    await waitFor(() => expect(posts()).toHaveLength(1))
    // The POST is seen before the board has redrawn. Until then the board still holds the
    // handler of the position before 1.d4, where d7d5 is no legal move and is dropped.
    await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'd2d4'))

    // The second move is played before the first write has answered. Sending it now would
    // send a line whose first move does not exist yet, and the backend would create `d4`
    // twice — a find-or-create per node cannot see a row that is not committed.
    playMove?.('d7', 'd5')
    await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'd7d5'))
    expect(posts()).toHaveLength(1)
    // Nothing is called missing while the write that adds it is still out.
    expect(screen.queryByText(/is not in your white repertoire yet/)).not.toBeInTheDocument()

    open()
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].body).toEqual({ ucis: ['d2d4', 'd7d5'] })

    vi.unstubAllGlobals()
  })

  describe('on a line that transposes into a prepared one', () => {
    // 1.d4 e6 2.e4 d5, the position the French stands on after 1.e4 e6 2.d4 d5.
    const BY_D4 = '/repertoire?line=d2d4,e7e6,e2e4,d7d5'
    const WHITE_REPLIES: ExplorerMove[] = [
      { uci: 'b1c3', san: 'Nc3', games: 9, wins: 5, draws: 1, losses: 3, score: 0.611 },
      { uci: 'e4e5', san: 'e5', games: 2, wins: 0, draws: 1, losses: 1, score: 0.25 },
    ]

    it('shows what is prepared there and lists only the rest as not prepared', async () => {
      stubApi(FRENCH_TREE, undefined, [], WHITE_REPLIES)
      renderPage(BY_D4)

      const prepared = await screen.findByRole('table', { name: 'Repertoire moves from here' })
      expect(within(prepared).getByRole('row', { name: /3\.Nc3/ })).toBeInTheDocument()
      const gap = await screen.findByRole('table', { name: 'Other moves you played here' })
      expect(within(gap).getAllByRole('row')).toHaveLength(1)
      expect(within(gap).getByRole('row', { name: /3\.e5/ })).toBeInTheDocument()
      expect(screen.queryByText(/is not in your white repertoire yet/)).not.toBeInTheDocument()
      expect(screen.getByTestId('board')).toHaveAttribute('data-arrows', 'b1c3:accent')

      vi.unstubAllGlobals()
    })

    it('plays the prepared move without storing the other move order', async () => {
      const seen = stubApi(FRENCH_TREE)
      renderPage(BY_D4)
      const board = await screen.findByTestId('board')
      await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'b1c3:accent'))

      act(() => playMove?.('b1', 'c3'))

      await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'b1c3'))
      expect(seen.some((call) => call.method === 'POST')).toBe(false)
      // The line stays as it was walked, so ← takes back the moves that were played.
      expect(screen.getByRole('link', { name: /Open in Explorer/ })).toHaveAttribute(
        'href',
        '/explorer?color=white&line=d2d4%2Ce7e6%2Ce2e4%2Cd7d5%2Cb1c3',
      )

      vi.unstubAllGlobals()
    })

    it('stores a new move under the repertoire’s own way there', async () => {
      const seen = stubApi(FRENCH_TREE)
      renderPage(BY_D4)
      const board = await screen.findByTestId('board')
      await waitFor(() => expect(board).toHaveAttribute('data-arrows', 'b1c3:accent'))

      act(() => playMove?.('b1', 'd2'))

      // Not 1.d4: a new answer to the French says nothing about opening with it.
      await waitFor(() => expect(seen.some((call) => call.method === 'POST')).toBe(true))
      expect(seen.find((call) => call.method === 'POST')?.body).toEqual({
        ucis: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1d2'],
      })

      vi.unstubAllGlobals()
    })

    /** The French with 3.Nc3 not in it yet, or with it as a write has just added it. */
    const french = (...ucis: string[]): RepertoireTree => ({
      color: 'white',
      moves: buildLine(['e2e4', 'e7e6', 'd2d4', 'd7d5', ...ucis]).steps.reduceRight<
        RepertoireNode[]
      >(
        (children, { uci, san, epd }, index) => [
          { id: index + 1, uci, san, epd, rank: 0, comment: '', children },
        ],
        [],
      ),
    })

    it('stores a move played before the tree has caught up under that way too', async () => {
      const stored = french()
      const seen = stubApi(stored)
      const isPost = (call: { method: string }) => call.method === 'POST'
      const answer = fetch
      let open = () => {}
      const gate = new Promise<void>((resolve) => {
        open = resolve
      })
      // The refetch after the first write is held back, so the page still draws the tree
      // without 3.Nc3 when 3…Nf6 is played.
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'POST') stored.moves = french('b1c3').moves
        else if (String(input).includes('/repertoire/') && seen.some(isPost)) await gate
        return answer(input, init)
      })
      renderPage(BY_D4)
      const posts = () => seen.filter(isPost)
      const board = await screen.findByTestId('board')
      await screen.findByLabelText('Comment on d5')

      act(() => playMove?.('b1', 'c3'))
      await waitFor(() => expect(posts()).toHaveLength(1))
      await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'b1c3'))
      act(() => playMove?.('g8', 'f6'))
      await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'g8f6'))
      act(() => open())

      await waitFor(() => expect(posts()).toHaveLength(2))
      expect(posts()[1].body).toEqual({
        ucis: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1c3', 'g8f6'],
      })

      vi.unstubAllGlobals()
    })

    it('waits for the tree when a move is played on a link before it has loaded', async () => {
      const seen = stubApi(french())
      const answer = fetch
      let open = () => {}
      const gate = new Promise<void>((resolve) => {
        open = resolve
      })
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/repertoire/')) await gate
        return answer(input, init)
      })
      renderPage(BY_D4)
      const board = await screen.findByTestId('board')

      act(() => playMove?.('b1', 'c3'))
      await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'b1c3'))
      act(() => open())

      await waitFor(() => expect(seen.some((call) => call.method === 'POST')).toBe(true))
      expect(seen.find((call) => call.method === 'POST')?.body).toEqual({
        ucis: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1c3'],
      })

      vi.unstubAllGlobals()
    })

    it('says in the whole tree that a line which stops there goes on elsewhere', async () => {
      const user = userEvent.setup()
      const byD4 = buildLine(['d2d4', 'e7e6', 'e2e4']).steps.reduceRight<RepertoireNode[]>(
        (children, { uci, san, epd }, index) => [
          { id: index + 11, uci, san, epd, rank: index === 0 ? 1 : 0, comment: '', children },
        ],
        [],
      )
      stubApi({ color: 'white', moves: [...FRENCH_TREE.moves, ...byD4] })
      renderPage('/repertoire')

      await user.click(await screen.findByRole('radio', { name: 'All lines' }))
      // Once: the French itself ends for good at 3.Nc3.
      const mark = screen.getByText('transposes')
      expect(mark.parentElement).toHaveTextContent('1.d4e62.e4transposes')

      vi.unstubAllGlobals()
    })

    it('comments on the position and deletes nothing the board does not show', async () => {
      const user = userEvent.setup()
      const seen = stubApi(FRENCH_TREE)
      // 2.e4 is not a move of the repertoire here; 2.d4, which gets to the same place, is.
      renderPage('/repertoire?line=d2d4,e7e6,e2e4')

      const box = await screen.findByLabelText('Comment on e4')
      expect(box).toHaveValue('the French')
      expect(screen.queryByText('Delete branch')).not.toBeInTheDocument()
      expect(screen.queryByText('Promote to main')).not.toBeInTheDocument()

      await user.type(box, ' again')
      await user.tab()
      await waitFor(() => expect(seen.some((call) => call.method === 'PATCH')).toBe(true))
      const patch = seen.find((call) => call.method === 'PATCH')
      expect(patch?.url).toContain('/repertoire/moves/3')
      expect(patch?.body).toEqual({ comment: 'the French again' })

      vi.unstubAllGlobals()
    })

    it('deletes a move played from a prepared position, by its own id', async () => {
      const user = userEvent.setup()
      const seen = stubApi(FRENCH_TREE)
      renderPage(BY_D4)

      await user.click(await screen.findByText('Delete branch'))
      await user.click(screen.getByText('Confirm — delete branch'))
      await waitFor(() => expect(seen.some((call) => call.method === 'DELETE')).toBe(true))
      expect(seen.find((call) => call.method === 'DELETE')?.url).toContain('/repertoire/moves/4')

      vi.unstubAllGlobals()
    })

    it('does not call a reply unanswered whose answer stands in the other line', async () => {
      const user = userEvent.setup()
      // 1.d4 d5 2.e4 e6: stored up to the reply that transposes, a leaf in the tree.
      const byD4 = buildLine(['d2d4', 'd7d5', 'e2e4', 'e7e6']).steps.reduceRight<RepertoireNode[]>(
        (children, { uci, san, epd }, index) => [
          { id: index + 11, uci, san, epd, rank: index === 0 ? 1 : 0, comment: '', children },
        ],
        [],
      )
      stubApi({ color: 'white', moves: [...FRENCH_TREE.moves, ...byD4] })
      renderPage('/repertoire?line=d2d4,d7d5,e2e4')

      expect(await screen.findByRole('row', { name: /2…e6/ })).not.toHaveTextContent(
        'No answer yet',
      )

      await user.click(screen.getByRole('radio', { name: 'All lines' }))
      await user.click(screen.getByRole('button', { name: 'No answer yet' }))
      expect(screen.getByText('No line matches.')).toBeInTheDocument()

      vi.unstubAllGlobals()
    })
  })

  it('leaves the line behind when the other repertoire is opened', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?color=white&line=e2e4,c7c5')

    await screen.findByLabelText('Comment on c5')
    await user.click(screen.getByRole('radio', { name: 'black' }))

    await waitFor(() =>
      expect(seen.some((call) => call.url.includes('/repertoire/black'))).toBe(true),
    )
    // A White line means nothing in the Black tree, so the board starts over rather than
    // standing on moves the pane beside it is not showing.
    expect(screen.getByTestId('board')).toHaveAttribute('data-fen', START_FEN)

    vi.unstubAllGlobals()
  })

  it('does not walk forward onto the branch it just deleted', async () => {
    const user = userEvent.setup()
    stubApi()
    renderPage('/repertoire?line=e2e4,c7c5')

    await user.click(await screen.findByText('Delete branch'))
    await user.click(screen.getByText('Confirm — delete branch'))
    const board = screen.getByTestId('board')
    await waitFor(() => expect(board).toHaveAttribute('data-last-move', 'e2e4'))

    await user.click(screen.getByLabelText('Forward one move'))

    // The deleted move went out of the trail with the branch, so ▶ has nowhere to go —
    // otherwise one keystroke would offer to add back what was just deleted.
    expect(board).toHaveAttribute('data-last-move', 'e2e4')

    vi.unstubAllGlobals()
  })

  it('does not claim a line is missing when it could not read the repertoire at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'server_error', detail: 'no' }, 500)),
    )
    renderPage('/repertoire?line=e2e4,e7e6')

    expect(await screen.findByText('Could not read the repertoire')).toBeInTheDocument()
    expect(screen.queryByText(/is not in your white repertoire yet/)).not.toBeInTheDocument()
    expect(screen.queryByText('Add this line')).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('offers to add a line it walked to that the repertoire does not hold', async () => {
    const user = userEvent.setup()
    const seen = stubApi()
    renderPage('/repertoire?line=e2e4,e7e6')

    await user.click(await screen.findByText('Add this line'))
    await waitFor(() => expect(seen.some((call) => call.method === 'POST')).toBe(true))
    expect(seen.find((call) => call.method === 'POST')?.body).toEqual({
      ucis: ['e2e4', 'e7e6'],
    })

    vi.unstubAllGlobals()
  })
})
