import { Trans, useLingui } from '@lingui/react/macro'
import { AppWindow, Loader2, Play, Square, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { StatusDot } from '@/components/badges/StatusDot'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api/client'
import { useCreateRunner, useDeleteRunner } from '@/lib/api/queries'
import type { RunnerResponse } from '@/lib/api/types'
import {
  browserRunner,
  browserRunnerSupport,
  useBrowserRunner,
} from '@/lib/runner'

import { installBrowserRunner } from '@/lib/runner/install'

import { engineLabel, hasEngine, statusLabel } from './browserRunner'
import { browserDot, browserMachineName } from './machines'
import { PaneHeader } from './PaneHeader'

/**
 * This browser's pane on Settings › Engines: installing its engine takes one press and no
 * yaml, and this is where that press is.
 *
 * It is a machine of its own in the list rather than one more runner read off
 * `/runners/status`, because the *installing* is the whole difference. Every other machine
 * was set up by hand — mint a token, copy a yaml over, edit engine paths, start a process —
 * while a browser needs none of it: the engine ships with the app, the token is minted and
 * stored by this component, and the socket is dialled from the page. Once installed it
 * registers exactly like any other runner and would otherwise show up a second time among
 * the remote runners, which is why `machineList` keeps this browser's own id out of them.
 * The list shows it before anything is installed, so this pane is where the install is
 * offered.
 *
 * It was a collapsible card on the Machines page; the list beside the pane carries its dot
 * and slots now, so the pane is everything the card's detail and actions were, open.
 *
 * Two things this component is careful about.
 *
 * **Uninstall revokes before it forgets.** The token is a bearer credential that exists on
 * the server whether or not this browser still holds a copy; clearing `localStorage` alone
 * would leave a live runner row nobody can reach, holding queue work that only it is
 * eligible for, and an engine row the owner cannot delete (the Engines page refuses a
 * runner-bound row on purpose). So `DELETE /runners/{id}` goes first and the local copy is
 * dropped only once the server has agreed — with the one exception that a 404 means the row
 * is already gone and the copy is then simply stale.
 *
 * **The name is proposed, not owned.** Runner names are unique, so a second browser on the
 * same machine would collide; the install retries with a numbered suffix rather than making
 * the owner type a name for something that should be one press.
 *
 * Its controls follow the app's grammar: Install is the pane's one primary; Start and Stop
 * are secondary faces; Uninstall… is the red outline, set apart after them, and only its
 * confirm (after Cancel) is the filled red.
 */
export function BrowserRunnerPane({
  runner,
}: {
  /** This browser's own row from `/runners/status`, once installed — for slots and queue. */
  runner?: RunnerResponse
}) {
  const { t } = useLingui()
  const state = useBrowserRunner()
  const support = browserRunnerSupport()
  const create = useCreateRunner()
  const remove = useDeleteRunner()
  const [failure, setFailure] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const installed = state.runnerId !== null
  const busy = create.isPending || remove.isPending

  async function install() {
    setFailure(null)
    try {
      await installBrowserRunner({
        create: (body) => create.mutateAsync(body),
        start: (credential) => browserRunner.start(credential),
      })
    } catch (cause) {
      setFailure(message(cause))
    }
  }

  async function uninstall() {
    setFailure(null)
    setConfirmRemove(false)
    const runnerId = state.runnerId
    if (runnerId === null) {
      browserRunner.forget()
      return
    }
    try {
      await remove.mutateAsync(runnerId)
    } catch (cause) {
      // Already gone server-side: the local copy is stale, and keeping it would leave the
      // owner with an install button that will not appear and a token that cannot connect.
      if (!(cause instanceof ApiError && cause.status === 404)) {
        const reason = message(cause)
        setFailure(t`${reason} — the token was kept, so nothing is orphaned`)
        return
      }
    }
    browserRunner.forget()
  }

  const caption = !support.supported
    ? (support.reason ?? t`unsupported`)
    : !installed
      ? t`not installed`
      : statusLabel(state).label
  const unsupportedReason = support.reason
  const runnerName = installed ? state.runnerName : null
  const used = runner ? runner.busy + runner.streams : 0
  const total = runner?.slots ?? 0

  return (
    <section data-testid="browser-pane" className="flex flex-col gap-4">
      <PaneHeader
        dot={browserDot(state, support)}
        title={browserMachineName()}
        caption={
          <>
            {runnerName ? (
              <>
                <span className="truncate">{runnerName}</span>
                <span aria-hidden>·</span>
              </>
            ) : null}
            <span>{caption}</span>
          </>
        }
        status={
          installed && runner ? (
            <Trans>
              {used} of {total} in use
            </Trans>
          ) : null
        }
      />

      {!support.supported ? (
        <p className="text-label leading-[1.6] text-dim">
          <Trans>
            {unsupportedReason}. Everything else on this page works as it always did — engines
            on this host, and runners on other machines.
          </Trans>
        </p>
      ) : !installed ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-label leading-[1.6] text-dim">
            <Trans>
              Nothing is installed here. The engine and its network are about 15 MB and are served
              by Blunderbase itself, so nothing is fetched from anywhere else — and the token this
              creates lives in this browser only.
            </Trans>
          </p>
          <Button type="button" size="sm" disabled={busy} onClick={() => void install()}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <AppWindow aria-hidden />}
            <Trans>Install browser Stockfish</Trans>
          </Button>
          {failure ? <p className="text-label text-blunder">{failure}</p> : null}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {hasEngine(state) ? (
              // A fact, so no box around it: the dot and the engine it names.
              <div className="flex items-center gap-2">
                <StatusDot tone="healthy" />
                <span className="truncate font-mono text-label text-body">
                  {engineLabel(state)}
                </span>
              </div>
            ) : (
              <p className="text-label text-dim">
                <Trans>
                  The engine has not started yet. It lives in this browser rather than at a path —
                  there is nothing on a filesystem to point at.
                </Trans>
              </p>
            )}

            {!state.isolated && hasEngine(state) ? (
              <p className="text-label leading-[1.6] text-mistake">
                <Trans>
                  This page is not cross-origin isolated, so the engine gets one thread instead of
                  several. Blunderbase sends the headers that ask for isolation; a reverse proxy in
                  front of it is the usual reason they do not arrive.
                </Trans>
              </p>
            ) : null}

            {state.refused.map((engine) => {
              const refusedName = engine.name
              const refusedReason = engine.reason
              return (
                <p key={engine.name} className="text-label leading-[1.6] text-mistake">
                  <Trans>
                    The server refused {refusedName}: {refusedReason}
                  </Trans>
                </p>
              )
            })}

            {state.error ? (
              <p
                className={
                  state.phase === 'refused'
                    ? 'text-label leading-[1.6] text-blunder'
                    : 'text-label leading-[1.6] text-dim'
                }
              >
                {state.error.message}
              </p>
            ) : null}
            {failure ? <p className="text-label text-blunder">{failure}</p> : null}
          </div>

          {/* Start or Stop first, Uninstall… set apart at the other end; its confirm takes
              the whole row. */}
          <div className="flex items-center gap-2 border-t border-hairline pt-3 max-md:flex-wrap">
            {confirmRemove ? (
              <>
                <div className="flex-1" />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setConfirmRemove(false)}
                >
                  <Trans>Cancel</Trans>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void uninstall()}
                >
                  {remove.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  <Trans>Revoke and uninstall</Trans>
                </Button>
              </>
            ) : (
              <>
                {state.phase === 'off' || state.phase === 'refused' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => browserRunner.resume()}
                  >
                    <Play aria-hidden />
                    <Trans>Start</Trans>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => browserRunner.stop()}
                  >
                    <Square aria-hidden />
                    <Trans>Stop</Trans>
                  </Button>
                )}
                <div className="flex-1" />
                <Button
                  type="button"
                  size="sm"
                  variant="destructive-outline"
                  onClick={() => setConfirmRemove(true)}
                >
                  <Trash2 aria-hidden />
                  <Trans>Uninstall…</Trans>
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
