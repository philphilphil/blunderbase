import { t as text } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Loader2, TriangleAlert } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api/client'
import { useResetSyncedGames } from '@/lib/api/queries'
import type { SyncedGamesReset } from '@/lib/api/types'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { useDialog } from '@/lib/ui/useDialog'
import { FormError, PasswordField } from '@/routes/auth/AuthScreen'
import { authErrorMessage } from '@/routes/auth/password'

/** Why the reset did not happen. A running sync is its own refusal; the rest is the password's. */
function resetErrorMessage(error: Error): string {
  if (error instanceof ApiError && error.error === 'sync_running') {
    return text`A sync is running. Stop it or wait until it is done.`
  }
  return authErrorMessage(error)
}

/**
 * The confirmation in front of resetting the synced games.
 *
 * It says what stays as plainly as what goes: a library usually holds games no sync can
 * bring back, and "reset" alone reads as if those went too.
 *
 * A server asks for its owner password again: being signed in is a session, not a decision.
 * Desktop has no persistent password and uses this explicit destructive dialog as the
 * confirmation.
 *
 * Its confirm is the one filled red button in the app's grammar (Cancel a secondary face
 * before it): the page's Reset is only the red outline, so the fill appears at the moment
 * of the decision and nowhere earlier.
 */
export function ResetSyncedGamesDialog({
  games,
  onClose,
  onDone,
}: {
  /** How many games are about to go, or undefined while the count is still loading. */
  games: number | undefined
  onClose: () => void
  onDone: (reset: SyncedGamesReset) => void
}) {
  const { t } = useLingui()
  const capabilities = useRuntimeCapabilities()
  const [password, setPassword] = useState('')
  const removal = useResetSyncedGames({ onSuccess: onDone })

  const dialog = useDialog(onClose)

  function submit(event: FormEvent) {
    event.preventDefault()
    if ((capabilities.password_auth && !password) || removal.isPending) return
    removal.mutate(capabilities.password_auth ? password : undefined)
  }

  const message = removal.isError ? resetErrorMessage(removal.error) : null

  return (
    <div
      // Below `md` the sheet starts near the top and the backdrop scrolls: the password
      // field brings the keyboard up, and a 12vh inset would push the buttons off-screen.
      className="bb-fade-in fixed inset-0 z-50 flex items-start justify-center bg-void/75 px-6 pt-[12vh] max-md:overflow-y-auto max-md:px-4 max-md:pt-6 max-md:pb-6"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-synced-games-title"
        tabIndex={-1}
        className="bb-card bb-rise-in flex w-full max-w-[26rem] flex-col gap-4 px-5 py-5 shadow-[0_1rem_3rem_var(--bb-shadow)] outline-none"
      >
        <div className="flex flex-col gap-1.5">
          <h2 id="reset-synced-games-title" className="flex items-center gap-2 text-heading font-semibold text-ink">
            <TriangleAlert className="size-3.5 text-blunder" aria-hidden />
            <Trans>Reset synced games</Trans>
          </h2>
          <div className="flex flex-col gap-2 text-data leading-[1.65] text-dim">
            {/* Whole sentences rather than a count glued to a tail: which of them is on
                screen turns on whether the games have been counted yet. */}
            <p>
              {games === undefined ? (
                <Trans>
                  This deletes your games from Lichess, Chess.com and FICS, with their analysis,
                  pinned lines, symbols and notes about a whole game. There is no undo.
                </Trans>
              ) : (
                <Plural
                  value={games}
                  one="This deletes your # game from Lichess, Chess.com and FICS, with its analysis, pinned lines, symbols and notes about the whole game. There is no undo."
                  other="This deletes your # games from Lichess, Chess.com and FICS, with their analysis, pinned lines, symbols and notes about a whole game. There is no undo."
                />
              )}
            </p>
            <p>
              <Trans>
                PGN imports, correspondence games, model games and position notes stay.
              </Trans>
            </p>
            <p>
              <Trans>
                The next sync of each account brings its games back and analyses them again. In a
                collection you will find only those its rule matches, including any you took out.
              </Trans>
            </p>
          </div>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {capabilities.password_auth ? (
            <PasswordField
              id="reset-synced-games-password"
              label={t`Your password`}
              value={password}
              onChange={(value) => {
                setPassword(value)
                removal.reset()
              }}
              autoComplete="current-password"
              autoFocus
              invalid={Boolean(message)}
            />
          ) : null}
          {message ? <FormError>{message}</FormError> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="submit"
              variant="destructive"
              autoFocus={!capabilities.password_auth}
              disabled={(capabilities.password_auth && !password) || removal.isPending}
              title={
                capabilities.password_auth && !password ? t`Type your password first` : undefined
              }
            >
              {removal.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              <Trans>Delete them</Trans>
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
