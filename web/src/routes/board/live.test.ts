import { describe, expect, it } from 'vitest'

import type { GameSummary, LiveState } from '@/lib/api/types'

import {
  START_FEN,
  boardArrows,
  boardFen,
  boardSquares,
  describeSession,
  destsFor,
  fenAfter,
  isPromotion,
  isVariation,
  lineMoveLabel,
  onAir,
  orientationFor,
  plyLabel,
} from './live'

const FRENCH = 'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'

const idle: LiveState = {
  active: false,
  moves: [],
  arrows: [],
  squares: [],
  viewer_count: 0,
}

function session(overrides: Partial<LiveState> = {}): LiveState {
  return {
    ...idle,
    active: true,
    game_id: 7,
    ply: 24,
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn: 'white',
    last_move: 'e2e4',
    updated_at: '2026-08-26T00:50:19Z',
    ...overrides,
  }
}

const game: GameSummary = {
  id: 7,
  source: 'lichess',
  color: 'black',
  white: 'kn1ghtmare',
  black: 'phib',
}

describe('board marks', () => {
  it('passes the coach’s brushes through — they are chessground’s own names', () => {
    const state = session({
      arrows: [
        { from: 'e2', to: 'e4', color: 'blue' },
        { from: 'd7', to: 'd5', color: 'red' },
      ],
      squares: [{ square: 'f7', color: 'yellow' }],
    })
    expect(boardArrows(state)).toEqual([
      { from: 'e2', to: 'e4', color: 'blue' },
      { from: 'd7', to: 'd5', color: 'red' },
    ])
    expect(boardSquares(state)).toEqual([{ square: 'f7', color: 'yellow' }])
  })

  it('falls back to a brush that exists when a colour is unknown or missing', () => {
    const state = session({
      arrows: [{ from: 'e2', to: 'e4', color: 'chartreuse' }],
      squares: [{ square: 'f7', color: '' }],
    })
    expect(boardArrows(state)[0]!.color).toBe('green')
    expect(boardSquares(state)[0]!.color).toBe('yellow')
  })

  it('has nothing to draw with no session', () => {
    expect(boardArrows(undefined)).toEqual([])
    expect(boardSquares(idle)).toEqual([])
  })
})

describe('orientationFor', () => {
  it('faces the board the way the owner played it', () => {
    expect(orientationFor(game, false)).toBe('black')
    expect(orientationFor({ ...game, color: 'white' }, false)).toBe('white')
  })

  it('defaults to White for an ad-hoc position', () => {
    expect(orientationFor(undefined, false)).toBe('white')
  })

  it('honours the flip over both', () => {
    expect(orientationFor(game, true)).toBe('white')
    expect(orientationFor(undefined, true)).toBe('black')
  })
})

describe('isVariation', () => {
  it('is a variation once a move is played past the stored line', () => {
    expect(isVariation(session())).toBe(false)
    expect(isVariation(session({ moves: ['e2e4'] }))).toBe(true)
  })

  it('is never a variation without a game to depart from', () => {
    expect(isVariation(session({ game_id: null, moves: ['e2e4'] }))).toBe(false)
  })
})

describe('describeSession', () => {
  it('names the players and the ply', () => {
    expect(describeSession(session(), game)).toBe('kn1ghtmare — phib · ply 24')
  })

  it('says how far the board has left the game', () => {
    expect(describeSession(session({ moves: ['e2e4', 'e7e5'] }), game)).toBe(
      'kn1ghtmare — phib · ply 24 + 2 played',
    )
  })

  it('falls back to the game id before the game has loaded', () => {
    expect(describeSession(session(), undefined)).toBe('game 7 · ply 24')
  })

  it('describes an ad-hoc position and an empty board', () => {
    expect(
      describeSession(session({ game_id: null, ply: null, root_fen: FRENCH }), undefined),
    ).toBe('Ad-hoc position')
    expect(describeSession(idle, undefined)).toBe('Starting position')
    expect(describeSession(undefined, undefined)).toBe('Starting position')
  })

  it('says the owner is playing from the starting position', () => {
    const played = session({ game_id: null, ply: null, root_fen: START_FEN, moves: ['e2e4'] })
    expect(describeSession(played, undefined)).toBe('Starting position + 1 played')
  })

  it('describes a pasted PGN by its ply', () => {
    expect(describeSession(session({ game_id: null, ply: 4 }), undefined)).toBe(
      'Pasted PGN · ply 4',
    )
    expect(describeSession(session({ game_id: null, ply: 4, moves: ['g1f3'] }), undefined)).toBe(
      'Pasted PGN · ply 4 + 1 played',
    )
  })
})

