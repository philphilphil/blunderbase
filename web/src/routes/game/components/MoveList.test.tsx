import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '@/lib/api/keys'
import type { MoveRow } from '@/lib/api/types'

import { pairMoves } from '../gameModel'
import { MoveList, type MoveListVariation } from './MoveList'

function move(ply: number, san: string, extra: Partial<MoveRow> = {}): MoveRow {
  return { ply, move_number: Math.floor(ply / 2) + 1, san, uci: 'e2e4', ...extra }
}

/** 21 quiet moves, then an inaccuracy on Black's 21st — the design's own situation. */
function longGame(): MoveRow[] {
  const moves: MoveRow[] = []
  for (let ply = 0; ply < 41; ply += 1) moves.push(move(ply, `m${ply}`))
  moves.push(move(41, 'Qc7', { classification: 'inaccuracy' }))
  return moves
}

function renderList(moves: MoveRow[], props: Partial<Parameters<typeof MoveList>[0]> = {}) {
  const onSelectPly = vi.fn()
  const onSelectVariationMove = vi.fn()
  const onSelectKeptMove = vi.fn()
  // A move's signs ask what the owner's own ones mean.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(queryKeys.noteSymbols(), {
    own: [{ sign: '★', meaning: 'Look at again' }],
    used: [],
  })
  const view = render(
    <MoveList
      pairs={pairMoves(moves)}
      cursor={-1}
      collapsedThrough={null}
      better={null}
      plyCount={moves.length}
      onSelectPly={onSelectPly}
      onSelectVariationMove={onSelectVariationMove}
      onSelectKeptMove={onSelectKeptMove}
      {...props}
    />,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  )
  return { onSelectPly, onSelectVariationMove, onSelectKeptMove, ...view }
}

const ROW_HEIGHT = 28
const VIEWPORT = 100

/**
 * jsdom has no layout, so the box metrics the scroll effect reads are stood up by hand:
 * every element is `ROW_HEIGHT` tall, stacked in order inside its parent, in a `VIEWPORT`
 * of visible height. `scrollTop` is given a backing store so a write can be read back.
 */
function stubLayout(viewport: () => number = () => VIEWPORT): () => void {
  const scrolled = new WeakMap<Element, number>()
  const original = {
    offsetTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop'),
    offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'),
    clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
    scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'),
  }
  Object.defineProperties(HTMLElement.prototype, {
    offsetTop: {
      configurable: true,
      get(this: HTMLElement) {
        const parent = this.parentElement
        return parent ? [...parent.children].indexOf(this) * ROW_HEIGHT : 0
      },
    },
    offsetHeight: { configurable: true, get: () => ROW_HEIGHT },
    clientHeight: { configurable: true, get: viewport },
  })
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return scrolled.get(this) ?? 0
    },
    set(this: Element, value: number) {
      scrolled.set(this, value)
    },
  })
  return () => {
    for (const [name, descriptor] of Object.entries(original)) {
      const proto = name === 'scrollTop' ? Element.prototype : HTMLElement.prototype
      if (descriptor) Object.defineProperty(proto, name, descriptor)
      else delete (proto as unknown as Record<string, unknown>)[name]
    }
  }
}

let restoreLayout: (() => void) | null = null

afterEach(() => {
  restoreLayout?.()
  restoreLayout = null
})

