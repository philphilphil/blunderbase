import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/lib/i18n/I18nProvider'
import type { CorrespondenceTreeNode } from '@/lib/api/types'

import { ExpandDialog, expansionLevels } from './ExpandDialog'

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function node(patch: Partial<CorrespondenceTreeNode> = {}): CorrespondenceTreeNode {
  return {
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
    fen: FEN,
    turn: 'black',
    frame: 'white',
    chosen_engine_id: 1,
    evals: [
      {
        engine_id: 1,
        engine_name: 'Stockfish 17',
        cp: 20,
        depth: 40,
        best_lines: ['e7e5', 'c7c5', 'e7e6'].map((uci, index) => ({
          multipv: index + 1,
          cp: 20 + index,
          pv: [uci],
        })),
      },
    ],
    searches: [],
    disagree: false,
    flags: {},
    children: [],
    ...patch,
  }
}

const ENGINES = [
  { engine_id: 1, name: 'Stockfish 17', default: true, host: 'this host', search_trouble: null },
  {
    engine_id: 9,
    name: 'Stockfish 17',
    runner_id: 4,
    host: "runner 'gpu-box'",
    search_trouble: "'Stockfish 17' lives on runner 'gpu-box', and correspondence searches run on this host only for now",
  },
]

function draw(overrides: Partial<Parameters<typeof ExpandDialog>[0]> = {}) {
  const props = {
    node: node(),
    engines: ENGINES,
    defaultWidth: 3,
    pending: false,
    error: null,
    onExpand: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
  render(
    <I18nProvider>
      <ExpandDialog {...props} />
    </I18nProvider>,
  )
  return props
}

describe('the expand dialog', () => {
  it('sends a blank width as null, which is the deployment’s line count', async () => {
    const props = draw()
    expect(screen.getByLabelText('Moves per position')).toHaveAttribute('placeholder', '3')
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(props.onExpand).toHaveBeenCalledWith({
      width: null,
      stages: 1,
      tasks: true,
      engine_id: 1,
    })
  })

  it('sends the moves per position and the levels that were chosen', async () => {
    const props = draw()
    await userEvent.type(screen.getByLabelText('Moves per position'), '4')
    await userEvent.click(screen.getByRole('radio', { name: '2' }))
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(props.onExpand).toHaveBeenCalledWith({ width: 4, stages: 2, tasks: true, engine_id: 1 })
  })

  it('offers a runner’s engine for the tasks, which a search could never use', async () => {
    // A task is ordinary queue work: the remote engine is live here, with its host beside
    // it, where the search dialog would grey it out.
    const props = draw()
    // The engine picker is the one-of-N `Segmented`: each engine is a radio.
    const remote = screen.getByRole('radio', { name: /gpu-box/ })
    expect(remote).toBeEnabled()
    await userEvent.click(remote)
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(props.onExpand).toHaveBeenCalledWith(expect.objectContaining({ engine_id: 9 }))
  })

  it('can put the moves in the tree and calculate nothing, and then asks for no engine', async () => {
    const props = draw()
    expect(screen.getByText(/It takes every quick look/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Take a quick look at each' }))
    // The engine picker goes with its hint, whatever role the picker itself carries.
    expect(screen.queryByText(/It takes every quick look/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(props.onExpand).toHaveBeenCalledWith({
      width: null,
      stages: 1,
      tasks: false,
      engine_id: null,
    })
  })

  it('says how many positions the two numbers come to, because nobody does that sum', async () => {
    draw()
    expect(screen.getByText('3 positions.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: '3' }))
    expect(screen.getByText('3 + 9 + 27 = 39 positions.')).toBeInTheDocument()
    expect(expansionLevels(5, 3)).toEqual([5, 25, 125])
  })

  it('counts one level of known moves when nothing is to be calculated', async () => {
    draw()
    await userEvent.type(screen.getByLabelText('Moves per position'), '5')
    await userEvent.click(screen.getByRole('radio', { name: '3' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Take a quick look at each' }))
    expect(screen.getByText('3 positions.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '1' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '3' })).toBeDisabled()
  })

  it('says that a position with fewer lines than asked for is looked at again first', async () => {
    draw()
    expect(screen.queryByText(/gets a quick look first/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Moves per position'), '5')
    expect(screen.getByText(/Fewer moves than that are known here/)).toBeInTheDocument()
  })

  it('warns that a position no engine has judged expands only when its task answers', () => {
    draw({ node: node({ evals: [] }) })
    expect(screen.getByText(/gets a quick look first/)).toBeInTheDocument()
  })

  it('promises no more positions than the position has moves', async () => {
    // Black's king has g8 and nothing else.
    draw({ node: node({ fen: '7k/R7/8/8/8/8/8/1R5K b - - 0 1' }) })
    expect(screen.getByText('1 position.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: '2' }))
    expect(screen.getByText('1 + 3 = 4 positions.')).toBeInTheDocument()
  })

  it('does not ask the server for moves nobody has found', async () => {
    const props = draw({ node: node({ evals: [] }) })
    await userEvent.click(screen.getByRole('checkbox', { name: 'Take a quick look at each' }))
    expect(screen.getByText(/there is nothing to add without a quick look/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Moves per position'), '2{Enter}')
    expect(props.onExpand).not.toHaveBeenCalled()
  })
})
