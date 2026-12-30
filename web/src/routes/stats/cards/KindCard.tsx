/**
 * By kind: what went wrong, over `/stats/blunders_by_kind`, the first card because what
 * comes before where.
 *
 * In blunders per 100 moves like the cards beside it, over all the moves: a kind is
 * something a blunder is, not a stretch of the game it happened in, so there are no "moves of
 * that kind" to divide by. The rows are parts of the average then, and a full bar is all of
 * it. No row can stand out from what it is a part of, so there is no mark and nothing is red.
 *
 * It was in shares of the blunders, which only say how the kinds compare with each other:
 * against the window before, a kind went up when the others went down faster. The share is
 * in the row's title now.
 *
 * The backend counts mistakes under each kind too, so they are in the row's title; the hung
 * pieces per game at the top of the page count both.
 *
 * Blunders the backend could not name a kind for (`unknown`) are not a fifth row, because
 * they are a gap in the analysis and not a way of going wrong. They still count in the
 * average, so the four rows can add up to less than it, and the unit's title says why.
 */
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'

import type { StatsResponse } from '@/lib/api/types'
import { ERROR_KINDS } from '@/lib/chess/errorKinds'
import { formatDecimal } from '@/lib/i18n/number'

import {
  Async,
  BarRows,
  LoadingRows,
  Movement,
  StatCard,
  type BarRow,
  type Comparison,
  type StatsQuery,
} from '../kit/states'
import { FEW_MOVES, buckets, formatCount, num, numOr, total } from '../kit/analytics'

/** One kind's blunders per 100 moves, or null where nothing was analysed. */
function rateOf(data: StatsResponse | undefined, key: string): number | null {
  if (numOr(total(data), 'moves') === 0) return null
  // A kind that never happened has no bucket at all, which is zero and not a gap.
  return numOr(buckets(data).find((entry) => entry.key === key), 'blunders_per_100_moves')
}

export function KindCard({
  query,
  before,
  rowHref,
}: {
  query: StatsQuery
  before?: Comparison
  /** The list of a row's blunders. */
  rowHref?: (key: string) => string
}) {
  const { i18n, t } = useLingui()
  const found = buckets(query.data)
  const all = numOr(total(query.data), 'blunder')
  // The kinds are counted over the same moves, so they are faint together or not at all.
  const faint = numOr(total(query.data), 'moves') < FEW_MOVES
  const faintBefore = numOr(total(before?.data), 'moves') < FEW_MOVES

  const rows: BarRow[] = ERROR_KINDS.map(({ key, label, sub }) => {
    const bucket = found.find((entry) => entry.key === key)
    const count = numOr(bucket, 'blunder')
    const rate = rateOf(query.data, key) ?? 0
    const was = rateOf(before?.data, key)
    const width = all === 0 ? 0 : (count / all) * 100
    // Named locals rather than expressions in the template: the identifier is what a
    // translator sees as the placeholder.
    const blunders = formatCount(count)
    const mistakes = formatCount(numOr(bucket, 'mistake'))
    const lost = num(bucket, 'avg_win_loss')
    const loss = lost === null ? undefined : formatDecimal(lost)
    const share = width.toFixed(0)
    const previous = was === null ? undefined : formatDecimal(was)
    return {
      key,
      label: i18n._(label),
      value: formatDecimal(rate),
      width,
      faint,
      to: count > 0 ? rowHref?.(key) : undefined,
      end: before ? (
        before.isPending ? (
          '…'
        ) : (
          <Movement
            value={was === null ? null : rate - was}
            lowerIsBetter={faint || faintBefore ? undefined : true}
          />
        )
      ) : (
        blunders
      ),
      title: [
        i18n._(sub),
        ...(all === 0 ? [] : [t`${share}% of blunders`]),
        loss === undefined
          ? t`Blunders: ${blunders} · mistakes: ${mistakes}`
          : t`Blunders: ${blunders} · mistakes: ${mistakes} · win chance lost each time: ${loss}% on average`,
        ...(previous === undefined ? [] : [t`window before: ${previous}`]),
        ...(faint ? [t`too few moves to say much`] : []),
      ].join(' · '),
    }
  })

  const unread = numOr(
    found.find((entry) => entry.key === 'unknown'),
    'blunder',
  )

  return (
    <StatCard
      title={t`By kind`}
      aside={<Trans>per 100 moves</Trans>}
      asideTitle={
        unread > 0
          ? t`${plural(unread, {
              one: '# blunder has no kind, because its analysis kept no line to read it from.',
              other:
                '# blunders have no kind, because their analysis kept no line to read it from.',
            })}`
          : undefined
      }
    >
      <Async
        query={query}
        loading={<LoadingRows rows={ERROR_KINDS.length} />}
        empty={numOr(total(query.data), 'moves') === 0}
        emptyMessage={<Trans>No analysed moves in this window.</Trans>}
      >
        <BarRows rows={rows} />
      </Async>
    </StatCard>
  )
}
