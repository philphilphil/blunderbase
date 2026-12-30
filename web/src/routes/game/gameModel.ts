/**
 * Everything the game view derives from one `/games/{id}` payload, as pure functions.
 *
 * Two conventions the backend fixes and this module translates once, so no component has
 * to remember them:
 *
 * - `eval_before_*`, `eval_after_*`, `win_before` and `win_after` on a move are from the
 *   **mover's** point of view (`backend/services/analysis.py:_move_row` flips the score
 *   into `board.turn`). Every eval the design shows — the bar, the graph, the readout —
 *   is White-relative, so it is flipped back here.
 * - `best_lines[].cp` is *not* flipped: it comes off `Score.stored_cp`, which is already
 *   White's. Engine lines are therefore shown as they arrive.
 *
 * A game carries no FEN per ply either, so the move list is replayed once with chessops
 * to get a position for every ply — from `GameSummary.start_fen` where the game was set up
 * (chess960, a "from position" game), which also shifts who moves at a ply and its move
 * number (`plyOffset`). Nothing here may assume ply 0 is White's.
 */
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { castlingSide, Chess, normalizeMove } from 'chessops/chess'
import { makeFen, parseFen } from 'chessops/fen'
import { makeSanAndPlay } from 'chessops/san'
import type { Move } from 'chessops/types'
import { kingCastlesTo, makeUci, parseUci } from 'chessops/util'

import type {
  Classification,
  EngineLine,
  GameOpening,
  GameRunSummary,
  GameSummary,
  MaiaLevelPolicy,
  MaiaPolicyResponse,
  MomentResponse,
  MoveRow,
  NoteResponse,
} from '@/lib/api/types'
import { isFlagged } from '@/lib/chess/classification'
import { MINUS, winPercent, type Score } from '@/lib/chess/evaluation'
import { formatClock } from '@/lib/chess/timeControl'
import { writeDate, type DateFormat } from '@/lib/i18n/dateFormat'

export type Side = 'white' | 'black'

/**
 * A note as `services.games.game_notes` writes it: the shared `NoteResponse` fields minus
 * the foreign keys, plus where it hangs in this game. Not the `/notes` shape.
 */
export interface GameNote extends NoteResponse {
  /** `line` where the note is pinned to a kept variation off this game. */
  scope?: 'game' | 'position' | 'line'
  /**
   * Written on a move the game does not have at its `ply`: on a variation since unpinned, or
   * on a correspondence move since taken back. On a `position` note it is about the other
   * game: that one never stood in the position.
   */
  stray?: boolean
  /**
   * The half-move **count** the note is about — `0` the starting position, `n` the position
   * after `n` half-moves, `line.base_ply + k` on a line note. For a position note the
   * backend fills in the first count of this game that reached the noted position. See
   * `./notesModel` for the conversion to a `MoveRow.ply`.
   */
  ply?: number | null
}

/** The position after `index` plies. */
export interface PlyPosition {
  fen: string
  turn: Side
  check: boolean
}

export interface GameLine {
  /** `positions[i]` is the position after `i` plies; always at least the start position. */
  positions: PlyPosition[]
  /** The same positions as chessops boards, for turning a UCI variation into SAN. */
  boards: Chess[]
  /** How many plies replayed cleanly. Below `moves.length` only for a broken move list. */
  playable: number
  /** The numbering shift of the game's start position — see `plyOffset`. 0 for most games. */
  offset: number
  /** Castling is spelled king-takes-rook, as a chess960 game stores it — see `uciOf`. */
  chess960: boolean
}

/** Where a game starts: `GameSummary.start_fen` and whether it is chess960. */
export interface GameStart {
  fen?: string | null
  chess960?: boolean
}

/** The variant names the importers file chess960 under (`import_service.CHESS960_VARIANTS`). */
const CHESS960_VARIANTS = new Set(['chess960', 'fischerandom', 'fischerrandom'])

/**
 * The start of a game as `buildGameLine` wants it, off the game's summary.
 *
 * `chess960` is the backend's call (`GameSummary.chess960`), made the way it replays the
 * game: a "from position" start with a rook off its corner is chess960 by its castling
 * rights, whatever the variant says, and its castles are stored king-takes-rook. The variant
 * name is only the fallback for a summary that does not carry the flag.
 */
export function gameStart(
  game:
    | { start_fen?: string | null; variant?: string | null; chess960?: boolean | null }
    | null
    | undefined,
): GameStart {
  return {
    fen: game?.start_fen ?? null,
    chess960:
      (game?.chess960 ?? false) || CHESS960_VARIANTS.has((game?.variant ?? '').toLowerCase()),
  }
}

/**
 * How far a game's numbering is shifted from "ply 0 is White's first move": 1 for a game
 * set up with Black to move, `2 * (n - 1)` more for one set up at move `n`. Ply `p` is then
 * White's when `p + offset` is even, and is move `(p + offset) / 2 + 1` — the same rule
 * `backend/services/games.py:ply_offset` numbers the move rows by.
 */
export function plyOffset(fen: string | null | undefined): number {
  if (!fen) return 0
  const fields = fen.trim().split(/\s+/)
  const black = fields[1]?.toLowerCase() === 'b'
  const parsed = Number.parseInt(fields[5] ?? '', 10)
  const fullmove = Number.isFinite(parsed) && parsed > 0 ? parsed : 1
  return 2 * (fullmove - 1) + (black ? 1 : 0)
}

/**
 * The side that plays a ply. Ply 0 is White's first move (`backend/services/games.py`) in a
 * game from the initial array; `offset` (`plyOffset`) shifts that for a set-up start.
 */
export function sideOf(ply: number, offset = 0): Side {
  return (ply + offset) % 2 === 0 ? 'white' : 'black'
}

/**
 * The side that played a move row. The backend numbers each row from the game's own start
 * position, so its `color` is the authority; the parity is only the fallback for a row
 * built without one.
 */
export function moverOf(move: Pick<MoveRow, 'ply' | 'color'>): Side {
  return move.color === 'white' || move.color === 'black' ? move.color : sideOf(move.ply)
}

/**
 * A move as UCI in the spelling the engine, the backend and MCP use: `e1g1` for castling in
 * a standard game, king-takes-rook (`e1h1`) in chess960. chessops holds every castle as
 * king-takes-rook internally, so a normalized move has to be spelled out again here —
 * otherwise a clicked O-O is `e1h1` and never matches the engine's `e1g1` line.
 * `pos` is the position the move is played *from*.
 */
export function uciOf(pos: Chess, move: Move, chess960: boolean): string {
  if (!chess960 && 'from' in move) {
    const side = castlingSide(pos, move)
    if (side) return makeUci({ from: move.from, to: kingCastlesTo(pos.turn, side) })
  }
  return makeUci(move)
}

