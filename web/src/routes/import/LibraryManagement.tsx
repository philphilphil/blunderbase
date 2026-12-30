import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Download, HardDriveDownload, Loader2, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { Readout } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { saveDownload, saveUrlDownload } from '@/lib/api/client'
import { preparedBackupUrl } from '@/lib/api/endpoints'
import { useBackupEstimate, useExportLibrary, usePrepareBackup, useSyncedGames } from '@/lib/api/queries'
import type { SyncedGamesReset } from '@/lib/api/types'
import { useLocale } from '@/lib/i18n/I18nProvider'
import { manualUrl } from '@/lib/manual'

import { DeletedGamesCard } from './DeletedGamesCard'
import { ResetSyncedGamesDialog } from './ResetSyncedGamesDialog'

function fileSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} kB`
  return `${bytes} B`
}

/**
 * The database-wide actions, separated by what their files mean and by consequence. PGN is
 * the portable chess document; SQLite is the technical, lossless recovery copy; reset is
 * destructive and gets the only danger treatment: the red `destructive-outline` face here,
 * and the filled red only on the confirm inside its dialog. Keeping them in separate cards
 * prevents "backup" and "export" from reading like two spellings of the same promise.
 * "Technical" is a flat readout beside the backup's name, not a bordered tag: a border
 * made it the same silhouette as the buttons on the page.
 *
 * The deletion record sits under them and only appears once something has been deleted —
 * it is the undo for a delete made on the games page, and belongs with the other things
 * that are true of the whole library rather than of one screen.
 */
export function LibraryManagement() {
  const { t } = useLingui()
  const { locale } = useLocale()
  // Counted by the server with the reset's own rule: the number on the card and in the
  // confirmation is a promise about what the button will take.
  const synced = useSyncedGames()
  const [asking, setAsking] = useState(false)
  const [deleted, setDeleted] = useState<SyncedGamesReset | null>(null)
  const exporting = useExportLibrary({ onSuccess: (download) => saveDownload(download) })
  const backupEstimate = useBackupEstimate()
  const backingUp = usePrepareBackup({
    onSuccess: (prepared) => {
      saveUrlDownload(preparedBackupUrl(prepared.token), prepared.filename)
    },
  })
  const total = synced.data?.games

  const size = backupEstimate.data ? fileSize(backupEstimate.data.estimated_bytes) : null
  const estimate =
    size !== null
      ? t`Estimated backup size: about ${size}.`
      : backupEstimate.isError
        ? t`Backup size estimate unavailable.`
        : t`Estimating backup size…`

  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3.5">
        <Download className="size-4 text-faint" aria-hidden />
        <div className="min-w-56 flex-1">
          <h2 className="text-data font-semibold text-ink">
            <Trans>Portable PGN export</Trans>
          </h2>
          <p className="mt-1 text-label leading-[1.5] text-dim">
            <Trans>
              Every game, note and saved line for another chess application. Engine analysis
              and settings are not part of PGN.
            </Trans>
          </p>
          {exporting.isError ? (
            <p role="alert" className="mt-1 text-label text-blunder">
              {exporting.error.message}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={exporting.isPending}
          title={exporting.isPending ? t`Preparing the export` : undefined}
          onClick={() => exporting.mutate()}
        >
          {exporting.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Download aria-hidden />
          )}
          <Trans>Export PGN</Trans>
        </Button>
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3.5">
        <HardDriveDownload className="size-4 text-faint" aria-hidden />
        <div className="min-w-56 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-data font-semibold text-ink">
              <Trans>Database backup</Trans>
            </h2>
            {/* A word, so a word readout: sans, sentence case (mono is for figures). */}
            <Readout className="text-faint">
              <Trans>Technical</Trans>
            </Readout>
          </div>
          <p className="mt-1 text-label leading-[1.5] text-dim">
            <Trans>
              A lossless SQLite copy including analysis, accounts and settings. Restoring it
              requires the CLI while Blunderbase is stopped.{' '}
              <TextLink href={manualUrl(locale, 'operate/backup')} external>
                Restore guide
              </TextLink>
            </Trans>
          </p>
          <p className="mt-1 text-label text-faint">
            {estimate}{' '}
            <Trans>The download appears after Blunderbase prepares a consistent snapshot.</Trans>
          </p>
          {backingUp.isError ? (
            <p role="alert" className="mt-1 text-label text-blunder">
              {backingUp.error.message}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={backingUp.isPending}
          title={backingUp.isPending ? t`Preparing a consistent snapshot` : undefined}
          onClick={() => backingUp.mutate()}
        >
          {backingUp.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <HardDriveDownload aria-hidden />
          )}
          <Trans>Download backup</Trans>
        </Button>
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-blunder/28 bg-panel px-4 py-3.5">
        <Trash2 className="size-4 text-blunder" aria-hidden />
        <div className="min-w-56 flex-1">
          <h2 className="text-data font-semibold text-ink">
            <Trans>Reset synced games</Trans>
          </h2>
          {deleted ? (
            <p role="status" className="mt-1 text-label text-dim">
              {t`Deleted ${plural(deleted.games, { one: '# game', other: '# games' })}, ${plural(
                deleted.runs,
                { one: '# analysis run', other: '# analysis runs' },
              )} and ${plural(deleted.notes, { one: '# note', other: '# notes' })}.`}
            </p>
          ) : (
            <p className="mt-1 text-label leading-[1.5] text-dim">
              {total === undefined ? (
                <Trans>
                  Delete your games from Lichess, Chess.com and FICS, so that the next sync
                  starts over. All other games stay.
                </Trans>
              ) : (
                <Plural
                  value={total}
                  _0="There are no games from Lichess, Chess.com or FICS to reset."
                  one="Delete your # game from Lichess, Chess.com and FICS, so that the next sync starts over. All other games stay."
                  other="Delete your # games from Lichess, Chess.com and FICS, so that the next sync starts over. All other games stay."
                />
              )}
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="destructive-outline"
          size="sm"
          // Without its glyph on the phone: the German label is as wide as the card there.
          className="max-md:[&_svg]:hidden"
          disabled={total === 0}
          title={total === 0 ? t`No synced games to delete` : undefined}
          onClick={() => {
            setDeleted(null)
            setAsking(true)
          }}
        >
          <Trash2 aria-hidden />
          <Trans>Reset synced games…</Trans>
        </Button>
      </section>
      <DeletedGamesCard />

      {asking ? (
        <ResetSyncedGamesDialog
          games={total}
          onClose={() => setAsking(false)}
          onDone={(result) => {
            setDeleted(result)
            setAsking(false)
          }}
        />
      ) : null}
    </div>
  )
}
