/**
 * What a note written on the Board hangs on, and which one is there already.
 *
 * While the Board follows a stored game, a note is that game's, on its move or on a line kept
 * with it, exactly as in game review (`routes/game/notesModel`): the two pages write and read
 * the same note. Otherwise there is only the position. Either way a new one takes the Board
 * along (`keepsBoard`), so that it can be opened again from the note with every line on it.
 */
import { t } from '@lingui/core/macro'

import type {
  LineResponse,
  LiveNote,
  LiveState,
  LiveTreeMove,
  MoveRow,
  NoteResponse,
} from '@/lib/api/types'
import type { GameNote } from '@/routes/game/gameModel'
import {
  lineSymbolIndices,
  moveSymbolIndices,
  noteAtTarget,
  noteOrigin,
  noteTarget,
  type NoteRow,
  type NoteTarget,
} from '@/routes/game/notesModel'
import { isPrefix } from '@/routes/game/sessionVariations'

import { lineMoveLabel, moveNumber } from './live'

export function boardTarget(
  state: LiveState | undefined,
  fen: string,
  /** The followed game's moves, for the name of the one the board is on. */
  moves: readonly MoveRow[],
  notate: (san: string) => string,
): NoteTarget {
  const active = state?.active ? state : undefined
  const played = (active?.line_moves ?? []).slice(0, active?.line_cursor ?? 0)
  if (active?.game_id && typeof active.ply === 'number') {
    const left = active.moves
    return {
      ...noteTarget({
        gameId: active.game_id,
        moves,
        boardIndex: active.ply,
        fen,
        notate,
        branch:
          left.length > 0
            ? {
                base: active.ply,
                moves: left,
                sans: played.slice(-left.length).map((move) => move.san),
                cursor: left.length,
              }
            : null,
      }),
      keepsBoard: true,
    }
  }
  const last = played.at(-1)
  return {
    kind: 'position',
    gameId: null,
    ply: null,
    fen,
    line: null,
    label: last
      ? lineMoveLabel(active?.root_fen, played.length - 1, notate(last.san))
      : t`This position`,
    keepsBoard: true,
  }
}

/** The note the box is about to rewrite, or null where writing starts a new one. */
export function boardNote(input: {
  target: NoteTarget
  /** Of two on one position the one to take, the first that is there: picked in the list, or
   *  the note the Board was saved in or opened from. */
  prefer: readonly (number | null)[]
  /** The followed game's notes, and its kept lines. */
  notes: readonly GameNote[]
  lines: readonly LineResponse[]
  /** The notes on the position, newest first, whatever they were written on. */
  here: readonly NoteResponse[]
}): GameNote | null {
  const { target, prefer, notes, lines, here } = input
  if (target.kind === 'position') {
    // One written in a game is about that game's move, and is rewritten there.
    const free = here.filter((note) => !note.game_id && !note.line_id)
    const wanted = prefer.map((id) => free.find((note) => note.id === id)).find(Boolean)
    return (wanted ?? free[0] ?? null) as GameNote | null
  }
  const at = target.line
  const kept = at
    ? lines.find((line) => line.base_ply === at.base_ply && isPrefix(at.moves, line.moves))
    : undefined
  const found = (preferId: number | null) =>
    noteAtTarget({ target, notes, lines, lineId: kept?.id ?? null, preferId })
  return prefer.map(found).find((note, index) => note && note.id === prefer[index]) ?? found(null)
}

/** The signs on the followed game's moves and on its kept lines, by the move's id here. */
export function signsOnBoard(
  tree: readonly LiveTreeMove[],
  notes: readonly GameNote[],
  lines: readonly LineResponse[],
): Map<number, string[]> {
  const signs = new Map<number, string[]>()
  // The game's own moves are one line, in order.
  const given = tree.filter((move) => move.given)
  for (const [index, marks] of moveSymbolIndices(notes, lines)) {
    const move = given[index]
    if (move) signs.set(move.id, marks)
  }
  const byLine = lineSymbolIndices(lines)
  if (byLine.size === 0) return signs
  const played = new Map(tree.map((move) => [`${move.parent ?? 0}:${move.uci}`, move.id]))
  for (const line of lines) {
    const marks = byLine.get(line.id)
    if (!marks || line.base_ply > given.length) continue
    let parent = line.base_ply === 0 ? 0 : given[line.base_ply - 1]!.id
    for (const [index, uci] of line.moves.entries()) {
      const id = played.get(`${parent}:${uci}`)
      if (id === undefined) break
      const here = marks.get(index)
      if (here) signs.set(id, here)
      parent = id
    }
  }
  return signs
}

/** A row of the Notes tab, and the move it stands at (null: the start). */
export interface BoardNoteRow extends NoteRow {
  moveId: number | null
}

/**
 * The notes on the Board's moves as rows of game review's list. `entries` can be the answer
 * about the Board as it was a move ago, so one whose move is gone is left out.
 *
 * A note is from elsewhere where it is another game's, or the position's own while the Board
 * follows a game: the box writes about the game then, and leaves that one alone.
 */
export function boardNoteRows(
  entries: readonly LiveNote[],
  state: LiveState | undefined,
  notate: (san: string) => string,
): BoardNoteRow[] {
  const gameId = state?.game_id ?? null
  const byId = new Map((state?.tree ?? []).map((move) => [move.id, move]))
  const depths = new Map<number, number>()
  // A move comes after the one it follows, so that one's depth is known.
  for (const move of byId.values()) {
    depths.set(move.id, move.parent === null ? 1 : (depths.get(move.parent) ?? 0) + 1)
  }
  return entries.flatMap(({ move_id: moveId, note }) => {
    const move = moveId === null ? null : byId.get(moveId)
    if (move === undefined) return []
    const count = move ? depths.get(move.id)! : 0
    let context = t`start`
    if (move) {
      const { number, white } = moveNumber(state?.root_fen, count - 1)
      context = `${number}${white ? '.' : '…'}${notate(move.san)}`
    }
    const elsewhere =
      gameId === null ? typeof note.game_id === 'number' : note.scope === 'position'
    return {
      moveId,
      note: note as GameNote,
      anchor: { kind: 'mainline' as const, count },
      context,
      onLine: gameId !== null && move !== null && !move.given,
      ...noteOrigin(note as GameNote, elsewhere, notate),
    }
  })
}
