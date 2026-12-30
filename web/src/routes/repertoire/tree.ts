/**
 * The repertoire tree, as the page has to read it: by position, by path, and in reading order.
 *
 * The backend hands over one nested payload per colour and nothing else — no cursor, no
 * "current node". Everything the page shows is derived from the line in the URL, so the
 * questions asked here are the only ones there are: *what is prepared in this position*,
 * *what path reaches this node*, and *in what order do the nodes print*. Keeping them in a
 * plain module rather than in the component is what makes them testable without a DOM, and
 * what keeps the page from growing a second, subtly different walk.
 *
 * **What is prepared is asked of the position, not of the path** (`byPosition`), the way the
 * backend and the Explorer ask it: 1.d4 e6 2.e4 d5 stands where 1.e4 e6 2.d4 d5 does, and
 * the answer to it is the same 3.Nc3. A line that transposes into a prepared one is stored
 * only as far as the move that gets there, so a node with no children is not yet the end of
 * a line — every question below about what follows a move goes through the position it
 * reaches. Only the printed tree (`collapseTree`) is the stored one.
 *
 * Sibling order is `rank` then `id`, exactly as the contract states, and the first move
 * after that sort is the main move. The page never trusts `rank === 0` on its own: a branch
 * may hold only the alternatives of a position another branch holds the main move of, and
 * "the move printed first" and "the move called main" must not be able to disagree on
 * screen.
 */
import type { RepertoireNode } from '@/lib/api/types'
import { START_EPD, type LineStep } from '@/routes/explorer/line'

/** Siblings in printing order: `rank` first, `id` as the tie-break. */
export function sortSiblings(nodes: readonly RepertoireNode[]): RepertoireNode[] {
  return [...nodes].sort((left, right) => left.rank - right.rank || left.id - right.id)
}

function childrenOf(node: RepertoireNode): RepertoireNode[] {
  return node.children ?? []
}

/** A repertoire looked up by position, each position being its EPD. */
export interface PositionBook {
  /** The moves that reach a position: more than one where two move orders meet. */
  arrivals: ReadonlyMap<string, readonly RepertoireNode[]>
  /** What is prepared in a position, main move first, each move once. */
  moves: ReadonlyMap<string, readonly RepertoireNode[]>
}

/** The tree by position: what every branch that reaches one says there, taken together. */
export function byPosition(roots: readonly RepertoireNode[]): PositionBook {
  const arrivals = new Map<string, RepertoireNode[]>()
  // The start position is no node; the first moves are what is prepared in it.
  const following = new Map<string, RepertoireNode[]>([[START_EPD, [...roots]]])
  const pending = [...roots]
  for (let node = pending.pop(); node; node = pending.pop()) {
    const children = childrenOf(node)
    arrivals.set(node.epd, [...(arrivals.get(node.epd) ?? []), node])
    following.set(node.epd, [...(following.get(node.epd) ?? []), ...children])
    pending.push(...children)
  }
  const moves = new Map<string, RepertoireNode[]>()
  for (const [epd, nodes] of following) {
    const seen = new Set<string>()
    moves.set(
      epd,
      sortSiblings(nodes).filter((node) => !seen.has(node.uci) && seen.add(node.uci)),
    )
  }
  for (const [epd, nodes] of arrivals) arrivals.set(epd, sortSiblings(nodes))
  return { arrivals, moves }
}

/** Whether a position is in the repertoire, by any move order. The initial array always is. */
export function holds(book: PositionBook, epd: string): boolean {
  return book.moves.has(epd)
}

// One array for every position outside the repertoire, so it is the same one on every render.
const NO_MOVES: readonly RepertoireNode[] = []

/** What is prepared in a position, main move first; nothing outside the repertoire. */
export function movesAt(book: PositionBook, epd: string): readonly RepertoireNode[] {
  return book.moves.get(epd) ?? NO_MOVES
}

/**
 * The node whose comment speaks for the position a move reaches: the move's own, or where it
 * has none, the one written on another move that gets there. The knowledge panel on the Board
 * reads it the same way. Null only when nothing reaches the position.
 */
