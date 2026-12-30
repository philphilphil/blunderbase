/**
 * Counts and measured numbers, in the signs of the language the app speaks.
 *
 * The app's language and not the browser's: Lingui writes the counts inside a sentence in it,
 * so an English app in a German browser had `2,998 games` beside `3.001` on one page.
 *
 * An evaluation in pawns is not written here. `+0.38` is chess notation, the same in every
 * language (`formatScore` in `lib/chess/evaluation`); the win percentages beside it are not.
 */
import { currentLocale } from './locale'

/** `1,284`, or `1.284` in German — every count in the design is grouped. */
export function formatCount(value: number): string {
  return value.toLocaleString(currentLocale())
}

/** `89.2`, or `89,2` in German — always this many decimals. */
export function formatDecimal(value: number, digits = 1): string {
  return value.toLocaleString(currentLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}
