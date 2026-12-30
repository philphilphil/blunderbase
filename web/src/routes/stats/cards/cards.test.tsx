import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import type { StatsBucket, StatsResponse } from '@/lib/api/types'

import type { StatsQuery } from '../kit/states'
import { KindCard } from './KindCard'
import { ClockCard, PhaseCard, PieceCard } from './RateCards'
import { SpeedCard } from './SpeedCard'

function answer(data?: StatsResponse): StatsQuery {
  return { data, isPending: data === undefined, isError: false, error: null, refetch: vi.fn() }
}

const draw = (card: ReactNode) => render(
    <MemoryRouter>
      <I18nProvider i18n={i18n}>{card}</I18nProvider>
    </MemoryRouter>,
  )

/** A dimension of move buckets, each `[key, moves, blunders]`, and their total. */
function moves(rows: [string, number, number][], extra: Partial<StatsResponse> = {}): StatsResponse {
  const buckets: StatsBucket[] = rows.map(([key, played, blunder]) => ({ key, moves: played, blunder }))
  const sum = (at: 1 | 2) => rows.reduce((all, row) => all + row[at], 0)
  return {
    dimension: 'x',
    buckets,
    total: { key: 'total', moves: sum(1), blunder: sum(2) },
    ...extra,
  }
}

const rows = () => screen.getAllByRole('listitem')
const row = (name: string) => rows().find((each) => each.textContent?.startsWith(name))!
const worst = () => rows().filter((each) => each.hasAttribute('data-worst'))

describe('a row that leads somewhere', () => {
  it('is a link to what it counted, and plain where it counted nothing', () => {
    draw(
      <PhaseCard
        query={answer(moves([['opening', 900, 60], ['endgame', 400, 0]]))}
        rowHref={(key) => `/stats/blunders?phase=${key}`}
      />,
    )
    expect(within(row('Opening')).getByRole('link')).toHaveAttribute(
      'href',
      '/stats/blunders?phase=opening',
    )
    expect(within(row('Endgame')).queryByRole('link')).not.toBeInTheDocument()
  })

  it('opens the games of a speed, which are what that card counts', () => {
    const query = answer({
      dimension: 'performance_by_speed',
      buckets: [
        { key: 'blitz', games: 12 },
        { key: 'unknown', games: 3 },
      ],
    })
    draw(<SpeedCard query={query} rowHref={(key) => (key === 'blitz' ? '/games?speed=blitz' : undefined)} />)
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/games?speed=blitz',
    ])
  })
})

describe('the rate cards', () => {
  it('singles out the piece that blunders most per move, not the one moved most', () => {
    // The pawn has the most blunders and a rate under the average.
    draw(<PieceCard query={answer(moves([['pawn', 2000, 118], ['bishop', 1000, 99]]))} />)

    expect(row('Pawn')).toHaveTextContent('Pawn5.9118')
    expect(row('Bishop')).toHaveTextContent('Bishop9.999')
    expect(worst()).toEqual([row('Bishop')])
    expect(row('Bishop').title).toContain('your average: 7.2 per 100')
  })

  it('never singles out a row with too few moves behind it, and says so', () => {
    draw(<PhaseCard query={answer(moves([['opening', 900, 60], ['endgame', 40, 12]]))} />)

    expect(worst()).toEqual([])
    expect(row('Endgame')).toHaveClass('opacity-55')
    expect(row('Endgame').title).toContain('too few moves to say much')
  })

  it('points at nothing when nothing stands out', () => {
    draw(<PhaseCard query={answer(moves([['opening', 900, 63], ['middlegame', 900, 66]]))} />)
    expect(worst()).toEqual([])
  })

  it('writes a clock band with both its ends and leaves out moves without a time', () => {
    const data = moves(
      [['<10s', 300, 30], ['<30s', 300, 20], ['<60s', 300, 10], ['>=60s', 300, 10], ['unknown', 50, 5]],
      { thresholds: [10, 30, 60] },
    )
    draw(<ClockCard query={answer(data)} />)
    expect(rows().map((each) => each.firstElementChild!.textContent)).toEqual([
      'under 10s',
      '10–30s',
      '30–60s',
      '60s+',
    ])
  })

  it('says why it is empty when the games carry no clock', () => {
    draw(<ClockCard query={answer(moves([['unknown', 500, 40]]))} />)
    expect(screen.getByTestId('empty')).toHaveTextContent('These games carry no clock times.')
  })

  it('shows the movement instead of the count while comparing', () => {
    const now = answer(moves([['opening', 1000, 50], ['endgame', 1000, 90]]))
    const { rerender } = draw(<PhaseCard query={now} before={{ data: undefined, isPending: true }} />)
    expect(row('Opening')).toHaveTextContent('Opening5.0…')

    const was = moves([['opening', 1000, 62], ['endgame', 100, 5]])
    rerender(
      <I18nProvider i18n={i18n}>
        <PhaseCard query={now} before={{ data: was, isPending: false }} />
      </I18nProvider>,
    )
    expect(within(row('Opening')).getByText('−1.2')).toHaveClass('text-good')
    // Up by four, against a hundred moves: written, and not called worse.
    expect(within(row('Endgame')).getByText('+4.0')).toHaveClass('text-dim')
  })

  it('is a skeleton while pending and says so when there is nothing', () => {
    const { rerender } = draw(<PhaseCard query={answer()} />)
    expect(screen.getByTestId('loading')).toBeInTheDocument()
    rerender(
      <I18nProvider i18n={i18n}>
        <PhaseCard query={answer(moves([]))} />
      </I18nProvider>,
    )
    expect(screen.getByTestId('empty')).toHaveTextContent('No analysed moves in this window.')
  })
})

