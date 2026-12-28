import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RemoveMovesDialog } from './RemoveMovesDialog'

describe('RemoveMovesDialog', () => {
  it('names the move that stays, or the whole line', () => {
    const { rerender } = render(
      <RemoveMovesDialog after="2.d4" onConfirm={vi.fn()} onClose={vi.fn()} />,
    )
    expect(screen.getByRole('dialog', { name: 'Remove the moves after 2.d4?' })).toBeInTheDocument()
    rerender(<RemoveMovesDialog after={null} onConfirm={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: 'Remove this line?' })).toBeInTheDocument()
  })

  it('takes Escape for itself, so that the board’s keys leave it alone', () => {
    const onClose = vi.fn()
    render(<RemoveMovesDialog after={null} onConfirm={vi.fn()} onClose={onClose} />)
    // Cancelled is what `useBoardKeys` goes by; the dialog may be gone when it is asked.
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
  })
})