/**
 * The opening the game's line is in once `count` moves are on the board: the deepest position
 * at or before it the book names (`GameDetail.openings`, root first). Null before the first.
 */
export function openingAt(
  openings: readonly GameOpening[] | undefined,
  count: number,
): GameOpening | null {
  let found: GameOpening | null = null
  for (const entry of openings ?? []) {
    if (entry.ply > count) break
    found = entry
  }
  return found
}

/**
 * The `plyOffset` a list of move rows was numbered with, read back off its first row — for
 * the helpers that are handed the rows and not the game (`notesModel`). 0 where the rows do
 * not say, which is the initial array.
 */
export function movesOffset(moves: readonly Pick<MoveRow, 'ply' | 'color' | 'move_number'>[]): number {
  const first = moves[0]
  if (!first || !first.move_number) return 0
  if (first.color !== 'white' && first.color !== 'black') return 0
  const shift = 2 * (first.move_number - 1) + (first.color === 'black' ? 1 : 0) - first.ply
  return shift >= 0 ? shift : 0
}

/** The move number ply `ply` belongs to, from a start shifted by `offset` (`plyOffset`). */
export function moveNumberOf(ply: number, offset = 0): number {
  return Math.floor((ply + offset) / 2) + 1
}

/** `46` -> `24.`, `47` -> `24…` — the move-list number column. */
export function plyLabel(ply: number, offset = 0): string {
  return `${moveNumberOf(ply, offset)}${sideOf(ply, offset) === 'white' ? '.' : '…'}`
}

/**
 * The position a game starts from: its set-up FEN, or the initial array. A FEN chessops
 * will not read falls back to the initial array rather than blanking the board.
 */
function startBoard(fen: string | null | undefined): Chess {
  if (!fen) return Chess.default()
  const setup = parseFen(fen)
  if (setup.isErr) return Chess.default()
  const position = Chess.fromSetup(setup.value)
  return position.isErr ? Chess.default() : position.value
}

/**
 * Replay the game once. A move that will not parse stops the replay rather than throwing:
 * a half-replayed game still shows its opening, and `playable` says where it stopped.
 *
 * `start` is where the game begins — a chess960 array or a set-up position replays from its
 * own FEN, never from the initial array, which is what froze such a board a few moves in.
 */
export function buildGameLine(moves: MoveRow[], start: GameStart = {}): GameLine {
  const board = startBoard(start.fen)
  const offset = plyOffset(start.fen ? makeFen(board.toSetup()) : null)
  const chess960 = start.chess960 ?? false
  const positions: PlyPosition[] = [snapshot(board)]
  const boards: Chess[] = [board.clone()]

  let playable = 0
  for (const row of moves) {
    const uci = row.uci
    if (!uci) break
    const parsed = parseUci(uci)
    if (!parsed) break
    const move = normalizeMove(board, parsed)
    if (!board.isLegal(move)) break
    board.play(move)
    positions.push(snapshot(board))
    boards.push(board.clone())
    playable += 1
  }
  return { positions, boards, playable, offset, chess960 }
}

function snapshot(board: Chess): PlyPosition {
  return { fen: makeFen(board.toSetup()), turn: board.turn, check: board.isCheck() }
}

/**
 * A UCI variation as SAN, played out from the position after `index` plies. Stops at the
 * first move the position rejects, so a truncated PV shows what it can.
 */
