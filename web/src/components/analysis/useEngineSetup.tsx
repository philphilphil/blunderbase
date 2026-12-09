import * as Dialog from '@radix-ui/react-dialog'
import { Trans, useLingui } from '@lingui/react/macro'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { demoAnalysis, DEMO_ENGINE_ID } from '@/lib/demo/analysis'

import { Button } from '@/components/ui/button'
import { createRunner, getRunnersStatus, listEngineRoles, setEngineRoles } from '@/lib/api/endpoints'
import { engineHosts } from '@/lib/engines/hosts'
import { browserRunner, browserRunnerSupport } from '@/lib/runner'
import { installBrowserRunner, whenBrowserEngineReady } from '@/lib/runner/install'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

/**
 * Keep the user's requested action until Stockfish has registered and can receive work.
 *
 * Only the analysis role is ever filled in: it is the one a search or a run falls back to
 * when nobody named an engine, and a browser engine cannot answer for human moves. A role
 * that already holds an engine is left alone — the owner assigned it, and a tab that set
 * up Stockfish to get past one refusal has no business overriding that.
 */
export function useEngineSetup() {
  const { t } = useLingui()
  const client = useQueryClient()
  const capabilities = useRuntimeCapabilities()
  const [pending, setPending] = useState<{
    resume: (engineId: number) => void
    dismiss?: () => void
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const epoch = useRef(0)
  useEffect(() => () => { epoch.current += 1 }, [])
  const support = browserRunnerSupport()

  // `close` and `show` are stable: callers keep them in effect dependency lists, and a
  // fresh identity every render would re-run those effects on every keystroke elsewhere.
  // Both touch only setState and the ref, so there is nothing for them to close over.
  const close = useCallback(() => {
    epoch.current += 1
    setPending(null)
    setBusy(false)
    setFailure(null)
  }, [])

  // `dismiss` is the caller's hook for the person saying no — Cancel, Escape, a click
  // outside, or leaving for Machines — as opposed to `close`, which also ends a setup that
  // worked. A caller holding something open behind the setup has to let go of it on a no,
  // or the next engine list that arrives would bring it back unasked.
  const show = useCallback((resume: (engineId: number) => void, dismiss?: () => void) => {
    epoch.current += 1
    setFailure(null)
    setPending({ resume, dismiss })
  }, [])

  const decline = () => {
    pending?.dismiss?.()
    close()
  }

  async function install() {
    if (!pending || busy) return
    const mine = epoch.current
    setBusy(true)
    setFailure(null)
    try {
      if (capabilities.read_only) {
        await demoAnalysis.install()
        if (mine !== epoch.current) return
        pending.resume(DEMO_ENGINE_ID)
        close()
        return
      }
      if (browserRunner.getSnapshot().runnerId === null) {
        await installBrowserRunner({ create: createRunner, start: (credential) => browserRunner.start(credential) })
      } else {
        browserRunner.resume()
      }
      await whenBrowserEngineReady(browserRunner)
      if (mine !== epoch.current) return
      const hosts = engineHosts(await getRunnersStatus())
      const host = hosts.find((entry) => entry.runnerId === browserRunner.getSnapshot().runnerId && entry.kind === 'uci' && entry.enabled)
      if (!host) throw new Error(t`Browser Stockfish did not register an engine.`)
      const roles = await listEngineRoles()
      if (!roles.roles.find((role) => role.role === 'analysis')?.configured) {
        await setEngineRoles({ analysis: host.engineId })
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ['engines'] }),
        client.invalidateQueries({ queryKey: ['runners'] }),
      ])
      if (mine !== epoch.current) return
      pending.resume(host.engineId)
      close()
    } catch (cause) {
      if (mine === epoch.current) setFailure(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (mine === epoch.current) setBusy(false)
    }
  }

  return {
    close,
    show,
    dialog: <Dialog.Root open={pending !== null} onOpenChange={(open) => { if (!open) decline() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="bb-fade-in fixed inset-0 z-50 bg-void/75" />
        <Dialog.Content className="bb-rise-in fixed left-1/2 top-1/2 z-50 w-[min(28rem,90vw)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-edge bg-elevated p-6 shadow-xl">
          <Dialog.Title className="text-heading font-semibold"><Trans>No engine is set up</Trans></Dialog.Title>
          <Dialog.Description className="mt-2 text-heading text-dim">
            {capabilities.read_only
              ? <Trans>Stockfish will run in this tab. Analysis results stay in your browser.</Trans>
              : <Trans>Set up browser Stockfish to start this analysis without leaving the page.</Trans>}
          </Dialog.Description>
          {!support.supported ? <p className="mt-3 text-heading text-blunder">{support.reason}</p> : null}
          {failure ? <p role="alert" className="mt-3 text-heading text-blunder">{failure}</p> : null}
          {/* The dialog footer's order: the way elsewhere on its own at the left, then Cancel
              (secondary) and the one primary last, right-aligned. */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary"><Link to="/settings/machines" onClick={decline}><Trans>Go to Machines</Trans></Link></Button>
            <span className="flex-1" />
            <Dialog.Close asChild><Button variant="secondary"><Trans>Cancel</Trans></Button></Dialog.Close>
            <Button
              disabled={busy || !support.supported}
              title={!support.supported ? (support.reason ?? undefined) : undefined}
              onClick={() => void install()}
            >
              {busy ? <Trans>Setting up Stockfish…</Trans> : <Trans>Set up browser engine</Trans>}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>,
  }
}
