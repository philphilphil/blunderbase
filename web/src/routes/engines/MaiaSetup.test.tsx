import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type { MaiaModel } from '@/lib/api/types'

import { FakeSocket, stubFetch } from './engines.fixtures'
import { MaiaSetup } from './MaiaSetup'

const PAGE = 'https://huggingface.co/UofTCSSLab/Maia3-'

const EMPTY: MaiaModel = {
  sizes: [
    { size: 'small', bytes: 20_968_049, guessed: 0.559, page: `${PAGE}5M` },
    { size: 'medium', bytes: 91_799_307, guessed: 0.567, page: `${PAGE}23M` },
    { size: 'large', bytes: 315_651_851, guessed: 0.573, page: `${PAGE}79M` },
  ],
  installed: null,
  other_engine: null,
  elsewhere: null,
  download: null,
  error: null,
}
const DOWNLOADING: MaiaModel = {
  ...EMPTY,
  download: { size: 'medium', received: 45_000_000, bytes: 91_799_307 },
}
const SPEED = { seconds: { small: 0.8, medium: 2.6, large: 130 } }

function draw(
  model: MaiaModel,
  routes: Record<string, unknown> = {},
  place: 'settings' | 'engines' = 'settings',
) {
  const fetchMock = stubFetch({
    '/api/maia/model': model,
    '/api/maia/model/speed': SPEED,
    'POST /api/maia/model': DOWNLOADING,
    'DELETE /api/maia/model/download': EMPTY,
    '/api/analysis/maia-fill/status': { missing_games: 12, configured: [1500] },
    'POST /api/analysis/maia-fill': { queued: 12, already_complete: 0 },
    ...routes,
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { container } = render(
    <Providers client={client}>
      <MemoryRouter>
        <MaiaSetup place={place} />
      </MemoryRouter>
    </Providers>,
  )
  const sent = (method: string, path: string) =>
    fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith(path) && (init?.method ?? 'GET') === method)
      .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : null))
  return { sent, client, container }
}

beforeEach(() => vi.stubGlobal('WebSocket', FakeSocket))
afterEach(() => vi.unstubAllGlobals())

describe('setting up the built-in Maia', () => {
  it('compares the three sizes, with the time measured there', async () => {
    draw(EMPTY)
    const small = await screen.findByRole('row', { name: /Small/ })
    expect(small).toHaveTextContent('21 MB')
    expect(small).toHaveTextContent('55.9 %')
    await waitFor(() => expect(small).toHaveTextContent('<1 s'))
    expect(screen.getByRole('row', { name: /Medium/ })).toHaveTextContent('~3 s')
    expect(screen.getByRole('row', { name: /Large/ })).toHaveTextContent('~2 min')
  })

  it('starts with the smallest and downloads the one that was picked', async () => {
    const { sent } = draw(EMPTY)
    expect(await screen.findByRole('radio', { name: 'Small' })).toBeChecked()
    await userEvent.click(screen.getByText('92 MB'))
    expect(screen.getByRole('radio', { name: 'Medium' })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Download 92 MB' }))
    expect(sent('POST', '/maia/model')).toEqual([{ size: 'medium' }])
    expect(await screen.findByText(/Medium, 45 of 92 MB/)).toBeInTheDocument()
  })

  it('credits the Maia team and links the very model that would be downloaded', async () => {
    draw(EMPTY)
    const team = await screen.findByRole('link', { name: 'Maia team' })
    expect(team).toHaveAttribute('href', 'https://www.maiachess.com')
    const source = screen.getByRole('link', { name: 'Hugging Face' })
    expect(source).toHaveAttribute('href', `${PAGE}5M`)
    expect(source).toHaveAttribute('target', '_blank')
    await userEvent.click(screen.getByRole('radio', { name: 'Large' }))
    expect(source).toHaveAttribute('href', `${PAGE}79M`)
  })

  it('leaves the times out where the test failed', async () => {
    draw(EMPTY, { '/api/maia/model/speed': { status: 500, body: { error: 'x', detail: 'x' } } })
    expect(await screen.findByText(/could not be tested/)).toBeInTheDocument()
    expect(screen.queryByText(/time per game/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download 21 MB' })).toBeEnabled()
  })

  it('shows how far the download is, and stops it', async () => {
    const { sent } = draw(DOWNLOADING)
    expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '45000000')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(sent('DELETE', '/maia/model/download')).toHaveLength(1)
    expect(await screen.findByRole('button', { name: 'Download 21 MB' })).toBeInTheDocument()
  })

  it('says why a download did not arrive, with the sizes still there to try again', async () => {
    draw({ ...EMPTY, error: 'network' })
    expect(await screen.findByRole('alert')).toHaveTextContent('huggingface.co')
    expect(screen.getByRole('button', { name: 'Download 21 MB' })).toBeEnabled()
  })

  it('folds into one line once it runs, and offers the older games', async () => {
    const { sent } = draw({ ...EMPTY, installed: 'small' })
    expect(await screen.findByText('Maia is ready')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Add to my older games' }))
    expect(sent('POST', '/analysis/maia-fill')).toEqual([{}])
    expect(await screen.findByRole('status')).toHaveTextContent('in the queue')
  })

  it('offers no older games where every game has its predictions', async () => {
    draw(
      { ...EMPTY, installed: 'small' },
      { '/api/analysis/maia-fill/status': { missing_games: 0, configured: [1500] } },
    )
    await screen.findByText('Maia is ready')
    await waitFor(() => expect(screen.queryByText('Add to my older games')).not.toBeInTheDocument())
  })

  it('changes the size, and measures nothing until it is asked to', async () => {
    const { sent } = draw({ ...EMPTY, installed: 'small' }, {}, 'engines')
    const change = await screen.findByRole('button', { name: 'Change size…' })
    expect(sent('GET', '/maia/model/speed')).toHaveLength(0)
    await userEvent.click(change)
    const table = screen.getByRole('table')
    expect(within(table).getByRole('row', { name: /Small/ })).toHaveTextContent('in use')
    expect(screen.getByRole('button', { name: 'In use' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('names the machine the games are analysed on instead of offering a download', async () => {
    draw({ ...EMPTY, elsewhere: { name: 'gaming-pc', browser: false } })
    expect(await screen.findByText(/analysed on gaming-pc/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'How to set it up' })).toHaveAttribute(
      'href',
      '/manual/operate/engines/#maia',
    )
  })

  it('stays away where the owner has a Maia engine of their own', async () => {
    const { container, client } = draw({ ...EMPTY, other_engine: 'lc0' })
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(container).toBeEmptyDOMElement()
  })
})
