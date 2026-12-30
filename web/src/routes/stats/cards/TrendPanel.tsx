/**
 * The page's five numbers, and the one chart under them that draws whichever is pressed.
 *
 * They were five tiles over a chart of its own subject, on a tab of its own, with the rating
 * laid over the blunders on a second hidden axis. A number and its history are one question
 * ("7.2, and is that getting better?"), so each number is the switch for its own chart, and
 * the chart needs room for one series at a time: it is a strip and not a screen.
 *
 * Straight lines with a gap where nothing was analysed. A smoothed curve drew weeks nobody
 * had played, and four monthly points over ninety days drew almost nothing; the backend now
 * picks the period from the games (`bucket`). The dashed line is what the number above says,
 * the average over the whole window, or the even score for Score.
 *
 * No rating here: it means nothing averaged over speeds and sites, so one tile could only
 * quote one of them, and the Dashboard has a chart for each. In its place stands what none of
 * the others say, how often a won position is won.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import { Button } from '@/components/ui/button'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import type { StatsDashboardResponse } from '@/lib/api/types'
import { useDateFormat } from '@/lib/i18n/dateFormat'
import { formatDecimal } from '@/lib/i18n/number'
import { rem, scaleMargin, scalePx } from '@/lib/ui/scale'

import { EmptyBlock, LoadingChart, Movement } from '../kit/states'
import {
  asPercent,
  axisTicks,
  blundersPer100,
  buckets,
  everyPeriod,
  formatCount,
  num,
  numOr,
  periodLabel,
  total,
} from '../kit/analytics'

type Metric = 'blunders' | 'hung' | 'score' | 'won' | 'games'

interface Headline {
  key: Metric
  label: string
  value: string
  caption: string
  /** Against the window before, or null where one of the two has no such number. */
  change: number | null
  digits: number
  /** Undefined where neither way is progress. */
  lowerIsBetter?: boolean
}

/** One period on the axis, played in or not. */
interface Row extends Record<string, string | number | null> {
  key: string
  games: number
  analysed: number
}

interface Numbers {
  per100: number | null
  blunders: number
  hung: number | null
  score: number | null
  wins: number
  losses: number
  /** Of the games the owner was winning, the share they won, and the two counts behind it. */
  won: number | null
  winning: number
  winningWon: number
  games: number
  analysed: number
}

/** The window's own numbers, read the same way off this window and off the one before it. */
function numbersOf(data: StatsDashboardResponse | undefined): Numbers {
  const games = total(data?.dimensions.performance_by_speed)
  const moves = total(data?.dimensions.blunders_by_phase)
  const kinds = data?.dimensions.blunders_by_kind
  const hung = buckets(kinds).find((bucket) => bucket.key === 'hung')
  return {
    per100: blundersPer100(moves),
    blunders: numOr(moves, 'blunder'),
    // Not the trend's own total, which has no undated games in it. A kind that never turned
    // up has no bucket: that is none a game, unless nothing was analysed at all.
    hung: num(hung, 'per_game') ?? (numOr(total(kinds), 'analyzed_games') > 0 ? 0 : null),
    score: asPercent(num(games, 'score')),
    wins: numOr(games, 'wins'),
    losses: numOr(games, 'losses'),
    won: asPercent(num(games, 'winning_games_won_rate')),
    winning: numOr(games, 'winning_games'),
    winningWon: numOr(games, 'winning_games_won'),
    games: numOr(games, 'games'),
    analysed: numOr(games, 'analyzed_games'),
  }
}

function change(now: number | null, before: number | null): number | null {
  return now === null || before === null ? null : now - before
}

