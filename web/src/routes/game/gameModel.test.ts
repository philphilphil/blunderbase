import { describe, expect, it } from 'vitest'

import type { GameRunSummary, MomentResponse, MoveRow } from '@/lib/api/types'
import { winPercent } from '@/lib/chess/evaluation'

import {
  barLayout,
  EVAL_SCALE,
  EVAL_SCALE_CP,
  mateTip,
  bestRun,
  buildGameLine,
  collapsedThroughMove,
  engineLines,
  evalAtCursor,
  evalCurve,
  openingAt,
  flaggedSide,
  formatRemaining,
  formatResult,
  formatSeconds,
  formatVariation,
  gameAnalysisSummary,
  gameStart,
  humanMoves,
  maiaLevels,
  maiaLive,
  movesOffset,
  moveTimeSummary,
  moveTimes,
  nextFlaggedPly,
  pairMoves,
  plyLabel,
  plyOffset,
  preferredLevel,
  previousFlaggedPly,
  recurringMistake,
  runFor,
  sameMove,
  sanVariation,
  scoreAfter,
  scoreBefore,
  sideOf,
  thinkHeight,
  uciOf,
  whiteWinAfter,
} from './gameModel'

/** A move row shaped the way `/games/{id}` sends one. */
function move(ply: number, san: string, uci: string, extra: Partial<MoveRow> = {}): MoveRow {
  return { ply, move_number: Math.floor(ply / 2) + 1, san, uci, ...extra }
}

const OPENING = [
  move(0, 'e4', 'e2e4'),
  move(1, 'd5', 'd7d5'),
  move(2, 'exd5', 'e4d5'),
  move(3, 'Qxd5', 'd8d5'),
]

describe('ply arithmetic', () => {
  it('reads ply 0 as White’s first move', () => {
    expect(sideOf(0)).toBe('white')
    expect(sideOf(1)).toBe('black')
    expect(plyLabel(46)).toBe('24.')
    expect(plyLabel(47)).toBe('24…')
  })
})

describe('openingAt', () => {
  const OPENINGS = [
    { ply: 1, eco: 'B00', name: "King's Pawn Game" },
    { ply: 2, eco: 'B20', name: 'Sicilian Defense' },
    { ply: 10, eco: 'B90', name: 'Sicilian Defense: Najdorf Variation' },
  ]

  it('names a ply by the deepest named position at or before it', () => {
    expect(openingAt(OPENINGS, 0)).toBeNull()
    expect(openingAt(OPENINGS, 2)?.eco).toBe('B20')
    expect(openingAt(OPENINGS, 9)?.eco).toBe('B20')
    expect(openingAt(OPENINGS, 40)?.eco).toBe('B90')
    expect(openingAt(undefined, 5)).toBeNull()
  })
})

describe('buildGameLine', () => {
  it('replays the game into one position per ply', () => {
    const line = buildGameLine(OPENING)
    expect(line.playable).toBe(4)
    expect(line.positions).toHaveLength(5)
    expect(line.positions[0].fen).toContain('rnbqkbnr/pppppppp')
    expect(line.positions[1].turn).toBe('black')
    expect(line.positions[4].turn).toBe('white')
  })

  it('stops at a move the position rejects instead of throwing', () => {
    const line = buildGameLine([move(0, 'e4', 'e2e4'), move(1, '??', 'a1a8')])
    expect(line.playable).toBe(1)
    expect(line.positions).toHaveLength(2)
  })

  it('replays castling written as a king move', () => {
    const castle = [
      move(0, 'e4', 'e2e4'),
      move(1, 'e5', 'e7e5'),
      move(2, 'Nf3', 'g1f3'),
      move(3, 'Nc6', 'b8c6'),
      move(4, 'Bc4', 'f1c4'),
      move(5, 'Bc5', 'f8c5'),
      move(6, 'O-O', 'e1g1'),
    ]
    expect(buildGameLine(castle).playable).toBe(7)
  })
})

describe('sanVariation / formatVariation', () => {
  it('turns a UCI principal variation into numbered SAN', () => {
    const line = buildGameLine(OPENING)
    const sans = sanVariation(line, 0, ['e2e4', 'e7e5', 'g1f3'])
    expect(sans).toEqual(['e4', 'e5', 'Nf3'])
    expect(formatVariation(0, sans)).toBe('1.e4 e5 2.Nf3')
  })

  it('numbers a line that starts on Black’s move with an ellipsis', () => {
    expect(formatVariation(47, ['Rfe8', 'b3', 'h6'])).toBe('24…Rfe8 25.b3 h6')
  })

  it('stops at the first move the position rejects', () => {
    const line = buildGameLine(OPENING)
    expect(sanVariation(line, 0, ['e2e4', 'a1a8', 'g1f3'])).toEqual(['e4'])
  })
})

