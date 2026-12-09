import { describe, expect, it } from 'vitest'

import type { RepertoireNode } from '@/lib/api/types'

import {
  childrenAt,
  collapseTree,
  countLines,
  countNodes,
  inRepertoire,
  leadingComment,
  nextFork,
  nodeAt,
  pathOf,
  pruneTree,
  type RepertoireRun,
  sortSiblings,
  walk,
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

describe('walk', () => {
  it('follows a line as far as the repertoire goes', () => {
    const roots = repertoire()
    expect(walk(roots, ['e2e4', 'e7e5', 'g1f3']).map((each) => each.san)).toEqual([
      'e4',
      'e5',
      'Nf3',
    ])
  })

  it('stops where the line leaves the tree rather than throwing', () => {
    const roots = repertoire()
    expect(walk(roots, ['e2e4', 'e7e6', 'd2d4']).map((each) => each.san)).toEqual(['e4'])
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

describe('inRepertoire', () => {
  it('counts the initial array as in the repertoire', () => {
    expect(inRepertoire([], [])).toBe(true)
  })

  it('separates a line that is held from one that is not', () => {
    const roots = repertoire()
    expect(inRepertoire(roots, ['e2e4', 'e7e5'])).toBe(true)
    expect(inRepertoire(roots, ['e2e4', 'g8f6'])).toBe(false)
  })
})

describe('childrenAt', () => {
  it('answers with the roots at the start, in printing order', () => {
    expect(childrenAt(repertoire(), []).map((each) => each.san)).toEqual(['e4', 'd4'])
  })

  it('answers with a node’s children, main move first', () => {
    expect(childrenAt(repertoire(), ['e2e4']).map((each) => each.san)).toEqual(['e5', 'c5'])
  })

  it('answers with nothing once the line has left the repertoire', () => {
    expect(childrenAt(repertoire(), ['e2e4', 'g8f6'])).toEqual([])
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

describe('countNodes', () => {
  it('counts every move in every branch', () => {
    expect(countNodes(repertoire())).toBe(5)
    expect(countNodes([])).toBe(0)
  })
})

describe('countLines', () => {
  it('counts the leaves under a move, and a leaf as one line', () => {
    const [e4, d4] = repertoire()
    expect(countLines(e4)).toBe(2)
    expect(countLines(d4)).toBe(1)
  })
})

describe('leadingComment', () => {
  it('takes the first comment before the line branches again', () => {
    const answer = node('g1f3', 'Nf3', { comment: 'develop first' })
    const reply = node('e7e5', 'e5', { children: [answer] })
    expect(leadingComment(reply)).toBe('develop first')
  })

  it('does not reach past a fork for one', () => {
    const [e4] = repertoire()
    // 1.e4 has no comment and two replies; the Sicilian's comment is not about 1.e4.
    expect(leadingComment(e4)).toBe('')
  })
})

describe('nextFork', () => {
  it('walks on for as long as only one move follows', () => {
    expect(nextFork(repertoire(), ['e2e4', 'e7e5'])).toEqual(['e2e4', 'e7e5', 'g1f3'])
  })

  it('has nowhere to go from a fork, a leaf or a line outside the repertoire', () => {
    expect(nextFork(repertoire(), [])).toBeNull()
    expect(nextFork(repertoire(), ['e2e4'])).toBeNull()
    expect(nextFork(repertoire(), ['d2d4'])).toBeNull()
    expect(nextFork(repertoire(), ['c2c4'])).toBeNull()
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
