import { describe, expect, it } from 'vitest'

import type { LineResponse, LiveState, LiveTreeMove, NoteResponse } from '@/lib/api/types'
import type { GameNote } from '@/routes/game/gameModel'
import { targetHasMove, targetPlace } from '@/routes/game/notesModel'

import { boardNote, boardNoteRows, boardTarget, signsOnBoard } from './boardNotes'

const FEN = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2'
const same = (san: string) => san

function live(over: Partial<LiveState>): LiveState {
  return {
    active: true,
    moves: [],
    line_moves: [
      { uci: 'e2e4', san: 'e4' },
      { uci: 'c7c5', san: 'c5' },
    ],
    line_cursor: 2,
    arrows: [],
    squares: [],
    viewer_count: 1,
    ...over,
  }
}

function note(over: Partial<NoteResponse>): NoteResponse {
  const at = '2026-12-31T09:00:00Z'
  return { id: 1, text: 'x', tags: [], created_at: at, updated_at: at, ...over }
}

function line(over: Partial<LineResponse>): LineResponse {
  return { id: 3, game_id: 7, base_ply: 1, moves: ['c7c5'], sans: ['c5'], notes: [], ...over } as LineResponse
}

const move = (id: number, parent: number | null, uci: string, given = false): LiveTreeMove => ({
  id,
  parent,
  uci,
  san: uci,
  given,
})

describe('what a note on the Board hangs on', () => {
  it('is the position alone without a game, and there is no move for a sign', () => {
    const target = boardTarget(live({}), FEN, [], same)
    expect(target).toMatchObject({ kind: 'position', gameId: null, label: '1… c5', keepsBoard: true })
    expect(targetHasMove(target)).toBe(false)
    // The counters differ by the way the position was reached; the note does not.
    const later = boardTarget(live({}), FEN.replace('0 2', '4 9'), [], same)
    expect(targetPlace(later)).toBe(targetPlace(target))
  })

  it('is the move of the game the Board follows', () => {
    const target = boardTarget(live({ game_id: 7, ply: 2 }), FEN, [], same)
    expect(target).toMatchObject({ kind: 'mainline', gameId: 7, ply: 2, line: null, keepsBoard: true })
  })

  it('is a line of that game once the Board has left it', () => {
    const target = boardTarget(live({ game_id: 7, ply: 1, moves: ['c7c5'] }), FEN, [], same)
    expect(target).toMatchObject({
      kind: 'line',
      ply: 2,
      line: { game_id: 7, base_ply: 1, moves: ['c7c5'] },
    })
    expect(target.label).toContain('c5')
  })
})

describe('the note that is there already', () => {
  const free = boardTarget(live({}), FEN, [], same)
  const find = (here: NoteResponse[], own: number | null = null) =>
    boardNote({ target: free, prefer: [own], notes: [], lines: [], here })?.id ?? null

  it('is the newest on the position, or the one the Board was opened from', () => {
    const here = [note({ id: 9 }), note({ id: 4 })]
    expect(find(here)).toBe(9)
    expect(find(here, 4)).toBe(4)
    // One that is not here does not stand in the way.
    expect(find(here, 77)).toBe(9)
  })

  it('is never one that was written in a game', () => {
    expect(find([note({ id: 9, game_id: 7, ply: 2 })])).toBeNull()
  })

  it('is found on a kept line that goes on past the board', () => {
    const target = boardTarget(live({ game_id: 7, ply: 1, moves: ['c7c5'] }), FEN, [], same)
    const kept = line({ moves: ['c7c5', 'g1f3'] })
    const written = note({ id: 5, game_id: 7, line_id: 3, ply: 2, line: kept }) as GameNote
    const found = boardNote({ target, prefer: [], notes: [written], lines: [kept], here: [] })
    expect(found?.id).toBe(5)
  })
})

describe('the list in the Notes tab', () => {
  const tree = [move(11, null, 'e4', true), move(12, 11, 'e5', true), move(13, 11, 'c5')]
  const entries = [
    { move_id: null, note: note({ id: 1, scope: 'position' }) },
    { move_id: 12, note: note({ id: 2, game_id: 7, ply: 2, scope: 'game' }) },
    { move_id: 13, note: note({ id: 3, scope: 'position' }) },
    // The Board has been changed since this was asked.
    { move_id: 99, note: note({ id: 4, scope: 'position' }) },
  ]

  it('names the move of each note, and leaves out one whose move is gone', () => {
    const rows = boardNoteRows(entries, live({ tree }), same)
    expect(rows.map((row) => [row.context, row.moveId])).toEqual([
      ['start', null],
      ['1…e5', 12],
      ['1…c5', 13],
    ])
    // Without a game the free notes are the Board's own, and a game's is from there.
    expect(rows.map((row) => row.elsewhere)).toEqual([false, true, false])
  })

  it('has the notes of its game as its own', () => {
    const rows = boardNoteRows(entries, live({ tree, game_id: 7, ply: 2 }), same)
    expect(rows.map((row) => row.elsewhere)).toEqual([true, false, true])
    expect(rows.map((row) => row.onLine)).toEqual([false, false, true])
  })
})

describe('signs in the move table', () => {
  it('stand on the game’s moves and on its kept lines', () => {
    const tree = [
      move(11, null, 'e2e4', true),
      move(12, 11, 'e7e5', true),
      move(13, 11, 'c7c5'),
      move(14, 13, 'g1f3'),
    ]
    const onGame = note({ id: 1, game_id: 7, ply: 2, symbols: ['?'] }) as GameNote
    const kept = line({
      moves: ['c7c5', 'g1f3'],
      notes: [note({ id: 2, line_id: 3, ply: 3, symbols: ['!'] })],
    })
    expect([...signsOnBoard(tree, [onGame], [kept])]).toEqual([
      [12, ['?']],
      [14, ['!']],
    ])
  })
})
