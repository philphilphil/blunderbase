/**
 * The Stats page's small card and its rows, plus the three states every panel here and on
 * the Dashboard has to be able to be in (design 1c): loading, empty, failed.
 *
 * Geometry: a `--bb-panel` pane on a 1px `--bb-line`, barely rounded, a semibold title with
 * its unit at the far end, and rows on one line each. The cards are sized by their rows and
 * never stretch a chart to fill a frame, which is what let six of them share one screen.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { RotateCcw } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { ROW } from '@/components/ui/row'
import type { StatsResponse } from '@/lib/api/types'
import { cn } from '@/lib/utils'

import { deltaTone, formatDelta } from './analytics'

export interface StatsQuery {
  data: StatsResponse | undefined
  isPending: boolean
  isError: boolean
  error: Error | null
  refetch: () => unknown
}

/** The same dimension over the window before, handed to a card while the page compares. */
export interface Comparison {
  data: StatsResponse | undefined
  isPending: boolean
}

// --- the card ------------------------------------------------------------

export function StatCard({
  title,
  aside,
  asideTitle,
  children,
}: {
  title: ReactNode
  /** What the card's numbers are, at the far end of the title: "per 100 moves". */
  aside: ReactNode
  /** What the unit leaves out, on hover. */
  asideTitle?: string
  children: ReactNode
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-panel px-3 pt-2.5 pb-3">
      {/* A third-level heading: the cards sit under the section that names them. */}
      <header className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-lead font-semibold text-ink">{title}</h3>
        <span className="text-label text-dim" title={asideTitle}>
          {aside}
        </span>
      </header>
      <div className="flex flex-1 flex-col">{children}</div>
    </section>
  )
}

// --- states --------------------------------------------------------------

/** The pulse the design's surfaces read as while a fetch is in flight. */
export function Bar({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cn('animate-pulse rounded-sm bg-raised', className)} style={style} />
}

/** As many lines as the card will have, at their height, so nothing jumps when they land. */
export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col" data-testid="loading">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex h-[1.375rem] items-center">
          <Bar className="h-2 w-full" />
        </div>
      ))}
    </div>
  )
}

export function LoadingChart({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-1 items-end gap-2.5', className)} data-testid="loading">
      {[38, 62, 47, 80, 55, 71, 44].map((height, index) => (
        <Bar
          key={index}
          className="flex-1 rounded-t-sm rounded-b-none"
          style={{ height: `${height}%` }}
        />
      ))}
    </div>
  )
}

/** Nothing matched — the dashed idiom design 1c uses for "not here yet". */
export function EmptyBlock({
  children,
  action,
  className,
}: {
  children: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed border-edge-strong px-4 py-6 text-center',
        className,
      )}
      data-testid="empty"
    >
      <p className="max-w-[34ch] text-data leading-relaxed text-dim-2">{children}</p>
      {action}
    </div>
  )
}

/** A fetch that failed, in the blunder tint, with the one thing worth doing about it. */
export function ErrorBlock({
  error,
  onRetry,
  className,
}: {
  error: Error | null | undefined
  onRetry?: () => void
  className?: string
}) {
  const { t } = useLingui()
  return (
    <div
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-blunder/28 bg-blunder/5 px-4 py-6 text-center',
        className,
      )}
      data-testid="error"
      role="alert"
    >
      <p className="text-data font-medium text-blunder">
        <Trans>Could not load this.</Trans>
      </p>
      <p className="max-w-[38ch] font-mono text-label leading-relaxed break-words text-dim-2">
        {error?.message ?? t`the request failed`}
      </p>
      {/* The one thing to do about it, so a command: the tool button's face and its glyph,
          not a hand-built bordered box that read the same as a chip. */}
      {onRetry ? (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          <RotateCcw aria-hidden />
          <Trans>Try again</Trans>
        </Button>
      ) : null}
    </div>
  )
}

/**
 * The one place loading / error / empty are decided, so every card behaves the same way.
 * Renders `children` only when there is something to draw.
 */
export function Async({
  query,
  empty,
  emptyMessage,
  loading,
  children,
}: {
  query: {
    isPending: boolean
    isError: boolean
    error: Error | null
    refetch: () => unknown
  }
  /** Whether the resolved data has nothing in it. */
  empty?: boolean
  emptyMessage?: ReactNode
  loading?: ReactNode
  children: ReactNode
}) {
  if (query.isPending) return <>{loading ?? <LoadingRows />}</>
  if (query.isError) return <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />
  if (empty)
    return <EmptyBlock>{emptyMessage ?? <Trans>Nothing here for this window yet.</Trans>}</EmptyBlock>
  return <>{children}</>
}

