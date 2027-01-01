/**
 * The ⋯ at the end of the board's control row: what this game rarely needs, one click away.
 *
 * The row under the board had grown to a dozen controls of the same weight, and the ones a
 * reader presses once a session — the way back to the explorer they came from, the tree
 * behind a correspondence game — were taking the same width as Analyse game… and Note. They are
 * in here instead. Nothing that is pressed every game is: a menu is the wrong shape for a
 * control the hand goes to without looking, and the whole point of the row is that the hand
 * can.
 *
 * The button draws nothing at all when there is nothing rare to hold — a model game opened
 * from nowhere in particular — so the row does not grow a permanent ⋯ to hold an empty
 * list. Every library game has at least its collections in here.
 *
 * It is the app's one action menu (`ActionMenu`) as one of the bar's tools, opening upwards
 * because this row is the last thing in the board column and a menu opening downwards would
 * hang off the bottom of the window. Open, it is `raised` rather than blue: blue means on or
 * narrowed, and an open menu is neither.
 *
 * On a phone the board's own switches (flip, hints, settings) are in here as well, since there
 * is no player row for them there (`BoardPanel`).
 */
import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

import { ActionMenu } from '@/components/ui/action-menu'

export interface RowMenuItem {
  id: string
  label: ReactNode
  onSelect: () => void
  /** Drawn at the end of the row, the way the shortcut sheet prints one. */
  shortcut?: string
}

export function RowMenu({
  items,
  tour,
  className,
}: {
  items: RowMenuItem[]
  /** The step of the tour that points here (`data-tour`, `lib/tour/steps.ts`). */
  tour?: string
  className?: string
}) {
  const { t } = useLingui()
  if (items.length === 0) return null
  return (
    <ActionMenu
      label={t`More for this game`}
      tool={<Trans context="tool bar">More</Trans>}
      side="top"
      tour={tour}
      className={className}
      items={items.map((item) => ({
        label: item.label,
        onSelect: item.onSelect,
        hint: item.shortcut,
      }))}
    />
  )
}
