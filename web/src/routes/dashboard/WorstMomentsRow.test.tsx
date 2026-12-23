import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UseQueryResult } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { MomentResponse } from '@/lib/api/types'

import { WorstMomentsRow } from './WorstMomentsRow'

const useWorstMoments = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/queries', () => ({ useWorstMoments }))

function result<T>(state: Partial<UseQueryResult<T, Error>>) {
  return {
    data: undefined,
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...state,
  }
}

/** A query that answered, with these rows. */
function answered(data: MomentResponse[]) {
  return result<MomentResponse[]>({ data, isSuccess: true })
}

/** A position with Black to move — the FEN a moment Black blundered in carries. */
const BLACK_TO_MOVE = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4'

function moment(over: Partial<MomentResponse> & { game: MomentResponse['game'] }): MomentResponse {
  return {
    ply: 47,
    move_number: 24,
    san: 'Nxe4',
    uci: 'f6e4',
    classification: 'blunder',
    win_loss: 44.2,
    fen: BLACK_TO_MOVE,
    best_move_uci: 'd7d6',
    best_move_san: 'd6',
    ...over,
  }
}

/**
 * Answers by the question asked: `hung/30` is hung pieces in the window, `all/ever` every
 * kind over the whole library. Anything not named is still in flight.
 */
function serve(answers: Record<string, ReturnType<typeof answered>>) {
  const pending = result<MomentResponse[]>({ isPending: true })
  useWorstMoments.mockImplementation(
    (query: { days?: number; kind?: string }) =>
      answers[`${query.kind ?? 'all'}/${query.days ?? 'ever'}`] ?? pending,
  )
}

const picker = () => screen.getByRole('combobox', { name: 'Kind of error' })

function draw() {
  render(
    <MemoryRouter>
      <WorstMomentsRow />
    </MemoryRouter>,
  )
}

