/**
 * The repertoire from the position on the board: one row per move it holds here.
 *
 * This is the page's main view, and it is deliberately not a tree. A repertoire is mostly
 * moves with exactly one continuation — the owner's one answer — so a tree that prints
 * every move spends its rows on moves that decide nothing, and the forks the owner is
 * looking for drown in them. Here the board and the breadcrumb are the navigation and the
 * pane answers the only question a position asks: *what follows*. On the owner's move that
 * is their answer (and the alternatives they keep beside it); on the opponent's it is the
 * replies they have prepared for.
 *
 * Each row carries what makes that choice readable without walking into it: the comment
 * that explains it (`leadingComment` — the first one before the line branches again), how
 * many finished lines run through it, and the owner's own games through the move with
 * their score. The games are the explorer's numbers for this position, asked once per
 * position and joined to the rows by move; a move never played shows a dash, which is the
 * point of keeping the two side by side — what is prepared against what was played.
 *
 * Under them is the other half of that comparison: the moves the owner's games hold here
 * that the repertoire does not. On the opponent's move those are the replies nobody
 * prepared for, which is the list a repertoire is extended from; on the owner's own they
 * are where the games left the repertoire. It is the explorer's tree for the position
 * with the prepared moves taken out, and deliberately not an "edit mode" with a second
 * way of walking: a row there is pressed like any other and does what playing the move on
 * the board does — it goes there, and the move is in the repertoire. A reply added that
 * way has no answer yet, and says so in its row until one is played.
 *
 * Which games that second list counts is the explorer's own lens (`OwnFilters`: speed,
 * days, collection): a reply met twice in bullet three years ago and one met weekly are
 * different gaps. Its pickers stand under that list's heading and touch nothing else. At
 * the head of the pane they read as filtering the repertoire, which holds what the owner
 * means to play and has no speed or date; so the prepared rows always count every game.
 *
 * **Next fork** walks on for as long as only one move follows, so a run of forced moves is
 * one press rather than eight. Going back is the board's own ← and the breadcrumb.
 *
 * The rows follow the explorer's table (`MoveTreeTable`): a ruled row of column caps, a
 * row is one button that plays the move, hover is `raised` and nothing is drawn selected,
 * because a click moves the table on to the next position. The main move is bold, as the
 * explorer's main line is.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronsRight, Plus } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { COLUMN_HEAD, ROW } from '@/components/ui/row'
import type { ExplorerQuery } from '@/lib/api/endpoints'
import { useExplorer } from '@/lib/api/queries'
import type { Color, ExplorerMove, RepertoireNode } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'
import { ScoreBar } from '@/routes/explorer/components/ScoreBar'
import { plyLabel } from '@/routes/explorer/line'
import { splitOf } from '@/routes/explorer/stats'

import { leadingComment, lineCounter, movesAt, type PositionBook } from './tree'

/**
 * The columns, and which of them a narrow pane does without. Measured on the table itself
 * (`@container` on its root) and not on the window, because the pane's width depends on the
 * rail and the board too. Score goes first and Lines next, so what is left over stays with
 * the comment, the one column that says why a move is in the repertoire. The `@container` is
 * on the tables and not on the pane: `OwnFilters` stands between them and answers to one.
 */
const TABLE = '@container flex flex-col gap-0.5'
const MOVE = 'w-16 flex-none'
const NUMBER = 'w-12 flex-none text-right'
/** Wider than the numbers in it, for the German heading. */
const LINES = 'w-16 flex-none text-right'
const LINES_WITH_ROOM = 'hidden @min-[22rem]:block'
const SCORE = 'hidden w-[7.5rem] flex-none @min-[27.5rem]:block'

/** How many of the position's moves are asked for — the explorer's own number. */
const MOVE_LIMIT = 24

