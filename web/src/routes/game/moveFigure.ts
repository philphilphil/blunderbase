/**
 * What stands beside each move in the move table: the clock it was played on, or the
 * evaluation after it.
 *
 * One or the other and never both, because the cell has room for one number and a table with two
 * columns of them is a table nobody reads. The clock is the default, as it always was. It is a
 * way of reading and not a fact about a game, so it holds for the next one (`viewPreference`).
 */
import { viewPreference } from '@/lib/ui/viewPreference'

export const MOVE_FIGURES = ['clock', 'eval'] as const
export type MoveFigure = (typeof MOVE_FIGURES)[number]

export const moveFigure = viewPreference<MoveFigure>(
  'blunderbase.moveFigure',
  MOVE_FIGURES,
  'clock',
)
