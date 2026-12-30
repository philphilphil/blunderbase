import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { ImportJob } from '@/lib/api/types'
import { formatScore, formatWinLoss } from '@/lib/chess/evaluation'
import { formatCount } from '@/lib/i18n/number'
import { formatMemory } from '@/routes/correspondence/searches'
import { formatCount as shortened } from '@/routes/explorer/reference'
import { formatAvgDrop } from '@/routes/explorer/stats'
import { formatCount as rounded, formatDelta } from '@/routes/stats/kit/analytics'

import { duration, fileSize } from './format'

const lasted = (ms: number) =>
  ({
    started_at: '2026-10-08T09:00:00.000Z',
    finished_at: new Date(Date.parse('2026-10-08T09:00:00.000Z') + ms).toISOString(),
  }) as ImportJob

describe('fileSize', () => {
  it('writes a size in the unit it is readable in', () => {
    expect(fileSize(512)).toBe('512 B')
    expect(fileSize(12_400)).toBe('12 kB')
    expect(fileSize(481_001_472)).toBe('481.0 MB')
    expect(fileSize(1_350_000_000)).toBe('1.4 GB')
  })
})

describe('numbers in German', () => {
  beforeEach(() => {
    // The app's language alone, in what is still an English browser (`setup.node.ts`).
    i18n.loadAndActivate({ locale: 'de', messages: {} })
  })

  afterEach(() => {
    i18n.loadAndActivate({ locale: 'en', messages: {} })
  })

  it('have a comma for the decimals and a point for the thousands', () => {
    expect(fileSize(481_001_472)).toBe('481,0 MB')
    expect(duration(lasted(1_300))).toBe('1,3s')
    expect(formatMemory(1536)).toBe('1,5 GB')
    expect(formatMemory(8192)).toBe('8 GB')
    expect(formatCount(1284)).toBe('1.284')
    expect(rounded(1284.4)).toBe('1.284')
    expect(formatDelta(-1.64)).toBe('−1,6')
    expect(formatDelta(0)).toBe('±0,0')
    expect(formatAvgDrop(4.2)).toBe('−4,2%')
    expect(formatWinLoss(27.4)).toBe('−27,4%')
    // Pawns are chess notation and keep the point.
    expect(formatScore({ cp: 38 })).toBe('+0.38')
    expect(shortened(2_640_000)).toBe('2,6M')
  })
})
