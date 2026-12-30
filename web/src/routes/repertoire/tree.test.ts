import { describe, expect, it } from 'vitest'

import type { RepertoireNode } from '@/lib/api/types'
import { START_EPD, buildLine, epdOf } from '@/routes/explorer/line'

import {
  byPosition,
  collapseTree,
  commentedAt,
  countNodes,
  holds,
  leadingComment,
  lineCounter,
  movesAt,
  nextFork,
  nodeAt,
  ownWay,
  pathOf,
  pruneTree,
  type RepertoireRun,
  sortSiblings,
  transposes,
} from './tree'

let nextId = 0

/** A node with everything the contract requires, so a fixture names only what it is about. */
function node(
  uci: string,
  san: string,
  extra: Partial<RepertoireNode> = {},
): RepertoireNode {
  nextId += 1
  return {
    id: nextId,
    uci,
    san,
    comment: '',
    rank: 0,
    epd: `epd-${uci}`,
    children: [],
    ...extra,
  }
}

/**
 * 1.e4 (main) with 1.d4 beside it; after 1.e4 the mainline runs 1…e5 2.Nf3, with 1…c5 as
 * a sideline. Ids are explicit because half of what is tested here is the ordering.
 */
function repertoire(): RepertoireNode[] {
  const nf3 = node('g1f3', 'Nf3', { id: 40 })
  const e5 = node('e7e5', 'e5', { id: 20, children: [nf3] })
  const c5 = node('c7c5', 'c5', { id: 30, rank: 1, comment: 'the Sicilian' })
  const e4 = node('e2e4', 'e4', { id: 10, children: [e5, c5] })
  const d4 = node('d2d4', 'd4', { id: 11, rank: 1 })
  return [e4, d4]
}

/** A tree of whole lines with the positions they really reach, ranks in the order given. */
function treeOf(...lines: string[][]): RepertoireNode[] {
  const roots: RepertoireNode[] = []
  for (const line of lines) {
    let level = roots
    for (const step of buildLine(line).steps) {
      let found = level.find((each) => each.uci === step.uci)
      if (!found) {
        found = node(step.uci, step.san, { rank: level.length, epd: step.epd, children: [] })
        level.push(found)
      }
      level = found.children!
    }
  }
  return roots
}

const at = (...ucis: string[]) => epdOf(buildLine(ucis).fen)

/** The French with its answer, and 1.d4 stored as far as the move that transposes into it. */
const FRENCH = ['e2e4', 'e7e6', 'd2d4']
const FRENCH_BY_D4 = ['d2d4', 'e7e6', 'e2e4']
const french = () => treeOf([...FRENCH, 'd7d5', 'b1c3'], FRENCH_BY_D4)

describe('sortSiblings', () => {
  it('orders by rank and then by id, and does not mutate its input', () => {
    const nodes = [
      node('a2a3', 'a3', { id: 3, rank: 1 }),
      node('b2b3', 'b3', { id: 1, rank: 1 }),
      node('c2c3', 'c3', { id: 9, rank: 0 }),
    ]
    expect(sortSiblings(nodes).map((each) => each.id)).toEqual([9, 1, 3])
    expect(nodes.map((each) => each.id)).toEqual([3, 1, 9])
  })
})

describe('nodeAt', () => {
  it('answers with the node the path ends on', () => {
    expect(nodeAt(repertoire(), ['e2e4', 'c7c5'])?.id).toBe(30)
  })

  it('is null for a path that leaves the repertoire', () => {
    expect(nodeAt(repertoire(), ['e2e4', 'e7e5', 'b1c3'])).toBeNull()
  })

  it('is null at the initial array, which no node stands for', () => {
    expect(nodeAt(repertoire(), [])).toBeNull()
  })
})

