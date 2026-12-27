/**
 * One move of a line, and the number in front of it: what every variation on the game screen
 * is spelled out of.
 *
 * Their own file because two surfaces print lines, the engine pane (`MaiaPanel`) and the
 * retry strip (`RetryBar`), and a move that is clicked in one has to look and behave like a
 * move that is clicked in the other.
 */
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'

import { usePlyNumbering } from '../plyNumbering'

/** `12.` for White; Black gets a number only where the line starts on it. */
export function PlyNumber({ ply, first }: { ply: number; first: boolean }) {
  const numbering = usePlyNumbering()
  const white = numbering.side(ply) === 'white'
  if (!white && !first) return null
  return (
    <span className="font-mono text-meta text-dim-2">
      {numbering.moveNumber(ply)}
      {white ? '.' : '…'}
    </span>
  )
}

/**
 * One move of a line. `ply` and `onHoverPly` are what make it a token a preview can point
 * at: the number beside it is punctuation between moves, so the ply has to be named on the
 * move itself. The rollout passes neither and is the plain move it always was.
 */
export function MoveButton({
  san,
  ply,
  className,
  onHoverPly,
  onPlay,
}: {
  san: string
  /** 1-based ply within its own line. */
  ply?: number
  className?: string
  /** The ply under the pointer, or null on leaving it for the row it sits in. */
  onHoverPly?: (at: number | null) => void
  onPlay?: () => void
}) {
  const notate = useNotation()
  const onMouseEnter = onHoverPly && ply !== undefined ? () => onHoverPly(ply) : undefined
  // Off a token and back into the row: the row's own state, not the row's `mouseleave`,
  // which only fires when the pointer leaves the row entirely.
  const onMouseLeave = onHoverPly ? () => onHoverPly(null) : undefined
  if (!onPlay) {
    return (
      <span
        data-ply={ply}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className={cn('font-mono text-data text-body', className)}
      >
        {notate(san)}
      </span>
    )
  }
  return (
    <button
      type="button"
      data-ply={ply}
      onClick={onPlay}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        'rounded-sm font-mono text-data text-body hover:text-ink hover:underline',
        className,
      )}
    >
      {notate(san)}
    </button>
  )
}
