import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'

import { PromotionChooser } from './PromotionChooser'

function draw(color: 'white' | 'black' = 'white') {
  const onChoose = vi.fn()
  const onCancel = vi.fn()
  render(
    <Providers client={new QueryClient()}>
      <PromotionChooser color={color} onChoose={onChoose} onCancel={onCancel} />
    </Providers>,
  )
  return { onChoose, onCancel }
}

describe('PromotionChooser', () => {
  it('offers the four pieces, queen first and focused', () => {
    draw()
    const cells = screen.getAllByRole('button').slice(0, 4)
    expect(cells.map((cell) => cell.getAttribute('aria-label'))).toEqual([
      'Queen',
      'Rook',
      'Bishop',
      'Knight',
    ])
    expect(cells[0]).toHaveFocus()
    expect(cells[0]).toHaveTextContent('♕')
  })

  it('draws the promoting side’s own pieces', () => {
    draw('black')
    expect(screen.getByRole('button', { name: 'Knight' })).toHaveTextContent('♞')
  })

  it('answers with the piece chosen — an underpromotion included', async () => {
    const { onChoose } = draw()
    await userEvent.click(screen.getByRole('button', { name: 'Knight' }))
    expect(onChoose).toHaveBeenCalledWith('n')
  })

  it('puts the pawn back on Escape or Cancel', async () => {
    const { onCancel } = draw()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })
})
