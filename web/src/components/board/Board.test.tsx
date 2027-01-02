import type { Api } from '@lichess-org/chessground/api'
import type { DrawShape } from '@lichess-org/chessground/draw'
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Board, parseLastMove, type BoardProps } from './Board'

/** One empty layer for a caller that has not changed it: a new array is a new layer. */
const NONE: DrawShape[] = []

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'

function board() {
  return screen.getByTestId('board')
}

describe('Board', () => {
  it('orients the board and reorients it when the prop changes', () => {
    const { rerender } = render(<Board fen={START} orientation="white" />)
    expect(board()).toHaveClass('orientation-white')
    rerender(<Board fen={START} orientation="black" />)
    expect(board()).toHaveClass('orientation-black')
  })

  it('draws design 1a’s edge coordinates outside the squares, flipped with the board', () => {
    const { container, rerender } = render(<Board fen={START} />)
    // chessground's own in-square coordinates (design 1b) are off.
    expect(board().querySelector('coords')).toBeNull()
    expect(container.textContent).toBe('87654321abcdefgh')
    rerender(<Board fen={START} orientation="black" />)
    expect(container.textContent).toBe('12345678hgfedcba')
  })

  it('leaves the coordinates off entirely when asked to, and can use the in-square ones', () => {
    const { container, rerender } = render(<Board fen={START} coordinates={false} />)
    expect(container.textContent).toBe('')
    expect(board().querySelector('coords')).toBeNull()
    // 1b's treatment: chessground draws them in the squares, nothing sits outside.
    rerender(<Board fen={START} coordinates="inside" />)
    expect(board().querySelector('coords')).not.toBeNull()
    expect(board().textContent).toBe(container.textContent)
  })

  it('follows the FEN it is given', () => {
    const { rerender } = render(<Board fen={START} />)
    expect(board().querySelectorAll('piece')).toHaveLength(32)
    rerender(<Board fen="8/8/8/4k3/8/8/8/4K3 w - - 0 1" />)
    expect(board().querySelectorAll('piece')).toHaveLength(2)
  })

  it('is created on the position it is given, so nothing animates in from the start', () => {
    // The ref is published from inside the creation effect, before the effect that applies
    // the props — what it sees is what chessground paints first. A board created on the
    // default position would show the initial array and then fly every piece into place.
    const seen: { fen: string | undefined; orientation: string | undefined }[] = []
    render(
      <Board
        ref={(api) => {
          if (api) seen.push({ fen: api.getFen(), orientation: api.state.orientation })
        }}
        fen={AFTER_E4}
        orientation="black"
        lastMove="e2e4"
      />,
    )
    expect(seen[0]?.fen).toBe(AFTER_E4.split(' ')[0])
    expect(seen[0]?.orientation).toBe('black')
  })

  it('marks the last move on the board', () => {
    render(<Board fen={AFTER_E4} lastMove="e2e4" />)
    expect(board().querySelectorAll('square.last-move')).toHaveLength(2)
  })

  it('hands arrows and coloured squares to chessground as shapes', () => {
    // jsdom gives the board no bounds, so chessground cannot lay the SVG out; what the
    // wrapper is responsible for is the shape list it passes down.
    const api = createRef<Api>()
    render(
      <Board
        ref={api}
        fen={START}
        arrows={[{ from: 'e2', to: 'e4', color: 'accent' }]}
        squares={[{ square: 'd5', color: 'red' }]}
      />,
    )
    expect(api.current?.state.drawable.autoShapes).toEqual([
      // An arrow is drawn under the pieces; a marked square is not an arrow.
      { orig: 'e2', dest: 'e4', brush: 'accent', below: true },
      { orig: 'd5', brush: 'red' },
    ])
  })

  it('defaults an arrow to the engine brush and drops squares it cannot parse', () => {
    const api = createRef<Api>()
    render(
      <Board
        ref={api}
        fen={START}
        arrows={[{ from: 'g1', to: 'f3' }, { from: 'zz', to: 'f3' }]}
      />,
    )
    expect(api.current?.state.drawable.autoShapes).toEqual([
      { orig: 'g1', dest: 'f3', brush: 'accent', below: true },
    ])
  })

  it('recolours chessground’s own brushes to the design palette', () => {
    const api = createRef<Api>()
    render(<Board ref={api} fen={START} />)
    // The coach's four named colours come straight off the classification palette; the
    // board's own arrows come from the quieter `--bb-arrow-*` family instead, so a calmer
    // board never drags the app's accent down with it.
    expect(api.current?.state.drawable.brushes.red?.color).toBe('var(--bb-blunder)')
    expect(api.current?.state.drawable.brushes.accent?.color).toBe('var(--bb-arrow-engine)')
    expect(api.current?.state.drawable.brushes.maia?.color).toBe('var(--bb-arrow-maia)')
    expect(api.current?.state.drawable.brushes.played?.color).toBe('var(--bb-arrow-played)')
  })

  it('puts a custom highlight class on the square it names', () => {
    render(<Board fen={AFTER_E4} squares={[{ square: 'e4', className: 'bb-blunder' }]} />)
    expect(board().querySelectorAll('square.bb-blunder')).toHaveLength(1)
  })

  it('is view-only by default and manipulable when a move handler is given', () => {
    const { rerender } = render(<Board fen={START} />)
    expect(board()).not.toHaveClass('manipulable')
    rerender(<Board fen={START} viewOnly={false} onMove={() => {}} />)
    expect(board()).toHaveClass('manipulable')
  })

  it('does not let the reader draw unless the surface asks for it', () => {
    const api = createRef<Api>()
    render(<Board ref={api} fen={START} viewOnly={false} onMove={() => {}} />)
    expect(api.current?.state.drawable.enabled).toBe(false)
  })

  it('rebuilds the board when `drawable` changes, because chessground only reads it once', () => {
    // `bindBoard` binds the board's `contextmenu` listener from `drawable.enabled` at
    // creation and never looks again, so a reconfigure would leave the browser menu on a
    // board that is supposed to be drawable.
    const seen: (boolean | undefined)[] = []
    const record = (api: Api | null) => {
      if (api) seen.push(api.state.drawable.enabled)
    }
    const { rerender } = render(
      <Board ref={record} fen={START} viewOnly={false} onMove={() => {}} />,
    )
    rerender(<Board ref={record} fen={START} viewOnly={false} onMove={() => {}} drawable />)
    expect(seen).toEqual([false, true])
  })

  it('keeps the app’s own shapes when the reader is allowed to draw', () => {
    // The reader's shapes live in `drawable.shapes`; everything this app draws goes through
    // `setAutoShapes`, which is a separate list.
    const api = createRef<Api>()
    render(
      <Board
        ref={api}
        fen={START}
        viewOnly={false}
        onMove={() => {}}
        drawable
        arrows={[{ from: 'e2', to: 'e4' }]}
      />,
    )
    expect(api.current?.state.drawable.enabled).toBe(true)
    expect(api.current?.state.drawable.autoShapes).toEqual([
      { orig: 'e2', dest: 'e4', brush: 'accent', below: true },
    ])
  })

  it('tears chessground down on unmount and clears the ref', () => {
    const api = createRef<Api>()
    const { unmount } = render(<Board ref={api} fen={START} />)
    expect(api.current).not.toBeNull()
    unmount()
    expect(document.querySelector('cg-board')).toBeNull()
    expect(api.current).toBeNull()
  })
})

