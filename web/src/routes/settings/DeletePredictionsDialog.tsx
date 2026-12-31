import { Trans } from '@lingui/react/macro'
import { Loader2, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useDeleteMaiaPredictions } from '@/lib/api/queries'
import type { MaiaPredictionsDeleted } from '@/lib/api/types'
import { useDialog } from '@/lib/ui/useDialog'

/**
 * The confirmation in front of deleting Maia's stored predictions.
 *
 * It says what stays, because "delete" beside an analysis switch could be read as taking the
 * analysis too, and it says what getting them back costs. No password, unlike resetting the
 * synced games: everything that goes here can be computed again.
 *
 * It stays open while the server works, which is a while on a large library, and cannot be
 * closed over a delete that is still running.
 */
export function DeletePredictionsDialog({
  size,
  onClose,
  onDone,
}: {
  /** How much they take, written out. */
  size: string
  onClose: () => void
  onDone: (deleted: MaiaPredictionsDeleted) => void
}) {
  const removal = useDeleteMaiaPredictions({ onSuccess: onDone })
  const close = () => {
    if (!removal.isPending) onClose()
  }
  const dialog = useDialog(close)

  return (
    <div
      className="bb-fade-in fixed inset-0 z-50 flex items-start justify-center bg-void/75 px-6 pt-[12vh] max-md:overflow-y-auto max-md:px-4 max-md:pt-6 max-md:pb-6"
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-predictions-title"
        tabIndex={-1}
        className="bb-card bb-rise-in flex w-full max-w-[26rem] flex-col gap-4 px-5 py-5 shadow-[0_1rem_3rem_var(--bb-shadow)] outline-none"
      >
        <div className="flex flex-col gap-1.5">
          <h2
            id="delete-predictions-title"
            className="flex items-center gap-2 text-heading font-semibold text-ink"
          >
            <TriangleAlert className="size-3.5 text-blunder" aria-hidden />
            <Trans>Delete Maia's predictions</Trans>
          </h2>
          <div className="flex flex-col gap-2 text-data leading-[1.65] text-dim">
            <p>
              <Trans>
                This deletes what Maia predicted for every game, {size}. Your games and their
                engine analysis stay.
              </Trans>
            </p>
            <p>
              <Trans>
                To have the predictions again you would switch Maia on and let it go over the
                games once more.
              </Trans>
            </p>
          </div>
        </div>
        {removal.isError ? (
          <p role="alert" className="text-label text-blunder">
            {removal.error.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={removal.isPending} onClick={close}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            variant="destructive"
            autoFocus
            disabled={removal.isPending}
            onClick={() => removal.mutate()}
          >
            {removal.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            <Trans>Delete them</Trans>
          </Button>
        </div>
      </div>
    </div>
  )
}
