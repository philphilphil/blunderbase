import type { Api } from '@lichess-org/chessground/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Trans, useLingui } from '@lingui/react/macro'
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FlipVertical2,
  PencilLine,
  RotateCcw,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { InfiniteAnalysisPanel } from '@/components/analysis/InfiniteAnalysisPanel'
import { StatusDot } from '@/components/badges/StatusDot'
import { Board, type BoardOrientation, type Square } from '@/components/board/Board'
import { BOARD_SETTINGS_ID, BoardSettingsButton } from '@/components/board/BoardSettings'
import { NO_DRAWINGS, toDrawShapes, toNoteShapes } from '@/components/board/noteShapes'
import { PositionKnowledge, type KnowledgeKind } from '@/components/position-knowledge/PositionKnowledge'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { Button } from '@/components/ui/button'
import { ToolBar, ToolStep, ToolSteps } from '@/components/ui/tool-bar'
import { Skeleton } from '@/components/ui/skeleton'
import { TextLink } from '@/components/ui/text-link'
import { liveScore, useStreamSession } from '@/lib/analysis'
import {
  getLivePgn,
  goToLiveMove,
  playLiveLine,
  playLiveMove,
  promoteLiveLine,
  removeLiveMoves,
  resetLive,
  selectLivePosition,
  stepLiveLine,
  updateLiveNote,
} from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'
import { useGame, useLiveState, useNoteTags, usePositionKnowledge } from '@/lib/api/queries'
import type { LiveState } from '@/lib/api/types'
import { useLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import { useLinePreview, type HoveredLine } from '@/lib/board/useLinePreview'
import { whiteWinPercent } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { QUICK_MARKS } from '@/lib/chess/noteSymbols'
import { useEvents, useLiveUpdates } from '@/lib/events/EventsProvider'
import { useFeatures } from '@/lib/features'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { useIsMobile, useSinglePane } from '@/lib/ui/media'
import { useWidthStep } from '@/lib/ui/useWidthStep'
import { useBoardColumn, type BoardScreen } from '@/lib/ui/useBoardColumn'
import { cn } from '@/lib/utils'
import { ColumnSplitter } from '@/routes/game/components/ColumnSplitter'
import { EvalBar } from '@/routes/game/components/EvalBar'
import { NoteComposer } from '@/routes/game/components/NoteComposer'
import { NoteList } from '@/routes/game/components/NotesTrack'
import { PaneTab, PaneTabList } from '@/routes/game/components/PaneTabList'
import { TAB_ROW } from '@/routes/game/components/paneTabs'
import { PGN_BUTTON_ID, PgnButton } from '@/routes/game/components/PgnButton'
import { targetHasMove } from '@/routes/game/notesModel'
import { useBoardKeys } from '@/routes/game/useBoardKeys'
import { useComposerFocus } from '@/routes/game/useComposerFocus'

import { AssistantPane, hasSomething } from './AssistantPane'
import { MoveTable } from './MoveTable'
import { PromotionChooser, type PromotionPiece } from './PromotionChooser'
import { SaveAsNote } from './SaveAsNote'
import { SetUpBoard } from './SetUpBoard'
import {
  boardArrows,
  boardFen,
  boardSquares,
  describeSession,
  destsFor,
  fenAfter,
  isPromotion,
  onAir,
  orientationFor,
} from './live'
import type { BoardNoteRow } from './boardNotes'
import { useBoardNotes } from './useBoardNotes'

/** How long the board keeps its ring after an update, so a move is felt as well as seen. */
const FLASH_MS = 700
/** No piece moves while a move or a step is on its way, or a promotion is being chosen. */
const NO_DESTS = new Map<Square, Square[]>()

/**
 * The board column is as wide as the board the window's height leaves room for, and the divider
 * can only make it smaller. The two together: 8.375rem of title bar, status line, buttons and
 * padding above and below the board, less the 3.25rem of padding and evaluation bar beside it.
 */
const SCREEN: BoardScreen = {
  key: 'blunderbase.analysisBoardWidth',
  chromeRem: 5.125,
  spentRem: 0.6875,
}
/** What a drag leaves the panes beside it: room for one, with tabs. */
const PANES_REM = 20
/** From where there are two side by side, as in game review (`GamePage`). */
const TWO_PANES = { mouse: 26.875, touch: 32 }
const PANE_STEPS = [TWO_PANES.mouse, TWO_PANES.touch]

/** What a tab beside or under the board can show. */
type BoardTab = 'moves' | 'engine' | 'notes' | KnowledgeKind

/** Whose move a FEN says it is. */
function turnOf(fen: string | null): BoardOrientation {
  return fen?.split(' ')[1] === 'b' ? 'black' : 'white'
}

/** The half-move count a FEN stands at, from its move number and side to move. */
function plyOf(fen: string): number {
  const fields = fen.split(' ')
  const number = Number.parseInt(fields[5] ?? '1', 10) || 1
  return (number - 1) * 2 + (fields[1] === 'b' ? 1 : 0)
}

/**
 * The socket's state, in the bar: a status word with its dot and no box, because it is a
 * fact about the connection and a bordered pill beside the bar's buttons read as one more
 * button. Green is alive (the dot grammar every status in the app uses), amber while it
 * connects, red while it is down.
 */
function ConnectionStatus() {
  const { status, reconnects } = useEvents()
  const { t } = useLingui()
  const label =
    status === 'open'
      ? reconnects > 0
        ? t`live · reconnected ${reconnects}×`
        : t`live`
      : status === 'connecting'
        ? t`connecting`
        : t`offline — retrying`
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-label whitespace-nowrap',
        status === 'open'
          ? 'text-soft'
          : status === 'connecting'
            ? 'text-mistake'
            : 'text-blunder',
      )}
    >
      <StatusDot
        tone={status === 'open' ? 'healthy' : status === 'connecting' ? 'degraded' : 'error'}
      />
      {label}
    </span>
  )
}

