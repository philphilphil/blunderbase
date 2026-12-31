/**
 * The shared board's state, translated for the page.
 *
 * `backend/services/live.py` speaks chessground's own vocabulary — the four brush names
 * and plain square keys — precisely so this layer is a rename and not an interpretation.
 * What is left here is the defaulting: a mark the coach drew without naming a colour, which
 * way round the board should face, the position an empty board stands for, and how the
 * line's moves are numbered.
 */
import { t } from '@lingui/core/macro'
import { Chess } from 'chessops/chess'
import { chessgroundDests } from 'chessops/compat'
import { makeFen, parseFen } from 'chessops/fen'
import { parseSquare, parseUci } from 'chessops/util'

import type {
  BoardArrow,
  BoardOrientation,
  BoardSquare,
  Square,
} from '@/components/board/Board'
import type { GameSummary, LiveState } from '@/lib/api/types'

function positionOf(fen: string): Chess | null {
  const setup = parseFen(fen)
  if (setup.isErr) return null
  const position = Chess.fromSetup(setup.value)
  return position.isErr ? null : position.value
}

/**
 * Where each piece may go — what chessground needs before it accepts a drag at all. The
 * server is still the referee; this only keeps an obviously illegal drag from becoming a
 * round trip. A position chessops cannot read gets no moves rather than an error.
 */
export function destsFor(fen: string): Map<Square, Square[]> {
  const position = positionOf(fen)
  return position ? chessgroundDests(position) : new Map()
}

/**
 * The position after `uci` is played in `fen`, or null where it cannot be.
 *
 * For the board to keep showing a move the owner has just dragged while the server is
 * still answering: the server's position is the truth, and this is only what the page
 * draws in the meantime so the piece does not jump back and slide out again.
 */
export function fenAfter(fen: string, uci: string): string | null {
  const position = positionOf(fen)
  const move = parseUci(uci)
  if (!position || !move || !position.isLegal(move)) return null
  position.play(move)
  return makeFen(position.toSetup())
}

/** Whether a drag from `orig` to `dest` is a pawn reaching the last rank: ask for a piece. */
export function isPromotion(fen: string, orig: string, dest: string): boolean {
  const position = positionOf(fen)
  const from = parseSquare(orig)
  if (!position || from === undefined) return false
  return (
    position.board.getRole(from) === 'pawn' && (dest.endsWith('8') || dest.endsWith('1'))
  )
}

/** What an empty board shows, and what the first move on it is played from. */
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/**
 * The position on the board, whoever put it there: the server's FEN, or the initial
 * position while nobody has set anything up. This is what the engine is asked about and
 * what a side panel beside it should read (see `useBoardFen`).
 */
export function boardFen(state: LiveState | undefined): string {
  return state?.active && state.fen ? state.fen : START_FEN
}

/**
 * Whether the assistant is the one driving the board right now — what "on air" means.
 * Something the owner played or pasted is on the board too, but that is not a broadcast.
 */
export function onAir(state: LiveState | undefined): boolean {
  return state?.active === true && state.driver !== 'owner'
}

/**
 * A move of the line as the move list prints it: `12. e4` for White, `12… e5` for Black,
 * counted from the line's own first position — a pasted FEN can start on move 30 with
 * Black to play. A side line leaves the number off the replies (`follows`), as the game
 * page's do: it has less room, and the move in front says it.
 */
export function lineMoveLabel(
  rootFen: string | null | undefined,
  index: number,
  san: string,
  follows = false,
) {
  const fields = (rootFen ?? START_FEN).split(' ')
  const blackFirst = fields[1] === 'b'
  const fullmove = Number.parseInt(fields[5] ?? '1', 10) || 1
  const offset = index + (blackFirst ? 1 : 0)
  const number = fullmove + Math.floor(offset / 2)
  if (offset % 2 === 0) return `${number}. ${san}`
  return follows ? san : `${number}… ${san}`
}

/** `backend/services/live.py: COLORS` — anything else would reach the board as no colour. */
export const LIVE_BRUSHES = ['green', 'red', 'blue', 'yellow'] as const

export const ARROW_FALLBACK = 'green'
export const SQUARE_FALLBACK = 'yellow'

function brush(color: string | undefined, fallback: string): string {
  return color && (LIVE_BRUSHES as readonly string[]).includes(color) ? color : fallback
}

export function boardArrows(state: LiveState | undefined): BoardArrow[] {
  return (state?.arrows ?? []).map((arrow) => ({
    from: arrow.from,
    to: arrow.to,
    color: brush(arrow.color, ARROW_FALLBACK),
  }))
}

export function boardSquares(state: LiveState | undefined): BoardSquare[] {
  return (state?.squares ?? []).map((square) => ({
    square: square.square,
    color: brush(square.color, SQUARE_FALLBACK),
  }))
}

/**
 * Which way the board faces: the owner's colour in the game being followed, White for an
 * ad-hoc position, and whatever the viewer flipped it to over both.
 */
export function orientationFor(
  game: GameSummary | undefined,
  flipped: boolean,
): BoardOrientation {
  const base: BoardOrientation = game?.color === 'black' ? 'black' : 'white'
  if (!flipped) return base
  return base === 'white' ? 'black' : 'white'
}

/**
 * Whether the board has left the game it was following.
 *
 * The service keeps the two apart on purpose: `ply` walks the stored line, and anything
 * played beyond it lands in `moves` — so a non-empty `moves` on a game session means the
 * coach is showing a variation, not what was played.
 */
export function isVariation(state: LiveState | undefined): boolean {
  return Boolean(state?.game_id) && (state?.moves.length ?? 0) > 0
}

/** The one-line description of what is on the board, for the page's header. */
export function describeSession(
  state: LiveState | undefined,
  game: GameSummary | undefined,
): string {
  if (!state?.active) return t`Starting position`
  const played = state.moves.length
  if (state.game_id) {
    const id = state.game_id
    const players = game ? `${game.white ?? '?'} — ${game.black ?? '?'}` : t`game ${id}`
    // Four whole sentences rather than one assembled from a stem and two optional tails:
    // where the ply and the played moves sit in the line is a translator's decision.
    const ply = state.ply
    if (typeof ply !== 'number') {
      return isVariation(state) ? t`${players} + ${played} played` : players
    }
    return isVariation(state)
      ? t`${players} · ply ${ply} + ${played} played`
      : t`${players} · ply ${ply}`
  }
  // A PGN, pasted or of a model game, is a line followed the way a game is, with no game to name.
  if (typeof state.ply === 'number') {
    const ply = state.ply
    return played > 0 ? t`PGN · ply ${ply} + ${played} played` : t`PGN · ply ${ply}`
  }
  if ((state.root_fen ?? START_FEN) === START_FEN) {
    return played > 0 ? t`Starting position + ${played} played` : t`Starting position`
  }
  return played > 0 ? t`Ad-hoc position + ${played} played` : t`Ad-hoc position`
}

/** `4` -> `2…`, `3` -> `2.` — the move number a ply lands on, as the design writes it. */
export function plyLabel(ply: number): string {
  return ply % 2 === 0 ? `${Math.floor(ply / 2) + 1}.` : `${Math.floor(ply / 2) + 1}…`
}
