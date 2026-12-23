/**
 * How a costly move is drawn and written, wherever one is listed: the Dashboard's worst
 * moments and the blunders behind a row of Stats. The board is the position before the move,
 * its two squares ringed, the engine's move an arrow.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { BoardArrow, BoardSquare } from '@/components/board/Board'
import type { MomentResponse } from '@/lib/api/types'

import type { Notate } from './notation'

/** The side to move in a FEN is the side that played the blunder. */
export function moverOf(fen: string | null | undefined): 'white' | 'black' {
  return fen?.split(' ')[1] === 'b' ? 'black' : 'white'
}

const SQUARE = /^[a-h][1-8]$/

export function squaresOf(uci: string | null | undefined): BoardSquare[] {
  if (!uci || uci.length < 4) return []
  const from = uci.slice(0, 2)
  const to = uci.slice(2, 4)
  if (!SQUARE.test(from) || !SQUARE.test(to)) return []
  return [
    { square: from, className: 'bb-blunder' },
    { square: to, className: 'bb-blunder' },
  ]
}

export function arrowsOf(uci: string | null | undefined): BoardArrow[] {
  if (!uci || uci.length < 4) return []
  return [{ from: uci.slice(0, 2), to: uci.slice(2, 4), color: 'accent' }]
}

/** `96` + `49` -> `49…`, the way the design labels the move. */
export function moveLabel(moment: MomentResponse, notate: Notate): string {
  const number = moment.move_number ?? Math.floor(moment.ply / 2) + 1
  // Whose move it was is the position's to say: a game set up with Black to move has Black
  // on the even plies. Parity only where there is no position.
  const white = moment.fen ? moverOf(moment.fen) === 'white' : moment.ply % 2 === 0
  return `${number}${white ? '.' : '…'}${moment.san ? notate(moment.san) : ''}`
}

/**
 * The backend's `phase_of`, in words. The same messages as the stats page's phase card, so
 * a translator sees each phase once.
 */
const PHASE_LABELS: Record<string, MessageDescriptor> = {
  opening: msg`Opening`,
  middlegame: msg`Middlegame`,
  endgame: msg`Endgame`,
}

export function phaseLabel(phase: string | null | undefined, i18n: I18n): string | null {
  if (!phase) return null
  const label = PHASE_LABELS[phase]
  return label ? i18n._(label) : phase
}
