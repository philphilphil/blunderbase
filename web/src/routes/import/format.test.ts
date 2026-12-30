import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/lib/api/types'
import { formatMemory } from '@/routes/correspondence/components/CapacityStrip'
import { formatCount } from '@/routes/games/format'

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

describe('numbers in a German browser', () => {
  beforeEach(() => {
    // What `toLocaleString` does there: the tests' own default is en-US (`setup.node.ts`),
    // and a call that names a locale still gets the one it named.
    vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (
      this: number,
      locales?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions,
    ) {
      return new Intl.NumberFormat(locales ?? 'de-DE', options).format(Number(this))
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('have a comma for the decimals and a point for the thousands', () => {
    expect(fileSize(481_001_472)).toBe('481,0 MB')
    expect(duration(lasted(1_300))).toBe('1,3s')
    expect(formatMemory(1536)).toBe('1,5 GB')
    expect(formatMemory(8192)).toBe('8 GB')
    expect(formatCount(1284)).toBe('1.284')
  })
})
