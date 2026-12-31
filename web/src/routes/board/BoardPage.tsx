import type { Api } from '@lichess-org/chessground/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, FlipVertical2, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { InfiniteAnalysisPanel } from '@/components/analysis/InfiniteAnalysisPanel'
import { StatusDot } from '@/components/badges/StatusDot'
import { Board, type BoardOrientation, type Square } from '@/components/board/Board'
import { BOARD_SETTINGS_ID, BoardSettingsButton } from '@/components/board/BoardSettings'
import { MiniBoard } from '@/components/board/MiniBoard'
import { PositionKnowledge } from '@/components/position-knowledge/PositionKnowledge'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { Button } from '@/components/ui/button'
import { ButtonGroup, ButtonGroupItem } from '@/components/ui/button-group'
import { Skeleton } from '@/components/ui/skeleton'
import { useStreamSession } from '@/lib/analysis'
import { TextLink } from '@/components/ui/text-link'
import {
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
import { useGame, useLiveState } from '@/lib/api/queries'
import type { LiveState } from '@/lib/api/types'
import { useLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import { useLinePreview, type HoveredLine } from '@/lib/board/useLinePreview'
import { useNotation } from '@/lib/chess/notationPrefs'
import { useEvents, useLiveUpdates } from '@/lib/events/EventsProvider'
import { useFeatures } from '@/lib/features'
import { PGN_BUTTON_ID } from '@/routes/game/components/PgnButton'
import { useBoardKeys } from '@/routes/game/useBoardKeys'
import { cn } from '@/lib/utils'

import { CoachComment } from './CoachComment'
import { LineCard } from './LineCard'
import { PromotionChooser, type PromotionPiece } from './PromotionChooser'
import { SaveAsNote } from './SaveAsNote'
import { SessionMeta } from './SessionMeta'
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

/** How long the board keeps its ring after an update, so a move is felt as well as seen. */
const FLASH_MS = 700
/** No piece moves while a move or a step is on its way, or a promotion is being chosen. */
const NO_DESTS = new Map<Square, Square[]>()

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
 * Everything that is about the assistant — on air, the queue of positions it pushed, its
 * comment, the session card, the replay of a game it showed, the socket's status in the
 * bar — is drawn only while the assistant is switched on. Off, this is a plain analysis
 * board and says nothing about an assistant at all.
 */
export function BoardPage() {
  const client = useQueryClient()
  const { assistant, repertoire } = useFeatures()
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

  const [replayPly, setReplayPly] = useState(0)
  useEffect(() => setReplayPly(state?.ply ?? 0), [state?.game_id, state?.ply, state?.position_index])
  const replay = state?.game_positions?.[replayPly]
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
  useLiveUpdates((next) => {
    if (!assistant || next.driver === 'owner') return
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
  const lastPosition = (state?.position_index ?? 0) >= (state?.position_count ?? 0) - 1
  const replayEnd = replayPly >= (state?.game_positions?.length ?? 1) - 1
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
   * its move, S opens the board settings. The keys that need a stored game behind them
   * (flagged moves, notes, Analyse game…, practice, the graphs) are left unbound and fall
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
      boardSettings: () => document.getElementById(BOARD_SETTINGS_ID)?.click(),
      // Presses the button, which says whether it worked (`PGN_BUTTON_ID`).
      copyPgn: () => document.getElementById(PGN_BUTTON_ID)?.click(),
    },
    !promotion,
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SetPageChrome
        breadcrumb={[{ label: t`Board` }]}
        actions={assistant ? <ConnectionStatus /> : undefined}
        manual="guide/board"
      />

      {/*
        The heading wraps below `lg`: "Save as note" and the flip control are the two
        things a phone still needs from this row, and squeezing them onto the same line as
        the description leaves none of the three legible. A tablet or a narrow window with
        the rail open runs out of room the same way, so it wraps there too. Below `md` it is
        also what the two forms in it hang from (`SetUpBoard`, `SaveAsNote`).

        The page's title is the bar's ("Board"), so this row is the board's status line
        rather than a second heading: what is on it and, with the assistant on, whether the
        assistant is driving it (on air, a green dot, the app's "alive"). Every control in it
        is a secondary face; none is the one primary, because the board itself is what the
        screen is for and every button here is a side door into it.
      */}
      <header className="flex flex-none items-end gap-3 px-5 pt-4.5 pb-3 max-lg:flex-wrap max-lg:gap-y-2 max-md:relative max-md:px-3">
        <div className="flex min-w-0 flex-col gap-[0.1875rem]">
          {assistant && onAir(state) ? (
            <span className="inline-flex items-center gap-1.5 text-label font-medium text-ink">
              <StatusDot tone="working" />
              <Trans>on air</Trans>
            </span>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-3 text-label text-dim">
            <span>{describeSession(state, game)}</span>
            {/* The way back for a game opened from its own page, and with the assistant off
                the only one. At the move of the game the board stands at or has left it at. */}
            {state?.game_id ? (
              <TextLink to={`/games/${state.game_id}?ply=${state.ply ?? 0}`} tone="quiet">
                <Trans>Open the game</Trans>
              </TextLink>
            ) : null}
          </p>
        </div>
        <div className="flex-1" />
        {assistant && (state?.position_count ?? 0) > 1 ? (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={control.isPending || !state?.position_index}
              title={state?.position_index ? t`The assistant's previous position` : t`Already on the assistant's first position`}
              onClick={() => control.mutate((state?.position_index ?? 0) - 1)}
            >
              <ChevronLeft aria-hidden />
              <Trans>Prev</Trans>
            </Button>
            <span className="font-mono text-data text-body tabular">
              {(state?.position_index ?? 0) + 1} / {state?.position_count}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={control.isPending || lastPosition}
              title={lastPosition ? t`Already on the assistant's last position` : t`The assistant's next position`}
              onClick={() => control.mutate((state?.position_index ?? 0) + 1)}
            >
              <Trans>Next</Trans>
              <ChevronRight aria-hidden />
            </Button>
          </div>
        ) : null}
        <SetUpBoard disabled={busy} />
        <Button
          size="sm"
          variant="secondary"
          disabled={!active || busy}
          title={active ? t`Back to the starting position` : t`The board is at the starting position`}
          onClick={() => control.mutate(null)}
        >
          <RotateCcw aria-hidden />
          <Trans>Reset</Trans>
        </Button>
        <SaveAsNote
          active={active}
          moves={state?.game_id ? null : notate(state?.movetext ?? '')}
          note={state?.note_id ? { id: state.note_id, saved: state.note_saved === true } : null}
          busy={busy}
          onUpdate={() => update.mutate()}
        />
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setFlipped((value) => !value)}
          aria-label={t`Flip the board`}
          title={t`Flip the board`}
        >
          <FlipVertical2 aria-hidden />
          <Trans>Flip</Trans>
        </Button>
        {/* The game page's own gear: notation, arrows, sound, and the rest of the line
            preview's settings (how many plies, the colours, the playthrough's tempo). */}
        <BoardSettingsButton />
      </header>

      {failure ? (
        <p role="alert" className="bb-error mx-5 mb-3 max-md:mx-3">
          {failure}
        </p>
      ) : null}
      {/*
        Board over rail below `md`, in one scroller. The desktop shape is a board sized to
        the viewport height beside a rail that scrolls on its own; on a phone the height
        cap makes the board a stamp and two independent scrollers make the analysis
        unreachable, so the row becomes a column and the page takes the scrolling.
      */}
      <div className="flex min-h-0 flex-1 gap-4 px-5 pb-4.5 max-md:flex-col max-md:gap-3 max-md:overflow-y-auto max-md:px-3">
        <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center max-md:flex-none">
          {live.isPending ? (
            <Skeleton
              className="aspect-square w-full max-w-[min(100%,calc(100dvh-11.875rem))] max-md:max-w-full"
              data-testid="live-loading"
            />
          ) : live.isError ? (
            <div className="max-w-md rounded-xl border border-blunder/28 bg-blunder/5 px-4 py-6 text-center">
              <p className="text-data text-blunder">
                <Trans>The board could not be read.</Trans>
              </p>
              <p className="mt-1 font-mono text-label text-blunder/80">{live.error.message}</p>
            </div>
          ) : (
            <div
              className={cn(
                // The height cap keeps the board inside a desktop viewport that never
                // scrolls; below `md` the page scrolls, so the board takes the full width.
                'relative w-full max-w-[min(100%,calc(100dvh-11.875rem))] rounded-md transition-shadow duration-300 max-md:max-w-full',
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
                shapes={preview.shapes}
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

        {/*
          The rail beside the board, top to bottom: the moves (what has been played and the
          steps along it), the engine, then whatever else reads the position — a side panel
          goes straight under the engine and takes `useBoardFen()` (or `fen` here) as its
          position — and last the assistant's cards, which are there only while it is on.
          The one exception is what the assistant has just said about this position: with
          four cards above it that comment sat below the fold, so while there is one it
          leads the rail, and the empty Coach card keeps its place at the bottom.
        */}
        <aside className="flex w-[21.25rem] flex-none flex-col gap-4 overflow-y-auto max-md:w-full max-md:overflow-visible">
          {assistant && state?.text ? (
            <CoachComment text={state.text} updatedAt={state.updated_at} />
          ) : null}
          <LineCard
            state={state}
            pending={busy}
            onStep={go}
            onGoTo={goToMove}
            onPromote={(id) => promote.mutate(id)}
            onRemove={(id, after) => removal.mutate({ id, after })}
          />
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
            // In the rail it is a card like the ones under it, rather than the hairline
            // strip it is when it hangs off the bottom of the game page's move list.
            className="rounded-xl border border-line"
          />
          {/* What the library already holds on this position — notes, the owner's games
              that reached it, and the repertoire while that is switched on — following
              the board as it moves. */}
          <PositionKnowledge fen={fen} repertoire={repertoire} />
          {/* The replay card steps through the game the assistant put on the board. Its
              ◀ ▶ are one "do one of these" group, and the move under the cursor wears the
              move list's current look (the blue fill and its ring), so it reads as the game
              screen's move list does. */}
          {assistant && active && replay ? (
            <section className="flex flex-col gap-3 rounded-xl border border-line p-3">
              <h2 className="text-data font-semibold text-ink">
                <Trans>Game replay</Trans>
              </h2>
              <MiniBoard fen={replay.fen} lastMove={replay.uci} orientation={orientation} size="100%" label={t`Referenced game position`} />
              <div className="flex items-center justify-between gap-2">
                <ButtonGroup label={t`Step through the game`}>
                  <ButtonGroupItem
                    aria-label={t`Previous game move`}
                    title={replayPly === 0 ? t`Already at the start` : t`Previous game move`}
                    disabled={replayPly === 0}
                    onClick={() => setReplayPly((ply) => ply - 1)}
                  >
                    <ChevronLeft aria-hidden />
                  </ButtonGroupItem>
                  <ButtonGroupItem
                    aria-label={t`Next game move`}
                    title={replayEnd ? t`Already at the last move` : t`Next game move`}
                    disabled={replayEnd}
                    onClick={() => setReplayPly((ply) => ply + 1)}
                  >
                    <ChevronRight aria-hidden />
                  </ButtonGroupItem>
                </ButtonGroup>
                <span className="font-mono text-data text-body tabular">
                  <Trans>Ply {replayPly}</Trans>
                </span>
              </div>
              <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto" aria-label={t`Game moves`}>
                {state?.game_positions?.map((position) => (
                  <button
                    type="button"
                    key={position.ply}
                    aria-current={position.ply === replayPly ? 'step' : undefined}
                    className={cn(
                      'rounded-sm px-1.5 py-1 font-mono text-data transition-colors',
                      position.ply === replayPly
                        ? 'bg-selected text-bright ring-1 ring-accent-teal/55 ring-inset'
                        : 'text-soft hover:bg-raised hover:text-ink',
                    )}
                    onClick={() => setReplayPly(position.ply)}
                  >
                    {position.ply === 0 ? t`Start` : `${Math.ceil(position.ply / 2)}${position.ply % 2 ? '.' : '…'} ${notate(position.san ?? '')}`}
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          {assistant && !state?.text ? <CoachComment text={null} updatedAt={state?.updated_at} /> : null}
          {assistant && state && active ? <SessionMeta state={state} game={game} /> : null}
          {followed.isError ? (
            <p className="rounded-lg border border-mistake/28 bg-mistake/5 px-3 py-2.5 text-data text-mistake">
              <Trans>The followed game could not be read — {followedError}</Trans>
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
