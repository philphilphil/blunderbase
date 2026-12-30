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
 * Rating is the exception to one series: a line per speed on the platform played most, each
 * named at its end. A rating means nothing averaged over speeds and sites, and one platform's
 * numbers do not go on another's axis. The most played speed is in the accent and is the one
 * the number quotes; the others are grey, told apart by their names and not by a colour.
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
  usePlotArea,
  useYAxisScale,
} from 'recharts'

import { Button } from '@/components/ui/button'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import type { RatingLine, StatsDashboardResponse } from '@/lib/api/types'
import { useDateFormat } from '@/lib/i18n/dateFormat'
import { formatDecimal } from '@/lib/i18n/number'
import { rem, scaleMargin, scalePx } from '@/lib/ui/scale'
import { SOURCE_LABELS, SPEED_LABELS } from '@/routes/games/format'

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

type Metric = 'blunders' | 'hung' | 'score' | 'rating' | 'games'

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
    games: numOr(games, 'games'),
    analysed: numOr(games, 'analyzed_games'),
  }
}

function change(now: number | null, before: number | null): number | null {
  return now === null || before === null ? null : now - before
}

const platformName = (platform: RatingLine['platform']) =>
  SOURCE_LABELS[platform === 'otb' ? 'manual' : platform]

const lastRating = (line: RatingLine | undefined) => line?.points.at(-1)?.rating ?? null

export function TrendPanel({
  data,
  before,
}: {
  /** Undefined while the first answer is on its way. */
  data: StatsDashboardResponse | undefined
  /** The window before, while the page is comparing. */
  before?: { data: StatsDashboardResponse | undefined; isPending: boolean }
}) {
  const { i18n, t } = useLingui()
  const dateFormat = useDateFormat()
  const [metric, setMetric] = useState<Metric>('blunders')

  const speedName = (speed: string) => {
    const label = SPEED_LABELS[speed]
    return label ? i18n._(label) : speed
  }

  const now = numbersOf(data)
  const was = numbersOf(before?.data)
  const main = data?.ratings?.[0]
  const rating = lastRating(main)
  // The same rating a window ago, not whichever one was played most then.
  const ratingWas = lastRating(
    before?.data?.ratings?.find(
      (line) => line.platform === main?.platform && line.speed === main?.speed,
    ),
  )

  // Named locals: the identifier is what a translator sees as the placeholder.
  const blunders = formatCount(now.blunders)
  const wins = formatCount(now.wins)
  const losses = formatCount(now.losses)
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
      key: 'rating',
      label: t`Rating`,
      value: rating === null ? '—' : String(Math.round(rating)),
      caption: main ? `${platformName(main.platform)} · ${speedName(main.speed)}` : '',
      change: change(rating, ratingWas),
      digits: 0,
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
  const lines = (data?.ratings ?? []).filter(
    // One point is a dot with a name on it; only the line the number quotes earns that.
    (line, index) => line.platform === main?.platform && (index === 0 || line.points.length > 1),
  )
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
      ...Object.fromEntries(
        lines.map((line) => [
          line.speed,
          line.points.find((point) => point.key === key)?.rating ?? null,
        ]),
      ),
    }
  })

  const note: Record<Metric, ReactNode> = {
    blunders: <Trans>dashed: your average</Trans>,
    hung: <Trans>dashed: your average</Trans>,
    score: <Trans>dashed: 50%</Trans>,
    rating: main ? platformName(main.platform) : null,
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
              average={metric === 'score' ? 50 : metric === 'hung' ? now.hung : now.per100}
              lines={lines.map((line) => ({ key: line.speed, name: speedName(line.speed) }))}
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

interface Series {
  key: string
  name: string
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
  lines,
  tick,
  heading,
}: {
  metric: Metric
  label: string
  rows: Row[]
  average: number | null
  /** The rating's lines, the most played first. */
  lines: Series[]
  tick: (key: string) => string
  heading: (row: Row) => string
}) {
  const series: Series[] = metric === 'rating' ? lines : [{ key: metric, name: label }]
  const values = rows.flatMap((row) =>
    series.flatMap(({ key }) => (typeof row[key] === 'number' ? [row[key]] : [])),
  )
  if (values.length === 0) {
    return (
      <EmptyBlock className="py-2">
        {metric === 'rating' ? (
          <Trans>No rated games in this window.</Trans>
        ) : metric === 'blunders' || metric === 'hung' ? (
          <Trans>No analysed games in this window.</Trans>
        ) : (
          <Trans>No dated games in this window.</Trans>
        )}
      </EmptyBlock>
    )
  }

  const dashed = metric === 'rating' || metric === 'games' ? null : average
  const spread = dashed === null ? values : [...values, dashed]
  // A score and a rating are read by how they move; the counts are read against nothing.
  const low = metric === 'rating' || metric === 'score' ? Math.min(...spread) : 0
  const ticks = axisTicks(low, Math.max(...spread))
  const write = (value: number) =>
    metric === 'score'
      ? `${formatDecimal(value)}%`
      : metric === 'games'
        ? formatCount(value)
        : metric === 'rating'
          ? String(Math.round(value))
          : formatDecimal(value, metric === 'hung' ? 2 : 1)

  const config: ChartConfig = Object.fromEntries(
    series.map(({ key, name }, index) => [
      key,
      { label: name, color: index === 0 ? 'var(--bb-accent)' : 'var(--bb-faint)' },
    ]),
  )

  // Room for the longest name at a line's end; SVG text neither wraps nor pushes the plot.
  const longest = Math.max(...series.map(({ name }) => name.length)) + ' 1500'.length
  const right = metric === 'rating' ? longest * 5.7 + 10 : 4

  /** A dot on the newest point, and on one with a gap either side, which no line reaches. */
  const dotOf = (key: string) => {
    const newest = rows.findLastIndex((row) => row[key] !== null)
    return function Dot({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) {
      const at = index ?? -1
      const alone =
        metric !== 'rating' && (rows[at - 1]?.[key] ?? null) === null && (rows[at + 1]?.[key] ?? null) === null
      if (cx === undefined || cy === undefined || (rows[at]?.[key] ?? null) === null) return null
      if (at !== newest && !alone) return null
      return (
        <circle
          cx={cx}
          cy={cy}
          r={scalePx(3.5)}
          fill={`var(--color-${key})`}
          stroke="var(--bb-panel)"
          strokeWidth={scalePx(1.5)}
        />
      )
    }
  }

  return (
    <ChartContainer config={config} className="aspect-auto h-full min-h-0 w-full" aria-label={label}>
      <ComposedChart
        data={rows}
        margin={scaleMargin({ top: 5, right, bottom: 0, left: 0 })}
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
          tickFormatter={(value: number) => (metric === 'score' ? `${value}%` : String(value))}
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
          // The accent line last, so it lies over the grey ones where they cross.
          [...series].reverse().map(({ key }) => (
            <Line
              key={key}
              type="linear"
              dataKey={key}
              stroke={`var(--color-${key})`}
              strokeWidth={scalePx(1.7)}
              dot={dotOf(key)}
              activeDot={{ r: scalePx(3.5), strokeWidth: scalePx(1.5), stroke: 'var(--bb-panel)' }}
              // A rating holds between two games; a blunder rate without any does not exist.
              connectNulls={metric === 'rating'}
              isAnimationActive={false}
            />
          ))
        )}
        {metric === 'rating' ? <LineEnds rows={rows} series={series} /> : null}
      </ComposedChart>
    </ChartContainer>
  )
}

