import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'

import type { CorrespondenceSearch } from '@/lib/api/types'
import { I18nProvider } from '@/lib/i18n/I18nProvider'

import { RunningNow } from './RunningNow'

const LOOK: CorrespondenceSearch = {
  id: 1,
  node_id: 9,
  game_id: null,
  engine_id: 1,
  engine_name: 'Stockfish 17',
  kind: 'task',
  status: 'queued',
  warm: false,
  multipv: 3,
}

it('says how big a quick look is, in nodes or in the time a refresh gives it', () => {
  render(
    <I18nProvider>
      <MemoryRouter>
        <RunningNow
          searches={[
            { ...LOOK, limit_nodes: 40_000_000 },
            { ...LOOK, id: 2, limit_nodes: null, limit_seconds: 300 },
          ]}
          games={[]}
          status={undefined}
          now={0}
        />
      </MemoryRouter>
    </I18nProvider>,
  )
  expect(screen.getByTestId('running-search-1')).toHaveTextContent('up to 40M nodes')
  expect(screen.getByTestId('running-search-2')).toHaveTextContent('up to 5m')
})

it('links each card to the position its engine is working on', () => {
  render(
    <I18nProvider>
      <MemoryRouter>
        <RunningNow
          searches={[{ ...LOOK, id: 3, game_id: 7, node_id: 42 }]}
          games={[
            {
              game_id: 7,
              white: 'Baum',
              black: 'Kowalski',
              owner_color: 'white',
              source: 'iccf',
              result: '*',
              state: 'ongoing',
              finished: false,
              ply_count: 10,
              move_number: 6,
              to_move: 'white',
              your_move: true,
              moves_uci: [],
              moves_san: [],
              start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
              created_at: '',
              updated_at: '',
            },
          ]}
          status={undefined}
          now={0}
        />
      </MemoryRouter>
    </I18nProvider>,
  )
  expect(screen.getByRole('link')).toHaveAttribute('href', '/correspondence/7?node=42')
})
