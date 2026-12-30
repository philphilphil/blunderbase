import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createQueryClient } from '@/app/queryClient'
import { getCorrespondenceSearchOptions } from '@/lib/api/endpoints'
import { I18nProvider } from '@/lib/i18n/I18nProvider'
import type {
  CorrespondenceSearchEngine,
  CorrespondenceSearchOptions,
  CorrespondenceTreeNode,
} from '@/lib/api/types'

import { SearchDialog } from './SearchDialog'

vi.mock('@/lib/api/endpoints', async (original) => ({
  ...(await original<typeof import('@/lib/api/endpoints')>()),
  getCorrespondenceSearchOptions: vi.fn(),
}))

/** Stockfish has both options and has searched before; Leela has threads and no hash. */
const OPTIONS: Record<number, CorrespondenceSearchOptions> = {
  1: {
    engine_id: 1,
    cores: 8,
    threads: { own: 2, last: 6, min: 1, max: 1024 },
    hash_mb: { own: 64, last: null, min: 1, max: 4096 },
  },
  2: { engine_id: 2, cores: 8, threads: { own: 0, last: null, min: 0, max: 128 }, hash_mb: null },
}

beforeEach(() => {
  vi.mocked(getCorrespondenceSearchOptions).mockReset()
  vi.mocked(getCorrespondenceSearchOptions).mockImplementation(async (id) => OPTIONS[id])
})

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function child(id: number, uci: string, san: string): CorrespondenceTreeNode {
  return {
    id,
    game_id: 1,
    parent_id: 1,
    uci,
    san,
    epd: `epd-${id}`,
    ply: 1,
    rank: id - 1,
    played: false,
    conditional: false,
    collapsed: false,
    comment: '',
    fen: START,
    turn: 'black',
    frame: 'white',
    evals: [],
    searches: [],
    disagree: false,
    flags: {},
    children: [],
  }
}

const ROOT: CorrespondenceTreeNode = {
  id: 1,
  game_id: 1,
  parent_id: null,
  uci: null,
  san: null,
  epd: 'root',
  ply: 0,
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
  children: [child(2, 'e2e4', 'e4'), child(3, 'd2d4', 'd4')],
}

const ENGINES = [
  { engine_id: 1, name: 'Stockfish 17', version: '17', default: true, search_trouble: null },
  { engine_id: 2, name: 'Leela 0.31', version: '0.31', search_trouble: null },
  {
    engine_id: 9,
    name: 'Stockfish 17',
    runner_id: 4,
    host: "runner 'gpu-box'",
    search_trouble: "'Stockfish 17' lives on runner 'gpu-box', and correspondence searches run on this host only for now",
  },
]

/**
 * A choice in the engine or the limit picker (`components/engine-dialog`): both are the
 * one-of-N `Segmented`, so each choice is a radio.
 */
function choice(name: string | RegExp): HTMLElement {
  return screen.getByRole('radio', { name })
}

function draw(
  engines: CorrespondenceSearchEngine[] = ENGINES,
  onStart = vi.fn(),
  client = new QueryClient(),
) {
  render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <SearchDialog
          node={ROOT}
          engines={engines}
          defaultMultipv={3}
          pending={false}
          error={null}
          onStart={onStart}
          onClose={() => {}}
        />
      </I18nProvider>
    </QueryClientProvider>,
  )
  return onStart
}

/** Press Start once the engine has said what it can be given; until then the button is shut. */
async function start() {
  const button = screen.getByRole('button', { name: /Start searching/ })
  await waitFor(() => expect(button).toBeEnabled())
  await userEvent.click(button)
}