describe('point of view', () => {
  // The backend stores a move's evals in the mover's frame; every eval shown is White's.
  const black = move(1, 'd5', 'd7d5', {
    eval_before_cp: -40,
    eval_after_cp: -69,
    win_before: 46.32,
    win_after: 43.68,
  })

  it('flips a Black move’s score into White’s frame', () => {
    expect(scoreBefore(black)).toEqual({ cp: 40, mate: undefined })
    expect(scoreAfter(black)).toEqual({ cp: 69, mate: undefined })
    expect(whiteWinAfter(black)).toBeCloseTo(56.32, 5)
  })

  it('leaves a White move’s score alone', () => {
    const white = move(0, 'e4', 'e2e4', { eval_before_cp: 45, eval_after_cp: 40 })
    expect(scoreBefore(white)).toEqual({ cp: 45, mate: undefined })
    expect(scoreAfter(white)).toEqual({ cp: 40, mate: undefined })
  })

  it('reads the board’s eval from the move played, then from the move to come', () => {
    const moves = [move(0, 'e4', 'e2e4', { eval_after_cp: 40 }), black]
    expect(evalAtCursor(moves, 0).score).toEqual({ cp: 40, mate: undefined })
    // Nothing played yet: fall back to what move 1 was played from.
    expect(evalAtCursor([black], -1).score).toEqual({ cp: 40, mate: undefined })
    expect(evalAtCursor([], -1).score).toBeNull()
  })
})

describe('evalCurve', () => {
  it('starts at the pre-game evaluation and marks only flagged plies', () => {
    const moves = [
      move(0, 'e4', 'e2e4', { win_before: 54, win_after: 53 }),
      move(1, 'd5', 'd7d5', { win_after: 44, classification: 'blunder' }),
      move(2, 'exd5', 'e4d5', { win_after: 57, classification: 'best' }),
    ]
    const curve = evalCurve(moves)
    expect(curve.map((point) => point.ply)).toEqual([-1, 0, 1, 2])
    expect(curve[0].win).toBe(54)
    expect(curve[2].win).toBe(56) // Black's 44 seen from White
    expect(curve[2].classification).toBe('blunder')
    expect(curve[3].classification).toBeNull()
  })

  it('drops plies with no evaluation at all', () => {
    expect(evalCurve(OPENING)).toEqual([])
  })

})

describe('gameAnalysisSummary', () => {
  it('counts both players and derives bounded average centipawn loss', () => {
    const summary = gameAnalysisSummary([
      move(0, 'e4', 'e2e4', {
        classification: 'mistake',
        eval_before_cp: 100,
        eval_after_cp: 50,
      }),
      move(1, 'd5', 'd7d5', {
        classification: 'blunder',
        eval_before_cp: 300,
        eval_after_cp: -50,
      }),
      move(2, 'Qh5', 'd1h5', {
        classification: 'inaccuracy',
        eval_before_cp: 10_000,
        eval_after_cp: -10_000,
      }),
      move(3, 'Nc6', 'b8c6', { eval_before_cp: 20, eval_after_cp: 40 }),
      move(4, 'Bb5', 'f1b5', { classification: 'blunder' }),
    ])

    expect(summary).toEqual({
      white: { inaccuracy: 1, mistake: 1, blunder: 1, acpl: 1025 },
      black: { inaccuracy: 0, mistake: 0, blunder: 1, acpl: 175 },
    })
  })
})

describe('pairMoves', () => {
  it('pairs plies into the two-cell rows of the design’s table', () => {
    const pairs = pairMoves(OPENING)
    expect(pairs).toHaveLength(2)
    expect(pairs[0]).toMatchObject({ moveNumber: 1 })
    expect(pairs[0].white?.san).toBe('e4')
    expect(pairs[0].black?.san).toBe('d5')
  })

  it('leaves the black cell empty when the game ends on a White move', () => {
    const pairs = pairMoves(OPENING.slice(0, 3))
    expect(pairs[1].white?.san).toBe('exd5')
    expect(pairs[1].black).toBeUndefined()
  })
})

describe('flagged navigation', () => {
  const moves = [
    move(0, 'e4', 'e2e4'),
    move(1, 'd5', 'd7d5', { classification: 'inaccuracy' }),
    move(2, 'exd5', 'e4d5', { classification: 'best' }),
    move(3, 'Qxd5', 'd8d5', { classification: 'blunder' }),
  ]

  it('finds the next and the previous flagged ply', () => {
    expect(nextFlaggedPly(moves, -1)).toBe(1)
    expect(nextFlaggedPly(moves, 1)).toBe(3)
    expect(nextFlaggedPly(moves, 3)).toBeNull()
    expect(previousFlaggedPly(moves, 3)).toBe(1)
    expect(previousFlaggedPly(moves, 1)).toBeNull()
  })

  it('does not count a best move as flagged', () => {
    expect(nextFlaggedPly([moves[2]], -1)).toBeNull()
  })
})

