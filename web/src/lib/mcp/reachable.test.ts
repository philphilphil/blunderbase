import { describe, expect, it } from 'vitest'

import { reachableFromInternet } from './reachable'

describe('reachableFromInternet', () => {
  it.each([
    ['https://chess.example.com', true],
    ['http://chess.example.com', false],
    // Claude's servers dial port 443 and nothing else.
    ['https://chess.example.com:8443', false],
    ['http://127.0.0.1:8765', false],
    ['http://localhost:8765', false],
    ['https://localhost', false],
    ['https://192.168.1.5', false],
    ['https://[fd00::1]', false],
    ['https://nas.local', false],
    ['https://chess.home.arpa', false],
  ])('%s: %s', (origin, expected) => {
    expect(reachableFromInternet(origin)).toBe(expected)
  })
})
