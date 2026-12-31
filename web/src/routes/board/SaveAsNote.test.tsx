import { QueryClient } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'

import { SaveAsNote } from './SaveAsNote'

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

function stubFetch() {
  const fetchMock = vi.fn(async () =>
    new Response(
      JSON.stringify({
        id: 5,
        text: 'remember this',
        tags: [],
        source: 'live',
        created_at: '2026-08-27T10:00:00Z',
        updated_at: '2026-08-27T10:00:00Z',
      }),
      { status: 201, headers: { 'content-type': 'application/json' } },
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** The form with `moves` on the board; the function handed back puts other ones there. */
function draw(
  moves: string | null = null,
  active = true,
  note: { id: number; saved: boolean } | null = null,
  onUpdate = () => {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (now: string | null) => (
    <Providers client={client}>
      <MemoryRouter>
        <SaveAsNote active={active} moves={now} note={note} busy={false} onUpdate={onUpdate} />
      </MemoryRouter>
    </Providers>
  )
  const { rerender } = render(page(moves))
  return (now: string | null) => rerender(page(now))
}

function posted() {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
}

const button = () => screen.getByRole('button', { name: 'Save as note…' })
const box = () => screen.getByLabelText('Note about this position')

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket)
  stubFetch()
})

afterEach(() => vi.unstubAllGlobals())

describe('SaveAsNote', () => {
  it('gives the focus back to its button when it closes', async () => {
    const user = userEvent.setup()
    draw()
    await user.click(button())
    await user.type(box(), 'never mind')
    await user.keyboard('{Escape}')
    expect(button()).toHaveFocus()
  })

  it('lets the backend snapshot the board rather than sending a position', async () => {
    const user = userEvent.setup()
    draw()

    await user.click(button())
    // The game on the board keeps the moves, so the box is the owner's alone.
    expect(box()).toHaveValue('')
    await user.type(box(), 'remember this')
    await user.click(screen.getByRole('button', { name: 'Save note' }))

    await waitFor(() => expect(posted()).toEqual([{ text: 'remember this', from_live: true }]))
  })

  it('says where the board is saved, and offers to update it once it was changed', async () => {
    draw('1. e4', true, { id: 5, saved: true })
    expect(screen.getByRole('link', { name: 'open it' })).toHaveAttribute('href', '/notes?note=5')
    expect(screen.queryByRole('button', { name: 'Update note' })).not.toBeInTheDocument()

    cleanup()
    const update = vi.fn()
    draw('1. e4', true, { id: 5, saved: false }, update)
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Update note' }))
    expect(update).toHaveBeenCalledOnce()
    // A new note is still one press away.
    expect(button()).toBeEnabled()
  })

  it('puts the moves in the box where no game keeps them, to write below', async () => {
    const user = userEvent.setup()
    draw('1. e4 e6 2. d4')

    await user.click(button())
    expect(box()).toHaveValue('1. e4 e6 2. d4\n')
    await user.keyboard('my French')
    await user.click(screen.getByRole('button', { name: 'Save note' }))
    await waitFor(() =>
      expect(posted()).toEqual([{ text: '1. e4 e6 2. d4\nmy French', from_live: true }]),
    )
  })

  it('keeps the moves up with the board, and never writes over what was typed', async () => {
    const user = userEvent.setup()
    const play = draw('1. e4')
    await user.click(button())
    await user.keyboard('{Escape}')

    play('1. e4 e6')
    await user.click(button())
    expect(box()).toHaveValue('1. e4 e6\n')
    await user.keyboard('half a thought{Escape}')

    play('1. e4 e6 2. d4')
    await user.click(button())
    // The note will be about the position after d4, so its moves lead there.
    expect(box()).toHaveValue('1. e4 e6 2. d4\nhalf a thought')
  })

  it('leaves the moves alone once they were changed', async () => {
    const user = userEvent.setup()
    const play = draw('1. e4')
    await user.click(button())
    await user.clear(box())
    await user.type(box(), 'only words{Escape}')

    play('1. e4 e6')
    await user.click(button())
    expect(box()).toHaveValue('only words')
  })

  it('is disabled while nothing is on the board', () => {
    draw('', false)
    expect(button()).toBeDisabled()
  })
})