describe('KindCard', () => {
  /** `hung` blunders of 20, over `moves` moves; the rest is of no kind this names. */
  const kinds = (hung: number, { unknown = 0, all = 20, moves = 1000 } = {}): StatsResponse => ({
    dimension: 'blunders_by_kind',
    buckets: [
      {
        key: 'hung',
        blunder: hung,
        mistake: 4,
        avg_win_loss: 41.26,
        blunders_per_100_moves: (hung / moves) * 100,
      },
      { key: 'unknown', blunder: unknown },
    ],
    total: { key: 'total', moves, blunder: all },
  })

  it('draws all four kinds per 100 moves, one that never happened as zero', () => {
    draw(<KindCard query={answer(kinds(5))} />)
    expect(rows()).toHaveLength(4)
    expect(row('Hung piece')).toHaveTextContent('Hung piece0.55')
    // What the name covers, the share and the counts.
    expect(row('Hung piece').title).toContain(
      'a piece gone at once, or mate in one allowed · 25% of blunders · Blunders: 5 · mistakes: 4',
    )
    expect(row('Hung piece').title).toContain('win chance lost each time: 41.3%')
    // The bar is the share, so the four together are the whole average.
    expect(row('Hung piece').querySelector('[style]')).toHaveStyle({ width: '25%' })
    expect(row('Positional')).toHaveTextContent('Positional0.00')
    expect(worst()).toEqual([])
  })

  it('explains the blunders it has no kind for on the unit, not as a fifth row', () => {
    draw(<KindCard query={answer(kinds(5, { unknown: 3 }))} />)
    expect(rows()).toHaveLength(4)
    expect(screen.getByText('per 100 moves').title).toMatch(/^3 blunders have no kind/)
  })

  it('calls fewer of a kind better, also where it is a larger share than before', () => {
    // 10 of 20 against 14 of 40: from 35% to 50% of the blunders, and still fewer of them.
    const before = { data: kinds(14, { all: 40 }), isPending: false }
    draw(<KindCard query={answer(kinds(10))} before={before} />)
    expect(within(row('Hung piece')).getByText('−0.4')).toHaveClass('text-good')
    expect(row('Hung piece').title).toContain('window before: 1.4')
  })

  it('is faint and calls nothing better over a handful of moves', () => {
    const before = { data: kinds(14), isPending: false }
    draw(<KindCard query={answer(kinds(1, { all: 2, moves: 100 }))} before={before} />)
    expect(row('Hung piece')).toHaveClass('opacity-55')
    expect(row('Hung piece').title).toContain('too few moves to say much')
    expect(within(row('Hung piece')).getByText('−0.4')).toHaveClass('text-dim')
  })
})

describe('SpeedCard', () => {
  it('lists the speed played most first, with its results in words behind the bar', () => {
    const speed = (key: string, games: number): StatsBucket => ({
      key,
      games,
      wins: games - 1,
      draws: 0,
      losses: 1,
      score: 0.5,
      ...(key === 'blitz' ? {} : { blunders_per_game: 2, blunders_per_100_moves: 6.25 }),
    })
    draw(
      <SpeedCard
        query={answer({ dimension: 'x', buckets: [speed('blitz', 3), speed('rapid', 9)] })}
      />,
    )
    const [, first, second] = screen.getAllByRole('row')
    // Per 100 moves, though the answer still has the rate per game beside it.
    expect(first).toHaveTextContent('Rapid98W · 0D · 1L50.06.3')
    // On the row, where the link stretched over the bar cannot cover it.
    expect(first).toHaveAttribute('title', '8W · 0D · 1L')
    // Nothing analysed is a dash and not a clean game.
    expect(second).toHaveTextContent('Blitz32W · 0D · 1L50.0—')
  })
})
