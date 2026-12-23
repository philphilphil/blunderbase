import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { completeUpdate, featureOn, type FeatureKey } from '@/lib/api/appSettings'
import { useAppSettings, useSaveAppSettings } from '@/lib/api/queries'
import { inDesktopShell } from '@/lib/desktop/shell'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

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
