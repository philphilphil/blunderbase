/**
 * Which of their mistakes the reader wants to be asked about, remembered for the next game.
 *
 * A way of practising rather than a fact about a game, so it is `localStorage`'s, beside the
 * Maia level and the line preview. Plain reads and writes and no subscription, unlike those:
 * it is only read as a round begins, and from then on the round carries the choice itself
 * (`RetryRound.only`).
 */
import type { RetryOnly } from './retry'

export const RETRY_ONLY_KEY = 'blunderbase.retryOnly'

export function readRetryOnly(): RetryOnly {
  try {
    // Anything else, an older spelling included, is the default: everything.
    return window.localStorage.getItem(RETRY_ONLY_KEY) === 'blunders' ? 'blunders' : 'all'
  } catch {
    return 'all'
  }
}

export function writeRetryOnly(only: RetryOnly): void {
  try {
    window.localStorage.setItem(RETRY_ONLY_KEY, only)
  } catch {
    // Quota or a private window: the choice still holds for this round.
  }
}
