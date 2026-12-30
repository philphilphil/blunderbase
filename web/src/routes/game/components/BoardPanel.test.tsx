import type { DrawShape } from '@lichess-org/chessground/draw'
import { fireEvent, render, screen } from '@testing-library/react'
import { Chess } from 'chessops/chess'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import type { GameRunSummary, MoveRow, NoteShape, RunResponse } from '@/lib/api/types'
import { resetBoardArrowPrefs, setBoardArrowPrefs } from '@/lib/board/arrowPrefs'

import type { MaiaLevel, PlyPosition } from '../gameModel'
import { BoardPanel } from './BoardPanel'

// chessground needs a laid-out box to draw a shape, which jsdom will not give it. What this
// panel is responsible for is the arrow list, so the board is stood in for by its props.
vi.mock('@/components/board/Board', () => ({
  Board: ({
    arrows,
    squares,
    shapes,
    fen,
    className,
    drawable,
    drawings,
    onDraw,
    drawing,
    children,
  }: {
    arrows?: { from: string; to: string; color?: string; played?: boolean }[]
    squares?: { square: string; className?: string }[]
    shapes?: { orig: string; dest?: string }[]
    fen: string
    className?: string
    drawable?: boolean
    drawings?: { orig: string; dest?: string; brush?: string }[]
    onDraw?: (shapes: { orig: string; dest?: string; brush?: string }[]) => void
    drawing?: boolean
    children?: ReactNode
  }) => (
    <div
      data-testid="board"
      data-fen={fen}
      data-class={className}
      data-drawable={String(!!drawable)}
      data-arrows={(arrows ?? [])
        .map(
          (arrow) =>
            `${arrow.from}${arrow.to}:${arrow.color ?? 'accent'}${arrow.played ? ':played' : ''}`,
        )
        .join(' ')}
      data-squares={(squares ?? [])
        .map((square) => `${square.square}:${square.className ?? ''}`)
        .join(' ')}
      data-shapes={(shapes ?? []).map((shape) => `${shape.orig}${shape.dest ?? ''}`).join(' ')}
      data-drawings={drawings ? JSON.stringify(drawings) : 'free'}
      data-drawing={String(!!drawing)}
      // Stands for a stroke: the board hands back what it holds and one of each kind more.
      onContextMenu={
        onDraw &&
        (() =>
          onDraw([
            ...(drawings ?? []),
            { orig: 'g1', brush: 'green' },
            { orig: 'a1', dest: 'a8', brush: 'accent' },
          ]))
      }
    >
      {children}
    </div>
  ),
}))

/** After 1.e4 — Black to move, the position the blunder 1…d5 was played from. */
const AFTER_E4: PlyPosition = {
  fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  turn: 'black',
  check: false,
}

const BLUNDER: MoveRow = {
  ply: 1,
  move_number: 1,
  san: 'd5',
  uci: 'd7d5',
  classification: 'blunder',
  best_move_uci: 'c7c6',
}

const MAIA: MaiaLevel = {
  rating: '1500',
  moves: [{ uci: 'd7d5', san: 'd5', rank: 1, probability: 0.62 }],
}

function arrows(): string[] {
  const value = screen.getByTestId('board').getAttribute('data-arrows') ?? ''
  return value ? value.split(' ') : []
}

function renderPanel(props: Partial<Parameters<typeof BoardPanel>[0]> = {}) {
  const onSeek = vi.fn()
  const onAnalyse = vi.fn()
  const view = render(
    <TooltipProvider delayDuration={0}>
      <BoardPanel
        position={AFTER_E4}
        orientation="white"
        lastMove={undefined}
        upcoming={BLUNDER}
        engineBest="c7c6"
        maia={null}
        win={46}
        score={{ cp: 40 }}
        cursor={0}
        plyCount={4}
        hints
        onHintsChange={vi.fn()}
        onFlip={vi.fn()}
        onSeek={onSeek}
        finishedRun={null}
        activeRun={null}
        progress={null}
        pending={false}
        onAnalyse={onAnalyse}
        {...props}
      />
    </TooltipProvider>,
  )
  return { onSeek, onAnalyse, ...view }
}

