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