describe('byPosition', () => {
  const sans = (moves: readonly RepertoireNode[]) => moves.map((each) => each.san)

  it('counts the initial array as in the repertoire, with the first moves in it', () => {
    expect(holds(byPosition([]), START_EPD)).toBe(true)
    expect(sans(movesAt(byPosition(repertoire()), START_EPD))).toEqual(['e4', 'd4'])
  })

  it('answers with what follows a position, main move first', () => {
    expect(sans(movesAt(byPosition(repertoire()), 'epd-e2e4'))).toEqual(['e5', 'c5'])
  })

  it('answers with nothing outside the repertoire', () => {
    const book = byPosition(repertoire())
    expect(holds(book, 'epd-g8f6')).toBe(false)
    expect(movesAt(book, 'epd-g8f6')).toEqual([])
  })

  it('finds what is prepared by whichever move order the position is reached', () => {
    const book = byPosition(treeOf([...FRENCH, 'd7d5', 'b1c3']))
    expect(holds(book, at(...FRENCH_BY_D4, 'd7d5'))).toBe(true)
    expect(sans(movesAt(book, at(...FRENCH_BY_D4, 'd7d5')))).toEqual(['Nc3'])
    // The way there is not in it: nobody prepared 1.d4.
    expect(holds(book, at('d2d4'))).toBe(false)
  })

  it('takes together what two branches hold in one position, each move once', () => {
    const roots = treeOf(
      [...FRENCH, 'd7d5', 'b1c3'],
      [...FRENCH_BY_D4, 'd7d5', 'b1d2'],
      [...FRENCH_BY_D4, 'd7d5', 'b1c3'],
    )
    const book = byPosition(roots)
    expect(sans(movesAt(book, at(...FRENCH, 'd7d5')))).toEqual(['Nc3', 'Nd2'])
    expect(sans(movesAt(book, at(...FRENCH)))).toEqual(['d5'])
  })
})

describe('commentedAt', () => {
  it('prefers the move’s own comment, then one written on another way there', () => {
    const roots = french()
    const book = byPosition(roots)
    const byE4 = nodeAt(roots, FRENCH)!
    const byD4 = nodeAt(roots, FRENCH_BY_D4)!
    expect(commentedAt(book, byD4.epd, byD4)).toBe(byD4)
    byE4.comment = 'the French'
    expect(commentedAt(book, byD4.epd, byD4)).toBe(byE4)
    byD4.comment = 'by 1.d4'
    expect(commentedAt(book, byD4.epd, byD4)).toBe(byD4)
  })

  it('is null where nothing reaches the position', () => {
    expect(commentedAt(byPosition(french()), at('c2c4'), null)).toBeNull()
  })
})

describe('pathOf', () => {
  it('finds the path to a node deep in a sideline', () => {
    expect(pathOf(repertoire(), 40)).toEqual(['e2e4', 'e7e5', 'g1f3'])
    expect(pathOf(repertoire(), 30)).toEqual(['e2e4', 'c7c5'])
  })

  it('is null for an id no branch holds', () => {
    expect(pathOf(repertoire(), 999)).toBeNull()
  })
})

describe('ownWay', () => {
  const way = (roots: RepertoireNode[], ...ucis: string[]) => ownWay(roots, buildLine(ucis).steps)
  const main = [...FRENCH, 'd7d5', 'b1c3']

  it('is the line itself where the repertoire is written that way, or not at all', () => {
    expect(way(french(), ...FRENCH_BY_D4)).toEqual(FRENCH_BY_D4)
    expect(way(french(), 'c2c4')).toEqual(['c2c4'])
    expect(way([], ...FRENCH)).toEqual(FRENCH)
  })

  it('is the branch that holds the position a line transposes into', () => {
    expect(way(french(), ...FRENCH_BY_D4, 'd7d5', 'b1c3')).toEqual(main)
    expect(way(treeOf(main), ...FRENCH_BY_D4)).toEqual(FRENCH)
  })

  it('is no move at all at the start, however the pieces got back there', () => {
    expect(way(french())).toEqual([])
    expect(way(french(), 'g1f3', 'g8f6', 'f3g1', 'f6g8')).toEqual([])
  })
})

describe('transposes', () => {
  it('tells a line that goes on in another branch from one that ends', () => {
    const roots = french()
    const book = byPosition(roots)
    expect(transposes(book, nodeAt(roots, FRENCH_BY_D4)!)).toBe(true)
    expect(transposes(book, nodeAt(roots, FRENCH)!)).toBe(false)
    expect(transposes(book, nodeAt(roots, [...FRENCH, 'd7d5', 'b1c3'])!)).toBe(false)
  })
})

describe('countNodes', () => {
  it('counts every move in every branch', () => {
    expect(countNodes(repertoire())).toBe(5)
    expect(countNodes([])).toBe(0)
  })
})

/** 1.Nf3 Nf6 2.Ng1 Ng8 and back to the start: a tree that runs in a circle by position. */
const SHUFFLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8']

