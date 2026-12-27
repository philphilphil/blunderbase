import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { OwnSymbol } from '@/lib/api/types'

import { SymbolPicker, type SymbolPickerProps } from './SymbolPicker'

const STAR: OwnSymbol = { sign: '★', meaning: 'Look at again' }

function setup(props: Partial<SymbolPickerProps> = {}) {
  const calls: string[] = []
  const onToggle = vi.fn((sign: string) => void calls.push(`toggle ${sign}`))
  const onSaveOwn = vi.fn((own: OwnSymbol[]) => void calls.push(`save ${own.length}`))
  const onPin = vi.fn()
  const onClose = vi.fn()
  const element = (next: Partial<SymbolPickerProps> = {}) => (
    <SymbolPicker
      symbols={['?']}
      own={[STAR]}
      onToggle={onToggle}
      pinned={['=']}
      onPin={onPin}
      onSaveOwn={onSaveOwn}
      onClose={onClose}
      {...props}
      {...next}
    />
  )
  const view = render(element())
  return {
    calls,
    onToggle,
    onPin,
    onSaveOwn,
    onClose,
    user: userEvent.setup(),
    update: (next: Partial<SymbolPickerProps>) => view.rerender(element(next)),
  }
}

const signField = () => screen.getByRole('textbox', { name: 'Symbol' })
const meaningField = () => screen.getByRole('textbox', { name: 'What it means' })

