/**
 * Design 2c's "Your results in this line" card: the win/draw/loss bar, the score, the
 * average win percentage given away from here and the continuation that costs the most.
 *
 * The bar and the score are every game through the position; the two accuracy readings
 * are the owner's own moves only, because that is what the service now counts. At a
 * position where the opponent is to move there are no owner moves to average, so
 * `averageDrop` is null and shows an em dash and `worstContinuation` has no candidate and
 * the "worst move here" corner drops out — right, since nothing on the card would be the
 * owner's play. Both are already null-safe; neither invents a zero.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'

import { Skeleton } from '@/components/ui/skeleton'
import type { ExplorerResponse } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { formatDecimal } from '@/lib/i18n/number'
import { cn } from '@/lib/utils'

import { plyLabel } from '../line'
import {
  averageDrop,
  dropTone,
  formatAvgDrop,
  scorePercent,
  scoreTone,
  splitOf,
  worstContinuation,
} from '../stats'
import { ScoreBar } from './ScoreBar'

export function LineSummary({
  tree,
  ply,
  loading,
}: {
  tree: ExplorerResponse | undefined
  ply: number
  loading: boolean
}) {
  const { t } = useLingui()
  const notate = useNotation()

  if (loading || !tree) {
    return (
      <div className="flex flex-col gap-3 rounded-[0.5625rem] border border-line bg-panel p-3.5">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    )
  }

  const split = splitOf(tree.totals)
  const { wins, draws, losses } = split
  const percent = scorePercent(tree.totals.score as number | null | undefined)
  const drop = averageDrop(tree.moves)
  const worst = worstContinuation(tree.moves)
  const endedHere = (tree.totals.ended_here as number | undefined) ?? 0

  return (
    <div className="flex flex-col gap-2.5 rounded-[0.5625rem] border border-line bg-panel p-3.5">
      <div className="flex items-baseline gap-2">
        <span className="text-data font-semibold text-ink">
          <Trans>Your results in this line</Trans>
        </span>
        <div className="flex-1" />
        <span className="font-mono text-label tabular text-dim">
          <Plural value={split.games} one="# game" other="# games" />
        </span>
      </div>

      {split.games === 0 ? (
        <p className="py-3 text-data leading-relaxed text-dim">
          <Trans>
            You have never had this position on the board. Walk back a move, or play a different
            continuation.
          </Trans>
        </p>
      ) : (
        <>
          <ScoreBar split={split} />
          <div className="flex font-mono text-label tabular text-soft-2">
            <span className="flex-1">
              <Trans comment="W abbreviates “wins”.">{wins} W</Trans>
            </span>
            <span className="flex-1 text-center">
              <Trans comment="D abbreviates “draws”.">{draws} D</Trans>
            </span>
            <span className="flex-1 text-right">
              <Trans comment="L abbreviates “losses”.">{losses} L</Trans>
            </span>
          </div>

          {/* Three stats and the worst move are wider than a phone, or than the board column
              of a narrow window; they wrap rather than push the card sideways. */}
          <div className="flex flex-wrap gap-x-5 gap-y-2.5 border-t border-hairline pt-2.5 max-md:gap-x-4">
            <Stat
              label={t`Score`}
              value={percent === null ? '—' : `${formatDecimal(percent)}%`}
              tone={scoreTone(tree.totals.score as number | null | undefined)}
            />
            <Stat label={t`Avg. drop`} value={formatAvgDrop(drop)} tone={dropTone(drop)} />
            <Stat
              label={t`Ended here`}
              value={String(endedHere)}
              tone={endedHere > 0 ? 'text-soft' : 'text-dim-2'}
            />
            <div className="flex-1" />
            {worst ? (
              <div className="flex flex-col items-end gap-[0.1875rem]">
                <span className="text-label text-dim-2">
                  <Trans>Worst move here</Trans>
                </span>
                <span className={cn('font-mono text-lead', dropTone(worst.avg_win_loss))}>
                  {plyLabel(ply)}
                  {notate(worst.san)}
                </span>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="flex flex-col gap-[0.1875rem]">
      <span className="text-label text-dim-2">{label}</span>
      <span className={cn('font-mono text-value tabular', tone)}>{value}</span>
    </div>
  )
}
