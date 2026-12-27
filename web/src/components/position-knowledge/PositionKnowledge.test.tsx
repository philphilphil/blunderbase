import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  GameSummary,
  NoteResponse,
  PositionKnowledge as Knowledge,
  PositionOccurrence,
} from '@/lib/api/types'

import { PositionKnowledge } from './PositionKnowledge'

const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
const EPD = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -'

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function empty(): Knowledge {
  return {
    fen: EPD,
    side_to_move: 'white',
    notes: [],
    games: {
      total: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      score: null,
      reference_games: 0,
      recent: [],
    },
    repertoire: [],
  }
}

function note(over: Partial<NoteResponse> = {}): NoteResponse {
  return {
    id: 4,
    text: 'Spanish or Italian?',
    tags: ['opening'],
    source: 'web',
    fen: EPD,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...over,
  } as NoteResponse
}

function occurrence(id: number, over: Partial<GameSummary> = {}): PositionOccurrence {
  return {
    ply: 4,
    move_san: 'Bb5',
    move_uci: 'f1b5',
    game: {
      id,
      source: 'lichess',
      result: '1-0',
      outcome: 'win',
      white: 'blunderbase',
      black: 'transposer',
      opponent: 'transposer',
      played_at: '2026-04-01T12:00:00Z',
      ...over,
    } as GameSummary,
  }
}

let answer: Knowledge
const requested: string[] = []

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      requested.push(String(input))
      return json(200, answer)
    }),
  )
}

function draw({ repertoire = true }: { repertoire?: boolean } = {}) {
  stubFetch()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PositionKnowledge fen={FEN} repertoire={repertoire} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  requested.length = 0
})

describe('PositionKnowledge', () => {
  it('asks for the position on the board', async () => {
    answer = empty()
    draw()
    await screen.findByText('No notes on this position')
    expect(requested[0]).toContain('/positions/knowledge?fen=')
    expect(decodeURIComponent(requested[0]!.replace(/\+/g, ' '))).toContain(FEN)
  })

  it('says in one line when each section has nothing', async () => {
    answer = empty()
    draw()
    expect(await screen.findByText('No notes on this position')).toBeInTheDocument()
    expect(screen.getByText('None of your games reached this position')).toBeInTheDocument()
    expect(screen.getByText('Not in your repertoire')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('lists the notes, linking each to where it was written', async () => {
    answer = {
      ...empty(),
      notes: [
        note({
          id: 9,
          text: 'd3 keeps it quiet',
          tags: [],
          game_id: 12,
          ply: 6,
          game: { id: 12, white: 'blunderbase', black: 'berlinwall' },
          move: { ply: 6, move_number: 3, color: 'black', san: 'Nf6', label: '3... Nf6' },
        }),
        note({ id: 4 }),
      ],
    }
    draw()

    expect(await screen.findByText('d3 keeps it quiet')).toBeInTheDocument()
    expect(screen.getByText('Spanish or Italian?')).toBeInTheDocument()
    expect(screen.getByText('opening')).toBeInTheDocument()
    const fromGame = screen.getByRole('link', { name: /blunderbase vs berlinwall/ })
    expect(fromGame).toHaveAttribute('href', '/games/12?ply=6')
    expect(fromGame).toHaveTextContent('3…')
    // A note written on the position alone has nowhere else to go than itself.
    expect(screen.getByRole('link', { name: /Open note/ })).toHaveAttribute('href', '/notes?note=4')
  })

  it('says what was drawn for a note with no words', async () => {
    answer = {
      ...empty(),
      notes: [note({ text: '', shapes: [{ orig: 'd4', dest: null, brush: 'red' }] })],
    }
    draw()

    expect(await screen.findByText('1 circle')).toBeInTheDocument()
  })

  it('shows the games that reached it, each linking to the game at that ply', async () => {
    answer = {
      ...empty(),
      games: {
        total: 5,
        wins: 3,
        draws: 1,
        losses: 1,
        score: 0.7,
        reference_games: 2,
        recent: [
          occurrence(31),
          occurrence(30, {
            opponent: 'berlinwall',
            black: 'berlinwall',
            result: '0-1',
            outcome: 'loss',
          }),
        ],
      },
    }
    draw()

    const game = await screen.findByRole('link', { name: /transposer/ })
    expect(game).toHaveAttribute('href', '/games/31?ply=4')
    expect(screen.getByRole('link', { name: /berlinwall/ })).toHaveAttribute(
      'href',
      '/games/30?ply=4',
    )
    expect(screen.getByText('5 · 3–1–1 · 70%')).toBeInTheDocument()
    expect(screen.getAllByText('1–0').length).toBeGreaterThan(0)
    expect(screen.getByText('0–1')).toBeInTheDocument()
    // Capped at two rows of five: the way to all of them is the explorer at this position.
    expect(screen.getByRole('link', { name: /All 5 in the explorer/ })).toHaveAttribute(
      'href',
      `/explorer?fen=${encodeURIComponent(EPD)}`,
    )
    expect(screen.getByText('Also in 2 model games')).toBeInTheDocument()
  })

  it('shows what the repertoire prepares here and links into it at this line', async () => {
    answer = {
      ...empty(),
      repertoire: [
        {
          color: 'white',
          line: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
          comment: 'Spanish first',
          moves: [
            { id: 5, uci: 'f1b5', san: 'Bb5', comment: 'the main line', rank: 0, epd: 'x' },
            { id: 6, uci: 'f1c4', san: 'Bc4', comment: '', rank: 1, epd: 'y' },
          ],
        },
        { color: 'black', line: ['e2e4', 'e7e5', 'g1f3', 'b8c6'], comment: '', moves: [] },
      ],
    }
    draw()

    expect(await screen.findByText('Spanish first')).toBeInTheDocument()
    expect(screen.getByText('As White')).toBeInTheDocument()
    expect(screen.getByText('the main line')).toBeInTheDocument()
    expect(screen.getByText('As Black')).toBeInTheDocument()
    expect(screen.getByText('End of your prepared line')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: /Open in repertoire/ })
    expect(links[0]).toHaveAttribute(
      'href',
      `/repertoire?color=white&line=${encodeURIComponent('e2e4,e7e5,g1f3,b8c6')}`,
    )
    expect(links[1]!.getAttribute('href')).toContain('color=black')
    const section = screen.getByTestId('position-knowledge')
    // The moves are in the owner's notation; English figurines or letters both carry the file.
    expect(within(section).getByText(/b5$/)).toBeInTheDocument()
    expect(within(section).getByText(/c4$/)).toBeInTheDocument()
  })

  it('leaves the repertoire section out when the screen asks it to', async () => {
    answer = empty()
    draw({ repertoire: false })

    expect(await screen.findByText('No notes on this position')).toBeInTheDocument()
    expect(screen.getByText('None of your games reached this position')).toBeInTheDocument()
    expect(screen.queryByText('Repertoire')).not.toBeInTheDocument()
    expect(screen.queryByText('Not in your repertoire')).not.toBeInTheDocument()
  })
})
