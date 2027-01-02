import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CorrespondenceTreeNode } from '@/lib/api/types'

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

  // Turning a tablet builds the screen anew, and takes the box away under the caret.
  describe('taken out of the page while something is being written', () => {
    const NODE = { id: 4, fen: '8/8/8/4k3/8/8/8/4K3 w - - 0 1', comment: 'old' }
    const onComment = vi.fn()

    function pane(comment: string, key: string) {
      return (
        <QueryClientProvider client={client}>
          <NotesPane
            key={key}
            gameId={7}
            node={{ ...NODE, comment } as unknown as CorrespondenceTreeNode}
            tab="position"
            onTabChange={vi.fn()}
            onComment={onComment}
            commentPending={false}
          />
        </QueryClientProvider>
      )
    }
    let client: QueryClient
    const box = () => screen.getByRole('textbox', { name: 'Comment on the move' })

    beforeEach(() => {
      stored = [DRAWN]
      onComment.mockClear()
      client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    })

    it('saves the comment, and shows it in the box that takes over', async () => {
      const user = userEvent.setup()
      const { rerender } = render(pane('old', 'wide'))
      await user.clear(box())
      await user.type(box(), 'new')
      rerender(pane('old', 'narrow'))
      expect(onComment.mock.calls).toEqual([[4, 'new']])

      // The save is back: leaving the new box must not write the old words again.
      rerender(pane('new', 'narrow'))
      expect(box()).toHaveValue('new')
      await user.click(box())
      await user.tab()
      expect(onComment).toHaveBeenCalledTimes(1)
    })

    it('saves the note', async () => {
      const user = userEvent.setup()
      const { rerender } = render(pane('old', 'wide'))
      await user.click(await screen.findByRole('button', { name: 'Edit this note' }))
      await user.type(screen.getByRole('textbox', { name: 'Note text' }), ' b')
      rerender(pane('old', 'narrow'))
      await waitFor(() => expect(writes).toEqual([{ text: 'the plan b' }]))
    })
  })
})