describe('SearchDialog', () => {
  it('opens on the threads of the last search and the engine’s own hash', async () => {
    const onStart = draw()
    expect(await screen.findByDisplayValue('6')).toBe(screen.getByLabelText('Threads'))
    expect(screen.getByLabelText('Hash (MB)')).toHaveValue('64')
    await start()
    // The hash is the engine's own, so the search goes on following the engine.
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ threads: 6, hash_mb: null }))
  })

  it('asks again each time it opens: the engine may have been edited in between', async () => {
    const client = createQueryClient()
    draw(ENGINES, vi.fn(), client)
    expect(await screen.findByDisplayValue('64')).toBeInTheDocument()
    cleanup()
    vi.mocked(getCorrespondenceSearchOptions).mockResolvedValue({
      ...OPTIONS[1],
      hash_mb: { own: 2048, last: null, min: 1, max: 4096 },
    })
    // Let go of a moment after the dialog is, and long before the next one is opened.
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0))
    draw(ENGINES, vi.fn(), client)
    expect(screen.getByRole('button', { name: /Start searching/ })).toBeDisabled()
    expect(await screen.findByDisplayValue('2048')).toBeInTheDocument()
  })

  it('sends what is typed, and an emptied box as the engine’s own', async () => {
    const onStart = draw()
    await screen.findByDisplayValue('6')
    await userEvent.clear(screen.getByLabelText('Threads'))
    expect(screen.getByLabelText('Threads')).toHaveAttribute('placeholder', '2')
    await userEvent.clear(screen.getByLabelText('Hash (MB)'))
    await userEvent.type(screen.getByLabelText('Hash (MB)'), '2048')
    await start()
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ threads: null, hash_mb: 2048 }))
  })

  it('does not start on a number the engine would refuse', async () => {
    const onStart = draw()
    await screen.findByDisplayValue('6')
    await userEvent.clear(screen.getByLabelText('Hash (MB)'))
    await userEvent.type(screen.getByLabelText('Hash (MB)'), '9000{Enter}')
    expect(screen.getByLabelText('Hash (MB)')).toHaveAccessibleDescription('at most 4096')
    expect(screen.getByRole('button', { name: /Start searching/ })).toBeDisabled()
    expect(onStart).not.toHaveBeenCalled()
  })

  it('warns about more threads than cores, and lets them through', async () => {
    const onStart = draw()
    await screen.findByDisplayValue('6')
    expect(screen.queryByText(/This machine has/)).not.toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Threads'))
    await userEvent.type(screen.getByLabelText('Threads'), '12')
    expect(screen.getByText(/This machine has 8 cores/)).toBeInTheDocument()
    await start()
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ threads: 12 }))
  })

  it('shows each engine its own fields, and forgets what was typed for another', async () => {
    const onStart = draw()
    await screen.findByDisplayValue('6')
    await userEvent.type(screen.getByLabelText('Threads'), '4')
    await userEvent.click(choice(/Leela 0.31/))
    expect(await screen.findByDisplayValue('0')).toBe(screen.getByLabelText('Threads'))
    expect(screen.queryByLabelText('Hash (MB)')).not.toBeInTheDocument()
    await start()
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ engine_id: 2, threads: null, hash_mb: null }),
    )
  })

  it('asks a runner’s engine for neither: it is started over there with its own', async () => {
    const onStart = draw([{ ...ENGINES[2], search_trouble: null }])
    expect(screen.queryByLabelText('Threads')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Hash (MB)')).not.toBeInTheDocument()
    await start()
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ threads: null, hash_mb: null }))
    expect(getCorrespondenceSearchOptions).not.toHaveBeenCalled()
  })

  it('still starts where the engine could not be asked', async () => {
    vi.mocked(getCorrespondenceSearchOptions).mockRejectedValue(new Error('gone'))
    const onStart = draw()
    await start()
    expect(screen.queryByLabelText('Threads')).not.toBeInTheDocument()
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ threads: null, hash_mb: null }))
  })

  it('leaves the engine’s own hash off its name, where the field says another', async () => {
    draw([{ ...ENGINES[0], hash_mb: 64 }])
    await screen.findByDisplayValue('6')
    expect(screen.queryByText('64 MB')).not.toBeInTheDocument()
  })

  it('opens on an hour: the default engine, and sixty minutes as seconds', async () => {
    const onStart = draw()
    await start()
    expect(onStart).toHaveBeenCalledWith({
      node_id: 1,
      engine_id: 1,
      multipv: null,
      limit_depth: null,
      limit_nodes: null,
      limit_seconds: 3600,
      root_moves: null,
      threads: 6,
      hash_mb: null,
    })
  })

  it('shows a runner’s engine greyed with the reason, rather than hiding it', async () => {
    draw()
    const remote = choice(/gpu-box/)
    expect(remote).toBeDisabled()
    expect(remote).toHaveAttribute('title', expect.stringContaining('run on this host only'))
  })

  it('opens on the first engine that can search when the default cannot', async () => {
    const onStart = draw([
      { ...ENGINES[2], default: true },
      { engine_id: 2, name: 'Leela 0.31', search_trouble: null },
    ])
    await start()
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ engine_id: 2 }))
  })

  it('Nothing is a choice: no limit at all', async () => {
    const onStart = draw()
    await userEvent.click(choice('Nothing'))
    await start()
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ limit_depth: null, limit_nodes: null, limit_seconds: null }),
    )
  })

  it('carries the chosen engine, the line count and one limit', async () => {
    const onStart = draw()
    await userEvent.click(choice(/Leela 0.31/))
    await userEvent.type(screen.getByLabelText('Lines'), '4')
    await userEvent.click(choice('Depth'))
    expect(screen.getByLabelText('Limit')).toHaveValue(45)
    await userEvent.clear(screen.getByLabelText('Limit'))
    await userEvent.type(screen.getByLabelText('Limit'), '50')
    await start()

    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        engine_id: 2,
        multipv: 4,
        limit_depth: 50,
        limit_nodes: null,
        limit_seconds: null,
      }),
    )
  })

  it('sends the picked moves as root_moves, in UCI', async () => {
    const onStart = draw()
    const moves = screen.getByRole('group', { name: 'Only these moves' })
    await userEvent.click(within(moves).getByRole('button', { name: 'd4' }))
    await start()

    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ root_moves: ['d2d4'] }))
  })

  it('searches every move again once the last pick is taken back', async () => {
    const onStart = draw()
    const moves = screen.getByRole('group', { name: 'Only these moves' })
    await userEvent.click(within(moves).getByRole('button', { name: 'd4' }))
    await userEvent.click(within(moves).getByRole('button', { name: 'd4' }))
    await start()

    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ root_moves: null }))
  })
})