export function sanVariation(line: GameLine, index: number, pv: string[], limit = 8): string[] {
  const start = line.boards[index]
  if (!start) return []
  const board = start.clone()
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
 * `24…Rfe8 25.b3 h6 26.a4` — a variation numbered from the ply it starts on. `shift` is the
 * game's `plyOffset`, so a game set up with Black to move numbers its lines from there.
 */
export function formatVariation(startPly: number, sans: string[], shift = 0): string {
  return sans
    .map((san, offset) => {
      const ply = startPly + offset
      if (sideOf(ply, shift) === 'white') return `${moveNumberOf(ply, shift)}.${san}`
      return offset === 0 ? `${moveNumberOf(ply, shift)}…${san}` : san
    })
    .join(' ')
}

// --- game header formatting -----------------------------------------------

/** `1-0` -> `1–0`, with the en dash and the fraction the design sets results in. */
export function formatResult(result: string | null | undefined): string {
  if (!result || result === '*') return '·'
  if (result === '1/2-1/2') return '½–½'
  return result.replace('-', '–')
}

/**
 * The five speeds the sources report, as words rather than as the API's own lowercase
 * keys. A speed outside the list is title-cased and shown as it arrived, which is the
 * only honest thing to do with a name this app has never heard of.
 */
const SPEED_LABELS: Record<string, MessageDescriptor> = {
  bullet: msg`Bullet`,
  blitz: msg`Blitz`,
  rapid: msg`Rapid`,
  classical: msg`Classical`,
  correspondence: msg`Correspondence`,
}

/** `Rapid 10+0`, or whatever the source gave us of it. */
export function formatTimeControl(game: GameSummary): string | null {
  const label = game.speed ? SPEED_LABELS[game.speed] : undefined
  const speed = !game.speed
    ? null
    : label
      ? i18n._(label)
      : game.speed[0].toUpperCase() + game.speed.slice(1)
  const clock = game.time_control ? formatClock(game.time_control) : null
  if (speed && clock) return `${speed} ${clock}`
  return speed ?? clock
}

/** The header's date, in the reader's date format like every list's (`lib/i18n/dateFormat`). */
export function formatGameDate(played: string | null | undefined, format: DateFormat): string {
  if (!played) return t`undated`
  const value = new Date(played)
  if (Number.isNaN(value.getTime())) return t`undated`
  return writeDate(value, format)
}

// --- evaluations ----------------------------------------------------------

/** Flip a mover-relative score into White's frame. */
export function toWhite(score: Score, side: Side): Score {
  if (side === 'white') return score
  return {
    cp: score.cp === null || score.cp === undefined ? score.cp : -score.cp,
    mate: score.mate === null || score.mate === undefined ? score.mate : -score.mate,
  }
}

/** The White-relative score of the position a move was played from. */
export function scoreBefore(move: MoveRow | undefined | null): Score | null {
  if (!move) return null
  if (move.eval_before_cp === undefined && move.eval_before_mate === undefined) return null
  return toWhite({ cp: move.eval_before_cp, mate: move.eval_before_mate }, moverOf(move))
}

/** The White-relative score of the position a move led to. */
export function scoreAfter(move: MoveRow | undefined | null): Score | null {
  if (!move) return null
  if (move.eval_after_cp === undefined && move.eval_after_mate === undefined) return null
  return toWhite({ cp: move.eval_after_cp, mate: move.eval_after_mate }, moverOf(move))
}

/** White's win percentage in the position after `move`, 0..100. */
export function whiteWinAfter(move: MoveRow | undefined | null): number | null {
  if (!move || move.win_after === null || move.win_after === undefined) return null
  return moverOf(move) === 'white' ? move.win_after : 100 - move.win_after
}

/** The White-relative score of the position `move` produced, or null where none was stored. */
export function whiteScoreAfter(move: MoveRow | undefined | null): Score | null {
  if (!move) return null
  const { eval_after_cp: cp, eval_after_mate: mate } = move
  if ((cp === null || cp === undefined) && (mate === null || mate === undefined)) return null
  return toWhite({ cp, mate }, moverOf(move))
}

/** The same for the position it was played *from* — the curve's opening point. */
export function whiteScoreBefore(move: MoveRow | undefined | null): Score | null {
  if (!move) return null
  const { eval_before_cp: cp, eval_before_mate: mate } = move
  if ((cp === null || cp === undefined) && (mate === null || mate === undefined)) return null
  return toWhite({ cp, mate }, moverOf(move))
}

/** White's win percentage in the position `move` was played from, 0..100. */
export function whiteWinBefore(move: MoveRow | undefined | null): number | null {
  if (!move || move.win_before === null || move.win_before === undefined) return null
  return moverOf(move) === 'white' ? move.win_before : 100 - move.win_before
}

/**
 * The board's own evaluation at a cursor: what the last move led to, falling back to what
 * the next move was played from. The two are the same reading of the same position, and
 * either can be missing when only part of a game has been analysed.
 */
export function evalAtCursor(
  moves: MoveRow[],
  cursor: number,
): { score: Score | null; win: number | null } {
  const played = cursor >= 0 ? moves[cursor] : undefined
  const upcoming = moves[cursor + 1]
  return {
    score: scoreAfter(played) ?? scoreBefore(upcoming),
    win: whiteWinAfter(played) ?? whiteWinBefore(upcoming),
  }
}

// --- per-player analysis summary -----------------------------------------

export interface PlayerAnalysisSummary {
  inaccuracy: number
  mistake: number
  blunder: number
  /** Average centipawns lost per evaluated move, or null when no move has both scores. */
  acpl: number | null
}

export type GameAnalysisSummary = Record<Side, PlayerAnalysisSummary>

/**
 * The Lichess-style summary for both players.
 *
 * Move evaluations are already in the mover's frame, so loss is simply before minus
 * after, floored at zero. Each score is capped at ±1000cp first, matching the ceiling the
 * win-percentage/classification model uses and keeping forced-mate scores from turning one
 * move into a five-digit average.
 */
export function gameAnalysisSummary(moves: readonly MoveRow[]): GameAnalysisSummary {
  const totals = {
    white: { inaccuracy: 0, mistake: 0, blunder: 0, cpLoss: 0, evaluated: 0 },
    black: { inaccuracy: 0, mistake: 0, blunder: 0, cpLoss: 0, evaluated: 0 },
  }

  for (const move of moves) {
    const row = totals[moverOf(move)]
    if (
      move.classification === 'inaccuracy' ||
      move.classification === 'mistake' ||
      move.classification === 'blunder'
    ) {
      row[move.classification] += 1
    }

    if (typeof move.eval_before_cp !== 'number' || typeof move.eval_after_cp !== 'number') continue
    const before = Math.max(-1000, Math.min(1000, move.eval_before_cp))
    const after = Math.max(-1000, Math.min(1000, move.eval_after_cp))
    row.cpLoss += Math.max(0, before - after)
    row.evaluated += 1
  }

  return {
    white: finishSummary(totals.white),
    black: finishSummary(totals.black),
  }
}

function finishSummary(
  row: Omit<PlayerAnalysisSummary, 'acpl'> & { cpLoss: number; evaluated: number },
): PlayerAnalysisSummary {
  return {
    inaccuracy: row.inaccuracy,
    mistake: row.mistake,
    blunder: row.blunder,
    acpl: row.evaluated > 0 ? Math.round(row.cpLoss / row.evaluated) : null,
  }
}

// --- the eval curve -------------------------------------------------------

export interface CurvePoint {
  /** The ply this point is the *result* of; `-1` is the position before move 1. */
  ply: number
  /** White's win percentage, 0..100. */
  win: number
  san: string | null
  /**
   * The same position's evaluation, White-relative, for the hover readout. The curve is
   * plotted from `win` — a percentage compresses a decisive advantage into something a
   * chart can draw — but a reader hovering a point wants the number the engine actually
   * said, which is this one.
   */
  score: Score | null
  /** Only set where the move that produced this point was flagged. */
  classification: Classification | null
  /** Who played the move — absent on the starting point, which no move produced. */
  side?: Side
}

/**
 * The filled area chart's series: one point per evaluated ply, plus the starting position
 * so the curve leaves the axis at equality rather than at move 1.
 */
export function evalCurve(moves: MoveRow[]): CurvePoint[] {
  const points: CurvePoint[] = []
  const opening = whiteWinBefore(moves[0])
  if (opening !== null) {
    points.push({
      ply: -1,
      win: opening,
      san: null,
      score: whiteScoreBefore(moves[0]),
      classification: null,
    })
  }
  for (const move of moves) {
    const win = whiteWinAfter(move)
    if (win === null) continue
    points.push({
      ply: move.ply,
      win,
      san: move.san ?? null,
      score: whiteScoreAfter(move),
      classification: isFlagged(move.classification) ? (move.classification ?? null) : null,
      side: moverOf(move),
    })
  }
  return points
}

/** One move's think, for the move-time plot beside the eval curve. */
export interface MoveTimePoint {
  ply: number
  /** Seconds the mover spent on this move; never negative. */
  seconds: number
  /**
   * What the clock read when the move was played, as the source reported it — the number
   * the move table prints beside the move and the Stats page buckets by.
   */
  remaining: number
  /**
   * Whether the clock was running: the first move of each side is played before it
   * starts, everywhere clocks are recorded, so its zero is not a think and must not be
   * averaged in as one.
   */
  timed: boolean
  san: string | null
  classification: Classification | null
  /** Who played the move (`moverOf`); a point built without it falls back to ply parity. */
  side?: Side
}

/** The side a graph point belongs to: its own `side`, else the parity of its ply. */
export function pointSide(point: { ply: number; side?: Side }): Side {
  return point.side ?? sideOf(point.ply)
}

/** The clock as numbers — what `moveTimes` needs of the game. */
export interface ClockedGame {
  initial_clock?: number | null
  increment?: number | null
}

/**
 * How long each move took, from the clock readings the source stored.
 *
 * A move row carries the reading *after* its ply, so a think is the mover's previous
 * reading — two plies back, the same rule the move table and the Stats page use — less
 * this one, plus the increment that was added on the way. The first move of each side has
 * no previous reading and starts from the game's initial clock, without the increment:
 * every site that records clocks starts the clock after that move, and reports it at the
 * initial time, so adding the increment would put a think of `increment` seconds on a move
 * nobody timed.
 *
 * A ply without a reading is skipped rather than drawn as zero, and a source whose clocks
 * run backwards for a ply (a correction, a reconnect) draws nothing rather than a negative
 * column. Empty for a game with no clocks at all, which is what hides the tab.
 */
export function moveTimes(moves: MoveRow[], game: ClockedGame): MoveTimePoint[] {
  const increment = game.increment ?? 0
  const initial = game.initial_clock ?? null
  const after = new Map<number, number>()
  const points: MoveTimePoint[] = []
  for (const move of moves) {
    if (move.clock === null || move.clock === undefined) continue
    after.set(move.ply, move.clock)
    const first = move.ply < 2
    const before = first ? initial : (after.get(move.ply - 2) ?? null)
    if (before === null) continue
    const seconds = before + (first ? 0 : increment) - move.clock
    points.push({
      ply: move.ply,
      seconds: Math.max(0, seconds),
      remaining: move.clock,
      timed: !first,
      san: move.san ?? null,
      classification: isFlagged(move.classification) ? (move.classification ?? null) : null,
      side: moverOf(move),
    })
  }
  return points
}

/**
 * The side that lost on the clock, or null where the game ended some other way — for the
 * summary, whose "left" would otherwise report what a flagged player had after their last
 * move rather than the nothing they finished with.
 *
 * Each source spells it its own way: Lichess's status is `outoftime`, its PGN says `Time
 * forfeit`, chess.com's header says who `won on time`, FICS says who `forfeits on time`.
 * The loser is read off the result, which every source agrees on.
 */
export function flaggedSide(game: {
  termination?: string | null
  result?: string | null
}): Side | null {
  const how = (game.termination ?? '').toLowerCase()
  if (!/outoftime|time forfeit|on time|timeout/.test(how)) return null
  if (game.result === '1-0') return 'black'
  if (game.result === '0-1') return 'white'
  return null
}

/** One side's clock, summed up for the plot's header: how it was spent and where it ended. */
export interface MoveTimeSummary {
  /** Mean seconds per timed move; null where no move was timed. */
  average: number | null
  /** The longest think, and the ply it went into. */
  longest: { seconds: number; ply: number } | null
  /** Seconds left at the end: after the side's last move, or none at all if they flagged. */
  remaining: number | null
}

export function moveTimeSummary(
  points: MoveTimePoint[],
  side: Side,
  flagged: Side | null = null,
): MoveTimeSummary | null {
  const own = points.filter((point) => pointSide(point) === side)
  if (own.length === 0) return null
  let total = 0
  let timed = 0
  let longest: MoveTimeSummary['longest'] = null
  for (const point of own) {
    // Only the timed moves count as thinks, for the longest as for the average: a source
    // that runs the clock on move one would otherwise name a pre-game pause as the
    // longest think.
    if (!point.timed) continue
    total += point.seconds
    timed += 1
    if (!longest || point.seconds > longest.seconds) {
      longest = { seconds: point.seconds, ply: point.ply }
    }
  }
  return {
    average: timed > 0 ? total / timed : null,
    longest,
    remaining: flagged === side ? 0 : (own[own.length - 1]?.remaining ?? null),
  }
}

/**
 * Thinks longer than this are drawn as this. Lichess's cap, and for its reason: past two
 * minutes a column says "a very long think" whatever its exact height, and letting one
 * ten-minute think set the scale would flatten every other move in the game into a
 * hairline. The readout still says the true seconds.
 */
const THINK_CAP = 120

/**
 * How tall a think is drawn on the move-time plot: `ln(s/2 + 3)² − ln(3)²`, Lichess's own
 * curve for its move time chart, in seconds rather than its centiseconds. Zero at zero,
 * and each further second buying less height than the one before — a 2-second move and
 * a 10-second move are plainly different heights, while a minute more on a long think
 * adds only a little, which is how thinks are read: the difference that matters is
 * between a premove and a pause, not between two long thinks.
 */
export function thinkHeight(seconds: number): number {
  return Math.log(Math.min(Math.max(0, seconds), THINK_CAP) / 2 + 3) ** 2 - Math.log(3) ** 2
}

/**
 * Seconds as a think reads: `12s` under a minute, `1:24` from there, `1:02:03` past an
 * hour. Floored, not rounded, the way the clock beside the move is — the two must not
 * disagree by a second about the same reading.
 */
export function formatSeconds(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  if (whole < 60) return `${whole}s`
  return formatRemaining(whole)
}

/**
 * A clock reading, the way a clock on the board shows it: `139` -> `2:19`, `3723` ->
 * `1:02:03`. The move table's clock column, the move-time plot's readout and its tallies
 * all print one through here, so the same seconds are the same string in all three.
 * Negative or absent shows nothing.
 */
export function formatRemaining(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds < 0) return ''
  const whole = Math.floor(seconds)
  const minutes = Math.floor(whole / 60)
  const rest = String(whole % 60).padStart(2, '0')
  if (minutes < 60) return `${minutes}:${rest}`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}`
}

/** How wide one ply's column is drawn, and whether there is room to detail it. */
export interface BarLayout {
  /** The column itself, never below a hairline. */
  width: number
  /** The space left between two columns; 0 once they are too narrow to separate. */
  gap: number
  /** Whether the column is wide enough to carry an edge stroke and a rounded cap. */
  rim: boolean
}

/**
 * The eval plot's bar geometry, from the space it has and the plies it must fit.
 *
 * Density is the whole of it. A 40-move game across a desktop pane leaves six or seven
 * pixels a ply and the columns want a gap, a rim and a rounded cap; a 100-move game in the
 * phone's fixed box leaves under two, where a gap would be moiré and a rim would be the
 * whole bar. So both are given up as the columns narrow and the plot degrades into the
 * solid band it would otherwise have been — the same silhouette, drawn the only way that
 * width allows.
 */
export function barLayout(plotWidth: number, plies: number): BarLayout {
  const step = plotWidth / Math.max(1, plies)
  const gap = step >= 4 ? 1.1 : step >= 2.5 ? 0.6 : 0
  const width = Math.max(0.75, step - gap)
  return { width, gap, rim: width >= 3.5 }
}

/** Where a column's `#` goes, and how big it is drawn. */
export interface MateTip {
  x: number
  y: number
  size: number
}

