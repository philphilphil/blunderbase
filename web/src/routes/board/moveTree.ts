/**
 * The moves on the Board as they are drawn: rows of moves, a side line under the move it
 * stands in for.
 *
 * The server sends the tree flat (`LiveState.tree`), and flat is how it is walked here too: a
 * pasted analysis can be hundreds of moves deep, so nothing in this file recurses.
 */
import type { LiveTreeMove } from '@/lib/api/types'

/**
 * One row of the Moves card. A line is cut wherever something stands beside one of its moves:
 * the side lines go under that move, and the line goes on in a row of its own below them, as
 * in a book.
 */
export interface LineRow {
  /** 0 is the main line, 1 a side line of it, 2 a side line of that. */
  depth: number
  /** The first row of its line, and not one that goes on below something. */
  opens: boolean
  /** How many moves were played before the row's first one, for the move numbers. */
  base: number
  moves: LiveTreeMove[]
}

type Children = ReadonlyMap<number | null, readonly LiveTreeMove[]>

function childrenOf(tree: readonly LiveTreeMove[]): Children {
  const children = new Map<number | null, LiveTreeMove[]>()
  for (const move of tree) {
    const siblings = children.get(move.parent)
    if (siblings) siblings.push(move)
    else children.set(move.parent, [move])
  }
  return children
}

export function moveRows(tree: readonly LiveTreeMove[]): LineRow[] {
  const children = childrenOf(tree)
  const rows: LineRow[] = []
  const first = children.get(null)?.[0]
  const waiting: { from: LiveTreeMove; depth: number; base: number; opens: boolean }[] = first
    ? [{ from: first, depth: 0, base: 0, opens: true }]
    : []
  while (waiting.length > 0) {
    const { from, depth, base, opens } = waiting.pop()!
    const moves: LiveTreeMove[] = []
    rows.push({ depth, opens, base, moves })
    for (let move: LiveTreeMove | undefined = from; move; ) {
      moves.push(move)
      const [main, ...others]: readonly LiveTreeMove[] = children.get(move.parent) ?? []
      const next: LiveTreeMove | undefined = children.get(move.id)?.[0]
      if (main !== move || others.length === 0) {
        move = next
        continue
      }
      // The last one put down is drawn first, so what goes on below goes down first.
      const played = base + moves.length
      if (next) waiting.push({ from: next, depth, base: played, opens: false })
      for (const other of others.reverse()) {
        waiting.push({ from: other, depth: depth + 1, base: played - 1, opens: true })
      }
      break
    }
  }
  return rows
}

/** The moves that lead to `at`, and `at` itself. */
export function pathTo(tree: readonly LiveTreeMove[], at: number | null | undefined): Set<number> {
  const parents = new Map(tree.map((move) => [move.id, move.parent]))
  const path = new Set<number>()
  for (let id = at ?? null; id !== null && parents.has(id); id = parents.get(id) ?? null) {
    path.add(id)
  }
  return path
}

/**
 * Where the line a move is in begins, which is what "Remove line" takes away: a side line
 * from its first move, whatever branches off inside it.
 *
 * The main line has nothing it stands in for, so of that it is the part since the last move
 * something stands beside. That is how a slip goes that was played first: the side line, the
 * move that was meant, takes its place. It never reaches back into the game the board was set
 * up with.
 */
export function lineStart(tree: readonly LiveTreeMove[], id: number): number {
  const byId = new Map(tree.map((move) => [move.id, move]))
  const children = childrenOf(tree)
  let fork: number | null = null
  for (let move = byId.get(id); move && !move.given; ) {
    const siblings = children.get(move.parent) ?? []
    if (siblings[0] !== move) return move.id
    const parent: LiveTreeMove | undefined =
      move.parent === null ? undefined : byId.get(move.parent)
    if (fork === null && (siblings.length > 1 || !parent || parent.given)) fork = move.id
    move = parent
  }
  return fork ?? id
}

/** Every move that is played after `id`, in whichever line. */
export function movesAfter(tree: readonly LiveTreeMove[], id: number): Set<number> {
  const after = new Set<number>()
  // A move always comes after the one it follows, so one pass is enough.
  for (const move of tree) {
    if (move.parent !== null && (move.parent === id || after.has(move.parent))) after.add(move.id)
  }
  return after
}
