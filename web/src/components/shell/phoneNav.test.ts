import { describe, expect, it } from 'vitest'

import { hasBoard, walk, wayBack, type Stop } from './phoneNav'

const at = (pathname: string, search = ''): Stop => ({ pathname, search })
const walked = (...stops: Stop[]) => stops.reduce<Stop[]>(walk, [])

describe('hasBoard', () => {
  it.each(['/board', '/explorer', '/repertoire', '/games/14', '/correspondence/7', '/reference/masters/x'])(
    'is true of %s',
    (path) => expect(hasBoard(path)).toBe(true),
  )
  it.each(['/', '/games', '/correspondence', '/notes', '/stats/blunders', '/settings/general'])(
    'is false of %s',
    (path) => expect(hasBoard(path)).toBe(false),
  )
})

describe('the way back', () => {
  it('is none where the tab bar is', () => {
    expect(wayBack(walked(at('/board'), at('/notes')))).toBeNull()
  })

  it('leads to the list it came from, as it was', () => {
    expect(wayBack(walked(at('/games', '?page=3'), at('/board')))).toMatchObject({
      to: '/games?page=3',
      label: { message: 'Games' },
    })
  })

  it('leads to the game the Board was opened from', () => {
    expect(wayBack(walked(at('/games'), at('/games/14', '?ply=9'), at('/board')))).toMatchObject({
      to: '/games/14?ply=9',
      label: { message: 'Game' },
    })
  })

  it('is not a step of the Explorer’s own moves', () => {
    const trail = walked(at('/stats'), at('/explorer'), at('/explorer', '?moves=e4'))
    expect(wayBack(trail)).toMatchObject({ to: '/stats' })
  })

  it('does not go round between two boards', () => {
    const trail = walked(at('/notes'), at('/explorer'), at('/board'), at('/explorer'))
    expect(wayBack(trail)).toMatchObject({ to: '/notes' })
  })

  it('is the dashboard after a reload', () => {
    expect(wayBack(walked(at('/board')))).toMatchObject({ to: '/', label: { message: 'Dashboard' } })
  })
})