describe('lineCounter', () => {
  it('counts the leaves under a move, and a leaf as one line', () => {
    const roots = repertoire()
    const count = lineCounter(byPosition(roots))
    expect(roots.map(count)).toEqual([2, 1])
  })

  it('counts on where a line transposes', () => {
    const roots = treeOf(
      [...FRENCH, 'd7d5', 'b1c3'],
      [...FRENCH, 'd7d5', 'b1d2'],
      FRENCH_BY_D4,
    )
    const [e4, d4] = roots
    const count = lineCounter(byPosition(roots))
    expect([count(e4), count(d4)]).toEqual([2, 2])
  })

  it('comes to an end where the moves go round in a circle', () => {
    const roots = treeOf(SHUFFLE)
    expect(lineCounter(byPosition(roots))(roots[0])).toBe(1)
  })
})

describe('leadingComment', () => {
  it('takes the first comment before the line branches again', () => {
    const answer = node('g1f3', 'Nf3', { comment: 'develop first' })
    const reply = node('e7e5', 'e5', { children: [answer] })
    expect(leadingComment(byPosition([reply]), reply)).toBe('develop first')
  })

  it('does not reach past a fork for one', () => {
    const roots = repertoire()
    // 1.e4 has no comment and two replies; the Sicilian's comment is not about 1.e4.
    expect(leadingComment(byPosition(roots), roots[0])).toBe('')
  })

  it('reads on where the line transposes, and stops where it goes round', () => {
    const roots = french()
    nodeAt(roots, [...FRENCH, 'd7d5', 'b1c3'])!.comment = 'the Winawer is fine'
    expect(leadingComment(byPosition(roots), roots[1])).toBe('the Winawer is fine')
    const circle = treeOf(SHUFFLE)
    expect(leadingComment(byPosition(circle), circle[0])).toBe('')
  })
})

describe('nextFork', () => {
  it('walks on for as long as only one move follows', () => {
    const book = byPosition(repertoire())
    expect(nextFork(book, 'epd-e7e5', ['e2e4', 'e7e5'])).toEqual(['e2e4', 'e7e5', 'g1f3'])
  })

  it('has nowhere to go from a fork, a leaf or a position outside the repertoire', () => {
    const book = byPosition(repertoire())
    expect(nextFork(book, START_EPD, [])).toBeNull()
    expect(nextFork(book, 'epd-e2e4', ['e2e4'])).toBeNull()
    expect(nextFork(book, 'epd-d2d4', ['d2d4'])).toBeNull()
    expect(nextFork(book, 'epd-c2c4', ['c2c4'])).toBeNull()
  })

  it('goes on through a transposition by the moves as walked', () => {
    expect(nextFork(byPosition(french()), at('d2d4'), ['d2d4'])).toEqual([
      ...FRENCH_BY_D4,
      'd7d5',
      'b1c3',
    ])
  })

  it('goes round a circle once', () => {
    expect(nextFork(byPosition(treeOf(SHUFFLE)), START_EPD, [])).toEqual(SHUFFLE)
  })
})

describe('collapseTree', () => {
  it('starts a row only where the tree forks, main move first', () => {
    const runs = collapseTree(repertoire())
    const text = (run: RepertoireRun) => run.moves.map((move) => move.node.san).join(' ')
    expect(runs.map(text)).toEqual(['e4', 'd4'])
    expect(runs[0].branches.map(text)).toEqual(['e5 Nf3', 'c5'])
    expect(runs[1].branches).toEqual([])
  })

  it('numbers plies absolutely and carries the full path of every move', () => {
    const nf3 = collapseTree(repertoire())[0].branches[0].moves[1]
    expect(nf3.ply).toBe(2)
    expect(nf3.path).toEqual(['e2e4', 'e7e5', 'g1f3'])
  })

  it('says how many lines run through each row', () => {
    const runs = collapseTree(repertoire())
    expect(runs.map((run) => run.lines)).toEqual([2, 1])
  })

  it('has nothing to print for an empty repertoire', () => {
    expect(collapseTree([])).toEqual([])
  })
})

describe('pruneTree', () => {
  it('keeps the lines asked for and the moves that lead to them', () => {
    const kept = pruneTree(repertoire(), (line) => line.some((move) => move.comment !== ''))
    expect(kept.map((move) => move.san)).toEqual(['e4'])
    expect(kept[0].children?.map((move) => move.san)).toEqual(['c5'])
  })

  it('hands the whole line to the question, first move to leaf', () => {
    const seen: string[] = []
    pruneTree(repertoire(), (line) => {
      seen.push(line.map((move) => move.san).join(' '))
      return true
    })
    expect(seen).toEqual(['e4 e5 Nf3', 'e4 c5', 'd4'])
  })

  it('does not change the tree it was given', () => {
    const tree = repertoire()
    pruneTree(tree, () => false)
    expect(countNodes(tree)).toBe(5)
  })
})