describe('collapsedThroughMove', () => {
  /** Ply of the given side's move in a move number, 1-indexed move numbers. */
  const plyOf = (moveNumber: number, side: 'white' | 'black') =>
    (moveNumber - 1) * 2 + (side === 'white' ? 0 : 1)

  it('folds the opening up to two moves before the first flagged move', () => {
    const moves = [move(plyOf(21, 'black'), 'Qc7', 'd8c7', { classification: 'inaccuracy' })]
    expect(collapsedThroughMove(moves)).toBe(18)
  })

  it('collapses nothing when the trouble starts immediately', () => {
    const moves = [move(plyOf(3, 'white'), 'Nf3', 'g1f3', { classification: 'blunder' })]
    expect(collapsedThroughMove(moves)).toBeNull()
  })

  it('collapses nothing when there is nothing to say about the game', () => {
    expect(collapsedThroughMove(OPENING)).toBeNull()
  })

  it('lets an early note anchor the fold instead', () => {
    const moves = [move(plyOf(30, 'white'), 'Rd1', 'a1d1', { classification: 'blunder' })]
    expect(collapsedThroughMove(moves, [plyOf(12, 'white')])).toBe(9)
  })
})

describe('engineLines', () => {
  const line = buildGameLine(OPENING)
  const played = move(1, 'd5', 'd7d5', {
    uci: 'd7d5',
    classification: 'blunder',
    eval_after_cp: -69,
    best_lines: [
      { multipv: 1, cp: 40, mate: null, pv: ['c7c6', 'd2d4'] },
      { multipv: 2, cp: 41, mate: null, pv: ['e7e6', 'd2d4'] },
    ],
  })

  it('renders each multi-PV line as numbered SAN, White’s score unflipped', () => {
    const rows = engineLines(line, 1, played)
    expect(rows[0].score).toEqual({ cp: 40, mate: null })
    expect(rows[0].text).toBe('1…c6 2.d4')
    expect(rows[0].played).toBe(false)
  })

  it('appends the move actually played when the engine did not rank it', () => {
    const rows = engineLines(line, 1, played)
    expect(rows).toHaveLength(3)
    expect(rows[2]).toMatchObject({ played: true, text: '1…d5', classification: 'blunder' })
    expect(rows[2].score).toEqual({ cp: 69, mate: undefined })
    // The engine's own lines carry no verdict — only the move that was played does.
    expect(rows[0].classification).toBeNull()
  })

  it('marks the ranked line instead when the played move was the engine’s choice', () => {
    const best = move(1, 'c6', 'c7c6', {
      classification: 'best',
      best_lines: [{ multipv: 1, cp: 40, mate: null, pv: ['c7c6', 'd2d4'] }],
    })
    const rows = engineLines(line, 1, best)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ played: true, classification: 'best' })
  })

  it('has nothing to show for a ply with no analysis', () => {
    expect(engineLines(line, 0, undefined)).toEqual([])
    // A played move on its own is not an engine verdict, so it is not a row either.
    expect(engineLines(line, 0, move(0, 'e4', 'e2e4'))).toEqual([])
  })

  it('reads a bare promotion as a queen and tells the pieces apart', () => {
    expect(sameMove('e7e8q', 'e7e8')).toBe(true)
    expect(sameMove('e7e8q', 'd7d8q')).toBe(false)
    // A typed `e8=N` is not the engine's `e7e8q` line.
    expect(sameMove('e7e8n', 'e7e8q')).toBe(false)
    expect(sameMove('e7e8n', 'e7e8')).toBe(false)
    expect(sameMove('e7e8n', 'e7e8N')).toBe(true)
    expect(sameMove('e2e4', 'e2e4')).toBe(true)
  })
})