/** The narrowest column a `#` is drawn in: under this it is a smudge, not a sign. */
export const MATE_TIP_MIN_WIDTH = 4

/**
 * The `#` inside the tip of a column whose position is a forced mate.
 *
 * A mate and a merely won position both run a column to the edge of the plot — the win
 * percentage is near 100 either way — so the column alone cannot say which it was; the
 * hover readout could, but only for the one being pointed at. The sign is the move list's
 * own mate mark, set inside the column at its far end so it never sits on the plot's ground
 * or on a neighbour, and sized to the column: as wide as the column allows, never more than
 * `maxSize`. Too narrow a column, or too short a one, draws none.
 */
export function mateTip(
  bar: { x: number; top: number; bottom: number; width: number; up: boolean },
  maxSize: number,
): MateTip | null {
  if (bar.width < MATE_TIP_MIN_WIDTH) return null
  const size = Math.min(maxSize, bar.width * 1.2)
  if (bar.bottom - bar.top < size * 1.6) return null
  // The glyph's centre, three quarters of its own height in from the column's far end.
  const inset = size * 0.75
  return { x: bar.x, y: bar.up ? bar.top + inset : bar.bottom - inset, size }
}

/** One labelled line of a plot's scale: where it stands on the value axis, and what it says. */
export interface ScaleLine {
  value: number
  label: string
}