export function FromHere({
  color,
  fen,
  ply,
  turn,
  book,
  continuations,
  onBook,
  onPlay,
  fork,
  onFork,
  filter,
  narrowed,
  filters,
}: {
  color: Color
  /** The position on the board, for the owner's games through each move. */
  fen: string
  /** The ply the continuations occupy, for the `5…Nb6` labels. */
  ply: number
  turn: Color
  /** The repertoire by position, for what follows each move. */
  book: PositionBook
  /** The moves the repertoire holds here, main move first. */
  continuations: readonly RepertoireNode[]
  /** Whether the position on the board is in the repertoire at all. */
  onBook: boolean
  /** Play a move. One the repertoire does not hold here is added by it, as a drag adds it. */
  onPlay: (uci: string) => void
  /** Whether a run of single moves lies ahead, which is what **Next fork** skips. */
  fork: boolean
  onFork: () => void
  /** Which of the owner's games the unprepared list counts (`useOwnLens`). */
  filter: Pick<ExplorerQuery, 'speed' | 'since' | 'until' | 'collection'>
  /** Whether that lens leaves any game out, for the wording of an empty list. */
  narrowed: boolean
  /** The lens's own controls, drawn under the unprepared list's heading. */
  filters: ReactNode
}) {
  const { t } = useLingui()
  const notate = useNotation()
  // The owner's games with the repertoire's colour only: a White repertoire is about the
  // games they had White in, and their Black games through the same position are the
  // other tree's business.
  // Asked twice, over every game for the prepared rows and through the lens for the list
  // under them; with no lens set the two are one query.
  const everyGame = useExplorer({ fen, color, limit: MOVE_LIMIT })
  const games = useExplorer({ fen, color, limit: MOVE_LIMIT, ...filter })
  const played = new Map<string, ExplorerMove>(
    (everyGame.data?.moves ?? []).map((move) => [move.uci, move]),
  )
  const held = new Set(continuations.map((move) => move.uci))
  const unprepared = (games.data?.moves ?? []).filter((move) => !held.has(move.uci))
  // Whether the rows are the opponent's moves: only a reply can be left without an answer.
  const replies = turn !== color
  const countLines = useMemo(() => lineCounter(book), [book])

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 pb-1">
        <span className="text-data text-soft">
          {turn === color ? (
            <Trans>Your move here</Trans>
          ) : (
            <Trans>Replies you have prepared for</Trans>
          )}
        </span>
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto"
          onClick={onFork}
          disabled={!fork}
          title={t`Walk on for as long as only one move follows`}
        >
          <ChevronsRight aria-hidden />
          <Trans>Next fork</Trans>
        </Button>
      </div>

      {continuations.length === 0 ? (
        <div className="rounded-[0.5625rem] border border-dashed border-edge-strong bg-panel/60 px-5 py-8 text-center">
          <p className="text-data leading-relaxed text-dim">
            {onBook ? (
              <Trans>The line ends here. Play a move on the board to extend it.</Trans>
            ) : (
              <Trans>Nothing follows: this line is not in the repertoire.</Trans>
            )}
          </p>
        </div>
      ) : (
        <div role="table" aria-label={t`Repertoire moves from here`} className={TABLE}>
          <div
            role="row"
            className={cn(
              'flex h-7 flex-none items-center gap-3 border-b border-line px-3 whitespace-nowrap',
              COLUMN_HEAD,
            )}
          >
            <span role="columnheader" className={MOVE}>
              <Trans>Move</Trans>
            </span>
            <span role="columnheader" className="min-w-0 flex-1">
              <Trans>Comment</Trans>
            </span>
            <span role="columnheader" className={cn(LINES, LINES_WITH_ROOM)}>
              <Trans>Lines</Trans>
            </span>
            <span role="columnheader" className={NUMBER}>
              <Trans>Games</Trans>
            </span>
            <span role="columnheader" className={SCORE}>
              <Trans>Score</Trans>
            </span>
          </div>

          {continuations.map((move, index) => {
            const note = leadingComment(book, move)
            const mine = played.get(move.uci)
            return (
              <button
                key={move.id}
                type="button"
                role="row"
                onClick={() => onPlay(move.uci)}
                title={note || undefined}
                className={cn(
                  ROW,
                  'flex min-h-7 flex-none items-center gap-3 rounded-sm px-3 py-1 text-left',
                )}
              >
                <span
                  role="cell"
                  className={cn(
                    MOVE,
                    'truncate font-mono text-lead',
                    index === 0 ? 'font-semibold text-bright' : 'text-body',
                  )}
                >
                  {plyLabel(ply)}
                  {notate(move.san)}
                </span>
                {/* Two lines rather than one cut short: the comment is the reason to look
                    at the row. */}
                <span role="cell" className="line-clamp-2 min-w-0 flex-1 text-data text-dim">
                  {/* A reply with nothing after it is half a line: the owner knows it is
                      coming and has not said what they play. */}
                  {replies && movesAt(book, move.epd).length === 0 ? (
                    <span className="text-mistake">
                      <Trans>No answer yet</Trans>
                      {note ? ' · ' : null}
                    </span>
                  ) : null}
                  {note}
                </span>
                <span
                  role="cell"
                  className={cn(LINES, LINES_WITH_ROOM, 'font-mono text-data tabular text-body')}
                >
                  {countLines(move)}
                </span>
                <span
                  role="cell"
                  className={cn(
                    NUMBER,
                    'font-mono text-data tabular',
                    mine ? 'text-body' : 'text-dim-2',
                  )}
                >
                  {mine ? mine.games : '—'}
                </span>
                <span role="cell" className={SCORE}>
                  {mine && mine.games > 0 ? (
                    <ScoreBar split={splitOf(mine)} className="w-full" />
                  ) : null}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/*
        The gap: what the games hold here and the repertoire does not. No row and no
        sentence is drawn until the games have answered — a list that is about to appear is
        better than a claim ("all prepared") that is about to be withdrawn. The heading and
        the pickers stay, so a picker does not vanish under the pointer that changed it.
      */}
      <div className="flex flex-col gap-1 pt-4">
        <span className="text-data text-soft">
          {replies ? (
            <Trans>Played against you, not prepared</Trans>
          ) : (
            <Trans>You also played here</Trans>
          )}
        </span>
        <div className="py-1 max-md:relative">{filters}</div>
        {games.isSuccess ? (
          unprepared.length === 0 ? (
            <p className="px-3 text-data leading-relaxed text-dim">
              {games.data.moves.length === 0 ? (
                narrowed ? (
                  <Trans>No game in this selection reaches this position.</Trans>
                ) : (
                  <Trans>No game of yours reaches this position.</Trans>
                )
              ) : replies ? (
                <Trans>Every reply from your games is prepared.</Trans>
              ) : (
                <Trans>Your games never left the repertoire here.</Trans>
              )}
            </p>
          ) : (
            <div
              role="table"
              aria-label={
                replies ? t`Replies from your games that are not prepared` : t`Other moves you played here`
              }
              className={TABLE}
            >
              {unprepared.map((move) => (
                <button
                  key={move.uci}
                  type="button"
                  role="row"
                  onClick={() => onPlay(move.uci)}
                  title={t`Play it, which adds it to the repertoire`}
                  className={cn(
                    ROW,
                    'group/add flex min-h-7 flex-none items-center gap-3 rounded-sm px-3 py-1 text-left',
                  )}
                >
                  <span role="cell" className={cn(MOVE, 'truncate font-mono text-lead text-body')}>
                    {plyLabel(ply)}
                    {notate(move.san)}
                  </span>
                  <span role="cell" className="min-w-0 flex-1 truncate text-data text-dim">
                    {move.name}
                  </span>
                  <span role="cell" className={cn(LINES, 'flex justify-end text-dim-2')}>
                    <Plus aria-hidden className="size-3.5 group-hover/add:text-ink" />
                  </span>
                  <span role="cell" className={cn(NUMBER, 'font-mono text-data tabular text-body')}>
                    {move.games}
                  </span>
                  <span role="cell" className={SCORE}>
                    {move.games > 0 ? <ScoreBar split={splitOf(move)} className="w-full" /> : null}
                  </span>
                </button>
              ))}
            </div>
          )
        ) : null}
      </div>
    </div>
  )
}
