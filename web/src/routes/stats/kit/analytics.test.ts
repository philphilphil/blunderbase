import { describe, expect, it } from 'vitest'

import {
  WINDOW_DAYS,
  anchorOf,
  asPercent,
  deltaTone,
  formatCount,
  formatDelta,
  fullDate,
  hourLabel,
  num,
  numOr,
  parseCollectionParam,
  axisTicks,
  everyPeriod,
  periodLabel,
  precedingWindow,
  shortDate,
  windowProse,
  windowRange,
} from './analytics'

const NOW = new Date('2026-08-26T12:00:00.000Z')
const DAY = 86_400_000

describe('parseCollectionParam', () => {
  it('reads a positive id and nothing else', () => {
    expect(parseCollectionParam('7')).toBe(7)
    expect(parseCollectionParam(null)).toBeNull()
    expect(parseCollectionParam('')).toBeNull()
    expect(parseCollectionParam('0')).toBeNull()
    expect(parseCollectionParam('-3')).toBeNull()
    expect(parseCollectionParam('2.5')).toBeNull()
    expect(parseCollectionParam('league')).toBeNull()
  })
})

describe('windowRange', () => {
  it('is unbounded for "all", so the filters carry nothing', () => {
    expect(windowRange('all', NOW)).toEqual({})
  })

  it('ends now and reaches back the window length', () => {
    const range = windowRange('30d', NOW)
    expect(range.until).toBe(NOW.toISOString())
    expect(Date.parse(range.until as string) - Date.parse(range.since as string)).toBe(
      WINDOW_DAYS['30d'] * DAY,
    )
  })
})

describe('precedingWindow', () => {
  it('is the equally long window ending where the current one starts', () => {
    const current = windowRange('7d', NOW)
    const previous = precedingWindow(current)
    expect(previous).not.toBeNull()
    expect(previous?.then_end).toBe(current.since)
    expect(previous?.now_end).toBe(current.until)
    expect(Date.parse(previous!.then_end) - Date.parse(previous!.then_start)).toBe(7 * DAY)
  })

  it('has nothing to compare against when the window is unbounded', () => {
    expect(precedingWindow({})).toBeNull()
    expect(precedingWindow({ since: NOW.toISOString() })).toBeNull()
  })

  it('refuses a window that runs backwards', () => {
    expect(
      precedingWindow({
        since: NOW.toISOString(),
        until: new Date(NOW.getTime() - DAY).toISOString(),
      }),
    ).toBeNull()
  })

  it('is stable across calls, so the query key does not churn', () => {
    const filters = windowRange('30d', NOW)
    expect(precedingWindow(filters)).toEqual(precedingWindow(filters))
  })
})

describe('anchorOf', () => {
  it('ends the window at the newest game when that is in the past', () => {
    const stale = '2016-12-07T13:17:53.133000+00:00'
    expect(anchorOf(stale, NOW).toISOString()).toBe(new Date(stale).toISOString())
  })

  it('ends the window now when the newest game is today', () => {
    const today = new Date(NOW.getTime() - 3600_000).toISOString()
    expect(anchorOf(today, NOW).getTime()).toBe(NOW.getTime() - 3600_000)
    expect(windowProse('7d', 'iso', anchorOf(today, NOW), NOW)).toBe('the last 7 days')
  })

  it('falls back to now when nothing has been imported or the stamp is junk', () => {
    expect(anchorOf(null, NOW)).toBe(NOW)
    expect(anchorOf('not a date', NOW)).toBe(NOW)
  })

  it('never runs past now, so a clock-skewed game does not open a future window', () => {
    const future = new Date(NOW.getTime() + 10 * DAY).toISOString()
    expect(anchorOf(future, NOW)).toBe(NOW)
  })
})

describe('windowProse', () => {
  it('reads as "the last N days" while the anchor is current', () => {
    expect(windowProse('30d', 'iso', NOW, NOW)).toBe('the last 30 days')
    expect(windowProse('all', 'iso', NOW, NOW)).toBe('all time')
  })

  it('names the date it ends on once the anchor is in the past, in the reader’s format', () => {
    const anchor = new Date('2016-12-07T13:17:53.000Z')
    expect(windowProse('90d', 'iso', anchor, NOW)).toBe('the 90 days to 2016-12-07')
    expect(windowProse('90d', 'dmy-dot', anchor, NOW)).toBe('the 90 days to 07.12.2016')
  })
})