/** How far from level the eval graph's outer scale lines stand: three pawns either way. */
export const EVAL_SCALE_CP = 300

/**
 * The eval graph's scale, top to bottom: `+3`, `0`, `−3`, in pawns.
 *
 * Pawns because the hover readout over the same plot speaks pawns (`formatScore`), as does
 * every eval in the move table; a win-percentage scale would be the one place in the app
 * that did. The plot itself stays in White's win percentage, so each line is placed by the
 * app's own conversion (`winPercent`, the backend's curve) rather than at a round fraction
 * of the height. Three pawns comes to about 75.1 % — close to the old quarter line, but a
 * label on a line drawn at 75 would be a figure the line did not quite mean, and one
 * constant changed in the curve would leave it meaning something else entirely.
 */
export const EVAL_SCALE: readonly ScaleLine[] = [EVAL_SCALE_CP, 0, -EVAL_SCALE_CP].map((cp) => ({
  value: winPercent({ cp }),
  label: cp === 0 ? '0' : `${cp > 0 ? '+' : MINUS}${Math.abs(cp) / 100}`,
}))

/**
 * The same game with everything an engine said about it taken off (⇧E,
 * `lib/ui/engineVisibility`).
 *
 * The moves, the clocks and who played them stay: those are the game, and they are what is
 * left to read when the verdicts are gone. Everything else on a row was put there by a run
 * — the evaluations either side of the move, the loss it cost, the class it was filed
 * under, the engine's own move, its lines, Maia's policy — and it goes.
 *
 * Written as a whitelist of what is dropped rather than a rebuild of what is kept, so a
 * field added to `MoveRow` by a future run type arrives *visible* and is noticed, instead
 * of being silently thrown away by a hidden-mode nobody thought to update. `run_id` stays
 * for the same reason it is not a verdict: it says a run happened, not what it found.
 */
export function withoutEngine(moves: MoveRow[]): MoveRow[] {
  return moves.map((move) => ({
    ...move,
    win_before: null,
    win_after: null,
    win_loss: null,
    classification: null,
    error_kind: null,
    best_move_uci: null,
    best_lines: null,
    maia: null,
    eval_before_cp: null,
    eval_before_mate: null,
    eval_after_cp: null,
    eval_after_mate: null,
  }))
}

// --- move list ------------------------------------------------------------

export interface MovePair {
  moveNumber: number
  white?: MoveRow
  black?: MoveRow
}

/** The paired table from design 1a: one row per move number, two cells. */
export function pairMoves(moves: MoveRow[]): MovePair[] {
  const pairs = new Map<number, MovePair>()
  for (const move of moves) {
    const moveNumber = move.move_number ?? Math.floor(move.ply / 2) + 1
    let pair = pairs.get(moveNumber)
    if (!pair) {
      pair = { moveNumber }
      pairs.set(moveNumber, pair)
    }
    if (moverOf(move) === 'white') pair.white = move
    else pair.black = move
  }
  return [...pairs.values()].sort((left, right) => left.moveNumber - right.moveNumber)
}

/** The first ply the UI flags — an inaccuracy, a mistake or a blunder. */
export function firstFlaggedPly(moves: MoveRow[]): number | null {
  const found = moves.find((move) => isFlagged(move.classification))
  return found ? found.ply : null
}

/** The next flagged ply strictly after `ply`, for the `J` shortcut. */
export function nextFlaggedPly(moves: MoveRow[], ply: number): number | null {
  const found = moves.find((move) => move.ply > ply && isFlagged(move.classification))
  return found ? found.ply : null
}

/** The previous flagged ply strictly before `ply`. */
export function previousFlaggedPly(moves: MoveRow[], ply: number): number | null {
  let found: number | null = null
  for (const move of moves) {
    if (move.ply >= ply) break
    if (isFlagged(move.classification)) found = move.ply
  }
  return found
}

/** Minimum collapsed moves worth an affordance — below this the row saves nothing. */
export const MIN_COLLAPSED_MOVES = 4
/** Full moves of quiet play kept visible before the first thing worth looking at. */
export const COLLAPSE_CONTEXT_MOVES = 2

/**
 * How much of the opening the move list folds away: everything before the first flagged
 * move, less two moves of run-up so the mistake is not the first row on screen. Returns
 * `null` when nothing is worth collapsing.
 *
 * A game carries no book depth of its own — that lives on the explorer, per position —
 * so "the part nobody needs to read" is derived from where the analysis first has
 * something to say. A game with no analysis at all collapses nothing.
 */
export function collapsedThroughMove(
  moves: MoveRow[],
  notedPlies: readonly number[] = [],
  offset = 0,
): number | null {
  const flagged = firstFlaggedPly(moves)
  const firstNoted = notedPlies.length > 0 ? Math.min(...notedPlies) : null
  const anchor =
    flagged === null ? firstNoted : firstNoted === null ? flagged : Math.min(flagged, firstNoted)
  if (anchor === null) return null

  const anchorMove = moveNumberOf(anchor, offset)
  const through = anchorMove - 1 - COLLAPSE_CONTEXT_MOVES
  return through >= MIN_COLLAPSED_MOVES ? through : null
}

// --- engine lines ---------------------------------------------------------

export interface EngineLineView {
  multipv: number
  /** White-relative, as `best_lines` already stores it. */
  score: Score
  /** The variation in SAN, numbered from the ply it starts on. */
  text: string
  /** The same variation move by move — what the dual panel makes clickable. */
  sans: string[]
  /** Those moves in UCI, so clicking the third SAN can play the first three. */
  pv: string[]
  /** The first move of the line, in UCI, for the board arrow. */
  firstUci: string | null
  /** Set on the row that is the move actually played from this position. */
  played: boolean
  /** The verdict on the played move, on that row only — how it is coloured. */
  classification: Classification | null
}

