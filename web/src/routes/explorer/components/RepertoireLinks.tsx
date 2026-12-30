/**
 * Where the Explorer meets the Repertoire: what was played, marked with what was meant.
 *
 * The two screens are walked the same way and answer opposite questions, so the useful
 * thing between them is not a merged view but a door at the same position. Three pieces:
 *
 * - `RepertoireMark`, in the gutter of a row of either move table (the row is `relative`)
 *   whose move the repertoire holds here.
 *   It is the rail's own bookmark, so it needs no legend, and it is drawn on the reference
 *   sources as well: "the masters' main move is not in my repertoire" is read off the
 *   missing mark.
 * - `InRepertoire`, under the line: one link per colour whose repertoire contains the
 *   position, opening that repertoire there. The match is by position
 *   (`/positions/knowledge`), so a transposition is found and the link carries the
 *   repertoire's own move order rather than the one walked here.
 * - The same line when the position is *not* in a repertoire but the walk passed through
 *   one: where it left, as a link to the last prepared position — which is where the
 *   Repertoire lists this very move among the replies nobody prepared for.
 *
 * Every link carries the own-games lens (`OWN_LENS_PARAMS`), so the numbers the Repertoire
 * shows beside its moves are counted over the same games as the tree that was just read.
 */
import { Trans, useLingui } from '@lingui/react/macro'

import { RepertoireIcon } from '@/components/icons/NavIcons'
import { TextLink } from '@/components/ui/text-link'
import type { Color, PositionRepertoire, RepertoireNode } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { byPosition, holds } from '@/routes/repertoire/tree'

import { START_EPD, formatLineParam, plyLabel, type LineStep } from '../line'
import { OWN_LENS_PARAMS } from '../useOwnLens'

/** Which repertoires hold a move, by its UCI. */
export type RepertoireMarks = ReadonlyMap<string, readonly Color[]>

/** The moves the repertoires hold at a position, from the knowledge answer for it. */
export function marksOf(entries: readonly PositionRepertoire[] | undefined): RepertoireMarks {
  const marks = new Map<string, Color[]>()
  for (const entry of entries ?? []) {
    for (const move of entry.moves) {
      marks.set(move.uci, [...(marks.get(move.uci) ?? []), entry.color])
    }
  }
  return marks
}

/** The address of a repertoire at a line, with the own-games lens of `search` carried over. */
export function repertoireHref(
  color: Color,
  line: readonly string[],
  search: URLSearchParams,
): string {
  const params = new URLSearchParams({ color })
  if (line.length > 0) params.set('line', formatLineParam(line))
  for (const key of OWN_LENS_PARAMS) {
    const value = search.get(key)
    if (value) params.set(key, value)
  }
  return `/repertoire?${params.toString()}`
}

/** What the mark says, for the row's title and the mark's own name. */
export function useMarkLabel(): (colors: readonly Color[]) => string {
  const { t } = useLingui()
  return (colors) =>
    colors.length > 1
      ? t`In both your repertoires`
      : colors[0] === 'white'
        ? t`In your white repertoire`
        : t`In your black repertoire`
}

export function RepertoireMark({ colors }: { colors: readonly Color[] }) {
  const label = useMarkLabel()
  return (
    <RepertoireIcon
      // The glyph is decoration everywhere else; here it is the only thing saying so.
      role="img"
      aria-hidden={false}
      aria-label={label(colors)}
      // In the row's left gutter, not beside the move: the Move column is exactly as wide
      // as `12…Qxe5+`, and a mark inside it cut every marked move down to `3…Q…`. The
      // row's own padding is free, and a bookmark in the margin is where one goes.
      className="absolute top-1/2 left-0.5 size-2.5 -translate-y-1/2 text-accent-teal"
    />
  )
}

/** Where a walked line left a repertoire it had been in. */
export interface Departure {
  color: Color
  /** The moves up to the last prepared position — never empty. */
  kept: string[]
  /** The first move out of it. */
  step: LineStep
}

/**
 * Where `steps` leaves the tree, or null when it never entered it or never left. Asked of
 * the positions passed, so a line that joins the repertoire by its own move order counts as
 * in it from there. A line that is nowhere in the tree is not a departure: nothing was
 * followed. Nor is the start position, which every repertoire holds, when the pieces go back
 * to it.
 */
export function departure(
  color: Color,
  roots: readonly RepertoireNode[] | undefined,
  steps: readonly LineStep[],
): Departure | null {
  if (!roots) return null
  const book = byPosition(roots)
  const kept =
    steps.findLastIndex((step) => step.epd !== START_EPD && holds(book, step.epd)) + 1
  if (kept === 0 || kept === steps.length) return null
  return { color, kept: steps.slice(0, kept).map((step) => step.uci), step: steps[kept] }
}

export function InRepertoire({
  entries,
  departures,
  search,
}: {
  /** The repertoires that contain the position on the board. */
  entries: readonly PositionRepertoire[]
  /** Where the line left a repertoire; only those whose colour has no entry are shown. */
  departures: readonly Departure[]
  /** The page's query, for the lens the links carry. */
  search: URLSearchParams
}) {
  const notate = useNotation()
  const left = departures.filter(
    (candidate) => !entries.some((entry) => entry.color === candidate.color),
  )
  if (entries.length === 0 && left.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-label">
      <RepertoireIcon aria-hidden className="size-3 flex-none text-dim" />
      {entries.map((entry) => (
        <TextLink
          key={entry.color}
          to={repertoireHref(entry.color, entry.line, search)}
          tone="quiet"
        >
          {entry.color === 'white' ? (
            <Trans>In your white repertoire</Trans>
          ) : (
            <Trans>In your black repertoire</Trans>
          )}
        </TextLink>
      ))}
      {left.map(({ color, kept, step }) => {
        // Named, because the identifier is the placeholder a translator sees.
        const move = `${plyLabel(step.ply)}${notate(step.san)}`
        return (
          <TextLink key={color} to={repertoireHref(color, kept, search)} tone="quiet">
            {color === 'white' ? (
              <Trans>
                Left your white repertoire at <span className="font-mono">{move}</span>
              </Trans>
            ) : (
              <Trans>
                Left your black repertoire at <span className="font-mono">{move}</span>
              </Trans>
            )}
          </TextLink>
        )
      })}
    </div>
  )
}