const FINISHED_RUN: GameRunSummary = {
  id: 9,
  requested: true,
  status: 'done',
  multipv: 3,
  finished_at: '2026-08-20T12:00:00Z',
}

/**
 * The arrow preferences are a module-level store over localStorage, and one test below
 * switches two of them off. Clearing the module's cache is not enough to contain that: the
 * next read goes back to the store and finds what was written there, so every later test
 * would draw a board with the engine and Maia arrows off — which is exactly how this file
 * failed on CI while passing on a machine whose Node exposes no localStorage at all.
 *
 * So each test gets its own, following `dashboard/RatingCard.test.tsx`: a fresh store means
 * the defaults, whatever the host provides and whatever the test before it wrote.
 */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  resetBoardArrowPrefs()
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetBoardArrowPrefs()
})

const ACTIVE_RUN: RunResponse = {
  id: 11,
  requested: true,
  status: 'running',
  multipv: 3,
  priority: 10,
  attempts: 0,
  created_at: '2026-08-20T12:00:00Z',
}

describe('BoardPanel arrows', () => {
  it('draws the engine’s move here and the move the game played, in their own colours', () => {
    renderPanel()
    // 1…c6 is what the engine would play here; 1…d5 is what this game played from here.
    // Both are claims about *this* position, which is why both are arrows.
    expect(arrows()).toEqual(['c7c6:accent', 'd7d5:played'])
    // No disc under either arrowhead: an arrow points at a square by itself. The only
    // square marks left are the flagged move's own two, in its classification's colour.
    expect(screen.getByTestId('board').getAttribute('data-squares')).toBe(
      'd7:bb-blunder d5:bb-blunder',
    )
  })

  it('says nothing about the engine where no run has looked at the position', () => {
    renderPanel({ engineBest: null })
    expect(arrows()).toEqual(['d7d5:played'])
    renderPanel({ engineBest: null, upcoming: undefined })
    expect(screen.getAllByTestId('board')[1]!.getAttribute('data-arrows')).toBe('')
  })

  it('draws only what the arrow preferences ask for', () => {
    setBoardArrowPrefs({ played: false })
    renderPanel({ maia: MAIA })
    expect(arrows()).toEqual(['c7c6:accent', 'd7d5:maia'])

    setBoardArrowPrefs({ engine: false, maia: false, played: true })
    renderPanel({ maia: MAIA })
    expect(screen.getAllByTestId('board')[1]!.getAttribute('data-arrows')).toBe('d7d5:played')
  })

  it('lets the reader draw their own arrows on the game board', () => {
    // The one drawable surface in the app; `MiniBoard` and the rest keep the default.
    renderPanel()
    expect(screen.getByTestId('board')).toHaveAttribute('data-drawable', 'true')
  })

  it('folds two claims about one move into one arrow, marked with what it also was', () => {
    // Maia's move here is the move the game played, so one arrow in Maia's colour carries
    // the played dot rather than a second arrow being drawn underneath the first.
    const { rerender } = renderPanel({ maia: MAIA })
    expect(arrows()).toEqual(['c7c6:accent', 'd7d5:maia:played'])

    rerender(
      <TooltipProvider delayDuration={0}>
        <BoardPanel
          position={AFTER_E4}
          orientation="white"
          lastMove={undefined}
          upcoming={BLUNDER}
          engineBest="d7d5"
          maia={MAIA}
          win={46}
          score={{ cp: 40 }}
          cursor={0}
          plyCount={4}
          hints
          onHintsChange={vi.fn()}
          onFlip={vi.fn()}
          onSeek={vi.fn()}
          finishedRun={null}
          activeRun={null}
          progress={null}
          pending={false}
          onAnalyse={vi.fn()}
        />
      </TooltipProvider>,
    )
    // All three now name 1…d5: one teal arrow, marked as the move that was played.
    expect(arrows()).toEqual(['d7d5:accent:played'])
  })

  it('keeps the hints toggle in charge of the standing arrows', () => {
    renderPanel({ hints: false, maia: MAIA })
    expect(arrows()).toEqual([])
  })

  it('previews a hovered line in the pale brush, hints or no hints', () => {
    renderPanel({ hoverMove: 'g8f6' })
    expect(arrows()).toEqual(['c7c6:accent', 'd7d5:played', 'g8f6:paleAccent'])

    // A preview is an answer to what the reader is doing now, so it survives hints being off.
    renderPanel({ hints: false, hoverMove: 'g8f6' })
    expect(screen.getAllByTestId('board')[1]!.getAttribute('data-arrows')).toBe(
      'g8f6:paleAccent',
    )
  })

  it('does not draw the hovered line twice when it is the engine’s own move', () => {
    renderPanel({ hoverMove: 'c7c6' })
    expect(arrows()).toEqual(['c7c6:accent', 'd7d5:played'])
  })
})