describe('a game that does not start from the initial array', () => {
  /** After 1.e4 e5 2.Nf3: Black to move, on move 2. */
  const SET_UP = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'
  /** Rows as the backend numbers them from that start. */
  const SET_UP_MOVES: MoveRow[] = [
    { ply: 0, move_number: 2, color: 'black', san: 'Nc6', uci: 'b8c6' },
    { ply: 1, move_number: 3, color: 'white', san: 'Bb5', uci: 'f1b5' },
    { ply: 2, move_number: 3, color: 'black', san: 'a6', uci: 'a7a6' },
  ]

  it('replays from its own start rather than freezing on the initial array', () => {
    const line = buildGameLine(SET_UP_MOVES, gameStart({ start_fen: SET_UP }))
    expect(line.playable).toBe(3)
    expect(line.positions[0]!.fen).toBe(SET_UP)
    expect(line.positions[0]!.turn).toBe('black')
    expect(line.offset).toBe(3)
    // Without the start the very first move (a knight from b8 with Black to move) is
    // illegal from the initial array, which is how the board used to freeze.
    expect(buildGameLine(SET_UP_MOVES).playable).toBe(0)
  })

  it('numbers plies from the start’s side to move and move number', () => {
    expect(plyOffset(SET_UP)).toBe(3)
    expect(plyOffset('8/8/8/8/8/8/8/K1k5 w - - 0 30')).toBe(58)
    expect(plyOffset(null)).toBe(0)
    expect(sideOf(0, 3)).toBe('black')
    expect(plyLabel(0, 3)).toBe('2…')
    expect(plyLabel(1, 3)).toBe('3.')
    expect(formatVariation(0, ['Nc6', 'Bb5', 'a6'], 3)).toBe('2…Nc6 3.Bb5 a6')
    expect(movesOffset(SET_UP_MOVES)).toBe(3)
    expect(movesOffset(OPENING)).toBe(0)
  })

  it('takes the mover off the row, so Black’s first move keeps its own eval sign', () => {
    // Black plays ply 0 and is 30cp better after it, in the mover's frame.
    const first: MoveRow = { ...SET_UP_MOVES[0]!, eval_after_cp: 30, win_after: 60 }
    expect(scoreAfter(first)).toEqual({ cp: -30, mate: undefined })
    expect(whiteWinAfter(first)).toBe(40)
    const pairs = pairMoves(SET_UP_MOVES)
    expect(pairs.map((pair) => [pair.moveNumber, pair.white?.san, pair.black?.san])).toEqual([
      [2, undefined, 'Nc6'],
      [3, 'Bb5', 'a6'],
    ])
    expect(gameAnalysisSummary([{ ...first, classification: 'blunder' }]).black.blunder).toBe(1)
  })

  it('numbers engine lines from the start as well', () => {
    const line = buildGameLine(SET_UP_MOVES, gameStart({ start_fen: SET_UP }))
    const rows = engineLines(line, 0, {
      ...SET_UP_MOVES[0]!,
      best_lines: [{ multipv: 1, cp: 20, pv: ['g8f6', 'd2d3'] }],
    })
    expect(rows[0]!.text).toBe('2…Nf6 3.d3')
  })

  it('replays a chess960 castle stored king-takes-rook', () => {
    const fen = 'rk5r/pppppppp/8/8/8/8/PPPPPPPP/RK5R w HAha - 0 1'
    const moves: MoveRow[] = [
      { ply: 0, move_number: 1, color: 'white', san: 'O-O', uci: 'b1h1' },
      { ply: 1, move_number: 1, color: 'black', san: 'O-O', uci: 'b8h8' },
    ]
    const line = buildGameLine(moves, gameStart({ start_fen: fen, variant: 'chess960' }))
    expect(line.chess960).toBe(true)
    expect(line.playable).toBe(2)
    expect(line.positions[2]!.fen.split(' ')[0]).toBe('r4rk1/pppppppp/8/8/8/8/PPPPPPPP/R4RK1')
  })

  it('takes chess960 off the backend flag for a standard-named game with 960 castling', () => {
    // A "from position" game with the rooks off their corners: standard by name, replayed
    // king-takes-rook by the backend, which says so in `chess960`.
    const fen = '1r2k1r1/pppppppp/8/8/8/8/PPPPPPPP/1R2K1R1 w GBgb - 0 1'
    expect(gameStart({ start_fen: fen, variant: null, chess960: true }).chess960).toBe(true)
    expect(gameStart({ start_fen: fen, variant: null }).chess960).toBe(false)
    expect(gameStart({ start_fen: null, variant: 'chess960', chess960: null }).chess960).toBe(true)
  })

  it('keeps a standard game exactly as it was', () => {
    const line = buildGameLine(OPENING, gameStart({ start_fen: null, variant: null }))
    expect(line.offset).toBe(0)
    expect(line.chess960).toBe(false)
    expect(line.playable).toBe(4)
  })
})

describe('uciOf', () => {
  /** 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 — White to castle. */
  const castling = buildGameLine([
    move(0, 'e4', 'e2e4'),
    move(1, 'e5', 'e7e5'),
    move(2, 'Nf3', 'g1f3'),
    move(3, 'Nc6', 'b8c6'),
    move(4, 'Bc4', 'f1c4'),
    move(5, 'Nf6', 'g8f6'),
  ])

  it('spells castling the engine’s way in a standard game, whichever way it came in', () => {
    const board = castling.boards[6]!
    expect(uciOf(board, { from: 4, to: 7 }, false)).toBe('e1g1')
    expect(uciOf(board, { from: 4, to: 6 }, false)).toBe('e1g1')
    expect(uciOf(board, { from: 4, to: 7 }, true)).toBe('e1h1')
    // Anything that is not a castle is spelled as it is.
    expect(uciOf(board, { from: 21, to: 38 }, false)).toBe('f3g5')
  })
})

