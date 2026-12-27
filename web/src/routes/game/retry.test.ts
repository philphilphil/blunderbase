import { describe, expect, it } from 'vitest'

import type { MoveRow } from '@/lib/api/types'

import {
  askedIndices,
  currentMistake,
  goOn,
  goTo,
  isAnswered,
  mayRead,
  missedIndices,
  movesOnBoard,
  remarkOn,
  replyShown,
  retryMistakes,
  retryMoves,
  roundScore,
  scoredVerdict,
  startRound,
  storedVerdict,
  visiblePlies,
  withAnswerShown,
  withMissedAgain,
  withOnly,
  withRetry,
  withSkip,
  withTry,
  type RetryVerdict,
} from './retry'

const THRESHOLDS = { inaccuracy: 5, mistake: 10, blunder: 15 }

function row(ply: number, extra: Partial<MoveRow> = {}): MoveRow {
  return {
    ply,
    move_number: Math.floor(ply / 2) + 1,
    color: ply % 2 === 0 ? 'white' : 'black',
    san: `m${ply}`,
    uci: 'a2a3',
    by_owner: ply % 2 === 1,
    classification: 'good',
    ...extra,
  }
}

/** The owner has Black, and goes wrong at plies 1 and 5. */
const MOVES: MoveRow[] = [
  row(0),
  row(1, {
    uci: 'd7d5',
    san: 'd5',
    classification: 'blunder',
    error_kind: 'hung',
    win_before: 50,
    win_after: 24,
    win_loss: 26,
    eval_after_cp: -310,
    best_move_uci: 'c7c6',
    // Written out of order, and in White's frame: +100 for White is bad for the owner.
    best_lines: [
      { multipv: 2, cp: 30, mate: null, pv: ['e7e6', 'd2d4'] },
      { multipv: 1, cp: 0, mate: null, pv: ['c7c6', 'd2d4'] },
      { multipv: 3, cp: 250, mate: null, pv: ['f7f6', 'd2d4'] },
    ],
  }),
  row(2, { best_lines: [{ multipv: 1, cp: 310, mate: null, pv: ['e4d5', 'd8d5'] }] }),
  // The opponent's blunder is not the owner's to retry, nor is an inaccuracy.
  row(3, { classification: 'inaccuracy', win_before: 50, win_loss: 7 }),
  row(4, { classification: 'blunder', win_before: 60, win_loss: 30 }),
  row(5, {
    uci: 'g8f6',
    san: 'Nf6',
    classification: 'mistake',
    win_before: 40,
    win_loss: 12,
    best_lines: [{ multipv: 1, cp: 110, mate: null, pv: ['b8c6'] }],
  }),
  // Judged a mistake with no line kept: there is no answer to show.
  row(7, { classification: 'mistake', win_before: 40, win_loss: 12, best_lines: null }),
]

const mistakes = retryMistakes(MOVES)
const [first, second] = mistakes as [(typeof mistakes)[0], (typeof mistakes)[0]]

function miss(uci = 'f7f6'): RetryVerdict {
  return storedVerdict(first, uci, THRESHOLDS)!
}
function hit(): RetryVerdict {
  return storedVerdict(first, 'c7c6', THRESHOLDS)!
}

describe('which moves are asked about', () => {
  it('takes the owner’s mistakes and blunders that have an answer, in game order', () => {
    expect(mistakes.map((mistake) => mistake.ply)).toEqual([1, 5])
    expect(first).toMatchObject({ uci: 'd7d5', side: 'black', kind: 'hung', winLoss: 26 })
  })

  it('reads the best line first and the refutation off the ply after', () => {
    expect(first.lines.map((line) => line.pv[0])).toEqual(['c7c6', 'e7e6', 'f7f6'])
    expect(first.reply).toEqual(['e4d5', 'd8d5'])
    // The mover's -3.10 is White's +3.10.
    expect(first.playedScore?.cp).toBe(310)
    expect(second.reply).toEqual([])
  })

  it('finds nothing in a game with no owner or no analysis', () => {
    expect(retryMistakes(MOVES.map((move) => ({ ...move, by_owner: null })))).toEqual([])
    expect(retryMistakes([row(0), { ply: 1, san: 'd5', uci: 'd7d5', by_owner: true }])).toEqual([])
  })
})

