import { DefaultZIndexes, usePlotArea, useXAxisScale, useYAxisScale, ZIndexLayer } from 'recharts'

import type { Classification, Color } from '@/lib/api/types'
import { GLYPHS, glyphFor } from '@/lib/chess/classification'
import type { EvalGraphMarks } from '@/lib/ui/evalGraphPrefs'
import { scalePx } from '@/lib/ui/scale'

import {
  barLayout,
  mateTip,
  pointSide,
  type ScaleLine,
  type Side,
} from '../gameModel'
import { EDGE_BLACK, EDGE_WHITE, FILL_BLACK, FILL_WHITE, GRAPH_BG } from './graphTokens'

/**
 * What the eval curve and the move-time plot draw the same way, in one place so the two
 * tabs of the graph pane are one instrument: a column per ply standing on an axis and
 * reaching toward a side, White's up and Black's down, and the blunder and mistake marks
 * on top of it. Which quantity a column measures is the caller's — the win percentage on
 * one tab, the seconds a move took on the other — and nothing here knows.
 */

/** The design marks — and its legend explains — only these two. */
type MarkedGlyph = 'blunder' | 'mistake'

/** The classification as a mark on the plot, or nothing for the plies that carry none. */
function markFor(classification: Classification | null): MarkedGlyph | null {
  const glyph = glyphFor(classification)
  return glyph === 'blunder' || glyph === 'mistake' ? glyph : null
}

/** One ply on either plot: where it stands on the x scale, how far from the axis, whose. */
export interface PlotPoint {
  ply: number
  value: number
  classification: Classification | null
  /** Who played the move — a set-up game's ply 0 can be Black's; parity where absent. */
  side?: Side
  /** The position is a forced mate, for either side — its column carries a `#`. */
  mate?: boolean
}

/**
 * The x axis's domain for a plot drawn in columns: the plies' own range with half a ply
 * either side. A column is centred on its ply, so on the bare range the first and last
 * would hang half off the plot and be clipped. With the padding a ply's slot is exactly
 * `plotWidth / plies`, which is the step `PlotBars` sizes its columns from — it is still
 * handed the bare range.
 */
export function padForBars([first, last]: [number, number]): [number, number] {
  return [first - 0.5, last + 0.5]
}

/**
 * One column per ply, standing on `axis` and reaching up in White's tone or down in
 * Black's — up being a value above the axis.
 *
 * It exists because the filled curve asks the reader to remember a convention — which of
 * three greys is the ground, and which half of the axis belongs to whom — while a column
 * says it by pointing. Every ply also becomes its own object, which is the honest picture
 * of what the data is: the engine's verdict after each move, or the seconds that move
 * took, not a continuous quantity.
 *
 * Drawn by hand off the chart's own scales rather than through `<Bar>`, because recharts
 * sizes bars from a *category* axis and this one is numeric (ply is a number so that
 * click-to-seek and the cursor line can position against it). `usePlotArea` and the two
 * scale hooks are recharts 3's supported way in — the same coordinates the areas use, so
 * the marks on top land on the bar tips without a second calculation.
 *
 * How wide a column is drawn at all is `barLayout`, in the model beside the curve it is
 * drawn from: it is the one part of this with a rule rather than a shape, and a rule is
 * worth a test.
 */
export function PlotBars({
  points,
  axis,
  domain,
  testId,
}: {
  points: PlotPoint[]
  axis: number
  domain: [number, number]
  testId: string
}) {
  const plot = usePlotArea()
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  if (!plot || !xScale || !yScale) return null

  const baseline = yScale(axis)
  if (baseline === undefined) return null

  const { width, rim } = barLayout(plot.width, domain[1] - domain[0] + 1)

  return (
    <g data-testid={testId}>
      {points.map((point) => {
        const x = xScale(point.ply)
        const y = yScale(point.value)
        if (x === undefined || y === undefined) return null
        const white = point.value >= axis
        const top = Math.min(y, baseline)
        const height = Math.max(1, Math.abs(y - baseline))
        const rect = (
          <rect
            x={x - width / 2}
            y={top}
            width={width}
            height={height}
            rx={width >= 3 ? 1 : 0}
            fill={white ? FILL_WHITE : FILL_BLACK}
            stroke={rim ? (white ? EDGE_WHITE : EDGE_BLACK) : undefined}
            strokeWidth={rim ? 0.75 : undefined}
          />
        )
        const tip = point.mate
          ? mateTip({ x, top, bottom: top + height, width, up: white }, scalePx(8))
          : null
        if (!tip) return <g key={point.ply}>{rect}</g>
        // The sign in the other side's colour, so it reads on either column in either theme.
        return (
          <g key={point.ply}>
            {rect}
            <text
              x={tip.x}
              y={tip.y}
              textAnchor="middle"
              dominantBaseline="central"
              className="font-mono font-bold"
              fontSize={tip.size}
              fill={white ? FILL_BLACK : FILL_WHITE}
            >
              #
            </text>
          </g>
        )
      })}
    </g>
  )
}

/**
 * Where a scale line on a 0–100 value axis stands, as a CSS `top` within a box the chart
 * fills: the chart's top margin, then the line's share of the plot between the margins —
 * the same arithmetic recharts' own y scale does, so a label beside the box lands level
 * with its line inside it at any height, without measuring anything.
 */
export function scaleTop(value: number, margin: { top: number; bottom: number }): string {
  return `calc(${margin.top}px + ${(100 - value) / 100} * (100% - ${margin.top + margin.bottom}px))`
}

