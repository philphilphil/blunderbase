import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MenuAnchor } from '@/components/move-menu/useMoveMenu'

import { VariationMenu } from './VariationMenu'

const onPin = vi.fn()
const onRemove = vi.fn()
const onPreview = vi.fn()
const onClose = vi.fn()
const onPageKey = vi.fn()

let trigger: HTMLButtonElement

beforeEach(() => {
  vi.clearAllMocks()
  trigger = document.createElement('button')
  document.body.append(trigger)
  window.addEventListener('keydown', onPageKey)
})
afterEach(() => {
  trigger.remove()
  window.removeEventListener('keydown', onPageKey)
})

function open(
  anchor: Partial<MenuAnchor> = {},
  props: Partial<Parameters<typeof VariationMenu>[0]> = {},
) {
  return render(
    <VariationMenu
      anchor={{ x: 40, top: 60, bottom: 60, trigger, byPointer: false, ...anchor }}
      pinned={false}
      last={false}
      onPin={onPin}
      onRemove={onRemove}
      onPreview={onPreview}
      onClose={onClose}
      {...props}
    />,
  )
}
const entry = (name: string) => screen.getByRole('menuitem', { name })

describe('VariationMenu', () => {
  it('is walked with the arrow keys, and none of its keys reaches the page', async () => {
    const user = userEvent.setup()
    open()
    expect(entry('Pin up to here')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(entry('Remove moves after this')).toHaveFocus()
    expect(onPreview).toHaveBeenLastCalledWith('after')
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(entry('Remove line')).toHaveFocus()
    expect(onPreview).toHaveBeenLastCalledWith('line')
    await user.keyboard('{Home}f')
    expect(entry('Pin up to here')).toHaveFocus()
    expect(onPreview).toHaveBeenLastCalledWith(null)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
    expect(trigger).toHaveFocus()
    expect(onPageKey).not.toHaveBeenCalled()
  })

  it('goes past the entries that cannot be chosen', async () => {
    const user = userEvent.setup()
    open({}, { pinned: true, last: true })
    expect(entry('Pin up to here')).toBeDisabled()
    expect(entry('Remove moves after this')).toBeDisabled()
    expect(entry('Remove line')).toHaveFocus()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onRemove).toHaveBeenCalledWith('line')
    expect(onClose).toHaveBeenCalled()
    expect(trigger).toHaveFocus()
  })

  it('marks nothing before a removal is pointed at when a pointer opened it', async () => {
    const user = userEvent.setup()
    open({ byPointer: true }, { pinned: true })
    expect(screen.getByRole('menu')).toHaveFocus()
    expect(onPreview).not.toHaveBeenCalled()
    await user.hover(entry('Remove moves after this'))
    expect(onPreview).toHaveBeenLastCalledWith('after')
    await user.unhover(entry('Remove moves after this'))
    expect(onPreview).toHaveBeenLastCalledWith(null)
    await user.keyboard('{ArrowDown}')
    expect(entry('Remove moves after this')).toHaveFocus()
  })

  it('closes on a press anywhere else', async () => {
    const user = userEvent.setup()
    open()
    await user.click(entry('Pin up to here'))
    expect(onPin).toHaveBeenCalledOnce()
    onClose.mockClear()
    await user.click(document.body)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('stays inside the window, and goes over the move where there is no room below', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
    const { innerWidth, innerHeight } = window
    open({ x: innerWidth - 10, top: innerHeight - 40, bottom: innerHeight - 20 })
    const { left, top } = screen.getByRole('menu').style
    expect(left).toBe(`${innerWidth - 208}px`)
    expect(top).toBe(`${innerHeight - 140}px`)
    width.mockRestore()
    height.mockRestore()
  })
})