describe('whether a move counts', () => {
  it('takes the engine’s first choice, and a move about as good', () => {
    expect(hit()).toMatchObject({ found: true, best: true, loss: 0 })
    const near = storedVerdict(first, 'e7e6', THRESHOLDS)!
    expect(near).toMatchObject({ found: true, best: false, classification: 'good' })
    expect(near.loss).toBeGreaterThan(0)
    expect(near.loss).toBeLessThan(5)
  })

  it('refuses the game’s own move whatever it would score', () => {
    const lenient = { inaccuracy: 40, mistake: 60, blunder: 80 }
    expect(storedVerdict(first, 'd7d5', lenient)).toMatchObject({ found: false, played: true })
  })

  it('has no word on a move the run never looked at', () => {
    expect(storedVerdict(first, 'h7h6', THRESHOLDS)).toBeNull()
  })

  it('reads a searched score from the mover’s side', () => {
    // +2.00 for White is a bad position for Black, who had 50% before.
    const bad = scoredVerdict(first, 'h7h6', { cp: 200, mate: null }, ['g1f3'], THRESHOLDS)
    expect(bad.found).toBe(false)
    expect(bad.loss).toBeGreaterThan(15)
    const good = scoredVerdict(first, 'h7h6', { cp: -20, mate: null }, [], THRESHOLDS)
    // Better than the run thought possible is no loss, not a negative one.
    expect(good).toMatchObject({ found: true, loss: 0 })
  })

  it('takes a move that gives mate, scored as mate in none', () => {
    const mate = scoredVerdict(first, 'd8h4', { cp: -10_000, mate: 0 }, [], THRESHOLDS)
    expect(mate.found).toBe(true)
  })

  it('says why a try did not count', () => {
    const of = (loss: number) => ({ ...miss(), loss })
    expect(remarkOn(first, storedVerdict(first, 'd7d5', THRESHOLDS)!, THRESHOLDS)).toBe('played')
    expect(remarkOn(first, of(7), THRESHOLDS)).toBe('close')
    expect(remarkOn(first, of(15), THRESHOLDS)).toBe('better')
    expect(remarkOn(first, of(26), THRESHOLDS)).toBe('again')
  })
})

describe('the round', () => {
  it('counts a first try, and a find after a miss as a later one', () => {
    let round = withTry(startRound(mistakes), hit())
    expect(round.answers[0]?.outcome).toBe('first')
    round = withTry(withTry(startRound(mistakes), miss()), hit())
    expect(round.tries[0]).toHaveLength(1)
    expect(round.answers[0]?.outcome).toBe('later')
    expect(roundScore(round)).toEqual({ found: 1, first: 0, total: 2 })
  })

  it('goes on to the next open mistake and ends on the summary', () => {
    let round = goOn(withTry(startRound(mistakes), hit()))
    expect(currentMistake(round)).toBe(second)
    round = goOn(withAnswerShown(round))
    expect(round.at).toBeNull()
  })

  it('leaves a skipped mistake open, with its first try still to come', () => {
    let round = withSkip(startRound(mistakes))
    expect(round.at).toBe(1)
    expect(isAnswered(round, 0)).toBe(false)
    round = goTo(round, 0)
    expect(round.answers[0]).toBeUndefined()
    expect(withTry(round, hit()).answers[0]?.outcome).toBe('first')
  })

  it('does not call a move a first try once the answer has been shown', () => {
    const seen = withRetry(withAnswerShown(startRound(mistakes)))
    expect(isAnswered(seen, 0)).toBe(false)
    expect(withTry(seen, hit()).answers[0]?.outcome).toBe('later')
  })

  it('asks the missed ones again and keeps the found ones', () => {
    let round = goOn(withTry(startRound(mistakes), hit()))
    round = goOn(withAnswerShown(round))
    expect(missedIndices(round)).toEqual([1])
    round = withMissedAgain(round)
    expect(round.at).toBe(1)
    expect(round.answers[0]?.outcome).toBe('first')
    expect(round.answers[1]).toBeUndefined()
  })

  it('says so at once when there is nothing to ask', () => {
    expect(startRound([]).at).toBeNull()
  })
})

