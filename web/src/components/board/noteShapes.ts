/**
 * A note's drawing as the board takes it, and back: the one place that knows both shapes, so
 * the board it is drawn on and the small one it is shown on cannot disagree.
 */
import type { DrawShape } from '@lichess-org/chessground/draw'
import type { Key } from '@lichess-org/chessground/types'

import type { NoteShape } from '@/lib/api/types'

const NOTE_BRUSHES: readonly string[] = ['green', 'red', 'blue', 'yellow'] satisfies NoteShape['brush'][]

function isNoteBrush(brush: string | undefined): brush is NoteShape['brush'] {
  return brush !== undefined && NOTE_BRUSHES.includes(brush)
}

/** Nothing kept, as one array: a new one each time would set the board again every render. */
export const NO_DRAWINGS: DrawShape[] = []

export function toDrawShapes(shapes: readonly NoteShape[] | undefined): DrawShape[] {
  if (!shapes || shapes.length === 0) return NO_DRAWINGS
  return shapes.map(({ orig, dest, brush }) =>
    dest === null
      ? { orig: orig as Key, brush }
      : { orig: orig as Key, dest: dest as Key, brush },
  )
}

/** What a note can hold of a board's shapes: the four colours a reader draws in. */
export function toNoteShapes(shapes: readonly DrawShape[]): NoteShape[] {
  return shapes.flatMap(({ orig, dest, brush }) =>
    isNoteBrush(brush) ? [{ orig, dest: dest ?? null, brush }] : [],
  )
}
