/**
 * The signs a person puts on a move: the ones every chess book shares, and what each means.
 *
 * The owner's own judgement, which is why it is not `classification.ts`: that file is what the
 * engine thinks of a move, this one is what the reader wrote on it. The six marks they share
 * look the same from either: a `??` is a blunder whoever says so (the owner, 2026-12-27).
 *
 * Three groups, because they behave differently. A move is good or bad but not both, and a
 * position has one assessment, so those two hold one sign each; what the move is *about* may be
 * several things at once. The backend (`services/note_symbols`) holds the same table and the
 * same rule, and has the last word: this copy is what lets a press show at once.
 */
import { t } from '@lingui/core/macro'

import type { OwnSymbol } from '@/lib/api/types'
import { GLYPHS, type Glyph } from './classification'

export interface NoteSymbol {
  sign: string
  /** A getter, for the reason `GlyphStyle.label` is one: read at use, in today's language. */
  readonly meaning: string
}

export type SymbolGroupId = 'move' | 'position' | 'about'

export interface SymbolGroup {
  id: SymbolGroupId
  readonly label: string
  /** One sign of this group at a time: a new one takes the old one's place. */
  single: boolean
  symbols: readonly NoteSymbol[]
}

export const SYMBOL_GROUPS: readonly SymbolGroup[] = [
  {
    id: 'move',
    get label() {
      return t`The move`
    },
    single: true,
    symbols: [
      { sign: '!', get meaning() { return t`Good move` } },
      { sign: '!!', get meaning() { return t`Brilliant move` } },
      { sign: '!?', get meaning() { return t`Interesting move` } },
      { sign: '?!', get meaning() { return t`Dubious move` } },
      { sign: '?', get meaning() { return t`Mistake` } },
      { sign: '??', get meaning() { return t`Blunder` } },
      { sign: '□', get meaning() { return t`Only move` } },
    ],
  },
  {
    id: 'position',
    get label() {
      return t`The position`
    },
    single: true,
    symbols: [
      { sign: '=', get meaning() { return t`Equal` } },
      { sign: '∞', get meaning() { return t`Unclear` } },
      { sign: '⩲', get meaning() { return t`White is slightly better` } },
      { sign: '⩱', get meaning() { return t`Black is slightly better` } },
      { sign: '±', get meaning() { return t`White is better` } },
      { sign: '∓', get meaning() { return t`Black is better` } },
      { sign: '+−', get meaning() { return t`White is winning` } },
      { sign: '−+', get meaning() { return t`Black is winning` } },
    ],
  },
  {
    id: 'about',
    get label() {
      return t`What it is about`
    },
    single: false,
    symbols: [
      { sign: '↑', get meaning() { return t`Initiative` } },
      { sign: '→', get meaning() { return t`Attack` } },
      { sign: '⇆', get meaning() { return t`Counterplay` } },
      { sign: '∆', get meaning() { return t`With the idea` } },
      { sign: '=∞', get meaning() { return t`Compensation` } },
      { sign: '⨀', get meaning() { return t`Zugzwang` } },
      { sign: '⊕', get meaning() { return t`Time trouble` } },
      { sign: 'N', get meaning() { return t`Novelty` } },
    ],
  },
]

/** The six always on the box, and on the keys 1 to 6. Beside them stand the pinned ones. */
export const QUICK_MARKS: readonly string[] = ['!', '!!', '!?', '?!', '?', '??']

/** The server's limit on the pinned ones (`services/note_symbols`). */
export const MAX_PINS = 12

const ORDER = SYMBOL_GROUPS.flatMap((group) => group.symbols.map((symbol) => symbol.sign))
const STANDARD = new Map(
  SYMBOL_GROUPS.flatMap((group) => group.symbols.map((symbol) => [symbol.sign, { group, symbol }])),
)

export const isStandardSymbol = (sign: string): boolean => STANDARD.has(sign)

/** `!`, `??` or `□`: a verdict on the move itself, which stands in the engine's mark's place. */
export const isMoveMark = (sign: string): boolean => STANDARD.get(sign)?.group.id === 'move'

export const moveMarkOf = (symbols: readonly string[] | null | undefined): string | null =>
  symbols?.find(isMoveMark) ?? null

const GLYPH_OF = new Map(
  (Object.keys(GLYPHS) as Glyph[]).map((glyph) => [GLYPHS[glyph].glyph, glyph] as const),
)

/** The engine's mark of the same shape, whose colour the sign takes; null for any other sign. */
export const glyphOfSign = (sign: string | null): Glyph | null =>
  sign === null ? null : (GLYPH_OF.get(sign) ?? null)

/** What a sign stands for. One of the owner's that has since been removed only has its sign. */
export function symbolMeaning(sign: string, own: readonly OwnSymbol[] = []): string {
  return (
    STANDARD.get(sign)?.symbol.meaning ?? own.find((entry) => entry.sign === sign)?.meaning ?? sign
  )
}

/** The order they are shown and stored in: the shared table's, then the owner's as added. */
export function sortSymbols(symbols: readonly string[]): string[] {
  const place = (sign: string) => {
    const index = ORDER.indexOf(sign)
    return index === -1 ? ORDER.length : index
  }
  return [...new Set(symbols)].sort((a, b) => place(a) - place(b))
}

/** `symbols` with `sign` switched: off if it is on, and on in place of what it excludes. */
export function toggleSymbol(symbols: readonly string[], sign: string): string[] {
  if (symbols.includes(sign)) return symbols.filter((entry) => entry !== sign)
  const group = STANDARD.get(sign)?.group
  const kept = group?.single
    ? symbols.filter((entry) => STANDARD.get(entry)?.group.id !== group.id)
    : symbols
  return sortSymbols([...kept, sign])
}
