/**
 * The Lichess box's connection line: who Blunderbase is signed in to Lichess as, and whether
 * new games are arriving live.
 *
 * It sits in the Lichess account box rather than on a settings page, because the thing it
 * changes is how that box's games arrive: signed in, a game lands a moment after it ends,
 * and the Sync button and the schedule become the fallback. So it says what the stream is
 * doing in the words of that box — live, connecting, refused — and when it is off, why: the
 * sign-in names an account the library has not synced yet (the stream only ever reports
 * that account's games), or Lichess is left out of syncing. That last one is read from the
 * box's own tick and beats what the stream last reported, so the line answers the click
 * rather than the worker letting go of the stream a moment later.
 *
 * A token pasted before the button existed still reads the explorer but carries no name,
 * so it is offered a reconnect rather than shown as connected to nobody.
 *
 * Its buttons are secondary faces: the box's own Sync is one, and the Accounts region's one
 * primary is Sync all. The stream's state is a status dot, green while games arrive live,
 * because blue is kept for interaction and choice.
 */
import { Trans, useLingui } from '@lingui/react/macro'

import { StatusDot } from '@/components/badges/StatusDot'
import { ConnectLichessButton } from '@/components/lichess/ConnectLichess'
import { Button } from '@/components/ui/button'
import { useDisconnectLichess, useLichessConnection, useSyncSchedule } from '@/lib/api/queries'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

export function LichessLive() {
  const { t } = useLingui()
  const capabilities = useRuntimeCapabilities()
  const connection = useLichessConnection()
  const schedule = useSyncSchedule()
  const disconnect = useDisconnectLichess()

  if (capabilities.read_only || !connection.data) return null
  const { connected, username, synced } = connection.data

  if (!connected || !username) {
    return (
      <div className="flex flex-col items-start gap-1.5 border-t border-edge pt-2">
        <p className="text-label leading-relaxed text-dim">
          {connected
            ? t`Connect again to import games as soon as they end.`
            : t`Connect Lichess to import games as soon as they end.`}
        </p>
        <ConnectLichessButton reconnect={connected} variant="secondary" />
      </div>
    )
  }

  const excluded = schedule.data?.disabled_sources?.includes('lichess') === true
  const stream = synced && excluded ? 'off' : connection.data.stream
  let status: string
  if (stream === 'live') status = t`Live: new games arrive as soon as they end.`
  else if (stream === 'connecting') status = t`Connecting to Lichess…`
  else if (stream === 'rejected') status = t`Lichess refused the connection.`
  else if (!synced) status = t`Sync ${username} once to import new games live.`
  else if (excluded) status = t`Live import is off while Lichess is left out of sync.`
  else status = t`Live import is off.`

  return (
    <div className="flex flex-col items-start gap-1.5 border-t border-edge pt-2">
      <div className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-label text-soft">
          <Trans>
            Connected as <span className="font-medium text-ink">{username}</span>
          </Trans>
        </span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => disconnect.mutate()}
          disabled={disconnect.isPending}
          title={disconnect.isPending ? t`Disconnecting` : undefined}
        >
          <Trans>Disconnect</Trans>
        </Button>
      </div>
      <p className="flex items-center gap-1.5 text-label text-dim" data-stream={stream}>
        <StatusDot
          tone={
            stream === 'live'
              ? 'healthy'
              : stream === 'connecting'
                ? 'waiting'
                : stream === 'rejected'
                  ? 'error'
                  : 'away'
          }
        />
        {status}
      </p>
      {stream === 'rejected' ? <ConnectLichessButton reconnect variant="secondary" /> : null}
      {disconnect.error ? (
        <p className="text-label text-blunder">{disconnect.error.message}</p>
      ) : null}
    </div>
  )
}
