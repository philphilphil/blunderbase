/**
 * Retry mistakes, as pure functions: which moves are asked about, whether a tried move is
 * good enough, what the page may show meanwhile, and how the round went.
 *
 * The mode walks the reader through their own mistakes in one game: the board stands where
 * the mistake was made, they look for something better, and only then does the engine speak.
 * It needs nothing the game does not already carry. The run that called the move a mistake
 * stored its best lines there, and those answer for the best move, for the runner-up and for
 * the move that was played; anything else is one short search on the board's own live engine
 * (`./useRetry`).
 *
 * Which moves are mistakes is the backend's word (`classification`), and so is the bar a
 * tried move is held to: it counts when it gives away less than the deployment's own
 * inaccuracy threshold, which is to say when the analysis would not have marked it either.
 * There is no second opinion here about what a mistake is.
 *
 * Kept free of React and of the network, so "does this move count" and "may the reader see
 * this yet" are testable with a list of moves.
 */
import type { Classification, ErrorKind, MoveRow } from '@/lib/api/types'
import { winPercent, type Score } from '@/lib/chess/evaluation'
import type { Thresholds } from '@/lib/runner/protocol'
import { classifyMove } from '@/lib/runner/plan'

import {
  candidateMoves,
  moverOf,
  sameMove,
  scoreAfter,
  toWhite,
  withoutEngine,
  type Side,
} from './gameModel'

/** One of the run's own lines from the position the mistake was made in. */
export interface RetryLine {
  /** In UCI, from the question's own position. */
  pv: string[]
  /** White's frame, like every score the page draws. */
  score: Score
}

/** One question: a position the reader went wrong in, and what the run knows about it. */
export interface RetryMistake {
  /** The index of the move that was played, which is also how many moves came before it. */
  ply: number
  uci: string
  san: string
  side: Side
  classification: Classification
  /** Null where the run kept too little to tell. */
  kind: ErrorKind | null
  /** The mover's win percentage with best play, which every try is measured against. */
  winBefore: number
  /** What the game's move gave away of it. */
  winLoss: number
  /** Best first; never empty. */
  lines: RetryLine[]
  playedScore: Score | null
  /** The other side's best play after the game's move; empty where the game ended on it. */
  reply: string[]
  /** How many moves of `reply`, from its first, are the ones the game went on with. */
  followed: number
}

/** What became of one tried move. */
export interface RetryVerdict {
  uci: string
  /** Win percentage given away against the best move; never negative. */
  loss: number
  classification: Classification
  /** White's frame; null where nothing scored it. */
  score: Score | null
  /** Their best play after it, in UCI. */
  reply: string[]
  /** Good enough to count. */
  found: boolean
  /** The engine's own first choice. */
  best: boolean
  /** The very move the game went on with. */
  played: boolean
}

/** Why the verdict fell as it did, for the phrase beside a try that did not count. */
export type RetryRemark = 'played' | 'close' | 'better' | 'again'

/**
 * - `first` / `later` — found, at the first attempt or after a miss or a look at the answer.
 * - `shown` — the reader asked for the answer.
 * - `skipped` — left for later, with nothing given away.
 */
export type RetryOutcome = 'first' | 'later' | 'shown' | 'skipped'

export interface RetryAnswer {
  outcome: RetryOutcome
  /** The move that was found; null where none was. */
  verdict: RetryVerdict | null
}

/** Which mistakes are asked about: every one, or only those the analysis calls blunders. */
export type RetryOnly = 'all' | 'blunders'

export interface RetryRound {
  /**
   * Every mistake of the game, whatever `only` says: the numbers below index into this, so
   * narrowing the round and widening it again loses nothing that was answered.
   */
  mistakes: RetryMistake[]
  only: RetryOnly
  /** Which mistake is on the board; null is the summary. */
  at: number | null
  /** The tries at each mistake since it was last put, oldest first. */
  tries: Record<number, RetryVerdict[]>
  answers: Record<number, RetryAnswer>
  /** Mistakes whose first attempt is spent: a miss, or the answer was shown. */
  spent: Record<number, true>
  /** The piece to move is circled. */
  hint: boolean
}

/** How many tries the strip lists: enough to see what has been ruled out, never a scroller. */
export const MAX_TRIES_SHOWN = 3

const bestFirst = (left: { multipv?: number | null }, right: { multipv?: number | null }) =>
  (left.multipv ?? 1) - (right.multipv ?? 1)