describe('maiaLevels', () => {
  const policy = {
    '1500': [
      { uci: 'f6e4', san: 'Nxe4', rank: 1, p: 0.41 },
      { uci: 'f8e8', san: 'Rfe8', rank: 2, p: 0.22 },
    ],
    '1700': [{ uci: 'f8e8', san: 'Rfe8', rank: 1, p: 0.35 }],
  }

  it('reads the stored policy into rating bands, lowest first', () => {
    const levels = maiaLevels(policy)
    expect(levels.map((level) => level.rating)).toEqual(['1500', '1700'])
    expect(levels[0].moves[0]).toEqual({ uci: 'f6e4', san: 'Nxe4', rank: 1, probability: 0.41 })
  })

  it('ignores a policy that is not shaped like one', () => {
    expect(maiaLevels(null)).toEqual([])
    expect(maiaLevels({ '1500': 'nonsense' } as never)).toEqual([])
  })

  it('picks the band closest to the rating the game was played at', () => {
    const levels = maiaLevels(policy)
    expect(preferredLevel(levels, 1650)?.rating).toBe('1700')
    expect(preferredLevel(levels, 1400)?.rating).toBe('1500')
    expect(preferredLevel([], 1500)).toBeNull()
  })

  it('prefers the configured target elo where the run was pinned to it', () => {
    const levels = maiaLevels(policy)
    // The game was played at 1400, but the deployment analyses at 1700 and the blob has
    // exactly that key — the panel speaks for the target, not for the old rating.
    expect(preferredLevel(levels, 1400, 1700)?.rating).toBe('1700')
  })

  it('falls back to the game’s rating for a legacy run that has no such level', () => {
    const legacy = maiaLevels({
      '1300': [{ uci: 'f6e4', san: 'Nxe4', rank: 1, p: 0.3 }],
      '1500': [{ uci: 'f8e8', san: 'Rfe8', rank: 1, p: 0.4 }],
    })
    expect(preferredLevel(legacy, 1450, 1700)?.rating).toBe('1500')
    // And with neither a target nor a rating, the middle band — unchanged behaviour.
    expect(preferredLevel(legacy, null, null)?.rating).toBe('1500')
  })
})

describe('maiaLive', () => {
  it('reads the live endpoint into the same shape the stored blob produces', () => {
    const view = maiaLive({
      elo: 1700,
      policy: [
        { uci: 'g8f6', san: 'Nf6', rank: 1, p: 0.41 },
        { uci: 'b8c6', san: 'Nc6', rank: 2, p: 0.2 },
      ],
      rollout: [
        { uci: 'g8f6', san: 'Nf6', p: 0.41 },
        { uci: 'd2d4', san: 'd4', p: 0.33 },
      ],
    })
    expect(view?.level.rating).toBe('1700')
    expect(view?.level.moves[0]).toEqual({ uci: 'g8f6', san: 'Nf6', rank: 1, probability: 0.41 })
    expect(view?.rollout.map((move) => move.san)).toEqual(['Nf6', 'd4'])
  })

  it('survives a build that publishes no probabilities and no rollout', () => {
    const view = maiaLive({ elo: 1500, policy: [{ uci: 'g8f6', san: 'Nf6' }] })
    expect(view?.level.moves[0]).toEqual({ uci: 'g8f6', san: 'Nf6', rank: 1, probability: null })
    expect(view?.rollout).toEqual([])
  })

  it('carries no rating where the engine that answered would not name its level', () => {
    // A fixed-weights build whose weights nobody named: the moves are real, the level is
    // not knowable, and the header says "Maia" rather than a number nothing honoured.
    const view = maiaLive({ elo: null, policy: [{ uci: 'g8f6', san: 'Nf6', rank: 1, p: 0.4 }] })
    expect(view?.level.rating).toBeNull()
    expect(view?.level.moves).toHaveLength(1)
  })

  it('is nothing at all where there is no policy to show', () => {
    expect(maiaLive(undefined)).toBeNull()
    expect(maiaLive({ elo: 1700, policy: [] })).toBeNull()
  })
})

describe('humanMoves', () => {
  const line = buildGameLine(OPENING)
  const blunder = move(1, 'd5', 'd7d5', {
    classification: 'blunder',
    win_loss: 26.3,
    eval_after_cp: -300,
    best_lines: [
      { multipv: 1, cp: 40, mate: null, pv: ['c7c6', 'd2d4'] },
      { multipv: 2, cp: 120, mate: null, pv: ['e7e6', 'd2d4'] },
    ],
  })
  const level = maiaLevels({
    '1700': [
      { uci: 'd7d5', san: 'd5', rank: 1, p: 0.62 },
      { uci: 'c7c6', san: 'c6', rank: 2, p: 0.2 },
      { uci: 'e7e6', san: 'e6', rank: 3, p: 0.1 },
      { uci: 'a7a6', san: 'a6', rank: 4, p: 0.05 },
    ],
  })[0]

  it('marks the played move and keeps the backend’s own verdict for it', () => {
    const rows = humanMoves(level, engineLines(line, 1, blunder), blunder)
    expect(rows[0]).toMatchObject({
      san: 'd5',
      played: true,
      classification: 'blunder',
      loss: 26.3,
    })
  })

  it('calls the engine’s own top line best, and prices the rest against it', () => {
    const rows = humanMoves(level, engineLines(line, 1, blunder), blunder)
    expect(rows[1]).toMatchObject({ san: 'c6', played: false, classification: 'best', multipv: 1 })
    // 2…e6 is ranked but worse for Black: the score is White's, so a *higher* cp is a loss.
    expect(rows[2].multipv).toBe(2)
    expect(rows[2].loss).toBeGreaterThan(0)
  })

  it('says nothing about a move the engine never ranked', () => {
    const rows = humanMoves(level, engineLines(line, 1, blunder), blunder)
    expect(rows[3]).toMatchObject({ san: 'a6', classification: null, loss: null, multipv: null })
  })

  it('renders without an engine at all — the live column has no lines to cross', () => {
    const rows = humanMoves(level, [], undefined)
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.classification === null && !row.played)).toBe(true)
  })

  it('is empty without a level', () => {
    expect(humanMoves(null, [], undefined)).toEqual([])
  })
})