describe('BoardPanel wheel', () => {
  it('steps forwards on a wheel down and back on a wheel up', () => {
    const { onSeek } = renderPanel({ cursor: 1 })
    const board = screen.getByTestId('board')

    // The page must not scroll under the gesture, so the event is cancelled.
    expect(fireEvent.wheel(board, { deltaY: 120 })).toBe(false)
    expect(onSeek).toHaveBeenLastCalledWith(2)

    fireEvent.wheel(board, { deltaY: -120 })
    expect(onSeek).toHaveBeenLastCalledWith(0)
    expect(onSeek).toHaveBeenCalledTimes(2)
  })

  it('adds a trackpad’s small deltas up rather than skipping a gesture’s worth of moves', () => {
    const { onSeek } = renderPanel({ cursor: 1 })
    const board = screen.getByTestId('board')

    for (let event = 0; event < 3; event += 1) fireEvent.wheel(board, { deltaY: 3 })
    expect(onSeek).not.toHaveBeenCalled()
    fireEvent.wheel(board, { deltaY: 3 })
    expect(onSeek).toHaveBeenCalledTimes(1)
    expect(onSeek).toHaveBeenCalledWith(2)

    // One flick is one move: a single huge delta does not fly through the game.
    fireEvent.wheel(board, { deltaY: 900 })
    expect(onSeek).toHaveBeenCalledTimes(2)
    expect(onSeek).toHaveBeenLastCalledWith(2)
  })

  it('steps once per discrete wheel tick, tuned to a mouse’s ~15px-per-notch delta', () => {
    const { onSeek } = renderPanel({ cursor: 1 })
    const board = screen.getByTestId('board')

    fireEvent.wheel(board, { deltaY: 15 })
    fireEvent.wheel(board, { deltaY: 15 })
    fireEvent.wheel(board, { deltaY: 15 })
    expect(onSeek).toHaveBeenCalledTimes(3)
    expect(onSeek).toHaveBeenNthCalledWith(1, 2)
    expect(onSeek).toHaveBeenNthCalledWith(2, 2)
    expect(onSeek).toHaveBeenNthCalledWith(3, 2)
  })

  it('hands the step to the page where it has one, rather than seeking the game', () => {
    // Inside an analysis line a step is a step along the *line*, which only the page knows
    // how to take — the wheel says which way and nothing else.
    const onStep = vi.fn()
    const { onSeek } = renderPanel({ cursor: 1, onStep })
    const board = screen.getByTestId('board')

    fireEvent.wheel(board, { deltaY: 120 })
    expect(onStep).toHaveBeenLastCalledWith(1)
    fireEvent.wheel(board, { deltaY: -120 })
    expect(onStep).toHaveBeenLastCalledWith(-1)
    expect(onSeek).not.toHaveBeenCalled()
  })

  it('leaves a pinch-zoom alone', () => {
    const { onSeek } = renderPanel({ cursor: 1 })
    expect(fireEvent.wheel(screen.getByTestId('board'), { deltaY: 120, ctrlKey: true })).toBe(
      true,
    )
    expect(onSeek).not.toHaveBeenCalled()
  })

  it('steps on horizontal touch swipes unless Draw mode is on', () => {
    const swipeBoard = (target: Element, startX: number, endX: number) => {
      const start = new Event('touchstart', { bubbles: true })
      Object.defineProperty(start, 'touches', { value: [{ clientX: startX, clientY: 100 }] })
      target.dispatchEvent(start)
      const end = new Event('touchend', { bubbles: true })
      Object.defineProperty(end, 'changedTouches', { value: [{ clientX: endX, clientY: 100 }] })
      target.dispatchEvent(end)
    }

    const first = renderPanel({ cursor: 1 })
    swipeBoard(screen.getByTestId('board'), 200, 120)
    expect(first.onSeek).toHaveBeenCalledWith(2)
    swipeBoard(screen.getByTestId('board'), 120, 200)
    expect(first.onSeek).toHaveBeenLastCalledWith(0)

    const second = renderPanel({ cursor: 1, drawing: true })
    const boards = screen.getAllByTestId('board')
    swipeBoard(boards[boards.length - 1]!, 200, 120)
    expect(second.onSeek).not.toHaveBeenCalled()
  })
})

