import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'

import { ClaudeApp } from './ClaudeApp'

const saveDownload = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/client', async (original) => ({
  ...(await original<typeof import('@/lib/api/client')>()),
  saveDownload,
}))

function renderAt(origin: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <Providers client={client}>
      <ClaudeApp origin={origin} />
    </Providers>,
  )
}

function stubDownload(answer: () => Response) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (!path.endsWith('/claude-extension')) return new Response('{}', { status: 200 })
      calls.push(`${init?.method} ${path}`)
      return answer()
    }),
  )
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
  saveDownload.mockReset()
})

describe('ClaudeApp', () => {
  it('hands out the extension where Claude cannot reach the address itself', async () => {
    const calls = stubDownload(
      () =>
        new Response('PK', {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="blunderbase.mcpb"' },
        }),
    )
    renderAt('http://127.0.0.1:8765')

    expect(screen.getByRole('heading', { name: 'Claude app' })).toBeInTheDocument()
    expect(screen.queryByText(/custom connector/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Download extension' }))

    await vi.waitFor(() => expect(saveDownload).toHaveBeenCalledTimes(1))
    expect(saveDownload.mock.calls[0]![0].filename).toBe('blunderbase.mcpb')
    expect(calls).toEqual(['POST /api/claude-extension'])
  })

  it('gives the connector its address on the internet, and keeps the extension as a way out', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderAt('https://chess.example.com')

    expect(screen.getByText(/add a custom connector with this address/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Copy address' }))
    expect(writeText).toHaveBeenCalledWith('https://chess.example.com/mcp')
    expect(screen.getByRole('button', { name: 'Download extension' })).toBeInTheDocument()
  })

  it('says why a download failed instead of doing nothing', async () => {
    stubDownload(
      () =>
        new Response(JSON.stringify({ error: 'internal', detail: 'the disk is on fire' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
    )
    renderAt('http://127.0.0.1:8765')

    await userEvent.click(screen.getByRole('button', { name: 'Download extension' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('the disk is on fire')
    expect(saveDownload).not.toHaveBeenCalled()
  })
})
