import { Trans, useLingui } from '@lingui/react/macro'
import type { DrawShape } from '@lichess-org/chessground/draw'
import { charToRole } from 'chessops/util'
import { ArrowLeft, Swords, Target } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { AnalyseDialog } from '@/components/analysis/AnalyseDialog'
import { BOARD_SETTINGS_ID } from '@/components/board/BoardSettings'
import { LichessConnectCard } from '@/components/lichess/ConnectLichess'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button, buttonVariants } from '@/components/ui/button'
import { liveBest, liveScore, useStreamSession } from '@/lib/analysis'
import { Segmented } from '@/components/ui/segmented'
import { SETTING_DEFAULTS } from '@/lib/api/appSettings'
import { getGamePgn } from '@/lib/api/endpoints'
import {
  useAppSettings,
  useDeleteLine,
  useGame,
  useGameLines,
  useMaiaElos,
  useNoteTags,
  usePositionBook,
  usePracticeOpponents,
  useReferenceGame,
  useSaveLine,
  useShortenLine,
} from '@/lib/api/queries'
import type { LineResponse, MoveRow, ReferenceSource } from '@/lib/api/types'
import { cachedReplay } from '@/lib/board/linePreview'
import { openOnBoard } from '@/lib/board/openOnBoard'
import { useLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import { useMoveSound } from '@/lib/board/moveSound'
import { useLinePreview, type HoveredLine } from '@/lib/board/useLinePreview'
import { isFlagged } from '@/lib/chess/classification'
import { whiteWinPercent } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { QUICK_MARKS, toggleSymbol } from '@/lib/chess/noteSymbols'
import { copyText } from '@/lib/clipboard'
import { useFeatures } from '@/lib/features'
import { useLibraryPlace } from '@/lib/libraryPlace'
import { readUci } from '@/lib/runner/board'
import { terminalScore } from '@/lib/runner/plan'
import type { Thresholds } from '@/lib/runner/protocol'
import { toast } from '@/lib/toast'
import { useEngineHidden } from '@/lib/ui/engineVisibility'
import { useIsMobile, useSinglePane } from '@/lib/ui/media'
import { setPaneCollapsed, useCollapsedPanes } from '@/lib/ui/paneCollapsePrefs'
import { useWidthStep } from '@/lib/ui/useWidthStep'
import { rootPx } from '@/lib/ui/scale'
import { WAY_BACK } from '@/lib/ui/wayBack'
import { cn } from '@/lib/utils'
import {
  advanceBlunders,
  advanceTrail,
  useBlunderTrail,
  useGameTrail,
  useLibraryOrigin,
  type BlunderPlace,
} from '@/routes/games/gameTrail'
import { rowTitle } from '@/routes/stats/kit/rows'
import { rowFromParams, scopeFromParams, statsPath } from '@/routes/stats/scope'
import { tokenTrouble } from '@/routes/explorer/reference'

import { buildAnalysisLine, lineStartingWith, withBoardMove } from './analysisLine'
import type { TypedMove } from './moveInput'
import { BoardPanel } from './components/BoardPanel'
import { FoldedPane } from './components/FoldedPane'
import { GameColumns } from './components/GameColumns'
import { MoveSteps } from './components/Transport'
import type { BookEntry, BookMove } from './components/BookPanel'
import { ColumnSplitter } from './components/ColumnSplitter'
import { EngineRevealButton } from './components/EngineRevealButton'
import { EvalGraph, type GraphTab } from './components/EvalGraph'
import { FlaggedMoments } from './components/FlaggedMoments'
import { GameHeaderBar } from './components/GameHeaderBar'
import { GameLoadError, GameViewSkeleton } from './components/GameStates'
import { MaiaPanel, type EngineTab } from './components/MaiaPanel'
import { MobileGameView, type MobileTab } from './components/MobileGameView'
import {
  MoveList,
  MoveListTools,
  type BetterLine,
  type MoveListVariation,
} from './components/MoveList'
import { COMPOSER_TEXT_ID, NoteComposer } from './components/NoteComposer'
import { NotesTrack, type NotesTrackTab, type TrackPane } from './components/NotesTrack'
import { usePgnKey } from './components/PgnButton'
import { PracticeBar } from './components/PracticeBar'
import { PracticeDialog } from './components/PracticeDialog'
import { RemoveMovesDialog } from './components/RemoveMovesDialog'
import { RetryBar } from './components/RetryBar'
import { StudioActions, useStudioMenu } from './components/StudioActions'
import {
  bestRun,
  buildGameLine,
  engineLines,
  evalAtCursor,
  evalCurve,
  flaggedSide,
  formatVariation,
  gameAnalysisSummary,
  gameStart,
  humanMoves,
  maiaComparison,
  maiaLevelFor,
  maiaLevelOptions,
  maiaLevels,
  moveTimes,
  nextFlaggedPly,
  openingAt,
  pairMoves,
  previousFlaggedPly,
  runFor,
  plyLabel,
  sameMove,
  sanVariation,
  scoreBefore,
  sharedMoves,
  sortNotes,
  whiteScoreAfter,
  withoutEngine,
  type EngineLineView,
  type GameNote,
  type Side,
} from './gameModel'
import { setMaiaCompare, setMaiaEloPick, useMaiaCompare, useMaiaEloPick } from './maiaPreferences'
import { moveFigure } from './moveFigure'
import { PlyOffsetContext } from './plyNumbering'
import {
  lineSymbolIndices,
  moveSymbolIndices,
  noteAnchor,
  noteAtTarget,
  noteRows,
  noteTarget,
  notedLineIndices,
  notedMoveIndices,
  targetHasMove,
  targetKey,
  targetPlace,
  withLineNotes,
  type NoteRow,
  type NoteTarget,
  type WalkedLine,
} from './notesModel'
import type { NotePatch } from './noteWriter'
import { buildPgn } from './pgn'
import { referenceDetail } from './referenceGame'
import {
  currentMistake,
  isAnswered,
  mayRead,
  movesOnBoard,
  replyShown,
  retryMistakes,
  retryMoves,
  scoredVerdict,
  storedVerdict,
  type RetryVerdict,
} from './retry'
import {
  readRetryNotes,
  readRetryOnly,
  writeRetryNotes,
  writeRetryOnly,
} from './retryPreferences'
import { isPrefix, useSessionVariations } from './sessionVariations'
import { variationRows } from './variationRows'
import { useAnalysisRequest } from './useAnalysisRequest'
import { useBoardKeys } from './useBoardKeys'
import { useComposerFocus } from './useComposerFocus'
import { useLiveMaia } from './useLiveMaia'
import { useNoteWriter } from './useNoteWriter'
import { usePractice, type PracticeSetup } from './usePractice'
import { useRetry, useRetryJudge } from './useRetry'
import { useSymbolKeeping } from './useSymbolKeeping'

// --- the right column's width ---------------------------------------------
//
// The board is flush left and takes what the right column does not, so the boundary between
// the two is the one that trades board size against everything else — which is the whole
// point of this screen. What is stored is the *right column's* width, in `rem`, the unit the
// page lays out in: a physical pixel count would stop meaning the same column the moment the
// root scale moved (`lib/ui/scale.ts`). Page-local state rather than a store — nothing
// outside this page reads it, and a second tab arranging its columns differently is not a
// conflict to reconcile.
//
// The key is still `gameMovesWidth`: it is the same boundary a reader dragged before the
// rebuild, and a width they set then is still a width they meant. Only what stands to the
// right of it grew from the move table alone to the move table plus everything else.

export const MOVES_WIDTH_KEY = 'blunderbase.gameMovesWidth'

/**
 * What two tracks side by side ask of the column, in `rem` (`useSinglePane`). Under it there is
 * one pane across.
 *
 * With a mouse it is the narrowest move table and the least a book row can be read in beside it
 * (a move, a game count, a split bar and an average drop: ~180 design pixels). A finger gets
 * the two tracks once the notes have what they have on a large desktop and a little more: the
 * owner called them strips on an iPad with the rail open and right with it folded in.
 */
const TWO_TRACKS = { mouse: 26.875, touch: 32 }

/** The column's widths at which anything changes, and the move table's track from each, the
 *  rest being the notes'. It grew to 21.25 with the window before, and all of that stood empty
 *  between a move and its clock: a cell needs a long move, two signs and the clock. */
const MOVES_TRACKS = new Map([
  [TWO_TRACKS.mouse, 15.625],
  [30, 17],
  [TWO_TRACKS.touch, 17],
])
const RIGHT_STEPS = [...MOVES_TRACKS.keys()]

/** What a drag leaves the right column, which is one pane, and the board: its bar with a mouse,
 *  and under a finger, where the bar gives up two arrows first, a board fit to play on. The
 *  same numbers as the `min-w-*` in `GameColumns`. */
function floors(): { right: number; board: number } {
  const touch = window.matchMedia?.('(pointer: coarse)').matches
  return { right: 20, board: touch ? 20 : window.innerWidth >= 1280 ? 26.25 : 24.5 }
}

/**
 * The width a drag falls back to when the column cannot be measured. Nothing normally uses
 * it — an untouched column is sized by CSS per band and a drag starts from what is on screen
 * — so this is only the answer for a drag that begins before layout has happened.
 */
const DEFAULT_RIGHT_REM = 36

/** How much of the better line stands under a mistake: two rows of the table, or three. */
const BETTER_LINE_PLIES = 12

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    // Storage disabled: the splitter still drags, the page just forgets by morning.
    return null
  }
}

/** The remembered width, or null for "nobody has moved it" — which is the design's own. */
function readMovesWidth(): number | null {
  const store = storage()
  if (!store) return null
  try {
    const raw = store.getItem(MOVES_WIDTH_KEY)
    if (!raw) return null
    const width = Number(raw)
    // Anything that is not a width — a truncated write, an older spelling of the key's
    // contents — is no width, and the design's basis stands.
    if (!Number.isFinite(width) || width <= 0) return null
    // The ceiling needs a container to be measured against and there is none yet; the
    // floor holds on its own, and the first drag re-clamps against the real row.
    return Math.max(width, floors().right)
  } catch {
    // Corrupt or unreadable: the default layout rather than a throw.
    return null
  }
}

function writeMovesWidth(width: number | null): void {
  const store = storage()
  try {
    if (width === null) store?.removeItem(MOVES_WIDTH_KEY)
    else store?.setItem(MOVES_WIDTH_KEY, String(width))
  } catch {
    // Quota or a private window: the width still holds for this session.
  }
}

/**
 * Design 1a "Studio": board with its eval bar, transport row (with the Analyse game…
 * trigger) and a short eval curve on the left; the paired move table with everything said
 * about the position on the board stacked under it — the run's multi-PV lines, the live
 * search, Maia — on the right.
 *
 * The cursor is the ply *last played* (`-1` is the starting position). Everything about the
 * position on the board — the engine lines, Maia's prediction, the flagged-move marks —
 * therefore describes `moves[cursor + 1]`, the move about to happen, which is how a review
 * actually reads: you sit in the position and look at what is coming.
 */
export function GamePage() {
  const { t } = useLingui()
  const { id } = useParams<{ id: string }>()
  const gameId = Number(id)
  if (!Number.isInteger(gameId) || gameId <= 0) {
    return <GameLoadError error={new Error(t`“${id}” is not a game id.`)} onRetry={() => {}} />
  }
  // Keyed on the id so navigating between games starts a fresh board rather than carrying
  // the previous game's cursor and orientation over.
  return <GameStudio key={gameId} game={{ kind: 'library', id: gameId }} />
}

/**
 * Where the studio's game comes from.
 *
 * Two sources, one screen. A library game is a row the owner owns, with runs and notes and
 * an id; a reference game is a model game out of the masters or lichess book, which the
 * owner does not own and which has no row at all (`./referenceGame`). Everything the studio
 * does that is worth doing to a game it has never analysed works off the position — the live
 * search, Maia, the analysis board, the book — so both get the same screen rather than the
 * second getting a cut-down copy of the first that drifts out of step with it.
 */
export type StudioGame =
  | { kind: 'library'; id: number }
  | { kind: 'reference'; source: ReferenceSource; id: string }

/** A positive integer out of a query parameter, or null for anything else. */
function intParam(raw: string | null): number | null {
  if (raw === null) return null
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : null
}

/**
 * Whether the human column queries Maia for a position off the game line.
 *
 * OFF. Not because it does not work — it does — but because it made the two engines behave
 * by different rules on the same screen: Stockfish says nothing about an analysis position
 * until the reader switches the live search on, while Maia answered every position the
 * board landed on, unasked. One box, two contracts, and the reader is left working out
 * which of the two numbers in front of them was volunteered and which was requested.
 *
 * The open question is where a live human model belongs — under the same switch as the live
 * search, so that "analyse this position" turns both on together, or in the live panel at
 * the foot of the column beside the engine's own lines. Until that is settled the column is
 * simply quiet off the game line, which is what the engine column has always done.
 *
 * Stored Maia on the game line is untouched: it is what the run computed, and it is free.
 */
const LIVE_MAIA = false

