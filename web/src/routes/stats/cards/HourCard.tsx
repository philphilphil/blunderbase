/**
 * By time of day: blunders per 100 moves over `/stats/performance_by_hour`.
 *
 * One series, where it had been two on two axes, games as columns and blunders as a line
 * whose height meant nothing against them. An hour with few analysed moves (`FEW_MOVES`) is
 * drawn faint and never singled out: at four in the morning two games are a high column and
 * no finding.
 *
 * The hours are UTC, since a game stores the moment it was played and not where the owner
 * was; the unit says so.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Bar, BarChart, Cell, XAxis, YAxis } from 'recharts'

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { formatDecimal } from '@/lib/i18n/number'
import { rem, scaleMargin, scalePx } from '@/lib/ui/scale'

import { Async, LoadingChart, StatCard, type StatsQuery } from '../kit/states'
import {
  FEW_MOVES,
  STANDS_OUT,
  buckets,
  formatCount,
  hourLabel,
  num,
  numOr,
  total,
} from '../kit/analytics'

const HOURS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'))

const CHART: ChartConfig = {
  rate: { label: <Trans>Blunders per 100 moves</Trans>, color: 'var(--bb-meter)' },
}

export function HourCard({ query }: { query: StatsQuery }) {
  const { t } = useLingui()
  const found = buckets(query.data)
  const rows = HOURS.map((hour) => {
    const bucket = found.find((entry) => entry.key.padStart(2, '0') === hour)
    return {
      hour,
      games: numOr(bucket, 'games'),
      analysed: numOr(bucket, 'analyzed_games'),
      moves: numOr(bucket, 'owner_moves'),
      rate: num(bucket, 'blunders_per_100_moves'),
    }
  })
  const solid = rows.flatMap((row) =>
    row.moves >= FEW_MOVES && row.rate !== null ? [row.rate] : [],
  )
  const highest = Math.max(0, ...solid)
  const average = num(total(query.data), 'blunders_per_100_moves') ?? 0
  // The scale belongs to the hours that mean something; a faint one may run off its top.
  const top = (solid.length > 0 ? highest : Math.max(0, ...rows.map((row) => row.rate ?? 0))) || 1

  return (
    <StatCard title={t`By time of day`} aside={<Trans>per 100 moves, UTC</Trans>}>
      <Async
        query={query}
        loading={<LoadingChart className="min-h-[7rem]" />}
        empty={rows.every((row) => row.rate === null)}
        emptyMessage={<Trans>No analysed games with a time in this window.</Trans>}
      >
        <ChartContainer config={CHART} className="aspect-auto min-h-[7rem] w-full flex-1">
          <BarChart data={rows} margin={scaleMargin({ top: 2, right: 0, bottom: 0, left: 0 })}>
            <XAxis
              dataKey="hour"
              height={scalePx(16)}
              tickLine={false}
              axisLine={{ stroke: 'var(--bb-hairline)' }}
              interval={5}
              tickFormatter={hourLabel}
              // Written from its column on, not centred under it, which cut midnight in half.
              tick={{
                fontSize: rem(10),
                fill: 'var(--bb-dim)',
                fontFamily: 'var(--font-mono)',
                textAnchor: 'start',
                dx: scalePx(-4),
              }}
            />
            <YAxis hide domain={[0, top * 1.1]} allowDataOverflow />
            <ChartTooltip
              cursor={{ fill: 'var(--bb-raised)' }}
              labelFormatter={(label) => {
                const row = rows.find((entry) => entry.hour === label)
                const hour = hourLabel(String(label))
                const analysed = formatCount(row?.analysed)
                return t`${hour} UTC · games analysed: ${analysed}`
              }}
              content={
                <ChartTooltipContent formatter={(value) => formatDecimal(Number(value ?? 0))} />
              }
            />
            <Bar
              dataKey="rate"
              radius={[scalePx(2), scalePx(2), 0, 0]}
              maxBarSize={scalePx(20)}
              isAnimationActive={false}
            >
              {rows.map((row) => {
                const faint = row.moves < FEW_MOVES
                const worst = !faint && row.rate === highest && highest > average * STANDS_OUT
                return (
                  <Cell
                    key={row.hour}
                    fill={worst ? 'var(--bb-blunder)' : 'var(--bb-meter)'}
                    fillOpacity={faint ? 0.4 : 1}
                  />
                )
              })}
            </Bar>
          </BarChart>
        </ChartContainer>
      </Async>
    </StatCard>
  )
}
