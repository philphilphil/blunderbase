/**
 * The confirmation in front of forgetting a saved filter.
 *
 * The × that opens it sits in the rail, on the row it removes and a few pixels from the
 * link that opens the filter, and what it removes is gone from every device at once, since
 * saved filters live in the library. So it asks first, and names the filter. It also says
 * that the games stay, because a list of games is what the row looks like.
 *
 * Drawn on the body rather than where it is asked for: the rail clips what overflows it and
 * keeps its text on one line, and the phone drawer slides, which would pin a fixed overlay
 * to the drawer instead of the window.
 */
import { Trans } from '@lingui/react/macro'
import { Trash2 } from 'lucide-react'
import { createPortal } from 'react-dom'

import { DialogFooter, Frame } from '@/components/engine-dialog/DialogFrame'
import { Button } from '@/components/ui/button'

export function ForgetFilterDialog({
  name,
  onConfirm,
  onClose,
}: {
  name: string
  onConfirm: () => void
  onClose: () => void
}) {
  return createPortal(
    <Frame
      title={<Trans>Forget the saved filter “{name}”?</Trans>}
      description={
        <Trans>It goes from every device. The games it shows stay. There is no undo.</Trans>
      }
      labelledBy="forget-filter-title"
      onClose={onClose}
      className="max-w-[22rem]"
    >
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="button" variant="destructive" autoFocus onClick={onConfirm}>
          <Trash2 aria-hidden />
          <Trans>Forget</Trans>
        </Button>
      </DialogFooter>
    </Frame>,
    document.body,
  )
}
