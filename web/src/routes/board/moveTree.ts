/**
 * The moves on the Board as they are drawn: the main line as rows of White's move and Black's,
 * a side line as text under the move it stands in for.
 *
 * The server sends the tree flat (`LiveState.tree`), and flat is how it is walked here too: a
 * pasted analysis can be hundreds of moves deep, so nothing in this file recurses.
 */
import type { LiveTreeMove } from '@/lib/api/types'

/** One side line, whole. The lines that leave it come after it, one deeper. */
export interface SideLine {
  /** 0 leaves the main line, 1 leaves a side line of it, and so on. */
  depth: number
  /** How many moves were played before its first one, for the move numbers. */
  base: number
  moves: LiveTreeMove[]
}

/**
 * One row of the table: a move number with White's move and Black's. Where a side line stands
 * under White's move the pair is two rows, as in game review, and `goesOn` says that Black's
 * move is in the next one.
 */
export interface MoveTableRow {
  /** How many moves were played before the row's first one. */
  base: number
  white?: LiveTreeMove
  black?: LiveTreeMove
  goesOn: boolean
  /** The side lines under it, in the order they are drawn. */
  lines: SideLine[]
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

/** The side lines that leave a line at any of `starts`, each followed by its own. */
function sideLines(
  children: Children,
  starts: readonly LiveTreeMove[],
  base: number,
): SideLine[] {
  const lines: SideLine[] = []
  // The last one put down is drawn first, so they go down in reverse.
  const waiting = starts.map((from) => ({ from, depth: 0, base })).reverse()
  while (waiting.length > 0) {
    const { from, depth, base } = waiting.pop()!
    const moves: LiveTreeMove[] = [from]
    const leaving: typeof waiting = []
    for (let last = from; ; ) {
      const [next, ...others]: readonly LiveTreeMove[] = children.get(last.id) ?? []
      if (!next) break
      for (const other of others) {
        leaving.push({ from: other, depth: depth + 1, base: base + moves.length })
      }
      moves.push(next)
      last = next
    }
    lines.push({ depth, base, moves })
    for (const line of leaving.reverse()) waiting.push(line)
  }
  return lines
}

/** `blackFirst`: the board was set up with Black to move, so the first row has no White move. */
export function moveTable(tree: readonly LiveTreeMove[], blackFirst = false): MoveTableRow[] {
  const children = childrenOf(tree)
  const rows: MoveTableRow[] = []
  let parent: number | null = null
  for (let base = 0; ; base += 1) {
    const [move, ...others]: readonly LiveTreeMove[] = children.get(parent) ?? []
    if (!move) return rows
    const lines = sideLines(children, others, base)
    if ((base % 2 === 0) !== blackFirst) {
      const goesOn = lines.length > 0 && children.has(move.id)
      rows.push({ base, white: move, goesOn, lines })
    } else {
      const open = rows.at(-1)
      if (open && open.lines.length === 0) {
        open.black = move
        open.lines = lines
      } else {
        rows.push({ base, black: move, goesOn: false, lines })
      }
    }
    parent = move.id
  }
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
