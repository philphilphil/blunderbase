/**
 * What the live-analysis panel derives from one `stream.snapshot` frame, as pure functions.
 *
 * One convention the backend fixes and this module undoes: a snapshot line's `cp`/`mate` is
 * from the **side to move**'s point of view (contracts §1.3 — `adapters/infinite.py` flips
 * every score with `.pov(board.turn)` before it goes on the wire). Everything the app draws
 * is White-relative: the eval graph, the move list, and `MaiaPanel`'s engine column — whose
 * lines are `MoveEval.best_lines`, which `adapters/stockfish.py` writes in White's frame and
 * nothing flips. The live panel shares the move-list column with that box on the game page,
 * so a snapshot kept in the engine's frame would have the two of them print opposite signs
 * for the same position and the same engine on every Black-to-move ply. `snapshotFrom`
 * therefore flips the lines into White's frame, using the frame's *own* FEN to decide.
 */
import { Chess, normalizeMove } from 'chessops/chess'
import { parseFen } from 'chessops/fen'
import { makeSanAndPlay } from 'chessops/san'
import { parseUci } from 'chessops/util'

import { formatNodes, type Score } from '@/lib/chess/evaluation'
import type { StreamSnapshotEvent } from '@/lib/events/types'
import type { StreamLine } from '@/lib/api/types'

/** A snapshot, camel-cased, with its lines in White's frame. Nothing else is derived here. */
export interface StreamSnapshot {
  sessionId: string
  seq: number
  engineId: number
  engine: string
  runnerId: number | null
  fen: string
  multipv: number
  depth: number | null
  nodes: number | null
  nps: number | null
  timeMs: number | null
  lines: StreamLine[]
  at: string
}

/** 75 moves each without a capture or a pawn move, which ends a game without a claim. */
const SEVENTY_FIVE_MOVES = 150

/**
 * Whether the game is over in `fen`: mate, stalemate, too little material, or 75 moves without
 * progress. These are the positions `adapters/infinite.py` answers itself, since an engine has
 * nothing to search in them. A FEN that will not parse is not one of them: what is wrong with
 * it is the server's to say.
 */
export function isFinished(fen: string): boolean {
  const setup = parseFen(fen)
  if (setup.isErr) return false
  const position = Chess.fromSetup(setup.value)
  if (position.isErr) return false
  return position.value.isEnd() || position.value.halfmoves >= SEVENTY_FIVE_MOVES
}

/**
 * A UCI variation as SAN, played out from `fen`. Stops at the first move the position
 * rejects, so a PV that runs past what we can replay shows what it can.
 *
 * A FEN that will not parse gives `[]` rather than throwing: an analysis board sitting on
 * an unusual position must degrade to the raw UCI text, never blank the page.
 */
export function sanLine(fen: string, pv: string[], limit = 8): string[] {
  const setup = parseFen(fen)
  if (setup.isErr) return []
  const position = Chess.fromSetup(setup.value)
  if (position.isErr) return []

  const board = position.value
  const sans: string[] = []
  for (const uci of pv.slice(0, limit)) {
    const parsed = parseUci(uci)
    if (!parsed) break
    const move = normalizeMove(board, parsed)
    if (!board.isLegal(move)) break
    sans.push(makeSanAndPlay(board, move))
  }
  return sans
}

/**
 * `24…Rfe8 25.b3 h6` — the same numbering `gameModel.formatVariation` uses. A position
 * with no ply behind it (a bare FEN on the live board) is numbered from move 1.
 */
export function formatVariation(ply: number | null | undefined, sans: string[]): string {
  const start = typeof ply === 'number' && ply >= 0 ? ply : 0
  return sans
    .map((san, offset) => {
      const at = start + offset
      if (at % 2 === 0) return `${Math.floor(at / 2) + 1}.${san}`
      return offset === 0 ? `${Math.floor(at / 2) + 1}…${san}` : san
    })
    .join(' ')
}

