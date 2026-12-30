/**
 * The two spellings of a clock. The store, links, saved filters and rules keep the base in
 * seconds, as the sources send it (`600+5`); a person reads and types it in minutes, the way
 * every chess site writes it (`10+5`). `formatClock` and `parseClock` are the only two places
 * that convert, and up to three hours each undoes the other, so what a list shows can be typed
 * into a filter. From there up `180+0` is read as seconds instead (`SECONDS_FROM`).
 */

/** From here up a typed base is seconds: pasting a stored `600+5` works, and 180 is 3 minutes. */
const SECONDS_FROM = 180

/**
 * A stored clock in minutes: `180+2` is `3+2`, and both spellings of ten minutes without
 * increment (Lichess `600+0`, Chess.com `600`) are `10+0`. Two decimals, because that is what
 * it takes to tell any two bases apart. A clock in another format is left intact rather than
 * guessed at.
 */
export function formatClock(raw: string): string {
  const match = /^(\d+)(?:\+(\d+))?$/.exec(raw)
  if (!match) return raw
  return `${Number((Number(match[1]) / 60).toFixed(2))}+${match[2] ?? '0'}`
}

/**
 * A typed clock in its stored form: `10+5` is `600+5`, and `10` or a half-typed `10+` is
 * `600+0`. A decimal comma reads like a point. What is not a clock (`1/86400`) passes through,
 * since the filter finds that by its text.
 */
export function parseClock(typed: string): string {
  const text = typed.trim()
  const match = /^(\d{1,6}(?:[.,]\d{1,3})?)\s*(?:\+\s*(\d{0,6}))?$/.exec(text)
  if (!match) return text
  const base = Number(match[1]!.replace(',', '.'))
  return `${Math.round(base >= SECONDS_FROM ? base : base * 60)}+${Number(match[2] ?? 0)}`
}
