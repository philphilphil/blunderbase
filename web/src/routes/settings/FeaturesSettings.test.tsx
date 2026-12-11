import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { SERVER_CAPABILITIES, type AppSettings, type AppSettingsUpdate } from '@/lib/api/types'
import { RuntimeCapabilitiesProvider } from '@/lib/runtime/RuntimeCapabilitiesProvider'

import { FeaturesSettings } from './FeaturesSettings'

class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  close() {}
}

/** A fresh installation: nothing switched on, and a budget a PUT must not wipe. */
const FRESH: AppSettings = {
  maia_target_elo: 1500,
  maia_elos: [1500, 1800],
  maia_on_analysis: null,
  maia_both_sides: null,
  analysis_nodes: 111_000,
  analysis_multipv: null,
  inaccuracy_threshold: null,
  mistake_threshold: null,
  blunder_threshold: null,
  correspondence_multipv: 4,
}

let stored: AppSettings
let sent: AppSettingsUpdate[]

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function draw(wrap: (page: ReactNode) => ReactNode = (page) => page) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter>{wrap(<FeaturesSettings />)}</MemoryRouter>
    </Providers>,
  )
}

beforeEach(() => {
  stored = { ...FRESH }
  sent = []
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/api/settings')) return json({})
      if ((init?.method ?? 'GET') === 'PUT') {
        const body = JSON.parse(String(init?.body)) as AppSettingsUpdate
        sent.push(body)
        stored = { ...stored, ...body } as AppSettings
      }
      return json(stored)
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Features section of Settings › General', () => {
  it('lists correspondence, the assistant and the repertoire, each off on a fresh install', async () => {
    draw()
    const switches = await screen.findAllByRole('switch')
    expect(switches.map((control) => control.getAttribute('aria-label'))).toEqual([
      'Correspondence',
      'AI assistant',
      'Repertoire',
    ])
    for (const control of switches) expect(control).toHaveAttribute('aria-checked', 'false')
    // One sentence each on what it gives you.
    expect(screen.getByText(/adds its panels to the Board/)).toBeInTheDocument()
    expect(screen.getByText(/Lets Claude or any MCP client read this database/)).toBeInTheDocument()
    expect(screen.getByText(/It has no drills/)).toBeInTheDocument()
  })

  it('saves the repertoire switch with the others carried along', async () => {
    stored = { ...FRESH, assistant_enabled: 1 }
    draw()
    await userEvent.click(await screen.findByRole('switch', { name: 'Repertoire' }))

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      repertoire_enabled: 1,
      assistant_enabled: 1,
      analysis_nodes: 111_000,
    })
  })

  it('saves a switch as it is thrown, carrying every other setting along', async () => {
    draw()
    const assistant = await screen.findByRole('switch', { name: 'AI assistant' })
    await userEvent.click(assistant)

    await waitFor(() => expect(sent).toHaveLength(1))
    // A PUT is a replace: the analysis budget and the Maia levels ride along untouched.
    expect(sent[0]).toMatchObject({
      assistant_enabled: 1,
      analysis_nodes: 111_000,
      maia_elos: [1500, 1800],
      correspondence_multipv: 4,
      correspondence_enabled: null,
    })
    await waitFor(() => expect(assistant).toHaveAttribute('aria-checked', 'true'))

    await userEvent.click(screen.getByRole('switch', { name: 'Correspondence' }))
    await waitFor(() => expect(sent).toHaveLength(2))
    // The second save starts from what the first one stored, so the assistant stays on.
    expect(sent[1]).toMatchObject({ assistant_enabled: 1, correspondence_enabled: 1 })
  })

  it('switches a feature off again', async () => {
    stored = { ...FRESH, correspondence_enabled: 1 }
    draw()
    const correspondence = await screen.findByRole('switch', { name: 'Correspondence' })
    expect(correspondence).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(correspondence)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ correspondence_enabled: 0 })
  })

  it('has no assistant row where this installation serves no MCP', async () => {
    draw((page) => (
      <RuntimeCapabilitiesProvider
        capabilities={{ ...SERVER_CAPABILITIES, mcp: false, read_only: true, password_auth: false }}
      >
        {page}
      </RuntimeCapabilitiesProvider>
    ))
    await screen.findByRole('switch', { name: 'Correspondence' })
    expect(screen.queryByRole('switch', { name: 'AI assistant' })).not.toBeInTheDocument()
  })
})