describe('WorstMomentsRow — dashboard moment cards (design 2a)', () => {
  // Braces: returned from here the mock would be run as the hook's clean-up.
  beforeEach(() => {
    useWorstMoments.mockReset()
  })

  it('shows placeholder cards while the grid is in flight', () => {
    useWorstMoments.mockReturnValue(result({ isPending: true }))
    draw()
    expect(screen.getByTestId('loading')).toBeInTheDocument()
  })

  it('asks for the last thirty days, and says so', () => {
    useWorstMoments.mockReturnValue(
      answered([moment({ game: { id: 7, source: 'lichess', opponent: 'jazzoz' } })]),
    )
    draw()

    expect(useWorstMoments).toHaveBeenCalledWith({ amount: 6, days: 30 })
    expect(screen.getByText(/last 30 days/)).toBeInTheDocument()
  })

  it('opens the game on the position the blunder was played from, not at move one', () => {
    useWorstMoments.mockReturnValue(
      answered([moment({ game: { id: 7, source: 'lichess', opponent: 'jazzoz' } })]),
    )
    draw()

    const card = screen.getByRole('link', { name: /jazzoz/ })
    expect(card).toHaveAttribute('href', '/games/7?ply=47')
    // What the ranking is by, which is what the heading promises — not the eval swing,
    // which used to cost a request per card to show.
    expect(card).toHaveTextContent('−44.2%')
    expect(card).toHaveTextContent('24…Nxe4')
  })

  it('names the move the engine wanted and the phase under the board', () => {
    useWorstMoments.mockReturnValue(
      answered([
        moment({ phase: 'middlegame', game: { id: 7, source: 'lichess', opponent: 'jazzoz' } }),
      ]),
    )
    draw()

    const card = screen.getByRole('link', { name: /jazzoz/ })
    expect(card).toHaveTextContent('Best: d6')
    expect(card).toHaveTextContent('Middlegame')
  })

  it('leaves the best-move line out when the engine named none', () => {
    useWorstMoments.mockReturnValue(
      answered([
        moment({
          best_move_san: null,
          best_move_uci: null,
          game: { id: 7, source: 'lichess', opponent: 'jazzoz' },
        }),
      ]),
    )
    draw()

    expect(screen.getByRole('link', { name: /jazzoz/ })).not.toHaveTextContent('Best:')
  })

  it('falls back to the whole library when the window holds nothing, and relabels', () => {
    // The empty window is a real answer for someone reading an imported archive rather
    // than playing into it, and an empty panel is not.
    serve({
      'all/30': answered([]),
      'all/ever': answered([
        moment({ game: { id: 9, source: 'chesscom', opponent: 'gambiteer' } }),
      ]),
    })
    draw()

    expect(useWorstMoments).toHaveBeenLastCalledWith({ amount: 6 }, { enabled: true })
    expect(screen.getByText(/nothing in the last 30 days/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /gambiteer/ })).toBeInTheDocument()
  })

  it('leaves the second query alone while the window has something to show', () => {
    useWorstMoments.mockReturnValue(
      answered([moment({ game: { id: 7, source: 'lichess', opponent: 'jazzoz' } })]),
    )
    draw()

    expect(useWorstMoments).toHaveBeenLastCalledWith({ amount: 6 }, { enabled: false })
  })

  it('leaves out a moment from a game that is still holding its verdict back', () => {
    // The card is the engine's verdict on a move, so a game imported under **New games**
    // would have the thing it is keeping quiet about spelled out on the dashboard.
    useWorstMoments.mockReturnValue(
      answered([
        moment({ game: { id: 7, source: 'lichess', opponent: 'jazzoz', engine_hidden: true } }),
        moment({ game: { id: 8, source: 'lichess', opponent: 'gambiteer' } }),
      ]),
    )
    draw()

    expect(screen.queryByRole('link', { name: /jazzoz/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /gambiteer/ })).toBeInTheDocument()
  })

  it('says so where nothing anywhere has gone wrong', () => {
    useWorstMoments.mockReturnValue(answered([]))
    draw()

    expect(screen.getByText(/have not blundered/)).toBeInTheDocument()
  })

  it('names the kind of error beside the phase', () => {
    useWorstMoments.mockReturnValue(
      answered([
        moment({
          kind: 'hung',
          phase: 'middlegame',
          game: { id: 7, source: 'lichess', opponent: 'jazzoz' },
        }),
      ]),
    )
    draw()

    expect(screen.getByRole('link', { name: /jazzoz/ })).toHaveTextContent('Hung piece · Middlegame')
  })

  it('names only the phase where no kind could be read', () => {
    useWorstMoments.mockReturnValue(
      answered([
        moment({
          kind: null,
          phase: 'middlegame',
          game: { id: 7, source: 'lichess', opponent: 'jazzoz' },
        }),
      ]),
    )
    draw()

    expect(screen.getByText('Middlegame')).toBeInTheDocument()
  })

  describe('the kind picker', () => {
    const everyKind = answered([
      moment({ game: { id: 7, source: 'lichess', opponent: 'jazzoz' } }),
    ])

    it('asks for the chosen kind, and for no kind at all to begin with', async () => {
      serve({
        'all/30': everyKind,
        'hung/30': answered([
          moment({ kind: 'hung', game: { id: 8, source: 'lichess', opponent: 'gambiteer' } }),
        ]),
      })
      draw()
      expect(picker()).toHaveValue('all')
      for (const [query] of useWorstMoments.mock.calls) expect(query).not.toHaveProperty('kind')

      await userEvent.selectOptions(picker(), 'Hung piece')
      expect(useWorstMoments).toHaveBeenCalledWith({ amount: 6, days: 30, kind: 'hung' })
      expect(screen.getByRole('link', { name: /gambiteer/ })).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /jazzoz/ })).not.toBeInTheDocument()
    })

    it('keeps the tiles up while the window, and then the whole library, is asked', async () => {
      serve({ 'all/30': everyKind })
      draw()
      await userEvent.selectOptions(picker(), 'Missed chance')
      expect(screen.getByRole('link', { name: /jazzoz/ })).toBeInTheDocument()
      expect(screen.queryByTestId('loading')).not.toBeInTheDocument()

      // The window answers with nothing: the second question has no rows of its own yet, and
      // the row must not blank out between the two.
      serve({ 'all/30': everyKind, 'missed/30': answered([]), 'positional/30': answered([]) })
      await userEvent.selectOptions(picker(), 'Positional')
      expect(useWorstMoments).toHaveBeenCalledWith({ amount: 6, kind: 'positional' }, { enabled: true })
      expect(screen.getByRole('link', { name: /jazzoz/ })).toBeInTheDocument()
      expect(screen.queryByTestId('loading')).not.toBeInTheDocument()
      // Still the answer about the last thirty days, and labelled as that.
      expect(screen.getByText(/^the last 30 days/)).toBeInTheDocument()
    })

    it('says which kind found nothing, and stays to be changed back', async () => {
      serve({
        'all/30': everyKind,
        'tactic/30': answered([]),
        'tactic/ever': answered([]),
      })
      draw()
      await userEvent.selectOptions(picker(), 'Ran into a tactic')

      expect(screen.getByTestId('empty')).toHaveTextContent(
        'No blunder of the kind “Ran into a tactic”',
      )
      await userEvent.selectOptions(picker(), 'All kinds')
      expect(screen.getByRole('link', { name: /jazzoz/ })).toBeInTheDocument()
    })
  })
})
