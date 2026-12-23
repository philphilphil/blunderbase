import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { cloneElement, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { RatingLine, StatsBucket, StatsDashboardResponse } from '@/lib/api/types'

import { TrendPanel } from './TrendPanel'

// jsdom lays nothing out, so the container would measure 0×0 and draw no chart.
vi.mock('recharts', async (load) => ({
  ...(await load<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number }> }) =>
    cloneElement(children, { width: 900, height: 130 }),
}))

const line = (speed: string, points: [string, number][], platform = 'lichess'): RatingLine => ({
  platform: platform as RatingLine['platform'],
  speed,
  games: points.length,
  points: points.map(([key, rating]) => ({ key, rating })),
})

function data(over: Partial<StatsDashboardResponse> = {}): StatsDashboardResponse {
  return {
    anchor: '',
    dimensions: {
      performance_by_speed: {
        dimension: 'performance_by_speed',
        total: { key: 'total', games: 30, analyzed_games: 20, wins: 12, losses: 15, score: 0.45 },
      },
      blunders_by_phase: {
        dimension: 'blunders_by_phase',
        total: { key: 'total', moves: 1000, blunder: 72 },
      },
      blunders_by_kind: {
        dimension: 'blunders_by_kind',
        buckets: [{ key: 'hung', errors: 8, per_game: 0.4 }],
        total: { key: 'total', errors: 90, analyzed_games: 20 },
      },
      rating_trend: {
        dimension: 'rating_trend',
        bucket: 'week',
        buckets: [
          { key: '2026-W38', games: 9, analyzed_games: 9, score: 0.4, blunders_per_100_moves: 7, hung_per_game: 0.4 },
          { key: '2026-W39', games: 9, analyzed_games: 9, score: 0.5, blunders_per_100_moves: 6, hung_per_game: 0.2 },
          // Played and never analysed.
          { key: '2026-W40', games: 10, analyzed_games: 0, score: 0.5 },
          { key: '2026-W42', games: 2, analyzed_games: 2, score: 0.5, blunders_per_100_moves: 9, hung_per_game: 0.5 },
        ],
        total: { key: 'total', hung_per_game: 0.33 },
      },
    },
    ratings: [
      line('rapid', [['2026-W38', 1591], ['2026-W42', 1498]]),
      line('blitz', [['2026-W38', 1300], ['2026-W40', 1234]]),
      line('bullet', [['2026-W38', 1100]]),
      line('rapid', [['2026-W38', 900], ['2026-W39', 950]], 'chesscom'),
    ],
    ...over,
  }
}

const draw = (value?: StatsDashboardResponse) =>
  render(
    <I18nProvider i18n={i18n}>
      <TrendPanel data={value} />
    </I18nProvider>,
  )

const number = (name: RegExp) => screen.getByRole('button', { name })
const curves = (container: HTMLElement) =>
  [...container.querySelectorAll('path.recharts-line-curve')].map((path) => path.getAttribute('d')!)

describe('TrendPanel', () => {
  it('leads with five numbers, blunders pressed and drawn', () => {
    draw(data())
    expect(number(/^Blunders/)).toHaveTextContent('Blunders per 100 moves7.272 in all')
    expect(number(/^Hung/)).toHaveTextContent('Hung pieces per game0.40mistakes included')
    expect(number(/^Score/)).toHaveTextContent('Score45.0%12 won, 15 lost')
    expect(number(/^Rating/)).toHaveTextContent('Rating1498Lichess · Rapid')
    expect(number(/^Games/)).toHaveTextContent('Games3020 analysed')
    expect(number(/^Blunders/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading')).toHaveTextContent('Blunders per 100 moves')
    expect(screen.getByText('by week')).toBeInTheDocument()
  })

  it('counts hung pieces as By kind does, undated games and a clean window included', () => {
    const kinds = (buckets: StatsBucket[], analysed: number) => {
      const value = data()
      value.dimensions.blunders_by_kind = {
        dimension: 'blunders_by_kind',
        buckets,
        total: { key: 'total', analyzed_games: analysed },
      }
      // What the trend says when none of the games has a date.
      value.dimensions.rating_trend = {
        dimension: 'rating_trend',
        buckets: [],
        total: { key: 'total', hung: 0, hung_per_game: null },
      }
      return value
    }
    const { unmount } = draw(kinds([{ key: 'hung', per_game: 3 }], 2))
    expect(number(/^Hung/)).toHaveTextContent('Hung pieces per game3.00')
    unmount()
    const clean = draw(kinds([], 2))
    expect(number(/^Hung/)).toHaveTextContent('Hung pieces per game0.00')
    clean.unmount()
    draw(kinds([], 0))
    expect(number(/^Hung/)).toHaveTextContent('Hung pieces per game—')
  })

  it('names a rating line by its source where no account claims the games', () => {
    draw(data({ ratings: [line('correspondence', [['2026-W38', 1800]], 'iccf')] }))
    expect(number(/^Rating/)).toHaveTextContent('Rating1800ICCF · Corr.')
  })

  it('breaks the line where nothing was analysed and marks a week left on its own', () => {
    const { container } = draw(data())
    const [curve] = curves(container)
    // The two weeks that meet, then a jump to the last one: never a line across the gap.
    expect(curve!.match(/M/g)).toHaveLength(2)
    expect(container.querySelectorAll('circle')).toHaveLength(1)
  })

  it('draws what is pressed', async () => {
    const { container } = draw(data())
    await userEvent.click(number(/^Games/))
    expect(number(/^Games/)).toHaveAttribute('aria-pressed', 'true')
    expect(number(/^Blunders/)).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('heading')).toHaveTextContent('Games')
    expect(curves(container)).toEqual([])
    // Four weeks played; the fifth on the axis has no column to draw.
    expect(container.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(4)
  })

  it('draws a rating line per speed of the platform played most, each named at its end', async () => {
    const { container } = draw(data())
    await userEvent.click(number(/^Rating/))
    // No line for bullet, which has one point, nor for the other site.
    expect(curves(container)).toHaveLength(2)
    expect(screen.getByText('Rapid 1498')).toBeInTheDocument()
    expect(screen.getByText('Blitz 1234')).toBeInTheDocument()
    expect(screen.queryByText(/950|Bullet/)).not.toBeInTheDocument()
  })

  it('says what is missing for the number that is pressed', async () => {
    draw(data({ ratings: [] }))
    expect(number(/^Rating/)).toHaveTextContent('Rating—')
    await userEvent.click(number(/^Rating/))
    expect(screen.getByTestId('empty')).toHaveTextContent('No rated games in this window.')
  })

  it('holds its place with dashes while the first answer is on its way', () => {
    draw()
    expect(screen.getByTestId('loading')).toBeInTheDocument()
    expect(number(/^Games/)).toHaveTextContent(/^Games—$/)
  })
})
