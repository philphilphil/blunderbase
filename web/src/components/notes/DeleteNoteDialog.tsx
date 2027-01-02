/**
 * The question in front of deleting a note, wherever one is deleted: Notes, the note box of a
 * game and of the Board, the Explorer and a correspondence game.
 *
 * A note is somebody's own thinking and there is no undo, so no bin destroys one by itself. The
 * question was a strip inside the card on Notes, which on a phone opened under the tab bar, and
 * the other screens did not ask at all (owner, 2027-01-02). It repeats how the note begins,
 * because behind the dialog the bin is out of sight and one note's looks like the next one's.
 */
import { Trans } from '@lingui/react/macro'
import { Loader2, Trash2 } from 'lucide-react'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'

import { DialogFooter, Frame } from '@/components/engine-dialog/DialogFrame'
import { Button } from '@/components/ui/button'

export function DeleteNoteDialog({
  text,
  pending = false,
  error,
  onConfirm,
  onClose,
}: {
  /** What the note says; empty for one that is only symbols or arrows. */
  text: string
  /** Being deleted, for a caller that keeps the dialog up until it is. */
  pending?: boolean
  error?: Error | null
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
      title={<Trans>Delete this note?</Trans>}
      description={
        <>
          {text.trim() ? (
            <span className="mb-1.5 line-clamp-3 break-words text-ink">{text.trim()}</span>
          ) : null}
          <Trans>Its symbols and arrows go with it. There is no undo.</Trans>
        </>
      }
      labelledBy="delete-note-title"
      onClose={onClose}
      className="max-w-[22rem]"
    >
      {error ? (
        <p role="alert" className="text-data text-blunder">
          {error.message}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="button"
          variant="destructive"
          autoFocus
          disabled={pending}
          onClick={onConfirm}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
          <Trans>Delete</Trans>
        </Button>
      </DialogFooter>
    </Frame>,
    document.body,
  )
}
