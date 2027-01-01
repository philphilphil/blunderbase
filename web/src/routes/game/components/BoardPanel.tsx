import type { Api } from '@lichess-org/chessground/api'
import type { DrawShape } from '@lichess-org/chessground/draw'
import { Trans, useLingui } from '@lingui/react/macro'
import type { Chess } from 'chessops/chess'
import { FlipVertical2, Keyboard, Lightbulb, PencilLine, Undo2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'

import { SideDot } from '@/components/badges/SideDot'
import { Board, type BoardArrow, type BoardSquare } from '@/components/board/Board'
import { BOARD_SETTINGS_ID, BoardSettingsButton } from '@/components/board/BoardSettings'
import { NO_DRAWINGS, toDrawShapes, toNoteShapes } from '@/components/board/noteShapes'
import { AnalyseButton } from '@/components/analysis/AnalyseButton'
import { Button } from '@/components/ui/button'
import { ToolBar, ToolRule } from '@/components/ui/tool-bar'
import type {
  Color,
  GameRunSummary,
  GameSummary,
  MoveRow,
  NoteShape,
  RunResponse,
} from '@/lib/api/types'
import { glyphFor } from '@/lib/chess/classification'
import { formatScore, type Score } from '@/lib/chess/evaluation'
import { materialBalance, type CapturedRole, type MaterialBalance } from '@/lib/chess/material'
import { useBoardArrowPrefs } from '@/lib/board/arrowPrefs'
import { useSwipeStep } from '@/lib/board/swipeStep'
import { useWheelStep } from '@/lib/board/wheelStep'
import { cn } from '@/lib/utils'

import type { AnalysisLine } from '../analysisLine'
import { sameMove, type MaiaLevel, type PlyPosition, type Side } from '../gameModel'
import type { TypedMove } from '../moveInput'
import type { RunProgress } from '../useAnalysisRequest'
import { EvalBar } from './EvalBar'
import { MoveInput } from './MoveInput'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { MistakeJumps, MoveSteps } from './Transport'

/**
 * The bar under the board at one line, in `rem`: what the board's height cap budgets for it, a
 * tool and the bar's `p-1`. Read from the stylesheet, which has one height for a mouse and a
 * taller one for a finger; the number is the mouse's, for a renderer without the stylesheet.
 */
function barRem(root: CSSStyleDeclaration): number {
  return (parseFloat(root.getPropertyValue('--spacing-tool')) || 2.5) + 0.5
}

export interface BoardPanelProps {
  /** The game position the cursor is on. */
  position: PlyPosition
  /**
   * The analysis board's own line, when the reader has played off the game. It carries the
   * position to show and the legal moves chessground needs to accept the next drag; an
   * empty line (or none) means the board is still on the game.
   */
  analysis?: AnalysisLine | null
  /** A move dragged on the board — how a line is started or extended. */
  onPlayMove?: (orig: string, dest: string) => void
  /**
   * The box a move is typed into (`MoveInput`), and whether it is open. The page owns the
   * state rather than this panel because `M` opens the box from anywhere on the screen and
   * the page's keyboard hook is where `M` lands; the panel only draws the button and the
   * box. `board` is the position the typed move is resolved against — the analysis line's,
   * which is the game position when no line is being walked. Null on a board nothing can be
   * played on, and the button is left out with it.
   */
  moveEntry?: {
    open: boolean
    onOpenChange: (open: boolean) => void
    board: Chess
    onPlay: (move: TypedMove) => void
    /** Bumped when `M` is pressed on an open box, so the caret comes back to it. */
    focusNonce: number
  } | null
  /** Back to the game line. Only offered while there is a line to leave. */
  onExitAnalysis?: () => void
  orientation: Side
  /**
   * The game, for the two player rows flanking the board — names, ratings and which side the
   * owner had. Only that; everything else about the game is the header's business.
   *
   * Optional, and the rows are simply left out without it: below `md` `MobileGameView` names
   * both players in its own header, and the panel is also rendered in tests and by the
   * explorer's stand-in without a game behind it.
   */
  game?: GameSummary | null
  /** The move that produced this position, for the last-move highlight. */
  lastMove: MoveRow | undefined
  /** The move about to be played — what Maia and the flags describe. */
  upcoming: MoveRow | undefined
  /**
   * The engine's own move in the position on the board, in UCI: the first move of the top
   * stored line. Null where nothing has analysed this position — the board then says
   * nothing rather than pointing at a move no engine ever recommended.
   */
  engineBest: string | null
  /** A line being hovered in one of the engine panels, previewed as its own arrow. */
  hoverMove?: string | null
  /**
   * The engine-line preview (`lib/board/useLinePreview.ts`), which the page owns because it
   * is read in one panel and drawn here.
   *
   * A `previewFen` is a position the game does not contain — a line scrubbed to one of its
   * moves, or played out on the board — so while there is one, everything the panel says
   * about the *real* position is a claim about a position the board has stepped off, and is
   * left out. The eval bar, the score chip and the transport row are not: they describe the
   * position the reader is still on, which is the one they will be back on in a moment.
   */
  previewFen?: string | null
  previewShapes?: DrawShape[]
  previewLastMove?: [string, string] | null
  previewCaption?: string | null
  previewDim?: boolean
  /**
   * What the note on this position has drawn on the board, and the whole of it again after
   * the reader drew or erased something. Without `onDraw` the drawings are still shown, and
   * the reader's own arrows stay what they always were: free, and gone with the next move.
   */
  drawings?: readonly NoteShape[]
  onDraw?: (shapes: NoteShape[]) => void
  /** Draw with a plain press instead of the right button (`Board`): the Draw button is on. */
  drawing?: boolean
  maia: MaiaLevel | null
  win: number | null
  score: Score | null
  /**
   * Whether that score is the engine's evaluation of the LINE the board is walking rather
   * than of this position on its own — see `GamePage`'s `walkedLine`. The number is the
   * same claim either way, but it was made about a position further along the line, and the
   * chip says so rather than letting a walked line look like a fresh search.
   */
  scoreAlongLine?: boolean
  /**
   * A live search is on the way to this position and nothing else has an opinion about it
   * — the eval bar holds its last column rather than swinging to level and back. Only the
   * bar reads it: the score chip has a number or it has none, and a chip repeating the
   * previous position's score would be reporting a stale claim in figures.
   */
  evalPending?: boolean
  /** `-1` for the starting position. */
  cursor: number
  plyCount: number
  hints: boolean
  onHintsChange: (hints: boolean) => void
  /**
   * The engine is hidden everywhere (⇧E, `lib/ui/engineVisibility`).
   *
   * The page hands this panel a game with every engine field stripped, so the arrows, the
   * marks and the glyph are already gone by the time they get here. The two things that are
   * not are the eval bar and the score chip: an empty bar still draws a half-and-half column
   * beside the board and an empty chip still reads `0.00`, and both of those are evaluations
   * — so they are left out of the layout entirely rather than emptied.
   */
  engineHidden?: boolean
  /**
   * A game that is not a row in the library — a model game out of one of the reference
   * books. There is nothing on the server to queue a run against, so the two analysis
   * buttons are left out rather than shown refusing; the way to get them is "Add to
   * library", which arrives in this same row through `actions`.
   */
  readOnly?: boolean
  onFlip: () => void
  onSeek: (cursor: number) => void
  /**
   * The cursor the next (and previous) flagged move is made *from* — one ply before the
   * mistake, which is the position worth reading — or null where there is none that way.
   * The same jump ↑/↓ make, and drawn as buttons at every width: getting to the
   * blunder is what the page is opened for, and a keybinding with no affordance is a
   * feature only the person who wrote it knows about.
   */
  nextFlagged?: number | null
  previousFlagged?: number | null
  /**
   * One move forwards or back from wherever the board stands. Inside an analysis line that
   * is a step along the line rather than along the game, which the page decides — the wheel
   * only says which way. Without it, a step is a plain seek.
   */
  onStep?: (delta: number) => void
  /**
   * Set while ◀ and ▶ walk the line on the board (`onStep`) instead of seeking along the game:
   * whether that line has a move left. Retrying a mistake the game stops at the question, so
   * there ▶ has nothing else to do, and a phone has no other way along a line.
   */
  lineGoesOn?: boolean
  /** The finished run that answers for this game (`gameModel.bestRun`), if there is one. */
  finishedRun: GameRunSummary | null
  /** A run over this game that is queued or running right now, a requested one first. */
  activeRun: RunResponse | null
  /** Live ply counts from `analysis.progress`, while a run is working. */
  progress: RunProgress | null
  pending: boolean
  /** Stops the requested run holding the Analyse button (`AnalyseButton`). */
  onStopAnalysis?: () => void
  stoppingAnalysis?: boolean
  /** The analysis queue is paused, which a queued run's button says. */
  queuePaused?: boolean
  /**
   * Open the Analyse game… dialog. Only passed while ⇧E has taken the engine pane away: the
   * button lives in that pane's title strip, and this row is where it stands in when the
   * pane is not on the screen (`AnalyseButton`).
   */
  onAnalyse?: () => void
  /**
   * Write a note about the position on the board. The transport row is where it belongs: a
   * note is about *this* position, and this is the row that says which position that is.
   */
  onNote?: () => void
  /**
   * Whether the game is being annotated, where that is a mode: the button is then its switch
   * and is called Annotate. Left out, it is a way to the note box and called Note (the phone).
   */
  noting?: boolean
  /**
   * What the studio hangs off this game beyond analysing it — "Add to library" for a model
   * game, "Back to explorer" for anything opened from there (`StudioActions`). Rendered at
   * the end of the actions band, so a screen that has no analysis buttons still puts them
   * where the reader is looking, immediately after Hints.
   */
  actions?: ReactNode
  /**
   * What this game rarely needs, behind the row's ⋯ (`RowMenu`): its collections, the way
   * back to the explorer, the tree behind a correspondence game. Empty draws no button.
   */
  menu?: RowMenuItem[]
  /**
   * The phone's arrangement: the bar is the tools alone, in a row of their own under the board.
   *
   * The steps are not in it, since the page docks them at the foot of the window
   * (`MobileGameView`'s `dock`), and what the board shows (flip, hints, settings) is behind ⋯.
   * On the desktop those ride the player rows flanking the board, which a phone does not have:
   * `MobileGameView` names both players in its own header and carries the two readouts there.
   */
  phone?: boolean
  /** The column scrolls, in a window too low for board and bar: the panel's width is then the
   *  board's only cap. */
  scrolls?: boolean
  className?: string
}

/** Whose move it is in a FEN, straight off its second field. */
function turnOf(fen: string): Side {
  return fen.split(/\s+/)[1] === 'b' ? 'black' : 'white'
}

/**
 * The board column, whole: a player row, the eval bar and the board with its overlays, the
 * other player row, and the transport toolbar. Nothing that is not about the board lives
 * here — the eval curve, the notes and the engine panels are all in the right column, and
 * that emptiness is what pays for the board's size (see the budget below).
 *
 * Square marks follow design 1c — the flagged move's two squares outlined in its own
 * colour, and a disc on each standing arrow's target square in that arrow's own hue.
 *
 * Three standing arrows, all about the position on the board rather than about the game:
 * what the engine plays here (blue), what a human of the chosen level plays here (purple),
 * and what this game went on to play here (chalk, no hue). Identical geometry, so the
 * colour is the only thing that distinguishes them — none of the three is a weaker claim
 * than the others, and a thinner or fainter arrow would say it was. Which of them are drawn
 * is `lib/board/arrowPrefs`; `hints` switches all three off at once along with the panels'
 * engine and Maia columns, which is the gesture for reading a position unaided.
 */
export function BoardPanel({
  position,
  analysis,
  onPlayMove,
  moveEntry = null,
  onExitAnalysis,
  orientation,
  game,
  lastMove,
  upcoming,
  engineBest,
  hoverMove,
  previewFen,
  previewShapes,
  previewLastMove,
  previewCaption,
  previewDim,
  drawings,
  onDraw,
  drawing = false,
  maia,
  win,
  score,
  scoreAlongLine,
  evalPending = false,
  cursor,
  plyCount,
  hints,
  onHintsChange,
  engineHidden = false,
  readOnly,
  onFlip,
  onSeek,
  nextFlagged,
  previousFlagged,
  onStep,
  lineGoesOn,
  finishedRun,
  activeRun,
  progress,
  pending,
  onStopAnalysis,
  stoppingAnalysis,
  queuePaused,
  onAnalyse,
  onNote,
  noting,
  actions,
  menu = [],
  phone = false,
  scrolls = false,
  className,
}: BoardPanelProps) {
  const { t } = useLingui()
  // The button holds while a run somebody asked for is live (or the press is in flight):
  // a second press then would be a second run of the same thing. An import pass does not
  // hold it — a requested run goes ahead of that pass, which is the point of asking.
  const analysisBusy = pending || activeRun?.requested === true

  /*
   * The standing arrows, folded to one per *move*.
   *
   * Three things want to point at this position — the engine's move here, Maia's move here,
   * and the move the game went on to play — and any two of them may name the same move.
   * Chessground draws a second arrow on identical endpoints directly on top of the first,
   * so two claims about one move is one arrow and something else to say the rest. The
   * something else is a dot (`BoardArrow.played`): the arrow keeps the colour of the
   * highest-priority claimant and carries a small mark in the played colour when the move
   * it is already drawing is the one the game played.
   *
   * The priority is engine > Maia > played, and it is about which fact is least recoverable
   * from the rest of the screen. What was played is in the move list a hand's width away;
   * what the engine says here is not written anywhere else on the board.
   */
  const arrowPrefs = useBoardArrowPrefs()
  const standing = useMemo(() => {
    if (!hints) return []
    const claims: { source: 'engine' | 'maia' | 'played'; uci: string }[] = []
    if (arrowPrefs.engine && engineBest) claims.push({ source: 'engine', uci: engineBest })
    const maiaTop = maia?.moves[0]?.uci
    if (arrowPrefs.maia && maiaTop) claims.push({ source: 'maia', uci: maiaTop })
    if (arrowPrefs.played && upcoming?.uci) claims.push({ source: 'played', uci: upcoming.uci })

    const folded = new Map<string, { uci: string; owner: 'engine' | 'maia' | 'played'; played: boolean }>()
    for (const claim of claims) {
      const key = claim.uci.slice(0, 4)
      const entry = folded.get(key)
      if (entry) entry.played ||= claim.source === 'played'
      else folded.set(key, { uci: claim.uci, owner: claim.source, played: claim.source === 'played' })
    }
    return [...folded.values()]
  }, [arrowPrefs, engineBest, hints, maia, upcoming])

  /*
   * The only squares the board marks: the flagged move's own two, outlined in its
   * classification's colour.
   *
   * The standing arrows used to put a disc on each target square as well. They no longer
   * do — an arrow points at a square by itself, and a disc under the arrowhead only said
   * the arrowhead's colour a second time, over the piece the arrow was pointing at.
   *
   * The outline is a hint like any other: it names the move that is about to be played and
   * says it was a mistake, which is the whole of what the reader is being asked to work out
   * for themselves while the hints are off.
   */
  const squares = useMemo<BoardSquare[]>(() => {
    const glyph = hints ? glyphFor(upcoming?.classification) : null
    if (!glyph || !upcoming?.uci || glyph === 'best' || glyph === 'brilliant') return []
    return [upcoming.uci.slice(0, 2), upcoming.uci.slice(2, 4)].map((square) => ({
      square,
      className: `bb-${glyph}`,
    }))
  }, [hints, upcoming])

  const arrows = useMemo<BoardArrow[]>(() => {
    const drawn: BoardArrow[] = standing.map((arrow) => ({
      from: arrow.uci.slice(0, 2),
      to: arrow.uci.slice(2, 4),
      color: arrow.owner === 'engine' ? 'accent' : arrow.owner,
      // Only where the dot says something the arrow's own colour does not.
      played: arrow.played && arrow.owner !== 'played',
    }))
    // The hover preview is an answer to something the reader is doing right now, so it is
    // drawn whether or not the standing hints are on — but never twice over an arrow that
    // is already there.
    if (hoverMove && !standing.some((arrow) => sameMove(arrow.uci, hoverMove))) {
      drawn.push({ from: hoverMove.slice(0, 2), to: hoverMove.slice(2, 4), color: 'paleAccent' })
    }
    return drawn
  }, [hoverMove, standing])

  // Wheeling or touch-swiping over the board column steps the game. Swiping ignores touches
  // already claimed by chessground (`defaultPrevented`) so dragging a piece stays uninterrupted,
  // and turns off while Draw mode is active so drawing an arrow on a phone never steps the game.
  const column = useRef<HTMLDivElement>(null)
  useWheelStep(column, { cursor, onSeek, onStep })
  useSwipeStep(column, {
    cursor,
    onSeek,
    onStep,
    interactiveBoard: Boolean(onPlayMove),
    enabled: !drawing,
  })

  // The board's cap below budgets one line for the bar under it. How many lines the bar takes
  // is up to its labels, the language, the window and whether a line is being walked, so what it
  // takes beyond the one is measured and comes off the board: the arrows are the last thing in
  // the bar, and unmeasured they were what fell below the window. Only the board gives way and
  // the panel keeps its width, so the bar never narrows because of its own height.
  const controls = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = controls.current
    if (!row || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const root = getComputedStyle(document.documentElement)
      const rem = parseFloat(root.fontSize) || 16
      const extra = Math.max(0, row.offsetHeight / rem - barRem(root))
      column.current?.style.setProperty('--row-extra', `${extra}rem`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  // Off the game line the board shows the analysis line's own position, and its last move
  // is the one the reader just played rather than the game's. At the head of a line — walked
  // all the way back — the two are the same position, and the game's own last-move highlight
  // is the better one to keep, so only the moves actually on the board count as exploring.
  // The line itself is still there, which is what the exit affordance is about.
  const inLine = (analysis?.moves.length ?? 0) > 0
  const exploring = (analysis?.cursor ?? 0) > 0
  const shown = exploring && analysis ? analysis.position : position

  // Named for the readout below, because each becomes the placeholder a translator reads.
  const lineDepth = analysis?.cursor ?? 0
  const ply = cursor + 1

  // A previewed position is not on the board's own line at all — it is a line being read,
  // not one being walked — so the board is that position, unannotated: no marks, no engine
  // or Maia arrow, nothing draggable. The preview's own shapes are all that is drawn on it.
  const previewing = previewFen != null

  // The note's drawings are the reader's own layer where they can be drawn on. Where they
  // cannot, they go with the shapes the app draws, which leaves that layer free for the
  // arrows nobody keeps. A preview has neither: it is not the position the note is about.
  const kept = useMemo(() => toDrawShapes(drawings), [drawings])
  const keeps = onDraw !== undefined
  const layer = previewing ? NO_DRAWINGS : keeps ? kept : undefined
  const shapes = useMemo(
    () =>
      previewing || keeps || kept.length === 0 ? previewShapes : [...kept, ...(previewShapes ?? [])],
    [previewing, keeps, kept, previewShapes],
  )

  // The material on the board rather than the material in the game — the previewed or
  // analysed position included. The player rows count pieces the reader can see; a row that
  // reported the game's position while the board showed another one would be describing
  // squares that are not on screen, which is the one thing a piece count must never do.
  const boardFen = previewing ? previewFen : shown.fen
  const material = useMemo(() => materialBalance(boardFen), [boardFen])

  // chessground needs the legal destinations to accept a drag, and `Board` has no prop for
  // them — it publishes its `Api` for exactly this (the explorer does the same). `set`
  // deep-merges, so what is written here survives the wrapper's own calls.
  const boardApi = useRef<Api | null>(null)
  useEffect(() => {
    boardApi.current?.set({
      movable: { free: false, showDests: true, dests: analysis?.dests },
    })
  }, [analysis])

  // What the board shows rides the player row above it. A phone has none, so there it is the
  // head of the ⋯, with the words the row's icons leave out.
  const tools = (
    <BoardTools
      hints={hints}
      onHintsChange={onHintsChange}
      engineHidden={engineHidden}
      onFlip={onFlip}
      moveEntry={moveEntry}
    />
  )
  const boardItems: RowMenuItem[] = phone
    ? [
        { id: 'flip', label: <Trans>Flip the board</Trans>, onSelect: onFlip },
        {
          id: 'hints',
          label: hints ? <Trans>Hide the hints</Trans> : <Trans>Show the hints</Trans>,
          onSelect: () => onHintsChange(!hints),
        },
        {
          id: 'board-settings',
          label: <Trans>Board settings…</Trans>,
          // The button below, out of sight, owns the dialog: see `BOARD_SETTINGS_ID`.
          onSelect: () => document.getElementById(BOARD_SETTINGS_ID)?.click(),
        },
      ]
    : []
  const readouts = (
    <Readouts
      inLine={inLine && analysis !== null}
      lineDepth={lineDepth}
      ply={ply}
      plyCount={plyCount}
      score={score}
      scoreAlongLine={scoreAlongLine}
      engineHidden={engineHidden}
    />
  )

  return (
    <div
      ref={column}
      // The panel is the width of the board it is about, not the width of the column it
      // stands in — `min(100%, 100dvh - 12.5625rem)` is the board's own cap below with the
      // 1.5rem the eval bar and its gap take added back to every term. So the
      // player rows end where the board ends and the bar's arrows stand against the board's
      // right edge, instead of being stranded at the far side of a column that is wider than
      // the board. (Which
      // means these two numbers move whenever the budget below does. Below `md` there is no
      // width here at all: the column is the board's width already.) `GameHeaderBar` is
      // outside this panel and still spans the column, exactly as the design draws it.
      //
      // With the engine hidden there is no bar and no gap to add back, so the panel is the
      // board's own cap exactly — otherwise the player rows and the transport row would
      // stand 1.5rem wider than the board they belong to, which is the misalignment this
      // width exists to prevent.
      className={cn(
        'flex flex-col gap-2',
        engineHidden
          ? 'md:w-[min(100%,calc(100dvh-14.0625rem-var(--touch-extra,0rem)))]'
          : 'md:w-[min(100%,calc(100dvh-12.5625rem-var(--touch-extra,0rem)))]',
        className,
      )}
    >
      {/*
        The players flank the board, ordered by `orientation`: the reader's own side is the
        one at the bottom of the board, so it is the one on the bottom row, and the row a
        player is on always agrees with the half of the board their pieces start on.
      */}
      <PlayerRow
        side={orientation === 'white' ? 'black' : 'white'}
        game={game}
        material={material}
        // The four board toggles ride this row's empty right half. They are about what the
        // board is *showing* rather than about the game, they are pressed with the eye on
        // the board, and up here they cost the board nothing — which is the whole of why
        // the bar under it fits on one line again.
        tools={phone ? null : tools}
      />

      {/*
        The board column takes the page's spare width now (`GamePage`), and the board is
        square: every rem of width is a rem of height, and unchecked it would push the
        player row and the transport row off the bottom of the window. So the board is
        capped against the viewport, the way `/board` caps its own.

        The eval curve and the note composer live in the right column, and the game header
        is now a bar across the whole workspace rather than a line inside this column — so
        it costs the board its own height and no gap besides. What is left standing above and
        below the board, in the `rem` everything here is written in:

           2.625   the titlebar (`AppShell`/`TopBar`)
           2.6875  the `GameHeaderBar` bar at its declared `h-[2.625rem]` plus its bottom
                   rule — one line, fixed, so this number cannot drift when somebody adds a
                   fact to it
           1.25    the board column's `py-2.5`, both ends
           3       the two player rows flanking the board, `h-control-xs` each
           1.5     this panel's three `gap-2`s: player → board row → player → bar
           3       the bar: `h-tool` and its own `p-1`. What it takes beyond one line is
                   `--row-extra`, measured above
          -------
          14.0625  which is `calc(100dvh-14.0625rem)`

        Those are a mouse's heights. A finger's rows are taller, and `--touch-extra`
        (`index.css`) is the 1.5rem they add up to; on a mouse there is none.

        `dvh`, the same as the phone's cap below and for the same reason: the shell is
        `height: 100%`, the *visible* viewport, while iPad Safari's `vh` is the height with
        its toolbar hidden. A `vh` cap handed the board that toolbar's height again and
        pushed the transport row off the bottom of an iPad in landscape.

        The cap is on the `Board` element, which is the grid the rank column and the file
        row live in: its height is its width less 0.125rem (a 0.875rem rail and a 0.375rem
        gap come off the squares horizontally, a 0.375rem gap and a ~0.75rem file row go on
        vertically), so the capped board is a hair *shorter* than the room reserved for it.
        Worked through at the design's own window — 1160 physical pixels tall, where 1rem is
        19.2 — the chrome is 270px, the cap is 890px, and the board draws 887.6 tall. The bar
        cost it 24 of those: names under the icons are height, and the row they replaced was
        one line of words.

        There is deliberately no ceiling on top of that. One was tried — 48rem, on the
        reasoning that ~115px squares are as large as a board wants to be — and it was the
        wrong call: it binds on a tall display rather than a short one, so the owner's own
        window sat at the cap with a stripe of dead space under the transport row, which is
        exactly the complaint this whole rebuild set out to answer. The board is bounded by
        the two things that are actually true about it — the width the column can give it
        and the height left after the chrome — and by nothing else.

        The eval bar is not part of the cap: it is `flex-none` at `w-3.5` beside a
        `gap-2.5`, so the flex row hands the board what is left of the column after those
        1.5rem and the bar can never be crowded out. The row is `justify-start`, not
        centred: the whole layout is the board flush left with everything else to the right
        of it, and a capped board that drifted into the middle of a wide column would break
        the one alignment the design is built on. Below `md` it centres instead, where the
        board is the only thing in the column and has nothing to line up with.
      */}
      <div className="flex items-start justify-start gap-2.5 max-md:justify-center">
        {/* The bar mirrors the board: the side at the bottom of one is at the bottom of the
            other, so the reader's own side always grows towards them. Gone while the engine
            is hidden — the board takes the 1.5rem, which is the one place on this screen
            where hiding something makes the thing worth looking at bigger. */}
        {engineHidden ? null : (
          <EvalBar
            win={win}
            score={score}
            pending={evalPending}
            orientation={orientation}
            className="self-stretch"
          />
        )}
        {/* Nothing floats over the squares: Maia's prediction is a panel of its own, under
            the engine lines, and only its target square is marked here. */}
        <Board
          ref={boardApi}
          fen={previewing ? previewFen : shown.fen}
          orientation={orientation}
          lastMove={
            previewing
              ? previewLastMove
              : exploring && analysis
                ? analysis.lastMove
                : (lastMove?.uci ?? null)
          }
          squares={previewing ? undefined : squares}
          arrows={previewing ? undefined : arrows}
          shapes={shapes}
          // Nothing has evaluated the transient position, so nothing is said about it: its
          // own turn field, and no check.
          turnColor={previewing ? turnOf(previewFen) : shown.turn}
          check={previewing ? false : shown.check ? shown.turn : false}
          coordinates="edge"
          // The game board doubles as the analysis board: a piece dragged from any
          // position branches off the game rather than being refused. Not from a preview,
          // though — the branch does not contain that position, so the drag would land
          // nowhere. `viewOnly` stays as it is: chessground cannot be reconfigured with it
          // and would rebuild the whole board on every hover.
          viewOnly={!onPlayMove}
          // The one surface a reader thinks *at*: a right-drag is their own arrow, in the
          // design's brushes, on top of whatever the engine is saying. Constant, so the
          // board is never rebuilt for it (chessground reads it only at creation); a preview
          // is closed to drawing by its empty `drawings` with no `onDraw`.
          drawable
          drawings={layer}
          onDraw={!previewing && onDraw ? (drawn) => onDraw(toNoteShapes(drawn)) : undefined}
          drawing={drawing && !previewing}
          onMove={previewing ? undefined : onPlayMove}
          // Below `md` the board sits in `MobileGameView`'s pinned head, over a tab pane
          // that has to keep a usable height of its own, so it is capped again — against a
          // different sum. What stands above and below it there, at the app's 120 % scale:
          //
          //   2.625  the titlebar (`AppShell`/`TopBar`)
          //   2.75   the phone header: players over result/ply/opening
          //   1      this panel's `max-md:py-2`, both ends
          //   0.5    its one `gap-2`, board row → tools — the player rows are
          //          `max-md:hidden` and a hidden flex child eats neither row nor gap,
          //          which is why this sum is untouched by them
          //   3      the tools at a finger's `h-tool`, without the strip's padding
          //   2.5    the tab strip
          //   3.5    the steps docked at the foot of the window (`MobileGameView`'s `dock`)
          //   4.125  the floor left for the tab pane itself — two move rows and a bit
          //   -----
          //   20     which is `calc(100dvh-20rem)`
          //
          // The floor was nine, and in Safari on an ordinary iPhone, whose bars leave 664
          // pixels, that drew the board at half the phone's width. Two rows are enough to
          // see where the game is; the squares are what a finger has to hit.
          //
          // `dvh`, not `vh`: on iOS `vh` is the height with the address bar *hidden*, so a
          // `vh` cap over-feeds the board and eats the pane the moment the bar is showing.
          //
          // No `env(safe-area-inset-*)` in that sum, deliberately. It would have to go
          // inside the `calc`, where Tailwind's operator normalisation is not something to
          // bet an identifier full of hyphens on — and it would buy nothing: the cap only
          // binds on a short phone (at 812 the board is already full width and the `100%`
          // wins), and short phones are the un-notched ones whose insets are zero.
          className={cn(
            'min-w-0 flex-1',
            scrolls
              ? 'max-w-full'
              : 'max-w-[min(100%,calc(100dvh-14.0625rem-var(--touch-extra,0rem)-var(--row-extra,0rem)))] max-md:max-w-[min(100%,calc(100dvh-20rem))]',
            previewDim && 'bb-preview-dim',
          )}
        >
          {previewCaption ? (
            // A scrubbed board must never be mistaken for the game, and the caption is the
            // only thing on screen that says so — over the squares, where the eye already is.
            <span className="bb-chip pointer-events-none absolute right-1.5 top-1.5 px-1.5 py-px font-mono text-meta text-soft">
              {previewCaption}
            </span>
          ) : null}
        </Board>
      </div>

      <PlayerRow
        side={orientation}
        game={game}
        material={material}
        // `ply 34 / 91` and the score, directly above the transport that changes them: the
        // answer is beside the thing that sets it, and one row further from the board than
        // it used to be.
        tools={phone ? null : readouts}
      />

      {/*
        The bar (`ToolBar`): what to *do* to the game, and how to move through it.

        What the board is showing (flip, hints, a typed move, the settings) is not here but in
        the top player row, and the ply and the score are in the bottom one. Both rows were
        already there and two-thirds empty, so the controls cost the board nothing where they
        are. What is left is Annotate, Retry, Practise, whatever exists only in a state (Analyse
        while ⇧E has taken the engine pane away, Back to game, Engine, Add to library), the ⋯
        for what a game rarely needs, and hard right the steps and the mistakes.

        The steps anchor the right because that is where the hand lives while a game is being
        read: against the moves column, beside the list they are walking, and in the one corner
        of this bar that never moves as the group beside it grows and shrinks.

        On a phone they leave it altogether. The page docks them at the foot of the window,
        under the thumb of the hand that holds it, and the tools have this row to themselves
        and share out its width (`flat`).

        The bar wraps, and every child is `flex-none`. A desktop board column can be narrower
        than the bar wants — the column yields its width to the moves column's floor on a window
        that is tall for how wide it is — and a shrinking bar spends that shortfall by squeezing
        the arrows into a sliver, which is the one thing here that has to stay hittable.
        Wrapping, it spends it on a second line instead; and a column narrow enough to wrap is
        by definition one where the board is limited by width rather than by the height budget,
        so the line it takes is mostly height the board was not going to use, and `--row-extra`
        takes the rest off the board. The steps wrap whole: a group split over two lines is
        worse than a group that moved.
      */}
      <ToolBar ref={controls} data-testid="board-bar" flat={phone}>
        {readOnly || !onAnalyse ? null : (
          <AnalyseButton
            variant="tool"
            finishedRun={finishedRun}
            busy={analysisBusy}
            activeRun={activeRun}
            progress={progress}
            onAnalyse={onAnalyse}
            onStop={onStopAnalysis}
            stopping={stoppingAnalysis}
            queuePaused={queuePaused}
          />
        )}

        {onNote ? (
          // Lit while the mode is on the one way every pressed toggle is (`aria-pressed` on the
          // button) rather than with a tint of its own.
          <Button
            variant="ghost"
            size="tool"
            onClick={onNote}
            aria-pressed={noting}
            // The mode is worked from the board with the arrows and 1 to 6, and a button that
            // took the focus would wear its ring through all of it.
            onMouseDown={noting === undefined ? undefined : (event) => event.preventDefault()}
            title={
              noting === undefined
                ? t`Write a note about this position (N)`
                : t`Annotate this game: symbols, comments and arrows (N)`
            }
          >
            <PencilLine aria-hidden />
            {noting === undefined ? (
              <Trans comment="Button in the transport row that opens the note composer">Note</Trans>
            ) : (
              <Trans comment="Button that turns annotating the game on and off">Annotate</Trans>
            )}
          </Button>
        ) : null}

        {inLine && onExitAnalysis ? (
          // The analysis line's own purple, the colour the score chip turns while a line is
          // walked: the one semantic one-off in the bar.
          <Button
            variant="ghost"
            size="tool"
            onClick={onExitAnalysis}
            aria-label={t`Back to game`}
            title={t`Leave the analysis line and go back to the game (Esc)`}
            className="bg-brilliant/10 text-brilliant hover:not-disabled:not-aria-pressed:bg-brilliant/15 hover:not-disabled:text-brilliant"
          >
            <Undo2 aria-hidden />
            <Trans context="tool bar">Back to game</Trans>
          </Button>
        ) : null}

        {actions}

        {/* What this game rarely needs. Nothing is drawn when there is nothing in it. */}
        <RowMenu
          items={[...boardItems, ...menu]}
          tour={phone ? 'board-settings' : undefined}
        />

        {/* The box the moves are typed into, when its button up in the player row is lit. It is
            here rather than beside that button because it is a text field the width of a move
            list entry, and the player row is one line with a name in it; this bar is the one
            thing on the screen that can grow a box. */}
        {!phone && moveEntry?.open ? (
          <MoveInput
            board={moveEntry.board}
            onPlay={moveEntry.onPlay}
            onClose={() => moveEntry.onOpenChange(false)}
            focusNonce={moveEntry.focusNonce}
            className="ml-2"
          />
        ) : null}

        {phone ? (
          <MistakeJumps previous={previousFlagged} next={nextFlagged} onSeek={onSeek} />
        ) : (
          <div className="ml-auto flex flex-none items-center">
            <MoveSteps
              cursor={cursor}
              plyCount={plyCount}
              onSeek={onSeek}
              onStep={onStep}
              lineGoesOn={lineGoesOn}
            />
            <ToolRule />
            <MistakeJumps previous={previousFlagged} next={nextFlagged} onSeek={onSeek} />
          </div>
        )}
      </ToolBar>

      {/* Never seen on a phone: ⋯ and the S key press it, and the dialog is its own. */}
      {phone ? <BoardSettingsButton unseen /> : null}
    </div>
  )
}

/**
 * A captured man, as a glyph. The filled figurines for both sides, the same set the move
 * list writes (`lib/chess/notation.ts`) and for the same reason: the outlined white pieces
 * thin out to scratches at row height, and whose men they are the row already says — they
 * are always the opponent's. `index.css` pins the chess-only face to these code points, so
 * the strip draws from the same glyphs as a `♞c3`. `materialBalance` hands back roles — a
 * lib utility has no business choosing characters — so the mapping lives here, which is
 * also where a later switch to real piece sprites would happen.
 */
const CAPTURED_GLYPH: Record<CapturedRole, string> = {
  queen: '♛',
  rook: '♜',
  bishop: '♝',
  knight: '♞',
  pawn: '♟',
}

/**
 * One of the two slim rows flanking the board: side dot, name, rating, the men this player
 * has taken and by how much they are ahead.
 *
 * It is the smallest thing that can carry the players, and deliberately so — it was three
 * lines in the header until tonight, and the board's height budget names its height by
 * number. So: one line, no wrapping, the name the only part that gives way.
 *
 * The material is here rather than beside the eval bar because it answers a different
 * question. The bar says who is winning; `♟ −3` says why — and it says it against the
 * player it belongs to, so there is nothing to work out about whose number it is.
 *
 * Hidden below `md`: `MobileGameView` names both players in its own pinned header, and the
 * phone's board budget has no room to say it twice.
 */
function PlayerRow({
  side,
  game,
  material,
  tools,
}: {
  side: Color
  game: GameSummary | null | undefined
  material: MaterialBalance
  /** What rides this row's empty right half: the board toggles, or the two readouts. */
  tools?: ReactNode
}) {
  const { t } = useLingui()
  if (!game) return null

  const name = side === 'white' ? game.white : game.black
  const rating = side === 'white' ? game.white_rating : game.black_rating
  // `materialBalance` states each side's own surplus and its own signed advantage, so the
  // two rows read `♝ +3` and `−3` rather than the same number twice with the reader doing
  // the flip. Equal takings have already cancelled there: only the surplus is drawn.
  const { captured, advantage } = side === 'white' ? material.white : material.black
  // The shortfall as a positive number, so the title reads "Down 3" and not "Down −3".
  const deficit = -advantage
  const owner = game.color === side

  return (
    // `pl-6` is the eval bar's `w-3.5` plus the board row's `gap-2.5`: the dot lines up with
    // the board's left edge, not with the bar's, so the two rows and the squares share one
    // margin. `h-control-xs` is the budgeted height, its tools', and `flex-none` keeps it that.
    <div
      data-testid="player-row"
      data-side={side}
      className="flex h-control-xs flex-none items-center gap-2 pl-6 max-md:hidden"
    >
      <SideDot side={side} size="sm" />
      {/* The names are the primary data on this row and read at the body size (`text-lead`):
          the owner in `ink` at a heavier weight, the opponent one step down the ladder in
          `ink-2` — told apart by weight, not dimmed into metadata. The rating and the
          material are data too, so `soft` rather than `dim`. */}
      <span
        className={cn(
          'min-w-0 truncate text-lead',
          owner ? 'font-semibold text-ink' : 'font-medium text-ink-2',
        )}
      >
        {name ?? t({ message: 'unknown', comment: 'Stands in for a player the game does not name' })}
      </span>
      <span className="flex-none font-mono text-label tabular text-soft">{rating ?? '—'}</span>
      {captured.length > 0 ? (
        // A size up from the text beside it: a figurine reads by its silhouette, and at
        // the rating's size the queen and the bishop are the same blob. `leading-none` keeps
        // the taller glyph inside the row's height.
        <span aria-hidden className="flex-none text-[1.0625rem] leading-none tracking-tight text-dim">
          {captured.map((role) => CAPTURED_GLYPH[role]).join('')}
        </span>
      ) : null}
      {advantage !== 0 ? (
        <span
          className={cn(
            'flex-none font-mono text-label tabular',
            advantage > 0 ? 'text-soft' : 'text-dim',
          )}
          title={advantage > 0 ? t`Up ${advantage} in material` : t`Down ${deficit} in material`}
        >
          {advantage > 0 ? `+${advantage}` : `−${-advantage}`}
        </span>
      ) : null}
      {/* The name is what gives way when the row is short of width (`truncate` above), so
          the controls at this end keep their size whatever the player is called. */}
      {tools ? (
        <>
          <span className="min-w-2 flex-1" />
          {/* `data-shot`: what the manual's screenshots point at (`scripts/manual_shots.py`). */}
          <span
            data-shot="player-row-tools"
            data-side={side}
            className="flex flex-none items-center gap-1.5"
          >
            {tools}
          </span>
        </>
      ) : null}
    </div>
  )
}

/**
 * The four things that change what the board is showing: its settings, Flip, Hints, and the
 * box a move is typed into.
 *
 * Icon-only at the player row's own height, since a row that is one line tall with a name in
 * it cannot carry four words, and these are the four controls on the screen whose key
 * everybody learns first (S, F, H, M). Each says its key in its tooltip, which is the only
 * thing an icon owes a reader who has not learned it yet. A phone has them behind ⋯ with their
 * words, without the typed move: that is a keyboard's way of playing.
 */
function BoardTools({
  hints,
  onHintsChange,
  engineHidden,
  onFlip,
  moveEntry,
}: {
  hints: boolean
  onHintsChange: (hints: boolean) => void
  engineHidden: boolean
  onFlip: () => void
  moveEntry: BoardPanelProps['moveEntry']
}) {
  const { t } = useLingui()
  /*
   * Three tools that act on the board, then the one that opens something.
   *
   * Flip, Hints and Type a move are buttons of equal weight side by side, so anything that
   * differs between them — a wider box, a smaller glyph — reads as a difference in kind that
   * is not there. The box is the ghost `icon-xs` square — the player row's own
   * height, so they fill the row they ride rather than floating inside it. Ghost
   * rather than faced: boxes on the name row were the busiest thing beside the board, and
   * an icon on the row's own ground says "button" by its hover. On is `aria-pressed`, lit the
   * one way every pressed toggle in the app is (`button.tsx`): the selected fill with the
   * icon in the accent, and each title says which state it is in.
   *
   * The settings gear opens a dialog, so it goes last, after a rule, with a ⌄: the one icon
   * here that opens something no longer shares the toggles' silhouette.
   */
  const icon = 'size-4'

  return (
    <>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onFlip}
        aria-label={t`Flip the board`}
        title={t`Flip the board (F)`}
      >
        {/* A drawn icon rather than the `⇅` this button used to carry: an arrow pair is a
            *swap* (and the picker's mark), and what this does is turn the board over — the
            mirror the icon draws. The same icon and the same word "Flip" on every board
            (the game, the explorer, the repertoire, Live, correspondence). */}
        <FlipVertical2 className={icon} aria-hidden />
      </Button>

      {/* While the engine is hidden the button's own title is a promise the screen has
          already kept twice over, and the columns it names are not on the page — but the
          standing arrow for the move the game played next is still its business, so it stays
          and only its tooltip narrows. */}
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={() => onHintsChange(!hints)}
        aria-pressed={hints}
        aria-label={t`Hints`}
        title={
          engineHidden
            ? hints
              ? t`Hints are on (H): the standing arrows on the board. The engine is hidden anyway (⇧E).`
              : t`Hints are off (H): the standing arrows on the board. The engine is hidden anyway (⇧E).`
            : hints
              ? t`Hints are on (H): the board's arrows and marks, and the engine columns. Off, to read the position yourself first.`
              : t`Hints are off (H): turn on the board's arrows and marks, and the engine columns.`
        }
      >
        <Lightbulb className={icon} aria-hidden />
      </Button>

      {/* Typing a move is another way of playing on the board, not something done to the
          game, so it belongs with the board's own controls. Lit while the box is open; the
          box itself is in the bar under the board, which can hold a text field. */}
      {moveEntry ? (
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => moveEntry.onOpenChange(!moveEntry.open)}
          aria-pressed={moveEntry.open}
          aria-label={t`Type a move (M)`}
          title={
            moveEntry.open
              ? t`Typing a move (M): close the box to go back to dragging`
              : t`Type a move (M) — Nf3, exd5, O-O — instead of dragging it`
          }
        >
          <Keyboard className={icon} aria-hidden />
        </Button>
      ) : null}

      <span aria-hidden className="mx-0.5 h-4 w-px flex-none bg-hairline" />
      <BoardSettingsButton variant="ghost" size="xs" chevron iconClassName={icon} />
    </>
  )
}

/**
 * Where you are in the game, and what it is worth: `ply 34 / 91` — or `analysis +3` inside a
 * line — and the score chip.
 *
 * One group wherever it is drawn, so a row that has to wrap never leaves the chip stranded
 * on a line of its own: the two are read together and they move together.
 */
function Readouts({
  inLine,
  lineDepth,
  ply,
  plyCount,
  score,
  scoreAlongLine,
  engineHidden,
}: {
  inLine: boolean
  lineDepth: number
  ply: number
  plyCount: number
  score: Score | null
  scoreAlongLine?: boolean
  engineHidden: boolean
}) {
  const { t } = useLingui()
  return (
    <>
      <span className="font-mono text-label tabular whitespace-nowrap text-dim">
        {inLine ? (
          <Trans>analysis +{lineDepth}</Trans>
        ) : (
          <Trans>ply {ply} / {plyCount}</Trans>
        )}
      </span>
      {/* The ply readout beside it stays: where you are in the game is the game. */}
      {engineHidden ? null : (
        <span
          title={
            scoreAlongLine
              ? t`The engine’s evaluation of this line — it holds along the line, and empties where the board leaves it`
              : undefined
          }
          className={cn(
            // A size up from the ply beside it and semibold: the score is the one number on
            // the row that answers the position, the way an eval chip does everywhere else.
            // A readout, so its tint and no border: a border made it read as a button.
            'rounded-sm px-1.5 py-0.5 font-mono text-data font-semibold tabular',
            // The analysis board's own purple, the colour "Back to game" is drawn in: the
            // reader is inside a line, and this number belongs to the line rather than to
            // the game.
            scoreAlongLine ? 'bg-brilliant/10 text-brilliant' : 'bg-chip-info text-ink',
          )}
        >
          {formatScore(score)}
        </span>
      )}
    </>
  )
}
