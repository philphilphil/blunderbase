/**
 * Which piece a pawn on the last rank becomes.
 *
 * The other boards in the app make a dragged pawn a queen and leave an underpromotion to a
 * typed move; this one is an analysis board with nowhere to type, and the position where a
 * knight is the only move is exactly the one someone sets up to look at. So it asks: four
 * cells over the board, queen first because it is nearly always the answer, and Escape or
 * Cancel to put the pawn back.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'

import { Button } from '@/components/ui/button'
import { ButtonGroup, ButtonGroupItem } from '@/components/ui/button-group'

export type PromotionPiece = 'q' | 'r' | 'b' | 'n'

export function PromotionChooser({
  color,
  onChoose,
  onCancel,
}: {
  /** The side promoting, so the glyphs are its pieces. */
  color: 'white' | 'black'
  onChoose: (piece: PromotionPiece) => void
  onCancel: () => void
}) {
  const { t } = useLingui()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  const pieces: { piece: PromotionPiece; label: string; glyph: string }[] = [
    { piece: 'q', label: t`Queen`, glyph: color === 'white' ? '♕' : '♛' },
    { piece: 'r', label: t`Rook`, glyph: color === 'white' ? '♖' : '♜' },
    { piece: 'b', label: t`Bishop`, glyph: color === 'white' ? '♗' : '♝' },
    { piece: 'n', label: t`Knight`, glyph: color === 'white' ? '♘' : '♞' },
  ]

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-panel/60">
      <div className="flex flex-col items-center gap-2.5 rounded-xl border border-edge bg-elevated px-4 py-3.5 shadow-[0_1.125rem_2.5rem_-1.125rem_var(--bb-shadow)]">
        <span className="text-label font-medium text-dim">
          <Trans>Promote to</Trans>
        </span>
        <ButtonGroup label={t`Promote to`}>
          {pieces.map(({ piece, label, glyph }) => (
            <ButtonGroupItem
              key={piece}
              aria-label={label}
              title={label}
              autoFocus={piece === 'q'}
              className="min-w-10 text-lead"
              onClick={() => onChoose(piece)}
            >
              <span aria-hidden>{glyph}</span>
            </ButtonGroupItem>
          ))}
        </ButtonGroup>
        <Button size="sm" variant="secondary" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </div>
  )
}
