import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ActionMenu } from './action-menu'

function items(onCsv = vi.fn(), onPgn = vi.fn()) {
  return [
    { label: 'Export CSV', onSelect: onCsv },
    { label: 'Export PDF', onSelect: vi.fn(), disabled: true },
    { label: 'Export PGN', onSelect: onPgn, hint: '⇧P' },
  ]
}

/** A list of commands behind one face: ⌄ when labelled, ⋯ when not, and a real menu. */
describe('ActionMenu', () => {
  it('opens a menu from a labelled face and focuses its first item', async () => {
    const user = userEvent.setup()
    render(<ActionMenu label="Export" items={items()} />)
    const trigger = screen.getByRole('button', { name: 'Export' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menu', { name: 'Export' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Export CSV' })).toHaveFocus()
  })

  it('stays inside the window where its trigger is near the right edge', async () => {
    const user = userEvent.setup()
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(230)
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(window.innerWidth - 100, 0, 34, 34))
    render(<ActionMenu label="More" iconOnly items={items()} />)
    await user.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('menu')).toHaveStyle({ marginLeft: '-138px' })
    width.mockRestore()
    rect.mockRestore()
  })

  it('stays inside a pane that clips what leaves it', async () => {
    const user = userEvent.setup()
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(230)
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return this.dataset.testid === 'pane' ? new DOMRect(0, 0, 500, 300) : new DOMRect(400, 0, 34, 34)
      })
    render(
      <div data-testid="pane" style={{ overflowX: 'hidden' }}>
        <ActionMenu label="More" iconOnly items={items()} />
      </div>,
    )
    await user.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('menu')).toHaveStyle({ marginLeft: '-138px' })
    width.mockRestore()
    rect.mockRestore()
  })

  it('walks the items with the arrows, skipping a disabled one, and runs the chosen', async () => {
    const user = userEvent.setup()
    const onPgn = vi.fn()
    render(<ActionMenu label="Export" items={items(vi.fn(), onPgn)} />)
    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: /Export PGN/ })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Export CSV' })).toHaveFocus()
    await user.keyboard('{End}{Enter}')
    expect(onPgn).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes on Escape, back on its trigger, and on a press elsewhere', async () => {
    const user = userEvent.setup()
    render(
      <>
        <ActionMenu label="More for this game" iconOnly items={items()} />
        <p>elsewhere</p>
      </>,
    )
    const trigger = screen.getByRole('button', { name: 'More for this game' })
    await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger).toHaveFocus()
    await user.click(trigger)
    await user.click(screen.getByText('elsewhere'))
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
