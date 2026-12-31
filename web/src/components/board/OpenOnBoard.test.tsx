import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type { LiveState } from '@/lib/api/types'
import { openOnBoard } from '@/lib/board/openOnBoard'

import { OpenOnBoard } from './OpenOnBoard'

const EMPTY = { active: false, moves: [], arrows: [], squares: [], viewer_count: 0 } as unknown as LiveState
const HELD = {
  ...EMPTY,
  active: true,
  fen: 'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
  root_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves: ['e2e4', 'e7e6'],
  movetext: '1. e4 e6',
  tree: [{ id: 1, parent: null, uci: 'e2e4', san: 'e4', given: false }],
} as LiveState

/** Every write, in order, as `path body`. */
let writes: [string, unknown][] = []
let refuseOpening = false

function start(board: LiveState) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0]!
      const answer = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })
      if (init?.method === 'POST') {
        writes.push([path, init.body ? JSON.parse(String(init.body)) : null])
      }
      if (path === '/api/live') return answer(board)
      if (path === '/api/live/open') {
        return refuseOpening ? answer({ detail: 'gone' }, 422) : answer(HELD)
      }
      if (path === '/api/live/note') return answer({ ...HELD, note_id: 5, note_saved: true })
      if (path === '/api/notes') return answer({ id: 5, text: 'x', tags: [] }, 201)
      return answer({}, 404)
    }),
  )
  function Where() {
    return <output data-testid="where">{useLocation().pathname}</output>
  }
  render(
    <Providers client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/notes']}>
        <OpenOnBoard />
        <Where />
      </MemoryRouter>
    </Providers>,
  )
  act(() => openOnBoard({ note_id: 7 }))
}

const where = () => screen.getByTestId('where').textContent
const button = (name: string) => screen.findByRole('button', { name })

describe('OpenOnBoard', () => {
  beforeEach(() => {
    writes = []
    refuseOpening = false
  })

  it('goes straight to an empty Board', async () => {
    start(EMPTY)
    await waitFor(() => expect(where()).toBe('/board'))
    expect(writes).toEqual([['/api/live/open', { note_id: 7 }]])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not ask about a Board whose moves have all been removed', async () => {
    start({ ...HELD, tree: [], moves: [], fen: HELD.root_fen })
    await waitFor(() => expect(where()).toBe('/board'))
  })

  it('shows what is on the Board and replaces it only when told to', async () => {
    start(HELD)
    expect(await screen.findByRole('dialog')).toHaveTextContent('1. e4 e6')
    await userEvent.click(await button('Cancel'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(writes).toEqual([])
    expect(where()).toBe('/notes')

    act(() => openOnBoard({ note_id: 7 }))
    await userEvent.click(await button('Replace'))
    await waitFor(() => expect(where()).toBe('/board'))
    expect(writes).toEqual([['/api/live/open', { note_id: 7 }]])
  })

  it('does not ask about a Board that is all in a note', async () => {
    start({ ...HELD, note_id: 5, note_saved: true })
    await waitFor(() => expect(where()).toBe('/board'))
    expect(writes).toEqual([['/api/live/open', { note_id: 7 }]])
  })

  it('offers a Board that was changed to the note it belongs to', async () => {
    start({ ...HELD, note_id: 5, note_saved: false })
    await userEvent.click(await button('Update note and replace'))
    await waitFor(() => expect(where()).toBe('/board'))
    expect(writes).toEqual([
      ['/api/live/note', null],
      ['/api/live/open', { note_id: 7 }],
    ])
  })

  it('saves the Board as a note first, and only once', async () => {
    refuseOpening = true
    start(HELD)
    await userEvent.click(await button('Save as note first…'))
    const box = screen.getByRole('textbox', { name: 'Note' })
    expect(box).toHaveValue('1. e4 e6\n')
    expect((box as HTMLTextAreaElement).selectionStart).toBe('1. e4 e6\n'.length)
    await userEvent.type(box, 'solid')
    await userEvent.click(await button('Save and replace'))
    const saved = ['/api/notes', { text: '1. e4 e6\nsolid', from_live: true }]
    const opened = ['/api/live/open', { note_id: 7 }]
    await waitFor(() => expect(writes).toEqual([saved, opened]))
    expect(where()).toBe('/notes')

    // Opening failed after the note was written: again is only the opening.
    refuseOpening = false
    await userEvent.click(await button('Save and replace'))
    await waitFor(() => expect(where()).toBe('/board'))
    expect(writes).toEqual([saved, opened, opened])
  })
})