describe('what may be seen', () => {
  it('cuts the game off at the question and says nothing about any move', () => {
    const round = startRound(mistakes)
    const seen = retryMoves(MOVES, round)
    expect(visiblePlies(round)).toBe(1)
    expect(seen).toHaveLength(1)
    expect(seen.every((move) => move.classification === null)).toBe(true)
  })

  it('gives an answered mistake its verdict back, and only that one', () => {
    const answered = withTry(startRound(mistakes), hit())
    expect(retryMoves(MOVES, answered).at(-1)).toBe(MOVES[1])

    const next = retryMoves(MOVES, goOn(answered))
    expect(next).toHaveLength(5)
    expect(next[1]).toBe(MOVES[1])
    // The opponent's blunder on the way there stays unnamed.
    expect(next[4]!.classification).toBeNull()
  })

  it('shows the whole game on the summary, with a skipped mistake still unnamed', () => {
    let round = goOn(withTry(startRound(mistakes), hit()))
    round = withSkip(round)
    expect(round.at).toBeNull()
    const seen = retryMoves(MOVES, round)
    expect(seen).toHaveLength(MOVES.length)
    expect(seen[1]!.classification).toBe('blunder')
    expect(seen[5]!.classification).toBeNull()
  })

  it('asks about the blunders alone, and loses nothing on the way there and back', () => {
    const blunders = startRound(mistakes, 'blunders')
    expect(askedIndices(blunders)).toEqual([0])
    const solved = goOn(withTry(blunders, hit()))
    expect(solved.at).toBeNull()
    expect(roundScore(solved)).toEqual({ found: 1, first: 1, total: 1 })
    expect(missedIndices(solved)).toEqual([])

    // Widened from the summary, it goes on to what is open now; what was solved stays solved.
    const wide = withOnly(solved, 'all')
    expect(wide.at).toBe(1)
    expect(roundScore(wide)).toEqual({ found: 1, first: 1, total: 2 })
    // Narrowed on a mistake that is no longer asked about, it leaves it.
    expect(withOnly(wide, 'blunders').at).toBeNull()
    // Narrowed on one that still is, it stays.
    expect(withOnly(startRound(mistakes), 'blunders').at).toBe(0)
  })

  it('has nothing to ask in a game with mistakes and no blunder', () => {
    const round = startRound([second], 'blunders')
    expect(round.at).toBeNull()
    expect(roundScore(round).total).toBe(0)
    expect(withOnly(round, 'all').at).toBe(0)
  })

  it('previews a line from the board where the board is on it, and from the question where not', () => {
    const pv = ['c7c6', 'd2d4', 'd7d5']
    expect(movesOnBoard([], pv, null)).toBe(0)
    expect(movesOnBoard(['c7c6'], pv, null)).toBe(1)
    expect(movesOnBoard(['c7c6'], pv, 3)).toBe(1)
    // Pointing at a move before the one on the board, and a line the board has left.
    expect(movesOnBoard(['c7c6', 'd2d4'], pv, 1)).toBe(0)
    expect(movesOnBoard(['g8f6'], pv, null)).toBe(0)
    expect(movesOnBoard([...pv, 'b1c3'], pv, null)).toBe(0)
  })

  it('holds back what is written on the question until it is answered', () => {
    const asking = startRound(mistakes)
    expect(mayRead(asking, 0)).toBe(true)
    expect(mayRead(asking, 1)).toBe(false)
    expect(mayRead(asking, null)).toBe(false)
    const answered = withAnswerShown(asking)
    expect(mayRead(answered, 2)).toBe(true)
    expect(mayRead(answered, 3)).toBe(false)
    expect(mayRead(goOn(withAnswerShown(goOn(answered))), null)).toBe(true)
  })

  it('goes on holding back what is written on a skipped mistake, on the summary too', () => {
    const skipped = withSkip(startRound(mistakes))
    expect(skipped.at).toBe(1)
    expect([0, 1, 2, 3].map((count) => mayRead(skipped, count))).toEqual([true, false, false, true])

    const summary = goOn(withAnswerShown(skipped))
    expect(summary.at).toBeNull()
    expect([1, 2, 5, 6].map((count) => mayRead(summary, count))).toEqual([false, false, true, true])

    // A mistake nobody is asked about is no question, so there is nothing to wait for.
    const blunders = goOn(withAnswerShown(startRound(mistakes, 'blunders')))
    expect(blunders.at).toBeNull()
    expect(mayRead(blunders, 5)).toBe(true)
  })

  it('stops the line after the game’s move where it would answer a later question', () => {
    /** The mistakes at plies 1 and 5, with this as the engine's best play from ply 2. */
    const withReply = (pv: string[]) =>
      retryMistakes(
        MOVES.map((move) =>
          move.ply === 2
            ? { ...move, uci: 'e4d5', best_lines: [{ multipv: 1, cp: 310, mate: null, pv }] }
            : move,
        ),
      )
    // The rows between the two questions all play a2a3, so this is the game up to ply 5.
    const along = ['e4d5', 'a2a3', 'a2a3', 'b8c6', 'd2d4']
    const game = withReply(along)
    expect(game[0]!.followed).toBe(3)
    const asking = startRound(game)
    const shown = (round: typeof asking, uci = 'd7d5') => replyShown(round, game[0]!, uci, along)
    expect(shown(asking)).toEqual(['e4d5', 'a2a3', 'a2a3'])
    expect(shown(withAnswerShown(asking))).toEqual(['e4d5', 'a2a3', 'a2a3'])

    // Nothing is given away after another move, once the later one is answered, or where the
    // later one is not asked about.
    expect(shown(asking, 'h7h6')).toEqual(along)
    expect(shown(withAnswerShown(goOn(withAnswerShown(asking))))).toEqual(along)
    expect(shown(startRound(game, 'blunders'))).toEqual(along)

    // Nor by a line that has left the game before it gets there.
    const other = ['e4d5', 'g8f6', 'a2a3', 'b8c6']
    const parted = withReply(other)
    expect(parted[0]!.followed).toBe(1)
    expect(replyShown(startRound(parted), parted[0]!, 'd7d5', other)).toEqual(other)
  })
})
