/**
 * What can be done to a variation from one of its moves: pin it that far, cut off what comes
 * after, or take the whole line away (#76).
 *
 * The clicked move stays, as in ChessBase and unlike on Lichess, where "delete from here" takes
 * it as well. Since a reader may expect either, the entries that remove say so before they are
 * chosen: pointing at one (or reaching it with the arrow keys) strikes through the moves that
 * would go (`onPreview`), which is Lichess's idea.
 *
 * The Board opens it on its own moves too, without the pin: there is no game there to keep a
 * line with. It has an entry of its own instead, which makes the line the main one; in a game
 * the main line is what was played. The moves the Board was set up with have only that entry.
 */
import { Trans, useLingui } from '@lingui/react/macro'

import { MoveMenu, MoveMenuItem, MoveMenuRule } from '@/components/move-menu/MoveMenu'
import type { MenuAnchor } from '@/components/move-menu/useMoveMenu'

/** Which moves an entry would take away: those after the clicked one, or the whole line. */
export type Removal = 'after' | 'line'

export function VariationMenu({
  anchor,
  pinned = false,
  last,
  onPin,
  main = false,
  onPromote,
  onRemove,
  onPreview,
  onClose,
}: {
  anchor: MenuAnchor
  /** The line is already kept as far as this move, or further. */
  pinned?: boolean
  /** Nothing comes after this move. */
  last: boolean
  /** Without it the menu has no such entry. */
  onPin?: () => void
  /** The move is on the main line already. */
  main?: boolean
  /** Without it the menu has no such entry. */
  onPromote?: () => void
  /** Without it nothing here can be removed. */
  onRemove?: (removal: Removal) => void
  /** The removal being pointed at, or null: the move list marks the moves it would take. */
  onPreview: (removal: Removal | null) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const marks = (removal: Removal) => ({
    onPointerEnter: () => onPreview(removal),
    onPointerLeave: () => onPreview(null),
    onFocus: () => onPreview(removal),
    onBlur: () => onPreview(null),
  })

  return (
    <MoveMenu anchor={anchor} label={t`This line`} testId="variation-menu" onClose={onClose}>
      {(choose) => (
        <>
          {onPin ? (
            <MoveMenuItem
              disabled={pinned}
              title={pinned ? t`The line is already pinned this far` : undefined}
              onClick={choose(onPin)}
            >
              <Trans>Pin up to here</Trans>
            </MoveMenuItem>
          ) : null}
          {onPromote ? (
            <MoveMenuItem
              disabled={main}
              title={main ? t`This is the main line already` : undefined}
              onClick={choose(onPromote)}
            >
              <Trans>Promote to main</Trans>
            </MoveMenuItem>
          ) : null}
          {onRemove ? (
            <>
              <MoveMenuItem
                disabled={last}
                title={last ? t`This is the last move of the line` : undefined}
                onClick={choose(() => onRemove('after'))}
                {...marks('after')}
              >
                <Trans>Remove moves after this</Trans>
              </MoveMenuItem>
              <MoveMenuRule />
              <MoveMenuItem danger onClick={choose(() => onRemove('line'))} {...marks('line')}>
                <Trans>Remove line</Trans>
              </MoveMenuItem>
            </>
          ) : null}
        </>
      )}
    </MoveMenu>
  )
}
