import { Trans, useLingui } from '@lingui/react/macro'
import { Loader2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TextLink } from '@/components/ui/text-link'
import {
  useCancelMaiaDownload,
  useMaiaFill,
  useMaiaFillStatus,
  useMaiaModel,
  useMaiaModelSpeed,
  useSetUpMaia,
} from '@/lib/api/queries'
import type { MaiaModel, MaiaSize } from '@/lib/api/types'
import { formatCount, formatDecimal } from '@/lib/i18n/number'
import { useLocale } from '@/lib/i18n/I18nProvider'
import { manualUrl } from '@/lib/manual'

const MAIA_TEAM = 'https://www.maiachess.com'

/** `21 MB`: whole megabytes, because the owner compares three of them. */
const megabytes = (bytes: number) => `${formatCount(Math.round(bytes / 1_000_000))} MB`

/**
 * Setting up the built-in Maia: the three sizes, the download, and what is in use.
 *
 * Under Maia's switch in Settings › General and in the Human moves card on the Engines page,
 * which is why it draws no card of its own. The two are the same thing at two moments: the
 * first is where somebody turns Maia on, the second where they come back to change the size.
 *
 * The sizes stand open rather than behind a button (the owner chose this over a dialog and
 * over a single click, `docs/design/prototypes/set-up-maia.html`): what a bigger model costs
 * is the thing to know before pressing, and a dialog would have been one more step to it.
 * Once Maia is running they fold into one line.
 *
 * The time per game is measured on the server while the table is open, with made-up models of
 * the same sizes, so it is there before anything is downloaded. No figure from another
 * computer stands in for it: where the test fails the column is left out.
 *
 * Nothing at all is drawn where the owner's own Maia engine answers for human moves.
 */
export function MaiaSetup({ place }: { place: 'settings' | 'engines' }) {
  const model = useMaiaModel()
  const [changing, setChanging] = useState(false)

  if (!model.data) {
    return model.isPending ? <Skeleton className="h-12 w-full" /> : null
  }
  const { download, elsewhere, installed, other_engine: otherEngine } = model.data
  if (download) return <Downloading download={download} />
  if (installed && !changing) {
    return (
      <Ready
        installed={installed}
        model={model.data}
        place={place}
        onChange={() => setChanging(true)}
      />
    )
  }
  if (otherEngine) return null
  if (elsewhere && !installed) return <Elsewhere {...elsewhere} />
  return (
    <SizePicker
      model={model.data}
      onClose={installed ? () => setChanging(false) : undefined}
    />
  )
}

