import { render, screen } from '@testing-library/react'
import { Area, AreaChart, ReferenceLine, XAxis, YAxis } from 'recharts'
import { describe, expect, it } from 'vitest'

import { PlotMarks, type PlotPoint } from './graphParts'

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