describe('recurringMistake', () => {
  const moment = (gameId: number, piece: string, phase: string, winLoss: number) =>
    ({ game: { id: gameId, source: 'lichess' }, ply: 10, piece, phase, win_loss: winLoss }) as MomentResponse

  it('counts blunders of the same piece in the same phase across the window', () => {
    const found = recurringMistake(
      [
        moment(14, 'knight', 'middlegame', 31),
        moment(9, 'knight', 'middlegame', 22),
        moment(3, 'knight', 'middlegame', 40),
        moment(2, 'queen', 'endgame', 55),
      ],
      14,
      30,
    )
    expect(found).toMatchObject({ piece: 'knight', phase: 'middlegame', count: 3, ordinal: '3rd' })
  })

  it('says nothing when the mistake has not recurred', () => {
    expect(recurringMistake([moment(14, 'rook', 'endgame', 31)], 14, 30)).toBeNull()
  })

  it('says nothing when this game has no blunder in the window', () => {
    expect(recurringMistake([moment(9, 'knight', 'middlegame', 22)], 14, 30)).toBeNull()
  })
})

describe('formatResult', () => {
  it('sets results the way the design does', () => {
    expect(formatResult('1-0')).toBe('1–0')
    expect(formatResult('0-1')).toBe('0–1')
    expect(formatResult('1/2-1/2')).toBe('½–½')
    expect(formatResult('*')).toBe('·')
  })
})

describe('runFor', () => {
  const RUN: GameRunSummary = { id: 5, requested: true, status: 'done' }

  it('leaves a ply without a run rather than handing back what it could not find', () => {
    // A run row can be gone while the moves it evaluated still carry its `run_id` — the
    // engine panel reads this to name an engine, so `undefined` would print as one.
    expect(runFor([RUN], move(0, 'e4', 'e2e4', { run_id: 5 }))).toBe(RUN)
    expect(runFor([], move(0, 'e4', 'e2e4', { run_id: 5 }))).toBeNull()
    expect(runFor([RUN], move(0, 'e4', 'e2e4'))).toBeNull()
    expect(runFor([RUN], undefined)).toBeNull()
  })
})

describe('bestRun', () => {
  /** The run rows a game detail carries, as `games._run_summary` sends them. */
  function finished(overrides: Partial<GameRunSummary>): GameRunSummary {
    return {
      id: 1,
      requested: false,
      status: 'done',
      finished_at: '2026-01-01T00:00:00Z',
      ...overrides,
    }
  }

  it('prefers a run somebody asked for, then the later id', () => {
    // Ids, not finish times: a requested run jumps the queue and can finish before an
    // import pass queued ahead of it, and the chip names the run the moves are showing.
    const imported = finished({ id: 1, finished_at: '2026-03-01T00:00:00Z' })
    const asked = finished({ id: 2, requested: true, finished_at: '2026-01-01T00:00:00Z' })
    const askedLater = finished({ id: 3, requested: true, finished_at: '2026-02-01T00:00:00Z' })
    const importedLater = finished({ id: 4, finished_at: '2026-04-01T00:00:00Z' })
    expect(bestRun([imported, asked, askedLater, importedLater])?.id).toBe(3)
    expect(bestRun([imported, importedLater])?.id).toBe(4)
  })

  it('keeps neighbouring large ids apart, in whatever order the rows come', () => {
    // A rank folded into one double lost the last bit above 2^52; a tuple compare does not.
    const older = finished({ id: 2 ** 40 + 2, requested: true })
    const newer = finished({ id: 2 ** 40 + 3, requested: true })
    expect(bestRun([newer, older])?.id).toBe(newer.id)
    expect(bestRun([older, newer])?.id).toBe(newer.id)
  })

  it('never reports a Maia fill as the pass the game had', () => {
    // The header would otherwise say the game was analysed at the moment the missing
    // levels landed, at a node budget the fill carries on its row and never spent.
    const pass = finished({ id: 1, nodes: 250_000, finished_at: '2026-01-01T00:00:00Z' })
    const fill = finished({ id: 2, maia_only: true, finished_at: '2026-03-01T00:00:00Z' })
    expect(bestRun([pass, fill])?.id).toBe(1)
  })

  it('leaves a game whose only run is a fill without a pass to report', () => {
    expect(bestRun([finished({ id: 2, maia_only: true })])).toBeNull()
  })
})

