import { describe, expect, it } from 'vitest'

import { moveMarkOf, sortSymbols, symbolMeaning, toggleSymbol } from './noteSymbols'

describe('toggleSymbol', () => {
  it('switches a sign on and off', () => {
    expect(toggleSymbol([], '!')).toEqual(['!'])
    expect(toggleSymbol(['!'], '!')).toEqual([])
  })

  it('gives a move one mark and a position one assessment', () => {
    expect(toggleSymbol(['!', '='], '??')).toEqual(['??', '='])
    expect(toggleSymbol(['!', '='], '±')).toEqual(['!', '±'])
    expect(toggleSymbol(['!'], '□')).toEqual(['□'])
  })

  it('lets observations and own signs add up, in the shared order', () => {
    expect(toggleSymbol(toggleSymbol(['★'], '→'), '↑')).toEqual(['↑', '→', '★'])
    expect(sortSymbols(['★', 'N', '!', '!'])).toEqual(['!', 'N', '★'])
  })
})

it('names a sign, and falls back to the sign itself', () => {
  expect(symbolMeaning('⊕')).toBe('Time trouble')
  expect(symbolMeaning('★', [{ sign: '★', meaning: 'Look at again' }])).toBe('Look at again')
  expect(symbolMeaning('★')).toBe('★')
  expect(moveMarkOf(['=', '★'])).toBeNull()
})