// --- pieces --------------------------------------------------------------

export interface BarRow {
  key: string
  label: ReactNode
  /** The number the bar draws, written out. */
  value: string
  /** 0..100 of the track. */
  width: number
  /** The one row the card singles out, in blunder red. */
  worst?: boolean
  /** Too few moves behind it to mean much. */
  faint?: boolean
  /** The quiet last column: a count, or a movement while comparing. */
  end: ReactNode
  /** What the number is made of, on hover. */
  title: string
  /** The list of what the row counts; left out where it counts nothing. */
  to?: string
}

/**
 * A list of names, bars and numbers, one line each: a name over its own bar took twice the
 * height and put six of these cards on three screens.
 *
 * The columns belong to the list (`subgrid`), so the bars start and end together whatever
 * the longest name is in the reader's language. `mark` is the reader's own average, drawn
 * through every track: a bar past it is worse than usual, and that is the question a count
 * could not answer, since the piece moved most also has the most blunders.
 *
 * A row with somewhere to go is one link, name to count, lit on hover like any list row. The
 * hover runs a little past the text on both sides, so the row does not look cropped to it.
 */
export function BarRows({ rows, mark }: { rows: BarRow[]; mark?: number }) {
  return (
    <ul className="grid grid-cols-[fit-content(10rem)_minmax(1.5rem,1fr)_auto_auto] gap-x-2.5">
      {rows.map((row) => {
        const cells = (
          <>
            <span className="truncate text-body">{row.label}</span>
            <span aria-hidden className="relative h-1.5 rounded-r-sm bg-track">
              <span
                className={cn(
                  'absolute inset-y-0 left-0 rounded-r-sm',
                  row.worst ? 'bg-blunder' : 'bg-meter',
                )}
                style={{ width: `${Math.max(0, Math.min(100, row.width))}%` }}
              />
              {mark === undefined ? null : (
                <span
                  className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-ink"
                  style={{ left: `${mark}%` }}
                />
              )}
            </span>
            <span className="text-right font-mono font-medium tabular text-ink">{row.value}</span>
            <span className="min-w-8 text-right font-mono text-label tabular text-dim">
              {row.end}
            </span>
          </>
        )
        const line = 'col-span-full grid h-[1.375rem] grid-cols-subgrid items-center'
        return (
          <li
            key={row.key}
            title={row.title}
            data-worst={row.worst || undefined}
            className={cn(line, 'text-data', row.faint && 'opacity-55')}
          >
            {row.to === undefined ? (
              cells
            ) : (
              <Link to={row.to} className={cn(line, ROW, '-mx-1.5 rounded-sm px-1.5')}>
                {cells}
              </Link>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const DELTA_TONE = {
  good: 'text-good',
  blunder: 'text-blunder',
  dim: 'text-dim',
} as const

/** The `+3.4` / `−11` next to a KPI, coloured by whether it is progress. */
export function DeltaText({
  children,
  tone,
  className,
}: {
  children: ReactNode
  tone: 'good' | 'blunder' | 'dim'
  className?: string
}) {
  return (
    <span className={cn('font-mono text-label tabular', DELTA_TONE[tone], className)}>
      {children}
    </span>
  )
}

/**
 * A number against the window before. Rounded before it is coloured, so a change too small
 * to write is not a red ±0.0. Without `lowerIsBetter` it stays grey: neither way is progress
 * (more games), or there are too few moves to say.
 */
export function Movement({
  value,
  digits = 1,
  lowerIsBetter,
}: {
  value: number | null
  digits?: number
  lowerIsBetter?: boolean
}) {
  const rounded = value === null ? null : Number(value.toFixed(digits))
  return (
    <DeltaText tone={lowerIsBetter === undefined ? 'dim' : deltaTone(rounded, lowerIsBetter)}>
      {formatDelta(rounded, digits)}
    </DeltaText>
  )
}

/** The tiny legend swatch design 2d puts beside the "Progress" title. */
export function LegendSwatch({
  color,
  dashed = false,
  children,
}: {
  color: string
  dashed?: boolean
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-label text-soft">
      <span
        className="h-[0.125rem] w-[0.4375rem]"
        style={
          dashed
            ? {
                backgroundImage: `linear-gradient(90deg, ${color} 60%, transparent 60%)`,
              }
            : { background: color }
        }
      />
      {children}
    </span>
  )
}
