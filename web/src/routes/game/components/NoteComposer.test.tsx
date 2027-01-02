/**
 * The box saves itself: when focus leaves it, on Enter, and when the board moves on under it.
 * What it hands over is only ever what the reader changed; that writes to one note go out one
 * after the other is `../noteWriter`'s business and tested there.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '@/lib/api/keys'

import type { GameNote } from '../gameModel'
import type { NoteTarget } from '../notesModel'
import type { NoteView } from '../noteWriter'

import { NoteComposer, type NoteComposerProps } from './NoteComposer'

const TARGET: NoteTarget = {
  kind: 'mainline',
  gameId: 10,
  ply: 8,
  fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 5 4',
  line: null,
  label: '4…Bc5',
}

const view = (over: Partial<NoteView> = {}): NoteView => ({
  id: null,
  text: '',
  tags: [],
  symbols: [],
  shapes: [],
  pending: false,
  error: null,
  ...over,
})

function draw(props: Partial<NoteComposerProps> = {}, settings: Record<string, number> = {}) {
  const onWrite = vi.fn()
  const onToggleSymbol = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(queryKeys.settings(), { maia_target_elo: 1500, ...settings })
  const all = {
    target: TARGET,
    content: view(),
    onWrite,
    onToggleSymbol,
    onClose: vi.fn(),
    ...props,
  }
  const result = render(<NoteComposer {...all} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return {
    ...result,
    onWrite,
    onToggleSymbol,
    again: (next: Partial<NoteComposerProps>) =>
      result.rerender(<NoteComposer {...all} {...next} />),
  }
}

/** Anything outside the composer; clicking it is what "focus left" means here. */
function elsewhere() {
  const outside = document.createElement('button')
  outside.textContent = 'elsewhere'
  document.body.append(outside)
  return outside
}

const text = () => screen.getByRole('textbox', { name: 'Note text' })

afterEach(() => {
  document.body.innerHTML = ''
})

