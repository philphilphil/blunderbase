import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMoveMenu, type MenuAnchor } from '../useMoveMenu'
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
  vi.useRealTimers()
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

describe('useMoveMenu', () => {
  const asked = vi.fn()
  const chosen = vi.fn()
  function Move({ off = false }: { off?: boolean }) {
    const bind = useMoveMenu(off ? undefined : asked)
    return (
      <button type="button" onClick={chosen} {...bind?.(3)}>
        Nf3
      </button>
    )
  }
  const move = () => screen.getByRole('button', { name: 'Nf3' })
  const touch = (over: Record<string, number> = {}) => ({
    pointerType: 'touch',
    clientX: 10,
    clientY: 10,
    ...over,
  })

  beforeEach(() => {
    asked.mockClear()
    chosen.mockClear()
    vi.useFakeTimers()
  })

  it('opens on a long press, and the click that follows it is not the move’s', () => {
    render(<Move />)
    fireEvent.pointerDown(move(), touch())
    act(() => void vi.advanceTimersByTime(600))
    expect(asked).toHaveBeenCalledOnce()
    expect(asked).toHaveBeenCalledWith(3, expect.objectContaining({ x: 10, byPointer: true }))
    fireEvent.pointerUp(move(), touch())
    // Windows sends its own once the finger is lifted.
    expect(fireEvent.contextMenu(move())).toBe(false)
    fireEvent.click(move(), { detail: 1 })
    expect(asked).toHaveBeenCalledOnce()
    expect(chosen).not.toHaveBeenCalled()
    // The next tap is a tap again.
    fireEvent.pointerDown(move(), touch())
    fireEvent.pointerUp(move(), touch())
    fireEvent.click(move(), { detail: 1 })
    expect(chosen).toHaveBeenCalledOnce()
  })

  it('opens once where the browser is the first to call it a long press', () => {
    render(<Move />)
    fireEvent.pointerDown(move(), touch())
    act(() => void vi.advanceTimersByTime(400))
    fireEvent.contextMenu(move())
    act(() => void vi.advanceTimersByTime(600))
    expect(asked).toHaveBeenCalledOnce()
    fireEvent.click(move(), { detail: 1 })
    expect(chosen).not.toHaveBeenCalled()
  })

  it.each([
    ['moving', () => fireEvent.pointerMove(move(), touch({ clientY: 40 }))],
    ['a scroll', () => fireEvent.pointerCancel(move(), touch())],
    ['lifting', () => fireEvent.pointerUp(move(), touch())],
  ])('is a long press no more after %s', (_name, interrupt) => {
    render(<Move />)
    fireEvent.pointerDown(move(), touch())
    interrupt()
    act(() => void vi.advanceTimersByTime(1000))
    expect(asked).not.toHaveBeenCalled()
  })

  it('opens at the move for the menu key, which has no place of its own', () => {
    render(<Move />)
    vi.spyOn(move(), 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 30, 20))
    fireEvent.contextMenu(move())
    expect(asked).toHaveBeenLastCalledWith(
      3,
      expect.objectContaining({ x: 100, top: 200, bottom: 220, byPointer: false }),
    )
    fireEvent.contextMenu(move(), { button: 2, clientX: 110, clientY: 210 })
    expect(asked).toHaveBeenLastCalledWith(
      3,
      expect.objectContaining({ x: 110, top: 200, bottom: 220, byPointer: true }),
    )
  })

  it('stands beside the whole line, so as not to cover the moves it strikes through', () => {
    render(
      <div data-line data-testid="line">
        <Move />
      </div>,
    )
    vi.spyOn(move(), 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 30, 20))
    vi.spyOn(screen.getByTestId('line'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(50, 195, 300, 60),
    )
    fireEvent.contextMenu(move(), { button: 2, clientX: 110, clientY: 210 })
    expect(asked).toHaveBeenLastCalledWith(
      3,
      expect.objectContaining({ x: 110, top: 195, bottom: 255, byPointer: true }),
    )
  })

  it('leaves the browser its own menu where there is none', () => {
    render(<Move off />)
    expect(fireEvent.contextMenu(move())).toBe(true)
  })
})