export function commentedAt(
  book: PositionBook,
  epd: string,
  own: RepertoireNode | null,
): RepertoireNode | null {
  if (own?.comment) return own
  const arrivals = book.arrivals.get(epd) ?? []
  return arrivals.find((node) => node.comment) ?? own ?? arrivals[0] ?? null
}

/**
 * The node the path ends on, or null when no branch is written that way (or the path is
 * empty — the initial array is a position, not a move, and no node stands for it).
 */
export function nodeAt(
  roots: readonly RepertoireNode[],
  ucis: readonly string[],
): RepertoireNode | null {
  let level = roots
  let node: RepertoireNode | null = null
  for (const uci of ucis) {
    node = level.find((candidate) => candidate.uci === uci) ?? null
    if (!node) return null
    level = childrenOf(node)
  }
  return node
}

/** The path that reaches a node id, or null when no branch holds it. */
export function pathOf(roots: readonly RepertoireNode[], id: number): string[] | null {
  for (const node of roots) {
    if (node.id === id) return [node.uci]
    const deeper = pathOf(childrenOf(node), id)
    if (deeper) return [node.uci, ...deeper]
  }
  return null
}

/**
 * The last move of a walked line, as the repertoire holds it: in the branch written the way
 * the line was walked, else in the one that reaches the position before it. Null where the
 * position may be prepared but not by this move, and at the start.
 */
export function playedNode(
  roots: readonly RepertoireNode[],
  book: PositionBook,
  steps: readonly LineStep[],
): RepertoireNode | null {
  const last = steps.at(-1)
  if (!last) return null
  const before = steps.at(-2)?.epd ?? START_EPD
  return (
    nodeAt(roots, steps.map((step) => step.uci)) ??
    movesAt(book, before).find((move) => move.uci === last.uci) ??
    null
  )
}

/**
 * The repertoire's own way to where a walked line stands, which is what a move played there
 * is stored under; the line itself where the repertoire does not hold the position.
 *
 * Walked by another order, the line would bring moves along that nobody chose: a new answer
 * to the French reached by 1.d4 says nothing about opening with 1.d4.
 */
export function ownWay(roots: readonly RepertoireNode[], steps: readonly LineStep[]): string[] {
  const book = byPosition(roots)
  const epd = steps.at(-1)?.epd ?? START_EPD
  const node = playedNode(roots, book, steps) ?? book.arrivals.get(epd)?.[0]
  if (node) return pathOf(roots, node.id) ?? []
  // In the repertoire with no move that gets there is the start position alone.
  return holds(book, epd) ? [] : steps.map((step) => step.uci)
}

/**
 * Whether a move with nothing stored under it goes on all the same, in another branch that
 * reaches its position: a line that transposes is stored only as far as this move.
 */
export function transposes(book: PositionBook, node: RepertoireNode): boolean {
  return childrenOf(node).length === 0 && movesAt(book, node.epd).length > 0
}

/** How many moves the tree holds in total — what the empty state is decided on. */
export function countNodes(roots: readonly RepertoireNode[]): number {
  return roots.reduce((total, node) => total + 1 + countNodes(childrenOf(node)), 0)
}

/** How many stored lines run through a node: its leaves, and one for a leaf itself. */
function countLeaves(node: RepertoireNode): number {
  const children = childrenOf(node)
  if (children.length === 0) return 1
  return children.reduce((total, child) => total + countLeaves(child), 0)
}

/**
 * How many finished lines follow each prepared position, a move that ends its line counting
 * as one. A line that comes back to a position it has passed ends there, or it would never
 * be counted out. All of them at once, because lines that transpose share their endings.
 */
export function lineCounter(book: PositionBook): (move: RepertoireNode) => number {
  const known = new Map<string, number>()
  const count = (epd: string): number => {
    const found = known.get(epd)
    if (found !== undefined) return found
    known.set(epd, 1)
    const total = movesAt(book, epd).reduce((sum, move) => sum + count(move.epd), 0) || 1
    known.set(epd, total)
    return total
  }
  return (move) => count(move.epd)
}

