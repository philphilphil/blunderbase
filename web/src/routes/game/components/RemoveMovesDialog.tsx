/**
 * The confirmation in front of removing moves of a variation that carry a note, symbols or
 * arrows. Moves without any go at once, since a line is walked again in a few clicks; what was
 * written on one is not.
 *
 * It says what happens to those, which is the same as on unpinning a line (`delete_line` in
 * `backend/services/notes.py`): a note outlives its line, a symbol means nothing without its
 * move.
 */
import { Trans } from '@lingui/react/macro'
import { Trash2 } from 'lucide-react'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'

import { DialogFooter, Frame } from '@/components/engine-dialog/DialogFrame'
import { Button } from '@/components/ui/button'

export function RemoveMovesDialog({
  after,
  onConfirm,
  onClose,
}: {
  /** The move that stays, as it is read (`2.d4`), or null where the whole line goes. */
  after: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  // Escape closes the dialog (`Frame`) before the page's own keys hear of it, and by then there
  // is no dialog left to tell them that it was not meant for the board.
  useEffect(() => {
    const claim = (event: KeyboardEvent) => event.key === 'Escape' && event.preventDefault()
    document.addEventListener('keydown', claim, true)
    return () => document.removeEventListener('keydown', claim, true)
  }, [])

  return createPortal(
    <Frame
      title={
        after === null ? (
          <Trans>Remove this line?</Trans>
        ) : (
          <Trans>Remove the moves after {after}?</Trans>
        )
      }
      description={
        <Trans>
          Text and arrows on these moves are kept as notes on the game, and symbols are lost.
        </Trans>
      }
      labelledBy="remove-moves-title"
      onClose={onClose}
      className="max-w-[22rem]"
    >
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="button" variant="destructive" autoFocus onClick={onConfirm}>
          <Trash2 aria-hidden />
          <Trans context="button">Remove</Trans>
        </Button>
      </DialogFooter>
    </Frame>,
    document.body,
  )
}
