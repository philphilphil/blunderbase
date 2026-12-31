import { render } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { useSwipeStep } from './swipeStep'

function Surface({
  onStep,
  onSeek = () => {},
  interactiveBoard = true,
  enabled = true,
}: {
  onStep?: (delta: number) => void
  onSeek?: (cursor: number) => void
  interactiveBoard?: boolean
  enabled?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useSwipeStep(ref, { cursor: 3, onSeek, onStep, interactiveBoard, enabled })
  return (
    <div ref={ref} data-testid="surface">
      <div data-testid="empty" />
      <div data-testid="board">
        <span data-testid="control">
          <button type="button">Flip</button>
        </span>
      </div>
    </div>
  )
}

function swipe(target: Element, startX: number, startY: number, endX: number, endY: number) {
  const touchStart = new Event('touchstart', { bubbles: true, cancelable: true })
  Object.defineProperty(touchStart, 'touches', {
    value: [{ clientX: startX, clientY: startY }],
  })
  target.dispatchEvent(touchStart)

  const touchEnd = new Event('touchend', { bubbles: true })
  Object.defineProperty(touchEnd, 'changedTouches', {
    value: [{ clientX: endX, clientY: endY }],
  })
  target.dispatchEvent(touchEnd)
}

describe('useSwipeStep', () => {
  it('steps forward on a left swipe and backward on a right swipe', () => {
    const onStep = vi.fn()
    const { getByTestId } = render(<Surface onStep={onStep} />)

    swipe(getByTestId('empty'), 200, 100, 120, 105)
    expect(onStep).toHaveBeenCalledWith(1)

    swipe(getByTestId('empty'), 120, 100, 200, 102)
    expect(onStep).toHaveBeenCalledWith(-1)
  })

  it('falls back to onSeek when onStep is not provided', () => {
    const onSeek = vi.fn()
    const { getByTestId } = render(<Surface onSeek={onSeek} />)

    swipe(getByTestId('empty'), 200, 100, 120, 100)
    expect(onSeek).toHaveBeenCalledWith(4)

    swipe(getByTestId('empty'), 120, 100, 200, 100)
    expect(onSeek).toHaveBeenCalledWith(2)
  })

  it('ignores vertical scrolls and short taps', () => {
    const onStep = vi.fn()
    const { getByTestId } = render(<Surface onStep={onStep} />)

    swipe(getByTestId('empty'), 100, 100, 120, 220)
    swipe(getByTestId('empty'), 100, 100, 120, 100)
    expect(onStep).not.toHaveBeenCalled()
  })

  it('ignores slow drags, multi-touch gestures, and cancelled touches', () => {
    const now = vi.spyOn(Date, 'now')
    const onStep = vi.fn()
    const { getByTestId } = render(<Surface onStep={onStep} />)
    const empty = getByTestId('empty')

    now.mockReturnValueOnce(1000).mockReturnValueOnce(2000)
    swipe(empty, 200, 100, 100, 100)

    const multi = new Event('touchstart', { bubbles: true })
    Object.defineProperty(multi, 'touches', {
      value: [
        { clientX: 200, clientY: 100 },
        { clientX: 240, clientY: 100 },
      ],
    })
    empty.dispatchEvent(multi)
    const end = new Event('touchend', { bubbles: true })
    Object.defineProperty(end, 'changedTouches', { value: [{ clientX: 100, clientY: 100 }] })
    empty.dispatchEvent(end)

    const start = new Event('touchstart', { bubbles: true })
    Object.defineProperty(start, 'touches', { value: [{ clientX: 200, clientY: 100 }] })
    empty.dispatchEvent(start)
    empty.dispatchEvent(new Event('touchcancel', { bubbles: true }))
    empty.dispatchEvent(end)

    expect(onStep).not.toHaveBeenCalled()
    now.mockRestore()
  })

  it('ignores swipes starting on interactive controls or touches claimed by the board', () => {
    const onStep = vi.fn()
    const { getByTestId, getByRole } = render(<Surface onStep={onStep} interactiveBoard />)

    swipe(getByRole('button', { name: 'Flip' }), 200, 100, 100, 100)

    // Chessground puts `pointer-events: none` on `<piece>`, so in a real browser the target is
    // `cg-board` and chessground marks claimed touches via `preventDefault()` on `touchstart`.
    const board = getByTestId('board')
    const claim = (event: Event) => event.preventDefault()
    board.addEventListener('touchstart', claim)
    swipe(board, 200, 100, 100, 100)
    board.removeEventListener('touchstart', claim)

    expect(onStep).not.toHaveBeenCalled()
  })

  it('still steps on prevented touches when the board is not interactive', () => {
    const onStep = vi.fn()
    const { getByTestId } = render(<Surface onStep={onStep} interactiveBoard={false} />)

    const board = getByTestId('board')
    const claim = (event: Event) => event.preventDefault()
    board.addEventListener('touchstart', claim)
    swipe(board, 200, 100, 100, 100)
    board.removeEventListener('touchstart', claim)

    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('ignores swipes when disabled', () => {
    const onStep = vi.fn()
    const { getByTestId } = render(<Surface onStep={onStep} enabled={false} />)

    swipe(getByTestId('empty'), 200, 100, 120, 100)
    expect(onStep).not.toHaveBeenCalled()
  })
})