/**
 * The first comment at or below a move, as far as the line has no choice in it.
 *
 * A row of the "from here" table stands for everything up to the next fork, and the
 * comment that explains a reply is often written a move or two later, on the owner's own
 * answer — so the row shows the first one found before the line branches.
 */
export function leadingComment(book: PositionBook, move: RepertoireNode): string {
  const passed = new Set<string>()
  let at = move
  while (!passed.has(at.epd)) {
    const comment = commentedAt(book, at.epd, at)?.comment
    if (comment) return comment
    passed.add(at.epd)
    const following = movesAt(book, at.epd)
    if (following.length !== 1) break
    at = following[0]
  }
  return ''
}

/**
 * Where the line next has a choice in it, or ends: the path walked forward for as long as
 * exactly one move follows. Null when it cannot move — no single continuation, or the
 * position is not in the repertoire.
 */
export function nextFork(
  book: PositionBook,
  epd: string,
  ucis: readonly string[],
): string[] | null {
  const path = [...ucis]
  // A repertoire may shuffle back to where it was, and that has no fork ahead either.
  const passed = new Set<string>()
  let at = epd
  while (!passed.has(at)) {
    passed.add(at)
    const following = movesAt(book, at)
    if (following.length !== 1) break
    path.push(following[0].uci)
    at = following[0].epd
  }
  return path.length > ucis.length ? path : null
}

/** One move of a run, with what a click on it needs. */
export interface RunMove {
  node: RepertoireNode
  /** The full UCI path from the initial array — what clicking the move sets `?line=` to. */
  path: string[]
  /** Absolute, like `LineStep.ply`: 0 is White's first move. */
  ply: number
}

/**
 * A stretch of the tree with no choice in it, and what branches off its last move.
 *
 * This is the unit the tree view prints: a repertoire is mostly moves that have exactly
 * one continuation, so a row per move spends the page on rows that decide nothing. A run
 * is one row; a new row starts only where the tree forks.
 */
export interface RepertoireRun {
  moves: RunMove[]
  branches: RepertoireRun[]
  /** How many finished lines run through it — what a folded run says it is hiding. */
  lines: number
}

/** The whole tree as runs, siblings in printing order, the main move first. */
export function collapseTree(
  roots: readonly RepertoireNode[],
  prefix: readonly string[] = [],
): RepertoireRun[] {
  return sortSiblings(roots).map((start) => {
    const moves: RunMove[] = []
    let node = start
    let path = [...prefix, start.uci]
    for (;;) {
      moves.push({ node, path, ply: path.length - 1 })
      const children = childrenOf(node)
      if (children.length !== 1) break
      node = children[0]
      path = [...path, node.uci]
    }
    return {
      moves,
      branches: childrenOf(node).length > 1 ? collapseTree(childrenOf(node), path) : [],
      lines: countLeaves(start),
    }
  })
}

/**
 * The tree with only the finished lines `keep` says yes to, and the moves that lead to
 * them. A line is the nodes from the first move to a leaf, in order.
 *
 * Filters are asked of whole lines rather than of moves because a line is what the owner
 * is looking for — "the ones I wrote something on", "the ones that stop on the opponent's
 * move" — and a tree pruned move by move would keep fragments that reach nowhere.
 */
export function pruneTree(
  roots: readonly RepertoireNode[],
  keep: (line: readonly RepertoireNode[]) => boolean,
  prefix: readonly RepertoireNode[] = [],
): RepertoireNode[] {
  const kept: RepertoireNode[] = []
  for (const node of roots) {
    const line = [...prefix, node]
    const children = childrenOf(node)
    if (children.length === 0) {
      if (keep(line)) kept.push(node)
      continue
    }
    const below = pruneTree(children, keep, line)
    if (below.length > 0) kept.push({ ...node, children: below })
  }
  return kept
}
