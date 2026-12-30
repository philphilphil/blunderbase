import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MoveMenu, MoveMenuItem } from './MoveMenu'
import type { MenuAnchor } from './useMoveMenu'

/** The keys, the focus and the edges of the window are in `VariationMenu.test.tsx`. */
describe('MoveMenu', () => {
  const onClose = vi.fn()
  const chosen = vi.fn()
  let trigger: HTMLButtonElement

  beforeEach(() => {
    vi.clearAllMocks()
    trigger = document.createElement('button')
    document.body.append(trigger)
  })
  afterEach(() => {
    trigger.remove()
    vi.restoreAllMocks()
  })

  function open(anchor: Partial<MenuAnchor> = {}) {
    render(
      <MoveMenu
        anchor={{ x: 300, top: 60, bottom: 80, trigger, byPointer: false, ...anchor }}
        label="Move"
        onClose={onClose}
      >
        {(choose) => (
          <>
            <MoveMenuItem onClick={choose(chosen)}>First</MoveMenuItem>
            <div role="group">
              <button role="menuitemcheckbox" aria-checked={false}>
                one
              </button>
              <button role="menuitemcheckbox" aria-checked={false}>
                two
              </button>
            </div>
            <MoveMenuItem onClick={choose(chosen)}>Last</MoveMenuItem>
          </>
        )}
      </MoveMenu>,
    )
  }

  it('hangs from the end of its button where the button is at the end of the line', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    open({ alignEnd: true })
    expect(screen.getByRole('menu').style.left).toBe('100px')
  })

  it('takes entries that share a line as one step down, and as steps to the side', async () => {
    const user = userEvent.setup()
    open()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByText('one')).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('two')).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('one')).toHaveFocus()
    await user.keyboard('{ArrowLeft}{ArrowDown}')
    expect(screen.getByText('Last')).toHaveFocus()
    await user.keyboard('{ArrowUp}{ArrowUp}{Enter}')
    expect(chosen).toHaveBeenCalledOnce()
  })

  it('leaves a press on the menu button to the button, and closes on any other', async () => {
    const user = userEvent.setup()
    open()
    trigger.setAttribute('aria-haspopup', 'menu')
    await user.click(trigger)
    expect(onClose).not.toHaveBeenCalled()
    await user.click(document.body)
    expect(onClose).toHaveBeenCalledOnce()
  })
})
