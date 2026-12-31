import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BOARD_WIDTH_KEY, useBoardColumn } from './useBoardColumn'

/** A row of 80rem (jsdom's root is 16px) with the board drawn at 30rem. */
function Row({ row = 80 * 16 }: { row?: number }) {
  const { column, divider } = useBoardColumn(27.5)
  return (
    <div
      ref={(node) => {
        if (node) Object.defineProperty(node, 'clientWidth', { configurable: true, value: row })
      }}
    >
      <div data-testid="board" {...column} />
      <button
        type="button"
        onClick={(event) => {
          divider.onResizeStart()
          divider.onResize(Number(event.currentTarget.dataset.by))
          divider.onResizeEnd()
        }}
        onDoubleClick={divider.onReset}
      >
        drag
      </button>
    </div>
  )
}

function drag(px: number) {
  const button = screen.getByRole('button')
  button.dataset.by = String(px)
  fireEvent.click(button)
}

const width = () => screen.getByTestId('board').style.getPropertyValue('--board-column')

describe('useBoardColumn', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 30 * 16, 0),
    )
    vi.stubGlobal('innerHeight', 60 * 16)
    return () => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('leaves the size to the window until somebody drags, and remembers what they chose', () => {
    const { unmount } = render(<Row />)
    expect(width()).toBe('')

    drag(5 * 16)
    expect(width()).toBe('35rem')

    unmount()
    render(<Row />)
    expect(width()).toBe('35rem')
  })

  it('stops where the table needs the room, where the controls would leave, and at 20rem', () => {
    const { unmount } = render(<Row />)
    drag(100 * 16)
    // 60rem of window less the 14 the bar and the controls take.
    expect(width()).toBe('46rem')
    drag(-100 * 16)
    expect(width()).toBe('20rem')
    unmount()

    render(<Row row={64 * 16} />)
    drag(100 * 16)
    // 64 less the row's own 3.5625 and the table's 27.5.
    expect(width()).toBe('32.938rem')
  })

  it('goes back to the window’s own size on reset', () => {
    render(<Row />)
    drag(5 * 16)
    fireEvent.doubleClick(screen.getByRole('button'))
    expect(width()).toBe('')
    expect(window.localStorage.getItem(BOARD_WIDTH_KEY)).toBeNull()
  })

  it('reads a broken stored width as none', () => {
    window.localStorage.setItem(BOARD_WIDTH_KEY, 'wide')
    render(<Row />)
    expect(width()).toBe('')
  })
})
