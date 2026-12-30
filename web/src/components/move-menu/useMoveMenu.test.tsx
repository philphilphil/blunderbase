import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMoveMenu } from './useMoveMenu'

afterEach(() => {
  vi.useRealTimers()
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