describe('boardFen', () => {
  it('is the initial position until something is on the board', () => {
    expect(boardFen(undefined)).toBe(START_FEN)
    expect(boardFen(idle)).toBe(START_FEN)
    expect(boardFen(session({ fen: FRENCH }))).toBe(FRENCH)
  })
})

describe('onAir', () => {
  it('is the assistant driving, not anything on the board', () => {
    expect(onAir(idle)).toBe(false)
    expect(onAir(session({ driver: 'assistant' }))).toBe(true)
    expect(onAir(session({ driver: 'owner' }))).toBe(false)
  })
})

describe('destsFor and isPromotion', () => {
  it('knows where the pieces may go, so a drag is accepted at all', () => {
    expect(destsFor(START_FEN).get('e2')).toEqual(['e3', 'e4'])
    expect(destsFor('not a fen').size).toBe(0)
  })

  it('asks for a piece only when a pawn reaches the last rank', () => {
    const seventh = '8/4P1k1/8/8/8/8/3p4/K7 w - - 0 1'
    expect(isPromotion(seventh, 'e7', 'e8')).toBe(true)
    expect(isPromotion(seventh, 'd2', 'd1')).toBe(true)
    expect(isPromotion(seventh, 'a1', 'a2')).toBe(false)
    expect(isPromotion(START_FEN, 'e2', 'e4')).toBe(false)
  })
})

describe('fenAfter', () => {
  it('is the position a dragged move leaves, for the board to hold until the server answers', () => {
    expect(fenAfter(START_FEN, 'e2e4')).toMatch(
      /^rnbqkbnr\/pppppppp\/8\/8\/4P3\/8\/PPPP1PPP\/RNBQKBNR b KQkq /,
    )
  })

  it('castles from the king move the board reports, and promotes to the piece named', () => {
    const castle = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'
    expect(fenAfter(castle, 'e1g1')).toMatch(/^r3k2r\/8\/8\/8\/8\/8\/8\/R4RK1 b kq /)
    expect(fenAfter('8/4P1k1/8/8/8/8/8/K7 w - - 0 1', 'e7e8n')).toMatch(/^4N3\/6k1\//)
  })

  it('has no answer for a move that cannot be played', () => {
    expect(fenAfter(START_FEN, 'e2e5')).toBeNull()
    expect(fenAfter('not a fen', 'e2e4')).toBeNull()
  })
})

describe('lineMoveLabel', () => {
  it('numbers from the start of the game', () => {
    expect(lineMoveLabel(START_FEN, 0, 'e4')).toBe('1. e4')
    expect(lineMoveLabel(START_FEN, 1, 'e6')).toBe('1… e6')
    expect(lineMoveLabel(null, 2, 'd4')).toBe('2. d4')
  })

  it('numbers from wherever a pasted FEN starts', () => {
    const blackOn30 = '8/8/8/8/8/8/k7/K7 b - - 0 30'
    expect(lineMoveLabel(blackOn30, 0, 'Kb3')).toBe('30… Kb3')
    expect(lineMoveLabel(blackOn30, 1, 'Kb1')).toBe('31. Kb1')
  })

  it('leaves the number off a reply that follows its move', () => {
    expect(lineMoveLabel(START_FEN, 1, 'e6', true)).toBe('e6')
    expect(lineMoveLabel(START_FEN, 2, 'd4', true)).toBe('2. d4')
  })
})

describe('plyLabel', () => {
  it('numbers a ply the way the move list does', () => {
    expect(plyLabel(0)).toBe('1.')
    expect(plyLabel(1)).toBe('1…')
    expect(plyLabel(24)).toBe('13.')
  })
})
