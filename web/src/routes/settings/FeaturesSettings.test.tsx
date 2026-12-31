import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import {
  SERVER_CAPABILITIES,
  type AppSettings,
  type AppSettingsUpdate,
  type MaiaModel,
} from '@/lib/api/types'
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

/** The built-in Maia, not set up yet; `MaiaSetup.test.tsx` has the rest of its states. */
const MODEL: MaiaModel = {
  sizes: [
    { size: 'small', bytes: 21_000_000, guessed: 0.56, page: 'https://huggingface.co/small' },
  ],
  installed: null,
  other_engine: null,
  elsewhere: null,
  download: null,
  error: null,
}

let stored: AppSettings
let sent: AppSettingsUpdate[]
/** What Maia left in the library, and whether a delete could shrink the file. */
let predictions: { positions: number; bytes: number }
let compacted: boolean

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
  predictions = { positions: 0, bytes: 0 }
  compacted = true
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/maia/predictions')) {
        const held = predictions
        if (init?.method !== 'DELETE') return json(held)
        predictions = { positions: 0, bytes: 0 }
        return json({ ...held, compacted })
      }
      if (String(input).endsWith('/api/maia/model')) return json(MODEL)
      if (String(input).endsWith('/api/maia/model/speed')) return json({ seconds: { small: 2 } })
      if (!String(input).endsWith('/api/settings')) return json({})
      if ((init?.method ?? 'GET') === 'PUT') {
        const body = JSON.parse(String(init?.body)) as AppSettingsUpdate
        sent.push(body)
        stored = { ...stored, ...body } as AppSettings
        // As the server does it: the previews do not outlive sharing.
        if (!stored.note_sharing_enabled) stored.note_previews_enabled = null
      }
      return json(stored)
    }),
  )
})

afterEach(() => {
  delete document.documentElement.dataset.shell
  vi.unstubAllGlobals()
})

describe('the Features section of Settings › General', () => {
  it('lists every optional feature, each off on a fresh install', async () => {
    draw()
    const switches = await screen.findAllByRole('switch')
    expect(switches.map((control) => control.getAttribute('aria-label'))).toEqual([
      'Correspondence',
      'AI assistant',
      'Repertoire',
      'Maia',
      // Its second step, the link previews, is not offered before sharing itself is on.
      'Note sharing',
    ])
    for (const control of switches) expect(control).toHaveAttribute('aria-checked', 'false')
    // One sentence each on what it gives you.
    expect(screen.getByText(/adds its panels to the Board/)).toBeInTheDocument()
    expect(screen.getByText(/Lets Claude or any MCP client read this database/)).toBeInTheDocument()
    expect(screen.getByText(/It has no drills/)).toBeInTheDocument()
  })

  it('offers to delete stored predictions only while Maia is off, and asks first', async () => {
    const user = userEvent.setup()
    stored = { ...FRESH, maia_enabled: 1 }
    predictions = { positions: 569_402, bytes: 80_000_000 }
    draw()
    const maia = await screen.findByRole('switch', { name: 'Maia' })
    expect(maia).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument()

    await user.click(maia)
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ maia_enabled: 0 }))
    expect(await screen.findByText(/80\.0 MB from when Maia was on/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete…' }))
    expect(predictions.positions).toBe(569_402)
    expect(screen.getByRole('dialog')).toHaveTextContent('engine analysis stay')
    await user.click(screen.getByRole('button', { name: 'Delete them' }))

    expect(await screen.findByText('Deleted 80.0 MB of predictions.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument()
  })

  it('says so when the library file could not be made smaller', async () => {
    const user = userEvent.setup()
    predictions = { positions: 2, bytes: 1200 }
    compacted = false
    draw()
    await user.click(await screen.findByRole('button', { name: 'Delete…' }))
    await user.click(screen.getByRole('button', { name: 'Delete them' }))
    expect(await screen.findByText(/keeps its size for now/)).toBeInTheDocument()
  })

  it('offers no delete where Maia left nothing', async () => {
    draw()
    await screen.findByRole('switch', { name: 'Maia' })
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/predictions'))).toBe(true),
    )
    expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument()
  })

  it('sets Maia up right under its switch, once that is on', async () => {
    draw()
    const maia = await screen.findByRole('switch', { name: 'Maia' })
    expect(screen.queryByText('Set up Maia')).not.toBeInTheDocument()
    await userEvent.click(maia)
    expect(await screen.findByText('Set up Maia')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download 21 MB' })).toBeEnabled()
  })

  it('leaves Maia’s switch out of a save that is about another one', async () => {
    stored = { ...FRESH, maia_enabled: 1 }
    draw()
    await userEvent.click(await screen.findByRole('switch', { name: 'Repertoire' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    // A runner may have switched it on since this page was read; the server keeps it.
    expect(sent[0]).not.toHaveProperty('maia_enabled')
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

  it('offers the link previews under note sharing, only while that is on', async () => {
    draw()
    const sharing = await screen.findByRole('switch', { name: 'Note sharing' })
    await userEvent.click(sharing)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ note_sharing_enabled: 1 })
    expect(sent[0]).not.toHaveProperty('note_previews_enabled')
    const previews = await screen.findByRole('switch', { name: 'Link previews' })
    expect(previews).toHaveAttribute('aria-checked', 'false')
    // The one thing somebody has to know before throwing it.
    expect(
      screen.getByText(/can see that note and its position without the password, and nothing else/),
    ).toBeInTheDocument()

    await waitFor(() => expect(previews).toBeEnabled())
    await userEvent.click(previews)
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toMatchObject({ note_previews_enabled: 1 })
    expect(sent[1]).not.toHaveProperty('note_sharing_enabled')

    // Switched off, sharing takes the previews with it, and they stay off when it is back.
    await waitFor(() => expect(sharing).toBeEnabled())
    await userEvent.click(sharing)
    await waitFor(() => expect(sent).toHaveLength(3))
    expect(sent[2]).toMatchObject({ note_sharing_enabled: 0 })
    await waitFor(() =>
      expect(screen.queryByRole('switch', { name: 'Link previews' })).not.toBeInTheDocument(),
    )
    await waitFor(() => expect(sharing).toBeEnabled())
    await userEvent.click(sharing)
    expect(await screen.findByRole('switch', { name: 'Link previews' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('has neither row of note sharing in the desktop app, and leaves both out of a save', async () => {
    document.documentElement.dataset.shell = 'desktop'
    stored = { ...FRESH, note_sharing_enabled: 1, note_previews_enabled: 1 }
    draw()
    await userEvent.click(await screen.findByRole('switch', { name: 'Repertoire' }))

    expect(screen.queryByRole('switch', { name: 'Note sharing' })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Link previews' })).not.toBeInTheDocument()
    await waitFor(() => expect(sent).toHaveLength(1))
    // Out of the save rather than carried along: this page may be older than the last change.
    expect(sent[0]).not.toHaveProperty('note_sharing_enabled')
    expect(sent[0]).not.toHaveProperty('note_previews_enabled')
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