describe('the reader’s drawings', () => {
  /** jsdom lays nothing out, so the squares are given a box: 100 to a square, a8 top left. */
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 800, 800),
    )
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const at = (square: string) => ({
    clientX: (square.charCodeAt(0) - 97) * 100 + 50,
    clientY: (8 - Number(square[1])) * 100 + 50,
  })
  const squares = () => board().querySelector('cg-board')!
  const frame = () => act(() => new Promise((done) => setTimeout(done, 40)))
  const RIGHT = { button: 2, buttons: 2 }

  async function stroke(from: string, to: string, init: MouseEventInit = RIGHT) {
    fireEvent.mouseDown(squares(), { ...at(from), ...init })
    fireEvent.mouseMove(document, at(to))
    await frame()
    fireEvent.mouseUp(document, { ...at(to), ...init })
  }

  const ARROW: DrawShape = { orig: 'b6', dest: 'c5', brush: 'red' }

  function setup(props: Partial<BoardProps> = {}) {
    const api = createRef<Api>()
    const onDraw = vi.fn()
    const onMove = vi.fn()
    const element = (next: Partial<BoardProps> = {}) => (
      <Board
        ref={api}
        fen={START}
        viewOnly={false}
        drawable
        onMove={onMove}
        dests={new Map([['e2', ['e3', 'e4']]])}
        drawings={[ARROW]}
        onDraw={onDraw}
        {...props}
        {...next}
      />
    )
    const view = render(element())
    // chessground ignores a synthetic press unless told otherwise.
    api.current!.state.trustAllEvents = true
    return {
      onDraw,
      onMove,
      state: () => api.current!.state,
      shapes: () => api.current!.state.drawable.shapes,
      update: (next: Partial<BoardProps>) => view.rerender(element(next)),
    }
  }

  it('shows what is kept, and another position’s at once, without calling back', () => {
    const { shapes, onDraw, update } = setup()
    expect(shapes()).toEqual([ARROW])
    update({ fen: AFTER_E4, drawings: [] })
    expect(shapes()).toEqual([])
    update({ fen: START, drawings: [ARROW] })
    expect(shapes()).toEqual([ARROW])
    expect(onDraw).not.toHaveBeenCalled()
  })

  it('reports a new arrow, a circle and an erased one, and leaves the caller’s list alone', async () => {
    const mine = [ARROW]
    const { onDraw } = setup({ drawings: mine })
    await stroke('g1', 'f3')
    expect(onDraw).toHaveBeenLastCalledWith([ARROW, { orig: 'g1', dest: 'f3', brush: 'green' }])
    await stroke('d4', 'd4')
    expect(onDraw.mock.lastCall![0]).toHaveLength(3)
    await stroke('g1', 'f3')
    expect(onDraw.mock.lastCall![0]).toEqual([
      ARROW,
      { orig: 'd4', dest: undefined, brush: 'green' },
    ])
    expect(onDraw).toHaveBeenCalledTimes(3)
    expect(mine).toEqual([ARROW])
  })

  it('keeps them through a click on an empty square, a piece and the other side’s', () => {
    const { shapes, onDraw } = setup()
    for (const square of ['e5', 'e2', 'd7']) {
      fireEvent.mouseDown(squares(), { ...at(square), button: 0, buttons: 1 })
      fireEvent.mouseUp(document, at(square))
      expect(shapes()).toEqual([ARROW])
    }
    expect(onDraw).not.toHaveBeenCalled()
  })

  it('does not lose a new one, or one being drawn, to a change that is not about it', async () => {
    const { shapes, state, onDraw, update } = setup({ drawings: NONE })
    await stroke('g1', 'f3')
    // The caller has not handed it back yet when an engine arrow arrives.
    update({ arrows: [{ from: 'e2', to: 'e4' }] })
    expect(shapes()).toHaveLength(1)

    fireEvent.mouseDown(squares(), { ...at('b1'), ...RIGHT })
    update({ arrows: [{ from: 'd2', to: 'd4' }] })
    expect(state().drawable.current?.orig).toBe('b1')
    fireEvent.mouseMove(document, at('c3'))
    await frame()
    fireEvent.mouseUp(document, { ...at('c3'), ...RIGHT })
    expect(onDraw.mock.lastCall![0]).toHaveLength(2)
  })

  it('drops a stroke whose position has gone', async () => {
    const { shapes, onDraw, update } = setup()
    fireEvent.mouseDown(squares(), { ...at('b1'), ...RIGHT })
    await frame()
    update({ fen: AFTER_E4, drawings: [] })
    fireEvent.mouseUp(document, { ...at('c3'), ...RIGHT })
    expect(shapes()).toEqual([])
    expect(onDraw).not.toHaveBeenCalled()
  })

  it('is closed to drawing when nobody takes the result', async () => {
    const { shapes } = setup({ onDraw: undefined })
    await stroke('g1', 'f3')
    expect(shapes()).toEqual([ARROW])
  })

  it('leaves an uncontrolled layer as it was: drawn freely, gone with a click', async () => {
    const { shapes } = setup({ drawings: undefined, onDraw: undefined })
    await stroke('g1', 'f3')
    expect(shapes()).toHaveLength(1)
    fireEvent.mouseDown(squares(), { ...at('e5'), button: 0, buttons: 1 })
    expect(shapes()).toEqual([])
  })

  it('finds the square under a press after the board was pushed down the page', () => {
    const { state } = setup()
    fireEvent.mouseDown(squares(), { ...at('e2'), button: 0, buttons: 1 })
    fireEvent.mouseUp(document, at('e2'))
    fireEvent.mouseDown(squares(), { ...at('e2'), button: 0, buttons: 1 })
    fireEvent.mouseUp(document, at('e2'))

    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(
      new DOMRect(0, 200, 800, 800),
    )
    const pressed = { clientX: at('e2').clientX, clientY: at('e2').clientY + 200 }
    fireEvent.mouseDown(squares(), { ...pressed, button: 0, buttons: 1 })
    expect(state().selected).toBe('e2')
    fireEvent.mouseUp(document, pressed)
  })

  describe('with `drawing` on', () => {
    const LEFT = { button: 0, buttons: 1 }

    it('draws with the left button and moves nothing', async () => {
      const { onDraw, onMove, state } = setup({ drawings: NONE, drawing: true })
      await stroke('e2', 'e4', LEFT)
      expect(onDraw).toHaveBeenCalledWith([{ orig: 'e2', dest: 'e4', brush: 'green' }])
      expect(state().selected).toBeUndefined()
      expect(onMove).not.toHaveBeenCalled()
      await stroke('e2', 'e4', LEFT)
      expect(onDraw).toHaveBeenLastCalledWith([])
    })

    it('draws with one finger, a tap however short being a circle, and stops the scroll', () => {
      const { onDraw } = setup({ drawings: NONE, drawing: true })
      const touch = { ...at('d5'), identifier: 1, target: squares() }
      const press = createEvent.touchStart(squares(), { touches: [touch], targetTouches: [touch] })
      fireEvent(squares(), press)
      expect(press.defaultPrevented).toBe(true)
      fireEvent.touchEnd(document, { touches: [] })
      expect(onDraw).toHaveBeenCalledWith([{ orig: 'd5', dest: undefined, brush: 'green' }])
    })

    it('gives the board back when it is off again', async () => {
      const { onDraw, state, update } = setup({ drawing: true })
      expect(board().parentElement).toHaveClass('touch-none')
      update({ drawing: false })
      expect(board().parentElement).not.toHaveClass('touch-none')
      fireEvent.mouseDown(squares(), { ...at('e2'), ...LEFT })
      expect(state().selected).toBe('e2')
      fireEvent.mouseUp(document, at('e2'))
      expect(onDraw).not.toHaveBeenCalled()
    })
  })
})

describe('parseLastMove', () => {
  it('reads a UCI move, promotion suffix and all', () => {
    expect(parseLastMove('e2e4')).toEqual(['e2', 'e4'])
    expect(parseLastMove('e7e8q')).toEqual(['e7', 'e8'])
  })

  it('accepts an explicit pair', () => {
    expect(parseLastMove(['g1', 'f3'])).toEqual(['g1', 'f3'])
  })

  it('drops anything that is not two squares', () => {
    expect(parseLastMove(null)).toBeUndefined()
    expect(parseLastMove(undefined)).toBeUndefined()
    expect(parseLastMove('')).toBeUndefined()
    expect(parseLastMove('z9z9')).toBeUndefined()
    expect(parseLastMove('e2')).toBeUndefined()
  })
})
