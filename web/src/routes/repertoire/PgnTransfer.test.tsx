import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'

import { PgnTransfer } from './PgnTransfer'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** The two PGN endpoints. `refuse` makes the import a 422, as an unreadable file is. */
function stubApi({ refuse = false }: { refuse?: boolean } = {}) {
  const seen: { url: string; method: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      seen.push({
        url,
        method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      })
      if (method === 'PUT') {
        return refuse
          ? json({ error: 'repertoire_invalid_line', detail: 'the PGN holds no moves' }, 422)
          : json({ color: 'white', moves: 3, replaced: 12 })
      }
      return new Response('1. e4 *\n', {
        status: 200,
        headers: {
          'content-type': 'application/x-chess-pgn',
          'content-disposition': 'attachment; filename="blunderbase-repertoire-white.pgn"',
        },
      })
    }),
  )
  return seen
}

function renderTransfer(total: number, onImported = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <PgnTransfer color="white" total={total} onImported={onImported} />
    </Providers>,
  )
  return onImported
}

async function choose(user: ReturnType<typeof userEvent.setup>, text = '1. e4 e5 2. Nf3 *') {
  const file = new File([text], 'italian.pgn', { type: 'application/x-chess-pgn' })
  await user.upload(screen.getByTestId('repertoire-pgn-input'), file)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PgnTransfer', () => {
  it('downloads the repertoire as a PGN file', async () => {
    const seen = stubApi()
    const saved = vi.fn(() => 'blob:x')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: saved, revokeObjectURL: vi.fn() }))
    const user = userEvent.setup()
    renderTransfer(12)

    await user.click(screen.getByRole('button', { name: 'PGN' }))
    await user.click(screen.getByRole('menuitem', { name: 'Export as PGN' }))

    await waitFor(() => expect(saved).toHaveBeenCalled())
    expect(seen[0].url).toContain('/repertoire/white/pgn')
    expect(seen[0].method).toBe('GET')
  })

  it('has nothing to export from an empty repertoire', async () => {
    stubApi()
    const user = userEvent.setup()
    renderTransfer(0)

    await user.click(screen.getByRole('button', { name: 'PGN' }))

    expect(screen.getByRole('menuitem', { name: 'Export as PGN' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Import from PGN…' })).toBeEnabled()
  })

  it('writes nothing until the warning is confirmed', async () => {
    const seen = stubApi()
    const user = userEvent.setup()
    const onImported = renderTransfer(12)

    await choose(user)

    const dialog = await screen.findByRole('dialog', { name: 'Replace your white repertoire?' })
    expect(dialog).toHaveTextContent('italian.pgn')
    expect(dialog).toHaveTextContent('All 12 moves and their comments will be deleted.')
    expect(dialog).toHaveTextContent('This cannot be undone.')
    expect(seen).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(seen).toHaveLength(0)
    expect(onImported).not.toHaveBeenCalled()
  })

  it('replaces the repertoire with the file once confirmed', async () => {
    const seen = stubApi()
    const user = userEvent.setup()
    const onImported = renderTransfer(12)

    await choose(user)
    await user.click(await screen.findByRole('button', { name: 'Delete and replace' }))

    await waitFor(() => expect(onImported).toHaveBeenCalled())
    expect(seen).toHaveLength(1)
    expect(seen[0].method).toBe('PUT')
    expect(seen[0].url).toContain('/repertoire/white/pgn')
    expect(seen[0].body).toEqual({ pgn: '1. e4 e5 2. Nf3 *' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers the export from inside the warning', async () => {
    const seen = stubApi()
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
    )
    const user = userEvent.setup()
    renderTransfer(12)

    await choose(user)
    await user.click(await screen.findByRole('button', { name: 'Export the current one first' }))

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0].method).toBe('GET')
    // Still open: exporting first is a step before the decision, not the decision.
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('says nothing was changed when the file is refused, and stays open', async () => {
    stubApi({ refuse: true })
    const user = userEvent.setup()
    const onImported = renderTransfer(12)

    await choose(user)
    await user.click(await screen.findByRole('button', { name: 'Delete and replace' }))

    expect(await screen.findByText(/Nothing was changed\./)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('the PGN holds no moves')
    expect(onImported).not.toHaveBeenCalled()
  })

  it('imports into an empty repertoire without the warning about deleting', async () => {
    stubApi()
    const user = userEvent.setup()
    const onImported = renderTransfer(0)

    await choose(user)

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('nothing is lost')
    expect(dialog).not.toHaveTextContent('will be deleted')
    await user.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(onImported).toHaveBeenCalled())
  })

  it('refuses a file with nothing in it before asking anything', async () => {
    const seen = stubApi()
    const user = userEvent.setup()
    renderTransfer(12)

    await choose(user, '   ')

    expect(await screen.findByRole('alert')).toHaveTextContent('That file carried no PGN.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(seen).toHaveLength(0)
  })
})
