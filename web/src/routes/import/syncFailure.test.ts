import { i18n } from '@lingui/core'
import { describe, expect, it } from 'vitest'

import { syncFailure } from './syncFailure'

describe('syncFailure', () => {
  it('says a rate limit in plain words, whichever way the job recorded it', () => {
    for (const message of [
      'RateLimitedError: chess.com is rate limiting this import; gave up after 3 attempts',
      "HTTPStatusError: Client error '429 Too Many Requests' for url 'https://api.chess.com/pub'",
    ]) {
      expect(i18n._(syncFailure('chesscom', message)!)).toBe(
        'Chess.com is limiting requests. Try again in a few minutes.',
      )
    }
  })

  it('leaves every other failure as the job tells it', () => {
    expect(syncFailure('chesscom', "HTTPStatusError: Server error '503' for url 'x'")).toBeNull()
    expect(syncFailure('lichess', 'UnknownPlayerError: lichess has no player called x')).toBeNull()
    expect(syncFailure('fics', null)).toBeNull()
  })
})