/** A heading, a sentence under it, and what to press: the shape of every state but the table. */
function Line({
  title,
  children,
  actions,
}: {
  title: ReactNode
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
        <h3 className="text-heading font-semibold text-ink">{title}</h3>
        <p className="text-label leading-[1.5] text-dim">{children}</p>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}

function SizePicker({ model, onClose }: { model: MaiaModel; onClose?: () => void }) {
  const { t } = useLingui()
  const name = useId()
  const setUp = useSetUpMaia()
  const speed = useMaiaModelSpeed()
  const [picked, setPicked] = useState<MaiaSize>(model.installed ?? 'small')
  const labels = useSizeLabels()
  const time = useTimePerGame()

  const chosen = model.sizes.find((entry) => entry.size === picked) ?? model.sizes[0]
  if (!chosen) return null
  const size = megabytes(chosen.bytes)
  const inUse = picked === model.installed

  return (
    <div className="flex flex-col gap-3" data-shot="maia-setup">
      <div className="flex flex-col gap-1">
        <h3 className="text-heading font-semibold text-ink">
          {onClose ? <Trans>Change the size</Trans> : <Trans>Set up Maia</Trans>}
        </h3>
        <p className="text-label leading-[1.5] text-dim">
          <Trans>
            Bigger models guess a little better and need a faster computer. You can change the
            size later.
          </Trans>
        </p>
      </div>
      {/* Narrower on a phone, where the time has to fit beside the rest: it is what decides. */}
      <Table className="max-md:[&_td]:px-1.5 max-md:[&_th]:px-1.5 max-md:[&_th]:tracking-normal max-md:[&_th]:normal-case">
        <TableHeader>
          <TableRow>
            <TableHead>
              <Trans>Size</Trans>
            </TableHead>
            <TableHead className="text-right">
              <Trans>Download</Trans>
            </TableHead>
            <TableHead className="text-right whitespace-normal">
              <Trans>Human moves it guesses right</Trans>
            </TableHead>
            {speed.isError ? null : (
              <TableHead className="text-right whitespace-normal">
                <Trans>Measured time per game</Trans>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {model.sizes.map((entry) => (
            <TableRow
              key={entry.size}
              data-state={entry.size === picked ? 'selected' : undefined}
              className="cursor-pointer"
              onClick={() => setPicked(entry.size)}
            >
              <TableCell>
                <label className="flex cursor-pointer items-center gap-2 font-medium text-ink">
                  <input
                    type="radio"
                    name={name}
                    checked={entry.size === picked}
                    onChange={() => setPicked(entry.size)}
                    className="size-3.5 flex-none accent-accent-teal"
                  />
                  <span className="flex flex-wrap gap-x-2">
                    {labels[entry.size]}
                    {entry.size === model.installed ? (
                      <span className="text-label font-normal text-dim">
                        <Trans>in use</Trans>
                      </span>
                    ) : null}
                  </span>
                </label>
              </TableCell>
              <TableCell className="text-right font-mono whitespace-nowrap">
                {megabytes(entry.bytes)}
              </TableCell>
              <TableCell className="text-right font-mono whitespace-nowrap">
                {formatDecimal(entry.guessed * 100)} %
              </TableCell>
              {speed.isError ? null : (
                <TableCell className="text-right font-mono whitespace-nowrap">
                  {speed.data ? (
                    time(speed.data.seconds[entry.size])
                  ) : (
                    <span className="font-sans text-dim">{t`testing…`}</span>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {speed.isError ? (
        <p className="text-label leading-[1.5] text-dim">
          <Trans>The speed could not be tested here. If you are unsure, take Small.</Trans>
        </p>
      ) : null}
      {setUp.isError ? (
        <p role="alert" className="text-label leading-[1.5] text-blunder">
          {setUp.error.message}
        </p>
      ) : model.error ? (
        <DownloadProblem error={model.error} />
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="min-w-[12rem] flex-1 text-label leading-[1.5] text-dim">
          <Trans>
            Made by the{' '}
            <TextLink href={MAIA_TEAM} external placement="inline">
              Maia team
            </TextLink>{' '}
            at the University of Toronto. Downloaded from{' '}
            <TextLink href={chosen.page} external placement="inline">
              Hugging Face
            </TextLink>
            .
          </Trans>
        </p>
        <div className="flex gap-2">
          {onClose ? (
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={inUse || setUp.isPending}
            onClick={() => setUp.mutate(picked, { onSuccess: onClose })}
          >
            {setUp.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {inUse ? <Trans>In use</Trans> : <Trans>Download {size}</Trans>}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** What went wrong with the last download, said for the person who can do something about it. */
function DownloadProblem({ error }: { error: NonNullable<MaiaModel['error']> }) {
  return (
    <p role="alert" className="text-label leading-[1.5] text-blunder">
      {error === 'network' ? (
        <Trans>The download stopped: huggingface.co could not be reached.</Trans>
      ) : error === 'damaged' ? (
        <Trans>
          The file that arrived is not the one Blunderbase expects, so it was deleted.
        </Trans>
      ) : error === 'disk_full' ? (
        <Trans>There is not enough free disk space for this size.</Trans>
      ) : error === 'disk' ? (
        <Trans>The file could not be saved in Blunderbase's data folder.</Trans>
      ) : (
        <Trans>Maia could not be set up. The log says why.</Trans>
      )}
    </p>
  )
}

function Downloading({ download }: { download: NonNullable<MaiaModel['download']> }) {
  const { t } = useLingui()
  const cancel = useCancelMaiaDownload()
  const labels = useSizeLabels()
  const label = labels[download.size]
  const received = formatCount(Math.floor(download.received / 1_000_000))
  const size = megabytes(download.bytes)
  return (
    <div className="flex flex-col gap-2.5">
      <Line
        title={<Trans>Downloading Maia</Trans>}
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            <Trans>Cancel</Trans>
          </Button>
        }
      >
        <Trans>
          {label}, {received} of {size}. You can leave this page.
        </Trans>
      </Line>
      <Progress
        role="progressbar"
        aria-label={t`Downloading Maia`}
        aria-valuemin={0}
        aria-valuemax={download.bytes}
        aria-valuenow={download.received}
        value={download.received}
        max={download.bytes}
      />
    </div>
  )
}

/**
 * Maia is running. In the settings it also offers the games that were analysed before it was,
 * which nobody would know to look for on the Analysis page the first time.
 */
function Ready({
  installed,
  model,
  place,
  onChange,
}: {
  installed: MaiaSize
  model: MaiaModel
  place: 'settings' | 'engines'
  onChange: () => void
}) {
  const labels = useSizeLabels()
  const label = labels[installed]
  const size = megabytes(model.sizes.find((entry) => entry.size === installed)?.bytes ?? 0)
  const change = (
    <Button type="button" variant="secondary" size="sm" onClick={onChange}>
      <Trans>Change size…</Trans>
    </Button>
  )
  // The size in use still is, so a change that did not work out is one line and not the table.
  const problem = model.error ? <DownloadProblem error={model.error} /> : null
  if (place === 'engines') {
    return (
      <div className="flex flex-col items-start gap-2">
        {change}
        {problem}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <Line
        title={<Trans>Maia is ready</Trans>}
        actions={
          <>
            {change}
            <OlderGames />
          </>
        }
      >
        <Trans>
          {label} model, {size}. New games get its predictions on their own.
        </Trans>
      </Line>
      {problem}
    </div>
  )
}

/** The same fill as on the Analysis page. Gone when no analysed game is without predictions. */
function OlderGames() {
  const status = useMaiaFillStatus()
  const fill = useMaiaFill()
  if (fill.isSuccess) {
    return (
      <p role="status" className="self-center text-label text-dim">
        <Trans>Your older games are in the queue.</Trans>
      </p>
    )
  }
  if (!status.data?.missing_games) return null
  return (
    <>
      {fill.isError ? (
        <p role="alert" className="self-center text-label text-blunder">
          {fill.error.message}
        </p>
      ) : null}
      <Button
        type="button"
        size="sm"
        disabled={fill.isPending}
        onClick={() => fill.mutate(undefined)}
      >
        {fill.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
        <Trans>Add to my older games</Trans>
      </Button>
    </>
  )
}

/** A Maia here would be no use to games that are analysed there, and would block them. */
function Elsewhere({ name, browser }: { name: string; browser: boolean }) {
  const { locale } = useLocale()
  return (
    <Line title={<Trans>Set up Maia</Trans>}>
      {browser ? (
        <Trans>
          Your games are analysed by the engine in your browser, and Maia cannot run there. It
          needs a Stockfish installed where Blunderbase runs.
        </Trans>
      ) : (
        <Trans>
          Your games are analysed on {name}, and Maia has to run on the same computer.
        </Trans>
      )}{' '}
      <TextLink href={manualUrl(locale, 'operate/engines#maia')} external placement="inline">
        <Trans>How to set it up</Trans>
      </TextLink>
    </Line>
  )
}

function useSizeLabels(): Record<MaiaSize, string> {
  const { t } = useLingui()
  return { small: t`Small`, medium: t`Medium`, large: t`Large` }
}

/** `~3 s`. Whole seconds: a short test is not better than that. */
function useTimePerGame(): (seconds: number) => string {
  const { t } = useLingui()
  return (seconds) => {
    if (seconds < 1) return '<1 s'
    if (seconds < 90) {
      const whole = Math.round(seconds)
      return `~${whole} s`
    }
    const minutes = Math.round(seconds / 60)
    return t`~${minutes} min`
  }
}