/**
 * The labels of a plot's scale lines — tiny mono figures in a column outside the plot's
 * box, on the pane's own ground, right-aligned and each level with its line, the way an
 * axis is labelled. The lines themselves are the caller's `ReferenceLine`s; this only says
 * what they are. It hangs off the left edge of its positioned parent — the box the chart
 * fills — into a 1rem margin the caller leaves there, and takes the chart's top and bottom
 * margins.
 *
 * Outside the box rather than in it. Drawn on the plot, a label had to cut a hole in the
 * fill to stay legible and three numbers sitting on the curve read as part of the data; in
 * a gutter inside the box they made the box a wider, emptier thing than the plot it holds.
 * Beside it they read as the axis's labels and nothing more.
 *
 * Every label always shows: the plot's floor height (2.875rem) still leaves the three a
 * label's height apart, and out here an outer one has no edge to be clipped at.
 */
export function PlotScale({
  lines,
  margin,
  testId,
}: {
  lines: readonly ScaleLine[]
  margin: { top: number; bottom: number }
  testId: string
}) {
  return (
    <div
      data-testid={testId}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 right-full w-4 font-mono tabular text-meta text-dim"
    >
      {lines.map((line) => (
        <span
          key={line.value}
          className="absolute right-1 -translate-y-1/2 leading-none"
          style={{ top: scaleTop(line.value, margin) }}
        >
          {line.label}
        </span>
      ))}
    </div>
  )
}

/**
 * The ink a filled mark carries its glyph in. Only the two marked severities need one, and
 * both are the token the rest of the app uses for text on that colour — the pair flips with
 * the theme, because in light mode the fill is the dark half of the pair.
 */
const MARK_INK: Record<MarkedGlyph, string> = {
  blunder: 'var(--bb-blunder-ink)',
  mistake: 'var(--bb-mistake-ink)',
}

/**
 * Blunders and mistakes where they happened — the two the legend names; every other ply
 * draws nothing, and so does the opponent's when `side` narrows the marks to one player.
 *
 * The default mark is a plain disc in the severity's colour: it sits on the filled curve
 * without covering it, so the shape of the game stays what the eye reads and the disc only
 * says *that* something happened here. The louder option is the move table's own `??` and
 * `?` on a small filled tab, which says which it was in the vocabulary the reader has been
 * clicking on all game rather than in a colour they have to have learnt. All three settings
 * are offered — the disc, the tab, or a bare plot where a blunder is still visible as the
 * jump that produced it.
 *
 * Drawn as a layer off the chart's scales rather than as the curve's `dot`, because a tab
 * has to know where the walls are: it hangs outside the bar, away from the axis, and flips
 * to the inside when the plot's edge is nearer than the tab is tall. A dot renderer is
 * handed one point and no room to ask.
 *
 * In a `ZIndexLayer` because recharts paints by layer, not by the order of the JSX: areas
 * and reference lines are lifted into layers of their own, and a plain `<g>` stays under
 * both however late it is written. `scatter` is the layer its own dots take.
 *
 * No `<title>` on either shape: the plot's own hover readout already names the move, its
 * glyph and its eval, and a native SVG tooltip on top of that would be a second box saying
 * less, on its own delay, in the browser's font.
 */
export function PlotMarks({
  points,
  axis,
  side: only,
  marks,
  testId,
}: {
  points: PlotPoint[]
  axis: number
  side: Color | null
  marks: EvalGraphMarks
  testId: string
}) {
  const plot = usePlotArea()
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  if (!plot || !xScale || !yScale) return null

  const height = scalePx(11)
  const stem = scalePx(3)
  const floor = plot.y + plot.height
  if (marks === 'none') return null

  return (
    <ZIndexLayer zIndex={DefaultZIndexes.scatter}>
      <g data-testid={testId}>
        {points.map((point) => {
          const glyph = markFor(point.classification)
          if (!glyph) return null
          if (only && pointSide(point) !== only) return null
          const x = xScale(point.ply)
          const y = yScale(point.value)
          if (x === undefined || y === undefined) return null
          const colour = GLYPHS[glyph].color

          if (marks === 'dots') {
            return (
              <circle
                key={point.ply}
                cx={x}
                cy={y}
                r={scalePx(3)}
                fill={colour}
                stroke={GRAPH_BG}
                strokeWidth={scalePx(1.5)}
              />
            )
          }

          const label = GLYPHS[glyph].glyph
          const width = scalePx(label.length > 1 ? 15 : 11)
          // Outside the fill — up when the column stands above the axis, down when below —
          // unless that is where the plot ends, in which case it hangs the other way.
          let top = point.value >= axis ? y - stem - height : y + stem
          if (top < plot.y) top = y + stem
          if (top + height > floor) top = y - stem - height
          top = Math.min(Math.max(top, plot.y), floor - height)
          // The tab stays whole at the ends of the game; the stem keeps the true ply.
          const cx = Math.min(Math.max(x, plot.x + width / 2), plot.x + plot.width - width / 2)
          return (
            <g key={point.ply}>
              <line
                x1={x}
                y1={y}
                x2={x}
                y2={top > y ? top : top + height}
                stroke={colour}
                strokeWidth={scalePx(1.2)}
              />
              <rect
                x={cx - width / 2}
                y={top}
                width={width}
                height={height}
                rx={scalePx(3)}
                fill={colour}
              />
              <text
                x={cx}
                y={top + height / 2}
                textAnchor="middle"
                dominantBaseline="central"
                className="font-mono font-bold"
                fontSize={scalePx(8.5)}
                fill={MARK_INK[glyph]}
              >
                {label}
              </text>
            </g>
          )
        })}
      </g>
    </ZIndexLayer>
  )
}