describe('MoveList', () => {
  it('shows the collapsed-opening affordance and opens it on click', async () => {
    const user = userEvent.setup()
    renderList(longGame(), { collapsedThrough: 18 })

    expect(screen.getByText('moves 1–18 collapsed')).toBeInTheDocument()
    expect(screen.queryByText('m0')).not.toBeInTheDocument()
    expect(screen.getByText('m38')).toBeInTheDocument() // move 20, inside the run-up

    await user.click(screen.getByText('moves 1–18 collapsed'))
    expect(screen.getByText('m0')).toBeInTheDocument()
    expect(screen.queryByText('moves 1–18 collapsed')).not.toBeInTheDocument()
  })

  it('unfolds the opening when the cursor is inside it', () => {
    renderList(longGame(), { collapsedThrough: 18, cursor: 4 })
    expect(screen.getByText('m0')).toBeInTheDocument()
    expect(screen.queryByText('moves 1–18 collapsed')).not.toBeInTheDocument()
  })

  it('badges a flagged move and leaves an ordinary one bare', () => {
    renderList([move(0, 'e4', { classification: 'good' }), move(1, 'Nf6', { classification: 'blunder' })])
    expect(screen.getByLabelText('blunder')).toHaveTextContent('??')
    expect(screen.queryByLabelText('good')).not.toBeInTheDocument()
  })

  it('reports the ply of the move that was clicked', async () => {
    const user = userEvent.setup()
    const { onSelectPly } = renderList([move(0, 'e4'), move(1, 'd5')])
    await user.click(screen.getByText('d5'))
    expect(onSelectPly).toHaveBeenCalledWith(1)
  })

  it('lights the current move in the one selected state, and only that move', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], { cursor: 1 })
    const cellOf = (san: string) => screen.getByText(san).closest('button')!
    // `--bb-selected`, the blue every selected row and segment wears — not a tint of its own.
    expect(cellOf('d5')).toHaveClass('bg-selected')
    expect(cellOf('e4')).not.toHaveClass('bg-selected')
  })

  it('says so when a game has no moves', () => {
    renderList([])
    expect(screen.getByText('No moves — this game has an empty move list.')).toBeInTheDocument()
  })

  it('copies the game from the title strip’s PGN affordance', async () => {
    const writeText = vi.fn(async () => {})
    const user = userEvent.setup()
    // `userEvent.setup()` installs its own clipboard stub, so this replaces it after.
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderList([move(0, 'e4')], { pgn: '[Event "?"]\n\n1. e4 *\n' })

    // An icon tool now: named "Copy PGN", its title carrying the key.
    const copy = screen.getByRole('button', { name: 'Copy PGN' })
    expect(copy).toHaveAttribute('title', 'Copy PGN (C)')
    await user.click(copy)
    expect(writeText).toHaveBeenCalledWith('[Event "?"]\n\n1. e4 *\n')
    // The flash is announced, and the title says it too.
    expect(await screen.findByText('PGN copied')).toBeInTheDocument()
    expect(copy).toHaveAttribute('title', 'PGN copied')
    vi.unstubAllGlobals()
  })

  it('scrolls its own box to the cursor and never the page around it', () => {
    // `scrollIntoView` scrolls every scrollable ancestor, the studio's columns and the
    // window included, so the row is brought into view by hand instead.
    const scrollIntoView = vi.fn()
    const previous = Element.prototype.scrollIntoView
    const undoLayout = stubLayout()
    restoreLayout = () => {
      undoLayout()
      Element.prototype.scrollIntoView = previous
    }
    Element.prototype.scrollIntoView = scrollIntoView

    // Move 21 of 21: the 21st row, below a 100px viewport of 28px rows.
    const { container } = renderList(longGame(), { cursor: 41 })
    const scroller = container.querySelector('.overflow-y-auto')!
    expect(scroller.scrollTop).toBe(20 * ROW_HEIGHT + ROW_HEIGHT - VIEWPORT)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves the cursor’s row alone while it is already in view', () => {
    restoreLayout = stubLayout()
    // Move 2 of 21 sits inside the first viewport, so nothing moves.
    const { container } = renderList(longGame(), { cursor: 2 })
    expect(container.querySelector('.overflow-y-auto')!.scrollTop).toBe(0)
  })

  describe('while the cursor stands still', () => {
    /** The last of 21 rows, scrolled to, in a box whose height and lines can be changed. */
    function atTheLastMove() {
      let viewport = VIEWPORT
      let laidOut = () => {}
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            laidOut = callback
          }
          observe() {}
          disconnect() {}
        },
      )
      const undoLayout = stubLayout(() => viewport)
      restoreLayout = () => {
        undoLayout()
        vi.unstubAllGlobals()
      }
      const list = (cursor: number, variations: MoveListVariation[] = []) => (
        <MoveList
          pairs={pairMoves(longGame())}
          cursor={cursor}
          collapsedThrough={null}
          better={null}
          plyCount={42}
          variations={variations}
          onSelectPly={vi.fn()}
        />
      )
      const { container, rerender } = renderList([])
      rerender(list(41))
      const box = container.querySelector('.overflow-y-auto')!
      const scrollTo = (top: number) => {
        box.scrollTop = top
        fireEvent.scroll(box)
      }
      return {
        box,
        scrollTo,
        step: (cursor: number) => rerender(list(cursor)),
        /** The browser clamps or anchors the scroll before the observer is told. */
        resize: (height: number, clamped?: number) => {
          viewport = height
          if (clamped !== undefined) scrollTo(clamped)
          laidOut()
        },
        /** A line pinned in place of 2.m2 splits that row, so every later one is a row lower. */
        loadPinnedLine: () => {
          rerender(
            list(41, [{ id: null, lineId: 5, base: 2, sans: ['c4'], cursor: null, pinnedThrough: 1 }]),
          )
          laidOut()
        },
      }
    }
    const BOTTOM = 21 * ROW_HEIGHT

    it('follows the move when a pinned line loads above it', () => {
      const { box, loadPinnedLine } = atTheLastMove()
      expect(box.scrollTop).toBe(BOTTOM - VIEWPORT)
      loadPinnedLine()
      expect(box.scrollTop).toBe(BOTTOM + ROW_HEIGHT - VIEWPORT)
    })

    it('follows it in a box that gets lower, and keeps the move at the top of a tiny one', () => {
      const { box, resize } = atTheLastMove()
      resize(60)
      expect(box.scrollTop).toBe(BOTTOM - 60)
      resize(10)
      expect(box.scrollTop).toBe(BOTTOM - ROW_HEIGHT)
      resize(60, 300)
      expect(box.scrollTop).toBe(BOTTOM - 60)
    })

    it('stays where the reader scrolled to, until the next step', () => {
      const { box, scrollTo, resize, loadPinnedLine, step } = atTheLastMove()
      scrollTo(0)
      loadPinnedLine()
      resize(60)
      expect(box.scrollTop).toBe(0)
      step(39)
      expect(box.scrollTop).toBe(BOTTOM - ROW_HEIGHT - 60)
      resize(40)
      expect(box.scrollTop).toBe(BOTTOM - ROW_HEIGHT - 40)
    })
  })

  it('draws the active variation under the move it replaces', () => {
    // 1.e4 d5, and a line played off the position after 1.e4 — so it stands in for 1…d5.
    renderList([move(0, 'e4'), move(1, 'd5'), move(2, 'exd5'), move(3, 'Qxd5')], {
      cursor: 0,
      variations: [{ id: null, base: 1, sans: ['c6', 'd4', 'Nf6'], cursor: 2 }],
    })

    const line = screen.getByTestId('move-variation')
    // The gaps are flex, not text: the row reads `(1…c6 2.d4 Nf6)` on screen.
    expect(line).toHaveTextContent('1…c62.d4Nf6')
    // It is drawn inside the row of the move it replaces, not appended to the table.
    // The gutter numbers the row without a dot, the way an analysis board does.
    const row = screen.getByText('1').closest('div')!.parentElement!
    expect(row.contains(line)).toBe(true)
  })

  it('holds each clock in its own move’s cell, and marks the pair in the gutter', () => {
    renderList(
      [move(0, 'e4', { clock: 598 }), move(1, 'd5', { clock: 597, classification: 'blunder' })],
      { cursor: 1 },
    )
    // #45: White's clock used to sit beside Black's move. Now each is inside its button.
    const white = screen.getByRole('button', { name: /e4/ })
    const black = screen.getByRole('button', { name: /d5/ })
    expect(within(white).getByTestId('move-clock')).toHaveTextContent('9:58')
    expect(within(black).getByTestId('move-clock')).toHaveTextContent('9:57')
    // The glyph is text after the move, still named for a screen reader.
    expect(within(black).getByLabelText('blunder')).toHaveTextContent('??')
    // The current move fills its cell; the pair says so in its number, not a tinted row.
    expect(black).toHaveClass('bg-selected')
    expect(screen.getByText('1')).toHaveClass('text-accent-teal')
  })

  it('lights the move the board is standing on, and only that one', () => {
    const { rerender } = renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: 0,
      variations: [{ id: null, base: 1, sans: ['c6', 'd4'], cursor: 1 }],
    })
    const lit = () =>
      within(screen.getByTestId('move-variation'))
        .getAllByRole('button')
        .filter((button) => button.className.includes('bg-selected'))
        .map((button) => button.textContent)

    expect(lit()).toEqual(['c6'])

    rerender(
      <MoveList
        pairs={pairMoves([move(0, 'e4'), move(1, 'd5')])}
        cursor={0}
        collapsedThrough={null}
        better={null}
        plyCount={2}
        variations={[{ id: null, base: 1, sans: ['c6', 'd4'], cursor: 2 }]}
        onSelectPly={vi.fn()}
      />,
    )
    expect(lit()).toEqual(['d4'])

    // At the head of the line the board is on the game position, so nothing in it is lit.
    rerender(
      <MoveList
        pairs={pairMoves([move(0, 'e4'), move(1, 'd5')])}
        cursor={0}
        collapsedThrough={null}
        better={null}
        plyCount={2}
        variations={[{ id: null, base: 1, sans: ['c6', 'd4'], cursor: 0 }]}
        onSelectPly={vi.fn()}
      />,
    )
    expect(lit()).toEqual([])
  })

  it('moves the cursor to the variation move that was clicked', async () => {
    const user = userEvent.setup()
    const { onSelectVariationMove } = renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: 0,
      variations: [{ id: null, base: 1, sans: ['c6', 'd4'], cursor: 1 }],
    })

    await user.click(within(screen.getByTestId('move-variation')).getByRole('button', { name: 'd4' }))
    expect(onSelectVariationMove).toHaveBeenCalledWith(1)
  })

  it('splits the row for a line in place of White’s move, and says what goes on below', () => {
    renderList([move(0, 'e4'), move(1, 'd5'), move(2, 'exd5'), move(3, 'Qxd5')], {
      cursor: 3,
      variations: [{ id: null, lineId: 1, base: 2, sans: ['e5', 'c5'], cursor: null }],
    })
    // 2 exd5 … / 2.e5 c5 / 2 … Qxd5: under the move it replaces and before the answer to it.
    const table = screen.getByTestId('kept-variation').closest('.text-lead')!
    expect(table).toHaveTextContent('1e4d52exd5…2.e5c52…Qxd5')
    // Only the half with the current move is marked.
    expect(screen.getAllByText('2').map((n) => n.classList.contains('text-accent-teal'))).toEqual([
      false,
      true,
    ])
  })

  it('puts a line that goes on after the last move under that move', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: 1,
      variations: [{ id: 1, base: 2, sans: ['exd5'], cursor: null }],
    })
    const table = screen.getByTestId('kept-variation').closest('.text-lead')!
    expect(table).toHaveTextContent('1e4d52.exd5')
  })

  it('lights no move of the game while the board is in a line', () => {
    const lines = (cursor: number) => [{ id: 1, base: 1, sans: ['c6', 'd4'], cursor }]
    const { unmount } = renderList([move(0, 'e4'), move(1, 'd5')], { cursor: 0, variations: lines(1) })
    expect(screen.getByRole('button', { name: 'e4' })).not.toHaveClass('bg-selected')
    unmount()
    // At its head the board is on the game again.
    renderList([move(0, 'e4'), move(1, 'd5')], { cursor: 0, variations: lines(0) })
    expect(screen.getByRole('button', { name: 'e4' })).toHaveClass('bg-selected')
  })

  it('shows the clock or the evaluation beside each move, never both', async () => {
    const user = userEvent.setup()
    const onFigureChange = vi.fn()
    const moves = [
      { ...move(0, 'e4'), clock: 180, eval_after_cp: 30, eval_after_mate: null },
      // Stored from the mover's side, shown from White's.
      { ...move(1, 'd5'), clock: 170, eval_after_cp: -45, eval_after_mate: null },
      { ...move(2, 'exd5'), clock: 175 },
    ]
    const { unmount } = renderList(moves, { onFigureChange })
    expect(screen.getAllByTestId('move-clock').map((cell) => cell.textContent)).toEqual([
      '3:00',
      '2:50',
      '2:55',
    ])
    expect(screen.queryByTestId('move-eval')).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Eval' }))
    expect(onFigureChange).toHaveBeenCalledWith('eval')
    unmount()

    renderList(moves, { figure: 'eval' })
    expect(screen.queryByTestId('move-clock')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('move-eval').map((cell) => cell.textContent)).toEqual([
      '+0.30',
      '+0.45',
      '',
    ])
    // Nothing to choose between, no switch.
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('offers the better line under a mistake, with its evaluation and no words', async () => {
    const user = userEvent.setup()
    const onSelectBetterMove = vi.fn()
    const better = { ply: 0, sans: ['e4', 'e5'], moves: ['e2e4', 'e7e5'], score: { cp: 30 } }
    const { unmount } = renderList([move(0, 'f3'), move(1, 'd5')], {
      cursor: 0,
      better,
      onSelectBetterMove,
    })
    const line = screen.getByTestId('better-line')
    expect(line.textContent).toBe('+0.301.e4e5')
    await user.click(within(line).getByRole('button', { name: 'e5' }))
    expect(onSelectBetterMove).toHaveBeenCalledWith(1)
    unmount()
    // Walked into, it is a line of the table like any other, and not there twice. It keeps its
    // place before the older ones.
    renderList([move(0, 'f3'), move(1, 'd5')], {
      cursor: -1,
      better,
      variations: [
        { id: 1, base: 0, sans: ['d4'], cursor: null },
        { id: 2, base: 0, sans: ['e4', 'e5', 'Nf3'], cursor: 2 },
      ],
    })
    expect(screen.queryByTestId('better-line')).not.toBeInTheDocument()
    expect(screen.getAllByTestId(/-variation$/).map((row) => row.textContent)).toEqual([
      '+0.301.e4e52.Nf3',
      '1.d4',
    ])
  })

  it('shows a line that is not pinned only at its move, and from where it starts', () => {
    const at = (cursor: number, lineId?: number) => {
      const { unmount } = renderList([move(0, 'e4'), move(1, 'd5'), move(2, 'exd5')], {
        cursor,
        variations: [{ id: lineId ? null : 1, lineId, base: 1, sans: ['c6'], cursor: null }],
      })
      const there = screen.queryByTestId('kept-variation') !== null
      unmount()
      return there
    }
    expect([-1, 0, 1, 2].map((cursor) => at(cursor))).toEqual([false, true, true, false])
    expect([-1, 0, 1, 2].map((cursor) => at(cursor, 5))).toEqual([true, true, true, true])
  })

  it('puts a line that starts with the game’s own moves where it leaves them', async () => {
    const user = userEvent.setup()
    const onSelectLineMove = vi.fn()
    const { unmount } = renderList([move(0, 'e4'), move(1, 'd5'), move(2, 'exd5')], {
      cursor: 2,
      onSelectLineMove,
      variations: [
        {
          id: null,
          lineId: 5,
          base: 0,
          sans: ['e4', 'c6', 'd4'],
          cursor: null,
          noted: [0],
          noteTexts: new Map([[0, ['King’s pawn']]]),
        },
      ],
    })
    // 1.e4 c6 in a game that went 1.e4 d5 is an alternative to 1…d5.
    const line = screen.getByTestId('kept-variation')
    expect(line.textContent).toBe('1…c62.d4')
    await user.click(within(line).getByRole('button', { name: 'c6' }))
    expect(onSelectLineMove).toHaveBeenCalledWith(5, 1)
    // What was written on the shared move is on the game's.
    expect(screen.getByRole('button', { name: 'e4' })).toHaveAttribute('title', 'King’s pawn')
    unmount()
    // Standing on a shared move is standing on the game.
    renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: -1,
      variations: [{ id: 1, base: 0, sans: ['e4', 'c6'], cursor: 1 }],
    })
    expect(screen.getByRole('button', { name: 'e4' })).toHaveClass('bg-selected')
  })

  it('draws a line off the starting position under the first move', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], {
      variations: [{ id: null, base: 0, sans: ['d4', 'd5'], cursor: 1 }],
    })
    const line = screen.getByTestId('move-variation')
    expect(line).toHaveTextContent('1.d4d5')
    expect(
      line.compareDocumentPosition(screen.getByText('e4')) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()
  })

  it('stacks the kept lines under the moves they replace, in the order they were walked', () => {
    // Two lines in place of 1…d5 and one in place of 2…Qxd5.
    renderList([move(0, 'e4'), move(1, 'd5'), move(2, 'exd5'), move(3, 'Qxd5')], {
      cursor: 3,
      variations: [
        { id: 1, lineId: 1, base: 1, sans: ['c6', 'd4'], cursor: null },
        { id: 2, lineId: 2, base: 1, sans: ['e5'], cursor: null },
        { id: 3, lineId: 3, base: 3, sans: ['Nc3', 'Qa5'], cursor: null },
      ],
    })

    const lines = screen.getAllByTestId('kept-variation')
    expect(lines.map((line) => line.textContent)).toEqual([
      '1…c62.d4',
      '1…e5',
      '2…Nc33.Qa5',
    ])
    // Under move 1 for the first two, under move 2 for the third.
    const rowOf = (san: string) =>
      screen.getByRole('button', { name: san }).closest('div')!.parentElement!
    expect(rowOf('e4').contains(lines[0]!)).toBe(true)
    expect(rowOf('e4').contains(lines[1]!)).toBe(true)
    expect(rowOf('exd5').contains(lines[2]!)).toBe(true)
  })

  it('draws the walked line and the kept ones together, each once', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: 0,
      variations: [
        { id: 1, base: 1, sans: ['c6', 'd4'], cursor: 1 },
        { id: 2, base: 1, sans: ['e5'], cursor: null },
      ],
    })

    // The line being walked keeps its lit move; the kept one is beside it, quiet and with
    // nothing lit.
    expect(screen.getByTestId('move-variation')).toHaveTextContent('1…c62.d4')
    const quiet = screen.getByTestId('kept-variation')
    expect(quiet).toHaveTextContent('1…e5')
    expect(
      within(quiet)
        .getAllByRole('button')
        .some((button) => button.className.includes('bg-selected')),
    ).toBe(false)
  })

  it('holds every line in the order it was walked, whichever one the board is in', () => {
    // Three lines off the position after 1.e4, walked in this order; the board is standing
    // in the middle one, which is where it was walked and where it stays.
    const lines: MoveListVariation[] = [
      { id: 1, base: 1, sans: ['c6', 'd4'], cursor: null },
      { id: 2, base: 1, sans: ['e5'], cursor: 1 },
      { id: 3, base: 1, sans: ['Nf6'], cursor: null },
    ]
    const { rerender } = renderList([move(0, 'e4'), move(1, 'd5')], { cursor: 0, variations: lines })

    const rows = () =>
      screen.getAllByTestId(/-variation$/).map((row) => [row.dataset.testid, row.textContent])
    expect(rows()).toEqual([
      ['kept-variation', '1…c62.d4'],
      ['move-variation', '1…e5'],
      ['kept-variation', '1…Nf6'],
    ])

    // The board walks into the oldest of them: the hot styling moves to its row, and not
    // the row itself.
    rerender(
      <MoveList
        pairs={pairMoves([move(0, 'e4'), move(1, 'd5')])}
        cursor={0}
        collapsedThrough={null}
        better={null}
        plyCount={2}
        variations={lines.map((entry) => ({
          ...entry,
          cursor: entry.id === 1 ? 2 : null,
        }))}
        onSelectPly={vi.fn()}
      />,
    )
    expect(rows()).toEqual([
      ['move-variation', '1…c62.d4'],
      ['kept-variation', '1…e5'],
      ['kept-variation', '1…Nf6'],
    ])
    expect(
      within(screen.getByTestId('move-variation')).getByRole('button', { name: 'd4' }).className,
    ).toContain('bg-selected')
  })

  it('draws a line the store has not seen yet after the ones it has', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: 0,
      variations: [
        { id: 1, base: 1, sans: ['c6'], cursor: null },
        { id: 2, base: 1, sans: ['e5'], cursor: null },
        { id: null, base: 1, sans: ['Nf6', 'd4'], cursor: 1 },
      ],
    })

    expect(
      screen.getAllByTestId(/-variation$/).map((row) => [row.dataset.testid, row.textContent]),
    ).toEqual([
      ['kept-variation', '1…c6'],
      ['kept-variation', '1…e5'],
      ['move-variation', '1…Nf62.d4'],
    ])
  })

  it('orders the lines whose move is folded away the same way', () => {
    // With no row to stand under they lead the table, the newest of them last there too.
    renderList(longGame(), {
      collapsedThrough: 18,
      variations: [
        { id: 1, base: 0, sans: ['d4'], cursor: null },
        { id: null, base: 0, sans: ['c4'], cursor: 0 },
      ],
    })

    const rows = screen.getAllByTestId(/-variation$/)
    expect(rows.map((row) => [row.dataset.testid, row.textContent])).toEqual([
      ['kept-variation', '1.d4'],
      ['move-variation', '1.c4'],
    ])
    expect(
      rows[1]!.compareDocumentPosition(screen.getByText('m38')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('names the kept line a click landed in, and which of its moves', async () => {
    const user = userEvent.setup()
    const { onSelectKeptMove } = renderList([move(0, 'e4'), move(1, 'd5')], {
      cursor: 0,
      variations: [{ id: 9, base: 1, sans: ['c6', 'd4'], cursor: null }],
    })

    await user.click(
      within(screen.getByTestId('kept-variation')).getByRole('button', { name: 'd4' }),
    )
    expect(onSelectKeptMove).toHaveBeenCalledWith(9, 1)
  })

  it('walks the line the board is in rather than re-entering it, kept row or not', async () => {
    const user = userEvent.setup()
    const { onSelectVariationMove, onSelectKeptMove } = renderList(
      [move(0, 'e4'), move(1, 'd5')],
      { cursor: 0, variations: [{ id: 7, base: 1, sans: ['c6', 'd4'], cursor: 1 }] },
    )

    await user.click(
      within(screen.getByTestId('move-variation')).getByRole('button', { name: 'd4' }),
    )
    expect(onSelectVariationMove).toHaveBeenCalledWith(1)
    expect(onSelectKeptMove).not.toHaveBeenCalled()
  })

  it('keeps a kept line whose anchor is folded away at the top of the table', () => {
    renderList(longGame(), {
      collapsedThrough: 18,
      variations: [{ id: null, lineId: 1, base: 3, sans: ['Nc3'], cursor: null }],
    })
    // Move 2 is behind the fold, so the line leads the list rather than vanishing with it.
    const line = screen.getByTestId('kept-variation')
    expect(
      line.compareDocumentPosition(screen.getByText('m38')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('leaves the PGN affordance out when there is nothing to copy', () => {
    renderList([move(0, 'e4')])
    expect(screen.queryByRole('button', { name: 'Copy PGN' })).not.toBeInTheDocument()
  })

  it('hides its title strip when the caller draws its own', () => {
    // What the phone layout does: its own strip names the pane (`MobileGameView`), so the
    // list's strip goes, and every move is still drawn.
    renderList([move(0, 'e4'), move(1, 'e5')], { showTitleStrip: false, pgn: '1. e4 e5 *' })
    expect(screen.queryByRole('heading', { name: 'Moves' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy PGN' })).not.toBeInTheDocument()
    expect(screen.getByText('e4')).toBeInTheDocument()
    expect(screen.getByText('e5')).toBeInTheDocument()
  })

  it('wears a plain title, not tabs — there is one view, and no Flagged filter', () => {
    renderList([move(0, 'e4'), move(1, 'd5', { classification: 'blunder' })])
    // A tablist of one would announce a choice there is none of.
    expect(screen.getByRole('heading', { name: 'Moves' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    // The plies count stays beside it.
    expect(screen.getByText('2 plies')).toBeInTheDocument()
  })

  describe('the clock column', () => {
    // `clock` on a move is the reading when it was played — the `%clk` Lichess prints beside
    // the move — and the column shows it as it is, the same reading `services/stats.py`
    // counts time trouble by. White starts on 3:00 and burns it; Black barely moves.
    const clocked = () => [
      move(0, 'e4', { clock: 178 }),
      move(1, 'c5', { clock: 179 }),
      move(2, 'Nf3', { clock: 139 }),
      move(3, 'e6', { clock: 175 }),
      move(4, 'd4', { clock: 19 }),
      move(5, 'cxd4', { clock: 170 }),
      move(6, 'Nxd4', { clock: 8 }),
      move(7, 'g6', { clock: 166 }),
    ]

    const clocks = () =>
      screen.getAllByTestId('move-clock').map((cell) => cell.textContent)

    it('shows the clock as it read when the move was played', () => {
      renderList(clocked())
      // Every move has its own reading, the first ones included: the number beside 3. d4
      // is the 0:19 the site showed when it was played.
      expect(clocks()).toEqual(['2:58', '2:59', '2:19', '2:55', '0:19', '2:50', '0:08', '2:46'])
    })

    it('colours a reading under twenty seconds in the mistake token', () => {
      renderList(clocked())
      const cells = screen.getAllByTestId('move-clock')
      // 0:19 is White's third move; the 2:50 beside it is not in trouble.
      expect(cells[4]).toHaveTextContent('0:19')
      expect(cells[4]!.className).toContain('text-mistake')
      // A reading out of trouble is still data, so the quietest AA step rather than `faint`.
      expect(cells[5]!.className).toContain('text-dim-2')
    })

    it('draws no column at all for a game played without clocks', () => {
      renderList([move(0, 'e4'), move(1, 'd5')])
      expect(screen.queryAllByTestId('move-clock')).toHaveLength(0)
    })

    it('reads each row off every pair, folded opening included', () => {
      // The readings are keyed off every pair, not the ones left after the fold has taken
      // the opening off screen, so the first visible row still finds its own.
      const moves = longGame().map((row, index) => ({ ...row, clock: 300 - index * 5 }))
      renderList(moves, { collapsedThrough: 10 })
      // Move 11's white cell is ply 20: 300 - 20 * 5 = 200s = 3:20.
      expect(clocks()[0]).toBe('3:20')
    })
  })

  it('marks a noted move with the note icon, and its tooltip is the note and nothing else', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], {
      notedMoves: new Map([[1, ['Too slow here.', 'Again.']]]),
    })
    const cellOf = (san: string) => screen.getByText(san).closest('button')!
    expect(cellOf('d5')).toHaveAttribute('title', 'Too slow here.\n\nAgain.')
    expect(cellOf('d5').querySelector('svg')).not.toBeNull()
    // A move with no note has no tooltip at all: repeating "1.e4" over e4 said nothing.
    expect(cellOf('e4')).not.toHaveAttribute('title')
    expect(cellOf('e4').querySelector('svg')).toBeNull()
  })

  it('shows a pinned line’s note on hover, and nothing over its other moves', () => {
    renderList([move(0, 'e4'), move(1, 'd5')], {
      variations: [
        {
          id: null,
          lineId: 7,
          base: 1,
          sans: ['c6', 'd4'],
          cursor: null,
          pinnedThrough: 2,
          noted: [1],
          noteTexts: new Map([[1, ['The Caro-Kann plan.']]]),
        },
      ],
    })
    const line = within(screen.getByTestId('kept-variation'))
    expect(line.getByRole('button', { name: /d4/ })).toHaveAttribute('title', 'The Caro-Kann plan.')
    expect(line.getByRole('button', { name: 'c6' })).not.toHaveAttribute('title')
  })

  describe('the menu on a line’s moves', () => {
    const GAME = [move(0, 'e4'), move(1, 'd5')]
    const LINE: MoveListVariation = {
      id: null,
      lineId: 5,
      base: 1,
      sans: ['c6', 'd4', 'd5', 'Nc3'],
      moves: ['c7c6', 'd2d4', 'd7d5', 'b1c3'],
      cursor: null,
      pinnedThrough: 2,
    }
    const edits = () => ({ onPin: vi.fn(), onRemove: vi.fn() })
    const at = (san: string) =>
      within(screen.getByTestId('kept-variation')).getByRole('button', { name: san })
    const entry = (name: string) => screen.getByRole('menuitem', { name })
    const going = () =>
      [...document.querySelectorAll('[data-going]')].map((button) => button.textContent)

    it('offers what can be done from the move that was clicked, and moves no board', async () => {
      const user = userEvent.setup()
      const variationEdits = edits()
      const onSelectLineMove = vi.fn()
      renderList(GAME, { variations: [LINE], variationEdits, onSelectLineMove })
      // Pinned as far as 2.d4: only beyond it is there something to pin.
      await user.pointer({ target: at('d4'), keys: '[MouseRight]' })
      expect(entry('Pin up to here')).toBeDisabled()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(at('d4')).toHaveFocus()

      await user.pointer({ target: at('d5'), keys: '[MouseRight]' })
      await user.click(entry('Pin up to here'))
      expect(variationEdits.onPin).toHaveBeenCalledWith(LINE, 3)
      await user.pointer({ target: at('d5'), keys: '[MouseRight]' })
      await user.click(entry('Remove moves after this'))
      expect(variationEdits.onRemove).toHaveBeenLastCalledWith(LINE, 3)
      await user.pointer({ target: at('Nc3'), keys: '[MouseRight]' })
      expect(entry('Remove moves after this')).toBeDisabled()
      await user.click(entry('Remove line'))
      expect(variationEdits.onRemove).toHaveBeenLastCalledWith(LINE, 0)
      expect(onSelectLineMove).not.toHaveBeenCalled()
    })

    it('strikes through the moves the entry pointed at would take, in this line only', async () => {
      const user = userEvent.setup()
      renderList(GAME, {
        variations: [LINE, { ...LINE, lineId: 6, sans: ['c6', 'Nc3'], moves: ['c7c6', 'b1c3'] }],
        variationEdits: edits(),
        onSelectLineMove: vi.fn(),
      })
      const [first] = screen.getAllByTestId('kept-variation')
      const d4 = within(first!).getByRole('button', { name: 'd4' })
      await user.pointer({ target: d4, keys: '[MouseRight]' })
      expect(going()).toEqual([])
      await user.hover(entry('Remove moves after this'))
      expect(going()).toEqual(['d5', 'Nc3'])
      await user.hover(entry('Remove line'))
      expect(going()).toEqual(['c6', 'd4', 'd5', 'Nc3'])
      await user.hover(entry('Pin up to here'))
      expect(going()).toEqual([])
      await user.hover(entry('Remove line'))
      await user.click(document.body)
      expect(going()).toEqual([])
    })

    it('stays open while its line is pinned under it, and closes when the line goes', async () => {
      const user = userEvent.setup()
      const variationEdits = edits()
      const walked = { ...LINE, lineId: null, pinnedThrough: 0, cursor: 2 }
      const { rerender } = renderList(GAME, { variations: [walked], variationEdits })
      const list = (variations: MoveListVariation[]) => (
        <MoveList
          pairs={pairMoves(GAME)}
          cursor={-1}
          collapsedThrough={null}
          better={null}
          plyCount={2}
          onSelectPly={vi.fn()}
          onSelectVariationMove={vi.fn()}
          variations={variations}
          variationEdits={variationEdits}
        />
      )
      await user.pointer({
        target: screen.getByRole('button', { name: 'd4' }),
        keys: '[MouseRight]',
      })
      expect(entry('Pin up to here')).toBeEnabled()
      const pinned = { ...walked, lineId: 9, pinnedThrough: 2 }
      rerender(list([pinned]))
      expect(entry('Pin up to here')).toBeDisabled()
      await user.click(entry('Remove moves after this'))
      expect(variationEdits.onRemove).toHaveBeenCalledWith(pinned, 2)

      await user.pointer({
        target: screen.getByRole('button', { name: 'd4' }),
        keys: '[MouseRight]',
      })
      rerender(list([]))
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      rerender(list([pinned]))
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })

    it('has none on the engine’s line, on the game’s moves, or without the edits', () => {
      const better = { ply: 1, sans: ['c6'], moves: ['c7c6'], score: null }
      const { unmount } = renderList(GAME, { cursor: 1, better, variationEdits: edits() })
      expect(fireEvent.contextMenu(screen.getByRole('button', { name: 'c6' }))).toBe(true)
      expect(fireEvent.contextMenu(screen.getByRole('button', { name: 'e4' }))).toBe(true)
      unmount()
      renderList(GAME, { variations: [LINE], onSelectLineMove: vi.fn() })
      expect(fireEvent.contextMenu(at('d4'))).toBe(true)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })
  })

  it('does not put the moves cut off a better line back beside it', () => {
    renderList([move(0, 'f3'), move(1, 'd5')], {
      cursor: 0,
      better: { ply: 0, sans: ['e4', 'e5'], moves: ['e2e4', 'e7e5'], score: { cp: 30 } },
      variations: [{ id: 1, base: 0, sans: ['e4'], cursor: null }],
    })
    expect(screen.queryByTestId('better-line')).not.toBeInTheDocument()
    expect(screen.getByTestId('kept-variation').textContent).toBe('+0.301.e4')
  })

  describe('the owner’s signs', () => {
    const cellOf = (san: string) => screen.getByText(san).closest('button')!
    const blunder = { classification: 'blunder' as const, clock: 95 }

    it('puts the owner’s verdict in the engine’s place, colour and all', () => {
      renderList([move(0, 'e4'), move(1, 'Qb6', blunder)], {
        moveSymbols: new Map([[1, ['★', '?']]]),
      })
      expect(cellOf('Qb6')).toHaveTextContent('Qb6?★1:35')
      expect(screen.getByRole('img', { name: 'Mistake, Look at again' })).toBeInTheDocument()
      expect(screen.queryByLabelText('blunder')).not.toBeInTheDocument()
      expect(screen.getByText('Qb6')).not.toHaveClass('text-blunder')
      // The colour of the word, whoever said it, on the move and on the mark.
      expect(screen.getByText('Qb6')).toHaveClass('text-mistake')
      expect(screen.getByText('?')).toHaveClass('text-mistake')
      expect(screen.getByText('★')).toHaveClass('text-dim')
    })

    it('leaves a move plain that the owner calls good, whatever the engine says', () => {
      renderList([move(0, 'e4'), move(1, 'Qb6', blunder)], {
        moveSymbols: new Map([[1, ['!']]]),
      })
      expect(screen.getByText('Qb6')).not.toHaveClass('text-blunder')
      expect(screen.getByText('Qb6')).not.toHaveClass('font-medium')
    })

    it('stands any other sign beside the engine’s mark', () => {
      renderList([move(0, 'e4'), move(1, 'Qb6', blunder)], {
        moveSymbols: new Map([[1, ['→']]]),
      })
      expect(cellOf('Qb6')).toHaveTextContent('Qb6??→1:35')
      expect(screen.getByText('Qb6')).toHaveClass('text-blunder')
    })

    it('draws three of them and counts the rest', () => {
      renderList([move(0, 'e4')], { moveSymbols: new Map([[0, ['!', '=', '→', '⊕', '★']]]) })
      expect(cellOf('e4')).toHaveTextContent('e4!=→+2')
    })

    it('draws no note icon and no tooltip for a note without words', () => {
      renderList([move(0, 'e4'), move(1, 'd5')], {
        moveSymbols: new Map([[0, ['!']]]),
        notedMoves: new Map([
          [0, ['']],
          [1, ['', 'Too slow here.']],
        ]),
      })
      expect(cellOf('e4').querySelector('svg')).toBeNull()
      expect(cellOf('e4')).not.toHaveAttribute('title')
      expect(cellOf('d5').querySelector('svg')).not.toBeNull()
      expect(cellOf('d5')).toHaveAttribute('title', 'Too slow here.')
    })

    it('draws them on a line’s moves, with the icon only where there are words', () => {
      renderList([move(0, 'e4'), move(1, 'd5')], {
        variations: [
          {
            id: null,
            lineId: 7,
            base: 1,
            sans: ['c6', 'd4', 'd5'],
            cursor: null,
            noted: [0, 1],
            noteTexts: new Map([
              [0, ['']],
              [1, ['The Caro-Kann plan.']],
            ]),
            symbols: new Map([[0, ['!', '⇆', '★']]]),
          },
        ],
      })
      const [c6, d4] = within(screen.getByTestId('kept-variation')).getAllByRole('button')
      expect(c6).toHaveTextContent('c6!⇆★')
      expect(c6!.querySelector('svg')).toBeNull()
      expect(d4!.querySelector('svg')).not.toBeNull()
    })
  })
})