/**
 * The moves worth asking about: the owner's own mistakes and blunders, in game order.
 *
 * Inaccuracies are left out: a move only just worse than the best is a poor question, and a
 * long game has twenty of them. A mistake the run kept no line for is left out too, since
 * there would be no answer to show.
 */
export function retryMistakes(moves: readonly MoveRow[]): RetryMistake[] {
  const found: RetryMistake[] = []
  for (const [index, move] of moves.entries()) {
    if (move.by_owner !== true || !move.uci || !move.san) continue
    if (move.classification !== 'mistake' && move.classification !== 'blunder') continue
    if (typeof move.win_before !== 'number' || typeof move.win_loss !== 'number') continue
    const lines = [...(move.best_lines ?? [])]
      .sort(bestFirst)
      .map((line) => ({ pv: candidateMoves(line), score: { cp: line.cp, mate: line.mate } }))
      .filter((line) => line.pv.length > 0)
    if (lines.length === 0) continue
    const next = [...(moves[index + 1]?.best_lines ?? [])].sort(bestFirst)[0]
    const reply = next ? candidateMoves(next) : []
    const parted = reply.findIndex((uci, at) => !sameMove(uci, moves[index + 1 + at]?.uci ?? ''))
    found.push({
      ply: move.ply,
      uci: move.uci,
      san: move.san,
      side: moverOf(move),
      classification: move.classification,
      kind: move.error_kind ?? null,
      winBefore: move.win_before,
      winLoss: move.win_loss,
      lines,
      playedScore: scoreAfter(move),
      reply,
      followed: parted === -1 ? reply.length : parted,
    })
  }
  return found
}

/** What a score is worth to the side that is being asked. */
function winFor(side: Side, score: Score): number {
  // A flip of the frame and nothing else, so `toWhite` read backwards is the mover's own.
  return winPercent(toWhite(score, side))
}

function verdictOf(
  mistake: RetryMistake,
  thresholds: Thresholds,
  from: { uci: string; score: Score | null; loss: number; reply: string[] },
): RetryVerdict {
  const best = sameMove(from.uci, mistake.lines[0]!.pv[0]!)
  const played = sameMove(from.uci, mistake.uci)
  const loss = best ? 0 : Math.max(0, from.loss)
  const classification = played
    ? mistake.classification
    : classifyMove(loss, best, thresholds)
  return {
    uci: from.uci,
    loss,
    classification,
    score: from.score,
    reply: from.reply,
    // The game's own move never counts, however a later threshold would judge it: it is the
    // mistake the question is about.
    found: !played && (classification === 'best' || classification === 'good'),
    best,
    played,
  }
}

/**
 * The verdict the game's own run already holds on a move, or null where it never looked.
 *
 * Its lines and the played move were all scored by one search of this position, so they are
 * the fairest comparison there is, and they answer without an engine: the best move is right
 * even where none can be reached.
 */
export function storedVerdict(
  mistake: RetryMistake,
  uci: string,
  thresholds: Thresholds,
): RetryVerdict | null {
  if (sameMove(uci, mistake.uci)) {
    return verdictOf(mistake, thresholds, {
      uci,
      score: mistake.playedScore,
      loss: mistake.winLoss,
      reply: mistake.reply,
    })
  }
  const line = mistake.lines.find((entry) => sameMove(entry.pv[0]!, uci))
  if (!line) return null
  return verdictOf(mistake, thresholds, {
    uci,
    score: line.score,
    loss: mistake.winBefore - winFor(mistake.side, line.score),
    reply: line.pv.slice(1),
  })
}

/**
 * How many moves of an answer's line the board has already played, for previewing the rest.
 *
 * The lines of an answer start at the question, and the board usually does not stand there
 * any more: a move that was found stays up. Pointing at a line then goes on from the board
 * where the board is on that line, instead of taking the reader's move back to play it again.
 * 0 is "from the question": the board has left this line, or `ply` (1-based) points at a move
 * before the one it stands on.
 */
export function movesOnBoard(
  walked: readonly string[],
  pv: readonly string[],
  ply: number | null,
): number {
  const along = walked.length <= pv.length && walked.every((uci, at) => sameMove(uci, pv[at]!))
  return along && (ply === null || ply >= walked.length) ? walked.length : 0
}

/** The verdict on a move from a score given to the position after it, in White's frame. */
export function scoredVerdict(
  mistake: RetryMistake,
  uci: string,
  score: Score,
  reply: string[],
  thresholds: Thresholds,
): RetryVerdict {
  return verdictOf(mistake, thresholds, {
    uci,
    score,
    loss: mistake.winBefore - winFor(mistake.side, score),
    reply,
  })
}

