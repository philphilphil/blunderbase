import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/lib/i18n/I18nProvider'
import type { CorrespondenceTreeNode } from '@/lib/api/types'

import { TaskDialog, type TaskVerb } from './TaskDialog'

const NODE: CorrespondenceTreeNode = {
  id: 7,
  game_id: 1,
  parent_id: 1,
  uci: 'e2e4',
  san: 'e4',
  epd: 'epd',
  ply: 1,
  rank: 0,
  played: false,
  conditional: false,
  collapsed: false,
  comment: '',
  fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  turn: 'black',
  frame: 'white',
  evals: [],
  searches: [],
  disagree: false,
  flags: {},
  children: [],
}

function draw(verb: TaskVerb) {
  const onQueue = vi.fn()
  render(
    <I18nProvider>
      <TaskDialog
        verb={verb}
        node={NODE}
        engines={[{ engine_id: 1, name: 'Stockfish 18', default: true, search_trouble: null }]}
        pending={false}
        error={null}
        onQueue={onQueue}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  return onQueue
}

describe('TaskDialog', () => {
  it('asks a refresh below which depth and for how long', async () => {
    const onQueue = draw('refresh')
    const depth = screen.getByLabelText('Depth')
    const minutes = screen.getByLabelText('Minutes')
    expect(depth).toHaveValue(30)
    expect(minutes).toHaveValue(5)
    await userEvent.clear(depth)
    await userEvent.type(depth, '42')
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '10')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(onQueue).toHaveBeenCalledWith(1, { depth: 42, minutes: 10 })
  })

  it('takes an emptied box as the number it opened on', async () => {
    const onQueue = draw('refresh')
    await userEvent.clear(screen.getByLabelText('Depth'))
    await userEvent.clear(screen.getByLabelText('Minutes'))
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(onQueue).toHaveBeenCalledWith(1, { depth: 30, minutes: 5 })
  })

  it('asks a single task for nothing but the engine', () => {
    draw('task')
    expect(screen.queryByLabelText('Depth')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Minutes')).not.toBeInTheDocument()
  })
})