describe('BoardPanel line preview', () => {
  /** After 1.e4 c6 — a position the game does not contain, scrubbed out of an engine line. */
  const SCRUBBED = 'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
  const SHAPES: DrawShape[] = [{ orig: 'g8', dest: 'f6', brush: 'previewBlack1' }]

  function board() {
    return screen.getByTestId('board')
  }

  it('puts the previewed position on the board and drops the claims about the real one', () => {
    renderPanel({
      previewFen: SCRUBBED,
      previewLastMove: ['c7', 'c6'],
      previewShapes: SHAPES,
      maia: MAIA,
    })
    expect(board().getAttribute('data-fen')).toBe(SCRUBBED)
    // The engine's arrow, Maia's, and the blunder's marks are all about a position the
    // board has stepped off.
    expect(arrows()).toEqual([])
    expect(board().getAttribute('data-squares')).toBe('')
    expect(board().getAttribute('data-shapes')).toBe('g8f6')
  })

  it('leaves the standing hints alone when the preview only decorates the position', () => {
    renderPanel({ previewShapes: SHAPES, maia: MAIA })
    expect(board().getAttribute('data-fen')).toBe(AFTER_E4.fen)
    expect(arrows()).toEqual(['c7c6:accent', 'd7d5:maia:played'])
    expect(board().getAttribute('data-squares')).toBe('d7:bb-blunder d5:bb-blunder')
    expect(board().getAttribute('data-shapes')).toBe('g8f6')
  })

  it('labels a scrubbed board so it is never mistaken for the game', () => {
    renderPanel({ previewFen: SCRUBBED, previewCaption: 'after 1…c6' })
    expect(screen.getByText('after 1…c6')).toBeInTheDocument()
  })

  it('steps the pieces back for the overlay’s ghosts', () => {
    renderPanel({ previewShapes: SHAPES, previewDim: true })
    expect(board().getAttribute('data-class')).toContain('bb-preview-dim')

    renderPanel({ previewShapes: SHAPES })
    expect(screen.getAllByTestId('board')[1]!.getAttribute('data-class')).not.toContain(
      'bb-preview-dim',
    )
  })
})

/**
 * The two jumps `j`/`shift+J` make, drawn as buttons for the phone. The suite runs with
 * `css: false`, so `md:hidden` hides nothing here and both are always queryable — that they
 * are *only* shown below `md` is asserted as the class it is.
 */
