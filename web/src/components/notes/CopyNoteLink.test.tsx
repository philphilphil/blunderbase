import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '@/lib/api/keys'
import type { NoteResponse } from '@/lib/api/types'

import { CopyNoteLink } from './CopyNoteLink'

const NOTE: NoteResponse = {
  id: 12,
  text: 'Play c6 here.',
  tags: [],
  game_id: 7,
  ply: 24,
  created_at: '2026-08-01T10:00:00Z',
  updated_at: '2026-08-01T10:00:00Z',
}
const SIGNED = '/s/12-Ab3'
const ORIGIN = window.location.origin

let copied: string[]
/** What `GET /notes/12` answers, and whether it answers at all. */
let answer: () => Promise<Response>

function draw(
  switches: { note_sharing_enabled?: number; note_previews_enabled?: number },
  props: Partial<React.ComponentProps<typeof CopyNoteLink>> = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(queryKeys.settings(), { maia_target_elo: 1500, ...switches })
  render(
    <QueryClientProvider client={client}>
      <CopyNoteLink note={NOTE} place="game" variant="ghost" size="icon-xs" {...props} />
    </QueryClientProvider>,
  )
}

const icon = () => screen.getByRole('button', { name: 'Copy link to this note' })

/** After `userEvent.setup()`, which puts a clipboard of its own in place. */
function stubClipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  })
}

function setup() {
  const user = userEvent.setup()
  stubClipboard(async (text) => void copied.push(text))
  return user
}

beforeEach(() => {
  copied = []
  answer = async () =>
    new Response(JSON.stringify({ ...NOTE, share_url: SIGNED }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  vi.stubGlobal('fetch', vi.fn(() => answer()))
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'execCommand')
  delete document.documentElement.dataset.shell
})

describe('CopyNoteLink', () => {
  it('draws nothing while sharing is off, even with previews left on', () => {
    draw({ note_sharing_enabled: 0, note_previews_enabled: 1 })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('draws nothing in the desktop app, whatever a restored library has switched on', () => {
    document.documentElement.dataset.shell = 'desktop'
    draw({ note_sharing_enabled: 1, note_previews_enabled: 1 })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('copies the address in the game, says so, and asks the server nothing', async () => {
    const user = setup()
    draw({ note_sharing_enabled: 1 })
    await user.click(icon())

    expect(await screen.findByText('Link copied')).toHaveAttribute('role', 'status')
    expect(icon()).toHaveAttribute('title', 'Link copied')
    expect(copied).toEqual([`${ORIGIN}/games/7?ply=24&note=12`])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('copies the address on the Notes page from there', async () => {
    const user = setup()
    draw({ note_sharing_enabled: 1 }, { place: 'notes' })
    await user.click(icon())
    await waitFor(() => expect(copied).toEqual([`${ORIGIN}/notes?note=12`]))
  })

  it('fetches the signed address in a game with previews on, and waits for it', async () => {
    const user = setup()
    let arrive = () => {}
    const real = answer
    answer = () => new Promise((resolve) => (arrive = () => void real().then(resolve)))
    draw({ note_sharing_enabled: 1, note_previews_enabled: 1 })

    // Not the plain address in the meantime: nobody would notice they had sent the wrong one.
    expect(icon()).toBeDisabled()
    expect(icon()).toHaveAttribute('title', 'The link is not ready yet')
    await user.click(icon())
    expect(copied).toEqual([])

    arrive()
    await waitFor(() => expect(icon()).toBeEnabled())
    await user.click(icon())
    await waitFor(() => expect(copied).toEqual([`${ORIGIN}${SIGNED}/game`]))
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses the signed address the Notes page already has, and never fetches one there', async () => {
    const user = setup()
    draw(
      { note_sharing_enabled: 1, note_previews_enabled: 1 },
      { place: 'notes', note: { ...NOTE, share_url: SIGNED } },
    )
    await user.click(icon())
    await waitFor(() => expect(copied).toEqual([`${ORIGIN}${SIGNED}`]))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks once for a list of notes that is older than the previews', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(queryKeys.settings(), {
      maia_target_elo: 1500,
      note_sharing_enabled: 1,
      note_previews_enabled: 1,
    })
    const unsigned = [NOTE, { ...NOTE, id: 13 }].map((note) => ({ ...note, share_url: null }))
    client.setQueryData(queryKeys.noteList({}), unsigned)
    const list = vi.fn(async () =>
      unsigned.map((note) => ({ ...note, share_url: `/s/${note.id}-Ab3` })),
    )
    function List() {
      const notes = useQuery<NoteResponse[]>({ queryKey: queryKeys.noteList({}), queryFn: list })
      return notes.data?.map((note) => (
        <CopyNoteLink key={note.id} note={note} place="notes" variant="ghost" size="icon-xs" />
      ))
    }
    render(
      <QueryClientProvider client={client}>
        <List />
      </QueryClientProvider>,
    )

    const icons = screen.getAllByRole('button', { name: 'Copy link to this note' })
    for (const each of icons) expect(each).toBeDisabled()
    await waitFor(() => {
      for (const each of icons) expect(each).toBeEnabled()
    })
    expect(list).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('falls back to the old way of copying where the clipboard is refused', async () => {
    const user = setup()
    stubClipboard(() => Promise.reject(new Error('refused')))
    const command = vi.fn(() => true)
    Object.defineProperty(document, 'execCommand', { configurable: true, value: command })
    draw({ note_sharing_enabled: 1 })
    await user.click(icon())

    expect(await screen.findByText('Link copied')).toBeInTheDocument()
    expect(command).toHaveBeenCalledWith('copy')
  })

  it('says so when there is no way to copy at all', async () => {
    const user = setup()
    stubClipboard(undefined)
    draw({ note_sharing_enabled: 1 })
    await user.click(icon())

    expect(await screen.findByText('No clipboard to copy to')).toHaveAttribute('role', 'status')
    expect(icon()).toHaveAttribute('title', 'No clipboard to copy to')
  })
})