describe('reading buckets', () => {
  const bucket = {
    key: 'middlegame',
    blunder: 28,
    blunder_rate: 0.1037,
    avg_win_loss: null,
  }

  it('reads a number and refuses anything else', () => {
    expect(num(bucket, 'blunder')).toBe(28)
    expect(num(bucket, 'avg_win_loss')).toBeNull()
    expect(num(bucket, 'key')).toBeNull()
    expect(num(undefined, 'blunder')).toBeNull()
  })

  it('defaults a missing count to zero', () => {
    expect(numOr(bucket, 'mistake')).toBe(0)
    expect(numOr(bucket, 'mistake', 7)).toBe(7)
  })
})

describe('numbers', () => {
  it('turns a backend fraction into a percentage', () => {
    expect(asPercent(0.4831)).toBe(48.3)
    expect(asPercent(null)).toBeNull()
  })

  it('signs a delta with the typographic minus', () => {
    expect(formatDelta(1.64)).toBe('+1.6')
    expect(formatDelta(-0.42)).toBe('−0.4')
    expect(formatDelta(0)).toBe('±0.0')
    expect(formatDelta(null)).toBe('—')
  })

  it('reads a direction as progress or as regress', () => {
    expect(deltaTone(-0.4, true)).toBe('good')
    expect(deltaTone(0.4, true)).toBe('blunder')
    expect(deltaTone(0.4, false)).toBe('good')
    expect(deltaTone(0, true)).toBe('dim')
    expect(deltaTone(null, true)).toBe('dim')
  })

  it('formats counts and dates the way the design writes them', () => {
    expect(formatCount(1284)).toBe((1284).toLocaleString())
    expect(formatCount(null)).toBe('—')
    expect(shortDate(null, 'iso')).toBe('—')
    expect(shortDate('not a date', 'iso')).toBe('—')
    expect(shortDate('2016-12-07T13:17:53Z', 'dmy-dot')).toBe('07.12.')
    expect(fullDate('2016-12-07T13:17:53Z', 'mdy-slash')).toBe('12/07/2016')
    expect(hourLabel('7')).toBe('07:00')
    expect(hourLabel('total')).toBe('total')
  })

  it('names a rating_trend bucket by its week, its month or its year', () => {
    // The whole year, in the page's language: `Dec 16` read as the 16th of December.
    expect(periodLabel('2016-12', 'iso')).toBe('Dec 2016')
    expect(periodLabel('2016', 'iso')).toBe('2016')
    expect(periodLabel('total', 'iso')).toBe('total')
    // An ISO week by its Monday, which for week 1 can be in the year before.
    expect(periodLabel('2026-W38', 'dmy-dot')).toBe('14.09.')
    expect(periodLabel('2026-W01', 'dmy-dot')).toBe('29.12.')
  })

  it('puts the periods nobody played in back on the axis', () => {
    expect(everyPeriod(['2025-11', '2026-02'])).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
    // 2026 has a week 53 and 2025 has not.
    expect(everyPeriod(['2026-W52', '2027-W01'])).toEqual(['2026-W52', '2026-W53', '2027-W01'])
    expect(everyPeriod(['2025-W52', '2026-W02'])).toEqual(['2025-W52', '2026-W01', '2026-W02'])
    expect(everyPeriod(['2019', '2021'])).toEqual(['2019', '2020', '2021'])
    expect(everyPeriod(['2026-W40'])).toEqual(['2026-W40'])
    expect(everyPeriod([])).toEqual([])
    // Not a period this build knows: drawn as it came rather than counted up for ever.
    expect(everyPeriod(['spring', 'summer'])).toEqual(['spring', 'summer'])
  })

  it('ends an axis on round numbers around the values', () => {
    expect(axisTicks(0, 13.4)).toEqual([0, 5, 10, 15])
    expect(axisTicks(0, 0.77)).toEqual([0, 0.5, 1])
    expect(axisTicks(1234, 1724)).toEqual([1200, 1400, 1600, 1800])
    // One flat value still gets a range to stand in.
    expect(axisTicks(1500, 1500).length).toBeGreaterThan(1)
    expect(axisTicks(0, 0)[0]).toBe(0)
  })
})
