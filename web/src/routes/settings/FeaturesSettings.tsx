import { Trans, useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { completeUpdate, featureOn, type FeatureKey } from '@/lib/api/appSettings'
import { useAppSettings, useMaiaModel, useMaiaPredictions, useSaveAppSettings } from '@/lib/api/queries'
import type { MaiaPredictionsDeleted } from '@/lib/api/types'
import { inDesktopShell } from '@/lib/desktop/shell'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import { MaiaSetup } from '@/routes/engines/MaiaSetup'
import { fileSize } from '@/routes/import/format'

import { DeletePredictionsDialog } from './DeletePredictionsDialog'
import { SettingCard } from './SettingCard'

interface Feature {
  key: FeatureKey
  title: ReactNode
  /** The switch's accessible name: the card's title says the same to a sighted reader. */
  label: string
  description: ReactNode
  /** A step of the feature above it, drawn set in under that one. */
  step?: boolean
}

/**
 * The **Features** section of Settings › General: the parts of Blunderbase that are not
 * needed to import and read games, each off until the owner turns it on. It was a page of
 * its own (`/settings/features`, which now lands on this section); three switches did not
 * need one, and the rail a row less.
 *
 * A first run that showed everything at once was a first run where nothing stood out, so
 * correspondence mode, the AI assistant and the repertoire start off on a fresh installation
 * and this is the one place they are turned on — a row each, with one sentence on what
 * it gives you. An installation from before the page existed was in use with the assistant,
 * and kept it on when it upgraded; one that held a repertoire kept that too.
 *
 * The rows are `SettingCard`s, the shape of General and Account, rather than a form with a
 * Save: each switch is a whole decision on its own and takes effect as it is thrown — the
 * rail, the palette and the routes follow the settings query this writes. The write is
 * still the whole settings record (`completeUpdate`), because `PUT /settings` is a replace.
 *
 * The assistant's row is there only where this installation serves MCP at all; the public
 * demo does not, and a switch for a door that does not exist would be a lie.
 *
 * Maia's row is followed by its setup while the switch is on (`MaiaSetup`): the switch says
 * that you want it, and the model it needs is one more click right there. It is followed by a Delete while the switch is off and predictions are still stored
 * (`StoredPredictions`): off only hides them, so that on brings them straight back, and an
 * owner who is done with Maia gets the space back here.
 *
 * Note sharing is two steps, because they are two different decisions. The first only adds an
 * icon, and what it copies still asks for the password; the second lets anyone holding a
 * copied link read that note without it. So the second is a row of its own, set in under the
 * first and there only while the first is on, and its sentence says who can then see what.
 * Neither is offered in the desktop app, where a link would open on that machine alone.
 */
export function FeaturesSettings() {
  const { t } = useLingui()
  const settings = useAppSettings()
  const save = useSaveAppSettings()
  const capabilities = useRuntimeCapabilities()
  const demo = capabilities.read_only

  if (!settings.data) {
    return (
      settings.isPending ? (
        <Skeleton className="h-28 w-full" data-testid="settings-loading" />
      ) : (
        <div className="rounded-md border border-blunder/28 bg-blunder/5 px-3 py-2.5">
          <p className="text-data text-blunder">
            <Trans>The settings could not be read.</Trans>
          </p>
          <p className="mt-1 font-mono text-label text-blunder/80">{settings.error?.message}</p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-2.5"
            onClick={() => void settings.refetch()}
          >
            <Trans>Try again</Trans>
          </Button>
        </div>
      )
    )
  }

  const stored = settings.data
  // While a save is on its way the switch shows where it is going, so a click is answered
  // at once rather than when the server is.
  const pending = save.isPending ? save.variables : undefined
  const on = (key: FeatureKey) =>
    pending && pending[key] !== undefined ? pending[key] === 1 : featureOn(stored, key)

  const features: Feature[] = [
    {
      key: 'correspondence_enabled',
      title: <Trans>Correspondence</Trans>,
      label: t`Correspondence`,
      description: (
        <Trans>
          Games played over days or weeks, each with a tree of candidate lines your engines
          search; adds Correspondence to the sidebar, with the games waiting on your move.
        </Trans>
      ),
    },
    ...(capabilities.mcp
      ? [
          {
            key: 'assistant_enabled' as const,
            title: <Trans>AI assistant</Trans>,
            label: t`AI assistant`,
            description: (
              <Trans>
                Lets Claude or any MCP client read this database the way the app does, with
                keys you mint under Settings › AI / MCP, which this adds; adds its panels to
                the Board, which it can drive while you talk.
              </Trans>
            ),
          },
        ]
      : []),
    {
      key: 'repertoire_enabled',
      title: <Trans>Repertoire</Trans>,
      label: t`Repertoire`,
      description: (
        <Trans>
          One tree of the openings you mean to play as White and one as Black, built by playing
          the moves, with a comment on each; adds Repertoire to the sidebar and to the Board's
          position panel. It has no drills.
        </Trans>
      ),
    },
    {
      key: 'maia_enabled',
      title: <Trans>Maia</Trans>,
      label: t`Maia`,
      description: (
        <Trans>
          Predicts the moves people of a given rating play, and shows them on your games beside
          the engine's lines.
        </Trans>
      ),
    },
    ...(inDesktopShell()
      ? []
      : [
          {
            key: 'note_sharing_enabled' as const,
            title: <Trans>Note sharing</Trans>,
            label: t`Note sharing`,
            description: (
              <Trans>
                Adds an icon to your saved notes that copies a link. It opens the note where you
                copied it, on the Notes page or in its game, and reading it there takes your
                password.
              </Trans>
            ),
          },
        ]),
    ...(!inDesktopShell() && on('note_sharing_enabled')
      ? [
          {
            key: 'note_previews_enabled' as const,
            title: <Trans>Link previews</Trans>,
            label: t`Link previews`,
            step: true,
            description: (
              <Trans>
                Copied links show the board and the start of the note in chat apps. Anyone who
                has a copied link can see that note and its position without the password, and
                nothing else.
              </Trans>
            ),
          },
        ]
      : []),
  ]

  return (
    <>
      {features.map((feature) => (
        // The assistant's row is what the tour's last step points at while the assistant
        // is off: its own page (Settings › AI / MCP) is only there once this is thrown.
        <div
          key={feature.key}
          data-tour={feature.key === 'assistant_enabled' ? 'assistant' : undefined}
          className={feature.step ? 'ml-6' : undefined}
        >
          <SettingCard title={feature.title} description={feature.description}>
            <Switch
              checked={on(feature.key)}
              disabled={save.isPending}
              onCheckedChange={(next) =>
                save.mutate({ ...completeUpdate(stored), [feature.key]: next ? 1 : 0 })
              }
              label={feature.label}
              hideLabel
            />
          </SettingCard>
          {feature.key !== 'maia_enabled' || save.isPending || demo ? null : on('maia_enabled') ? (
            <div className="mt-2 ml-6 empty:hidden max-md:ml-0">
              <MaiaSetupCard />
            </div>
          ) : (
            <StoredPredictions />
          )}
        </div>
      ))}
      {save.isError ? (
        <p role="alert" className="text-label text-blunder">
          {save.error.message}
        </p>
      ) : null}
    </>
  )
}

/** The setup in a card of its own, and no empty card where there is nothing to set up. */
function MaiaSetupCard() {
  const model = useMaiaModel()
  const { other_engine: own, installed, download } = model.data ?? {}
  if (model.isError || (own && !installed && !download)) return null
  return (
    <Card className="p-3.5">
      <MaiaSetup place="settings" />
    </Card>
  )
}

/**
 * What Maia left behind, set in under its switch: how much it takes, and the way to be rid of
 * it. Nothing at all where nothing is stored, which is every installation that never had a
 * Maia. After a delete it says what became of the space, because the library file can only be
 * rewritten smaller where the disk has room for a second copy of it.
 */
function StoredPredictions() {
  const { read_only: demo } = useRuntimeCapabilities()
  const predictions = useMaiaPredictions({ enabled: !demo })
  const [asking, setAsking] = useState(false)
  const [deleted, setDeleted] = useState<MaiaPredictionsDeleted | null>(null)

  if (deleted) {
    const size = fileSize(deleted.bytes)
    return (
      <p role="status" className="mt-2 ml-6 text-label leading-[1.5] text-dim">
        {deleted.compacted ? (
          <Trans>Deleted {size} of predictions.</Trans>
        ) : (
          <Trans>
            Deleted {size} of predictions. The library file keeps its size for now, because the
            disk has no room to rewrite it; new games use the space.
          </Trans>
        )}
      </p>
    )
  }
  if (!predictions.data || predictions.data.positions === 0) return null
  const size = fileSize(predictions.data.bytes)
  return (
    <div className="mt-2 ml-6">
      <SettingCard
        title={<Trans>Stored predictions</Trans>}
        description={
          <Trans>{size} from when Maia was on. They come back when you switch it on again.</Trans>
        }
      >
        <Button
          type="button"
          variant="destructive-outline"
          size="sm"
          onClick={() => setAsking(true)}
        >
          <Trans>Delete…</Trans>
        </Button>
      </SettingCard>
      {asking ? (
        <DeletePredictionsDialog
          size={size}
          onClose={() => setAsking(false)}
          onDone={(result) => {
            setAsking(false)
            setDeleted(result)
          }}
        />
      ) : null}
    </div>
  )
}
