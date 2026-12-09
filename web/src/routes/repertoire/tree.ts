/**
 * The repertoire tree, as the page has to read it: by path, by id, and in reading order.
 *
 * The backend hands over one nested payload per colour and nothing else — no cursor, no
 * "current node". Everything the page shows is derived from the line in the URL, which is
 * a list of UCI moves, so the three questions asked here are the only ones there are:
 * *what node does this path end on*, *what path reaches this node*, and *in what order do
 * the nodes print*. Keeping them in a plain module rather than in the component is what
 * makes them testable without a DOM, and what keeps the page from growing a second,
 * subtly different walk.
 *
 * Sibling order is `rank` then `id`, exactly as the contract states, and the first sibling
 * after that sort is the main move. The page never trusts `rank === 0` on its own: a tree
 * mid-promotion, or one a future importer wrote, could carry no zero at all, and "the move
 * printed first" and "the move called main" must not be able to disagree on screen.
 */
import type { RepertoireNode } from '@/lib/api/types'

/** Siblings in printing order: `rank` first, `id` as the tie-break. */
export function sortSiblings(nodes: readonly RepertoireNode[]): RepertoireNode[] {
  return [...nodes].sort((left, right) => left.rank - right.rank || left.id - right.id)
}

function childrenOf(node: RepertoireNode): RepertoireNode[] {
  return node.children ?? []
}

/**
 * The nodes the path passes through, in order, stopping where it leaves the repertoire.
 * A shorter answer than `ucis` is exactly how far the line is still in book.
 */
export function walk(
  roots: readonly RepertoireNode[],
  ucis: readonly string[],
): RepertoireNode[] {
  const found: RepertoireNode[] = []
  let level: readonly RepertoireNode[] = roots
  for (const uci of ucis) {
    const node = level.find((candidate) => candidate.uci === uci)
    if (!node) break
    found.push(node)
    level = childrenOf(node)
  }
  return found
}

/**
 * The node the path ends on, or null when the path leaves the repertoire (or is empty —
 * the initial array is a position, not a move, and no node stands for it).
 */
export function nodeAt(
  roots: readonly RepertoireNode[],
  ucis: readonly string[],
): RepertoireNode | null {
  if (ucis.length === 0) return null
  const found = walk(roots, ucis)
  return found.length === ucis.length ? found[found.length - 1] : null
}

/** Whether the whole line is in the repertoire. The initial array always is. */
export function inRepertoire(
  roots: readonly RepertoireNode[],
  ucis: readonly string[],
): boolean {
  return ucis.length === 0 || walk(roots, ucis).length === ucis.length
}

/**
 * What may be played from the position the line stands on — the roots at the start, the
 * node's children further in, and nothing at all once the line has left the repertoire.
 */
export function childrenAt(
  roots: readonly RepertoireNode[],
  ucis: readonly string[],
): RepertoireNode[] {
  if (ucis.length === 0) return sortSiblings(roots)
  const node = nodeAt(roots, ucis)
  return node ? sortSiblings(childrenOf(node)) : []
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

/** How many moves the tree holds in total — what the empty state is decided on. */
export function countNodes(roots: readonly RepertoireNode[]): number {
  return roots.reduce((total, node) => total + 1 + countNodes(childrenOf(node)), 0)
}

/** How many finished lines run through a move: its leaves, and one for a leaf itself. */
export function countLines(node: RepertoireNode): number {
  const children = childrenOf(node)
  if (children.length === 0) return 1
  return children.reduce((total, child) => total + countLines(child), 0)
}

/**
 * The first comment at or below a move, as far as the line has no choice in it.
 *
 * A row of the "from here" table stands for everything up to the next fork, and the
 * comment that explains a reply is often written a move or two later, on the owner's own
 * answer — so the row shows the first one found before the line branches.
 */
export function leadingComment(node: RepertoireNode): string {
  let at = node
  for (;;) {
    if (at.comment) return at.comment
    const children = childrenOf(at)
    if (children.length !== 1) return ''
    at = children[0]
  }
}

/**
 * Where the line next has a choice in it, or ends: the path walked forward for as long as
 * exactly one move follows. Null when it cannot move — no single continuation, or the line
 * has left the repertoire.
 */
export function nextFork(
  roots: readonly RepertoireNode[],
  ucis: readonly string[],
): string[] | null {
  let children = childrenAt(roots, ucis)
  if (children.length !== 1) return null
  const path = [...ucis]
  while (children.length === 1) {
    path.push(children[0].uci)
    children = childrenOf(children[0])
  }
  return path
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
      lines: countLines(start),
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
