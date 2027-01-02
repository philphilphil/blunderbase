/**
 * A board at thumbnail size: no coordinates, no animation, nothing to click.
 *
 * The notes screen prints one of these per note so a note about a position reads as a
 * position rather than as a FEN, and a dozen of them share a row. It is deliberately the
 * same chessground as the big board (`./Board`) rather than a second renderer — the pieces,
 * the theme and the last-move highlight then cannot drift apart — with only the chrome the
 * full-size board carries taken off.
 *
 * Two of them are about scrolling. Chessground gives every piece a graphics layer, ready to be
 * moved, and the notes screen has up to 120 boards: 2,700 layers, which a phone could not
 * scroll smoothly. Nothing moves here, so the pieces have none (`bb-still`), and a board out of
 * sight is not drawn at all (`content-visibility`). `aspect-square` is what keeps its place
 * then, so the page is as tall as before and nothing jumps.
 */
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'

import type { NoteShape } from '@/lib/api/types'
import { cn } from '@/lib/utils'

import { Board, type BoardOrientation } from './Board'
import { toDrawShapes } from './noteShapes'

export interface MiniBoardProps {
  fen: string
  orientation?: BoardOrientation
  /** `"e2e4"` or `["e2", "e4"]` — highlighted the way the big board highlights it. */
  lastMove?: string | [string, string] | null
  /** The arrows and circles of the note this board stands for. */
  drawings?: readonly NoteShape[]
  /** Any CSS width. The board is square, so this is its size. */
  size?: string
  /** Read out to a screen reader, which cannot see a board at all. */
  label?: string
  className?: string
}

export function MiniBoard({
  fen,
  orientation = 'white',
  lastMove = null,
  drawings,
  size = '6.75rem',
  label,
  className,
}: MiniBoardProps) {
  const { t } = useLingui()
  const shapes = useMemo(() => toDrawShapes(drawings), [drawings])
  return (
    <div
      style={{ width: size }}
      role="img"
      aria-label={label ?? t`Chess position`}
      className={cn(
        'bb-still aspect-square flex-none overflow-hidden rounded-md border border-line [content-visibility:auto]',
        className,
      )}
    >
      <Board
        fen={fen}
        orientation={orientation}
        lastMove={lastMove}
        shapes={shapes}
        viewOnly
        coordinates={false}
        animation={false}
      />
    </div>
  )
}
