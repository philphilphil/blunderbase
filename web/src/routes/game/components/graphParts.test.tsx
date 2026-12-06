import { render, screen } from '@testing-library/react'
import { Area, AreaChart, ReferenceLine, useYAxisScale, XAxis, YAxis } from 'recharts'
import { describe, expect, it } from 'vitest'

import { scaleMargin } from '@/lib/ui/scale'

import { EVAL_SCALE } from '../gameModel'
import { PlotMarks, PlotScale, scaleTop, type PlotPoint } from './graphParts'

const POINTS: PlotPoint[] = [
  { ply: 0, value: 80, classification: null },
  { ply: 1, value: 60, classification: 'blunder' },
  { ply: 2, value: 80, classification: null },
]

describe('PlotMarks', () => {
  it.each(['glyphs', 'dots'] as const)('paints %s over the fills and the lines', (marks) => {
    const { container } = render(
      <AreaChart width={300} height={100} data={POINTS}>
        <XAxis dataKey="ply" type="number" domain={[0, 2]} hide />
        <YAxis type="number" domain={[0, 100]} hide />
        <ReferenceLine y={75} />
        <Area dataKey="value" isAnimationActive={false} />
        <PlotMarks points={POINTS} axis={50} side={null} marks={marks} testId="marks" />
      </AreaChart>,
    )

    const layer = screen.getByTestId('marks')
    expect(layer.childElementCount).toBe(1)
    // SVG paints in document order, so "on top" is "later in the document".
    for (const selector of ['.recharts-area', '.recharts-reference-line']) {
      const under = container.querySelector(selector)
      expect(under).not.toBeNull()
      expect(under!.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })
})

describe('PlotScale', () => {
  it('labels +3, 0 and −3, off to the left of its box, letting the pointer through', () => {
    render(
      <div className="relative">
        <PlotScale lines={EVAL_SCALE} margin={{ top: 4, bottom: 2 }} testId="scale" />
      </div>,
    )
    const scale = screen.getByTestId('scale')
    expect([...scale.children].map((label) => label.textContent)).toEqual(['+3', '0', '−3'])
    expect(scale).toHaveClass('absolute', 'right-full', 'pointer-events-none')
    expect((scale.children[1] as HTMLElement).style.top).toBe(scaleTop(50, { top: 4, bottom: 2 }))
  })
})

describe('scaleTop', () => {
  /** `scaleTop`'s calc() worked out for a box `height` pixels tall. */
  function resolve(css: string, height: number): number {
    const match = /^calc\(([\d.]+)px \+ ([\d.]+) \* \(100% - ([\d.]+)px\)\)$/.exec(css)
    expect(match).not.toBeNull()
    const [, top, share, margins] = match!.map(Number)
    return top + share * (height - margins)
  }

  // The label outside the box and the line inside it must agree, so this asks recharts' own
  // y scale, with the eval graph's margins, where the +3 line goes, and checks the calc
  // lands on the same pixel.
  it.each([200, 46 * 1.2])('lands level with the line recharts draws, %spx tall', (height) => {
    const margin = scaleMargin({ top: 4, right: 0, bottom: 2, left: 0 })
    let drawn: number | undefined
    function Probe() {
      drawn = useYAxisScale()?.(EVAL_SCALE[0].value)
      return null
    }
    render(
      <AreaChart width={300} height={height} data={POINTS} margin={margin}>
        <XAxis dataKey="ply" type="number" domain={[0, 2]} hide />
        <YAxis type="number" domain={[0, 100]} hide />
        <Area dataKey="value" isAnimationActive={false} />
        <Probe />
      </AreaChart>,
    )
    expect(drawn).toBeDefined()
    expect(resolve(scaleTop(EVAL_SCALE[0].value, margin), height)).toBeCloseTo(drawn!, 1)
  })

  // The plot's floor height (2.875rem at the 120 % root): the three still a label apart.
  it('keeps the three labels a label’s height apart at the plot’s floor', () => {
    const margin = scaleMargin({ top: 4, right: 0, bottom: 2, left: 0 })
    const ys = EVAL_SCALE.map((line) => resolve(scaleTop(line.value, margin), 46 * 1.2))
    const label = 10 * 1.2
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(label)
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(label)
  })
})