describe('BoardPanel flagged jumps', () => {
  it('seeks the position the flagged move was made from, either way', () => {
    const { onSeek } = renderPanel({ cursor: 4, nextFlagged: 8, previousFlagged: 0 })

    fireEvent.click(screen.getByRole('button', { name: 'Next flagged move' }))
    expect(onSeek).toHaveBeenLastCalledWith(8)
    fireEvent.click(screen.getByRole('button', { name: 'Previous flagged move' }))
    expect(onSeek).toHaveBeenLastCalledWith(0)
  })

  it('is disabled where there is no flagged move that way', () => {
    const { onSeek } = renderPanel({ nextFlagged: null, previousFlagged: null })
    const next = screen.getByRole('button', { name: 'Next flagged move' })

    expect(next).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous flagged move' })).toBeDisabled()
    fireEvent.click(next)
    expect(onSeek).not.toHaveBeenCalled()
  })

})

const IMPORT_RUN: RunResponse = {
  id: 12,
  requested: false,
  status: 'queued',
  multipv: 2,
  nodes: 500_000,
  priority: 0,
  attempts: 0,
  created_at: '2026-08-20T12:00:00Z',
}

describe('BoardPanel analyse button', () => {
  it('is idle when there is no run and none has ever finished, and opens the dialog', () => {
    const { onAnalyse } = renderPanel()
    const button = screen.getByRole('button', { name: 'Analyse game…' })
    expect(button).toBeEnabled()

    fireEvent.click(button)
    expect(onAnalyse).toHaveBeenCalledTimes(1)
  })

  it('is disabled and shows progress while a requested run is queued or running', () => {
    renderPanel({
      activeRun: ACTIVE_RUN,
      progress: { done: 27, total: 50 },
    })
    // `54%` replaces the idle label while the run is live.
    const button = screen.getByRole('button', { name: '54%' })
    expect(button).toBeDisabled()
  })

  it('carries a stop square while a requested run holds it', () => {
    const onStopAnalysis = vi.fn()
    renderPanel({ activeRun: ACTIVE_RUN, onStopAnalysis })

    fireEvent.click(screen.getByRole('button', { name: 'Stop this analysis' }))
    expect(onStopAnalysis).toHaveBeenCalledTimes(1)
  })

  it('has no stop square while nothing it can stop is live', () => {
    renderPanel({ activeRun: IMPORT_RUN, onStopAnalysis: vi.fn() })
    expect(screen.queryByRole('button', { name: 'Stop this analysis' })).not.toBeInTheDocument()
  })

  it('says a queued run is paused rather than spinning while the queue is paused', () => {
    renderPanel({ activeRun: { ...ACTIVE_RUN, status: 'queued' }, queuePaused: true })
    expect(screen.getByRole('button', { name: 'Paused' })).toBeDisabled()
  })

  it('keeps spinning for a run already on an engine when the queue is paused', () => {
    renderPanel({
      activeRun: { ...ACTIVE_RUN, status: 'running' },
      progress: { done: 27, total: 50 },
      queuePaused: true,
    })
    expect(screen.getByRole('button', { name: '54%' })).toBeDisabled()
  })

  it('stays disabled without a percent when no progress frame has arrived yet', () => {
    renderPanel({ activeRun: ACTIVE_RUN })
    expect(screen.getByRole('button', { name: 'Analyse game…' })).toBeDisabled()
  })

  it('stays pressable while only an import pass is waiting over the game', () => {
    // A requested run goes ahead of that pass, so asking for one is what the button is for.
    const { onAnalyse } = renderPanel({ activeRun: IMPORT_RUN })
    const button = screen.getByRole('button', { name: 'Analyse game…' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(onAnalyse).toHaveBeenCalledTimes(1)
  })

  it('stays clickable to run another once a run has finished', () => {
    const { onAnalyse } = renderPanel({ finishedRun: FINISHED_RUN })
    const button = screen.getByRole('button', { name: 'Analyse game…' })
    expect(button).toBeEnabled()
    // Not marked on the button: accent text is a link's, and the header says "analysed".
    expect(button).toHaveClass('text-body')
    expect(button).not.toHaveClass('text-accent-teal')

    fireEvent.click(button)
    expect(onAnalyse).toHaveBeenCalledTimes(1)
  })

  it('is absent from a read-only board', () => {
    renderPanel({ readOnly: true })
    expect(screen.queryByRole('button', { name: 'Analyse game…' })).not.toBeInTheDocument()
  })
})

/**
 * The row's three groups. What is asserted is the grouping and the phone's order, not the
 * pixels: `css: false` means the rule and `max-md:order-first` are classes here rather than
 * geometry, and the grouping is the part a later edit could quietly undo.
 */
describe('BoardPanel transport row', () => {
  it('keeps the settings, the navigation and the actions in three groups', () => {
    renderPanel()

    const settings = screen.getByRole('button', { name: 'Flip' }).parentElement!
    const row = settings.parentElement!
    const navigation = screen.getByRole('button', { name: 'First' }).closest('div')!.parentElement!

    // Flip, Hints and the gear together; the arrows and the flagged jumps together; and the
    // analysis button in neither.
    for (const name of ['Hints', 'Board settings']) {
      expect(settings.contains(screen.getByRole('button', { name }))).toBe(true)
    }
    for (const name of ['Last', 'Next flagged move']) {
      expect(navigation.contains(screen.getByRole('button', { name }))).toBe(true)
    }
    expect(settings.contains(screen.getByRole('button', { name: 'Analyse game…' }))).toBe(false)
    expect(navigation.contains(screen.getByRole('button', { name: 'Analyse game…' }))).toBe(false)
    expect(row.contains(screen.getByRole('button', { name: 'Analyse game…' }))).toBe(true)

    // The arrows anchor the right end of the row, last in the document — and the phone puts
    // them back on top, because the thumb rests under the board and what it is there for is
    // the next move.
    const children = [...row.children]
    expect(children.indexOf(settings)).toBe(0)
    expect(children.indexOf(navigation)).toBe(children.length - 1)
    expect(navigation.className).toContain('max-md:order-first')
  })

  it('calls the button Annotate where that is a mode, and lights it while it is on', () => {
    const onNote = vi.fn()
    const { rerender } = renderPanel({ onNote, noting: false })
    const note = screen.getByRole('button', { name: 'Annotate' })
    // The one selected idiom (`button.tsx`): `aria-pressed` on the tool button, not a tint
    // of the button's own.
    expect(note).toHaveAttribute('aria-pressed', 'false')
    expect(note.className).not.toContain('bg-accent-teal/10')
    fireEvent.click(note)
    expect(onNote).toHaveBeenCalledTimes(1)

    rerender(
      <TooltipProvider delayDuration={0}>
        <BoardPanel
          position={AFTER_E4}
          orientation="white"
          lastMove={undefined}
          upcoming={BLUNDER}
          engineBest="c7c6"
          maia={null}
          win={46}
          score={{ cp: 40 }}
          cursor={0}
          plyCount={4}
          hints
          onHintsChange={vi.fn()}
          onFlip={vi.fn()}
          onSeek={vi.fn()}
          finishedRun={null}
          activeRun={null}
          progress={null}
          pending={false}
          onNote={onNote}
          noting
        />
      </TooltipProvider>,
    )
    const pressed = screen.getByRole('button', { name: 'Annotate' })
    expect(pressed).toHaveAttribute('aria-pressed', 'true')
    expect(pressed.className).toContain('aria-pressed:bg-selected')
  })

  it('keeps every transport cell’s accessible name, and its key in the tooltip only', () => {
    renderPanel({ nextFlagged: 2, previousFlagged: 0, cursor: 1 })
    for (const [name, key] of [
      ['First', 'Home'],
      ['Previous', '←'],
      ['Next', '→'],
      ['Last', 'End'],
      ['Previous flagged move', '↑'],
      ['Next flagged move', '↓'],
    ] as const) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveAttribute('title', `${name} (${key})`)
    }
  })

  describe('the note’s drawings', () => {
    const DRAWN: NoteShape[] = [
      { orig: 'b6', dest: 'c5', brush: 'red' },
      { orig: 'd4', dest: null, brush: 'green' },
    ]
    const PREVIEW = 'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
    const board = () => screen.getByTestId('board')

    it('are the board’s own layer, and come back as a note holds them', () => {
      const onDraw = vi.fn()
      renderPanel({ drawings: DRAWN, onDraw, drawing: true })
      expect(JSON.parse(board().dataset.drawings!)).toEqual([
        { orig: 'b6', dest: 'c5', brush: 'red' },
        { orig: 'd4', brush: 'green' },
      ])
      expect(board()).toHaveAttribute('data-drawing', 'true')
      fireEvent.contextMenu(board())
      // Only the four colours a reader draws in: the engine's brush is not theirs.
      expect(onDraw).toHaveBeenCalledWith([...DRAWN, { orig: 'g1', dest: null, brush: 'green' }])
    })

    it('are not on a preview, which cannot be drawn on either', () => {
      const onDraw = vi.fn()
      renderPanel({ drawings: DRAWN, onDraw, drawing: true, previewFen: PREVIEW })
      expect(board()).toHaveAttribute('data-drawings', '[]')
      expect(board()).toHaveAttribute('data-shapes', '')
      expect(board()).toHaveAttribute('data-drawing', 'false')
      fireEvent.contextMenu(board())
      expect(onDraw).not.toHaveBeenCalled()
    })

    it('leave the free layer to the reader where nothing keeps what they draw', () => {
      renderPanel({ drawings: DRAWN })
      expect(board()).toHaveAttribute('data-drawings', 'free')
      expect(board()).toHaveAttribute('data-shapes', 'b6c5 d4')
    })
  })

  it('keeps the row at its budgeted height, and the phone’s taller targets below md', () => {
    // `h-7` is the 1.75rem the board's `100dvh` budget reserves for this row; the
    // `max-md:` overrides are what the phone's two-line budget was measured with.
    renderPanel({ onNote: vi.fn() })
    const note = screen.getByRole('button', { name: 'Note' })
    expect(note).toHaveClass('h-7', 'max-md:h-auto', 'max-md:py-1.5')
    const group = screen.getByRole('button', { name: 'First' }).parentElement!
    expect(group).toHaveClass('h-7', 'max-md:h-auto')
  })

  it('gives the phone row’s icon squares the same thumb-sized height as its labelled buttons', () => {
    // In the row (the phone), the gear, the keyboard and ⋯ are `icon-sm` squares; below
    // `md` they take the row's `max-md:h-auto max-md:py-1.5` like Flip and Hints beside them.
    renderPanel({
      toolsInRow: true,
      moveEntry: { open: false, onOpenChange: vi.fn(), board: Chess.default(), onPlay: vi.fn(), focusNonce: 0 },
      menu: [{ id: 'x', label: 'Something rare', onSelect: vi.fn() }],
    })
    for (const name of ['Board settings', 'Type a move (M)']) {
      expect(screen.getByRole('button', { name })).toHaveClass('max-md:h-auto', 'max-md:py-1.5')
    }
    // The ⋯ is the app's `ActionMenu`: its `icon-sm` square, h-7, on every width.
    expect(screen.getByRole('button', { name: 'More for this game' })).toHaveClass('size-7')
    expect(screen.getByRole('button', { name: 'Hints' })).toHaveClass('max-md:h-auto', 'max-md:py-1.5')
  })
})