/**
 * The multi-PV rows for the position on the board. The move that was actually played is
 * appended as its own row when the engine did not rank it, which is what design 1a shows
 * for a blunder: three engine lines, then the played move in red.
 *
 * A ply the engine never looked at gets no rows at all — a lone "played" row with no
 * evaluation beside it would look like an engine verdict that was never given.
 */
export function engineLines(
  line: GameLine,
  ply: number,
  move: MoveRow | undefined,
  pvLimit = 8,
): EngineLineView[] {
  const rows: EngineLineView[] = []
  const played = move?.uci ?? null
  const verdict = move?.classification ?? null

  for (const candidate of move?.best_lines ?? []) {
    const pv = candidateMoves(candidate).slice(0, pvLimit)
    const first = pv[0] ?? null
    const isPlayed = first !== null && played !== null && sameMove(first, played)
    const sans = sanVariation(line, ply, pv, pvLimit)
    rows.push({
      multipv: candidate.multipv ?? rows.length + 1,
      score: { cp: candidate.cp, mate: candidate.mate },
      text: formatVariation(ply, sans, line.offset),
      sans,
      // A PV whose tail the position rejects is truncated to what actually replayed, so a
      // click on the last SAN can never play a move that is not there.
      pv: pv.slice(0, sans.length),
      firstUci: first,
      played: isPlayed,
      classification: isPlayed ? verdict : null,
    })
  }
  rows.sort((left, right) => left.multipv - right.multipv)

  if (played && rows.length > 0 && !rows.some((row) => row.played)) {
    const after = scoreAfter(move)
    const sans = sanVariation(line, ply, [played], 1)
    rows.push({
      multipv: rows.length + 1,
      score: after ?? { cp: null, mate: null },
      text: formatVariation(ply, sans, line.offset),
      sans,
      pv: sans.length > 0 ? [played] : [],
      firstUci: played,
      played: true,
      classification: verdict,
    })
  }
  return rows
}

export function candidateMoves(candidate: EngineLine): string[] {
  if (Array.isArray(candidate.pv) && candidate.pv.length > 0) return candidate.pv
  return candidate.move_uci ? [candidate.move_uci] : []
}

/**
 * How many of a line's first moves are the ones the game went on with. It branches off only
 * after them: `16.gxh3 Nxe3` in a game that went `16.gxh3 Rh8` is an alternative to 16…Rh8.
 * None where the line never leaves the game, which leaves it to be read as it was played.
 */
export function sharedMoves(
  gameSan: (ply: number) => string | null | undefined,
  base: number,
  sans: readonly string[],
): number {
  let shared = 0
  while (shared < sans.length && gameSan(base + shared) === sans[shared]) shared += 1
  return shared === sans.length ? 0 : shared
}

/** Two UCI moves, promotion suffix and all, naming the same move. */
export function sameMove(left: string, right: string): boolean {
  if (left.slice(0, 4) !== right.slice(0, 4)) return false
  // A promotion is the square pair *and* the piece: `e7e8n` is not the engine's `e7e8q`. A
  // bare pair is only ever a promotion to a queen where it is one at all — a drag, or a move
  // spelled without the suffix — so a missing piece reads as `q`; on a move that is no
  // promotion both sides are bare and compare equal.
  const piece = (uci: string) => uci.slice(4, 5).toLowerCase()
  const leftPiece = piece(left)
  const rightPiece = piece(right)
  if (leftPiece === rightPiece) return true
  return (leftPiece || 'q') === (rightPiece || 'q')
}

// --- Maia -----------------------------------------------------------------

export interface MaiaMove {
  uci: string
  san: string
  rank: number
  /** The policy share, 0..1, where the build publishes one. */
  probability: number | null
}

export interface MaiaLevel {
  /**
   * The rating band, as `MoveEval.maia_policy` keys it. A stored level always has one;
   * a live one is null where the engine that answered is fixed-weights and never said
   * which human it plays as, and the header then reads plain "Maia".
   */
  rating: string | null
  moves: MaiaMove[]
}

/**
 * One list of predicted moves, however it arrived: as a value in the stored
 * `maia_policy` blob, or as `policy`/`rollout` off `POST /maia/policy`. Both write the
 * same `{uci, san, rank, p}` entries, and neither is typed on the wire, so both are read
 * defensively here rather than trusted.
 */
export function maiaMoves(value: unknown): MaiaMove[] {
  if (!Array.isArray(value)) return []
  const moves: MaiaMove[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as { uci?: unknown; san?: unknown; rank?: unknown; p?: unknown }
    if (typeof row.uci !== 'string') continue
    moves.push({
      uci: row.uci,
      san: typeof row.san === 'string' ? row.san : row.uci,
      rank: typeof row.rank === 'number' ? row.rank : moves.length + 1,
      probability: typeof row.p === 'number' ? row.p : null,
    })
  }
  return moves
}

/** `{"1500": [...]}` as the overlay reads it: levels low to high, moves best-ranked first. */
export function maiaLevels(policy: MoveRow['maia']): MaiaLevel[] {
  if (!policy || typeof policy !== 'object') return []
  const levels: MaiaLevel[] = []
  for (const [rating, value] of Object.entries(policy)) {
    const moves = maiaMoves(value)
    if (moves.length === 0) continue
    moves.sort((left, right) => left.rank - right.rank)
    levels.push({ rating, moves })
  }
  return levels.sort((left, right) => Number(left.rating) - Number(right.rating))
}

/**
 * `POST /maia/policy` as the panel reads it — the same `MaiaLevel` the stored blob
 * produces, so one column renders either, plus the rollout line.
 */
export interface MaiaLiveView {
  level: MaiaLevel
  /** The most likely continuation from here, both sides at `level.rating`. */
  rollout: MaiaMove[]
}

/** One entry of the response — a level's own policy — as a view, or nothing to show. */
function liveView(value: MaiaLevelPolicy | null | undefined): MaiaLiveView | null {
  if (!value || typeof value !== 'object') return null
  const moves = maiaMoves(value.policy).sort((left, right) => left.rank - right.rank)
  if (moves.length === 0) return null
  return {
    // The level *asked for* is deliberately not a fallback here: a fixed-weights build
    // answers under the key it was asked at while naming no level of its own, and a column
    // headed 1700 by a build that never claimed 1700 is a comparison nobody made.
    level: { rating: typeof value.elo === 'number' ? String(value.elo) : null, moves },
    // The rollout arrives in played order; its `rank` is per-position and means nothing
    // across plies, so it is deliberately left unsorted.
    rollout: maiaMoves(value.rollout),
  }
}