export function TrendPanel({
  data,
  before,
}: {
  /** Undefined while the first answer is on its way. */
  data: StatsDashboardResponse | undefined
  /** The window before, while the page is comparing. */
  before?: { data: StatsDashboardResponse | undefined; isPending: boolean }
}) {
  const { t } = useLingui()
  const dateFormat = useDateFormat()
  const [metric, setMetric] = useState<Metric>('blunders')

  const now = numbersOf(data)
  const was = numbersOf(before?.data)

  // Named locals: the identifier is what a translator sees as the placeholder.
  const blunders = formatCount(now.blunders)
  const wins = formatCount(now.wins)
  const losses = formatCount(now.losses)
  const won = formatCount(now.winningWon)
  const winning = formatCount(now.winning)
  const analysed = formatCount(now.analysed)

  const headlines: Headline[] = [
    {
      key: 'blunders',
      label: t`Blunders per 100 moves`,
      value: now.per100 === null ? '—' : formatDecimal(now.per100),
      caption: t`${blunders} in all`,
      change: change(now.per100, was.per100),
      digits: 1,
      lowerIsBetter: true,
    },
    {
      key: 'hung',
      label: t`Hung pieces per game`,
      value: now.hung === null ? '—' : formatDecimal(now.hung, 2),
      caption: t`mistakes included`,
      change: change(now.hung, was.hung),
      digits: 2,
      lowerIsBetter: true,
    },
    {
      key: 'score',
      label: t`Score`,
      value: now.score === null ? '—' : `${formatDecimal(now.score)}%`,
      caption: t`${wins} won, ${losses} lost`,
      change: change(now.score, was.score),
      digits: 1,
      lowerIsBetter: false,
    },
    {
      key: 'won',
      label: t`Winning games won`,
      value: now.won === null ? '—' : `${formatDecimal(now.won)}%`,
      caption: t`${won} of ${winning}`,
      change: change(now.won, was.won),
      digits: 1,
      lowerIsBetter: false,
    },
    {
      key: 'games',
      label: t`Games`,
      value: data ? formatCount(now.games) : '—',
      caption: t`${analysed} analysed`,
      change: before?.data ? now.games - was.games : null,
      digits: 0,
    },
  ]
  const shown = headlines.find((headline) => headline.key === metric)!

  const trend = data?.dimensions.rating_trend
  const period = trend?.bucket
  const played = buckets(trend)
  const rows: Row[] = everyPeriod(played.map((bucket) => bucket.key)).map((key) => {
    const bucket = played.find((entry) => entry.key === key)
    const analysedGames = numOr(bucket, 'analyzed_games')
    return {
      key,
      games: numOr(bucket, 'games'),
      analysed: analysedGames,
      blunders: analysedGames > 0 ? num(bucket, 'blunders_per_100_moves') : null,
      hung: analysedGames > 0 ? num(bucket, 'hung_per_game') : null,
      score: asPercent(num(bucket, 'score')),
      // No winning games in a period is no rate, not a rate of nothing.
      won: asPercent(num(bucket, 'winning_games_won_rate')),
    }
  })

  const note: Record<Metric, ReactNode> = {
    blunders: <Trans>dashed: your average</Trans>,
    hung: <Trans>dashed: your average</Trans>,
    score: <Trans>dashed: 50%</Trans>,
    won: <Trans>dashed: your average</Trans>,
    games: null,
  }

  return (
    <section data-shot="trend-panel" className="flex-none overflow-hidden rounded-xl border border-line bg-panel">
      {/* The rules between the numbers are the grid's own ground showing through its gaps, so
          they are right in one row of five and in two columns on a phone alike. */}
      <div
        role="group"
        aria-label={t`What the chart shows`}
        className="grid grid-cols-2 gap-px border-b border-line bg-line lg:grid-cols-5"
      >
        {headlines.map((headline) => (
          <Button
            key={headline.key}
            type="button"
            variant="ghost"
            aria-pressed={headline.key === metric}
            onClick={() => setMetric(headline.key)}
            className="h-auto min-w-0 flex-col items-start justify-between gap-0.5 rounded-none bg-panel px-3 py-2.5 text-left font-normal focus-visible:outline-offset-[-0.125rem] max-lg:last:col-span-2"
          >
            <span className="line-clamp-2 w-full text-label whitespace-normal" title={headline.label}>
              {headline.label}
            </span>
            {/* The caption has a line of its own: beside the number, "138 won, 160 lost" was
                cut off in a fifth of the page in German, and in any language over all time.
                `min-h` keeps that line while there is nothing to write on it yet. */}
            <span className="flex w-full flex-col">
              <span className="font-mono text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] tabular text-ink">
                {headline.value}
              </span>
              <span className="min-h-4 w-full text-label whitespace-normal text-dim">
                {before ? (
                  before.isPending ? (
                    '…'
                  ) : (
                    <Movement
                      value={headline.change}
                      digits={headline.digits}
                      lowerIsBetter={headline.lowerIsBetter}
                    />
                  )
                ) : data ? (
                  headline.caption
                ) : null}
              </span>
            </span>
          </Button>
        ))}
      </div>

      <div className="flex flex-col gap-1.5 px-3 pt-2.5 pb-2">
        <header className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="text-lead font-semibold text-ink">{shown.label}</h2>
          {period === 'week' || period === 'month' || period === 'year' ? (
            <span className="text-label text-dim">
              {period === 'week' ? t`by week` : period === 'month' ? t`by month` : t`by year`}
            </span>
          ) : null}
          <span className="ml-auto text-label text-dim">{note[metric]}</span>
        </header>
        <div className="flex h-[6.75rem] flex-col">
          {data === undefined ? (
            <LoadingChart />
          ) : (
            <TrendChart
              metric={metric}
              label={shown.label}
              rows={rows}
              average={
                metric === 'score'
                  ? 50
                  : metric === 'won'
                    ? now.won
                    : metric === 'hung'
                      ? now.hung
                      : now.per100
              }
              tick={(key) => periodLabel(key, dateFormat)}
              heading={(row) => {
                const day = periodLabel(row.key, dateFormat)
                const games = formatCount(row.games)
                const read = formatCount(row.analysed)
                return period === 'week'
                  ? t`Week of ${day} · games: ${games}, analysed: ${read}`
                  : t`${day} · games: ${games}, analysed: ${read}`
              }}
            />
          )}
        </div>
      </div>
    </section>
  )
}

