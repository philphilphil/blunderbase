/**
 * The two opening repertoires — White's and Black's — and the board that edits them.
 *
 * There is no separate "edit" mode and no "add move" button, because the gesture that adds
 * a move to a repertoire and the gesture that walks one are the same gesture: you play the
 * move. Dragging a piece extends the line; if that move is not yet prepared in the position
 * on the board, the page posts the whole path and the backend creates whatever is missing.
 * So the page *is* the editor, and the only thing the owner has to decide is what to play —
 * which is the only decision a repertoire is made of.
 *
 * What is prepared is a question about the position and not about the moves that led there
 * (`tree.ts`), so a line that transposes shows what the other move order prepared, and
 * adding, commenting and deleting there work on the same moves. The breadcrumb and the URL
 * keep the moves as they were walked: ← takes back the move just played, whichever order
 * the tree has it in.
 *
 * The rest follows the explorer's idiom deliberately, because the two screens are walked
 * the same way and nobody should have to learn a second set of habits:
 *
 * - The line rides in the URL (`?line=e2e4,e7e5`, `?color=white`), so any position in
 *   either tree is a link and the back button walks backwards for free. `?color` is a lens
 *   (`replace: true`) — which repertoire you are looking at is not a place you went — and
 *   switching it drops the line, because a path through one tree is not a path through the
 *   other.
 * - The board is replayed client-side from the UCI list (`routes/explorer/line.ts`); the
 *   server is asked for the tree and nothing else.
 * - Board on the left with the breadcrumb, transport and the selected move's editor under
 *   it, then any notes written on the position elsewhere (`PositionNotesCard`); the
 *   repertoire beside it, in one of two views (`viewMode.ts`): what follows the position on
 *   the board (`FromHere`, the default), or the whole colour as a tree that branches only
 *   at forks, with filters (`LinesTree`). The two columns share the explorer's widths
 *   (`lib/ui/boardColumns.ts`).
 *
 * It is a place to keep what the owner means to play next to what they actually played,
 * and deliberately no more: two trees, lines added by playing them, a comment per move.
 * There are no drills.
 *
 * Two things are on the board rather than in the pane. The continuations from the current
 * position are drawn as arrows — the main move in the strong accent brush, the sidelines
 * pale — so the repertoire is legible while walking it without reading a table. And the
 * comment editor sits under the board with the position it is about, the way
 * `PositionNotes` does on the explorer, saving itself on blur: a comment is written while
 * looking at the position, and a Save button is a thing to forget to press.
 *
 * The per-node actions (promote, delete) are under the board and act on the *selected*
 * node rather than being a pair of buttons on every row. A tree row is one target that
 * jumps the line, and a destructive control inside a row that is itself a button is how
 * somebody deletes a branch they meant to visit. Deleting takes two clicks on the same
 * button rather than a `window.confirm`, which the rest of the app does not use either.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { Api } from '@lichess-org/chessground/api'
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  FlipVertical2,
  ListTree,
  Plus,
  RefreshCw,
  RotateCcw,
  Table2,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { Board, type BoardArrow } from '@/components/board/Board'
import { PositionNotesCard } from '@/components/position-knowledge/PositionKnowledge'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { Button } from '@/components/ui/button'
import { ToolBar, ToolStep, ToolSteps } from '@/components/ui/tool-bar'
import { Segmented } from '@/components/ui/segmented'
import { TextLink } from '@/components/ui/text-link'
import { Textarea } from '@/components/ui/textarea'
import { ViewToggle, type ViewOption } from '@/components/ui/view-toggle'
import {
  useAddRepertoireLine,
  useDeleteRepertoireMove,
  useReadRepertoire,
  useRepertoire,
  useUpdateRepertoireMove,
} from '@/lib/api/queries'
import type { Color, RepertoireNode } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { toast } from '@/lib/toast'
import { BESIDE_BOARD, BOARD_COLUMN, BOARD_DIVIDER, BOARD_ROW } from '@/lib/ui/boardColumns'
import { useIsStacked } from '@/lib/ui/media'
import { isTyping } from '@/lib/ui/shortcuts'
import { useBoardColumn } from '@/lib/ui/useBoardColumn'
import { cn } from '@/lib/utils'
import { LineBreadcrumb } from '@/routes/explorer/components/LineBreadcrumb'
import { OwnFilters } from '@/routes/explorer/components/OwnFilters'
import {
  START_EPD,
  buildLine,
  epdOf,
  formatLineParam,
  parseLineParam,
  truncateTo,
  withMove,
} from '@/routes/explorer/line'
import { OWN_LENS_PARAMS, useOwnLens } from '@/routes/explorer/useOwnLens'
import { ColumnSplitter } from '@/routes/game/components/ColumnSplitter'

import { FromHere } from './FromHere'
import { LinesTree } from './LinesTree'
import { PgnTransfer } from './PgnTransfer'
import {
  byPosition,
  commentedAt,
  countNodes,
  holds,
  movesAt,
  nextFork,
  ownWay,
  playedNode,
} from './tree'
import { setRepertoireView, useRepertoireView, type RepertoireView } from './viewMode'

/** How long the `saved` mark stays up — the same two seconds `PositionNotes` uses. */
const FLASH_MS = 2000