/**
 * One line in White's frame. `mate` is 0 both for "has mated" and for "is mated", so the
 * sign of that pair lives in `cp` — negating both keeps them saying the same thing.
 */
function whiteRelative(line: StreamLine): StreamLine {
  return {
    ...line,
    cp: line.cp === null || line.cp === undefined ? line.cp : -line.cp,
    mate: line.mate === null || line.mate === undefined ? line.mate : -line.mate,
  }
}

/** The frame as the hook keeps it: camel case, and the lines in White's frame. */
export function snapshotFrom(event: StreamSnapshotEvent): StreamSnapshot {
  const blackToMove = event.fen.split(/\s+/)[1] === 'b'
  return {
    sessionId: event.session_id,
    seq: event.seq,
    engineId: event.engine_id,
    engine: event.engine,
    runnerId: event.runner_id ?? null,
    fen: event.fen,
    multipv: event.multipv,
    depth: event.depth ?? null,
    nodes: event.nodes ?? null,
    nps: event.nps ?? null,
    timeMs: event.time_ms ?? null,
    lines: blackToMove ? (event.lines ?? []).map(whiteRelative) : (event.lines ?? []),
    at: event.at,
  }
}

/**
 * The live search's top line for `fen`, or null when the snapshot is about another
 * position.
 *
 * Staleness is the whole of it. A snapshot carries the position it was searching, and the
 * reader can scrub the move list faster than the search reopens on the new one, so a frame
 * about any other position is dropped rather than drawn: an arrow — or an eval bar —
 * pointing at a position from two plies back is worse than no live answer at all, and the
 * caller falls back to the stored run, which is at least a claim about the right position.
 *
 * The top line is the one with the lowest `multipv`, not the first in the array — the wire
 * does not promise an order (`InfiniteAnalysisPanel` sorts them for itself).
 */
export function liveTop(snapshot: StreamSnapshot | null, fen: string | null): StreamLine | null {
  if (!snapshot || !fen || snapshot.fen !== fen) return null
  let top: StreamLine | null = null
  for (const line of snapshot.lines) {
    if (!line.pv?.[0]) continue
    if (!top || line.multipv < top.multipv) top = line
  }
  return top
}

/**
 * The id a live line carries in a line preview, and the only place it is built.
 *
 * A bare `multipv` is not an identity: the game page shows the search's rows and the stored
 * run's in the same pane, both number their lines from 1, and one `useLinePreview` serves
 * both. An unqualified "line 1" would make the two the same row — hovering one would dim
 * the tokens of the other, and the hook's cache key could not tell the two lines apart.
 * Here rather than beside the rows that draw it, so the host that draws the peek board
 * (`MaiaPanel`) can tell a live row from a run row without importing a component file.
 */
export function liveLineId(multipv: number): string {
  return `live:${multipv}`
}

/**
 * The live search's own move in `fen`, in UCI — what the board points at while a search is
 * running on the position it is showing. See `liveTop` for the staleness rule this rests on.
 */
export function liveBest(snapshot: StreamSnapshot | null, fen: string | null): string | null {
  return liveTop(snapshot, fen)?.pv[0] ?? null
}

/**
 * That line's evaluation, White-relative like everything the app draws.
 *
 * `snapshot.lines` are already in White's frame — `snapshotFrom` flips them there once, on
 * the way in — so this reads `cp`/`mate` straight off the top line with no second flip.
 * Flipping again here would be right back to the engine's own frame on every Black-to-move
 * position, silently: the same bug `snapshotFrom`'s doc comment already warns about.
 */
export function liveScore(snapshot: StreamSnapshot | null, fen: string | null): Score | null {
  const top = liveTop(snapshot, fen)
  if (!top) return null
  return { cp: top.cp, mate: top.mate }
}

/** `1840211` -> `1.8M/s`, in the same units the node counts are written in. */
export function formatNps(nps: number | null | undefined): string {
  if (nps === null || nps === undefined) return '—'
  return `${formatNodes(nps)}/s`
}