/**
 * The Board: an analysis board that is always there, and the one board the owner and their
 * assistant share.
 *
 * The server holds the board (`services.live`) and is the only truth about it: a piece the
 * owner drags is POSTed as a move, a step along the line is POSTed as a cursor, and what
 * comes back — and every `live.updated` the socket delivers, the assistant's moves
 * included — is written straight into the cache. So the page never polls, the assistant's
 * `get_live_state` sees what the owner played, and a move slides in because chessground is
 * reconfigured rather than rebuilt.
 *
 * It is laid out as game review is: the board flush left with its evaluation bar, a divider,
 * then the engine across the top and the moves beside what the library knows here. What the
 * window cannot hold side by side goes into tabs: under `xl` the moves join the notes, on a
 * phone the engine does too, below the board.
 *
 * Annotating is game review's too: the same mode, the same box under the moves and, while the
 * Board follows a game, the same notes (`useBoardNotes`). "Save as note…" is the other thing,
 * the whole Board put away under one text.
 *
 * What the assistant does — on air, its comment and the positions it pushed, the socket's
 * status in the bar — is drawn only while the assistant is switched on. The one thing about it
 * that is always here is its button, since nobody looks for what they do not know exists
 * (the owner, 2026-12-31); not where the installation serves no MCP to connect to.
 */
