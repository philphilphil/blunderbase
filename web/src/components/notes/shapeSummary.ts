import { plural } from '@lingui/core/macro'

import type { NoteShape } from '@/lib/api/types'

/**
 * What was drawn with a note, in words: "2 arrows, 1 circle", or null where nothing was.
 *
 * Where a note is listed its board is not beside it, so a note that is only a drawing would
 * be an empty line without this. A count rather than the squares: which ones is what the
 * board shows on arrival, and "e2–e4, d1" reads as moves.
 */
export function shapeSummary(shapes: readonly NoteShape[] | null | undefined): string | null {
  if (!shapes || shapes.length === 0) return null
  const arrows = shapes.filter((shape) => shape.dest !== null).length
  const circles = shapes.length - arrows
  const parts: string[] = []
  if (arrows > 0) parts.push(plural(arrows, { one: '# arrow', other: '# arrows' }))
  if (circles > 0) parts.push(plural(circles, { one: '# circle', other: '# circles' }))
  return parts.join(', ')
}