/**
 * The two ways the right pane draws the repertoire. "From here" first: it is the default
 * and the one the page is walked in; the tree is where a line is looked up.
 */
const VIEWS: readonly ViewOption<RepertoireView>[] = [
  {
    id: 'here',
    label: msg`From here`,
    icon: Table2,
    hint: msg`The moves that follow the position on the board`,
  },
  {
    id: 'tree',
    label: msg`All lines`,
    icon: ListTree,
    hint: msg`The whole repertoire as a tree, with filters`,
  },
]

/**
 * The two sides as the colour toggle writes them: lower case, the way the explorer's
 * segments write their own options.
 */
const COLOR_WORDS: Record<Color, MessageDescriptor> = {
  white: msg({ message: 'white', context: 'repertoire toggle' }),
  black: msg({ message: 'black', context: 'repertoire toggle' }),
}

export function RepertoirePage() {
  const { t } = useLingui()
  const stacked = useIsStacked()
  // The pane's `basis` below, in rem.
  const boardColumn = useBoardColumn(24)
  const [params, setParams] = useSearchParams()

  const color: Color = params.get('color') === 'black' ? 'black' : 'white'
  const ucis = useMemo(() => parseLineParam(params.get('line')), [params])
  const line = useMemo(() => buildLine(ucis), [ucis])

  const [flipped, setFlipped] = useState(false)
  // How many line writes are queued or in flight. `add.isPending` cannot answer that: the
  // mutation is dispatched to 'success' as soon as its `onSuccess` returns, which is one
  // whole tree refetch before the answer is on screen, and it is false again between two
  // chained writes.
  const [writes, setWrites] = useState(0)
  const boardApi = useRef<Api | null>(null)
  // The longest line visited, so "forward" walks back into what was just undone.
  const trail = useRef<string[]>(ucis)

  const tree = useRepertoire(color)
  const readTree = useReadRepertoire()
  const add = useAddRepertoireLine()
  const update = useUpdateRepertoireMove()
  const remove = useDeleteRepertoireMove()

  const roots = useMemo(() => tree.data?.moves ?? [], [tree.data])
  const book = useMemo(() => byPosition(roots), [roots])
  const total = useMemo(() => countNodes(roots), [roots])
  // The moves walked, as they were played: `ucis` may end on one that is not legal.
  const walked = useMemo(() => line.steps.map((step) => step.uci), [line])
  const here = epdOf(line.fen)
  const onBook = holds(book, here)
  const continuations = movesAt(book, here)
  const fork = useMemo(() => nextFork(book, here, walked), [book, here, walked])
  // The moves the last one was chosen from, and that move itself where the repertoire has it.
  const alternatives = walked.length > 0 ? movesAt(book, line.steps.at(-2)?.epd ?? START_EPD) : []
  const current = playedNode(roots, book, line.steps)
  // Whose comment the box holds, and which move the tree marks: at the start there is
  // neither, since no move has been played to have one.
  const commented = walked.length > 0 ? commentedAt(book, here, current) : null
  const marked = current ?? commented
  const view = useRepertoireView()

  const setLine = useCallback(
    (next: readonly string[], { remember = true }: { remember?: boolean } = {}) => {
      if (remember) trail.current = [...next]
      const updated = new URLSearchParams(params)
      if (next.length === 0) updated.delete('line')
      else updated.set('line', formatLineParam(next))
      setParams(updated)
    },
    [params, setParams],
  )

  const setColor = useCallback(
    (next: Color) => {
      const updated = new URLSearchParams(params)
      updated.set('color', next)
      // The line belongs to the tree it was walked in. Carrying it across would leave the
      // two panes describing different trees — Black's moves on the right, a White line on
      // the left — and the off-book banner would then offer to write that White line into
      // the Black repertoire, which is the one click that would make it true.
      updated.delete('line')
      trail.current = []
      setParams(updated, { replace: true })
    },
    [params, setParams],
  )

  // Which of the owner's games the unprepared list counts: the explorer's lens, in its
  // own params, so a link between the two screens carries it. A lens, so `replace`.
  const setLenses = useCallback(
    (changes: Record<string, string | null>) => {
      const updated = new URLSearchParams(params)
      for (const [key, value] of Object.entries(changes)) {
        if (value) updated.set(key, value)
        else updated.delete(key)
      }
      setParams(updated, { replace: true })
    },
    [params, setParams],
  )
  const lens = useOwnLens(params, setLenses)

  // The same position in the explorer, counted over the same games and for this colour.
  const explorerHref = useMemo(() => {
    const query = new URLSearchParams({ color })
    if (ucis.length > 0) query.set('line', formatLineParam(ucis))
    for (const key of OWN_LENS_PARAMS) {
      const value = params.get(key)
      if (value) query.set(key, value)
    }
    return `/explorer?${query.toString()}`
  }, [color, ucis, params])

  // chessground has no prop for the legal destinations — `Board` publishes its `Api` for
  // exactly this, and `configure` deep-merges, so what is written here survives the
  // wrapper's own `set()` calls.
  useEffect(() => {
    boardApi.current?.set({ movable: { free: false, showDests: true, dests: line.dests } })
  }, [line.dests])

  const back = useCallback(() => {
    if (line.steps.length === 0) return
    setLine(truncateTo(line, line.ply - 1), { remember: false })
  }, [line, setLine])

  const forward = useCallback(() => {
    const remembered = trail.current
    const walked = line.steps.map((step) => step.uci)
    const continues =
      remembered.length > walked.length &&
      walked.every((uci, index) => remembered[index] === uci)
    if (!continues) return
    setLine(remembered.slice(0, walked.length + 1), { remember: false })
  }, [line, setLine])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A modifier makes an arrow the browser's own command — ⌘← is history-back, and
      // walking the line as well would fight the history entry the router just wrote.
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (isTyping(event.target)) return
      if (event.key === 'ArrowLeft') back()
      if (event.key === 'ArrowRight') forward()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [back, forward])

  /**
   * Store a line the repertoire does not have yet. The URL never waits for it, but the
   * writes wait for each other.
   *
   * Two moves played inside one round trip would otherwise post two lines whose shared
   * prefix does not exist yet — `1.e4` and `1.e4 e5`, both sent before the tree has come
   * back — and `add_line` is a find-or-create per node with nothing in the schema to stop
   * two of them, so both requests would create the `e4` node and the tree would store the
   * move twice. Chaining them means the second walk finds what the first wrote, which is
   * also what makes the write idempotent the way it is meant to be.
   *
   * Which line it is, is decided when its turn comes (`lineIn`), on the tree the write before
   * it left: the one on the screen may not hold the position that write has just added.
   */
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const store = useCallback(
    (lineIn: (roots: readonly RepertoireNode[]) => string[]) => {
      setWrites((count) => count + 1)
      // A failed write must not stop the next one, and the failure is already on screen
      // through the mutation's own error, or the tree's when it could not be read — the
      // catches are only so a rejection is handled.
      queue.current = queue.current
        .catch(() => {})
        .then(() => readTree(color))
        .then(({ moves }) => add.mutateAsync({ color, body: { ucis: lineIn(moves) } }))
        .finally(() => setWrites((count) => count - 1))
      queue.current.catch(() => {})
    },
    [add, color, readTree],
  )

  /** Go one move further and store it (`ownWay`) if the repertoire does not have it here. */
  const extend = useCallback(
    (uci: string) => {
      setLine([...walked, uci])
      if (continuations.some((move) => move.uci === uci)) return
      store((roots) => [...ownWay(roots, line.steps), uci])
    },
    [continuations, line, setLine, store, walked],
  )

  /** A move played on the board. */
  const played = useCallback(
    (orig: string, dest: string) => {
      const next = withMove(line, orig, dest)
      if (next) extend(next[next.length - 1])
      // Nothing legal was played, so put the piece back where the FEN says it is.
      else boardApi.current?.set({ fen: line.fen })
    },
    [line, extend],
  )

  const arrows = useMemo<BoardArrow[]>(
    () =>
      continuations.map((child, index) => ({
        from: child.uci.slice(0, 2),
        to: child.uci.slice(2, 4),
        // The main move in the strong accent brush, everything else pale: the point of the
        // overlay is which reply is *the* reply, and equal arrows would not say it.
        color: index === 0 ? 'accent' : 'paleAccent',
      })),
    [continuations],
  )

  const orientation = flipped ? (color === 'white' ? 'black' : 'white') : color
  const writeError = add.error ?? update.error ?? remove.error
  const ply = line.ply

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* A rail entry of its own now, so its own crumb rather than one under Explorer. */}
      <SetPageChrome
        breadcrumb={[{ label: t`Repertoire` }]}
        manual="guide/repertoire"
        // In the bar, where Notes keeps its export: a command about the whole repertoire,
        // not about the pane below. Offered on an empty repertoire too, since importing is
        // one way to start one, but not while the tree is unknown, when "how many moves
        // will be deleted" has no answer.
        actions={
          tree.isSuccess ? (
            <PgnTransfer color={color} total={total} onImported={() => setLine([])} />
          ) : null
        }
      />

      {/*
        The same responsive shape as the explorer: two panes that scroll separately, and on a
        phone or a tablet held upright one column that scrolls as a whole — a fixed board over
        a short scroller is not a phone layout.
      */}
      <div className={BOARD_ROW}>
        {/* Board, transport and the move's editor, and nothing else. The board leaves the
            editor's comment in the window; its buttons may take a scroll. */}
        <div className={BOARD_COLUMN} {...boardColumn.column}>
          <div className="flex flex-col gap-[0.4375rem]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              {/* The two repertoires are named whole rather than by a colour dropped into
                  a shared frame: an adjective before a noun agrees with it in most
                  languages, and there are only ever two of these. An h2 at the heading
                  size, as on the explorer: the bar's "Repertoire" is the page's title. */}
              <h2 className="text-heading font-semibold text-ink">
                {color === 'white' ? (
                  <Trans>White repertoire</Trans>
                ) : (
                  <Trans>Black repertoire</Trans>
                )}
              </h2>
              <div className="flex-1" />
              <ColorToggle color={color} onChange={setColor} />
            </div>
            <LineBreadcrumb
              steps={line.steps}
              onTruncate={(ply) => setLine(truncateTo(line, ply), { remember: false })}
            />
            {/* The door back: the explorer shows "In your repertoire" in this same place. */}
            <TextLink to={explorerHref} tone="quiet" className="self-start text-label">
              <Trans>Open in Explorer</Trans>
            </TextLink>
          </div>

          <Board
            fen={line.fen}
            orientation={orientation}
            lastMove={line.lastMove}
            turnColor={line.turn}
            arrows={arrows}
            viewOnly={false}
            onMove={played}
            className="w-full"
            ref={boardApi}
          />

          {/* The explorer's own bar, so the two screens are walked alike. */}
          <ToolBar dock sticky>
            <Button variant="ghost" size="tool" onClick={() => setFlipped((was) => !was)}>
              <FlipVertical2 aria-hidden />
              <Trans>Flip</Trans>
            </Button>
            <Button
              variant="ghost"
              size="tool"
              disabled={line.steps.length === 0}
              title={line.steps.length === 0 ? t`Already at the start` : undefined}
              onClick={() => setLine([])}
            >
              <RotateCcw aria-hidden />
              <Trans>Reset</Trans>
            </Button>
            <span className="ml-auto pl-2 text-right font-mono text-label tabular text-dim @max-[22rem]:hidden">
              {line.turn === 'white' ? (
                <Trans>white to move · ply {ply}</Trans>
              ) : (
                <Trans>black to move · ply {ply}</Trans>
              )}
            </span>
            <ToolSteps label={t`Move navigation`} className="ml-0 pl-1 @max-[22rem]:ml-auto">
              <ToolStep
                aria-label={t`Back one move`}
                title={line.steps.length === 0 ? t`Already at the start` : t`Back one move (←)`}
                onClick={back}
                disabled={line.steps.length === 0}
              >
                <ChevronLeft aria-hidden />
              </ToolStep>
              <ToolStep
                aria-label={t`Forward one move`}
                title={t`Forward one move (→)`}
                onClick={forward}
              >
                <ChevronRight aria-hidden />
              </ToolStep>
            </ToolSteps>
          </ToolBar>

          {/*
            The one thing that is not a repertoire move: a position the owner walked to that
            the repertoire does not hold. It only appears on a deep link or after a failed
            write — playing a move stores it — so the banner offers the same write rather
            than explaining itself at length.

            It is shown only when the page actually knows the line is missing, which is a
            narrower thing than "the tree query is not pending": a read that failed knows
            nothing, and an empty `roots` while a write is queued or the tree is refetching
            is the answer to a question already being asked. Getting that wrong flashes the
            banner after every single move played, which is the one gesture this page is
            made of.
          */}
          {tree.isSuccess && !onBook && writes === 0 && !tree.isFetching ? (
            <div className="flex items-center gap-2.5 rounded-[0.5625rem] border border-mistake/28 bg-mistake/5 px-3 py-2.5">
              <p className="flex-1 text-data leading-relaxed text-soft">
                {color === 'white' ? (
                  <Trans>This line is not in your white repertoire yet.</Trans>
                ) : (
                  <Trans>This line is not in your black repertoire yet.</Trans>
                )}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="flex-none"
                onClick={() => store(() => walked)}
              >
                <Plus aria-hidden />
                <Trans>Add this line</Trans>
              </Button>
            </div>
          ) : null}

          <NodeEditor
            node={commented}
            // The move on the board, whichever move of the repertoire the comment is on.
            played={line.steps.at(-1)?.san ?? ''}
            chosen={current !== null}
            // Read off the sorted moves rather than off `rank === 0`, so "printed first"
            // and "called main" cannot disagree.
            main={alternatives[0]?.uci === current?.uci}
            onComment={(id, comment) => update.mutateAsync({ id, body: { comment } })}
            onPromote={() =>
              current ? update.mutate({ id: current.id, body: { promote: true } }) : undefined
            }
            onDelete={() => {
              if (!current) return
              remove.mutate(current.id)
              // The one walk backwards that *does* forget the trail: the move has just been
              // deleted, and remembering it would let ▶ (or →) push the line straight back
              // onto it, where the page would offer to add it again — one keystroke after
              // the owner deleted it.
              setLine(truncateTo(line, line.ply - 1))
            }}
          />

          {writeError ? (
            <p className="text-label text-blunder">{writeError.message}</p>
          ) : null}

          {/*
            The other text about this position: notes written on it elsewhere, under the
            repertoire's own comment so both are read together. Nothing while there are none.
          */}
          <PositionNotesCard fen={line.fen} className="flex-none" />
        </div>

        {stacked ? null : (
          <ColumnSplitter label={t`Board width`} {...boardColumn.divider} className={BOARD_DIVIDER} />
        )}

        {/*
          The repertoire, and only the repertoire. The Board's whole position panel is
          deliberately not here: beside the comment box its empty Notes line read as the
          same thing saying something else, so only its notes are shown, on the left. Capped in
          width, because a table of five short columns stretched over a wide window is a
          move at one edge and its numbers at the other. The basis is where the comments are
          readable without the Score column (`FromHere`).
        */}
        <div
          data-shot="repertoire-lines"
          className={cn(BESIDE_BOARD, 'max-w-[52rem] basis-[24rem] stacked:max-w-none')}
        >
          {/* No title: whose repertoire this is stands beside the colour toggle. */}
          <div className="flex flex-none flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span className="whitespace-nowrap font-mono text-label tabular text-dim">
              <Plural value={total} one="# move" other="# moves" />
            </span>
            <div className="flex-1" />
            <ViewToggle
              views={VIEWS}
              value={view}
              onChange={setRepertoireView}
              label={t`How to show the repertoire`}
            />
          </div>

          {tree.isError ? (
            <div className="flex flex-col items-start gap-2.5 rounded-xl border border-blunder/28 bg-blunder/5 p-5">
              <span className="text-data font-semibold text-blunder">
                <Trans>Could not read the repertoire</Trans>
              </span>
              <p className="text-data leading-relaxed text-soft">
                {tree.error?.message ?? t`The backend did not answer.`}
              </p>
              <Button variant="secondary" size="sm" onClick={() => void tree.refetch()}>
                <RefreshCw aria-hidden />
                <Trans>Try again</Trans>
              </Button>
            </div>
          ) : total === 0 ? (
            <div className="rounded-[0.5625rem] border border-dashed border-edge-strong bg-panel/60 px-5 py-8 text-center">
              <p className="text-data leading-relaxed text-dim">
                {tree.isPending ? (
                  <Trans>Reading your repertoire…</Trans>
                ) : color === 'white' ? (
                  <Trans>
                    Nothing here yet. Play moves on the board to start your white repertoire —
                    every move you play is saved as you go.
                  </Trans>
                ) : (
                  <Trans>
                    Nothing here yet. Play moves on the board to start your black repertoire —
                    every move you play is saved as you go.
                  </Trans>
                )}
              </p>
            </div>
          ) : view === 'tree' ? (
            <LinesTree
              color={color}
              roots={roots}
              book={book}
              selected={marked}
              onJump={setLine}
            />
          ) : (
            <FromHere
              color={color}
              fen={line.fen}
              ply={ply}
              turn={line.turn}
              book={book}
              continuations={continuations}
              onBook={onBook}
              // A row is the move played by other means, prepared or not: the line goes
              // there, and a move the repertoire does not hold is stored, as a drag does it.
              onPlay={extend}
              filter={lens.filter}
              narrowed={lens.narrowed}
              filters={<OwnFilters {...lens.controls} />}
              fork={fork !== null}
              onFork={() => (fork ? setLine(fork) : undefined)}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Which repertoire is on screen: one value of two, so the app's one `Segmented`, the same
 * control as the explorer's source and colour.
 */
function ColorToggle({ color, onChange }: { color: Color; onChange: (next: Color) => void }) {
  const { i18n, t } = useLingui()
  const options: Color[] = ['white', 'black']
  return (
    <Segmented
      label={t`Repertoire`}
      value={color}
      onChange={onChange}
      options={options.map((option) => ({ value: option, label: i18n._(COLOR_WORDS[option]) }))}
    />
  )
}

/**
 * The selected move: its comment, and the two things that can be done to it.
 *
 * The comment is a plain textarea that writes on blur — see `PositionNotes` for why the
 * app prefers that to a Save button — with the two rules that keeps safe: text that did
 * not change writes nothing, and Escape abandons the edit and puts the stored text back.
 * Unlike a note, emptying the box *is* a valid edit and clears the comment: a comment is
 * one field on a move the owner is already looking at, not a document, and there is no
 * other way to take one off.
 *
 * Blur is not the only way out of the box, though. Playing a move on the board changes the
 * selection without ever blurring it — chessground swallows the mousedown — so the box
 * would be refilled with the next move's text and the draft lost. What the box holds, and
 * for which move, is therefore kept in `draft`, and a selection change writes a changed
 * draft to the move it was typed on before the box follows the new one. `onComment` takes
 * that move's id rather than reading the page's current move, which by then is the next.
 *
 * The tree can also change under the box, since the assistant and other tabs write it too.
 * A changed draft outlives a new comment on its move: only what Escape goes back to is
 * replaced. A draft whose write fails once the box has left it — its move was deleted
 * meanwhile — has nowhere on the page to be kept, so a toast holds the text until closed.
 *
 * On a line that transposes, `node` may be the move by which the *other* order gets here:
 * the comment is about arriving in this position, so there is one of it. The two buttons
 * are about the move just played, and are gone where the repertoire does not hold that one:
 * deleting there would delete a move that is not on the board.
 */
function NodeEditor({
  node,
  played,
  chosen,
  main,
  onComment,
  onPromote,
  onDelete,
}: {
  /** The move the comment is stored on. */
  node: RepertoireNode | null
  /** The move on the board, in SAN. */
  played: string
  /** Whether the repertoire holds the move on the board, and not just the position. */
  chosen: boolean
  /** Whether it is already the main move, which is what hides `Promote`. */
  main: boolean
  /** Write `comment` onto the move `id` — the move it was typed on, not the selected one. */
  onComment: (id: number, comment: string | null) => Promise<unknown>
  onPromote: () => void
  onDelete: () => void
}) {
  const { t } = useLingui()
  const notate = useNotation()
  const [text, setText] = useState('')
  const [flash, setFlash] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const abandoned = useRef(false)

  const id = node?.id ?? null
  const stored = node?.comment ?? ''

  /** What the box holds, which move it belongs to, and what that move has stored. */
  const draft = useRef<{ id: number | null; text: string; stored: string }>({
    id: null,
    text: '',
    stored: '',
  })
  // Read through a ref so the unmount flush below writes with the latest callback.
  const onCommentRef = useRef(onComment)
  const sayLost = useRef<(comment: string) => void>(() => {})
  useEffect(() => {
    onCommentRef.current = onComment
    sayLost.current = (comment) => toast.keep(t`Comment not saved`, comment, t`Close`)
  })

  /**
   * Write what the box holds, if it changed, and mark it written — so the blur that may
   * still follow a selection change, or the refetch that follows a write, writes nothing.
   * `null` is the contract's way of clearing a comment; the tree payload never carries one
   * back as null, so the box is bound to the empty string either way.
   */
  const flush = useCallback((): Promise<boolean> | null => {
    const held = draft.current
    if (held.id === null || held.text === held.stored) return null
    const before = held.stored
    held.stored = held.text
    // The failure is already on screen through the mutation's own error; catching it here
    // is only so a rejected write is not also an unhandled rejection. A draft still in the
    // box goes back to changed, so the next blur tries again; one the box has left is handed
    // back in a toast. It answers whether it landed.
    const sent = held.text
    return onCommentRef.current(held.id, sent === '' ? null : sent).then(
      () => true,
      () => {
        if (draft.current !== held) {
          if (sent !== '') sayLost.current(sent)
        } else if (held.stored === held.text) held.stored = before
        return false
      },
    )
  }, [])

  // The box follows the selection: walking the tree must never carry one move's text onto
  // another, and a refetch after a write is what puts the saved text back under the box.
  // A draft typed on the move being left is written to *that* move first (see the doc
  // above); a refetch of the same move replaces the text only where nothing is typed.
  useEffect(() => {
    const held = draft.current
    if (held.id === id && held.text !== held.stored) {
      held.stored = stored
      return
    }
    if (held.id !== id) void flush()
    draft.current = { id, text: stored, stored }
    setText(stored)
    setConfirming(false)
  }, [id, stored, flush])

  // And a page left with the cursor still in the box keeps what was typed in it.
  useEffect(
    () => () => {
      void flush()
      draft.current = { id: null, text: '', stored: '' }
    },
    [flush],
  )

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(0), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flash])

  if (!node) {
    return (
      <div className="flex flex-none flex-col gap-[0.4375rem] rounded-[0.5625rem] border border-line bg-panel p-[0.8125rem]">
        <span className="text-data font-semibold text-ink">
          <Trans>No move selected</Trans>
        </span>
        <p className="text-data leading-relaxed text-dim">
          <Trans>Play a move on the board, or pick one on the right, to comment on it.</Trans>
        </p>
      </div>
    )
  }

  // Named, because the identifier is the placeholder a translator sees.
  const san = notate(played)

  function commit() {
    if (abandoned.current) {
      abandoned.current = false
      return
    }
    void flush()?.then((landed) => {
      if (landed) setFlash(Date.now())
    })
  }

  return (
    <div data-shot="repertoire-comment" className="flex flex-none flex-col gap-[0.4375rem] rounded-[0.5625rem] border border-line bg-panel p-[0.8125rem]">
      <div className="flex items-center gap-2">
        <span className="text-data font-semibold text-ink">
          {/* "Comment", never "note": Notes is another screen with its own entries, and
              this text lives on the repertoire move and nowhere else. */}
          <Trans>
            Repertoire comment on <span className="font-mono">{san}</span>
          </Trans>
        </span>
        {flash ? (
          <span role="status" className="text-meta text-good">
            <Trans>saved</Trans>
          </span>
        ) : null}
      </div>

      <Textarea
        value={text}
        rows={2}
        onChange={(event) => {
          draft.current.text = event.target.value
          setText(event.target.value)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            abandoned.current = true
            draft.current.text = draft.current.stored
            setText(draft.current.stored)
            event.currentTarget.blur()
          }
        }}
        placeholder={t`Why this move? It saves when you click away.`}
        aria-label={t`Comment on ${san}`}
        className="resize-none px-2.5 text-lead"
      />

      {chosen ? (
        <div className="flex flex-wrap items-center gap-2">
          {main ? null : (
            <Button variant="secondary" size="sm" onClick={onPromote}>
              <ArrowUp aria-hidden />
              <Trans>Promote to main</Trans>
            </Button>
          )}
          <div className="flex-1" />
          {/*
            Two clicks on one button rather than a `window.confirm`: the app uses no native
            dialogs, and a branch is the one thing on this page whose loss cannot be undone
            by playing the move again — the comments under it go with it. The red command
            of a toolbar at rest; the second click is the confirmation itself, so it takes
            the filled red a confirm dialog's button has.
          */}
          <Button
            variant={confirming ? 'destructive' : 'destructive-outline'}
            size="sm"
            onClick={() => {
              if (confirming) onDelete()
              else setConfirming(true)
            }}
            onBlur={() => setConfirming(false)}
          >
            <Trash2 aria-hidden />
            {confirming ? <Trans>Confirm — delete branch</Trans> : <Trans>Delete branch</Trans>}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