export function GameStudio({ game: from }: { game: StudioGame }) {
  const { t, i18n } = useLingui()
  /*
   * One of the two queries runs and the other stands down, and everything below reads
   * `query` and `detail` without caring which. A reference game has no id in the library, so
   * `gameId` is null for one — and null is what turns off every request and every mutation
   * that would need one. `readOnly` is the same fact stated for the UI: nothing here can be
   * analysed, noted or pinned, because there is nothing on the server to hang any of it off.
   */
  const gameId = from.kind === 'library' ? from.id : null
  const readOnly = from.kind === 'reference'
  const library = useGame(gameId ?? 0, { notes: true }, { enabled: gameId !== null })
  const referenceGame = useReferenceGame(
    from.kind === 'reference' ? from.source : 'masters',
    from.kind === 'reference' ? from.id : '',
    { enabled: readOnly },
  )
  const query = readOnly ? referenceGame : library
  const referenceDetailValue = useMemo(
    () => (readOnly ? referenceDetail(referenceGame.data) : undefined),
    [readOnly, referenceGame.data],
  )
  const analysisRequest = useAnalysisRequest(gameId)
  const navigate = useNavigate()
  // Where the reader came from: the way back to the explorer for a game opened from there
  // (`backToExplorer`, below). The way *out* to the explorer reads only the pathname off
  // this — see `openInExplorer`, which writes its own query.
  const location = useLocation()

  /**
   * Below `md` the screen is `MobileGameView` instead of the two-column studio — a pinned
   * board over one tabbed pane. Asked as a media query rather than left to `max-md:`
   * classes because the two layouts are different *trees*, not one tree in two shapes: the
   * `ColumnSplitter` has to be unmounted rather than hidden (it binds pointer capture and
   * takes the body's selection on a drag a phone cannot make), and the panels are in a
   * different order under a different set of parents.
   */
  const mobile = useIsMobile()
  /** How wide the right column is drawn, in steps. */
  const [measureRight, rightStep] = useWidthStep(RIGHT_STEPS)
  /** How its panes are arranged when there is one across (`GameColumns`), or null for two. */
  const single = useSinglePane(rightStep, TWO_TRACKS)
  /** Every pane behind one strip of tabs, where the note box is over the notes. */
  const oneStrip = single === 'tabs' || single === 'under'
  /** The tab open there, the moves first for the reason the phone has them first. */
  const [singleTab, setSingleTab] = useState<NotesTrackTab>('moves')
  /**
   * What the reader folded away, where folding gives its room to a pane beside it. Behind one
   * strip of tabs nothing stands beside anything, and with one pane across the notes are a tab
   * of the moves, so there the choice waits until the window has the place again.
   */
  const collapsed = useCollapsedPanes()
  const foldable = !mobile && !oneStrip
  const sideFoldable = foldable && single === null
  const fold = {
    engine: foldable && collapsed.engine,
    moves: sideFoldable && collapsed.moves,
    notes: sideFoldable && collapsed.notes,
    graph: foldable && collapsed.evalGraph,
  }
  /**
   * Which panel the phone is showing. Page state, not persisted: a game is opened to look
   * at the game, and landing on the moves every time is the predictable thing. Held here
   * rather than inside `MobileGameView` because it is not only the strip that moves it —
   * writing a note switches to the Notes tab, which is where the composer lives.
   */
  const [mobileTab, setMobileTab] = useState<MobileTab>('moves')

  /**
   * The graph pane's reading and the Book/Notes pick, held here rather than in the panes so
   * `V`, `T` and `B` can open them. Neither follows the position — see the panes' own notes.
   */
  const [graphTab, setGraphTab] = useState<GraphTab>('eval')
  const [notesTab, setNotesTab] = useState<NotesTrackTab>('notes')
  /** Which half of the engine band is open where it has one pane across, for `E` and `L`. */
  const [engineTab, setEngineTab] = useState<EngineTab>('engine')

  const [cursor, setCursor] = useState(-1)
  const [flipped, setFlipped] = useState(false)
  const [hints, setHints] = useState(true)
  /** The same switch inside a round of Retry mistakes, so the round never changes the reader's. */
  const [roundHints, setRoundHints] = useState(true)
  // The typed-move box under the board: open or not, and a counter `M` bumps so that
  // pressing it on an already-open box brings the caret back rather than doing nothing.
  const [typingMove, setTypingMove] = useState(false)
  const [moveFocus, setMoveFocus] = useState(0)
  /** The first move of the engine line being pointed at, previewed on the board. */
  const [hoverMove, setHoverMove] = useState<string | null>(null)
  /**
   * The engine line being pointed at, whole — which row, how far into it, and its moves.
   * `hoverMove` is still Maia's: one move, one arrow. A line has a shape, and the board
   * draws it through `useLinePreview` below. `base` is set where the line does not start from
   * the board: the game position it does start from, as a half-move count.
   */
  const [preview, setPreview] = useState<(HoveredLine & { base?: number }) | null>(null)
  const previewPrefs = useLinePreviewPrefs()
  /**
   * The analysis line the reader has played off the game, if any: which game position it
   * branched from, the whole line, and how far into it the board stands. Null is "the board
   * is on the game", which is what keeps Maia on stored data.
   *
   * The line is kept whole and walked with the cursor rather than cut at the clicked move,
   * so clicking the fourth move of an engine PV leaves the rest of the PV to step through.
   */
  const [branch, setBranch] = useState<{
    base: number
    moves: string[]
    cursor: number
  } | null>(null)
  /**
   * The lines already walked this session, which stay in the move list once the board has
   * left them. Held outside the component, so they survive navigating to another game and
   * back within the open app (`./sessionVariations`).
   */
  const { kept, keep, drop, shorten } = useSessionVariations(
    gameId ?? `${from.kind === 'reference' ? from.source : ''}:${from.id}`,
  )
  /**
   * The lines pinned to this game on the server, and the notes hanging off them. They are
   * the same rows as the session's own in the move list — only their staying power differs
   * — so they are folded together in `./variationRows` rather than drawn twice.
   */
  // Nothing pins a line to a game that is not in the library, so the request is not made.
  const gameLines = useGameLines(gameId ?? 0, { enabled: gameId !== null })
  const saveLine = useSaveLine()
  const removeLine = useDeleteLine()
  const { mutateAsync: deletePinned } = removeLine
  const { mutateAsync: shortenPinned } = useShortenLine()
  /** Every write to a note goes through it, one at a time for each place (`./noteWriter`). */
  const { writer, boxPlace } = useNoteWriter()
  const symbolKeeping = useSymbolKeeping()
  const tags = useNoteTags()
  /**
   * A note the reader named rather than a position they walked to — the Notes tab hands one
   * over, and where a position carries two notes it decides which of them the composer is
   * rewriting. Never cleared: it only counts while it is still the note on the target
   * (`noteAtTarget`), so a stale id costs nothing.
   */
  const [preferredNote, setPreferredNote] = useState<number | null>(null)

  /**
   * Where the composer was pointed at the game entire — by the Notes tab's *game* row or
   * `⇧N` — as the key of the position it was standing on (`targetKey`), or null while it
   * writes about the board. Kept against a position rather than as a flag so that moving the
   * board switches it back by itself: "about the game" is a decision made for one note, and a
   * reader who stepped on and started typing again is writing about the square in front of
   * them. See `NoteComposer`.
   */
  const [gameScopeAt, setGameScopeAt] = useState<string | null>(null)

  // --- the column split -----------------------------------------------------
  //
  // The row the two columns sit in, measured rather than remembered: a window resized
  // between two drags must not leave a stale ceiling behind.
  const columnsRef = useRef<HTMLDivElement | null>(null)
  /** The right column itself, so a drag can start from the width it is actually drawn at. */
  const rightRef = useRef<HTMLDivElement | null>(null)
  const columnRef = useCallback(
    (element: HTMLDivElement | null) => {
      rightRef.current = element
      return measureRight(element)
    },
    [measureRight],
  )
  /** The right column in `rem`; null is "the design's basis", which is also the reset. */
  const [movesWidth, setMovesWidth] = useState<number | null>(readMovesWidth)
  const widthRef = useRef(movesWidth)
  /** The width the drag started from — deltas are measured off it, not off each other, so
   * dragging past a floor and back does not leave the pointer and the line apart. */
  const dragBase = useRef(DEFAULT_RIGHT_REM)

  /**
   * A width the layout can actually hold: never under the right column's own floor, and never
   * so wide that the board drops under its. A row too narrow for both floors
   * gives the right column its floor and overflows, which is what the CSS `min-w` does
   * anyway.
   */
  const clampWidth = useCallback((width: number) => {
    const row = columnsRef.current?.getBoundingClientRect().width ?? 0
    const available = row > 0 ? row / rootPx() : Number.POSITIVE_INFINITY
    const { right, board } = floors()
    const ceiling = Math.max(right, available - board)
    const clamped = Math.min(Math.max(width, right), ceiling)
    // Three decimals of a `rem` is a fifth of a pixel: enough to drag smoothly, short
    // enough to read in the DOM and in storage.
    return Math.round(clamped * 1000) / 1000
  }, [])

  /**
   * Where the drag starts: the width the column is drawn at right now, measured, rather than
   * the width state remembers. Until somebody drags it the column has no remembered width at
   * all — its basis comes from CSS and changes with the band — and a drag that began from a
   * number the screen does not show would jump on the first pointer move.
   */
  const startResize = useCallback(() => {
    const drawn = rightRef.current?.getBoundingClientRect().width ?? 0
    const from = drawn > 0 ? drawn / rootPx() : (widthRef.current ?? DEFAULT_RIGHT_REM)
    dragBase.current = clampWidth(from)
  }, [clampWidth])

  /**
   * The splitter reports raw pointer travel, rightwards positive, and the column it moves
   * is the one on its *right*: a pointer going right is the right column getting narrower
   * (and the board bigger), so the delta is subtracted rather than added.
   */
  const resize = useCallback(
    (deltaPx: number) => {
      const next = clampWidth(dragBase.current - deltaPx / rootPx())
      widthRef.current = next
      setMovesWidth(next)
    },
    [clampWidth],
  )

  /** Storage is written where the drag settles, not on every pointer move. */
  const endResize = useCallback(() => writeMovesWidth(widthRef.current), [])

  /** Double-click forgets the width rather than storing the default over it. */
  const resetWidth = useCallback(() => {
    widthRef.current = null
    setMovesWidth(null)
    writeMovesWidth(null)
  }, [])

  const detail = readOnly ? referenceDetailValue : analysisRequest.demoDetail ?? library.data
  /**
   * Whether the engine is allowed to speak at all (`lib/ui/engineVisibility`, ⇧E).
   *
   * The whole of this screen is derived from `moves`, so the mode is applied *there* rather
   * than at the two dozen places a verdict eventually reaches the glass: the rows are handed
   * over with every engine field stripped, and the eval curve, the glyphs, the flagged
   * jumps, the annotation box, the stored lines, the board's arrow and Maia's prediction all
   * come out empty on their own. What the page draws while it is on is exactly what it draws
   * for a game nobody has analysed yet — a state every one of those components already
   * handles, which is why this costs one substitution instead of a flag in each of them.
   *
   * The panels that are engine and nothing else (the engine band, the eval curve, the live
   * search) would still keep their headers and their empty frames, and a row of empty frames
   * is not "read this game unaided" — it is a screen with holes in it. Those are left out of
   * the layout entirely further down.
   */
  const modeHidden = useEngineHidden()
  // Two reasons for the same silence: the browser's ⇧E mode, and this one game having been
  // imported with its verdict held back (`engine_hidden`, cleared by the button in the
  // transport row). Everything below asks one question and gets one answer.
  const engineHidden = modeHidden || detail?.game.engine_hidden === true
  const gameMoves = useMemo<MoveRow[]>(
    () => (engineHidden ? withoutEngine(detail?.moves ?? []) : (detail?.moves ?? [])),
    [detail, engineHidden],
  )

  // --- retrying mistakes ------------------------------------------------------
  //
  // A round of Retry mistakes (`./retry`, `./useRetry`) is the same substitution once more:
  // the rows are cut off at the question and silent about everything but the mistakes already
  // answered, and the screen follows from them. It reads the game's own rows rather than
  // `gameMoves`, so it works the same whether or not the engine is hidden: the round is
  // itself a way of being told, one answer at a time, and asking for it is asking for that.
  //
  // `gameMoves` stays what the *game* is, for the few things that are about all of it while a
  // round is on: the PGN, the move count, how long a move was thought about.

  /**
   * Stand the board on the game after `count` moves, or after the first move of a `line` from
   * there; null only takes it off a line.
   */
  const placeForRetry = useCallback((count: number | null, line?: string[]) => {
    setHoverMove(null)
    setPreview(null)
    setBranch(count !== null && line ? { base: count, moves: line, cursor: 1 } : null)
    if (count !== null) setCursor(count - 1)
  }, [])
  const retry = useRetry(placeForRetry)
  const { round, pending: tried, attempt: attemptMove, start: startRetry, stop: stopRetry } = retry
  const retrying = round !== null
  /** The mistake on the board, and whether the reader is still looking for a good move. */
  const mistake = round ? currentMistake(round) : null
  const asking = round !== null && round.at !== null && !isAnswered(round, round.at)
  /**
   * The notes written while this question has been up. They are not held back: the reader is
   * still in the box they wrote them in, and it has to know them to rewrite rather than add.
   * Forgotten with the question, so that asked again it does not open on them; by then one may
   * have been rewritten into the answer.
   */
  const question = asking ? round.at : null
  /**
   * The strip's Notes switch: the note box and the reader's notes stay while they retry, so a
   * mistake can be written about as it is worked through. Off, a round is only the question.
   */
  const [retryNotes, setRetryNotes] = useState(readRetryNotes)
  const writingRound = round !== null && retryNotes

  /**
   * Whether this game is being annotated: the note box over the moves, its keys, and what is
   * drawn on the board kept. A mode, off when a game is opened, because the box takes rows off
   * the move table that somebody only reading the game wants back (the owner, 2026-12-27). Off,
   * the notes are still read where they always were: the Notes tab, the move list's marks and
   * the arrows on the board.
   *
   * The desktop's alone. On the phone the box is in the Notes tab, which is already a place
   * one goes to and leaves, and a round of Retry mistakes has its own switch.
   */
  const [annotating, setAnnotating] = useState(false)
  /**
   * Put the keyboard in the note box, turning the mode on where it is off: `N`, `⇧N`, a row of
   * the Notes tab.
   */
  const { carry: composerCarry, focus: focusBox, blur: blurComposer } = useComposerFocus()
  const focusComposer = useCallback(() => {
    // Retrying without the Notes switch there is no box, and nowhere to go for one.
    if (retrying && !retryNotes) return
    // The round's own tab carries the box while there is one.
    if (!retrying) setAnnotating(true)
    if (mobile) setMobileTab(retrying ? 'retry' : 'notes')
    if (oneStrip) setSingleTab('notes')
    focusBox()
  }, [focusBox, mobile, oneStrip, retrying, retryNotes])
  const [written, setWritten] = useState<{ question: number | null; ids: number[] }>({
    question: null,
    ids: [],
  })
  // Adjusted as the render sees the question change, before anything is derived from it.
  if (written.question !== question) setWritten({ question, ids: [] })
  /** The same for a note on the whole game, which is held back until the round's result. */
  const [writtenOnGame, setWrittenOnGame] = useState<number[]>([])
  if (round === null && writtenOnGame.length > 0) setWrittenOnGame([])
  const settings = useAppSettings({ enabled: retrying })
  const thresholds = useMemo<Thresholds>(() => {
    const read = (key: 'inaccuracy_threshold' | 'mistake_threshold' | 'blunder_threshold') =>
      settings.data?.[key] ?? SETTING_DEFAULTS[key]
    return {
      inaccuracy: read('inaccuracy_threshold'),
      mistake: read('mistake_threshold'),
      blunder: read('blunder_threshold'),
    }
  }, [settings.data])

  const moves = useMemo<MoveRow[]>(
    () => (round ? retryMoves(detail?.moves ?? [], round) : gameMoves),
    [detail, gameMoves, round],
  )
  const plyCount = moves.length

  // Replayed from where the game really starts — a chess960 array, a set-up position — and
  // numbered from it: `line.offset` is what every move number on this screen is shifted by.
  const startFen = detail?.game.start_fen ?? null
  const variant = detail?.game.variant ?? null
  const chess960 = detail?.game.chess960 ?? null
  const line = useMemo(
    () => buildGameLine(moves, gameStart({ start_fen: startFen, variant, chess960 })),
    [moves, startFen, variant, chess960],
  )
  const pairs = useMemo(() => pairMoves(moves), [moves])
  const curve = useMemo(() => evalCurve(moves), [moves])
  // Empty for a game played without a clock, which is what keeps the graph pane to one tab.
  const times = useMemo(
    () => (detail ? moveTimes(gameMoves, detail.game) : []),
    [detail, gameMoves],
  )
  const notes = useMemo<GameNote[]>(
    () => sortNotes((detail?.notes ?? []) as GameNote[]),
    [detail],
  )
  /** The pinned lines, or an empty list while they are in flight. */
  const allLines = useMemo<LineResponse[]>(() => gameLines.data ?? [], [gameLines.data])
  /** The ones that may be read now: a line kept at a mistake is likely its answer (`mayRead`). */
  const persisted = useMemo(
    () => (round ? allLines.filter((entry) => mayRead(round, entry.base_ply)) : allLines),
    [allLines, round],
  )
  const keptLines = useMemo(
    () => (round ? kept.filter((entry) => mayRead(round, entry.base)) : kept),
    [kept, round],
  )
  /**
   * Every note this game carries, from both places one can arrive from: the game payload
   * (`?notes=true`, which already includes the notes pinned to its lines) and the lines
   * payload (which carries them again, with the line). Deduped by id, game payload first —
   * it is the one that knows a position note's ply in *this* game.
   */
  const everyNote = useMemo(() => withLineNotes(notes, allLines), [allLines, notes])
  /** The same, less what a round is holding back: the reader's own words about a mistake. */
  const allNotes = useMemo(() => {
    if (!round) return everyNote
    return everyNote.filter((note) => {
      if (written.ids.includes(note.id) || writtenOnGame.includes(note.id)) return true
      const anchor = noteAnchor(note, allLines)
      // A note on a line waits with the line: that one is the answer, whatever the switch says.
      if (anchor.kind === 'line') return mayRead(round, anchor.base)
      return mayRead(round, anchor.kind === 'mainline' ? anchor.count : null, retryNotes)
    })
  }, [allLines, everyNote, retryNotes, round, written, writtenOnGame])
  // The reader's notation, for every label this page builds out of a move. The move list
  // and the panels apply it themselves; this one is for the note rows and the composer.
  const notate = useNotation()
  // Placed against every line, held back or not: a note that may be read hangs where it hangs.
  const noteList = useMemo<NoteRow[]>(
    // Named off the whole game: the rows stop at a question, and the note about the move that
    // was played there is one move past them.
    () => noteRows(allNotes, allLines, detail?.moves ?? [], notate),
    [allLines, allNotes, detail, notate],
  )
  /** Every tag the owner has ever used, for the composer's suggestions. */
  const tagNames = useMemo(() => (tags.data ?? []).map((row) => row.tag), [tags.data])
  /** Which mainline moves carry a note, and which move of which line does. */
  const notedMoves = useMemo(() => notedMoveIndices(allNotes, allLines), [allLines, allNotes])
  const notedByLine = useMemo(() => notedLineIndices(persisted), [persisted])
  /** The reader's signs, on the game's moves and on the lines' (`SymbolMarks`). */
  const moveSymbols = useMemo(() => moveSymbolIndices(allNotes, allLines), [allLines, allNotes])
  const symbolsByLine = useMemo(() => lineSymbolIndices(persisted), [persisted])
  // The opening is never folded away: a move list that hides moves 1–18 behind a
  // "collapsed" rule cost a click on every game, and the Notes tab now does the job of
  // pointing at where the game got interesting.
  const collapsedThrough = null
  const flaggedCount = useMemo(
    () => moves.filter((move) => isFlagged(move.classification)).length,
    [moves],
  )
  const analysisSummary = useMemo(() => gameAnalysisSummary(moves), [moves])

  // Where `j` and `shift+J` land, as cursors rather than as plies: one ply short of the
  // flagged move, which puts the board in the position the mistake was made *from* — where
  // the engine lines and Maia's prediction are worth reading. Held here rather than
  // computed twice because the phone layout draws the same two jumps as buttons, and the
  // key and the button must be the same jump. Null is "none that way", which is what
  // disables the button.
  const nextFlagged = useMemo(() => {
    const ply = nextFlaggedPly(moves, cursor + 1)
    return ply === null ? null : ply - 1
  }, [moves, cursor])
  const previousFlagged = useMemo(() => {
    const ply = previousFlaggedPly(moves, cursor + 1)
    return ply === null ? null : ply - 1
  }, [moves, cursor])

  const boardIndex = Math.min(cursor + 1, line.positions.length - 1)
  const position = line.positions[Math.max(0, boardIndex)]
  const played = cursor >= 0 ? moves[cursor] : undefined
  const upcoming = moves[cursor + 1]

  const { score, win } = useMemo(() => evalAtCursor(moves, cursor), [moves, cursor])
  const lines = useMemo(
    () => engineLines(line, boardIndex, upcoming),
    [line, boardIndex, upcoming],
  )
  // The board's arrow is the engine's move *here*, which is the top stored line for this
  // position — not the move that happens next, and nothing at all where no run has looked.
  // A live search running on this position speaks over it; that is `boardEngineBest`,
  // derived below because the stream session is opened further down.
  const engineBest = lines[0]?.firstUci ?? null

  // --- the analysis board ---------------------------------------------------
  //
  // The same board, one branch off the game: `buildAnalysisLine` with no moves is just the
  // game position, and is built anyway because it also carries the legal destinations
  // chessground needs to accept the first drag.
  const analysis = useMemo(
    () => buildAnalysisLine(line, branch?.base ?? boardIndex, branch?.moves ?? [], branch?.cursor),
    [line, branch, boardIndex],
  )
  // The moves actually on the board, not the moves of the line: walked back to its head, the
  // board is on the game position again and the stored data speaks for it once more.
  const exploring = (analysis?.cursor ?? 0) > 0
  const boardPosition = exploring && analysis ? analysis.position : position
  const analysisPly = analysis?.ply ?? boardIndex

  // The board's click, once for the whole page: the phone layout and the desktop one are
  // both rendered from here, and both move the same cursor. The key is the position the
  // board stands on — a walked analysis line sounds like the game does, and a hovered engine
  // line, which scrubs the board without moving it, deliberately does not.
  useMoveSound(
    exploring && analysis ? `line:${analysis.base}:${analysis.cursor}` : `game:${cursor}`,
    exploring && analysis ? (analysis.sans[analysis.cursor - 1] ?? null) : (played?.san ?? null),
  )

  /*
   * The book for a board that has left the game line.
   *
   * The game ships its own book with it, keyed by ply, which covers stepping through the
   * game and costs no request — asking per ply while somebody holds an arrow key down is
   * the shape that took the server down once already. But the moment the reader plays a
   * move of their own, whether that is walking a book continuation or dragging a piece
   * somewhere nobody has ever been, the board stands on a position that payload cannot
   * describe. That is a deliberate act, one position at a time, so it is the one place a
   * request is the right answer — and react-query keys it by the position, so walking back
   * and forth over the same square asks once.
   */
  const exploredBook = usePositionBook(exploring ? (boardPosition?.fen ?? null) : null)
  /**
   * Where the hovered line is read from. An engine line starts at the board. An answer of
   * Retry mistakes starts at the question (`base`), so it is cut to what is still ahead of the
   * board, or, where the board is not on that line, read from the question itself.
   */
  const boardFen = boardPosition?.fen ?? null
  const previewFrom = useMemo(() => {
    const here = { fen: boardFen, ply: analysisPly, passed: 0, hover: preview }
    if (!preview || preview.base === undefined) return here
    const { base, ply, pv } = preview
    const walked =
      exploring && analysis?.base === base ? analysis.moves.slice(0, analysis.cursor) : []
    const passed = movesOnBoard(walked, pv, ply)
    if (passed === 0) return { ...here, fen: line.positions[base]?.fen ?? null, ply: base }
    const hover = { ...preview, ply: ply === null ? null : ply - passed, pv: pv.slice(passed) }
    return { ...here, passed, hover }
  }, [analysis, analysisPly, boardFen, exploring, line, preview])
  /**
   * What the hovered line draws: the transient position, its shapes, and where it stands.
   * The ply is only its numbering (caption, arrow badges), so it is counted the way the move
   * list counts — shifted by `line.offset` for a game set up from a position.
   */
  const previewView = useLinePreview(
    previewFrom.fen,
    previewFrom.hover,
    previewPrefs,
    previewFrom.ply + line.offset,
  )
  /** Arrows need the position they start from under them, where that is not on the board. */
  const previewBoard =
    previewView.fen ??
    (previewView.shapes.length > 0 && previewFrom.fen !== boardFen ? previewFrom.fen : null)

  /**
   * Hand the line the reader is walking to the session store, on the way out of it.
   *
   * Called from everything that abandons or replaces the branch — a step back past its
   * head, "Back to game", any seek, a click into another line, a drag that truncates it —
   * so that leaving a line is what keeps it, and nothing has to be pressed to say so.
   *
   * What is kept is the whole *replayed* line, `analysis.moves`, not the raw list it was
   * replayed from and not the part walked so far: the tail the reader never got to is still
   * theirs to come back to, and an illegal tail was never on the board to begin with.
   *
   * Not while a mistake is being retried: what is on the board then is a guess, or the reply
   * to one, and a move list that filled up with those would be a list of wrong answers.
   */
  const keepBranch = useCallback(() => {
    if (!branch || !analysis || asking) return
    keep(analysis.base, analysis.moves)
  }, [analysis, asking, branch, keep])

  /**
   * Leave the line for the game position it branched from — "Back to game", and Escape.
   *
   * One callback for both because they are one gesture: the button under the board and the
   * key are the same request, and the line goes to the kept list either way rather than
   * being thrown away for having been left.
   */
  const exitLine = useCallback(() => {
    keepBranch()
    setBranch(null)
  }, [keepBranch])

  // --- practice ---------------------------------------------------------------
  //
  // A practice game is the analysis line with a side that belongs to the reader
  // (`./practice`, `./usePractice`). The two callbacks below are the only ways the computer's
  // side touches the line, and both go through `setBranch` exactly as a drag does, so the move
  // list, the kept lines and Pin this line see a practice game as the line it is.
  //
  // The hook is handed the line only while there *is* a branch: "Back to game" leaves the
  // board on the position the practice began from, with the same base, and that must still
  // end the game.

  /** The computer's reply, played only if the board is still at the end of the line on `fen`. */
  const appendPracticeMove = useCallback(
    (fen: string, uci: string) => {
      if (!analysis || analysis.position.fen !== fen) return
      if (analysis.cursor !== analysis.moves.length) return
      setBranch({
        base: analysis.base,
        moves: [...analysis.moves, uci],
        cursor: analysis.moves.length + 1,
      })
    },
    [analysis],
  )
  /** A take-back: the line cut to `length`, with the board at its new end. */
  const truncatePractice = useCallback(
    (length: number) => {
      if (!analysis) return
      setHoverMove(null)
      setPreview(null)
      setBranch({ base: analysis.base, moves: analysis.moves.slice(0, length), cursor: length })
    },
    [analysis],
  )
  const practice = usePractice({
    analysis: branch ? analysis : null,
    start: analysis ? (line.boards[analysis.base] ?? null) : null,
    append: appendPracticeMove,
    truncate: truncatePractice,
  })
  const practiceGame = practice.game
  const { begin: startPractice, stop: stopPractice, toggleReveal } = practice
  /** Practising with the answers hidden — what the eval, the lines, Maia and the arrows obey. */
  const concealed = practiceGame !== null && !practiceGame.reveal
  /** What Hints means right now: practice's reveal, the round's own switch, or the reader's. */
  const shownHints = practiceGame ? practiceGame.reveal : retrying ? roundHints : hints
  /**
   * The engine panes are left out of the layout: ⇧E, a held-back game, a practice game, or a
   * round of Retry mistakes, whose strip takes their place and says what may be said.
   */
  const quiet = engineHidden || concealed || retrying
  const [practiceOpen, setPracticeOpen] = useState(false)
  const practiceOpponents = usePracticeOpponents({ enabled: practiceOpen })

  const seek = useCallback(
    (next: number) => {
      setCursor(Math.max(-1, Math.min(plyCount - 1, next)))
      // A hovered line belongs to the position it was read in: leaving that position drops
      // the preview, even where the pointer never left the row it was drawn from.
      setHoverMove(null)
      setPreview(null)
      // Any move of the game cursor — a key, the transport, a click in the move list — is a
      // request to be back on the game, so the analysis line goes with it. It goes to the
      // kept list rather than nowhere.
      keepBranch()
      setBranch(null)
    },
    [keepBranch, plyCount],
  )
  /** Selecting a move puts the board *after* it, which is what a move list click means. */
  const selectPly = useCallback((ply: number) => seek(ply), [seek])

  /**
   * Walk into a line from the position on the board — an engine PV, a Maia rollout, a row.
   *
   * The caller hands over the whole line, measured from the position the board is showing,
   * and which of its moves was clicked. What is kept is everything already walked (the
   * moves up to the cursor) followed by that line entire, with the cursor just after the
   * clicked move: the board lands where the click asked, and the rest of the line is still
   * there to step through.
   *
   * The head comes from `analysis`, the replayed line — not `branch.moves`, the raw list it
   * was replayed from. The two part company the moment a click lands on a move that is not
   * legal here (a stale panel, two clicks in one batch): `buildAnalysisLine` drops the
   * illegal tail, and appending behind that tail would wedge the board on a line no later
   * move can extend. Building on what was actually replayed heals it on the next click.
   */
  const playLine = useCallback(
    (ucis: string[], index: number) => {
      if (ucis.length === 0 || !analysis) return
      // The line standing here is being replaced by another; it stays in the move list.
      keepBranch()
      setHoverMove(null)
      setPreview(null)
      setBranch({
        base: analysis.base,
        moves: [...analysis.moves.slice(0, analysis.cursor), ...ucis],
        // Clamped against what replays in `buildAnalysisLine`, so a click on a move the
        // position rejects leaves the board where it stands.
        cursor: analysis.cursor + index + 1,
      })
    },
    [analysis, keepBranch],
  )

  /**
   * A book row under the pointer, shown on the board without being walked into.
   *
   * It goes through the page's one `preview` state, so hovering a book move and hovering an
   * engine line cannot both be drawn at once, and the board's own preview machinery
   * (`useLinePreview`) replays it from the position on the board. `book` is the row id the
   * two panels' ids are namespaced against (`run:1`, `live:1`).
   */
  const previewBookMove = useCallback((continuation: string[] | null) => {
    setPreview(
      continuation && continuation.length > 0
        ? { line: 'book', ply: continuation.length, pv: continuation }
        : null,
    )
  }, [])

  /**
   * One move forwards or back — the arrow keys and the wheel over the board.
   *
   * Inside a line that walks the line, forwards to its last move and back to its head; one
   * step further back leaves the line altogether, which puts the board on the game position
   * it branched from. Everywhere else it is a plain seek along the game.
   */
  const step = useCallback(
    (delta: number) => {
      if (!branch || !analysis) {
        seek(cursor + delta)
        return
      }
      const next = analysis.cursor + delta
      setHoverMove(null)
      setPreview(null)
      if (next < 0) {
        // Off the head of the line and back onto the game: the line stays in the table.
        keepBranch()
        setBranch(null)
      } else
        setBranch({
          base: analysis.base,
          moves: analysis.moves,
          cursor: Math.min(analysis.moves.length, next),
        })
    },
    [analysis, branch, cursor, keepBranch, seek],
  )

  /**
   * Every line of this session's reading, as the move list draws them: SAN, replayed against
   * *this* game, so a stored line can never disagree with the position it hangs off (one
   * that no longer replays at all simply drops out).
   *
   * The order is the order they were walked, and entering one does not change it. The line
   * the board is standing in is drawn in the slot of the kept entry it came out of — lit and
   * walkable, but exactly where it has always been — because a row that jumps to the front
   * of its anchor's stack the moment it is clicked is a table that will not hold still.
   * Only a line the store has never been handed is new enough to go last.
   */
  const walked = useMemo<WalkedLine | null>(
    () =>
      branch && analysis && analysis.sans.length > 0
        ? {
            base: analysis.base,
            moves: analysis.moves,
            sans: analysis.sans,
            cursor: analysis.cursor,
          }
        : null,
    [analysis, branch],
  )
  const rows = useMemo(
    () =>
      variationRows({
        line,
        persisted,
        kept: keptLines,
        // A guess is not a line anybody is reading: the strip names it, the table does not.
        walked: asking ? null : walked,
        notedByLine,
      }),
    [asking, keptLines, line, notedByLine, persisted, walked],
  )
  const variations = useMemo<MoveListVariation[]>(
    () =>
      rows.map((row) => ({
        id: row.keptId,
        lineId: row.lineId,
        base: row.base,
        moves: row.moves,
        sans: row.sans,
        cursor: row.cursor,
        pinnedThrough: row.pinnedThrough,
        noted: row.noted,
        // What the marked moves' notes say, for their tooltips. Only a pinned line has any:
        // a note on a line is what pins it.
        noteTexts: row.lineId !== null ? notedByLine.get(row.lineId) : undefined,
        symbols: row.lineId !== null ? symbolsByLine.get(row.lineId) : undefined,
      })),
    [notedByLine, rows, symbolsByLine],
  )
  /**
   * The row the board is standing in, which is the one a pin or a note would act on. A round
   * leaves rows out of the table, so there it is looked for among all of them: a note goes to
   * the line it was written on whether or not that line is drawn.
   */
  const walkedRow = useMemo(() => {
    const all = round ? variationRows({ line, persisted: allLines, kept, walked }) : rows
    return all.find((row) => row.cursor !== null) ?? null
  }, [allLines, kept, line, round, rows, walked])

  /**
   * Put the board after the `index`-th move of the line the reader is walking. The line as the
   * table draws it: where the walk is only the start of that row, its other moves are clicked
   * into as well.
   */
  const seekVariation = useCallback(
    (index: number) => {
      const row = rows.find((entry) => entry.cursor !== null)
      if (!row) return
      setHoverMove(null)
      setPreview(null)
      setBranch({ base: row.base, moves: row.moves, cursor: index + 1 })
    },
    [rows],
  )

  /**
   * Walk back into a line kept from earlier in the session: it becomes the active branch,
   * standing after its `index`-th move, and is walkable from there like a fresh one. As the
   * table draws it, again: the session's copy can be shorter than the pinned line it is on.
   *
   * A branch hangs off the game position after `base` plies, and that position is the one
   * the page derives from the game cursor — `boardIndex` is `cursor + 1`. So the game
   * cursor is put one ply short of the base: it is what makes `branch.base` and
   * `boardIndex` agree, and it is where stepping back out of the line will land.
   */
  const enterKeptVariation = useCallback(
    (id: number, index: number) => {
      const target = rows.find((row) => row.keptId === id)
      if (!target) return
      // Clicking into another line is leaving this one, which is what keeps it.
      keepBranch()
      setHoverMove(null)
      setPreview(null)
      setCursor(Math.max(-1, Math.min(plyCount - 1, target.base - 1)))
      setBranch({ base: target.base, moves: target.moves, cursor: index + 1 })
    },
    [keepBranch, plyCount, rows],
  )

  /**
   * The way back to this exact position, for whichever screen the reader leaves for — and
   * below it the Book tab's arrow, which opens that position in `/explorer`.
   *
   * `?fen=` roots the explorer's tree at a position whose move order it was never told,
   * which is precisely this case — the board may be three plies into a line nobody played.
   * The game comes along as router state rather than as a query parameter, the same way
   * `ModelGames` hands the explorer position to a game it opens: it is not part of which
   * position is being read, it is where the reader came from, and the explorer offers the
   * way back under its own board.
   *
   * THE WAY BACK IS BUILT, NOT COPIED. This page deliberately never rewrites its own URL as
   * the board moves, so `location.search` is where the reader *arrived* — by now often forty
   * plies behind them, and usually the start of the game. Handing that over would make "Back
   * to game" mean "back to the beginning". So the address is written from where the board
   * actually stands, in the vocabulary this page already reads on arrival: `?ply=` is a
   * half-move count, and a pinned line adds `&line=` with the ply counted inside it.
   *
   * A line nobody has pinned cannot be named in a URL at all, so it returns to the game
   * position the line hangs off — the position it would step back onto anyway.
   */
  const here = useMemo(() => {
    const back = new URLSearchParams()
    if (walkedRow?.lineId != null) {
      back.set('line', String(walkedRow.lineId))
      back.set('ply', String(analysisPly))
    } else {
      back.set('ply', String(exploring && analysis ? analysis.base : boardIndex))
    }
    return `${location.pathname}?${back.toString()}`
  }, [analysis, analysisPly, boardIndex, exploring, location.pathname, walkedRow])
  /**
   * What every way out of this game carries in router state — the explorer arrow here, and
   * the Notes tab's links to where a note was written — so the screen it lands on can offer
   * "← Back to game" to exactly this position. `label` is who played it, which another game
   * uses as its button: "Back to game" there already means leaving a variation.
   */
  const leaving = useMemo(
    () => ({
      from: here,
      label: detail ? `${detail.game.white ?? '?'} — ${detail.game.black ?? '?'}` : undefined,
    }),
    [detail, here],
  )
  const openInExplorer = useCallback(() => {
    const fen = boardPosition?.fen
    if (!fen) return
    navigate(`/explorer?fen=${encodeURIComponent(fen)}`, { state: leaving })
  }, [boardPosition, leaving, navigate])

  // --- pinned lines and notes -----------------------------------------------

  /**
   * Walk into a line the server holds, standing after `movesIn` of its moves.
   *
   * The same arithmetic as `enterKeptVariation`: a branch hangs off the game position after
   * `base` plies, and the page derives that position from `cursor + 1`, so the game cursor
   * goes one ply short of the base — which is also where stepping back out of the line
   * lands. The whole line is handed to the branch, not the part being entered, so the tail
   * is still there to step through — and so is what the session has walked past the pin.
   */
  const enterLine = useCallback(
    (lineId: number, movesIn: number) => {
      const target = allLines.find((entry) => entry.id === lineId)
      if (!target) return
      keepBranch()
      setHoverMove(null)
      setPreview(null)
      setCursor(Math.max(-1, Math.min(plyCount - 1, target.base_ply - 1)))
      const ucis = rows.find((row) => row.lineId === lineId)?.moves ?? target.moves
      setBranch({
        base: target.base_ply,
        moves: ucis,
        cursor: Math.max(0, Math.min(ucis.length, movesIn)),
      })
    },
    [allLines, keepBranch, plyCount, rows],
  )

  /**
   * Hand kept line `id` over to the server, which has just been sent `moves`: a second copy of
   * what it holds is no use. Only where that is all of the copy. A line pinned up to some move
   * goes on in the session, where its other moves stay to be walked until the page is loaded
   * again. A copy handed over may well be back the moment the reader steps out of the line,
   * which the fold absorbs.
   */
  const handOver = useCallback(
    (id: number | null, moves: readonly string[]) => {
      const copy = kept.find((entry) => entry.id === id)
      if (copy && isPrefix(copy.moves, moves)) drop(copy.id)
    },
    [drop, kept],
  )

  /**
   * Keep a line with the game, whole or only its first `length` moves — or extend a pin the
   * reading has grown past, which is the same call: the backend folds a line that continues a
   * kept one into that row.
   */
  const pinVariation = useCallback(
    (variation: MoveListVariation, length?: number) => {
      const moves = (variation.moves ?? []).slice(0, length)
      if (moves.length === 0 || gameId === null) return
      saveLine.mutate(
        { game_id: gameId, base_ply: variation.base, moves },
        {
          onSuccess: () => handOver(variation.id, moves),
          onError: ({ message }) => toast.error(t`Line not pinned: ${message}`),
        },
      )
    },
    [gameId, handOver, saveLine, t],
  )

  const unpinVariation = useCallback(
    (lineId: number) => gameId !== null && removeLine.mutate({ id: lineId, gameId }),
    [gameId, removeLine],
  )

  /** Retrying, the board stands on the question itself, with nothing tried on it. */
  const atQuestion = asking && !exploring && tried === null && boardIndex === mistake?.ply
  /**
   * Retrying, the note is about the move that was *played*, which is not on the board: while
   * the question stands, while a try or the reply to one is up, and on the question again once
   * the answer has been shown. Anywhere else the note is about what the board shows, as always.
   */
  const aboutPlayed =
    mistake !== null &&
    (exploring ? asking && analysis?.base === mistake.ply : boardIndex === mistake.ply)
  /**
   * What a new note would hang on: the position on the board, and off the game's own line
   * the walk up to it as a variation to pin. Derived rather than chosen — see `./notesModel` —
   * with the one exception of the Notes tab's *game* row (and `⇧N`), which makes it the
   * game entire.
   */
  const positionTarget = useMemo<NoteTarget>(() => {
    if (aboutPlayed && mistake) {
      const played = noteTarget({
        gameId: gameId ?? 0,
        moves: detail?.moves ?? [],
        boardIndex: mistake.ply + 1,
        fen: '',
        branch: null,
        notate,
      })
      // The board never stood there in this round; the server knows the position by its ply.
      return { ...played, fen: null }
    }
    return noteTarget({
      // Only ever read where a note can actually be written, which is a library game.
      gameId: gameId ?? 0,
      moves,
      boardIndex,
      fen: boardPosition.fen,
      notate,
      branch:
        analysis && analysis.cursor > 0
          ? {
              base: analysis.base,
              moves: analysis.moves,
              sans: analysis.sans,
              cursor: analysis.cursor,
            }
          : null,
    })
  }, [aboutPlayed, analysis, boardIndex, boardPosition, detail, gameId, mistake, moves, notate])
  const wholeGame = gameScopeAt !== null && gameScopeAt === targetKey(positionTarget)
  const target = useMemo(
    () =>
      wholeGame
        ? noteTarget({
            gameId: gameId ?? 0,
            moves,
            boardIndex,
            fen: boardPosition.fen,
            branch: null,
            wholeGame: true,
          })
        : positionTarget,
    [boardIndex, boardPosition, gameId, moves, positionTarget, wholeGame],
  )
  const setNoteScope = useCallback(
    (scope: 'position' | 'game') =>
      setGameScopeAt(scope === 'game' ? targetKey(positionTarget) : null),
    [positionTarget],
  )
  /**
   * Open the composer on the board (`N`) or on the game entire (`⇧N`, the *game* row). The
   * scope is set before the focus so the caret lands in a box already captioned for what it
   * is about — and `N` sets it too, because with no switch on the box, `N` is how somebody
   * who pointed it at the game gets back to the position without stepping the board.
   */
  const writePositionNote = useCallback(() => {
    setNoteScope('position')
    focusComposer()
  }, [focusComposer, setNoteScope])
  const writeGameNote = useCallback(() => {
    setNoteScope('game')
    focusComposer()
  }, [focusComposer, setNoteScope])

  /**
   * The mode's switch. It leaves the keyboard with the board, unlike `N`: going through a game
   * with the arrows and marking moves with 1 to 6 is what the mode is for. Off, the box forgets
   * that it was pointed at the game, or the board would hide this position's drawing.
   */
  const toggleAnnotating = useCallback(() => {
    setAnnotating((on) => !on)
    setNoteScope('position')
    if (oneStrip) setSingleTab('notes')
  }, [oneStrip, setNoteScope])

  /**
   * The pinned line a note here belongs to. Usually the row the board is walking; where that
   * one is not pinned, a line that starts with the same moves up to here, since a note would be
   * pinned to that one. Pinned up to its noted move, a line is easily walked on in another
   * direction, and the note on the moves they share must be found from there too.
   */
  const noteLineId = useMemo(() => {
    const at = target.line
    const shared = at
      ? allLines.find((entry) => entry.base_ply === at.base_ply && isPrefix(at.moves, entry.moves))
      : undefined
    return walkedRow?.lineId ?? shared?.id ?? null
  }, [allLines, target, walkedRow])
  /**
   * The note already hanging where the composer is pointed, which it rewrites rather than
   * laying a second one beside. Only this game's own: a note that came here because some
   * other game reached the same position belongs to that game (`./notesModel`).
   */
  const editedNote = useMemo(
    () =>
      noteAtTarget({
        target,
        notes: allNotes,
        lines: allLines,
        lineId: noteLineId,
        preferId: preferredNote,
      }),
    [allLines, allNotes, noteLineId, preferredNote, target],
  )
  /**
   * There is a note here and a round is holding it back. The composer steps aside for a line
   * that says so: drawn empty it would claim there is none, and what was typed into it would
   * be saved as a second note on the same position.
   *
   * Never where something written just now is still on its way: the note can be back over
   * `/events` before the save has said which one it is (`written`), and the box would be taken
   * from under the reader's hands.
   */
  const noteHeld = writer.holds(target)
  const noteHeldBack = useMemo(
    () =>
      round !== null &&
      editedNote === null &&
      !noteHeld &&
      noteAtTarget({
        target,
        notes: everyNote,
        lines: allLines,
        lineId: noteLineId,
      }) !== null,
    [allLines, editedNote, everyNote, noteHeld, noteLineId, round, target],
  )
  const noteView = writer.view(target, editedNote)

  /** Change the note the box is on, or start it. One write for a sign, a sentence or an arrow. */
  const writeNote = useCallback(
    (patch: NotePatch) => {
      if (gameId === null) return
      writer.write(target, editedNote, patch, (saved) => {
        if (round && target.kind === 'game') setWrittenOnGame((ids) => [...ids, saved.id])
        // Only while its question is still up; a save on the way out of one comes too late.
        if (question !== null) {
          setWritten((current) =>
            current.question === question
              ? { question, ids: [...current.ids, saved.id] }
              : current,
          )
        }
        // The note has just pinned the line, as far as its move.
        if (target.line) handOver(walkedRow?.keptId ?? null, target.line.moves)
      })
    },
    [editedNote, gameId, handOver, question, round, target, walkedRow, writer],
  )
  const forgetNote = useCallback(
    () => writer.clear(target, editedNote),
    [editedNote, target, writer],
  )
  const { whenKnown } = symbolKeeping
  const toggleMark = useCallback(
    (sign: string) =>
      whenKnown(() => writeNote((current) => ({ symbols: toggleSymbol(current.symbols, sign) }))),
    [whenKnown, writeNote],
  )

  /** Whether the note box is there: by the mode, and in a round by the round's own switch. */
  const noteBox =
    !readOnly && (round === null ? mobile || annotating : writingRound && round.at !== null)
  /**
   * `V`, `T` and `B` bring their tab up, out of a folded pane too, and pressed again while it is
   * in sight fold the pane away. In a narrow column the note box has the graph's place, and a
   * pane nobody sees is not folded by a key.
   */
  const graphInSight = foldable && !fold.graph && !(single === 'rows' && noteBox)
  const graphKey = (tab: GraphTab) => {
    if (oneStrip) {
      setGraphTab(tab)
      return setSingleTab('eval')
    }
    const open = times.length === 0 ? 'eval' : graphTab
    setPaneCollapsed('evalGraph', graphInSight && open === tab)
    setGraphTab(tab)
  }
  const bookKey = () => {
    if (single) return setSingleTab('book')
    setPaneCollapsed('notes', !fold.notes && notesTab === 'book')
    setNotesTab('book')
  }
  /** Brings a half of the engine band in sight, out of its fold and from behind other tabs. */
  const showEngineTab = (tab: EngineTab) => {
    setEngineTab(tab)
    if (oneStrip) setSingleTab('engine')
    else setPaneCollapsed('engine', false)
  }
  const maiaInSight =
    mobile ||
    (!fold.engine &&
      (single === null || engineTab === 'maia') &&
      (!oneStrip || singleTab === 'engine'))
  /** `L` switches the levels where they can be seen, and otherwise brings them up. */
  const compareKey = () => {
    if (maiaInSight) return setMaiaCompare(!compare)
    showEngineTab('maia')
    setMaiaCompare(true)
  }
  /** Whether a note can be asked for here, which opens the box where it is not up yet. */
  const canNote =noteBox || (!readOnly && round === null)
  /** The note is about the board as it stands, so its drawing belongs on it. */
  const noteAboutBoard =
    canNote && !noteHeldBack && !aboutPlayed && !practiceGame && target.kind !== 'game'
  const notePlace = targetPlace(target)
  /**
   * Where the touch switch for drawing was turned on. It ends with the move it was for, and on
   * the phone with the tab its switch is on: a board that draws with no switch in sight is one
   * whose pieces have stopped moving.
   */
  const [drawingAt, setDrawingAt] = useState<string | null>(null)
  const boxInSight =
    noteBox &&
    (!mobile || mobileTab === (round ? 'retry' : 'notes')) &&
    (!oneStrip || singleTab === 'notes')
  const shownPlace = boxInSight && !noteHeldBack ? notePlace : null
  useEffect(() => {
    boxPlace.current = shownPlace
    return () => {
      boxPlace.current = null
    }
  }, [shownPlace])
  /** What is drawn now goes to the note. Only with the box in sight, or it is written unseen. */
  const noteOnBoard = boxInSight && noteAboutBoard
  if (drawingAt !== null && (drawingAt !== notePlace || !boxInSight)) setDrawingAt(null)

  // What this page wrote stands in for the payload until the payload has been read again.
  const notesLoading = library.isFetching || gameLines.isFetching
  useEffect(() => {
    if (!notesLoading) writer.caughtUp()
  }, [notesLoading, writer])

  // --- arriving from somewhere else ----------------------------------------
  //
  // `/games/{id}?ply=12` opens on the position after twelve half-moves, and `&line=3` opens
  // inside pinned line 3 (with `ply` then naming a position *in* the line, `base_ply + k`,
  // which is the same count a note carries). It is how the Notes page and the command
  // palette hand a position over, so the two must agree about what a `ply` is: everywhere
  // notes are concerned it is a half-move **count**, and the board's cursor is one less.
  //
  // `&note=12` names the note itself, which is what a copied link to one ends in (note
  // sharing): the composer stands on that note where the position carries two, and on the
  // game entire where the note names no position. See the second effect below.
  //
  // Read once, applied once — a link is where the reader arrived, not a leash. Everything
  // they do afterwards moves the board freely, and the URL is deliberately not rewritten to
  // follow: this page has no business owning the address bar mid-review.
  const [params] = useSearchParams()
  // A game reached from the reference explorer — a model game just added to the library —
  // carries the explorer position it came from in router state (`ModelGames` puts it
  // there), and the titlebar offers the way back. Nothing else sets that state, and a
  // stale or hand-made one that is not an explorer URL is ignored rather than trusted.
  const cameFrom = (location.state as { from?: unknown } | null)?.from
  const backToExplorer =
    typeof cameFrom === 'string' && cameFrom.startsWith('/explorer') ? cameFrom : null
  // The same for a game reached from another game — the Notes tab's link to where a note
  // was written. The address is the position the reader left (`here` over there), so the
  // way back lands on it rather than on that game's first move.
  const backToGame =
    typeof cameFrom === 'string' && cameFrom.startsWith('/games/') ? cameFrom : null
  const cameFromLabel = (location.state as { label?: unknown } | null)?.label
  const backToGameLabel = typeof cameFromLabel === 'string' ? cameFromLabel : null
  // What this game rarely needs, for the control row's ⋯ — its collections, the way back to
  // the explorer, the tree behind a correspondence game — and the dialogs they open.
  const studioMenu = useStudioMenu(from, backToExplorer, detail?.game.collections)
  const [requested] = useState(() => ({
    ply: intParam(params.get('ply')),
    line: intParam(params.get('line')),
    note: intParam(params.get('note')),
  }))
  const arrived = useRef(false)
  /** The note the link named, from the board having landed until the note is found or given up. */
  const [linkedNote, setLinkedNote] = useState<number | null>(null)
  useEffect(() => {
    if (arrived.current || !detail) return
    const { ply, line: lineId, note } = requested
    // The board was moved while the lines were still on their way: the reader is reading, and
    // a link that has only now become possible to follow must not pull them off it.
    if (cursor !== -1 || branch !== null) {
      arrived.current = true
      return
    }
    // A line deep-link cannot be honoured before the lines are in; a bare ply can.
    if (lineId !== null && gameLines.isPending) return
    arrived.current = true
    // Set with the board below, so the next render has both: the board where the link put
    // it, and the note still to be found.
    setLinkedNote(note)
    if (ply === null && lineId === null) return

    const target = lineId === null ? undefined : persisted.find((entry) => entry.id === lineId)
    if (target) {
      setCursor(Math.max(-1, Math.min(plyCount - 1, target.base_ply - 1)))
      setBranch({
        base: target.base_ply,
        moves: target.moves,
        // No ply with the line means "the whole line"; a ply names a position inside it.
        cursor:
          ply === null
            ? target.moves.length
            : Math.max(0, Math.min(target.moves.length, ply - target.base_ply)),
      })
      return
    }
    // A line that is no longer pinned still leaves a position worth opening on.
    if (ply !== null) setCursor(Math.max(-1, Math.min(plyCount - 1, ply - 1)))
  }, [branch, cursor, detail, gameLines.isPending, persisted, plyCount, requested])

  /**
   * The note a link named, once the board stands where the link put it.
   *
   * A second effect because of the game scope: it is held against the position on the board
   * (`gameScopeAt`), so set together with the arrival's own seek it would belong to the
   * position being left and be undone by the seek. By this effect the board has landed.
   *
   * The note need not be there yet — a game drawn from the cache is refetched, and a note on
   * a variation comes with the lines — so it is waited for while either is on its way. The
   * wait ends the moment the reader moves the board or is in the composer: from then on the
   * box is theirs. A note that is in neither answer does not exist, and one that is here only
   * because this game reached its position belongs to another game; both are ignored.
   *
   * It is shown and not opened: the composer gets no focus, which on a phone would bring up
   * the keyboard over the board somebody has just been sent. But a phone keeps its notes
   * behind a tab, so the tab is turned to them unless the reader has already picked another.
   */
  const landed = useRef<string | null>(null)
  useEffect(() => {
    if (linkedNote === null) return
    const at = targetKey(positionTarget)
    landed.current ??= at
    const writing = document
      .getElementById(COMPOSER_TEXT_ID)
      ?.closest('[data-testid="note-composer"]')
      ?.contains(document.activeElement)
    if (landed.current !== at || writing) {
      setLinkedNote(null)
      return
    }
    const note = allNotes.find((entry) => entry.id === linkedNote && entry.scope !== 'position')
    if (!note) {
      if (!notesLoading) setLinkedNote(null)
      return
    }
    setLinkedNote(null)
    // The box is what tells two notes on one position apart, so a link to one opens it.
    setAnnotating(true)
    setPreferredNote(note.id)
    if (noteAnchor(note, persisted).kind === 'loose') setNoteScope('game')
    if (mobile) setMobileTab((tab) => (tab === 'moves' ? 'notes' : tab))
    if (oneStrip) setSingleTab('notes')
  }, [allNotes, linkedNote, mobile, notesLoading, oneStrip, persisted, positionTarget, setNoteScope])

  /**
   * A note in the Notes tab is a bookmark: jump to its ply, or into the line it pinned —
   * and open it, which is what picking a note out of a list means. A note that came in on a
   * position this game merely reached belongs to another game and is only a jump. A note on
   * the game entire has nowhere to jump; it points the composer at the game and opens there.
   */
  const selectNote = useCallback(
    (row: NoteRow) => {
      if (row.note.scope === 'position') {
        if (row.anchor.kind === 'mainline') seek(row.anchor.count - 1)
        return
      }
      setPreferredNote(row.note.id)
      focusComposer()
      if (row.anchor.kind === 'loose') {
        setNoteScope('game')
        return
      }
      setNoteScope('position')
      if (row.anchor.kind === 'line') {
        if (row.anchor.index === 0) {
          seek(row.anchor.base - 1)
          return
        }
        enterLine(row.anchor.lineId, row.anchor.index)
        return
      }
      if (row.anchor.kind === 'mainline') seek(row.anchor.count - 1)
    },
    [enterLine, focusComposer, seek, setNoteScope],
  )

  // --- Maia -----------------------------------------------------------------
  //
  // The configured levels drive everything: the batch pass stores a policy per level, and
  // the live endpoint is asked at all of them in one call, so the panel can switch level or
  // compare them without a round trip and the two halves of the card never speak for two
  // different humans. Runs stored before a level was configured are keyed by whatever they
  // were computed at, which is what `preferredLevel` falls back to; the reader's own pick
  // (`maiaPreferences`) wins over both, resolved against what this position actually has.
  const { maia: maiaEnabled } = useFeatures()
  const elos = useMaiaElos()
  const targetElo = elos?.[0] ?? null
  const pick = useMaiaEloPick()
  const compare = useMaiaCompare()
  const storedLevels = useMemo(() => maiaLevels(upcoming?.maia), [upcoming])
  const stored = useMemo(
    () => maiaLevelFor(storedLevels, pick, detail?.game.rating, targetElo),
    [storedLevels, pick, detail, targetElo],
  )
  // Positions on the game line are stored data, instant and free; only an analysis position
  // is worth a query.
  const live = useLiveMaia(
    LIVE_MAIA && exploring ? boardPosition.fen : null,
    elos,
    // Off the game line there is no game rating to fall back on, so the pick falls back to
    // the deployment's first level rather than to the middle of what came back.
    pick ?? targetElo,
  )
  const maia = !maiaEnabled ? null : exploring ? (live.view?.level ?? null) : stored
  /**
   * Whether the human column has anything to say here at all: stored data on the game line,
   * and off it only where the live query is switched on (`LIVE_MAIA`) and the deployment has
   * a Maia to ask. Otherwise the pane keeps its place and its header and stays quiet.
   */
  const humanColumn = exploring ? LIVE_MAIA && !live.unavailable : true
  const human = useMemo(
    () => humanMoves(maia, exploring ? [] : lines, exploring ? undefined : upcoming),
    [maia, exploring, lines, upcoming],
  )
  // The levels on offer, and the comparison across them, are the same derivation whether
  // the position is stored or live — only where the levels came from differs.
  const maiaLevelsHere = useMemo(
    () => (exploring ? live.views.map((view) => view.level) : storedLevels),
    [exploring, live.views, storedLevels],
  )
  const levelOptions = useMemo(() => maiaLevelOptions(maiaLevelsHere, elos), [maiaLevelsHere, elos])
  const comparison = useMemo(
    () =>
      maiaComparison(
        maiaLevelsHere,
        exploring ? [] : lines,
        exploring ? undefined : upcoming,
      ),
    [maiaLevelsHere, exploring, lines, upcoming],
  )

  /**
   * What the engine would have played for the move the board is on, where that was a mistake,
   * for the table to draw under it.
   *
   * It is about the move at the cursor and never about the *upcoming* one: `j` lands one ply
   * short of a mistake so that the reader can look for the better move there, and naming it
   * would take that away. In a line it is about the move the line replaces, which is what the
   * line is drawn under. Not in a round of Retry mistakes or a practice game, where it may be
   * the answer.
   */
  const free = round === null && practiceGame === null
  const judged = useMemo(() => {
    if (!free) return undefined
    if (!exploring || !analysis) return played
    const shared = sharedMoves((ply) => moves[ply]?.san, analysis.base, analysis.sans)
    return moves[analysis.base + Math.min(shared, analysis.cursor - 1)]
  }, [analysis, exploring, free, moves, played])
  const better = useMemo<BetterLine | null>(() => {
    const uci = judged?.best_move_uci
    if (!judged || !uci || !isFlagged(judged.classification)) return null
    const found = engineLines(line, judged.ply, judged, BETTER_LINE_PLIES).find(
      (row) => row.firstUci !== null && sameMove(row.firstUci, uci),
    )
    const sans = found?.sans ?? sanVariation(line, judged.ply, [uci], 1)
    if (sans.length === 0) return null
    return {
      ply: judged.ply,
      sans,
      moves: found?.pv ?? [uci],
      score: scoreBefore(judged),
    }
  }, [judged, line])
  /**
   * The clock or the evaluation beside each move. Only the clock where the engine has nothing to
   * say or may not say it: hidden, not analysed, or a round or a practice game being played.
   */
  const pickedFigure = moveFigure.use()
  const hasEvals = useMemo(
    () => free && moves.some((move) => whiteScoreAfter(move) !== null),
    [free, moves],
  )
  const figure = hasEvals ? pickedFigure : 'clock'
  /** Into the better line, from the position before the move, as with any line of the table. */
  const playBetter = useCallback(
    (index: number) => {
      if (!better) return
      keepBranch()
      setHoverMove(null)
      setPreview(null)
      setCursor(better.ply - 1)
      setBranch({ base: better.ply, moves: better.moves, cursor: index + 1 })
    },
    [better, keepBranch],
  )

  // --- removing moves of a variation -------------------------------------------
  //
  // From the menu on a line's move (`VariationMenu`). A line can be in three places at once, on
  // the server, in the session store and on the board, and the move list draws the longest of
  // them, so moves are gone only once they are gone from all three. The server goes first: it
  // is the one that can refuse, and then nothing has changed.

  /** What the board is doing by the time the server has answered. */
  const onBoard = useRef({ analysis, branch, free })
  useEffect(() => {
    onBoard.current = { analysis, branch, free }
  })
  /** Cut this browser's copies of a line to its first `length` moves; `0` is all of it. */
  const cutWalk = useCallback(
    ({ base, moves: ucis = [], cursor: at }: MoveListVariation, length: number) => {
      shorten(base, ucis, length)
      const now = onBoard.current
      if (!now.branch || !now.analysis || !now.free || now.analysis.base !== base) return
      const { moves: walking, cursor: standing } = now.analysis
      // On the board is this line, or, where its row was the lit one, the start of it. The start
      // of it can also be that of a line beside it, whose row is then the lit one.
      const here = isPrefix(ucis, walking) || (at !== null && isPrefix(walking, ucis))
      if (!here || walking.length <= length) return
      setHoverMove(null)
      setPreview(null)
      setBranch(
        length === 0
          ? null
          : { base, moves: walking.slice(0, length), cursor: Math.min(standing, length) },
      )
    },
    [shorten],
  )
  const removeMoves = useCallback(
    async (variation: MoveListVariation, length: number) => {
      const { lineId = null, pinnedThrough = 0 } = variation
      try {
        if (lineId !== null && gameId !== null && pinnedThrough > length) {
          await (length === 0
            ? deletePinned({ id: lineId, gameId })
            : shortenPinned({ id: lineId, length }))
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        toast.error(t`Moves not removed: ${message}`)
        return
      }
      cutWalk(variation, length)
    },
    [cutWalk, deletePinned, gameId, shortenPinned, t],
  )
  /** The removal waiting to be confirmed, because something is written on what would go. */
  const [removing, setRemoving] = useState<{
    variation: MoveListVariation
    length: number
  } | null>(null)
  const askToRemove = useCallback(
    (variation: MoveListVariation, length: number) => {
      // Every note on a move is counted here, be it words, symbols or arrows.
      if (variation.noted?.some((index) => index >= length)) setRemoving({ variation, length })
      else void removeMoves(variation, length)
    },
    [removeMoves],
  )

  const finishedRuns = useMemo(() => detail?.runs ?? [], [detail])
  // Untouched by ⇧E, on both sides of the screen: which run has looked at this game, how
  // deep it went and when, is what the app has *done* rather than what it found. Hiding it
  // would tell a reader their analysis had gone missing, and hiding the Analyse game… button
  // with it would take away the run they are about to ask for to check themselves.
  // `bestRun` drops `maia_only` rows on its own, so a Maia fill never lights the button.
  const best = useMemo(() => bestRun(finishedRuns), [finishedRuns])
  const engineRun = useMemo(() => runFor(finishedRuns, upcoming), [finishedRuns, upcoming])

  // The bare game, which is all there is of a model game (`./pgn`).
  const plainPgn = useMemo(
    () => (detail ? buildPgn(detail.game, gameMoves) : undefined),
    [detail, gameMoves],
  )
  /**
   * What Copy PGN copies: of a library game, everything written on it. After whatever is still
   * being saved, since the press on the button is also what takes the focus out of the note.
   */
  const pgn = useMemo(
    () =>
      gameId === null || !plainPgn
        ? plainPgn
        : () => writer.idle().then(() => getGamePgn(gameId)),
    [gameId, plainPgn, writer],
  )
  const pgnKey = usePgnKey(pgn)
  /** For pasting the game where the notes are nobody's business. No row where it has none. */
  const annotated = allLines.length > 0 || everyNote.some((note) => note.scope !== 'position')
  const copyPlain =
    gameId !== null && plainPgn && annotated
      ? [
          {
            id: 'copy-plain-pgn',
            label: <Trans>Copy PGN without notes</Trans>,
            onSelect: () =>
              void copyText(plainPgn).then((copied) =>
                copied
                  ? toast.success(t`PGN copied without notes`)
                  : toast.error(t`No clipboard to copy to`),
              ),
          },
        ]
      : []

  /**
   * The game on the Board, where a side line can have side lines of its own: at the move that
   * is on this one, with every line of the move list. Not while the page is holding something
   * back, since the Board would show it.
   */
  const toBoard =
    detail && !practiceGame && !retrying
      ? [
          {
            id: 'open-on-board',
            label: <Trans>Open on Board</Trans>,
            onSelect: () =>
              openOnBoard({
                ...(gameId === null ? { pgn: plainPgn } : { game_id: gameId }),
                ply: exploring && analysis ? analysis.base : boardIndex,
                moves: exploring && analysis ? analysis.moves.slice(0, analysis.cursor) : [],
                lines: rows.map((row) => ({ base_ply: row.base, moves: row.moves })),
              }),
          },
        ]
      : []

  const orientation: Side = useMemo(() => {
    const owner = detail?.game.color === 'black' ? 'black' : 'white'
    return flipped ? (owner === 'white' ? 'black' : 'white') : owner
  }, [detail, flipped])

  // The live search on the position the board is showing. Nothing is opened until the
  // reader asks for it, and scrubbing the move list PATCHes the one session rather than
  // opening one per ply.
  const stream = useStreamSession({
    surface: 'game',
    fen: boardPosition?.fen ?? null,
    gameId,
    ply: analysisPly,
  })

  // Hiding the engine closes the live search as well as its panel. Leaving it running out
  // of sight would keep an engine busy for a reader who has just said they do not want to
  // be told, and its answer would still reach the board through `boardEngineBest`.
  const setStreamEnabled = stream.setEnabled
  useEffect(() => {
    if (engineHidden) setStreamEnabled(false)
  }, [engineHidden, setStreamEnabled])

  /**
   * Show or hide the engine during a practice game — the strip's button, Hints and `H`.
   *
   * Showing it switches the live search on. A practice game is played off every stored run,
   * so the stored lines have nothing to say about the position on the board and "show the
   * engine" would otherwise reveal an empty pane. Hiding it switches the search off again,
   * since a running search is the answer practice is holding back.
   */
  const revealPractice = useCallback(() => {
    if (!practiceGame) return
    const showing = !practiceGame.reveal
    toggleReveal()
    setStreamEnabled(showing && !!boardPosition?.fen && !engineHidden)
  }, [boardPosition, engineHidden, practiceGame, setStreamEnabled, toggleReveal])
  /**
   * What the last search said, or nothing at all while the engine is hidden. The session is
   * closed above, but a session that has been closed still remembers its final snapshot —
   * and that snapshot is what feeds the board's arrow, the eval bar and Space. Read through this
   * rather than off `stream` directly, so there is one place the mode is applied and not
   * three that have to agree.
   *
   * Nothing during a round of Retry mistakes either: a search running then is judging a move,
   * and what it thinks reaches the reader as a verdict on the strip or not at all.
   */
  const snapshot = engineHidden || retrying ? null : stream.snapshot

  /**
   * Every line on offer for the position the board is standing on, best first, in UCI.
   *
   * One list, because three different gestures ask the same question — Space plays the first of
   * them, a drag is checked against all of them, and the arrow points along the first — and
   * they must not disagree about who is speaking for this position. The live search wins
   * while one is running on exactly this FEN; short of that the stored run's lines speak,
   * and only on the game line, since that is the only position it ever looked at.
   */
  const boardPvs = useMemo(() => {
    const fen = boardPosition?.fen ?? null
    if (snapshot && fen && snapshot.fen === fen) {
      return [...snapshot.lines].sort((a, b) => a.multipv - b.multipv).map((row) => row.pv)
    }
    return exploring ? [] : lines.map((row) => row.pv).filter((pv) => pv.length > 0)
  }, [boardPosition, exploring, lines, snapshot])

  /**
   * The run's own lines, re-read from a board that has walked into one of them.
   *
   * Walking an engine's PV used to empty the whole box: the moment the board left the game
   * line the stored rows stopped applying, so clicking the engine's recommendation — the
   * one move on the board the engine has an opinion about — was the gesture that took the
   * evaluation, the arrow and the variation away at once, leaving the line visible in the
   * move table and nowhere else.
   *
   * But a PV *is* the engine's claim about where the line goes and what it is worth, and it
   * does not stop being that claim because the board has walked two plies into it. So while
   * the moves played from the branch's root are a prefix of one of the run's lines, the box
   * keeps that line and shortens it: the same eval, the same variation, minus the moves now
   * behind the board. Standing a move deeper shows a move less, and stepping back up the
   * line puts it back.
   *
   * A prefix, not an equality: a move that leaves every line drops the match, and the box
   * empties as it always did — the run never looked at where the reader has gone.
   *
   * `cachedReplay` does the SAN, because these moves are being read from a position the
   * game does not contain; `engineLines` can only speak for a ply of the game itself.
   */
  const alongLine = useMemo(() => {
    if (!exploring || !analysis || analysis.base !== boardIndex) return null
    const fen = boardPosition?.fen
    if (!fen) return null
    const walked = analysis.moves.slice(0, analysis.cursor)
    const matches = lines.filter(
      (row) =>
        row.pv.length >= walked.length &&
        walked.every((uci, index) => sameMove(uci, row.pv[index]!)),
    )
    const first = matches[0]
    if (!first) return null
    const rows = matches.map((row) => {
      const rest = row.pv.slice(walked.length)
      const replay = rest.length > 0 ? cachedReplay(fen, rest) : null
      const sans = replay?.moves.map((move) => move.san) ?? []
      return {
        multipv: row.multipv,
        score: row.score,
        text: sans.length > 0 ? formatVariation(analysisPly, sans, line.offset) : '',
        sans,
        // Truncated to what actually replayed, so a click on the last SAN can never play a
        // move that is not there — `engineLines` holds itself to the same rule.
        pv: rest.slice(0, sans.length),
        firstUci: rest[0] ?? null,
        // Neither is true of a continuation: nothing here was "played", and the verdict on
        // the move that was belongs to the game line this branch left.
        played: false,
        classification: null,
      } satisfies EngineLineView
    })
    return { rows, score: first.score, next: first.pv[walked.length] ?? null }
  }, [analysis, analysisPly, boardIndex, boardPosition, exploring, line.offset, lines])

  /**
   * What the board actually points at: the live search's top move while one is running on
   * the position on the board, the next move of the line being walked while the board is
   * inside one, and the stored run's otherwise.
   *
   * `liveBest` drops a snapshot whose FEN is not this position — the reader scrubs faster
   * than the search reopens, and a stale arrow from two plies back is worse than no live
   * arrow at all.
   *
   * The stored-run box (`MaiaPanel`) is deliberately not told any of this. It is that run's
   * own box and its header reports whose numbers those are.
   */
  const boardEngineBest =
    liveBest(snapshot, boardPosition?.fen ?? null) ??
    (exploring ? (alongLine?.next ?? null) : engineBest)

  /**
   * What the eval bar and the score chip actually describe: the same rule as
   * `boardEngineBest`, because they are the same claim — a number about the position on the
   * board, not about the game. The live search wins while one is running on that exact
   * position; then the line being walked, where the board is inside one (`alongLine`);
   * then `score`/`win`, the game's own stored evals, which are only true of the game line.
   * Off all three the readouts empty rather than keep showing the game position's number
   * under a board that has left it — a stale claim is worse than an empty one.
   */
  const boardLiveScore = liveScore(snapshot, boardPosition?.fen ?? null)
  const boardScore = boardLiveScore ?? (exploring ? (alongLine?.score ?? null) : score)
  const boardWin = boardLiveScore
    ? whiteWinPercent(boardLiveScore)
    : exploring
      ? alongLine
        ? whiteWinPercent(alongLine.score)
        : null
      : win
  /** Whether that number is the line's rather than this position's own — the chip says so. */
  const scoreAlongLine = boardLiveScore === null && exploring && alongLine !== null
  /**
   * The bar is between answers rather than looking at a position nobody has evaluated.
   *
   * A search does not follow the board instantly: the position change is PATCHed after the
   * keyboard settles and the engine then needs a moment to say anything, so every step onto
   * a fresh position left `boardWin` null for a few frames and the bar fell to dead level
   * and climbed back — a swing to "equal" that no engine ever claimed. While a session is
   * opening or running, that gap is a wait and the bar holds instead (`EvalBar`); with the
   * search off it is not, and an empty bar is the honest drawing.
   */
  const evalPending =
    boardWin === null && (stream.phase === 'opening' || stream.phase === 'running')

  /**
   * Walk the engine's own move here onto the board — Space.
   *
   * The same call a click on a line's first move makes (`playLine`), and the same order of
   * who speaks that the arrow keeps (`boardEngineBest`), so the key never plays something
   * other than what the board points at: a live search on exactly this position, then the
   * stored line the board is walking (`alongLine`), then the stored run on the game line.
   *
   * Pressed again and again it has to keep going. Inside a line the stored run is silent
   * past its own PV, and the live search needs a moment to answer each new position, so
   * with nobody speaking yet the key walks on along the line already on the board — which
   * is the engine's line it came in by. Only with nothing ahead either does it do nothing.
   */
  const playEngineBest = useCallback(() => {
    const pv = boardPvs[0] ?? alongLine?.rows[0]?.pv
    if (pv && pv.length > 0) {
      playLine(pv, 0)
      return
    }
    if (analysis && exploring && analysis.cursor < analysis.moves.length) step(1)
  }, [alongLine, analysis, boardPvs, exploring, playLine, step])

  useRetryJudge({
    retry,
    thresholds,
    onBoard:
      analysis !== null &&
      analysis.base === mistake?.ply &&
      analysis.cursor === 1 &&
      analysis.moves[0] === tried?.uci,
    stream,
  })

  /**
   * A move dragged on the board.
   *
   * A drag that plays a move an engine line offers here IS entering that line, and is
   * treated as one — the same call clicking the line's first move makes, so the rest of the
   * PV comes with it and the evaluation follows the board (`alongLine`). Playing the
   * engine's move by hand and clicking it in the panel are the same intention, and they used
   * to have opposite consequences: the click walked into the line, the drag started a bare
   * one-move branch that nothing had an opinion about, so the eval, the arrow and the rest of
   * the variation all went out at once.
   *
   * Anything else is a line of the reader's own: the walk is truncated at the cursor and
   * continues from the move dragged. The tail that is dropped is not lost with it — the line
   * as it stood goes to the kept list, like every other way of leaving one.
   *
   * It lives down here, away from the other line-walking callbacks, because it needs the
   * live search: which lines are on offer is `boardPvs`, and the session is opened above.
   */
  const playMove = useCallback(
    (orig: string, dest: string, promotion?: TypedMove['move']['promotion']) => {
      if (!analysis) return
      // Retrying a mistake, a move is an answer: it goes on the board and up for judgement.
      // What the game's run already knows of it, and a mate, need no engine; for anything else
      // the live search is switched on here, in the same gesture as the move, so the judge
      // never sees a pending move with a search that has not been asked (`useRetryJudge`).
      if (asking) {
        const uci = atQuestion ? withBoardMove(analysis, orig, dest, promotion)?.at(-1) : null
        if (!uci || !mistake) return
        const after = analysis.board.clone()
        const parsed = readUci(after, uci)
        if (parsed) after.play(parsed)
        const end = parsed ? terminalScore(after) : null
        const known =
          storedVerdict(mistake, uci, thresholds) ??
          (end
            ? scoredVerdict(mistake, uci, { cp: end.foldedCp, mate: end.mateIn }, [], thresholds)
            : null)
        setHoverMove(null)
        setPreview(null)
        setBranch({ base: analysis.base, moves: [uci], cursor: 1 })
        attemptMove({ uci, known })
        if (!known) setStreamEnabled(true)
        return
      }
      // Practising, a move is the reader's own and nothing else: only on their side's turn,
      // and never snapped onto an engine line, which would play the engine's continuation
      // for them. Played from a position stepped back to, it cuts the line there and the
      // game goes on from it — the cut line is kept, as any other.
      if (practiceGame) {
        if (analysis.board.turn !== practiceGame.side) return
        const played = withBoardMove(analysis, orig, dest, promotion)
        if (!played) return
        if (analysis.cursor < analysis.moves.length) keepBranch()
        setHoverMove(null)
        setPreview(null)
        setBranch({ base: analysis.base, moves: played, cursor: played.length })
        return
      }
      const next = withBoardMove(analysis, orig, dest, promotion)
      if (!next) return
      const offered = lineStartingWith(boardPvs, next[next.length - 1]!)
      if (offered) {
        playLine(offered, 0)
        return
      }
      keepBranch()
      setHoverMove(null)
      setPreview(null)
      setBranch({ base: analysis.base, moves: next, cursor: next.length })
    },
    [
      analysis,
      asking,
      atQuestion,
      attemptMove,
      boardPvs,
      keepBranch,
      mistake,
      playLine,
      practiceGame,
      setStreamEnabled,
      thresholds,
    ],
  )

  /**
   * A continuation out of the book table, walked on the board — the same gesture as clicking
   * an engine line's first move, and the same machinery: one move is a line of length one.
   *
   * Retrying a mistake it is an answer like any other, so it goes the way a dragged move does
   * and gets its verdict. That way also settles how a castle is spelled, whichever book the
   * move came out of.
   */
  const playBookMove = useCallback(
    ({ uci }: BookMove) => {
      if (asking) playMove(uci.slice(0, 2), uci.slice(2, 4), charToRole(uci.charAt(4)))
      else playLine([uci], 0)
    },
    [asking, playLine, playMove],
  )

  /**
   * Start a round of Retry mistakes at the first one. Whatever else the board was doing ends:
   * a line being walked goes to the kept list, a practice game stops, and the live search is
   * switched off, since it would be the answer. The board's arrows are switched on for the
   * round (`roundHints`): the played move and, once it is found, the engine's are how it talks
   * on the board.
   */
  const beginRound = useCallback(() => {
    if (!detail) return
    keepBranch()
    stopPractice()
    setStreamEnabled(false)
    setRoundHints(true)
    startRetry(retryMistakes(detail.moves), readRetryOnly())
    setMobileTab('retry')
  }, [detail, keepBranch, setStreamEnabled, startRetry, stopPractice])
  const endRound = useCallback(() => {
    // `R` can end it with the pointer on a line, which then goes without ever being left.
    setPreview(null)
    stopRetry()
    setMobileTab((tab) => (tab === 'retry' ? 'moves' : tab))
  }, [stopRetry])
  /**
   * Whether there can be mistakes of the reader's own to retry: a library game they played a
   * side of, with a finished run. Whether there *are* any is said by the strip and not by the
   * button, which would otherwise tell on a game whose verdict is being held back.
   */
  const canRetry = gameId !== null && !!detail?.game.color && best !== null
  /** Leaving an answered mistake leaves the line being walked there, which is what keeps it. */
  const leavingAnswer = useCallback(
    (then: () => void) => () => {
      keepBranch()
      then()
    },
    [keepBranch],
  )
  /** The question's own position again, off whatever reply or earlier move is being looked at. */
  const backToQuestion = useCallback(
    () => placeForRetry(mistake?.ply ?? null),
    [mistake, placeForRetry],
  )
  const showReply = useCallback(
    (verdict: RetryVerdict) => {
      if (!round || !mistake) return
      placeForRetry(mistake.ply)
      const reply = replyShown(round, mistake, verdict.uci, verdict.reply)
      setBranch({ base: mistake.ply, moves: [verdict.uci, ...reply], cursor: 2 })
    },
    [mistake, placeForRetry, round],
  )
  /** A line of the answer, walked from the question's position wherever the board stands now. */
  const playAnswerLine = useCallback(
    (pv: string[], index: number) => {
      if (!mistake) return
      keepBranch()
      placeForRetry(mistake.ply)
      setBranch({ base: mistake.ply, moves: pv, cursor: index + 1 })
    },
    [keepBranch, mistake, placeForRetry],
  )
  const hoverAnswerLine = useCallback(
    (hover: HoveredLine | null) =>
      setPreview(hover && mistake ? { ...hover, base: mistake.ply } : null),
    [mistake],
  )

  /**
   * Start practising from the board as it stands. A line walked past the board is cut at
   * it (and kept), and the live search is switched off — it would be the answer.
   */
  const beginPractice = useCallback(
    (setup: PracticeSetup) => {
      setPracticeOpen(false)
      if (!analysis) return
      const from = analysis.cursor
      if (from < analysis.moves.length) keepBranch()
      setHoverMove(null)
      setPreview(null)
      setBranch({ base: analysis.base, moves: analysis.moves.slice(0, from), cursor: from })
      setStreamEnabled(false)
      startPractice(setup, analysis.base, from)
    },
    [analysis, keepBranch, startPractice, setStreamEnabled],
  )

  /**
   * The board's legal moves, emptied while it is not the reader's move in a practice game:
   * a piece that can be dragged on the computer's turn is a move the page would then have
   * to refuse. Retrying a mistake they are there only on the question itself, for the same
   * reason: a move made three moves earlier, or into a reply, answers nothing.
   */
  const boardAnalysis = useMemo(() => {
    if (!analysis) return analysis
    if (asking) return atQuestion ? analysis : { ...analysis, dests: new Map() }
    if (!practiceGame) return analysis
    const yours = analysis.board.turn === practiceGame.side && !practice.thinking
    return yours ? analysis : { ...analysis, dests: new Map() }
  }, [analysis, asking, atQuestion, practiceGame, practice.thinking])
  /** The hint: the piece the engine would move, circled. Which square it goes to is not said. */
  const hintShapes = useMemo<DrawShape[]>(() => {
    const best = atQuestion && round?.hint ? mistake?.lines[0]?.pv[0] : undefined
    return best ? [{ orig: best.slice(0, 2) as DrawShape['orig'], brush: 'accent' }] : []
  }, [atQuestion, mistake, round])
  /**
   * The move the board draws as played. While the question stands the rows stop short of it,
   * so it is handed over on its own, stripped: the reader is told what they played, which the
   * question says anyway, and nothing of what it was worth.
   */
  const askedMove = useMemo(
    () =>
      asking && mistake
        ? withoutEngine((detail?.moves ?? []).filter((move) => move.ply === mistake.ply))[0]
        : undefined,
    [asking, detail, mistake],
  )

  /**
   * The run of games the library was showing when this one was opened — `[` and `]`.
   *
   * Null on a game reached any other way (the dashboard, a note, the palette, a link):
   * there is no run to step along then, and inventing one out of whatever the table last
   * held would send the reader somewhere they never asked to go.
   */
  const trail = useGameTrail(gameId)
  // The trail goes back to the table this game was opened from — its filters, sort and
  // page — and to the bare library when it was reached some other way. It is named the way
  // the rail and the Games title name that list (`useLibraryPlace`), so "where am I" has one
  // answer: `Games`, `Games › Losses as black`, `Collections › League 2026`.
  const libraryOrigin = useLibraryOrigin(gameId)
  const libraryAddress = libraryOrigin.address
  const libraryPlace = useLibraryPlace(libraryOrigin.search)
  // The run `[` and `]` walk, by the name its place goes by: the trail's last step.
  const runLabel = libraryPlace.crumbs.at(-1)?.label
  const runName = typeof runLabel === 'string' ? runLabel : t`Games`
  const goToGame = useCallback(
    (delta: number, id: number | null) => {
      if (id === null) return
      // The run follows the reader rather than being re-derived by the screen they land on:
      // the next game is one further down the same ordering, and only this call knows that.
      advanceTrail(delta, id)
      navigate(`/games/${id}`)
    },
    [navigate],
  )
  // Opened from a list of blunders on Stats instead: the same two arrows and keys, but the
  // next stop is the next blunder, which may be in this very game. That is a move of the
  // board and not a new screen (the studio is keyed on the game), so it is sought here, and
  // it replaces the address so Back still leads out of the game.
  const blunderTrail = useBlunderTrail(gameId)
  const goToBlunder = useCallback(
    (offset: number, to: BlunderPlace) => {
      advanceBlunders(offset, to)
      const here = to.gameId === gameId
      if (here && retrying) {
        // Asking for a move by name ends the round. Placed rather than sought: `seek` stops at
        // the end of the rows, and the round's rows end at its question.
        endRound()
        placeForRetry(to.ply)
      } else if (here) seek(to.ply - 1)
      navigate(`/games/${to.gameId}?ply=${to.ply}`, { replace: here })
    },
    [endRound, gameId, navigate, placeForRetry, retrying, seek],
  )
  const blunderParams = new URLSearchParams(blunderTrail?.search)
  const blunderRow = rowTitle(rowFromParams(blunderParams), i18n)
  /** One step along whichever run this game was opened from; null at its end, or off one. */
  const stepRun = (delta: -1 | 1): (() => void) | null => {
    const side = delta === -1 ? 'previous' : 'next'
    if (blunderTrail) {
      const to = blunderTrail[side]
      // `place` counts from 1 and the list from 0.
      return to ? () => goToBlunder(blunderTrail.place - 1 + delta, to) : null
    }
    const id = trail?.[side] ?? null
    return id === null ? null : () => goToGame(delta, id)
  }

  useBoardKeys(
    {
      step,
      // `cursor` is the game's, and does not move while a line is walked, so one seek past
      // it both leaves the line (kept, as every exit keeps it) and plays the game on.
      nextGameMove: () => seek(cursor + 1),
      seekStart: () => seek(-1),
      seekEnd: () => seek(plyCount - 1),
      // Both land one ply short of the flagged move — see the memos the buttons share.
      nextFlagged: () => {
        if (nextFlagged !== null) seek(nextFlagged)
      },
      previousFlagged: () => {
        if (previousFlagged !== null) seek(previousFlagged)
      },
      flip: () => setFlipped((value) => !value),
      // Still bound while ⇧E is on: what is left for it to switch is the arrow for the move
      // the game itself played next, which is the game rather than a verdict about it.
      // Practising, H is the one switch for everything practice hides.
      toggleHints: practiceGame
        ? revealPractice
        : () => (retrying ? setRoundHints : setHints)((value) => !value),
      // The same switch the engine pane's title strip carries, and the same guard it draws
      // disabled under: with nothing on the board there is nothing to search.
      toggleEngine:
        boardPosition?.fen && !engineHidden && !concealed && !retrying
          ? () => {
              // A search nobody sees costs the same as one that is read.
              if (!stream.enabled && !mobile) showEngineTab('engine')
              setStreamEnabled(!stream.enabled)
            }
          : undefined,
      // A note hangs off a game row, so a model game nobody has added has none to write.
      note: canNote ? writePositionNote : undefined,
      // ⇧N: the same box, pointed at the game entire — what the Notes tab's *game* row does.
      gameNote: canNote ? writeGameNote : undefined,
      // The marks on the box, in its order, while it is in sight. Only on a move: a position
      // is not good or bad.
      mark:
        boxInSight && !noteHeldBack && targetHasMove(target)
          ? (index) => toggleMark(QUICK_MARKS[index]!)
          : undefined,
      // Only while there is a line to leave: off one, Escape is the browser's again — and,
      // more to the point, whatever is open on top of the page keeps it.
      // Practising, Escape ends the game and leaves its moves on the board as a line; a
      // second Escape leaves the line.
      // Retrying, Escape goes back to the question and never further: a round is a few
      // minutes' work, and a key pressed once too often should not be what throws it away.
      exitLine: practiceGame
        ? stopPractice
        : asking
          ? atQuestion
            ? undefined
            : backToQuestion
          : exploring
            ? exitLine
            : annotating && round === null && !mobile
              ? toggleAnnotating
              : undefined,
      playBest: concealed || asking ? undefined : playEngineBest,
      // Open the typed-move box, or put the caret back in it: the same key either way, so
      // a reader whose hand left the box for the mouse has one thing to press.
      typeMove: () => {
        setTypingMove(true)
        setMoveFocus((nonce) => nonce + 1)
      },
      // The key presses the button that owns the panel — see `BOARD_SETTINGS_ID`.
      boardSettings: () => document.getElementById(BOARD_SETTINGS_ID)?.click(),
      // The button's own call: the key opens the dialog rather than queueing anything,
      // because what to run is the dialog's question and a key cannot answer it.
      analyse: readOnly || retrying ? undefined : analysisRequest.openDialog,
      practice: practiceGame
        ? stopPractice
        : retrying
          ? undefined
          : () => setPracticeOpen(true),
      retry: retrying ? endRound : canRetry && !practiceGame ? beginRound : undefined,
      copyPgn: pgnKey,
      // The compare grid is the human column's, so the key is bound only where that column
      // is drawn: with hints off there is no Maia on the screen to switch.
      maiaCompare: maiaEnabled && shownHints && humanColumn ? compareKey : undefined,
      // The graph pane is engine, and gone under ⇧E; the time tab exists only with a clock.
      // The phone reaches these panes through its own tab strip, so the keys are desktop's.
      graphEval: mobile || quiet ? undefined : () => graphKey('eval'),
      graphTime: mobile || quiet || times.length === 0 ? undefined : () => graphKey('time'),
      bookTab: mobile ? undefined : bookKey,
      previousGame: stepRun(-1) ?? undefined,
      nextGame: stepRun(1) ?? undefined,
    },
    !!detail,
  )

  if (query.isPending) return <GameViewSkeleton />
  // A masters game is fetched from the explorer host with the owner's token, so this screen
  // fails the way the explorer's table does when that token is gone or refused — and the
  // error card's "try again" would fetch the same 409 forever. The explorer's own card is
  // what answers it, because the thing to do about it is the same: connect Lichess again.
  const tokenReason = readOnly ? tokenTrouble(query.error) : null
  if (tokenReason) {
    return (
      <PageBody>
        <LichessConnectCard reason={tokenReason} />
      </PageBody>
    )
  }
  if (query.isError || !detail || !position) {
    return (
      <GameLoadError
        error={query.error ?? new Error(t`The game payload was empty.`)}
        onRetry={() => void query.refetch()}
      />
    )
  }

  const players = `${detail.game.white ?? '?'} — ${detail.game.black ?? '?'}`

  // The box sits above the move table whether or not a pass has finished: the panel
  // moving as analysis lands read as a layout bug, so it keeps one place.
  //
  // `hints` empties both columns together — it is one gesture, "do not tell me the answer
  // yet", and Stockfish's ranking answers the position exactly as much as Maia's does. Both
  // panes keep their place and their header while it is off, so nothing on the page moves.
  // Off the game line the human column is a live query, dropped entirely where the
  // deployment has no Maia to ask (`live.unavailable`) rather than reporting a failure.
  //
  // Its engine rows are previewed by the same hook as the live panel below: one `preview`
  // state, one `useLinePreview`, and the namespaced ids (`run:1` here, `live:1` there) are
  // what keeps the two boxes' line 1 from being the same row. `onHoverMove` stays for the
  // human column, the compare grid and the rollout, which offer single moves.
  //
  // Three panels are engine and nothing else — this band, the eval curve and the live
  // search — so while ⇧E is on they are not drawn at all. Emptied in place they would keep
  // their headers, their rules and their heights, and a column of labelled empty boxes is
  // not a game read unaided: it is the same screen with the answers cut out of it. Gone,
  // the move table and the notes take the room, which is what this reading is for.
  //
  // A practice game with its answers hidden is the same silence for the same reason, and
  // leaves the same panels out (`quiet`); the practice strip takes the band's row instead.
  const maiaPanel = quiet ? null : fold.engine ? (
    <FoldedPane
      side="top"
      label={t`Expand engine band`}
      testId="maia-panel-collapsed"
      onUnfold={() => setPaneCollapsed('engine', false)}
    >
      {maiaEnabled ? <Trans>Maia & engine</Trans> : <Trans>Engine</Trans>}
    </FoldedPane>
  ) : (
    <MaiaPanel
      humanPane={maiaEnabled}
      rating={maia?.rating ?? null}
      human={human}
      levels={levelOptions}
      onSelectLevel={setMaiaEloPick}
      compare={compare}
      onCompareChange={setMaiaCompare}
      comparison={comparison}
      showHuman={shownHints && humanColumn}
      showEngine={shownHints}
      run={engineRun}
      analysed={best !== null}
      // Off the game line the column is the run's own line seen from further along it
      // (`alongLine`), or nothing at all where the board has left every line it drew.
      engine={exploring ? (alongLine?.rows ?? []) : lines}
      alongLine={scoreAlongLine}
      ply={analysisPly}
      fen={boardPosition.fen}
      live={
        LIVE_MAIA && exploring
          ? { rollout: live.view?.rollout ?? [], pending: live.pending }
          : null
      }
      orientation={orientation}
      onHoverMove={setHoverMove}
      onHoverLine={setPreview}
      onStepPreview={previewView.step}
      previewLine={previewView.line}
      previewPly={previewView.ply}
      onPlayLine={playLine}
      // The live search takes the engine pane over from the stored lines while it is on.
      search={stream}
      analyse={
        readOnly
          ? undefined
          : {
              finishedRun: best,
              // Held while a run somebody asked for is live or the press is in flight; an
              // import pass does not hold it, since a requested run goes ahead of it.
              busy: analysisRequest.pending || analysisRequest.activeRun?.requested === true,
              activeRun: analysisRequest.activeRun,
              progress: analysisRequest.progress,
              onAnalyse: analysisRequest.openDialog,
              onStop: analysisRequest.stop,
              stopping: analysisRequest.stopping,
              queuePaused: analysisRequest.queuePaused,
            }
      }
      // On the desktop the band is the workspace's top row: two panes side by side,
      // separated by a rule and ruled off from the move table below, spanning both tracks
      // and taking no margin of its own — a pane is bounded by the rules around it, not by
      // a gap. On the phone it is one of a stack of cards, and `MobileGameView`'s pane
      // already spaces those.
      // With one pane across it is one with two tabs, of one height, so that changing between them
      // does not move the table under it.
      tabbed={single !== null}
      tab={engineTab}
      onTabChange={setEngineTab}
      onCollapse={foldable ? () => setPaneCollapsed('engine', true) : undefined}
      className={
        mobile
          ? undefined
          : single === 'rows'
            ? 'col-span-full h-[clamp(8.5rem,22dvh,10.5rem)] border-b border-edge-strong'
            : oneStrip
              ? 'max-h-none flex-1'
              : 'col-span-full border-b border-edge-strong'
      }
    />
  )

  const header = (
    <GameHeaderBar
      game={detail.game}
      best={best}
      active={analysisRequest.activeRun}
      trail={
        blunderTrail
          ? {
              name: blunderRow,
              blunder: { place: blunderTrail.place, total: blunderTrail.total },
              onPrevious: stepRun(-1),
              onNext: stepRun(1),
            }
          : trail
            ? { name: runName, onPrevious: stepRun(-1), onNext: stepRun(1) }
            : null
      }
    />
  )

  const practiceBar = practiceGame ? (
    <PracticeBar
      game={practiceGame}
      phase={practice.phase}
      result={practice.result}
      thinking={practice.thinking}
      error={practice.error}
      canTakeBack={practice.canTakeBack}
      onTakeBack={practice.takeBack}
      onToggleReveal={revealPractice}
      onRetry={practice.retry}
      onStop={stopPractice}
      className={mobile ? 'rounded-md border border-edge' : 'col-span-full border-b border-edge-strong'}
    />
  ) : null

  /** The line on the board where it starts at the question: a try and what follows it. */
  const offQuestion = exploring && analysis && analysis.base === mistake?.ply ? analysis : null
  const lineGoesOn = offQuestion !== null && offQuestion.cursor < offQuestion.moves.length

  /** What the reader has written on each move they are asked about, for the round's result. */
  const writtenOn = new Map(
    allNotes.flatMap((note): [number, string][] => {
      const anchor = noteAnchor(note, allLines)
      return note.scope !== 'position' && anchor.kind === 'mainline'
        ? [[anchor.count - 1, note.text.trim()]]
        : []
    }),
  )

  const retryBar = round ? (
    <RetryBar
      round={round}
      thresholds={thresholds}
      fen={mistake ? (line.positions[mistake.ply]?.fen ?? null) : null}
      seconds={
        times.find((point) => point.timed && point.ply === mistake?.ply)?.seconds ?? null
      }
      pending={tried}
      problem={retry.problem}
      // A line off an earlier move is looking back, not a try: it says nothing of the question.
      walked={offQuestion ? offQuestion.sans.slice(0, offQuestion.cursor) : []}
      goesOn={lineGoesOn}
      away={asking && (exploring ? analysis?.base : boardIndex) !== mistake?.ply}
      onHint={retry.toggleHint}
      onShowAnswer={retry.showAnswer}
      onSkip={retry.skip}
      onTryAgain={leavingAnswer(retry.tryAgain)}
      onNext={leavingAnswer(retry.next)}
      onOpen={(index) => leavingAnswer(() => retry.open(index))()}
      onMissedAgain={retry.missedAgain}
      onOnly={(only) => {
        writeRetryOnly(only)
        leavingAnswer(() => retry.narrow(only))()
      }}
      notes={retryNotes}
      onNotes={(on) => {
        writeRetryNotes(on)
        setRetryNotes(on)
        if (on && oneStrip) setSingleTab('notes')
      }}
      written={writtenOn}
      // For this game alone: somebody who asked for blunders only still means it next time.
      onIncludeMistakes={() => retry.narrow('all')}
      onStop={endRound}
      onShowReply={showReply}
      onBack={backToQuestion}
      onPlayLine={playAnswerLine}
      // Pointing at a line of the answer is the same gesture as in the engine pane, drawn by
      // the same hook and set by the same setting.
      onHoverLine={hoverAnswerLine}
      onStepPreview={previewView.step}
      previewLine={previewView.line}
      previewPly={previewView.ply === null ? null : previewView.ply + previewFrom.passed}
      orientation={orientation}
      // The round ends where the reader would go next. On a game whose verdict was held back
      // that is the verdict, which they have now earned; everywhere else the engine is back
      // the moment the strip closes. Under ⇧E showing this one game would change nothing on
      // the screen, so there it is Done as well.
      finish={
        gameId !== null && detail.game.engine_hidden && !modeHidden ? (
          <EngineRevealButton
            gameId={gameId}
            hidden
            modeHidden={false}
            variant="default"
            onRevealed={endRound}
          />
        ) : (
          <Button size="sm" onClick={endRound}>
            <Trans>Done</Trans>
          </Button>
        )
      }
      className={mobile ? undefined : 'col-span-full border-b border-edge-strong'}
    />
  ) : null

  /**
   * The way into a round, beside Practise…: the two ways of playing on from this game stand
   * together. It was over the move list first, to spare the row under the board its width (the
   * owner moved it, 2026-12-27). Gone while a round or a practice game is on, whose own strips
   * carry Stop.
   */
  const analyseInRow = engineHidden && !retrying
  const retryButton =
    canRetry && !practiceGame && !retrying ? (
      // One word under the icon and the whole name for a screen reader, as for every tool of
      // the bar whose name is longer than its column.
      <Button
        variant="ghost"
        size="tool"
        onClick={beginRound}
        aria-label={t`Retry mistakes`}
        title={t`Go back to your mistakes in this game and find something better (R)`}
      >
        <Target aria-hidden />
        <Trans context="tool bar, opens Retry mistakes">Retry</Trans>
      </Button>
    ) : undefined

  const board = (
    <BoardPanel
      position={position}
      analysis={boardAnalysis}
      onPlayMove={playMove}
      // A typed move is a board move with its promotion spelled out (`e8=N`), resolved
      // against the line's own position — the game position when no line is being walked.
      moveEntry={
        analysis
          ? {
              open: typingMove,
              onOpenChange: setTypingMove,
              board: analysis.board,
              onPlay: (typed) =>
                playMove(typed.uci.slice(0, 2), typed.uci.slice(2, 4), typed.move.promotion),
              focusNonce: moveFocus,
            }
          : null
      }
      // Retrying, the strip has the way back, and it goes to the question.
      onExitAnalysis={asking ? undefined : exitLine}
      orientation={orientation}
      // The two player rows flanking the board — name, rating and the material each side is
      // up, counted off the FEN on the board rather than off the game (`lib/chess/material`).
      // Nothing else about the game: that is the header's business.
      game={detail.game}
      lastMove={played}
      // The marks and the engine arrow are claims about a position a run has looked
      // at; on an analysis position there is no such claim, and only Maia's own
      // (live) arrow is left — and the live search's, which is looking at exactly the
      // position on the board (`boardEngineBest` carries that rule).
      upcoming={exploring || concealed ? undefined : atQuestion ? askedMove : upcoming}
      engineBest={concealed ? null : boardEngineBest}
      hoverMove={hoverMove}
      previewFen={previewBoard}
      previewShapes={
        hintShapes.length > 0 ? [...(previewView.shapes ?? []), ...hintShapes] : previewView.shapes
      }
      previewLastMove={previewView.lastMove}
      previewCaption={previewView.caption}
      previewDim={previewView.dim}
      // An answered mistake is the engine's word against the reader's; a third arrow for what
      // a human would have played is not part of that question.
      maia={concealed || retrying ? null : maia}
      win={boardWin}
      score={boardScore}
      scoreAlongLine={scoreAlongLine}
      evalPending={evalPending}
      cursor={cursor}
      plyCount={plyCount}
      hints={shownHints}
      onHintsChange={practiceGame ? revealPractice : retrying ? setRoundHints : setHints}
      // Everything above is already empty while ⇧E is on — the rows were stripped. This is
      // what the panel cannot work out for itself: that the eval bar and the score chip are
      // to go rather than stand there reading 0.00, which is a claim of its own.
      engineHidden={quiet}
      readOnly={readOnly}
      onFlip={() => setFlipped((value) => !value)}
      onSeek={seek}
      nextFlagged={nextFlagged}
      previousFlagged={previousFlagged}
      onStep={step}
      lineGoesOn={asking && offQuestion ? lineGoesOn : undefined}
      finishedRun={best}
      activeRun={analysisRequest.activeRun}
      progress={analysisRequest.progress}
      pending={analysisRequest.pending}
      onStopAnalysis={analysisRequest.stop}
      stoppingAnalysis={analysisRequest.stopping}
      queuePaused={analysisRequest.queuePaused}
      // The button lives in the engine pane's title strip; the board row carries it only
      // while ⇧E has taken that pane off the screen, when asking is exactly what comes next.
      onAnalyse={analyseInRow ? analysisRequest.openDialog : undefined}
      // The phone's Moves tab has no title strip, so the switch that stands there is in here.
      menu={
        mobile && hasEvals
          ? [
              {
                id: 'move-figure',
                label:
                  figure === 'eval' ? (
                    <Trans>Show the clock beside the moves</Trans>
                  ) : (
                    <Trans>Show the evaluation beside the moves</Trans>
                  ),
                onSelect: () => moveFigure.set(figure === 'eval' ? 'clock' : 'eval'),
              },
              ...toBoard,
              ...copyPlain,
              ...studioMenu.items,
            ]
          : [...toBoard, ...copyPlain, ...studioMenu.items]
      }
      phone={mobile}
      // Held upright, the board leaves the strip of tabs under it some 14rem. In a low window it
      // has the height of its column, which scrolls to the bar.
      scrolls={single === 'tabs'}
      className={
        single === 'under'
          ? 'md:w-[min(100%,calc(100dvh-30rem))]'
          : single === 'tabs'
            ? 'flex-none md:w-[min(100%,max(17rem,calc(100dvh-10rem)))]'
            : undefined
      }
      // A note hangs off a game row, so there is nothing to write one against until the
      // model game has been added to the library.
      // On the desktop it is the mode's own switch, and in a round the strip has that one.
      onNote={
        mobile
          ? noteBox
            ? focusComposer
            : undefined
          : !readOnly && round === null
            ? toggleAnnotating
            : undefined
      }
      noting={mobile ? undefined : annotating}
      // A note's drawing is on the board whether or not the box is up; what is drawn now stays
      // with the note only while it is. Neither while a question stands, nor in a practice
      // game, where an arrow is a thought about the next move and would keep the whole game
      // as a line.
      drawings={noteAboutBoard ? noteView.shapes : undefined}
      onDraw={noteOnBoard ? (shapes) => writeNote({ shapes }) : undefined}
      drawing={noteOnBoard && drawingAt === notePlace}
      // "Add to library" and "Back to explorer" ride in the control row under the board
      // rather than in the titlebar: they are decisions about the game being read, and the
      // titlebar is the one strip on this screen nobody's eye goes to.
      actions={
        <>
          {retryButton}
          {/* Practise… sits with the other things done to the position rather than with the
              transport: it starts a game, it does not move through this one. Gone while a
              practice game is on — the strip carries Stop. */}
          {practiceGame || retrying ? null : (
            <Button
              variant="ghost"
              size="tool"
              onClick={() => setPracticeOpen(true)}
              aria-label={t`Practise…`}
              title={t`Play this position out against the computer (P)`}
            >
              <Swords aria-hidden />
              <Trans context="tool bar, opens the practice dialog">Practise</Trans>
            </Button>
          )}
          {/* The way to hear the engine on a game that was imported with it held back.
              Nothing while the game is not, and never for a reference game, which has no
              row of its own to carry the flag. Not during a round of Retry mistakes: it
              would give every answer at once, and the round ends on this same button. */}
          {gameId !== null && !retrying ? (
            <EngineRevealButton
              gameId={gameId}
              hidden={detail.game.engine_hidden}
              modeHidden={modeHidden}
            />
          ) : null}
          <StudioActions game={from} backTo={backToExplorer} />
          {/* A button rather than a line in ⋯ like the way back to the explorer: a detour
              to where a note was written is taken to look and come straight back, and
              the explorer's "← Back to game" is a button in its row for the same reason.
              It names the game rather than saying "Back to game", which in this row is
              already the way out of a variation into this game's own line. */}
          {backToGame ? (
            <Link
              to={backToGame}
              title={
                backToGameLabel
                  ? t`Back to ${backToGameLabel}, where you left it`
                  : t`Back to the game you came from, where you left it`
              }
              // The explorer's way back wears the same colour (`WAY_BACK`).
              className={buttonVariants({ variant: 'ghost', size: 'tool', className: WAY_BACK })}
            >
              <ArrowLeft aria-hidden />
              <span className="max-w-[7rem] truncate">{backToGameLabel ?? t`Previous game`}</span>
            </Link>
          ) : null}
        </>
      }
    />
  )

  const evalGraph = quiet ? null : fold.graph ? (
    <FoldedPane
      side="bottom"
      label={times.length > 0 ? t`Expand evaluation & move time` : t`Expand evaluation`}
      testId="eval-graph-collapsed"
      onUnfold={() => setPaneCollapsed('evalGraph', false)}
    >
      {times.length > 0 ? <Trans>Evaluation & move time</Trans> : <Trans>Evaluation</Trans>}
    </FoldedPane>
  ) : (
    <EvalGraph
      points={curve}
      plyCount={plyCount}
      cursor={cursor}
      ownerSide={detail?.game.color ?? null}
      analysisSummary={best ? analysisSummary : null}
      // The clock's reading of the same game, for the pane's second tab. `moves` rather
      // than the curve: a think is a fact about the move whether or not a run has looked
      // at it, and a game with clocks but no analysis still has something to draw here.
      time={{
        points: times,
        increment: detail?.game.increment ?? 0,
        flagged: detail ? flaggedSide(detail.game) : null,
      }}
      // The header tallies name both players rather than saying You/Opp.: the curve is
      // about the game, and half of it is the opponent's.
      playerNames={{ white: detail?.game.white, black: detail?.game.black }}
      onSelectPly={selectPly}
      tab={graphTab}
      onTabChange={setGraphTab}
      // Desktop: the workspace's third row, spanning both tracks, ruled off from the panes
      // above rather than floating between them, at the mockup's own height for the plot
      // (170 design pixels, 150 in the narrow band) plus the padding it carries itself and
      // the 35-pixel tab strip it now wears like every other pane. A definite height rather
      // than a share of the row: the row above it is the one that should take the slack,
      // because a move table is a list and a curve is a shape — a taller curve is the same
      // handful of turning points drawn bigger.
      // A low window takes its height from the curve first, or the table is down to two rows:
      // under about 800 pixels, and under about 1000 while annotating, when the note box has
      // taken rows from the table too. 9.5rem is what the two players' tallies need.
      //
      // Phone: a compact box, since the rest of the Eval tab goes to `FlaggedMoments`,
      // which is the part of "the story of the game" a finger can actually hit. 10rem so
      // that at 812 a row or two of that list is on screen before anybody scrolls, the
      // strip included.
      className={
        mobile || oneStrip
          ? 'h-[10rem]'
          : cn(
              'col-span-full border-t border-edge-strong',
              noteBox
                ? 'h-[clamp(9.5rem,50dvh-14rem,11.5rem)] xl:h-[clamp(9.5rem,50dvh-14rem,12.75rem)]'
                : 'h-[clamp(9.5rem,100dvh-29rem,11.5rem)] xl:h-[clamp(9.5rem,100dvh-29rem,12.75rem)]',
            )
      }
      // A drag along the curve walks the game. Only here: see `EvalGraph`'s own note.
      scrub={mobile || single !== null}
      onCollapse={foldable ? () => setPaneCollapsed('evalGraph', true) : undefined}
    />
  )

  // The curve's own marks, as rows. Only the phone builds it: the desktop reads them off
  // the plot with a mouse, and off the glyph badges in the move list beside it.
  const flaggedMoments = <FlaggedMoments moves={moves} cursor={cursor} onSelect={seek} />

  /*
   * What stands in the note box's place where there is nothing to write on.
   *
   * On a game that is not in the library it is the one sentence that explains the state, and
   * deliberately not a second "Add to library" button: that decision has one place, the
   * control row under the board. The reason (no statistic counts a game you did not play) is
   * the title, and, because a title never shows on a phone, also the Notes tab's empty state
   * (`readOnlyNotes`).
   */
  const readOnlyNotes = t`Notes hang off a game in your library. Add this one and it can be annotated like any other — counted in no statistic, since you did not play it.`
  // With one pane across the box stands in the graph's place, at the graph's height, so opening it takes
  // nothing from the moves and moves nothing; in one strip of tabs it is over the notes.
  const composerRule =
    mobile || oneStrip
      ? 'border-b border-line'
      : single
        ? 'min-h-[clamp(9.5rem,100dvh-29rem,11.5rem)] border-t border-edge-strong'
        : 'col-span-full border-t border-edge-strong'
  const COMPOSER_NOTICE = 'min-w-0 truncate bg-surface px-3.5 py-2.5 text-data text-dim'
  const referenceComposer = (
    <p title={readOnlyNotes} className={cn(COMPOSER_NOTICE, composerRule)}>
      <Trans>Add this game to your library to write notes on it.</Trans>
    </p>
  )
  /** In the composer's place where a round is holding a note back (`noteHeldBack`). */
  const heldBackComposer = (
    <p className={cn(COMPOSER_NOTICE, composerRule)}>
      {target.kind === 'game' ? (
        <Trans>You have a note on this game. It shows at the end of the round.</Trans>
      ) : (
        <Trans>You have a note here. It shows once you have answered.</Trans>
      )}
    </p>
  )

  /*
   * An answered mistake is two moves, and there is something to say about each: why the one
   * was played, and why the other is better. So the box's title becomes the choice between
   * them, and choosing moves the board, which keeps the one rule the box has: it is about the
   * move you see. On the question itself no move is on the board, and it is about yours.
   */
  const betterMove =
    round && mistake && !asking
      ? (round.answers[round.at!]?.verdict?.uci ?? mistake.lines[0]!.pv[0]!)
      : null
  const nameOf = (uci: string) =>
    mistake ? sanVariation(line, mistake.ply, [uci], 1)[0] : undefined
  const named = (san: string | null | undefined) =>
    mistake && san ? `${plyLabel(mistake.ply, line.offset)}${notate(san)}` : ''
  const playedName = named(mistake?.san)
  const betterName = betterMove ? named(nameOf(betterMove)) : ''
  const onBetter =
    betterMove !== null &&
    exploring &&
    analysis?.base === mistake?.ply &&
    analysis?.cursor === 1 &&
    sameMove(analysis.moves[0]!, betterMove)
  const onPlayed =
    mistake !== null && !exploring && (aboutPlayed || boardIndex === mistake.ply + 1)
  const showBetter = () => {
    if (!round || !mistake || !betterMove) return
    const reply = round.answers[round.at!]?.verdict?.reply ?? mistake.lines[0]!.pv.slice(1)
    playAnswerLine([betterMove, ...reply], 0)
  }
  const showPlayed = leavingAnswer(() => placeForRetry(mistake!.ply + 1))

  const noteComposer = (
    <NoteComposer
      // One box for each place, so what is typed stays with the move it was typed on.
      key={notePlace}
      target={target}
      content={noteView}
      note={editedNote}
      lead={
        betterMove ? (
          <Segmented
            label={t`Which move the note is about`}
            value={onBetter ? 'better' : onPlayed ? 'played' : 'neither'}
            onChange={(move) => (move === 'better' ? showBetter() : showPlayed())}
            options={[
              {
                value: 'played',
                label: (
                  <Trans>
                    Your move <span className="font-mono">{playedName}</span>
                  </Trans>
                ),
              },
              {
                value: 'better',
                label: (
                  <Trans>
                    Better <span className="font-mono">{betterName}</span>
                  </Trans>
                ),
              },
            ]}
          />
        ) : undefined
      }
      placeholder={
        target.kind === 'game'
          ? undefined
          : onBetter
            ? t`Why is ${betterName} better?`
            : round && (aboutPlayed || onPlayed)
              ? t`Why did you play ${playedName}?`
              : undefined
      }
      knownTags={tagNames}
      {...symbolKeeping.box}
      onWrite={writeNote}
      onToggleSymbol={toggleMark}
      onDelete={forgetNote}
      onClose={blurComposer}
      onDone={!mobile && round === null ? toggleAnnotating : undefined}
      opensUp={!mobile && !oneStrip}
      canDraw={noteOnBoard}
      drawing={drawingAt === notePlace}
      onDrawing={(on) => setDrawingAt(on ? notePlace : null)}
      carry={composerCarry}
      className={composerRule}
    />
  )
  const composer = readOnly
    ? mobile
      ? referenceComposer
      : null
    : !noteBox
      ? null
      : noteHeldBack
        ? heldBackComposer
        : noteComposer

  /*
    The right column's second track: Book and Notes behind one tab row.

    `book` is keyed by the half-move count on the board, which is `cursor + 1` — the same
    number the payload was built with — and it is only asked for while the board is on the
    game: off it (`exploring`) the position is one the game never reached, so the game's own
    map has nothing true to say about it and the Book tab drops out. A missing key is not an
    empty state; `NotesTrack` renders no tab at all for it, which is the common case.

    What a move cost on average is the engine's word, the one thing in the owner's own book that
    is. Retrying mistakes it would name the answer, so it is left out while a question stands,
    and afterwards on a mistake that is still to be asked. How often each move was played and how
    it went is the reader's own record, and stays.
  */
  const bookHere: BookEntry | null | undefined = exploring
    ? exploredBook.data
    : detail.book?.[String(boardIndex)]
  const bookQuiet =
    asking || (round !== null && !mayRead(round, exploring && branch ? branch.base : boardIndex))
  const notesTrackWith = (panes?: readonly TrackPane[]) => (
    <NotesTrack
      panes={panes}
      composer={oneStrip ? composer : undefined}
      book={
        bookQuiet && bookHere
          ? {
              ...bookHere,
              moves: bookHere.moves?.map((move) => ({ ...move, avg_win_loss: null })),
            }
          : bookHere
      }
      bookPly={analysisPly}
      // What the masters and Lichess books are asked about: the board's own position, on
      // the game line or off it.
      fen={boardPosition?.fen ?? null}
      // Off the game line the name is the last one the game reached before the branch left
      // it — an ancestor of the board, so true, if not as deep as the branch may have gone.
      opening={openingAt(detail.openings, exploring && branch ? branch.base : boardIndex)}
      // While a question stands only a move on the question itself answers it, as on the board.
      onPlayBookMove={asking && !atQuestion ? undefined : playBookMove}
      onPreviewBookMove={previewBookMove}
      onOpenInExplorer={openInExplorer}
      notes={noteList}
      activeNoteId={editedNote?.id ?? null}
      onSelectNote={selectNote}
      onWriteGameNote={canNote ? writeGameNote : undefined}
      originState={leaving}
      gameNoteActive={target.kind === 'game'}
      emptyNotes={readOnly ? readOnlyNotes : undefined}
      tab={single ?singleTab : notesTab}
      onTabChange={single ?setSingleTab : setNotesTab}
      onCollapse={sideFoldable ?() => setPaneCollapsed('notes', true) : undefined}
      // On the phone the whole tab scrolls, the box and this under it (`MobileGameView`).
      className={mobile ? 'flex-none' : undefined}
    />
  )

  const moveList = (
    <MoveList
      pairs={pairs}
      cursor={cursor}
      collapsedThrough={collapsedThrough}
      better={better}
      plyCount={gameMoves.length}
      footer={
        plyCount < gameMoves.length ? (
          <Trans>The rest of the game shows when you stop.</Trans>
        ) : undefined
      }
      onCollapse={sideFoldable ? () => setPaneCollapsed('moves', true) : undefined}
      figure={figure}
      onFigureChange={hasEvals ? moveFigure.set : undefined}
      pgn={pgn}
      // Every line this session has walked, each under the move it replaces and in
      // the order they were walked — the one the board is standing in among them.
      variations={variations}
      onSelectVariationMove={seekVariation}
      onSelectKeptMove={enterKeptVariation}
      onSelectLineMove={(lineId, index) => enterLine(lineId, index + 1)}
      // A pin is a row on the server hanging off a game row; a model game has neither, so
      // the affordance is not offered. The lines walked here are still kept for the session.
      onPinVariation={readOnly ? undefined : pinVariation}
      onUnpinVariation={readOnly ? undefined : unpinVariation}
      // Nor in a round or a practice game: the line on the board is what is being played there.
      variationEdits={
        readOnly || !free ? undefined : { onPin: pinVariation, onRemove: askToRemove }
      }
      onSelectBetterMove={playBetter}
      onSelectPly={selectPly}
      notedMoves={notedMoves}
      moveSymbols={moveSymbols}
      // The phone's own strip names this pane, so the list's title strip is switched off
      // there — that strip is also where the PGN affordance lives, which is why the phone
      // header carries one. With one pane across they are a tab of the notes track, with the strip's
      // tools at its end.
      showTitleStrip={!mobile && !single}
      className="min-h-0 flex-1"
    />
  )
  const notesTrack = fold.notes ? (
    <FoldedPane
      side="right"
      label={t`Expand notes & book`}
      testId="notes-track-collapsed"
      onUnfold={() => setPaneCollapsed('notes', false)}
    >
      <Trans>Notes & book</Trans>
    </FoldedPane>
  ) : notesTrackWith(
    single === null
      ? undefined
      : [
          {
            name: 'moves',
            label: <Trans>Moves</Trans>,
            tools: (
              <MoveListTools
                figure={figure}
                onFigureChange={hasEvals ? moveFigure.set : undefined}
                pgn={pgn}
              />
            ),
            body: moveList,
          },
          ...(oneStrip && evalGraph
            ? [
                {
                  name: 'eval' as const,
                  label: <Trans>Eval</Trans>,
                  // One scroll over the curve and its marks, as on the phone.
                  body: (
                    <div className="min-h-0 flex-1 overflow-y-auto">
                      {evalGraph}
                      <div className="border-t border-hairline">{flaggedMoments}</div>
                    </div>
                  ),
                },
              ]
            : []),
          ...(oneStrip && maiaPanel
            ? [{ name: 'engine' as const, label: <Trans>Engine</Trans>, body: maiaPanel }]
            : []),
        ],
  )

  /*
    The moves/notes rule, in the same weight as every other boundary between panes: the
    workspace is a matrix of panes divided by rules, and a boundary that is quieter than its
    neighbours reads as an accident rather than as a division.
  */
  const movesCell = fold.moves ? (
    <FoldedPane
      side="left"
      label={t`Expand moves`}
      testId="moves-collapsed"
      onUnfold={() => setPaneCollapsed('moves', false)}
    >
      <Trans>Moves</Trans>
    </FoldedPane>
  ) : (
    <div
      data-testid="moves-cell"
      className="flex min-h-0 min-w-0 flex-col border-r border-edge-strong"
    >
      {moveList}
    </div>
  )

  // The trail is the list this game was opened from, named as the rail names it, its last
  // step linked back to that exact table; the players are the title. The date is not a place
  // (nothing lists "5 Sept 2026"), so it left the trail for the header line.
  const statsAddress = statsPath(scopeFromParams(blunderParams))
  const placeCrumbs = blunderTrail
    ? [
        { label: t`Stats`, to: statsAddress },
        { label: blunderRow, to: blunderTrail.address },
      ]
    : libraryPlace.crumbs.map((crumb, index, all) =>
        index === all.length - 1 ? { ...crumb, to: libraryAddress } : crumb,
      )
  const chrome = (
    <SetPageChrome
      breadcrumb={
        readOnly
          ? [{ label: t`Explorer`, to: backToExplorer ?? '/explorer' }, { label: players }]
          : [...placeCrumbs, { label: players }]
      }
      // The phone bar's way out names where it goes: the list the game came from.
      back={
        readOnly
          ? { label: t`Explorer`, to: backToExplorer ?? '/explorer' }
          : blunderTrail
            ? { label: t`Stats`, to: blunderTrail.address }
            : {
                label: libraryPlace.kind === 'collection' ? t`Collections` : t`Games`,
                to: libraryAddress,
              }
      }
      // A model game is read in the same studio but arrived from the explorer, so the manual
      // answers the question that brought the reader here rather than the one about their
      // own games.
      manual={readOnly ? 'guide/explorer#open-a-model-game' : 'guide/game'}
    />
  )

  // Mounted only while open, so every opening starts from the dialog's own defaults
  // rather than whatever was chosen last time over another position. The moves it offers
  // start at the game cursor: off the game line a run still covers the game's moves, and
  // the cursor is where the line branched from.
  const analyseDialog = analysisRequest.dialog.open ? (
    <AnalyseDialog
      engines={analysisRequest.dialog.engines}
      defaultMultipv={analysisRequest.dialog.defaultMultipv}
      defaultNodes={analysisRequest.dialog.defaultNodes}
      cursor={cursor}
      cursorSan={moves[cursor]?.san ?? null}
      plyOffset={line.offset}
      plyCount={gameMoves.length}
      pending={analysisRequest.pending}
      error={analysisRequest.dialog.error}
      onQueue={analysisRequest.request}
      onClose={analysisRequest.closeDialog}
    />
  ) : null

  // Mounted only while open, for the same reason as Analyse game…: every opening starts from the
  // dialog's own defaults, and the opponents are asked for fresh.
  const practiceDialog = practiceOpen ? (
    <PracticeDialog
      opponents={practiceOpponents.data}
      loadError={practiceOpponents.error?.message ?? null}
      maiaLevels={elos}
      defaultSide={orientation}
      onStart={beginPractice}
      onClose={() => setPracticeOpen(false)}
    />
  ) : null

  const lastLeft = removing?.variation.sans[removing.length - 1]
  const removeDialog = removing ? (
    <RemoveMovesDialog
      after={
        lastLeft
          ? `${plyLabel(removing.variation.base + removing.length - 1, line.offset)}${notate(lastLeft)}`
          : null
      }
      onConfirm={() => {
        setRemoving(null)
        void removeMoves(removing.variation, removing.length)
      }}
      onClose={() => setRemoving(null)}
    />
  ) : null

  if (mobile) {
    return (
      <PlyOffsetContext value={line.offset}>
        {chrome}
        {analysisRequest.setupDialog}
        {analyseDialog}
        {practiceDialog}
        {removeDialog}
        {studioMenu.dialog}
        <MobileGameView
          game={detail.game}
          best={best}
          active={analysisRequest.activeRun}
          pgn={pgn}
          cursor={cursor}
          plyCount={gameMoves.length}
          // The same evaluation the transport row's chip carries on a desktop, which is the
          // live search's where there is one — not the stored eval for the ply.
          score={boardScore}
          flaggedCount={flaggedCount}
          noteCount={noteList.length}
          // The strip loses Eval and Engine with it; `evalGraph` and `maiaPanel` above are
          // already null, and a tab onto nothing is worse than no tab.
          engineHidden={quiet}
          tab={mobileTab}
          onTabChange={setMobileTab}
          // On the phone the practice strip rides above the board, where the thumb and the
          // eye already are; the engine tabs it replaces are gone from the strip below.
          board={
            practiceBar ? (
              <div className="flex flex-col gap-2">
                {practiceBar}
                {board}
              </div>
            ) : (
              board
            )
          }
          dock={
            <MoveSteps
              cursor={cursor}
              plyCount={plyCount}
              onSeek={seek}
              onStep={step}
              lineGoesOn={asking && offQuestion ? lineGoesOn : undefined}
              docked
            />
          }
          moveList={moveList}
          evalGraph={evalGraph}
          flaggedMoments={flaggedMoments}
          maiaPanel={maiaPanel}
          notesTrack={notesTrack}
          composer={composer}
          retry={retryBar}
        />
      </PlyOffsetContext>
    )
  }

  const splitter = (
    <ColumnSplitter
      label={t`Moves column width`}
      onResizeStart={startResize}
      onResize={resize}
      onResizeEnd={endResize}
      onReset={resetWidth}
    />
  )

  return (
    <PlyOffsetContext value={line.offset}>
      {chrome}
      {analysisRequest.setupDialog}
      {analyseDialog}
      {practiceDialog}
      {removeDialog}
      {studioMenu.dialog}

      {/*
        The screen's own heading, across the whole workspace: what the game is, and what has
        been done to it. Everything under it is the pane matrix, and the rule this bar draws
        is that matrix's top edge.
      */}
      {header}

      <GameColumns
        single={single}
        board={board}
        splitter={splitter}
        rowRef={columnsRef}
        columnRef={columnRef}
        width={movesWidth}
        movesTrack={MOVES_TRACKS.get(rightStep ?? 0) ?? 17}
        practice={practiceBar}
        retry={retryBar}
        engine={maiaPanel}
        moves={movesCell}
        track={notesTrack}
        folded={fold.notes ? 'track' : fold.moves ? 'moves' : null}
        composer={composer}
        graph={evalGraph}
      />
    </PlyOffsetContext>
  )
}
