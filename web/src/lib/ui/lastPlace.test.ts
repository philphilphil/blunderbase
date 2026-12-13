import { beforeEach, describe, expect, it } from 'vitest'

import { placeFor, rememberPlace } from './lastPlace'

describe('lastPlace', () => {
  beforeEach(() => sessionStorage.clear())

  it('opens a walked screen where it was left', () => {
    rememberPlace('/repertoire', '?color=black&line=e2e4,c7c5')
    expect(placeFor('/repertoire', '/games')).toBe('/repertoire?color=black&line=e2e4,c7c5')
  })

  it('keeps each screen its own place', () => {
    rememberPlace('/explorer', '?line=d2d4')
    rememberPlace('/repertoire', '?color=black')
    expect(placeFor('/explorer', '/')).toBe('/explorer?line=d2d4')
    expect(placeFor('/repertoire', '/')).toBe('/repertoire?color=black')
  })

  it('goes to the start when the screen is asked for from itself', () => {
    rememberPlace('/explorer', '?line=d2d4')
    expect(placeFor('/explorer', '/explorer')).toBe('/explorer')
  })

  it('forgets a place once the screen is back at its start', () => {
    rememberPlace('/explorer', '?line=d2d4')
    rememberPlace('/explorer', '')
    expect(placeFor('/explorer', '/')).toBe('/explorer')
  })

  it('leaves every other screen, and a link that names its own position, alone', () => {
    rememberPlace('/games', '?speed=blitz')
    expect(placeFor('/games', '/')).toBe('/games')
    rememberPlace('/explorer', '?line=d2d4')
    expect(placeFor('/explorer?line=e2e4', '/')).toBe('/explorer?line=e2e4')
  })

  it('reads storage it cannot parse as no memory', () => {
    sessionStorage.setItem('bb.lastPlace', 'not json')
    expect(placeFor('/explorer', '/')).toBe('/explorer')
  })
})
