/**
 * The repertoire out as a PGN file and back in from one: the "PGN ⌄" menu in the
 * titlebar, where Notes keeps its export, and the dialog an import has to pass.
 *
 * One menu rather than two buttons, because neither command is used often; the menu's
 * word is the format, which is what both items have in common.
 *
 * Export just downloads. Import is the only thing on this page that destroys more than
 * the owner pointed at: the file *replaces* the colour's repertoire, comments included,
 * and there is no undo. So it is two steps with the file chosen first: the dialog can then
 * name the file and say how many moves are about to go, which is the sentence that makes
 * somebody stop, and it offers the export right there, because "save what I have first"
 * is the one thing a person reading that sentence wants. The confirm button is the filled
 * red the design keeps for a confirm dialog. A PGN the backend refuses changes nothing and
 * its reason is shown in the dialog, which stays open for another try.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Download, FileUp, Loader2 } from 'lucide-react'
import { useRef, useState } from 'react'

import { DialogFooter, Frame } from '@/components/engine-dialog/DialogFrame'
import { ActionMenu } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { saveDownload } from '@/lib/api/client'
import { useExportRepertoire, useImportRepertoire } from '@/lib/api/queries'
import type { Color } from '@/lib/api/types'
import { readPgnFile } from '@/lib/chess/pgnFile'

const ACCEPT = '.pgn,.txt,application/x-chess-pgn,text/plain'

export function PgnTransfer({
  color,
  total,
  onImported,
}: {
  color: Color
  /** How many moves the colour holds now: what an import deletes. */
  total: number
  /** After a successful import: the line on the board may no longer exist. */
  onImported: () => void
}) {
  const { t } = useLingui()
  const input = useRef<HTMLInputElement | null>(null)
  const [chosen, setChosen] = useState<{ name: string; pgn: string } | null>(null)
  const [readError, setReadError] = useState<string | null>(null)

  const exporting = useExportRepertoire({ onSuccess: (download) => saveDownload(download) })
  const importing = useImportRepertoire({
    onSuccess: () => {
      setChosen(null)
      onImported()
    },
  })

  async function picked(files: FileList | null) {
    const file = files?.[0]
    // The same file must be pickable twice: after a refused import the owner fixes the
    // file and chooses it again, and an input still holding it would fire no change.
    if (input.current) input.current.value = ''
    if (!file) return
    importing.reset()
    try {
      const pgn = await readPgnFile(file)
      if (!pgn.trim()) {
        setReadError(t`That file carried no PGN.`)
        return
      }
      setReadError(null)
      setChosen({ name: file.name, pgn })
    } catch (error) {
      setReadError(error instanceof Error ? error.message : t`The file could not be read.`)
    }
  }

  const close = () => {
    if (importing.isPending) return
    setChosen(null)
  }
  // Named, because the identifier is the placeholder a translator sees.
  const file = chosen?.name ?? ''

  return (
    <>
      <ActionMenu
        label={t`PGN`}
        align="end"
        title={t`Export this repertoire as a PGN file, or replace it from one`}
        items={[
          {
            label: t`Export as PGN`,
            icon: Download,
            onSelect: () => exporting.mutate(color),
            disabled: total === 0 || exporting.isPending,
          },
          {
            label: t`Import from PGN…`,
            icon: FileUp,
            onSelect: () => input.current?.click(),
          },
        ]}
      />
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        data-testid="repertoire-pgn-input"
        onChange={(event) => void picked(event.target.files)}
      />
      {readError ?? exporting.error?.message ? (
        <span role="alert" className="text-label text-blunder">
          {readError ?? exporting.error?.message}
        </span>
      ) : null}

      {chosen ? (
        <Frame
          labelledBy="repertoire-import-title"
          title={
            color === 'white' ? (
              <Trans>Replace your white repertoire?</Trans>
            ) : (
              <Trans>Replace your black repertoire?</Trans>
            )
          }
          description={
            total === 0 ? (
              <Trans>
                The moves in <span className="font-mono text-body">{file}</span> become this
                repertoire. It is empty now, so nothing is lost.
              </Trans>
            ) : (
              <Trans>
                The moves in <span className="font-mono text-body">{file}</span> become this
                repertoire. They are not added to what you have: they replace it.
              </Trans>
            )
          }
          onClose={close}
        >
          {total > 0 ? (
            <div className="flex flex-col gap-2 rounded-[0.5625rem] border border-blunder/28 bg-blunder/5 px-3 py-2.5">
              <p className="text-data font-semibold text-blunder">
                <Plural
                  value={total}
                  one="# move and its comment will be deleted."
                  other="All # moves and their comments will be deleted."
                />
              </p>
              <p className="text-data leading-relaxed text-soft">
                <Trans>
                  This cannot be undone. If you may want the current repertoire again, export
                  it first. The other colour's repertoire is not touched.
                </Trans>
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="self-start"
                onClick={() => exporting.mutate(color)}
                disabled={exporting.isPending}
              >
                <Download aria-hidden />
                <Trans>Export the current one first</Trans>
              </Button>
              {/* Said here as well as in the titlebar: that one is behind this dialog, and a
                  failed export beside "Delete and replace" must not look like it worked. */}
              {exporting.isError ? (
                <p role="alert" className="text-data leading-relaxed text-blunder">
                  <Trans>The export failed.</Trans> {exporting.error.message}
                </p>
              ) : null}
            </div>
          ) : null}

          {importing.isError ? (
            <p role="alert" className="text-data leading-relaxed text-blunder">
              <Trans>Nothing was changed.</Trans> {importing.error.message}
            </p>
          ) : null}

          <DialogFooter>
            <Button variant="secondary" size="sm" onClick={close} disabled={importing.isPending}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              variant={total > 0 ? 'destructive' : 'default'}
              size="sm"
              onClick={() => importing.mutate({ color, pgn: chosen.pgn })}
              disabled={importing.isPending}
            >
              {importing.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {total > 0 ? <Trans>Delete and replace</Trans> : <Trans>Import</Trans>}
            </Button>
          </DialogFooter>
        </Frame>
      ) : null}
    </>
  )
}
