import { useMemo } from 'react'

import { featureOn } from '@/lib/api/appSettings'
import { useAppSettings } from '@/lib/api/queries'
import { inDesktopShell } from '@/lib/desktop/shell'

/**
 * Which optional features the owner has switched on under Settings › General › Features.
 *
 * One reading of the deployment's settings for every place that hides something behind a
 * switch — the rail, the palette, the routes, the Board — so they cannot disagree
 * about what "on" means. It is the same `GET /settings` the settings pages edit, not a
 * second channel: a save there lands in this query's cache and every one of them follows.
 *
 * `loaded` is false until the settings have arrived. A route deciding whether to redirect
 * waits for it; a rail deciding whether to draw a row does not need to, since off is what
 * a row shows while it waits. The answer is memoised on the settings, so a list built from
 * it is rebuilt when a switch moves and not on every render.
 */
export function useFeatures() {
  const data = useAppSettings().data
  // A link to a note would open only on the machine it was copied on, so the desktop app has
  // no note sharing, whatever a library restored from a server says about the switches.
  const desktop = inDesktopShell()
  return useMemo(() => {
    const noteSharing = !desktop && featureOn(data, 'note_sharing_enabled')
    return {
      loaded: data !== undefined,
      correspondence: featureOn(data, 'correspondence_enabled'),
      // Also what the Board shows of the assistant — its comment, the session card, the
      // queue of positions it pushed. The Board itself has no switch: it is always there.
      assistant: featureOn(data, 'assistant_enabled'),
      // Also whether the Board's position panel has a Repertoire section.
      repertoire: featureOn(data, 'repertoire_enabled'),
      // Every place Maia shows: its pane and arrow on a game, its levels and passes, its
      // role and its engines. The stored predictions wait on the server for the switch.
      maia: featureOn(data, 'maia_enabled'),
      noteSharing,
      // The second step of sharing, never on without the first, as on the server.
      notePreviews: noteSharing && featureOn(data, 'note_previews_enabled'),
    }
  }, [data, desktop])
}

export type Features = ReturnType<typeof useFeatures>
