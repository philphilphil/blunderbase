/**
 * The small board that hangs under a hovered line in the "peek" preview mode, with the move
 * it stands after.
 *
 * Its own file because two surfaces on the game screen print lines, the engine pane
 * (`MaiaPanel`) and the answers of Retry mistakes (`RetryBar`), and the reader's one setting
 * governs both. It is drawn by the surface rather than by the row: both sit at the top of
 * their column, where the room is downwards, and a row in a scrolling pane would have it
 * clipped. The surface must be `relative`.
 */
import { useLingui } from '@lingui/react/macro'

import { MiniBoard } from '@/components/board/MiniBoard'

export function PeekBoard({
  fen,
  caption,
  orientation,
}: {
  fen: string
  /** `after 10.O-O-O`, or null where the line has no move to name. */
  caption: string | null
  /** Which way up it is drawn: the surface's own board. */
  orientation?: 'white' | 'black'
}) {
  const { t } = useLingui()
  return (
    // `pointer-events-none`, so walking along the tokens never lands on the popover and takes
    // the hover: the row's own state has to survive it.
    <div className="pointer-events-none absolute right-3 top-full z-20 mt-1 flex flex-col items-center gap-1 rounded-md border border-edge bg-elevated p-1.5 shadow-lg">
      <MiniBoard fen={fen} orientation={orientation} size="7.5rem" label={t`Peek at the line`} />
      {caption ? <span className="font-mono text-meta text-dim">{caption}</span> : null}
    </div>
  )
}
