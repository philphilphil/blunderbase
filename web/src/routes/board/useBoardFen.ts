import { useLiveState } from '@/lib/api/queries'

import { boardFen } from './live'

/**
 * The position on the Board right now, for anything drawn beside it — a side panel takes
 * this as its `fen` and follows every move, whether the owner played it, stepped to it or
 * the assistant put it there. It reads the same cached `/live` state the page does, which
 * the `/events` socket keeps current, so it costs no request of its own.
 */
export function useBoardFen(): string {
  return boardFen(useLiveState().data)
}