describe('barLayout', () => {
  // A 40-move game across the desktop pane: room for a gap between the columns and a rim
  // around each, which is what keeps a black column from reading as a hole in the ground.
  it('gives a short game gapped, rimmed columns', () => {
    const layout = barLayout(520, 80)
    expect(layout.gap).toBeGreaterThan(0)
    expect(layout.rim).toBe(true)
    expect(layout.width).toBeCloseTo(520 / 80 - 1.1, 5)
  })

  // The phone's box on a long game. A gap here would be moiré and a rim would be the whole
  // bar, so both go and the plot becomes the solid band it would have been anyway.
  it('closes the gap and drops the rim once the columns are hairlines', () => {
    const layout = barLayout(300, 200)
    expect(layout.gap).toBe(0)
    expect(layout.rim).toBe(false)
    expect(layout.width).toBeCloseTo(1.5, 5)
  })

  // Before the first evaluation lands there is one point and no width to speak of; neither
  // may produce a zero-wide rect, which draws nothing and reads as a broken plot.
  it('never draws a column narrower than a hairline', () => {
    expect(barLayout(0, 200).width).toBe(0.75)
    expect(barLayout(240, 0).width).toBeGreaterThan(0)
  })
})

describe('mateTip', () => {
  // White mates: the column runs up to the top of the plot, and the sign sits inside it,
  // just under the top, never on the ground above.
  it('sets the sign inside the far end of a column, whichever way it points', () => {
    // A 6px column: the sign is 1.2 × as tall (7.2), three quarters of that in from the end.
    const up = mateTip({ x: 50, top: 0, bottom: 60, width: 6, up: true }, 10)
    expect(up?.x).toBe(50)
    expect(up?.size).toBeCloseTo(7.2, 5)
    expect(up?.y).toBeCloseTo(5.4, 5)
    const down = mateTip({ x: 50, top: 60, bottom: 120, width: 6, up: false }, 10)
    expect(down?.y).toBeCloseTo(120 - 5.4, 5)
  })

  it('never draws the sign larger than it is asked to be', () => {
    expect(mateTip({ x: 0, top: 0, bottom: 80, width: 20, up: true }, 8)?.size).toBe(8)
  })

  // A hairline column on a long game, or one too short to hold the glyph, gets nothing
  // rather than a smudge spilling over its neighbours.
  it('leaves out the sign where the column cannot hold it', () => {
    expect(mateTip({ x: 0, top: 0, bottom: 80, width: 2, up: true }, 8)).toBeNull()
    expect(mateTip({ x: 0, top: 0, bottom: 6, width: 6, up: true }, 8)).toBeNull()
  })
})

describe('EVAL_SCALE', () => {
  // The readout says pawns, so the scale does, with the design's minus sign.
  it('labels the lines in pawns, top to bottom', () => {
    expect(EVAL_SCALE.map((line) => line.label)).toEqual(['+3', '0', '−3'])
  })

  // Not the quarter lines: each sits where the app's own curve puts that score.
  it('places each line at the win percentage of its score', () => {
    expect(EVAL_SCALE.map((line) => line.value)).toEqual([
      winPercent({ cp: EVAL_SCALE_CP }),
      50,
      winPercent({ cp: -EVAL_SCALE_CP }),
    ])
    expect(EVAL_SCALE[0].value).not.toBe(75)
  })
})

describe('moveTimes', () => {
  // A 3+2 game: the reading after each ply is what the source stored. A think is the
  // mover's previous reading, plus the increment they were given, less this one.
  const clocked: MoveRow[] = [
    { ply: 0, san: 'e4', clock: 180 },
    { ply: 1, san: 'e5', clock: 180 },
    { ply: 2, san: 'Nf3', clock: 170, classification: 'best' },
    { ply: 3, san: 'Nc6', clock: 150, classification: 'blunder' },
    { ply: 4, san: 'Bb5', clock: 171 },
  ]
  const game = { initial_clock: 180, increment: 2 }

  it('reads a think as the previous reading plus the increment, less this one', () => {
    const points = moveTimes(clocked, game)
    expect(points.map((p) => [p.ply, p.seconds])).toEqual([
      [0, 0],
      [1, 0],
      [2, 12],
      [3, 32],
      [4, 1],
    ])
  })

  it('starts each side from the initial clock without the increment', () => {
    // The clock does not run on the first move, and every site reports it at the initial
    // time; with the increment added a think of two seconds would appear on a move nobody
    // timed.
    const points = moveTimes(
      [
        { ply: 0, san: 'e4', clock: 175 },
        { ply: 1, san: 'e5', clock: 180 },
      ],
      game,
    )
    expect(points.map((p) => p.seconds)).toEqual([5, 0])
  })

  it('carries the move, its verdict, and the clock as it read when the move was played', () => {
    const [first, , , blunder] = moveTimes(clocked, game)
    expect(blunder).toMatchObject({
      ply: 3,
      san: 'Nc6',
      classification: 'blunder',
      // The move table's number for the same move.
      remaining: 150,
      timed: true,
    })
    // An unflagged class is not a mark.
    expect(moveTimes(clocked, game)[2]?.classification).toBeNull()
    // The first move of each side is played before the clock starts: not a think.
    expect(first).toMatchObject({ ply: 0, timed: false })
  })

  it('skips a ply without a reading rather than drawing it as zero', () => {
    const points = moveTimes(
      [
        { ply: 0, san: 'e4', clock: 180 },
        { ply: 1, san: 'e5', clock: 180 },
        { ply: 2, san: 'Nf3' },
        { ply: 3, san: 'Nc6', clock: 160 },
        // No reading two plies back to count from, so nothing to draw here either.
        { ply: 4, san: 'Bb5', clock: 170 },
      ],
      game,
    )
    expect(points.map((p) => p.ply)).toEqual([0, 1, 3])
  })

  it('never draws a negative think', () => {
    // A reconnect that handed the clock back: the source's readings go up.
    const points = moveTimes(
      [
        { ply: 0, san: 'e4', clock: 180 },
        { ply: 1, san: 'e5', clock: 180 },
        { ply: 2, san: 'Nf3', clock: 200 },
      ],
      game,
    )
    expect(points[2]?.seconds).toBe(0)
  })

  it('is empty for a game with no clocks, or no initial time to count the first move from', () => {
    expect(moveTimes([{ ply: 0, san: 'e4' }, { ply: 1, san: 'e5' }], game)).toEqual([])
    // Without the initial time the first two plies have nothing to count from; the third
    // does, from the reading two plies back.
    const points = moveTimes(clocked, { increment: 2 })
    expect(points.map((p) => p.ply)).toEqual([2, 3, 4])
  })
})

