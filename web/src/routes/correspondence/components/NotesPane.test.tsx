import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NotesPane } from './NotesPane'

const DRAWN = {
  id: 1,
  text: 'the plan',
  tags: [],
  shapes: [{ orig: 'e2', dest: 'e4', brush: 'green' }],
  created_at: '2026-08-01T10:00:00Z',
  updated_at: '2026-08-01T10:00:00Z',
}

let stored: unknown[]
let writes: unknown[]

beforeEach(() => {
  writes = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') writes.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(init?.method === 'PATCH' ? DRAWN : stored), {
        headers: { 'content-type': 'application/json' },
      })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <NotesPane
        gameId={7}
        node={null}
        tab="game"
        onTabChange={vi.fn()}
        onComment={vi.fn()}
        commentPending={false}
      />
    </QueryClientProvider>,
  )
}

describe('NotesPane', () => {
  it('says what was drawn for a note with no words', async () => {
    stored = [{ ...DRAWN, text: '' }]
    draw()

    expect(await screen.findByText('1 arrow')).toBeInTheDocument()
  })

  it('names the add button also where only its plus is drawn', () => {
    stored = []
    draw()

    const add = screen.getByRole('button', { name: 'Add note' })
    expect(add).toHaveAttribute('title', 'Add note')
    expect(screen.getByText('Add note').className).toMatch(/^@max-\[\w+\]:sr-only$/)
  })

  it('lets a note with a drawing be emptied, and no other', async () => {
    stored = [DRAWN, { ...DRAWN, id: 2, text: 'words only', shapes: [] }]
    const user = userEvent.setup()
    draw()

    for (const index of [1, 0]) {
      await user.click((await screen.findAllByRole('button', { name: 'Edit this note' }))[index]!)
      await user.clear(screen.getByRole('textbox', { name: 'Note text' }))
      await user.tab()
    }

    await waitFor(() => expect(writes).toEqual([{ text: '' }]))
  })
})
