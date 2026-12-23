/**
 * The names of the rows of the blunder cards, said once for the card and for the list a row
 * opens, so "Hung piece" on Stats is "Hung piece" in the list's title too.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import { errorKindLabel } from '@/lib/chess/errorKinds'

import type { BlunderRow } from '../scope'

export interface Named {
  key: string
  label: MessageDescriptor
  sub?: MessageDescriptor
}

/** The backend's `phase_of`: ply < 24 is the opening, and thin material is an endgame. */
export const PHASES: Named[] = [
  { key: 'opening', label: msg`Opening`, sub: msg`moves 1–12` },
  { key: 'middlegame', label: msg`Middlegame`, sub: msg`moves 13+` },
  { key: 'endgame', label: msg`Endgame`, sub: msg`thin material` },
]

/** The backend's `PIECES`, in the order a chess player expects to read them. */
export const PIECES: Named[] = [
  { key: 'pawn', label: msg`Pawn` },
  { key: 'knight', label: msg`Knight` },
  { key: 'bishop', label: msg`Bishop` },
  { key: 'rook', label: msg`Rook` },
  { key: 'queen', label: msg`Queen` },
  { key: 'king', label: msg`King` },
]

/** The ends of the backend's bands, for a key read without the answer that carries them. */
const BAND_ENDS = [10, 30, 60]

/**
 * `<10s` / `<30s` / `<60s` / `>=60s`, as `stats._clock_bucket` spells its bands. Each is
 * written with both its ends: "under 30s" beside "under 10s" read as if it held those moves
 * too. Null for a key that is no band.
 */
export function clockLabel(key: string, i18n: I18n, ends: number[] = BAND_ENDS): string | null {
  if (key.startsWith('>=')) return `${key.slice(2)}+`
  if (!key.startsWith('<')) return null
  const seconds = key.slice(1)
  const floor = ends.filter((end) => end < Number.parseFloat(seconds)).at(-1)
  return floor === undefined ? i18n._(msg`under ${seconds}`) : `${floor}–${seconds}`
}

/** The row a list was opened from, as its title. */
export function rowTitle(row: BlunderRow | null, i18n: I18n): string {
  if (row === null) return i18n._(msg`All blunders`)
  const named = (table: Named[]) => {
    const label = table.find(({ key }) => key === row.key)?.label
    return label ? i18n._(label) : row.key
  }
  switch (row.facet) {
    case 'kind':
      return errorKindLabel(row.key, i18n) ?? row.key
    case 'phase':
      return named(PHASES)
    case 'piece':
      return named(PIECES)
    case 'clock': {
      // A band alone ("10–30s") is no title.
      const band = clockLabel(row.key, i18n) ?? row.key
      return i18n._(msg`Clock left: ${band}`)
    }
  }
}
