/**
 * The four kinds of error, in words: the one table the Stats card and the Dashboard's
 * worst moments both read, so a kind has the same name and the same place in the order
 * wherever it is drawn. The backend decides which kind a move is; nothing here does.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { ErrorKind } from '@/lib/api/types'

export interface ErrorKindWords {
  key: ErrorKind
  label: MessageDescriptor
  /**
   * The quiet clause that says what the name covers. A blunder has one kind and a loss comes
   * before a chance, so the last two begin with "no piece lost": no two clauses fit one move.
   */
  sub: MessageDescriptor
}

/** In the backend's order, from the plainest error to the subtlest. */
export const ERROR_KINDS: readonly ErrorKindWords[] = [
  {
    key: 'hung',
    label: msg`Hung piece`,
    sub: msg`a piece gone at once, or mate in one allowed`,
  },
  {
    key: 'tactic',
    label: msg`Ran into a tactic`,
    sub: msg`a piece lost a few moves later, or a longer mate allowed`,
  },
  {
    key: 'missed',
    label: msg`Missed chance`,
    sub: msg`no piece lost, but a piece, a mate or a clear lead let slip`,
  },
  { key: 'positional', label: msg`Positional`, sub: msg`no piece lost, just worse` },
]

/**
 * A kind's name, or null where there is none to say: a move the backend could not read, a
 * server from before kinds existed, or a kind this build has not heard of.
 */
export function errorKindLabel(kind: string | null | undefined, i18n: I18n): string | null {
  const words = ERROR_KINDS.find((entry) => entry.key === kind)
  return words ? i18n._(words.label) : null
}