/**
 * Every level one live query answered with, lowest first — the columns of a comparison.
 *
 * The endpoint keys `levels` by the level asked about and repeats the first of them at the
 * top of the payload, which is the shape the board read before there was more than one
 * level; both are read here so an older deployment still answers. A build with fixed
 * weights answers with one level however many were asked for, and duplicates are folded,
 * so the number of columns is what the engine could actually distinguish — never the
 * number of questions.
 */
export function maiaLiveLevels(response: MaiaPolicyResponse | undefined | null): MaiaLiveView[] {
  if (!response) return []
  const entries =
    response.levels && typeof response.levels === 'object' ? Object.values(response.levels) : []
  const views: MaiaLiveView[] = []
  const seen = new Set<string>()
  for (const entry of entries.length > 0 ? entries : [response]) {
    const view = liveView(entry as MaiaLevelPolicy)
    if (!view) continue
    const key = view.level.rating ?? ''
    if (seen.has(key)) continue
    seen.add(key)
    views.push(view)
  }
  return views.sort((left, right) => ratingOrder(left.level) - ratingOrder(right.level))
}

/** A level's place in a list of them; an unnamed level sorts last. */
function ratingOrder(level: MaiaLevel): number {
  const rating = levelElo(level)
  return rating === null ? Number.POSITIVE_INFINITY : rating
}

/** A level's rating as a number, or null where the engine named none. */
export function levelElo(level: MaiaLevel): number | null {
  if (level.rating === null) return null
  const elo = Number(level.rating)
  return Number.isFinite(elo) ? elo : null
}

/** The first level of a live answer — for a caller that shows one. */
export function maiaLive(response: MaiaPolicyResponse | undefined | null): MaiaLiveView | null {
  return maiaLiveLevels(response)[0] ?? null
}

/**
 * The level nearest `elo` among the ones actually there — exactly it, where it is one of
 * them.
 *
 * A pick of 1900 against a run that only holds 1500 and 1700 reads 1700 rather than
 * nothing: what the pick names is which human the column speaks for, and the nearest human
 * on hand is a better answer than an empty column. Null only where there is no named level
 * at all to fall back to.
 */
export function nearestLevel(
  levels: MaiaLevel[],
  elo: number | null | undefined,
): MaiaLevel | null {
  if (elo === null || elo === undefined) return null
  const named = levels.filter((level) => levelElo(level) !== null)
  if (named.length === 0) return null
  return named.reduce((best, level) =>
    Math.abs(levelElo(level)! - elo) < Math.abs(levelElo(best)! - elo) ? level : best,
  )
}

/**
 * Which stored level the panel and the board arrow speak for when nobody has picked one.
 *
 * The configured target elo wins where the run was actually made at it — a run pinned to
 * one level keys the blob by exactly that number. Legacy runs (levels centred on the
 * rating the game was played at) have no such key, and fall back to the nearest level to
 * that rating, which is what they were computed for.
 */
export function preferredLevel(
  levels: MaiaLevel[],
  rating: number | null | undefined,
  targetElo?: number | null,
): MaiaLevel | null {
  if (levels.length === 0) return null
  const middle = levels[Math.floor(levels.length / 2)] ?? null
  if (targetElo !== null && targetElo !== undefined) {
    const pinned = levels.find((level) => levelElo(level) === targetElo)
    if (pinned) return pinned
  }
  if (rating === null || rating === undefined) return middle
  return nearestLevel(levels, rating) ?? middle
}

/**
 * The level the panel shows: the reader's own pick where they have made one, resolved
 * against the levels this position actually carries, and the deployment's preference where
 * they have not.
 *
 * The pick is a standing choice across games (`maiaPreferences`), so it routinely names a
 * level a given run was never made at — which is why it resolves to the nearest rather
 * than to nothing.
 */
export function maiaLevelFor(
  levels: MaiaLevel[],
  pick: number | null | undefined,
  rating: number | null | undefined,
  targetElo: number | null | undefined,
): MaiaLevel | null {
  if (pick !== null && pick !== undefined) {
    const picked = nearestLevel(levels, pick)
    if (picked) return picked
  }
  return preferredLevel(levels, rating, targetElo)
}

/** One entry of the level dropdown. */
export interface MaiaLevelOption {
  /** The level, as the dropdown's value and as the pick is remembered. */
  elo: number
  /**
   * False for a level the deployment is configured for that this position has no data at:
   * offered and disabled, because the fix is a fresh pass rather than another click.
   */
  available: boolean
}

/**
 * The levels a reader may pick between here: what this position actually has, and what the
 * deployment is configured for.
 *
 * The two are not the same list and neither contains the other. A run made before a level
 * was configured carries bands nobody asks for any more — still readable, so still
 * offered. A level configured after the run has no data here at all — offered too, but
 * disabled, because otherwise a level the owner has chosen looks like a level Maia cannot
 * answer at.
 */
export function maiaLevelOptions(
  levels: MaiaLevel[],
  configured: readonly number[] | null | undefined,
): MaiaLevelOption[] {
  const present = new Set<number>()
  for (const level of levels) {
    const elo = levelElo(level)
    if (elo !== null) present.add(elo)
  }
  const all = new Set<number>(present)
  for (const elo of configured ?? []) {
    if (Number.isFinite(elo)) all.add(elo)
  }
  return [...all]
    .sort((left, right) => left - right)
    .map((elo) => ({ elo, available: present.has(elo) }))
}

/**
 * Classification thresholds in win-percentage points, mirroring `backend/config.py`'s
 * defaults. They colour *engine-ranked* human moves only — a guess at what the engine
 * would have said about a move it ranked but nobody played. Wherever the backend actually
 * stored a verdict (the played move) that verdict is used instead, so a deployment with
 * its own thresholds never sees the two disagree about a real move.
 */
const LOSS_THRESHOLDS: readonly [number, Classification][] = [
  [30, 'blunder'],
  [20, 'mistake'],
  [10, 'inaccuracy'],
]

/** One row of the panel's human column: what a human plays, and what it costs. */
export interface HumanMoveView extends MaiaMove {
  /** The move actually played from this position. */
  played: boolean
  /** The engine's verdict, where this position's stored lines have one. */
  classification: Classification | null
  /** Win percentage this move gives away against the engine's top line, where known. */
  loss: number | null
  /** The engine's rank for this move, where it ranked it at all. */
  multipv: number | null
}

/**
 * The human column, crossed with the engine's own reading of the same position — the
 * whole point of the panel: "62% of players at your level play this, and it loses 26%".
 *
 * A move the engine never ranked and nobody played gets no verdict at all rather than a
 * flattering or damning guess.
 */
