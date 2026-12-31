import { useCallback, useEffect, useMemo, useState } from 'react'

import { useGame, useGameLines, useLiveNotes, usePositionKnowledge } from '@/lib/api/queries'
import type { LiveState } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { toggleSymbol } from '@/lib/chess/noteSymbols'
import type { GameNote } from '@/routes/game/gameModel'
import { targetPlace, withLineNotes } from '@/routes/game/notesModel'
import type { NotePatch } from '@/routes/game/noteWriter'
import { useNoteWriter } from '@/routes/game/useNoteWriter'
import { useSymbolKeeping } from '@/routes/game/useSymbolKeeping'

import { boardNote, boardNoteRows, boardTarget, signsOnBoard } from './boardNotes'

/**
 * The note on what the Board shows, and writing it: what game review does for its game
 * (`GamePage`), out of the same parts, for a board that may follow a game or none.
 *
 * `ready` is false until the server has said which note is there. Written before that, the
 * words would become a second one beside it.
 */
export function useBoardNotes(state: LiveState | undefined, fen: string) {
  const notate = useNotation()
  const gameId = state?.active ? (state.game_id ?? null) : null
  const game = useGame(gameId ?? 0, {}, { enabled: gameId !== null })
  const gameLines = useGameLines(gameId ?? 0, { enabled: gameId !== null })
  const knowledge = usePositionKnowledge(fen)

  const moves = game.data?.moves
  const target = useMemo(
    () => boardTarget(state, fen, moves ?? [], notate),
    [fen, moves, notate, state],
  )
  const lines = useMemo(() => gameLines.data ?? [], [gameLines.data])
  const notes = useMemo(
    () => withLineNotes((game.data?.notes ?? []) as GameNote[], lines),
    [game.data, lines],
  )
  const free = target.kind === 'position'
  const here = knowledge.isPlaceholderData ? undefined : knowledge.data?.notes
  const own = state?.note_id ?? null
  /** The note picked in the list, for a position that has more than one. */
  const [picked, pick] = useState<number | null>(null)
  const note = useMemo(
    () => boardNote({ target, prefer: [picked, own], notes, lines, here: here ?? [] }),
    [here, lines, notes, own, picked, target],
  )
  const ready = free ? here !== undefined : game.isSuccess && gameLines.isSuccess

  const { writer, boxPlace } = useNoteWriter()
  const symbols = useSymbolKeeping()
  const place = targetPlace(target)
  const content = writer.view(target, note)
  const write = useCallback(
    (patch: NotePatch) => {
      writer.write(target, note, patch)
    },
    [note, target, writer],
  )
  const clear = useCallback(() => writer.clear(target, note), [note, target, writer])
  const { whenKnown } = symbols
  const toggleMark = useCallback(
    (sign: string) =>
      whenKnown(() => write((current) => ({ symbols: toggleSymbol(current.symbols, sign) }))),
    [whenKnown, write],
  )

  // What was written stands in for the server's answer until that has been read again. Only
  // for this place: the answers about the other positions are not on the page to be read.
  const reading = free ? knowledge.isFetching : game.isFetching || gameLines.isFetching
  useEffect(() => {
    if (ready && !reading) writer.caughtUp(place)
  }, [place, reading, ready, writer])

  const tree = state?.active ? state.tree : undefined
  const signs = useMemo(
    () => (gameId === null ? undefined : signsOnBoard(tree ?? [], notes, lines)),
    [gameId, lines, notes, tree],
  )

  // The moves are the question the list answers, so another move is another question.
  const board = [state?.active, gameId, state?.root_fen, ...(tree ?? []).map((move) => `${move.id}${move.uci}`)]
  const listed = useLiveNotes(board.join(' '))
  const rows = useMemo(
    () => boardNoteRows(listed.data ?? [], state?.active ? state : undefined, notate),
    [listed.data, notate, state],
  )

  return {
    target,
    place,
    note,
    content,
    ready,
    write,
    clear,
    toggleMark,
    signs,
    symbols,
    boxPlace,
    /** Every note on the Board's moves, for the Notes tab. */
    rows: listed.data ? rows : undefined,
    pick,
  }
}
