/**
 * The line the explorer is standing on, replayed from the initial array.
 *
 * `/explorer` is keyed by position, not by path: it takes a FEN and answers with the
 * continuations the owner has played from there. Walking the tree is therefore a client-side
 * job — chessops replays the moves, hands back the FEN to ask about, and supplies the legal
 * destinations the board needs to accept the next click.
 *
 * The backend normalises whatever FEN it is given down to an EPD (`services.explorer.
 * normalize_fen`), so the full FEN produced here is exactly as good as an EPD would be.
 */
import { Chess } from 'chessops/chess'
import { chessgroundDests } from 'chessops/compat'
import { makeFen, parseFen } from 'chessops/fen'
import { makeSanAndPlay } from 'chessops/san'
import type { Move, NormalMove, Role, SquareName } from 'chessops/types'
import { makeUci, parseUci } from 'chessops/util'

export interface LineStep {
  /**
   * 0-based and absolute: ply 0 is White's first move of the game, whatever the line was
   * rooted at. A line rooted mid-game starts counting from that position's own ply, so a
   * move keeps the number a player would call it by.
   */
  ply: number
  uci: string
  san: string
  /** The position after the move, as the backend keys one (`epdOf`). */
  epd: string
}

/** The initial array as an EPD: `services.explorer.START_EPD`. */
export const START_EPD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -'

/**
 * A FEN written here as the EPD the backend keys a position by: the FEN without its two
 * counters, which are the part that differs when two move orders meet. Good only for a FEN
 * chessops wrote, which names an en passant square only when it can be taken, as the
 * backend's does.
 */
export function epdOf(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

export interface LinePosition {
  /** The moves that were actually legal; an unplayable tail is dropped rather than thrown. */
  steps: LineStep[]
  /** The full FEN of the position the line arrives at. */
  fen: string
  turn: 'white' | 'black'
  /** The ply the *next* move would have, which is `steps.length`. */
  ply: number
  lastMove: string | null
  /** Legal destinations per origin square, for the board. */
  dests: Map<SquareName, SquareName[]>
  /** True when the requested line could not be played to the end. */
  truncated: boolean
  /** The FEN the line was replayed from, when it did not start at the initial array. */
  root: string | null
  /** The ply the root position sits at — 0 for the initial array. */
  basePly: number
}

/**
 * The position a line is replayed from, and the ply it sits at.
 *
 * A root FEN is how the explorer is reachable from somewhere that knows a position but not
 * the moves that reached it — a note written about a position, a coach's link. Anything
 * unreadable falls back to the initial array rather than throwing: a bad link should land
 * you somewhere, not on an error.
 */
function rootPosition(fen: string | null | undefined): { position: Chess; basePly: number } {
  if (!fen) return { position: Chess.default(), basePly: 0 }
  const setup = parseFen(fen)
  if (setup.isErr) return { position: Chess.default(), basePly: 0 }
  const position = Chess.fromSetup(setup.value)
  if (position.isErr) return { position: Chess.default(), basePly: 0 }
  const { fullmoves, turn } = setup.value
  return {
    position: position.value,
    basePly: Math.max(0, (fullmoves - 1) * 2 + (turn === 'black' ? 1 : 0)),
  }
}

function isNormal(move: Move): move is NormalMove {
  return 'from' in move
}

/**
 * Replay a list of UCI moves from `rootFen`, or from the initial array without one.
 * Anything illegal ends the line there.
 */
export function buildLine(ucis: readonly string[], rootFen?: string | null): LinePosition {
  const { position, basePly } = rootPosition(rootFen)
  const steps: LineStep[] = []
  let truncated = false

  for (const uci of ucis) {
    const move = parseUci(uci)
    if (!move || !position.isLegal(move)) {
      truncated = true
      break
    }
    // `makeSanAndPlay` needs the position *before* the move to disambiguate, and plays it.
    const san = makeSanAndPlay(position, move)
    steps.push({
      ply: basePly + steps.length,
      uci: makeUci(move),
      san,
      epd: epdOf(makeFen(position.toSetup())),
    })
  }

  return {
    steps,
    fen: makeFen(position.toSetup()),
    turn: position.turn,
    ply: basePly + steps.length,
    lastMove: steps.at(-1)?.uci ?? null,
    dests: chessgroundDests(position),
    truncated,
    root: rootFen ?? null,
    basePly,
  }
}

/**
 * The line extended by one board move, or null when that move is not legal here.
 * A dragged pawn reaching the last rank promotes to a queen — the explorer walks openings,
 * and no repertoire hinges on an underpromotion on move six. A move clicked in a table is
 * another matter: its row names the piece (`e7e8n`), and `promotion` carries it, so the
 * row played is the row clicked.
 */
export function withMove(
  line: LinePosition,
  orig: string,
  dest: string,
  promotion?: Role,
): string[] | null {
  const position = replay(line.steps, line.root)
  const plain = parseUci(`${orig}${dest}`)
  if (!plain || !isNormal(plain)) return null

  const promotes =
    position.board.getRole(plain.from) === 'pawn' &&
    (dest.endsWith('8') || dest.endsWith('1'))
  const move: NormalMove = promotes ? { ...plain, promotion: promotion ?? 'queen' } : plain
  if (!position.isLegal(move)) return null
  return [...line.steps.map((step) => step.uci), makeUci(move)]
}

/** The piece a UCI move promotes to (`e7e8n` → knight), or undefined where it names none. */
export function promotionRole(uci: string): Role | undefined {
  const parsed = parseUci(uci)
  return parsed && isNormal(parsed) ? parsed.promotion : undefined
}

/**
 * The UCI list truncated so the line ends at `ply` — clicking a breadcrumb crumb.
 *
 * `ply` is absolute, like `LineStep.ply`, so a caller can name the ply it wants without
 * knowing where the line was rooted. Below the root it clamps to the root itself, which is
 * what the breadcrumb's `start` crumb asks for by passing 0.
 */
export function truncateTo(line: LinePosition, ply: number): string[] {
  const kept = Math.max(0, ply - line.basePly)
  return line.steps.slice(0, kept).map((step) => step.uci)
}

function replay(steps: readonly LineStep[], rootFen: string | null = null): Chess {
  const { position } = rootPosition(rootFen)
  for (const step of steps) {
    const move = parseUci(step.uci)
    if (move && position.isLegal(move)) position.play(move)
  }
  return position
}

/** `e2e4,e7e5` — how a line rides in the URL. */
export function parseLineParam(value: string | null): string[] {
  if (!value) return []
  return value
    .split(',')
    .map((uci) => uci.trim().toLowerCase())
    .filter((uci) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))
}

export function formatLineParam(ucis: readonly string[]): string {
  return ucis.join(',')
}

/** `12.` for White, `12…` for Black — the move number a ply belongs to. */
export function plyLabel(ply: number): string {
  return `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'}`
}
