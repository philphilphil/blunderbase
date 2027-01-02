import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { Source } from '@/lib/api/types'

import { PLATFORM_LABEL, type Syncable } from './syncRequest'

/**
 * The failures worth saying in the reader's own words, off `ImportJob.message`.
 *
 * A failed job carries `<exception class>: <text>`, which is the truth for somebody reading
 * a log and noise for somebody who only has to wait. A rate limit is the one that needs no
 * detail: nothing is broken and the cure is time. Every adapter raises the same class for it
 * (`backend/adapters/__init__.py`); the second form is what Chess.com and FICS syncs recorded
 * before they did, and the history still holds those. Null means the message stands as it is.
 */
const RATE_LIMITED = /^(RateLimitedError:|HTTPStatusError: Client error '429\b)/

export function syncFailure(
  source: Source,
  message: string | null | undefined,
): MessageDescriptor | null {
  if (!message || !RATE_LIMITED.test(message)) return null
  const platform = PLATFORM_LABEL[source as Syncable] ?? source
  return msg`${platform} is limiting requests. Try again in a few minutes.`
}
