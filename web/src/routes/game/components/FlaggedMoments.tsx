import { Trans } from '@lingui/react/macro'

import { ClassificationBadge } from '@/components/badges/ClassificationBadge'
import { ROW, ROW_SELECTED } from '@/components/ui/row'
import type { MoveRow } from '@/lib/api/types'
import { isFlagged } from '@/lib/chess/classification'
import { formatWinLoss } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'

import { usePlyLabel } from '../plyNumbering'

/**
 * Every move the engine flagged, as a list: what it was, what it cost, and a tap to stand
 * on it.
 *
 * This is the eval curve's own marks written out. The curve above it says *that* the game
 * turned and roughly where; the list says which move it was and how much it gave away, and
 * a phone can hit a row where it cannot hit a 3-pixel dot on a plot. The two are one panel
 * — the curve is the shape of the game, this is its index.
 *
 * Not a filtered move list: this is one row per mistake, with the cost on it, and it does
 * not carry variations or notes. The move list is for reading the game; this is for
 * choosing which mistake to look at next. The desktop has no copy of it — the glyph badges
 * in the move list and the marks on the plot beside it already point at the same moves.
 */
export function FlaggedMoments({
  moves,
  cursor,
  onSelect,
  className,
}: {
  moves: readonly MoveRow[]
  /** The ply last played; `-1` for the starting position. Lights the row standing at it. */
  cursor: number
  /** The flagged move's ply, which is the cursor that stands on it. */
  onSelect: (cursor: number) => void
  className?: string
}) {
  const notate = useNotation()
  const plyLabel = usePlyLabel()
  const flagged = moves.filter((move) => isFlagged(move.classification))

  if (flagged.length === 0) {
    return (
      <div className={cn('flex items-start justify-center px-3 py-6', className)}>
        <p className="text-center text-data text-dim">
          <Trans>Nothing flagged in this game.</Trans>
        </p>
      </div>
    )
  }

  return (
    <div data-testid="flagged-moments" className={cn('flex flex-col', className)}>
      {flagged.map((move) => {
        // The same landing as ↑, ↓ and the buttons under the board: on the move itself.
        const selected = cursor === move.ply
        return (
          <button
            key={move.ply}
            type="button"
            onClick={() => onSelect(move.ply)}
            // The app's row grammar (`ui/row.ts`): hover `raised`, selected the blue fill with
            // the accent bar down its left edge, the same as a selected game in the table,
            // focus the ring pulled inside. The ply number is metadata, so it rises to
            // `soft` on the blue, where `dim` would fall below AA.
            className={cn(
              ROW,
              'flex items-center gap-2 border-b border-hairline px-3 py-2 text-left last:border-b-0',
              selected && ROW_SELECTED,
            )}
          >
            <span
              className={cn(
                'w-9 flex-none font-mono text-label',
                selected ? 'text-soft' : 'text-dim',
              )}
            >
              {plyLabel(move.ply)}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-lead text-ink">
              {move.san ? notate(move.san) : null}
            </span>
            {/*
              What it cost, which is the number that orders these by how much they matter.
              The engine's own move is deliberately not here: it is two more columns on a
              375px row, and it is the first thing the board draws once the row is tapped.
            */}
            <span className="flex-none font-mono text-label text-blunder">
              {formatWinLoss(move.win_loss)}
            </span>
            <ClassificationBadge classification={move.classification} size="sm" />
          </button>
        )
      })}
    </div>
  )
}