describe('SymbolPicker', () => {
  it('lists every sign but the six on the box, the ones on the note pressed', async () => {
    const { user, onToggle } = setup({ symbols: ['?', '='] })
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Your own',
      'Position',
      'Move and ideas',
    ])
    expect(screen.queryByRole('button', { name: 'Mistake' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Only move' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Equal' })).toHaveAttribute('aria-pressed', 'true')
    const attack = screen.getByRole('button', { name: 'Attack' })
    expect(attack).toHaveTextContent('→Attack')
    expect(attack).toHaveAttribute('aria-pressed', 'false')
    await user.click(attack)
    await user.click(screen.getByRole('button', { name: 'Look at again' }))
    expect(onToggle.mock.calls).toEqual([['→'], ['★']])
  })

  it('says what the two presses do, and closes with its button', async () => {
    const { user, onClose } = setup()
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Click a symbol to put it on the move. keeps it in the row beside ??.',
    )
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('pins a sign to the box without putting it on the move', async () => {
    const { user, onPin, onToggle } = setup()
    await user.click(screen.getByRole('button', { name: 'Pin →' }))
    await user.click(screen.getByRole('button', { name: 'Unpin =' }))
    await user.click(screen.getByRole('button', { name: 'Pin ★' }))
    expect(onPin.mock.calls).toEqual([['→'], ['='], ['★']])
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('saves a new sign and then puts it on the note, and empties the row once it is there', async () => {
    const { user, calls, onSaveOwn, update } = setup()
    await user.type(signField(), ' E ')
    await user.type(meaningField(), ' Endgame to learn {Enter}')
    const added = [STAR, { sign: 'E', meaning: 'Endgame to learn' }]
    expect(onSaveOwn).toHaveBeenCalledWith(added)
    expect(calls).toEqual(['save 2', 'toggle E'])
    // Not before: a save that fails leaves the words to try again with.
    update({ saving: true })
    expect(meaningField()).not.toHaveValue('')
    update({ own: added })
    expect(signField()).toHaveValue('')
    expect(meaningField()).toHaveValue('')
  })

  it('changes no list before the stored ones have been read, and still marks the move', async () => {
    const { user, calls, onPin, onToggle } = setup({ own: [], pinned: [], loaded: false })
    await user.type(signField(), 'E')
    await user.type(meaningField(), 'Endgame{Enter}')
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    expect(calls).toEqual([])
    expect(screen.getByRole('button', { name: 'Pin →' })).toBeDisabled()
    expect(onPin).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Attack' }))
    expect(onToggle).toHaveBeenCalledExactlyOnceWith('→')
  })

  it('does not take a sign off the note by adding it', async () => {
    // Removed from the list earlier, and still on this note.
    const { user, calls } = setup({ symbols: ['E'] })
    await user.type(signField(), 'E')
    await user.type(meaningField(), 'Endgame')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(calls).toEqual(['save 2'])
  })

  it.each([
    ['', 'x', 'Type the symbol first.'],
    ['a b', 'x', 'A symbol cannot contain a space.'],
    ['abcd', 'x', 'A symbol is at most 3 characters long.'],
    ['!?', 'x', '!? is already a symbol.'],
    ['+-', 'x', '+- is already a symbol.'],
    ['★', 'x', 'You already have ★.'],
    ['E', '', 'Say what E means.'],
    ['E', 'm'.repeat(41), 'The meaning is at most 40 characters long.'],
  ])('refuses %j meaning %j and says why', (sign, meaning, reason) => {
    const { calls } = setup()
    fireEvent.change(signField(), { target: { value: sign } })
    fireEvent.change(meaningField(), { target: { value: meaning } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('alert')).toHaveTextContent(reason)
    expect(calls).toEqual([])
    fireEvent.change(meaningField(), { target: { value: 'y' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('counts an emoji as one character, and refuses a twenty-fifth sign', () => {
    const { onSaveOwn, update } = setup()
    fireEvent.change(signField(), { target: { value: '🐙🐙🐙' } })
    fireEvent.change(meaningField(), { target: { value: 'Octopus' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(onSaveOwn).toHaveBeenCalledTimes(1)

    update({ own: Array.from({ length: 24 }, (_, index) => ({ sign: `s${index}`, meaning: 'm' })) })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('alert')).toHaveTextContent('24')
    expect(onSaveOwn).toHaveBeenCalledTimes(1)
  })

  it('removes one of the owner’s own from the list and leaves the note alone', async () => {
    const { user, onSaveOwn, onToggle } = setup({ symbols: ['★'] })
    await user.click(screen.getByRole('button', { name: 'Remove ★ from your symbols' }))
    expect(onSaveOwn).toHaveBeenCalledWith([])
    expect(onToggle).not.toHaveBeenCalled()
    // Off the button that is about to go, and still inside.
    expect(screen.getByRole('dialog')).toHaveFocus()
  })

  it('shows what the server refused', () => {
    setup({ error: new Error('That did not work.') })
    expect(screen.getByRole('alert')).toHaveTextContent('That did not work.')
  })

  it('never submits the form it stands in, and keeps Escape to itself', async () => {
    const submit = vi.fn((event: Event) => event.preventDefault())
    const outside = vi.fn()
    const onClose = vi.fn()
    document.addEventListener('keydown', outside)
    const user = userEvent.setup()
    render(
      <form ref={(form) => form?.addEventListener('submit', submit)}>
        <SymbolPicker symbols={[]} own={[STAR]} onToggle={vi.fn()} pinned={[]} onPin={vi.fn()} onSaveOwn={vi.fn()} onClose={onClose} />
      </form>,
    )
    for (const button of screen.getAllByRole('button')) await user.click(button)
    onClose.mockClear()
    await user.type(meaningField(), 'x{Enter}')
    expect(submit).not.toHaveBeenCalled()

    outside.mockClear()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(outside).not.toHaveBeenCalled()
    document.removeEventListener('keydown', outside)
  })

  it('takes the focus, keeps it through a press, and gives it back when it closes', async () => {
    const left = vi.fn()
    function Box() {
      const [open, setOpen] = useState(false)
      return (
        <div
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) left()
          }}
        >
          <textarea aria-label="Note" />
          <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(true)}>
            More
          </button>
          {open ? (
            <SymbolPicker symbols={[]} own={[]} onToggle={vi.fn()} pinned={[]} onPin={vi.fn()} onSaveOwn={vi.fn()} onClose={() => setOpen(false)} />
          ) : null}
        </div>
      )
    }
    const user = userEvent.setup()
    render(<Box />)
    await user.click(screen.getByRole('textbox', { name: 'Note' }))
    await user.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('dialog')).toHaveFocus()
    // What a browser does with a press is its default action, so preventing it is the point.
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Attack' }))).toBe(false)
    expect(fireEvent.mouseDown(signField())).toBe(true)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveFocus()
    expect(left).not.toHaveBeenCalled()
  })
})