/** Why a try did not count, in the order the reasons outrank each other. */
export function remarkOn(
  mistake: RetryMistake,
  verdict: RetryVerdict,
  thresholds: Thresholds,
): RetryRemark {
  if (verdict.played) return 'played'
  if (verdict.loss < thresholds.mistake) return 'close'
  if (verdict.loss < mistake.winLoss) return 'better'
  return 'again'
}

// --- the round -------------------------------------------------------------

export function startRound(mistakes: RetryMistake[], only: RetryOnly = 'all'): RetryRound {
  // Nothing to ask is a summary with nothing in it, which is where it is said.
  return goOn({ mistakes, only, at: null, tries: {}, answers: {}, spent: {}, hint: false })
}

/** Whether mistake `index` is one this round asks about. */
function isAsked(round: RetryRound, index: number): boolean {
  return round.only === 'all' || round.mistakes[index]?.classification === 'blunder'
}

/** The mistakes this round asks about, as indices into `mistakes`, in game order. */
export function askedIndices(round: RetryRound): number[] {
  return round.mistakes.flatMap((_, index) => (isAsked(round, index) ? [index] : []))
}

/**
 * Ask about more or fewer of the mistakes. The one on the board stays if it is still asked
 * about; otherwise, and from the summary, it goes on to the next one open.
 */
export function withOnly(round: RetryRound, only: RetryOnly): RetryRound {
  const next = { ...round, only }
  return next.at !== null && isAsked(next, next.at) ? next : goOn(next)
}

/** The mistake on the board, or null on the summary. */
export function currentMistake(round: RetryRound): RetryMistake | null {
  return round.at === null ? null : (round.mistakes[round.at] ?? null)
}

/** Whether the engine has already spoken about mistake `index`. A skipped one is still open. */
export function isAnswered(round: RetryRound, index: number): boolean {
  const answer = round.answers[index]
  return answer !== undefined && answer.outcome !== 'skipped'
}

/** Record what became of a try at the mistake on the board. */
export function withTry(round: RetryRound, verdict: RetryVerdict): RetryRound {
  const at = round.at
  if (at === null || isAnswered(round, at)) return round
  if (verdict.found) {
    return {
      ...round,
      hint: false,
      answers: {
        ...round.answers,
        [at]: { outcome: round.spent[at] ? 'later' : 'first', verdict },
      },
    }
  }
  return {
    ...round,
    spent: { ...round.spent, [at]: true },
    tries: { ...round.tries, [at]: [...(round.tries[at] ?? []), verdict] },
  }
}

/** Give the answer away. The attempt is spent: finding it afterwards is not a first try. */
export function withAnswerShown(round: RetryRound): RetryRound {
  const at = round.at
  if (at === null || isAnswered(round, at)) return round
  return {
    ...round,
    hint: false,
    spent: { ...round.spent, [at]: true },
    answers: { ...round.answers, [at]: { outcome: 'shown', verdict: null } },
  }
}

/** Put mistake `index` on the board: the question, or its answer where it has one. */
export function goTo(round: RetryRound, index: number): RetryRound {
  if (index < 0 || index >= round.mistakes.length) return round
  const answers = { ...round.answers }
  if (answers[index]?.outcome === 'skipped') delete answers[index]
  return { ...round, at: index, answers, hint: false }
}

/** On to the next mistake still open, going round the end, or to the summary when none is. */
export function goOn(round: RetryRound): RetryRound {
  const count = round.mistakes.length
  const from = round.at ?? -1
  for (let step = 1; step <= count; step += 1) {
    const index = (from + step) % count
    if (isAsked(round, index) && round.answers[index] === undefined) return goTo(round, index)
  }
  return { ...round, at: null, hint: false }
}

/** Leave the mistake on the board for later. Nothing is shown and no attempt is spent. */
export function withSkip(round: RetryRound): RetryRound {
  const at = round.at
  if (at === null || isAnswered(round, at)) return round
  return goOn({ ...round, answers: { ...round.answers, [at]: { outcome: 'skipped', verdict: null } } })
}

/** Ask the mistakes in `indices` again, starting with the first of them. */
function askAgain(round: RetryRound, indices: readonly number[]): RetryRound {
  if (indices.length === 0) return round
  const tries = { ...round.tries }
  const answers = { ...round.answers }
  for (const index of indices) {
    delete tries[index]
    delete answers[index]
  }
  return { ...round, at: indices[0]!, tries, answers, hint: false }
}

