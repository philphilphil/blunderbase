import { describe, expect, it } from 'vitest'

import { formatClock, parseClock } from './timeControl'

describe('formatClock', () => {
  it('writes the base in minutes, and both spellings of no increment the same', () => {
    expect(formatClock('600+5')).toBe('10+5')
    expect(formatClock('600+0')).toBe('10+0')
    expect(formatClock('600')).toBe('10+0')
    expect(formatClock('45+0')).toBe('0.75+0')
  })

  it('leaves another format intact', () => {
    expect(formatClock('1/86400')).toBe('1/86400')
    expect(formatClock('40/9000:1800')).toBe('40/9000:1800')
  })
})

describe('parseClock', () => {
  it('reads minutes and an increment', () => {
    expect(parseClock('10+5')).toBe('600+5')
    expect(parseClock(' 45 + 45 ')).toBe('2700+45')
    expect(parseClock('10')).toBe('600+0')
    expect(parseClock('10+')).toBe('600+0')
    expect(parseClock('0+1')).toBe('0+1')
    expect(parseClock('1.5+0')).toBe('90+0')
    expect(parseClock('1,5')).toBe('90+0')
  })

  it('reads a base of 180 or more as seconds, so a stored clock can be pasted', () => {
    expect(parseClock('600+5')).toBe('600+5')
    expect(parseClock('180+2')).toBe('180+2')
    expect(parseClock('179')).toBe('10740+0')
  })

  it('passes through what is not a clock', () => {
    expect(parseClock('1/86400')).toBe('1/86400')
    expect(parseClock('')).toBe('')
  })

  it('finds every clock a list shows, down to the second', () => {
    for (let seconds = 0; seconds < 180 * 60; seconds += 1) {
      const stored = `${seconds}+3`
      expect(parseClock(formatClock(stored))).toBe(stored)
    }
  })
})
