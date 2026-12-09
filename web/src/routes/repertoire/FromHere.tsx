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
 * **Next fork** walks on for as long as only one move follows, so a run of forced moves is
 * one press rather than eight. Going back is the board's own ← and the breadcrumb.
 *
 * The rows follow the explorer's table (`MoveTreeTable`): a ruled row of column caps, a
 * row is one button that plays the move, hover is `raised` and nothing is drawn selected,
 * because a click moves the table on to the next position. The main move is bold, as the
 * explorer's main line is.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronsRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { COLUMN_HEAD, ROW } from '@/components/ui/row'
import { useExplorer } from '@/lib/api/queries'
import type { Color, ExplorerMove, RepertoireNode } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'
import { ScoreBar } from '@/routes/explorer/components/ScoreBar'
import { plyLabel } from '@/routes/explorer/line'
import { splitOf } from '@/routes/explorer/stats'

import { countLines, leadingComment } from './tree'

const MOVE = 'w-16 flex-none'
const NUMBER = 'w-12 flex-none text-right'
const SCORE = 'w-[7.5rem] flex-none'

export function FromHere({
  color,
  fen,
  ply,
  turn,
  continuations,
  onBook,
  onPlay,
  fork,
  onFork,
}: {
  color: Color
  /** The position on the board, for the owner's games through each move. */
  fen: string
  /** The ply the continuations occupy, for the `5…Nb6` labels. */
  ply: number
  turn: Color
  /** The moves the repertoire holds here, main move first. */
  continuations: readonly RepertoireNode[]
  /** Whether the line on the board is in the repertoire at all. */
  onBook: boolean
  onPlay: (move: RepertoireNode) => void
  /** Whether a run of single moves lies ahead, which is what **Next fork** skips. */
  fork: boolean
  onFork: () => void
}) {
  const { t } = useLingui()
  const notate = useNotation()
  // The owner's games with the repertoire's colour only: a White repertoire is about the
  // games they had White in, and their Black games through the same position are the
  // other tree's business.
  const games = useExplorer({ fen, color }, { enabled: continuations.length > 0 })
  const played = new Map<string, ExplorerMove>(
    (games.data?.moves ?? []).map((move) => [move.uci, move]),
  )

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2.5 pb-1">
        <span className="text-data text-soft">
          {turn === color ? (
            <Trans>Your move here</Trans>
          ) : (
            <Trans>Replies you have prepared for</Trans>
          )}
        </span>
        <div className="flex-1" />
        <Button
          variant="secondary"
          size="sm"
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
        <div role="table" aria-label={t`Repertoire moves from here`} className="flex flex-col gap-0.5">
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
            <span role="columnheader" className={NUMBER}>
              <Trans>Lines</Trans>
            </span>
            <span role="columnheader" className={NUMBER}>
              <Trans>Games</Trans>
            </span>
            <span role="columnheader" className={cn(SCORE, 'max-lg:hidden')}>
              <Trans>Score</Trans>
            </span>
          </div>

          {continuations.map((move, index) => {
            const note = leadingComment(move)
            const mine = played.get(move.uci)
            return (
              <button
                key={move.id}
                type="button"
                role="row"
                onClick={() => onPlay(move)}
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
                  {note}
                </span>
                <span role="cell" className={cn(NUMBER, 'font-mono text-data tabular text-body')}>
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
                <span role="cell" className={cn(SCORE, 'max-lg:hidden')}>
                  {mine && mine.games > 0 ? (
                    <ScoreBar split={splitOf(mine)} className="w-full" />
                  ) : null}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