/** Ask the mistake on the board again, once its answer has been seen. */
export function withRetry(round: RetryRound): RetryRound {
  const at = round.at
  if (at === null || !isAnswered(round, at)) return round
  return askAgain({ ...round, spent: { ...round.spent, [at]: true } }, [at])
}

/** The mistakes nobody found a good move for: shown, or skipped. */
export function missedIndices(round: RetryRound): number[] {
  return askedIndices(round).filter((index) => {
    const outcome = round.answers[index]?.outcome
    return outcome !== 'first' && outcome !== 'later'
  })
}

export function withMissedAgain(round: RetryRound): RetryRound {
  return askAgain(round, missedIndices(round))
}

/** How many were found, and how many of those at the first attempt. */
export function roundScore(round: RetryRound): { found: number; first: number; total: number } {
  const asked = askedIndices(round)
  const outcomes = asked.map((index) => round.answers[index]?.outcome)
  const first = outcomes.filter((outcome) => outcome === 'first').length
  return {
    first,
    found: first + outcomes.filter((outcome) => outcome === 'later').length,
    total: asked.length,
  }
}

// --- what may be seen --------------------------------------------------------

/**
 * How far into the game the page may look, as a count of moves; null is all of it.
 *
 * Up to the position being asked about and not past it, because the next move in the table
 * is the opponent punishing the mistake. Answered, the game's own move joins it. The summary
 * asks nothing and shows the game whole.
 */
export function visiblePlies(round: RetryRound): number | null {
  const mistake = currentMistake(round)
  if (mistake === null) return null
  return isAnswered(round, round.at!) ? mistake.ply + 1 : mistake.ply
}

/**
 * The game's rows as the mode lets the page see them: cut off at the question, and silent
 * about every move but the mistakes already answered.
 *
 * The same trick `withoutEngine` plays for ⇧E. The whole screen is derived from these rows,
 * so the glyphs, the arrows, the flagged jumps, the annotation and the move table all follow
 * without a flag in any of them. An answered mistake keeps everything its run said, which is
 * what draws the engine's arrow beside the played one.
 */
export function retryMoves(moves: readonly MoveRow[], round: RetryRound): MoveRow[] {
  const answered = new Set(
    round.mistakes.flatMap((mistake, index) => (isAnswered(round, index) ? [mistake.ply] : [])),
  )
  const seen = moves.slice(0, visiblePlies(round) ?? moves.length)
  const silent = withoutEngine(seen)
  return seen.map((move, index) => (answered.has(move.ply) ? move : silent[index]!))
}

/**
 * As much of the best play after `uci` at `mistake` as may be shown yet.
 *
 * After the game's own move that play often is the game: the opponent found the reply, and
 * the reader then went wrong again. The engine's next move from there is the answer to that
 * later question, so the line stops where the question is put, for as long as it is open.
 * After any other move the line is in positions the game never reached and gives nothing away.
 */
export function replyShown(
  round: RetryRound,
  mistake: RetryMistake,
  uci: string,
  reply: string[],
): string[] {
  if (!sameMove(uci, mistake.uci)) return reply
  const next = askedIndices(round)
    .filter((index) => !isAnswered(round, index))
    .map((index) => round.mistakes[index]!.ply)
    .find((ply) => ply > mistake.ply)
  if (next === undefined) return reply
  const before = next - mistake.ply - 1
  return before <= mistake.followed ? reply.slice(0, before) : reply
}

/**
 * Whether something written on the position after `count` moves may be read yet.
 *
 * A note or a kept line on the position being asked about is as likely as not the answer in
 * the reader's own words, so while the question stands it is held back with what follows it.
 * So is one on a mistake that was skipped or jumped over, before the move or after it: that
 * one is still to be asked, and from the summary too. A note on the game entire (`null`)
 * names no position and may be about any mistake in the round, so it waits for the summary.
 *
 * `writing` is the strip's Notes switch: the reader is annotating as they go, so what they
 * wrote about the mistake in front of them shows with the question, even where it gives the
 * answer away. That is all it opens. Every other mistake keeps its silence, and so does a
 * kept line at this one, which is the answer itself and not a remark about the game's move.
 */
export function mayRead(round: RetryRound, count: number | null, writing = false): boolean {
  const mistake = currentMistake(round)
  if (count === null) return mistake === null
  const open = askedIndices(round).some((index) => {
    if (writing && index === round.at) return false
    const { ply } = round.mistakes[index]!
    return !isAnswered(round, index) && (count === ply || count === ply + 1)
  })
  if (open) return false
  if (mistake === null) return true
  return writing || isAnswered(round, round.at!) ? count <= mistake.ply + 1 : count < mistake.ply
}
