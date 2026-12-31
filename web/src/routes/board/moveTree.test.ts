import { describe, expect, it } from 'vitest'

import type { LiveTreeMove } from '@/lib/api/types'

import { lineStart, movesAfter, moveTable, pathTo } from './moveTree'

/** `[id, parent, san]`, in the order the server sends them; the given ones by id. */
function tree(
  moves: readonly [number, number | null, string][],
  given: readonly number[] = [],
): LiveTreeMove[] {
  return moves.map(([id, parent, san]) => ({
    id,
    parent,
    san,
    uci: '',
    given: given.includes(id),
  }))
}

/** 1. e4 e6 (1... c5 2. Nf3 (2. c3 d5) d6) (1... e5) 2. d4 d5 */
const LINES = tree([
  [1, null, 'e4'],
  [2, 1, 'e6'],
  [3, 2, 'd4'],
  [4, 3, 'd5'],
  [5, 1, 'c5'],
  [6, 5, 'Nf3'],
  [7, 6, 'd6'],
  [8, 5, 'c3'],
  [9, 8, 'd5'],
  [10, 1, 'e5'],
])

/** `number of moves before: white black`, then its side lines as `depth@base moves`. */
function spelled(moves: readonly LiveTreeMove[], blackFirst = false) {
  return moveTable(moves, blackFirst).flatMap((row) => [
    `${row.base}: ${row.white?.san ?? '…'} ${row.black?.san ?? (row.goesOn ? '…' : '')}`.trim(),
    ...row.lines.map(
      (line) => `  ${line.depth}@${line.base} ${line.moves.map((move) => move.san).join(' ')}`,
    ),
  ])
}

describe('moveTable', () => {
  it('is a row for every pair while there is one line', () => {
    expect(spelled(LINES.slice(0, 4))).toEqual(['0: e4 e6', '2: d4 d5'])
    expect(spelled(LINES.slice(0, 3))).toEqual(['0: e4 e6', '2: d4'])
    expect(moveTable([])).toEqual([])
  })

  it('stands a side line whole under the move it replaces, its own lines after it', () => {
    expect(spelled(LINES)).toEqual([
      '0: e4 e6',
      '  0@1 c5 Nf3 d6',
      '  1@2 c3 d5',
      '  0@1 e5',
      '2: d4 d5',
    ])
  })

  it('splits a pair where something stands under its white move', () => {
    const lines = tree([[1, null, 'e4'], [2, 1, 'e5'], [3, null, 'd4'], [4, 3, 'd5']])
    expect(spelled(lines)).toEqual(['0: e4 …', '  0@0 d4 d5', '1: … e5'])
    // Nothing follows, so there is no other half to point to.
    expect(spelled(lines.filter((move) => move.id !== 2))).toEqual(['0: e4', '  0@0 d4 d5'])
  })

  it('starts with an empty half where Black moves first', () => {
    expect(spelled(LINES.slice(0, 4), true)).toEqual(['0: … e4', '1: e6 d4', '3: d5'])
  })

  it('copes with an analysis thousands of moves deep', () => {
    const deep: [number, number | null, string][] = []
    for (let id = 1; id < 20_000; id += 2) {
      // Every line leaves the side line before it, so each is one deeper.
      const parent = id === 1 ? null : id - 1
      deep.push([id, parent, 'a'], [id + 1, parent, 'b'])
    }
    const [row, ...rest] = moveTable(tree(deep))
    expect(rest).toEqual([])
    expect(row!.lines).toHaveLength(10_000)
    expect(row!.lines.at(-1)!.depth).toBe(9_999)
  })
})

describe('what a menu on a move takes away', () => {
  it('takes a side line from its first move, whatever branches off in it', () => {
    expect(lineStart(LINES, 7)).toBe(5)
    expect(lineStart(LINES, 9)).toBe(8)
    expect(lineStart(LINES, 10)).toBe(10)
  })

  it('takes the main line from the last move something stands beside', () => {
    expect(lineStart(LINES, 4)).toBe(2)
    expect(lineStart(LINES, 1)).toBe(1)
  })

  it('stops at the game the board was set up with', () => {
    // 1. e4 e6 is the game; 2. d4 d5 goes on from its end.
    const beyond = tree([[1, null, 'e4'], [2, 1, 'e6'], [3, 2, 'd4'], [4, 3, 'd5']], [1, 2])
    expect(lineStart(beyond, 4)).toBe(3)
  })

  it('knows what follows a move, side lines included', () => {
    expect([...movesAfter(LINES, 5)]).toEqual([6, 7, 8, 9])
    expect([...movesAfter(LINES, 4)]).toEqual([])
  })
})

it('knows the way to the move the board is on', () => {
  expect([...pathTo(LINES, 9)].sort()).toEqual([1, 5, 8, 9])
  expect(pathTo(LINES, null).size).toBe(0)
  // A frame that names a move the tree does not have yet.
  expect(pathTo(LINES, 99).size).toBe(0)
})