describe('NoteComposer', () => {
  it('writes what was typed once, trimmed, when focus leaves it', async () => {
    const user = userEvent.setup()
    const { onWrite } = draw()
    await user.type(text(), 'Pins the knight. ')
    expect(onWrite).not.toHaveBeenCalled()
    await user.click(elsewhere())
    expect(onWrite).toHaveBeenCalledExactlyOnceWith({ text: 'Pins the knight.', tags: [] })
  })

  it('saves on Enter, and Shift+Enter is a new line rather than a save', async () => {
    const user = userEvent.setup()
    const { onWrite } = draw()
    await user.type(text(), 'one{Shift>}{Enter}{/Shift}two')
    expect(onWrite).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(onWrite).toHaveBeenCalledExactlyOnceWith({ text: 'one\ntwo', tags: [] })
  })

  it('saves what was typed when the board moves on and the box is taken away', async () => {
    const user = userEvent.setup()
    const { onWrite, unmount } = draw()
    await user.type(text(), 'about this move')
    unmount()
    expect(onWrite).toHaveBeenCalledExactlyOnceWith({ text: 'about this move', tags: [] })
  })

  it('writes nothing for a box nobody changed, left or taken away', async () => {
    const user = userEvent.setup()
    const { onWrite, unmount } = draw({ content: view({ id: 77, text: 'kept' }) })
    await user.click(text())
    await user.click(elsewhere())
    unmount()
    expect(onWrite).not.toHaveBeenCalled()
  })

  it('does not write again when its own words come back', async () => {
    const user = userEvent.setup()
    const { onWrite, again } = draw()
    await user.type(text(), 'Pins the knight.')
    await user.type(screen.getByRole('textbox', { name: 'Tags' }), 'pin')
    await user.click(elsewhere())
    expect(onWrite).toHaveBeenCalledExactlyOnceWith({ text: 'Pins the knight.', tags: ['pin'] })
    again({ content: view({ id: 77, text: 'Pins the knight.', tags: ['pin'] }) })
    await user.click(text())
    await user.click(elsewhere())
    expect(onWrite).toHaveBeenCalledTimes(1)
  })

  it('takes over words that arrive from elsewhere, but never over ones being typed', async () => {
    const user = userEvent.setup()
    const { again } = draw({ content: view({ id: 77, text: 'old' }) })
    again({ content: view({ id: 77, text: 'from the assistant' }) })
    expect(text()).toHaveValue('from the assistant')
    await user.type(text(), ' and mine')
    again({ content: view({ id: 77, text: 'something else' }) })
    expect(text()).toHaveValue('from the assistant and mine')
  })

  it('names the move, the game, and what a new note on a line does', () => {
    const { again } = draw()
    expect(screen.getByRole('heading')).toHaveTextContent('4…Bc5')
    again({ target: { ...TARGET, kind: 'game', ply: null, fen: null } })
    expect(screen.getByRole('heading')).toHaveTextContent('The whole game')
    const line = { game_id: 10, base_ply: 7, moves: ['f8c5'] }
    again({ target: { ...TARGET, kind: 'line', line } })
    expect(screen.getByRole('heading')).toHaveTextContent('keeps the line up to here')
  })

  it('has the six marks, lit where the move has them, and shows whatever else is on it', async () => {
    const user = userEvent.setup()
    const { onToggleSymbol } = draw({
      content: view({ id: 77, symbols: ['?', '★'] }),
      ownSymbols: [{ sign: '★', meaning: 'Look at again' }],
    })
    expect(screen.getByRole('button', { name: 'Mistake' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Blunder' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: 'Look at again' }))
    expect(onToggleSymbol).toHaveBeenCalledExactlyOnceWith('★')
  })

  it('has the pinned signs beside the six, and any other that is on the move', () => {
    draw({
      content: view({ id: 77, symbols: ['⨀'] }),
      ownSymbols: [{ sign: '★', meaning: 'Look at again' }],
      pinned: ['∞', '★'],
    })
    const signs = within(screen.getByRole('group', { name: 'Symbols' }))
      .getAllByRole('button')
      .map((button) => button.textContent)
    // The signs and nothing else: the way to the full set stands beside them.
    expect(signs).toEqual(['!', '!!', '!?', '?!', '?', '??', '∞', '★', '⨀'])
    expect(screen.getByRole('button', { name: 'More symbols' })).toBeInTheDocument()
  })

  it('keeps the words being typed when a mark is pressed', async () => {
    const user = userEvent.setup()
    const { onWrite, onToggleSymbol } = draw()
    await user.type(text(), 'half a tho')
    await user.click(screen.getByRole('button', { name: 'Mistake' }))
    expect(onToggleSymbol).toHaveBeenCalledWith('?')
    expect(onWrite).not.toHaveBeenCalled()
    expect(text()).toHaveFocus()
  })

  it('offers no marks where there is no move to mark', () => {
    draw({ target: { ...TARGET, ply: 0, label: 'the starting position' } })
    expect(screen.getByRole('button', { name: 'Mistake' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'More symbols' })).toBeDisabled()
  })

  it('opens every symbol, and closes it on a press outside', async () => {
    const user = userEvent.setup()
    draw()
    await user.click(screen.getByRole('button', { name: 'More symbols' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(elsewhere())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('says what is drawn', () => {
    draw({ content: view({ id: 77, shapes: [{ orig: 'e2', dest: 'e4', brush: 'green' }] }) })
    expect(screen.getByText('1 arrow')).toBeInTheDocument()
  })

  it('says that a save failed, and Save sends it again', async () => {
    const user = userEvent.setup()
    const { onWrite } = draw({ content: view({ text: 'kept', error: new Error('offline') }) })
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved: offline')
    await user.click(screen.getByRole('button', { name: 'Save note' }))
    expect(onWrite).toHaveBeenCalledExactlyOnceWith({ text: 'kept', tags: [] })
  })

  it('offers Delete once something is on the move, a symbol alone included', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn()
    const { again } = draw({ onDelete })
    expect(screen.queryByRole('button', { name: 'Delete this note' })).not.toBeInTheDocument()
    again({ content: view({ id: 77, text: 'gone soon', symbols: ['?'] }) })
    await user.click(screen.getByRole('button', { name: 'Delete this note' }))
    expect(onDelete).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalledOnce()
    expect(text()).toHaveValue('')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('writes nothing that is being typed while it asks whether to delete it', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn()
    const { onWrite } = draw({ onDelete, content: view({ id: 77, text: 'kept' }) })
    await user.type(text(), ' and more')
    await user.click(screen.getByRole('button', { name: 'Delete this note' }))
    await user.keyboard('{Escape}')
    expect(text()).toHaveValue('kept and more')
    expect(text()).toHaveFocus()
    expect(onWrite).not.toHaveBeenCalled()
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('has the link on a saved note only, and only while sharing is on', () => {
    const stored = { id: 77, text: 'x', tags: [], ply: 8 } as unknown as GameNote
    const saved = { note: stored, content: view({ id: 77, text: 'x' }) }
    const { unmount } = draw(saved)
    expect(screen.queryByRole('button', { name: /Copy link/ })).not.toBeInTheDocument()
    unmount()
    draw(saved, { note_sharing_enabled: 1 })
    expect(screen.getByRole('button', { name: /Copy link/ })).toBeInTheDocument()
  })
})
