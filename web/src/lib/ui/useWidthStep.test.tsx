import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSinglePane, MOBILE_QUERY, STACKED_QUERY, TOUCH_QUERY } from './media'
import { useWidthStep } from './useWidthStep'

const STEPS = [10, 20]
const NEEDS = { mouse: 10, touch: 20 }

/** The pane's width, in `rem` of jsdom's 16px, and what tells the hook that it changed. */
let width = 0
let resized: () => void = () => {}

function Pane() {
  const [ref, step] = useWidthStep(STEPS)
  const single = useSinglePane(step, NEEDS)
  return (
    <div ref={ref} data-testid="pane">
      {String(step)} {String(single)}
    </div>
  )
}

function answering(...queries: string[]) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: queries.includes(query),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, width * 16, 0),
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the room the panes have', () => {
  it('follows the width, step by step, from the first paint on', () => {
    width = 12
    render(<Pane />)
    expect(screen.getByTestId('pane')).toHaveTextContent('10 null')
    for (const [to, says] of [
      [9.9, '0 rows'],
      [25, '20 null'],
    ] as const) {
      width = to
      act(() => resized())
      expect(screen.getByTestId('pane')).toHaveTextContent(says)
    }
  })

  it('takes an unmeasured width for room enough', () => {
    width = 0
    render(<Pane />)
    expect(screen.getByTestId('pane')).toHaveTextContent('null null')
  })

  it('asks for more under a finger', () => {
    answering(TOUCH_QUERY)
    width = 12
    render(<Pane />)
    expect(screen.getByTestId('pane')).toHaveTextContent('10 rows')
  })

  it('goes under the board in a window held upright, however wide', () => {
    answering(STACKED_QUERY)
    width = 25
    render(<Pane />)
    expect(screen.getByTestId('pane')).toHaveTextContent('20 under')
  })

  it('says nothing on a phone, whatever was measured before it was turned upright', () => {
    answering(MOBILE_QUERY, STACKED_QUERY)
    width = 5
    render(<Pane />)
    expect(screen.getByTestId('pane')).toHaveTextContent('0 null')
  })
})
