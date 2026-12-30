import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TrendsCard } from './TrendsCard'

const useStats = vi.hoisted(() => vi.fn())
const useCompare = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/queries', () => ({ useStats, useProfile: () => ({ data: undefined }) }))
vi.mock('@/routes/stats/kit/analytics', async (load) => ({
  ...(await load<typeof import('@/routes/stats/kit/analytics')>()),
  useCompare,
}))

const answer = (data: unknown) => ({ data, isPending: false, isError: false, error: null })

describe('TrendsCard', () => {
  beforeEach(() => {
    useStats.mockImplementation((dimension: string) =>
      answer({
        dimension,
        buckets: [],
        total:
          dimension === 'performance_by_speed'
            ? { key: 'total', games: 40, score: 0.5, blunders_per_game: 2, blunders_per_100_moves: 5.8 }
            : { key: 'total', avg_win_loss: 3.1 },
      }),
    )
    // Longer games than before: more blunders in each of them, and fewer per move.
    useCompare.mockReturnValue(
      answer({ delta: { total: { blunders_per_game: 0.3, blunders_per_100_moves: -1.1, score: 0.1 } } }),
    )
  })

  it('counts blunders per 100 moves, as Stats does, and reads the movement off that', () => {
    render(<TrendsCard />)
    const row = screen.getByText('Blunders per 100 moves').parentElement!
    expect(within(row).getByText('5.8')).toBeInTheDocument()
    expect(within(row).getByText('−1.1')).toHaveClass('text-good')
    expect(screen.getByText(/^Fewer blunders and more points/)).toBeInTheDocument()
  })
})
