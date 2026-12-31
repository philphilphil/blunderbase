/**
 * "Open on Board", from wherever the reader is: a game, the explorer, a note.
 *
 * One function rather than a hook, the way `toast` is one: it is called from a menu, a toolbar
 * and a hundred note cards, and none of them should carry a dialog and a mutation for it. The
 * app shell mounts the one host (`components/board/OpenOnBoard`), which asks before the Board
 * is replaced and then goes there.
 */
import type { LiveOpen } from '@/lib/api/types'

type Opener = (request: LiveOpen) => void

let opener: Opener | null = null

/** The host's, while it is mounted. Returns what takes it away again. */
export function hostOpenOnBoard(next: Opener): () => void {
  opener = next
  return () => {
    if (opener === next) opener = null
  }
}

export function openOnBoard(request: LiveOpen): void {
  opener?.(request)
}
