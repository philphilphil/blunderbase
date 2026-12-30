/**
 * By speed: results and blunders per time control, over `/stats/performance_by_speed`.
 *
 * The one card that is a table, because a speed is asked two questions at once, how it goes
 * and how clean it is. Most played first: the top row is the one the page is mostly about,
 * and a speed played twice belongs under it. No rating column: the average over a window is
 * not a rating anyone had, and the Rating chart above draws the real ones.
 *
 * Blunders are per 100 moves and not per game: bullet games are short, so per game bullet
 * looked cleaner than blitz.
 *
 * A row opens the library at that speed: it counts games, so games are what it leads to.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from 'react-router-dom'

import { COLUMN_HEAD, ROW } from '@/components/ui/row'
import { formatDecimal } from '@/lib/i18n/number'
import { cn } from '@/lib/utils'
import { SPEED_LABELS } from '@/routes/games/format'

import { Async, LoadingRows, StatCard, type StatsQuery } from '../kit/states'
import { asPercent, buckets, formatCount, num, numOr } from '../kit/analytics'

export function SpeedCard({
  query,
  rowHref,
}: {
  query: StatsQuery
  /** The games at a speed; undefined for one the library cannot be filtered by. */
  rowHref?: (key: string) => string | undefined
}) {
  const { i18n, t } = useLingui()
  const rows = buckets(query.data)
    .map((bucket) => {
      const label = SPEED_LABELS[bucket.key]
      return {
        key: bucket.key,
        // A game whose speed was never parsed is counted under `unknown`.
        label: label ? i18n._(label) : bucket.key === 'unknown' ? t`Unknown` : bucket.key,
        games: numOr(bucket, 'games'),
        wins: numOr(bucket, 'wins'),
        draws: numOr(bucket, 'draws'),
        losses: numOr(bucket, 'losses'),
        score: asPercent(num(bucket, 'score')),
        blundersPer100: num(bucket, 'blunders_per_100_moves'),
      }
    })
    .sort((a, b) => b.games - a.games)

  return (
    <StatCard title={t`By speed`} aside={<Trans>blunders per 100 moves</Trans>}>
      <Async
        query={query}
        loading={<LoadingRows rows={5} />}
        empty={rows.length === 0}
        emptyMessage={<Trans>No games in this window.</Trans>}
      >
        <table className="w-full text-data">
          <thead>
            <tr className={cn(COLUMN_HEAD, 'h-[1.375rem] text-right whitespace-nowrap')}>
              <th scope="col" className="text-left font-normal">
                <Trans comment="Table column: the time control a bucket of games was played at">
                  Control
                </Trans>
              </th>
              <th scope="col" className="pl-2 font-normal">
                <Trans>Games</Trans>
              </th>
              {/* The bar takes what the figures leave; its counts are in the row's title. */}
              <th scope="col" className="w-full min-w-6 pl-2">
                <span className="sr-only">
                  <Trans>Won, drawn and lost</Trans>
                </span>
              </th>
              <th scope="col" className="pl-2 font-normal">
                <Trans context="stats by speed" comment="Table column, very narrow: score as a percentage">
                  Score%
                </Trans>
              </th>
              <th scope="col" className="pl-2 font-normal">
                <Trans
                  context="stats by speed"
                  comment="Table column, very narrow: blunders per 100 moves, which the card's title line spells out"
                >
                  Bl/100
                </Trans>
              </th>
            </tr>
          </thead>
          <tbody className="font-mono tabular">
            {rows.map((row) => {
              const { wins, draws, losses } = row
              const to = row.games > 0 ? rowHref?.(row.key) : undefined
              const tally = t({
                message: `${wins}W · ${draws}D · ${losses}L`,
                comment: 'The initials of win, draw and loss after each count',
              })
              return (
                <tr
                  key={row.key}
                  // On the row and not the bar: the link lies over the bar and takes its hover.
                  title={tally}
                  className={cn(
                    'relative h-[1.5625rem] border-t border-hairline text-right',
                    to && ROW,
                  )}
                >
                  <th scope="row" className="text-left font-sans font-normal text-body">
                    {to ? (
                      // Stretched over the row: a table row cannot itself be a link.
                      <Link to={to} className="text-body after:absolute after:inset-0">
                        {row.label}
                      </Link>
                    ) : (
                      row.label
                    )}
                  </th>
                  <td className="pl-2 text-body">{formatCount(row.games)}</td>
                  <td className="pl-2">
                    <span className="sr-only">{tally}</span>
                    <span aria-hidden className="flex h-1.5 gap-0.5">
                      {(
                        [
                          ['bg-good', wins],
                          ['bg-meter', draws],
                          ['bg-blunder', losses],
                        ] as const
                      ).map(([fill, count]) =>
                        count > 0 ? (
                          <span
                            key={fill}
                            className={cn('min-w-px rounded-sm', fill)}
                            style={{ flexGrow: count, flexBasis: 0 }}
                          />
                        ) : null,
                      )}
                    </span>
                  </td>
                  <td className="pl-2 text-ink">
                    {row.score === null ? '—' : formatDecimal(row.score)}
                  </td>
                  <td className="pl-2 text-ink">
                    {row.blundersPer100 === null ? '—' : formatDecimal(row.blundersPer100)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Async>
    </StatCard>
  )
}