/** Each rating's name and newest number beside the end of its line, kept from overlapping. */
function LineEnds({ rows, series }: { rows: Row[]; series: Series[] }) {
  const plot = usePlotArea()
  const scale = useYAxisScale()
  if (!plot || !scale) return null
  const step = scalePx(13)
  const ends = series
    .flatMap(({ key, name }) => {
      const value = rows.findLast((row) => row[key] !== null)?.[key]
      const y = typeof value === 'number' ? scale(value) : undefined
      return y === undefined ? [] : [{ key, text: `${name} ${value}`, y }]
    })
    .sort((a, b) => a.y - b.y)
  // Pushed down past the one above, then the whole stack back up if it ran off the plot.
  ends.forEach((end, index) => {
    if (index > 0) end.y = Math.max(end.y, ends[index - 1]!.y + step)
  })
  let floor = plot.y + plot.height
  for (const end of [...ends].reverse()) {
    end.y = Math.min(end.y, floor)
    floor = end.y - step
  }
  return (
    <g>
      {ends.map((end) => (
        <text
          key={end.key}
          x={plot.x + plot.width + scalePx(6)}
          y={end.y}
          dominantBaseline="central"
          fill={end.key === series[0]?.key ? 'var(--bb-text)' : 'var(--bb-muted)'}
          fontSize={rem(10.5)}
        >
          {end.text}
        </text>
      ))}
    </g>
  )
}
