/**
 * By kind: what went wrong, over `/stats/blunders_by_kind`, the first card because what
 * comes before where.
 *
 * The one card in shares and not in rates. A kind is something a blunder is, not a stretch
 * of the game it happened in, so there are no "moves of that kind" to divide by, and no
 * average for a row to stand out from: nothing here is red.
 *
 * The backend counts mistakes under each kind too, so they are in the row's title; the hung
 * pieces per game at the top of the page count both.
 *
 * Blunders the backend could not name a kind for (`unknown`) are not a fifth row, because
 * they are a gap in the analysis and not a way of going wrong. They still count in the
 * whole, so the four shares can add up to less than 100, and the unit's title says why.
 */
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'

import type { StatsResponse } from '@/lib/api/types'
import { ERROR_KINDS } from '@/lib/chess/errorKinds'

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
import { buckets, formatCount, num, numOr, total } from '../kit/analytics'

/** One kind's share of every blunder, 0..100, or null where there were none to share. */
function shareOf(data: StatsResponse | undefined, key: string): number | null {
  const all = numOr(total(data), 'blunder')
  if (all === 0) return null
  // A kind that never happened has no bucket at all, which is zero and not a gap.
  return (numOr(buckets(data).find((entry) => entry.key === key), 'blunder') / all) * 100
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

  const rows: BarRow[] = ERROR_KINDS.map(({ key, label, sub }) => {
    const bucket = found.find((entry) => entry.key === key)
    const share = shareOf(query.data, key) ?? 0
    const was = shareOf(before?.data, key)
    // Named locals rather than expressions in the template: the identifier is what a
    // translator sees as the placeholder.
    const blunders = formatCount(numOr(bucket, 'blunder'))
    const mistakes = formatCount(numOr(bucket, 'mistake'))
    const loss = num(bucket, 'avg_win_loss')?.toFixed(1)
    const previous = was?.toFixed(0)
    return {
      key,
      label: i18n._(label),
      value: `${share.toFixed(0)}%`,
      width: share,
      to: numOr(bucket, 'blunder') > 0 ? rowHref?.(key) : undefined,
      end: before ? (
        before.isPending ? (
          '…'
        ) : (
          <Movement value={was === null ? null : share - was} digits={0} />
        )
      ) : (
        blunders
      ),
      title: [
        i18n._(sub),
        loss === undefined
          ? t`Blunders: ${blunders} · mistakes: ${mistakes}`
          : t`Blunders: ${blunders} · mistakes: ${mistakes} · win chance lost each time: ${loss}% on average`,
        ...(previous === undefined ? [] : [t`window before: ${previous}%`]),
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
      aside={<Trans>share of blunders</Trans>}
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
