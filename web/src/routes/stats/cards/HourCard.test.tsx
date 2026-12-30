import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render } from '@testing-library/react'
import { cloneElement, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HourCard } from './HourCard'

// jsdom lays nothing out, so the container would measure 0×0 and draw no chart.
vi.mock('recharts', async (load) => ({
  ...(await load<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number }> }) =>
    cloneElement(children, { width: 400, height: 130 }),
}))

/** Hours as `[key, analysed moves, blunders per 100 of them]`, against an average of 6. */
function columns(hours: [string, number, number][]) {
  const { container } = render(
    <I18nProvider i18n={i18n}>
      <HourCard
        query={{
          data: {
            dimension: 'performance_by_hour',
            buckets: hours.map(([key, moves, rate]) => ({
              key,
              games: moves / 40,
              analyzed_games: moves / 40,
              owner_moves: moves,
              blunders_per_game: 2,
              blunders_per_100_moves: rate,
            })),
            total: { key: 'total', blunders_per_game: 2, blunders_per_100_moves: 6 },
          },
          isPending: false,
          isError: false,
          error: null,
          refetch: vi.fn(),
        }}
      />
    </I18nProvider>,
  )
  return [...container.querySelectorAll('.recharts-bar-rectangle path')].map((path) => [
    path.getAttribute('fill'),
    path.getAttribute('fill-opacity'),
  ])
}

const GREY = 'var(--bb-meter)'

describe('HourCard', () => {
  it('reddens the worst hour, and never one with a handful of games', () => {
    expect(columns([['04', 80, 27], ['11', 1600, 9], ['18', 1600, 5.4]])).toEqual([
      [GREY, '0.4'],
      ['var(--bb-blunder)', '1'],
      [GREY, '1'],
    ])
  })

  it('reddens nothing when no hour stands out from the average', () => {
    expect(columns([['11', 1600, 6.3], ['18', 1600, 5.7]])).toEqual([
      [GREY, '1'],
      [GREY, '1'],
    ])
  })
})