export function humanMoves(
  level: MaiaLevel | null,
  lines: EngineLineView[],
  played: MoveRow | undefined,
): HumanMoveView[] {
  if (!level) return []
  const top = lines.find((row) => row.multipv === 1) ?? lines[0] ?? null
  const playedUci = played?.uci ?? null
  const mover: Side = played ? moverOf(played) : 'white'
  const bestWin = top ? winPercent(toWhite(top.score, mover)) : null

  return level.moves.map((move) => {
    const ranked = lines.find((row) => row.firstUci && sameMove(row.firstUci, move.uci)) ?? null
    const isPlayed = playedUci !== null && sameMove(move.uci, playedUci)
    // The played move's own numbers are the backend's, thresholds and all; only a move
    // nobody played is scored off the multi-PV spread.
    const loss = isPlayed
      ? (played?.win_loss ?? null)
      : ranked && bestWin !== null
        ? Math.max(0, bestWin - winPercent(toWhite(ranked.score, mover)))
        : null
    const classification = isPlayed
      ? (played?.classification ?? null)
      : ranked
        ? lossClassification(ranked.multipv === 1 ? 0 : loss)
        : null
    return {
      ...move,
      played: isPlayed,
      classification,
      loss,
      multipv: ranked?.multipv ?? null,
    }
  })
}

/**
 * How many moves a comparison column lists: every move Maia returns, which is five.
 *
 * It was three, on the reasoning that a column of the engine band is narrow. That reasoning
 * does not apply here — comparing is the one mode where the engine card stands down and the
 * grid takes the whole band (`MaiaPanel`) — and it made the compare view show *less* per
 * level than the single-level column beside it, which is the opposite of what opening it
 * is for.
 */
export const COMPARE_MOVES = 5

/** One level's column of the comparison grid. */
export interface MaiaComparisonColumn {
  /** The level this column speaks for; null where the engine named none. */
  rating: string | null
  /** The likeliest moves at this level, best first. */
  moves: HumanMoveView[]
  /**
   * The played move as this level saw it, wherever it ranked. Kept beside `moves` rather
   * than only inside them, because the interesting column is the one that did *not* rank
   * it: "a 1900 barely considers this" is the comparison, and a column that simply left it
   * out would read as a level with no opinion.
   */
  played: HumanMoveView | null
}

/**
 * The compare grid: the same position read by every level at once.
 *
 * One `humanMoves` per level over the one engine reading of the position — the engine's
 * verdicts do not change with the level, only who plays into them, which is precisely what
 * the grid puts side by side.
 */
export function maiaComparison(
  levels: MaiaLevel[],
  lines: EngineLineView[],
  played: MoveRow | undefined,
  limit = COMPARE_MOVES,
): MaiaComparisonColumn[] {
  return levels.map((level) => {
    const rows = humanMoves(level, lines, played)
    return {
      rating: level.rating,
      moves: rows.slice(0, limit),
      played: rows.find((row) => row.played) ?? null,
    }
  })
}

function lossClassification(loss: number | null): Classification | null {
  if (loss === null) return null
  for (const [threshold, verdict] of LOSS_THRESHOLDS) {
    if (loss >= threshold) return verdict
  }
  return loss <= 0 ? 'best' : 'good'
}

// --- runs -----------------------------------------------------------------

/** The run that produced a ply's evaluation, so the engine panel names the right engine. */
export function runFor(runs: GameRunSummary[], move: MoveRow | undefined): GameRunSummary | null {
  if (!move || move.run_id === null || move.run_id === undefined) return null
  return runs.find((run) => run.id === move.run_id) ?? null
}

/**
 * The finished run that answers for this game — what the header chip reports.
 *
 * The same rule the backend merges evaluations by (`games` detail, `stats.primary_runs`,
 * the explorer): a run somebody asked for beats an import pass, and among equals the
 * later id wins. Ids rather than `finished_at`, because runs finish out of order — a
 * requested run jumps the queue — and the chip must name the run whose numbers the moves
 * actually show. A library analysed before one pass existed ranks the same way: its old
 * deep runs carry the requested priority.
 *
 * Maia fills are left out of it entirely. A fill borrows the analysis pass's node budget on
 * its row, but it searched nothing, so letting one win would have the header claim the
 * game was analysed at that budget at the moment the missing Maia levels landed.
 */
export function bestRun(runs: GameRunSummary[]): GameRunSummary | null {
  return runs
    .filter((run) => !run.maia_only)
    .reduce<GameRunSummary | null>((best, run) => {
      if (!best) return run
      return outranks(run, best) ? run : best
    }, null)
}

/**
 * `(requested, id)` compared as a tuple, ties to the challenger. Not folded into one number:
 * an offset big enough to put every requested run above every import pass leaves too few
 * bits below it, and neighbouring ids would land on the same double.
 */
function outranks(run: GameRunSummary, best: GameRunSummary): boolean {
  if (Boolean(run.requested) !== Boolean(best.requested)) return Boolean(run.requested)
  return run.id >= best.id
}

// --- recurring mistakes ---------------------------------------------------

export interface RecurringMistake {
  /** The piece the pattern is about, as `/stats/worst-moments` names it. */
  piece: string
  phase: string
  /** How many blunders in the window share this piece, this game's included. */
  count: number
  /** `4th time this month` — the ordinal of this game's occurrence in the window. */
  ordinal: string
  days: number
}

const ORDINALS = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th']

/**
 * The recurring-mistake card from design 1a, derived rather than invented: the worst
 * blunder of this game, and how many other blunders in the window were made with the same
 * piece in the same phase. Returns null unless it has actually recurred.
 */
export function recurringMistake(
  moments: MomentResponse[],
  gameId: number,
  days: number,
): RecurringMistake | null {
  const mine = moments.filter((moment) => moment.game?.id === gameId)
  if (mine.length === 0) return null
  const worst = mine.reduce((best, moment) =>
    (moment.win_loss ?? 0) > (best.win_loss ?? 0) ? moment : best,
  )
  if (!worst.piece || !worst.phase) return null

  const matching = moments.filter(
    (moment) => moment.piece === worst.piece && moment.phase === worst.phase,
  )
  if (matching.length < 2) return null
  return {
    piece: worst.piece,
    phase: worst.phase,
    count: matching.length,
    ordinal: ORDINALS[Math.min(matching.length, ORDINALS.length - 1)] || `${matching.length}th`,
    days,
  }
}

// --- notes ----------------------------------------------------------------

/** Notes newest first, the order `game_notes` already returns them in — made explicit. */
export function sortNotes(notes: GameNote[]): GameNote[] {
  return [...notes].sort(
    (left, right) => Date.parse(right.created_at) - Date.parse(left.created_at),
  )
}