export function BoardPage() {
  const client = useQueryClient()
  const { assistant, repertoire } = useFeatures()
  const { mcp } = useRuntimeCapabilities()
  const [failure, setFailure] = useState<string | null>(null)
  const boardApi = useRef<Api | null>(null)
  const live = useLiveState()
  const state = live.data
  const fen = boardFen(state)

  // Every write answers with the whole new state, so it lands in the cache at once rather
  // than waiting for the socket's copy of the same frame.
  const landed = {
    onSuccess: (data: LiveState) => {
      setFailure(null)
      client.setQueryData(queryKeys.live(), data)
    },
    onError: (error: Error) => setFailure(error.message),
  }
  const control = useMutation({
    mutationFn: (index: number | null) => (index === null ? resetLive() : selectLivePosition(index)),
    ...landed,
  })
  const step = useMutation({ mutationFn: stepLiveLine, ...landed })
  const jump = useMutation({ mutationFn: goToLiveMove, ...landed })
  const promote = useMutation({ mutationFn: promoteLiveLine, ...landed })
  const update = useMutation({ mutationFn: updateLiveNote, ...landed })
  const removal = useMutation({
    mutationFn: ({ id, after }: { id: number; after: boolean }) => removeLiveMoves(id, after),
    ...landed,
  })
  const move = useMutation({
    mutationFn: playLiveMove,
    ...landed,
    onError: (error: Error) => {
      setFailure(error.message)
      // chessground has already moved the piece; put it back where the server says it is.
      setDragged(null)
      boardApi.current?.set({ fen })
    },
  })
  /*
   * The move the owner has just dragged, drawn until the server's answer arrives.
   *
   * Without it the board is handed the old position again the moment the write starts
   * (the page re-renders to lock the pieces), so the piece jumped back to where it came
   * from and then slid out a second time when the answer landed. It is tagged with the
   * position it was played in and only counts while that is still the server's position:
   * once the answer is in the cache the tag no longer matches and the real state is drawn,
   * which is the same board, so nothing moves. It is dropped as soon as the position has
   * moved on (the effect below): kept, it came back to life whenever the board returned
   * to the position it was played in — a take-back, Reset, the assistant — and drew the
   * move over a position the server no longer held.
   */
  const [dragged, setDragged] = useState<{ base: string; fen: string; uci: string } | null>(null)
  // An engine line clicked in the panel: the whole line in one write, standing after the
  // move that was clicked, the way the game page enters a line.
  const line = useMutation({
    mutationFn: ({ ucis, stand }: { ucis: string[]; stand: number }) => playLiveLine(ucis, stand),
    ...landed,
  })
  const busy =
    move.isPending ||
    step.isPending ||
    jump.isPending ||
    promote.isPending ||
    removal.isPending ||
    control.isPending ||
    update.isPending ||
    line.isPending

  /*
   * The hovered engine line, drawn on the board the way the game page draws it: one state
   * here, `useLinePreview` to turn it into a transient position and its shapes, under the
   * owner's own preview settings. It never touches the server: a preview is the reader
   * looking, and the shared board (and the assistant reading it) only moves on a click.
   */
  const [hover, setHover] = useState<HoveredLine | null>(null)
  const previewPrefs = useLinePreviewPrefs()

  const [flipped, setFlipped] = useState(false)
  const [flash, setFlash] = useState(false)
  const [promotion, setPromotion] = useState<{ orig: string; dest: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { t } = useLingui()
  const notate = useNotation()

  const followed = useGame(state?.game_id ?? 0, {}, { enabled: Boolean(state?.game_id) })
  const game = followed.data?.game
  // Named so the sentence it goes in stays one message with one placeholder.
  const followedError = followed.error?.message

  // The ring says "the board moved under you". A move the owner made themselves is not
  // news, and with the assistant off nothing else moves it.
  /** Whether the Assistant's pane is open where the owner said so; null leaves it to whether
   *  there is something in it. */
  const [assistantOpen, setAssistantOpen] = useState<boolean | null>(null)
  const said = useRef<string | null>(null)
  useEffect(() => {
    said.current = state?.text ?? null
  }, [state?.text])
  useLiveUpdates((next) => {
    if (!assistant || next.driver === 'owner') return
    // New words open a pane that was closed over the old ones.
    if (next.text && next.text !== said.current) setAssistantOpen(null)
    setFlash(true)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(() => setFlash(false), FLASH_MS)
  })
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  const active = state?.active === true
  const orientation: BoardOrientation = orientationFor(game, flipped)
  const turn = fen.split(' ')[1] === 'b' ? 'black' : 'white'
  const dests = useMemo(() => destsFor(fen), [fen])
  const cursor = active ? (state?.line_cursor ?? 0) : 0
  const lineLength = active ? (state?.line_moves?.length ?? 0) : 0
  // The ply is only the preview's numbering (its caption, the badges on its arrows).
  const preview = useLinePreview(fen, hover, previewPrefs, plyOf(fen))
  const previewing = preview.fen !== null
  const { mutate: enter } = line
  const playLine = useCallback(
    (ucis: string[], index: number) => {
      if (ucis.length === 0 || busy) return
      setHover(null)
      enter({ ucis, stand: Math.min(index + 1, ucis.length) })
    },
    [busy, enter],
  )

  const { mutate: send } = move
  const play = useCallback(
    (uci: string) => {
      const after = fenAfter(fen, uci)
      setDragged(after ? { base: fen, fen: after, uci } : null)
      send(uci)
    },
    [fen, send],
  )
  const shown = dragged && dragged.base === fen ? dragged : null
  useEffect(() => {
    if (dragged && dragged.base !== fen) setDragged(null)
  }, [dragged, fen])
  const { mutate: go } = step
  const onMove = useCallback(
    (orig: string, dest: string) => {
      if (isPromotion(fen, orig, dest)) {
        setPromotion({ orig, dest })
        return
      }
      play(`${orig}${dest}`)
    },
    [fen, play, setPromotion],
  )
  const choosePromotion = useCallback(
    (piece: PromotionPiece) => {
      if (promotion) play(`${promotion.orig}${promotion.dest}${piece}`)
      setPromotion(null)
    },
    [promotion, play, setPromotion],
  )
  const cancelPromotion = useCallback(() => {
    setPromotion(null)
    boardApi.current?.set({ fen })
  }, [fen, setPromotion])

  // The board always has a position, the initial one while nobody has set anything up, so
  // the engine has something to search unless the game on the board is over.
  const gamePly = state?.game_id ? (state.ply ?? null) : null
  const stream = useStreamSession({
    surface: 'live',
    fen,
    gameId: state?.game_id ?? null,
    ply: gamePly,
  })

  /*
   * The game view's keyboard, from the same table (`lib/ui/shortcuts.ts`) through the same
   * hook, so a key means on this board what it means on that one: the arrows and Home / End
   * walk the line, ⇧ takes five moves, F flips, E starts and stops the engine, Space plays
   * its move, N annotates, S opens the board settings. The keys that need a stored game behind them
   * (flagged moves, Analyse game…, practice, the graphs) are left unbound and fall
   * through. Off while a promotion is being chosen; a step while the last one is still on
   * its way is dropped, which is also what keeps a held key from queueing a burst.
   */
  const walk = useCallback(
    (to: number) => {
      const target = Math.max(0, Math.min(lineLength, to))
      if (busy || target === cursor) return
      go(target)
    },
    [busy, cursor, lineLength, go],
  )
  // The same rule as a step's: a click while a write is on its way is dropped. Kept in a ref,
  // so that a write starting and landing does not hand every row of moves a new callback.
  const occupied = useRef(busy)
  useEffect(() => {
    occupied.current = busy
  })
  const { mutate: standAfter } = jump
  const goToMove = useCallback(
    (id: number) => {
      if (!occupied.current) standAfter(id)
    },
    [standAfter],
  )
  const mobile = useIsMobile()
  /** One pane beside the board and not two: by the room there is for them, as in a game. */
  const [measurePanes, room] = useWidthStep(PANE_STEPS)
  const single = useSinglePane(room, TWO_PANES)
  const narrow = mobile || single !== null
  /** The board over the tabs on a tablet held upright. */
  const under = single === 'under'
  /** Nothing but tabs beside or under the board, the engine and the note box in them too. */
  const oneStrip = mobile || under || single === 'tabs'
  // What was chosen can be gone, on a wider window or with the repertoire switched off, and is
  // back when that is. Until then the first tab stands in.
  const [picked, setPicked] = useState<BoardTab>('moves')

  /*
   * Annotating, as in game review (`GamePage`): a mode with the box under the moves, and on a
   * phone over the board, clear of the keyboard. What is drawn on the board while the box is
   * there is the note's; without it an arrow is a thought that goes with the next move.
   */
  const notes = useBoardNotes(state, fen)
  const tagNames = (useNoteTags().data ?? []).map((row) => row.tag)
  const [annotating, setAnnotating] = useState(false)
  const composer = useComposerFocus()
  const { focus: focusComposer } = composer
  /** Tabs under the board with the box in one of them, which a phone has over the board. */
  const boxInTab = oneStrip && !mobile
  const writeNote = useCallback(() => {
    setAnnotating(true)
    if (boxInTab) setPicked('notes')
    focusComposer()
  }, [boxInTab, focusComposer])
  // The phone's box opens at the top of a page that may be scrolled down.
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (mobile && annotating && scroller.current) scroller.current.scrollTop = 0
  }, [annotating, mobile])
  /** A note of the list: to its move, and into the box where the box can rewrite it. */
  const { pick: pickNote } = notes
  const openNote = (row: BoardNoteRow) => {
    if (busy) return
    if (row.moveId === null) walk(0)
    else if (row.moveId !== state?.at) goToMove(row.moveId)
    if (row.elsewhere) return
    pickNote(row.note.id)
    writeNote()
  }
  const boxInSight = annotating && (!boxInTab || picked === 'notes')
  const { boxPlace, place: notePlace } = notes
  useEffect(() => {
    boxPlace.current = boxInSight ? notePlace : null
    return () => {
      boxPlace.current = null
    }
  }, [boxInSight, boxPlace, notePlace])
  /** Where the touch switch for drawing was turned on. It ends with the move it was for. */
  const [drawingAt, setDrawingAt] = useState<string | null>(null)
  if (drawingAt !== null && (drawingAt !== notePlace || !boxInSight)) setDrawingAt(null)
  const keepsDrawing = boxInSight && notes.ready
  const { shapes: noted } = notes.content
  const drawn = useMemo(() => toDrawShapes(noted), [noted])
  const shapes = useMemo(
    () => (previewing || keepsDrawing ? preview.shapes : [...drawn, ...preview.shapes]),
    [drawn, keepsDrawing, preview.shapes, previewing],
  )
  const canMark = boxInSight && notes.ready && targetHasMove(notes.target)

  const best = stream.snapshot?.lines[0]?.pv
  useBoardKeys(
    {
      step: (delta) => walk(cursor + delta),
      seekStart: () => walk(0),
      seekEnd: () => walk(lineLength),
      flip: () => setFlipped((value) => !value),
      toggleEngine: () => stream.setEnabled(!stream.enabled),
      // The engine's own move, with the rest of its line kept ahead — a click on the
      // line's first move. Unbound while there is no line, so Space stays the browser's.
      playBest: best && best.length > 0 ? () => playLine(best, 0) : undefined,
      note: writeNote,
      mark: canMark ? (index) => notes.toggleMark(QUICK_MARKS[index]!) : undefined,
      exitLine: annotating ? () => setAnnotating(false) : undefined,
      boardSettings: () => document.getElementById(BOARD_SETTINGS_ID)?.click(),
      // Presses the button, which says whether it worked (`PGN_BUTTON_ID`).
      copyPgn: () => document.getElementById(PGN_BUTTON_ID)?.click(),
    },
    !promotion,
  )

  const score = liveScore(stream.snapshot, fen)
  const boardColumn = useBoardColumn(PANES_REM, SCREEN)
  const known = usePositionKnowledge(fen).data
  const tabs: { name: BoardTab; label: string; count?: number }[] = [
    ...(narrow ? [{ name: 'moves' as const, label: t`Moves` }] : []),
    ...(oneStrip ? [{ name: 'engine' as const, label: t`Engine` }] : []),
    { name: 'notes', label: t`Notes`, count: notes.rows?.length },
    { name: 'games', label: t`Games`, count: known?.games.total },
    ...(repertoire ? [{ name: 'repertoire' as const, label: t`Repertoire` }] : []),
  ]
  const tab = tabs.some(({ name }) => name === picked) ? picked : tabs[0]!.name

  const pgn = (
    <PgnButton pgn={active && (state?.tree?.length ?? 0) > 0 ? getLivePgn : undefined} />
  )
  const moves = (
    <MoveTable
      state={state}
      signs={notes.signs}
      onGoTo={goToMove}
      onPromote={(id) => promote.mutate(id)}
      onRemove={(id, after) => removal.mutate({ id, after })}
    />
  )
  const engine = (
    <InfiniteAnalysisPanel
      stream={stream}
      fen={fen}
      ply={gamePly}
      onHoverLine={setHover}
      onStepPreview={preview.step}
      previewLine={preview.line}
      previewPly={preview.ply}
      onPlayLine={playLine}
      orientation={orientation}
    />
  )
  const spoken = assistant && hasSomething(state)
  const words =
    assistantOpen ?? spoken ? (
      <AssistantPane
        state={state}
        enabled={assistant}
        pending={control.isPending}
        onPosition={(index) => control.mutate(index)}
        className={cn('border-edge-strong', oneStrip ? 'border-b' : 'border-t')}
      />
    ) : null
  const noteBox = (
    <NoteComposer
      // One box for each place, so what is typed stays with the move it was typed on.
      key={notePlace}
      target={notes.target}
      content={notes.content}
      note={notes.note}
      waiting={!notes.ready}
      knownTags={tagNames}
      {...notes.symbols.box}
      onWrite={notes.write}
      onToggleSymbol={notes.toggleMark}
      onDelete={notes.clear}
      onClose={composer.blur}
      onDone={() => setAnnotating(false)}
      opensUp={!oneStrip}
      canDraw={keepsDrawing}
      drawing={drawingAt === notePlace}
      onDrawing={(on) => setDrawingAt(on ? notePlace : null)}
      carry={composer.carry}
      className={
        oneStrip ? 'flex-none border-b border-line' : 'flex-none border-t border-edge-strong'
      }
    />
  )
  const tabbed = (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <div className={cn(TAB_ROW, '@container pr-1 max-md:h-[2.5rem] max-md:border-t max-md:pr-0')}>
        <PaneTabList label={t`Board panels`} className="min-w-0 max-md:flex-1">
          {tabs.map(({ name, label, count }) => (
            <PaneTab
              key={name}
              id={`board-tab-${name}`}
              controls="board-tab-panel"
              selected={tab === name}
              onSelect={() => setPicked(name)}
              count={mobile || !count ? undefined : count}
              // On the narrowest strip the count goes (the one element in a tab) and the
              // names stand closer, so the last tab is not cut off.
              className="px-2.5 whitespace-nowrap @max-[16rem]:px-1 @max-[16rem]:*:hidden max-md:flex-1 max-md:justify-center max-md:px-1"
            >
              {label}
            </PaneTab>
          ))}
        </PaneTabList>
      </div>
      <div
        id="board-tab-panel"
        role="tabpanel"
        aria-labelledby={`board-tab-${tab}`}
        className="flex min-h-0 flex-1 flex-col md:pb-[env(safe-area-inset-bottom,0rem)]"
      >
        {tab === 'moves' ? (
          <>
            {/* In one strip of tabs the assistant's words lead the tab that is open first: at the
                foot of the page they would cost the moves their room under every tab. */}
            {oneStrip ? words : null}
            {moves}
          </>
        ) : tab === 'engine' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">{engine}</div>
        ) : (
          <>
            {boxInTab && boxInSight && tab === 'notes' ? noteBox : null}
            {tab === 'notes' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                {notes.rows ? (
                  <NoteList
                    notes={notes.rows}
                    activeNoteId={notes.note?.id ?? null}
                    onSelect={openNote}
                    empty={t`No notes on these moves yet.`}
                  />
                ) : null}
              </div>
            ) : (
              <PositionKnowledge fen={fen} show={tab} className="min-h-0 flex-1 overflow-y-auto" />
            )}
          </>
        )}
      </div>
    </section>
  )

  /** The steps along the line the board is in; ← and → do the same from the keyboard. */
  const steps = (
    <ToolSteps label={t`Move navigation`}>
      <ToolStep
        minor
        aria-label={t`Back to the start`}
        title={t`Back to the start`}
        disabled={busy || cursor === 0}
        onClick={() => walk(0)}
      >
        <ChevronsLeft aria-hidden />
      </ToolStep>
      <ToolStep
        aria-label={t`Take back`}
        title={cursor === 0 ? t`Already at the start` : t`Take back (←)`}
        disabled={busy || cursor === 0}
        onClick={() => walk(cursor - 1)}
      >
        <ChevronLeft aria-hidden />
      </ToolStep>
      <ToolStep
        aria-label={t`Forward`}
        title={cursor >= lineLength ? t`Nothing ahead` : t`Forward (→)`}
        disabled={busy || cursor >= lineLength}
        onClick={() => walk(cursor + 1)}
      >
        <ChevronRight aria-hidden />
      </ToolStep>
      <ToolStep
        minor
        aria-label={t`To the end`}
        title={t`To the end`}
        disabled={busy || cursor >= lineLength}
        onClick={() => walk(lineLength)}
      >
        <ChevronsRight aria-hidden />
      </ToolStep>
    </ToolSteps>
  )
  const on = describeSession(state, game)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SetPageChrome
        breadcrumb={[{ label: t`Board` }]}
        actions={assistant ? <ConnectionStatus /> : undefined}
        manual="guide/board"
      />

      {/* A phone too short for the board and a few rows under it scrolls the page. */}
      <div
        ref={scroller}
        className={cn(
          'flex min-h-0 flex-1 max-md:flex-col max-md:overflow-y-auto',
          under && 'flex-col',
        )}
      >
        {mobile && annotating ? noteBox : null}
        {/*
          The page's title is the bar's ("Board"), so the line over the board is its status:
          what is on it and, with the assistant on, whether the assistant is driving it (on air,
          a green dot, the app's "alive"). The two buttons at its end change how the board is
          drawn; the ones under it change what is on it.

          The column's width is the board's (`SCREEN`), so the divider stands against the board
          instead of at the end of an empty strip. On a window too narrow for that the board
          gives way first, as on the Explorer (`boardColumns.ts`), down to 20rem.
        */}
        <div
          {...boardColumn.column}
          data-testid="board-column"
          className={cn(
            '@container flex min-h-0 flex-col gap-2 bg-surface px-3.5 py-2.5 max-md:px-2 max-md:py-2',
            mobile || under
              ? 'min-w-0 flex-none'
              : 'min-w-[min(20rem,50%)] shrink-[999] grow-0 basis-[min(var(--board-column,100dvh),max(28.75rem,calc(100dvh-5.125rem)))]',
            // Centred with the board, so the lines over and under it end where it does.
            under && 'mx-auto w-[min(100%,calc(100dvh-27rem))]',
            // Too low for board and bar: the board is fit to play on, and the column scrolls.
            single === 'tabs' && 'overflow-y-auto',
          )}
        >
          {/* On a phone the line gives way to the note box, as the game's header does. */}
          <div
            className={cn(
              'flex h-control-sm flex-none items-center gap-2.5',
              annotating && 'max-md:hidden',
            )}
          >
            {assistant && onAir(state) ? (
              <span className="inline-flex flex-none items-center gap-1.5 text-label font-medium text-ink">
                <StatusDot tone="working" />
                <Trans>on air</Trans>
              </span>
            ) : null}
            <p
              // The narrowest row has room for one of the two, and the link says there is a game.
              className={cn(
                'min-w-0 truncate text-label text-dim',
                state?.game_id && '@max-[18rem]:hidden',
              )}
              title={on}
            >
              <span className="text-soft">{on}</span>
              {game?.opening ? <span className="max-md:hidden"> · {game.opening}</span> : null}
            </p>
            {/* The way back for a game opened from its own page, and with the assistant off
                the only one. At the move of the game the board stands at or has left it at. */}
            {state?.game_id ? (
              <TextLink
                to={`/games/${state.game_id}?ply=${state.ply ?? 0}`}
                tone="quiet"
                className="flex-none text-label @max-[18rem]:min-w-0 @max-[18rem]:shrink @max-[18rem]:overflow-hidden @max-[18rem]:whitespace-nowrap"
              >
                <Trans>Open the game</Trans>
              </TextLink>
            ) : null}
            <div className="flex-1" />
            {/* On the Moves strip where there is one; beside tabs it would leave with its tab. */}
            {narrow ? pgn : null}
            {mcp ? (
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={words !== null}
                onClick={() => {
                  setAssistantOpen(words === null)
                  // In one strip of tabs its words stand in the Moves tab.
                  if (oneStrip) setPicked('moves')
                }}
                aria-label={t`Assistant`}
                title={t`What your AI assistant writes about this Board`}
                className="flex-none"
              >
                <Bot aria-hidden />
                <span className="@max-[24rem]:hidden">
                  <Trans>Assistant</Trans>
                </span>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setFlipped((value) => !value)}
              aria-label={t`Flip the board`}
              title={t`Flip the board (F)`}
              className="flex-none"
            >
              <FlipVertical2 aria-hidden />
              <span className="@max-[36rem]:hidden">
                <Trans>Flip</Trans>
              </span>
            </Button>
            {/* The game page's own gear: notation, arrows, sound, and the rest of the line
                preview's settings (how many plies, the colours, the playthrough's tempo). */}
            <BoardSettingsButton />
          </div>

          {failure ? (
            <p role="alert" className="bb-error flex-none">
              {failure}
            </p>
          ) : null}
          {followed.isError ? (
            <p className="flex-none rounded-lg border border-mistake/28 bg-mistake/5 px-3 py-2 text-data text-mistake">
              <Trans>The followed game could not be read — {followedError}</Trans>
            </p>
          ) : null}

          {/*
            The board is as big as the width allows, and gives height back when a message or a
            second line of buttons needs it: the box asks for the square and may shrink, and
            the board in it takes the smaller of the box's two sides (`cqw`, `cqh`). So nothing
            here has to know how tall the rows around it are. On a phone the page may scroll,
            and the board keeps the full width unless that leaves too little under it.
          */}
          <div
            className={cn(
              'w-full',
              oneStrip
                ? 'flex-none'
                : 'min-h-0 shrink basis-[calc(100cqw-1.5rem)] [container-type:size]',
            )}
          >
            <div
              className={cn(
                'flex gap-2.5 max-md:gap-1.5',
                mobile
                  ? annotating
                    ? // The bar stays in the window under the box: the titlebar, box and bar.
                      'mx-auto w-[min(100%,max(14rem,calc(100dvh-20rem)))]'
                    : 'mx-auto w-[min(100%,max(17rem,calc(100dvh-23rem)))]'
                  : oneStrip
                    ? 'w-full'
                    : 'w-[min(100cqw,calc(100cqh+1.5rem))]',
              )}
            >
              <EvalBar
                win={score ? whiteWinPercent(score) : null}
                score={score}
                pending={!score && (stream.phase === 'opening' || stream.phase === 'running')}
                orientation={orientation}
                className="self-stretch"
              />
              {live.isPending ? (
                <Skeleton
                  className="aspect-square min-w-0 flex-1"
                  data-testid="live-loading"
                />
              ) : live.isError ? (
                <div className="min-w-0 flex-1 self-start rounded-xl border border-blunder/28 bg-blunder/5 px-4 py-6 text-center">
                  <p className="text-data text-blunder">
                    <Trans>The board could not be read.</Trans>
                  </p>
                  <p className="mt-1 font-mono text-label text-blunder/80">{live.error.message}</p>
                </div>
              ) : (
                <div
                  className={cn(
                    'relative min-w-0 flex-1 rounded-md transition-shadow duration-300',
                    flash && 'shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--bb-accent)_55%,transparent)]',
                  )}
                >
                  <Board
                    ref={boardApi}
                    // A previewed line stands in for the position while it is pointed at; the
                    // assistant's marks belong to the real position and step aside for it.
                    fen={preview.fen ?? shown?.fen ?? fen}
                    orientation={orientation}
                    lastMove={
                      previewing
                        ? preview.lastMove
                        : shown
                          ? shown.uci.slice(0, 4)
                          : active
                            ? state?.last_move
                            : null
                    }
                    arrows={previewing || preview.shapes.length > 0 ? [] : boardArrows(state)}
                    squares={previewing ? [] : boardSquares(state)}
                    shapes={shapes}
                    drawings={keepsDrawing ? (previewing ? NO_DRAWINGS : drawn) : undefined}
                    onDraw={
                      keepsDrawing && !previewing
                        ? (kept) => notes.write({ shapes: toNoteShapes(kept) })
                        : undefined
                    }
                    drawing={keepsDrawing && !previewing && drawingAt === notePlace}
                    turnColor={previewing ? turnOf(preview.fen) : shown ? turnOf(shown.fen) : turn}
                    // The board is played on, so it is never view-only: a drag is a move, and a
                    // right-drag is the owner's own arrow over whatever the assistant drew.
                    viewOnly={false}
                    drawable
                    // No piece of a previewed position can be dragged: it is not on the board.
                    dests={busy || promotion || previewing ? NO_DESTS : dests}
                    onMove={onMove}
                    animationDuration={260}
                    className={preview.dim ? 'bb-preview-dim' : undefined}
                  >
                    {preview.caption ? (
                      // A previewed board must never be mistaken for the real one, and the
                      // caption is the only thing that says so — the game page's own chip.
                      <span className="bb-chip pointer-events-none absolute right-1.5 top-1.5 px-1.5 py-px font-mono text-meta text-soft">
                        {preview.caption}
                      </span>
                    ) : null}
                    {promotion ? (
                      <PromotionChooser
                        color={turn}
                        onChoose={choosePromotion}
                        onCancel={cancelPromotion}
                      />
                    ) : null}
                  </Board>
                </div>
              )}
            </div>
          </div>

          {/* What is done to the board on the left, the steps along the line against the moves
              on the right: the same bar as the game's. `relative` for the two forms, which hang
              off this row. */}
          <ToolBar dock className="relative flex-none">
            <SetUpBoard disabled={busy} />
            <Button
              size="tool"
              variant="ghost"
              disabled={!active || busy}
              title={active ? t`Back to the starting position` : t`The board is at the starting position`}
              onClick={() => control.mutate(null)}
            >
              <RotateCcw aria-hidden />
              <Trans context="tool bar, clears the Board: one short word">Reset</Trans>
            </Button>
            <Button
              size="tool"
              variant="ghost"
              aria-pressed={annotating}
              // The mode is worked from the board, so the button does not take the focus. On a
              // phone it goes into the text: there, opening the box is about to type.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (mobile && !annotating) return writeNote()
                setAnnotating((on) => !on)
                if (boxInTab) setPicked('notes')
              }}
              title={t`Annotate this position: comments and arrows (N)`}
            >
              <PencilLine aria-hidden />
              {mobile ? (
                <Trans context="a phone’s tool bar, turns the note box on and off: one short word">
                  Note
                </Trans>
              ) : (
                <Trans comment="Button that turns annotating the game on and off">Annotate</Trans>
              )}
            </Button>
            <SaveAsNote
              active={active}
              moves={state?.game_id ? null : notate(state?.movetext ?? '')}
              note={state?.note_id ? { id: state.note_id, saved: state.note_saved === true } : null}
              busy={busy}
              onUpdate={() => update.mutate()}
            />
            {steps}
          </ToolBar>
        </div>

        {mobile ? (
          <div
            className={cn(
              'flex flex-1 flex-col',
              // Room for the moves under the assistant's words; the page scrolls for it.
              words && tab === 'moves' ? 'min-h-[22rem]' : 'min-h-[14rem]',
            )}
          >
            {tabbed}
          </div>
        ) : (
          <>
            {under ? null : (
              <ColumnSplitter label={t`Board column width`} {...boardColumn.divider} />
            )}
            {/* What the panes ask for before the board gives way: with a mouse game review's
                widths while nobody has moved the divider, and room for one pane once somebody
                has, or under a finger. A floor and not a basis, of which the row takes a sliver,
                and a sliver under `TWO_PANES` is one pane. The same in either arrangement (`useWidthStep`), and the
                divider and this box are the same two elements in all of them, so that a drag
                outlives the change. */}
            <div
              ref={measurePanes}
              data-testid="board-panes"
              className={cn(
                'flex min-h-0 min-w-0 flex-col',
                under ? 'flex-1 border-t border-edge-strong' : 'grow basis-[20rem]',
                !under &&
                  boardColumn.column.style === undefined &&
                  'not-pointer-coarse:xl:min-w-[26.875rem] not-pointer-coarse:min-[90rem]:min-w-[30rem] not-pointer-coarse:min-[100rem]:min-w-[31rem]',
              )}
            >
              {oneStrip ? (
                tabbed
              ) : (
                <>
                  {/* Over the panes under it, for the small board that hangs off a pointed-at line. */}
                  <div className="relative z-10 flex-none border-b border-edge-strong">{engine}</div>
                  <div className="flex min-h-0 flex-1">
                    {narrow ? null : (
                      <section className="flex min-h-0 w-[min(54%,17rem)] flex-none flex-col border-r border-edge-strong bg-surface">
                        <div className={TAB_ROW}>
                          <h2 className="flex items-center px-3 text-data font-medium text-ink">
                            <Trans>Moves</Trans>
                          </h2>
                          <div className="flex-1" />
                          <span className="flex items-center">{pgn}</span>
                        </div>
                        {moves}
                      </section>
                    )}
                    <div className="flex min-h-0 min-w-0 flex-1">{tabbed}</div>
                  </div>
                  {annotating ? noteBox : null}
                  {words}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