describe('moveTimeSummary', () => {
  const points = moveTimes(
    [
      { ply: 0, san: 'e4', clock: 180 },
      { ply: 1, san: 'e5', clock: 180 },
      { ply: 2, san: 'Nf3', clock: 170 },
      { ply: 3, san: 'Nc6', clock: 150 },
      { ply: 4, san: 'Bb5', clock: 141 },
    ],
    { initial_clock: 180, increment: 2 },
  )

  it('averages one side’s timed moves, names its longest think and what it had left', () => {
    // The untimed first move is not averaged in: a zero that was never a think would
    // drag every short game's average down.
    expect(moveTimeSummary(points, 'white')).toEqual({
      average: (12 + 31) / 2,
      longest: { seconds: 31, ply: 4 },
      remaining: 141,
    })
    expect(moveTimeSummary(points, 'black')).toEqual({
      average: 32,
      longest: { seconds: 32, ply: 3 },
      remaining: 150,
    })
  })

  it('has no average and no longest for a side whose only move was the untimed first', () => {
    expect(moveTimeSummary(points.slice(0, 2), 'white')).toMatchObject({
      average: null,
      longest: null,
    })
  })

  it('is null for a side that made no move', () => {
    expect(moveTimeSummary([], 'white')).toBeNull()
  })

  it('leaves a flagged side with nothing, not its last reading', () => {
    expect(moveTimeSummary(points, 'black', 'black')?.remaining).toBe(0)
    expect(moveTimeSummary(points, 'white', 'black')?.remaining).toBe(141)
  })
})

describe('flaggedSide', () => {
  it('reads the loser off the result, in every source’s spelling', () => {
    expect(flaggedSide({ termination: 'outoftime', result: '1-0' })).toBe('black')
    expect(flaggedSide({ termination: 'Time forfeit', result: '0-1' })).toBe('white')
    expect(flaggedSide({ termination: 'phib won on time', result: '1-0' })).toBe('black')
    expect(flaggedSide({ termination: 'White forfeits on time', result: '0-1' })).toBe('white')
  })

  it('is nobody for any other ending, or a draw on the clock', () => {
    expect(flaggedSide({ termination: 'Normal', result: '1-0' })).toBeNull()
    expect(flaggedSide({ termination: null, result: '0-1' })).toBeNull()
    expect(flaggedSide({ termination: 'outoftime', result: '1/2-1/2' })).toBeNull()
  })
})

describe('thinkHeight', () => {
  it('is zero at zero, grows fast for short thinks and slowly for long ones, and caps', () => {
    expect(thinkHeight(0)).toBe(0)
    const two = thinkHeight(2)
    const ten = thinkHeight(10)
    const sixty = thinkHeight(60)
    const cap = thinkHeight(120)
    expect(two).toBeGreaterThan(0)
    // A second between 2s and 10s buys more height than a second between 60s and 120s.
    expect((ten - two) / 8).toBeGreaterThan((cap - sixty) / 60)
    // Past two minutes every think is drawn at the cap.
    expect(thinkHeight(600)).toBe(cap)
    // Lichess's curve in centiseconds, at 120 s: ln(0.005·12000 + 3)² − ln(3)².
    expect(cap).toBeCloseTo(Math.log(63) ** 2 - Math.log(3) ** 2, 10)
  })
})

describe('formatSeconds / formatRemaining', () => {
  it('reads a think as seconds, then minutes, then hours, floored like the clock', () => {
    expect(formatSeconds(0)).toBe('0s')
    expect(formatSeconds(12.6)).toBe('12s')
    expect(formatSeconds(84)).toBe('1:24')
    expect(formatSeconds(3723)).toBe('1:02:03')
  })

  it('reads a clock the way the move table does', () => {
    expect(formatRemaining(19.6)).toBe('0:19')
    expect(formatRemaining(139)).toBe('2:19')
    expect(formatRemaining(3723)).toBe('1:02:03')
    expect(formatRemaining(-1)).toBe('')
    expect(formatRemaining(null)).toBe('')
  })
})