const AXIS_TICK = {
  fontSize: rem(10),
  fill: 'var(--bb-dim)',
  fontFamily: 'var(--font-mono)',
}

function TrendChart({
  metric,
  label,
  rows,
  average,
  tick,
  heading,
}: {
  metric: Metric
  label: string
  rows: Row[]
  average: number | null
  tick: (key: string) => string
  heading: (row: Row) => string
}) {
  const values = rows.flatMap((row) => (typeof row[metric] === 'number' ? [row[metric]] : []))
  if (values.length === 0) {
    return (
      <EmptyBlock className="py-2">
        {metric === 'won' ? (
          <Trans>No analysed game in this window in which you were winning.</Trans>
        ) : metric === 'blunders' || metric === 'hung' ? (
          <Trans>No analysed games in this window.</Trans>
        ) : (
          <Trans>No dated games in this window.</Trans>
        )}
      </EmptyBlock>
    )
  }

  const dashed = metric === 'games' ? null : average
  const spread = dashed === null ? values : [...values, dashed]
  const percent = metric === 'score' || metric === 'won'
  // A share is read by how it moves; the counts are read against nothing.
  const low = percent ? Math.min(...spread) : 0
  const ticks = axisTicks(low, Math.max(...spread))
  const write = (value: number) =>
    percent
      ? `${formatDecimal(value)}%`
      : metric === 'games'
        ? formatCount(value)
        : formatDecimal(value, metric === 'hung' ? 2 : 1)

  const config: ChartConfig = { [metric]: { label, color: 'var(--bb-accent)' } }

  /** A dot on the newest point, and on one with a gap either side, which no line reaches. */
  const newest = rows.findLastIndex((row) => row[metric] !== null)
  function Dot({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) {
    const at = index ?? -1
    const alone =
      (rows[at - 1]?.[metric] ?? null) === null && (rows[at + 1]?.[metric] ?? null) === null
    if (cx === undefined || cy === undefined || (rows[at]?.[metric] ?? null) === null) return null
    if (at !== newest && !alone) return null
    return (
      <circle
        cx={cx}
        cy={cy}
        r={scalePx(3.5)}
        fill={`var(--color-${metric})`}
        stroke="var(--bb-panel)"
        strokeWidth={scalePx(1.5)}
      />
    )
  }

  return (
    <ChartContainer config={config} className="aspect-auto h-full min-h-0 w-full" aria-label={label}>
      <ComposedChart
        data={rows}
        margin={scaleMargin({ top: 5, right: 9, bottom: 0, left: 0 })}
      >
        <CartesianGrid vertical={false} stroke="var(--bb-hairline)" />
        <XAxis
          dataKey="key"
          height={scalePx(18)}
          tickLine={false}
          axisLine={false}
          interval="preserveEnd"
          minTickGap={scalePx(14)}
          // A line runs from edge to edge of its axis, and the first and last date need the
          // half of themselves that hangs over; columns stand inside their own band.
          padding={metric === 'games' ? undefined : { left: scalePx(20), right: scalePx(20) }}
          tickFormatter={tick}
          tick={AXIS_TICK}
        />
        <YAxis
          width={scalePx(34)}
          domain={[ticks[0]!, ticks.at(-1)!]}
          ticks={ticks}
          interval={0}
          tickLine={false}
          axisLine={false}
          tickFormatter={(value: number) => (percent ? `${value}%` : String(value))}
          tick={AXIS_TICK}
        />
        <ChartTooltip
          // A period with nothing in it says so, rather than the tooltip going missing there.
          filterNull={false}
          cursor={metric === 'games' ? { fill: 'var(--bb-raised)' } : { stroke: 'var(--bb-edge)' }}
          labelFormatter={(key) => {
            const row = rows.find((entry) => entry.key === key)
            return row ? heading(row) : String(key)
          }}
          content={
            <ChartTooltipContent
              formatter={(value) => (typeof value === 'number' ? write(value) : '—')}
            />
          }
        />
        {dashed === null ? null : (
          <ReferenceLine
            y={dashed}
            stroke="var(--bb-dim)"
            strokeWidth={scalePx(1.2)}
            strokeDasharray="6 4"
          />
        )}
        {metric === 'games' ? (
          <Bar
            dataKey="games"
            fill="var(--color-games)"
            radius={[scalePx(3), scalePx(3), 0, 0]}
            maxBarSize={scalePx(20)}
            isAnimationActive={false}
          />
        ) : (
          <Line
            type="linear"
            dataKey={metric}
            stroke={`var(--color-${metric})`}
            strokeWidth={scalePx(1.7)}
            dot={Dot}
            activeDot={{ r: scalePx(3.5), strokeWidth: scalePx(1.5), stroke: 'var(--bb-panel)' }}
            isAnimationActive={false}
          />
        )}
      </ComposedChart>
    </ChartContainer>
  )
}
