import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Check, Loader2, Pencil, Trash2, X } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDeleteRunner, useUpdateRunner } from '@/lib/api/queries'
import type { RunnerResponse } from '@/lib/api/types'
import { relative } from '@/lib/mcp/status'
import { cn } from '@/lib/utils'

import { MachineEngineList } from './MachineEngineList'
import { PaneHeader } from './PaneHeader'
import { runnerDot } from './machines'
import { MAX_AT_ONCE, canStream, slotShares, statusLabel } from './runners'

/**
 * A remote runner's pane on Settings › Engines: its connection and how much it runs, the
 * engines it advertised, and editing and revoking it.
 *
 * **Runs at once** is set here, under the name the local machine's pane gives the same
 * number. The runner may still limit itself to less in its `runner.yaml`. The lower number
 * counts and is the one every figure here uses, and a line says which of the two holds it
 * down: a raised number that changed nothing without a word was the complaint. A browser tab
 * runs one job by its nature, so for one there is no number to set.
 *
 * It was a collapsible card on a Machines page of its own, collapsed to connection and slot
 * health so several hosts stayed scannable. The list beside the pane does that scanning now
 * — each runner a heading row with its dot and what is running, its engines under it — so the
 * pane is simply all of it, open, with each advertised engine a link to its editor.
 *
 * Revoke keeps its inline, two-click confirmation rather than a dialog — this codebase
 * confirms in place everywhere else (`EngineDetail`, `BrowserRunnerPane`). The first press
 * is the red outline ("Revoke…", it asks before it acts); the filled red is only the
 * confirm, after Cancel, the way every confirmation in the app is drawn. The edit form's
 * Cancel comes before its Save, which is the form's one primary.
 */
export function RunnerPane({
  runner,
  onRevoked,
}: {
  runner: RunnerResponse
  /** The runner is gone; the page selects something that still exists. */
  onRevoked: () => void
}) {
  const { t } = useLingui()
  const configured = runner.slots_configured ?? runner.slots
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(runner.name)
  const [slots, setSlots] = useState(String(configured))
  const [confirmRevoke, setConfirmRevoke] = useState(false)

  const update = useUpdateRunner({ onSuccess: () => setEditing(false) })
  const revoke = useDeleteRunner({ onSuccess: onRevoked })

  function open() {
    setName(runner.name)
    setSlots(String(configured))
    setEditing(true)
  }

  const count = Number.parseInt(slots, 10)
  // A number set before there was a most must not stand in the way of a new name.
  const invalid = !name.trim()
    ? t`A runner needs a name`
    : count !== configured && !(count >= 1 && count <= MAX_AT_ONCE)
      ? t`A runner takes 1 to ${MAX_AT_ONCE} jobs at once`
      : undefined

  /**
   * Only what changed is sent — `RunnerUpdate` applies exactly the fields it is given, and
   * a cap lowered below what is in flight is honoured for the next dispatch rather than by
   * taking a search away.
   */
  function save() {
    const body: { name?: string; slots?: number } = {}
    if (name.trim() !== runner.name) body.name = name.trim()
    if (count !== configured) body.slots = count
    if (Object.keys(body).length === 0) {
      setEditing(false)
      return
    }
    update.mutate({ id: runner.id, body })
  }

  const status = statusLabel(runner)
  const shares = slotShares(runner)
  const streamable = canStream(runner)
  const runnerName = runner.name
  const free = runner.free_slots
  const queued = runner.queued_eligible
  const busy = runner.busy
  const streams = runner.streams
  const seen = relative(runner.last_seen_at)
  const used = runner.busy + runner.streams
  const total = runner.slots

  return (
    <section data-testid="runner-pane" className="flex flex-col gap-4">
      <PaneHeader
        dot={runnerDot(runner)}
        title={runner.name}
        caption={
          <>
            <span>
              <Trans>Remote runner</Trans>
            </span>
            <span aria-hidden>·</span>
            <span>{status.label}</span>
          </>
        }
        status={
          <Trans>
            {used} of {total} in use
          </Trans>
        }
      />

      <div className={cn('flex gap-2 max-md:flex-wrap', editing ? 'items-end' : 'items-center')}>
        {editing ? (
          <>
            <div className="flex w-44 flex-col gap-1.5">
              <Label htmlFor="runner-name">
                <Trans>Name</Trans>
              </Label>
              <Input
                id="runner-name"
                value={name}
                spellCheck={false}
                inputSize="sm"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {runner.browser ? null : (
              <div className="flex w-36 flex-col gap-1.5">
                <Label htmlFor="runner-slots">
                  <Trans>Runs at once</Trans>
                </Label>
                <Input
                  id="runner-slots"
                  value={slots}
                  inputMode="numeric"
                  inputSize="sm"
                  className="font-mono"
                  onChange={(event) => setSlots(event.target.value)}
                />
              </div>
            )}
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)}>
              <X aria-hidden />
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={invalid !== undefined || update.isPending}
              title={invalid}
              onClick={save}
            >
              {update.isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Check aria-hidden />
              )}
              <Trans>Save</Trans>
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={t`Edit ${runnerName}`}
              onClick={open}
            >
              <Pencil aria-hidden />
              <Trans context="button">Edit</Trans>
            </Button>
            <div className="flex-1" />
            {runner.version ? (
              <span className="font-mono text-meta text-dim">{runner.version}</span>
            ) : null}
            <span className="text-meta text-faint">
              <Trans>last seen {seen}</Trans>
            </span>
          </>
        )}
      </div>

      {update.isError ? <p className="text-label text-blunder">{update.error.message}</p> : null}

      {total < configured && !runner.browser ? (
        <p className="text-label leading-[1.6] text-mistake">
          <Trans>
            Set to {configured}, but the runner itself allows only {total}. Raise slots in its
            runner.yaml and restart it.
          </Trans>
        </p>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <div className="h-[0.1875rem] flex-1 overflow-hidden rounded-sm bg-track">
            <div className="flex h-full">
              <div className="bg-accent-teal" style={{ width: `${shares.busy}%` }} />
              <div className="bg-deep" style={{ width: `${shares.streams}%` }} />
            </div>
          </div>
          <span className="text-label text-dim-2">
            <Trans>
              {free} free · {queued} queued here
            </Trans>
          </span>
        </div>
        <p className="text-meta text-faint">
          <Trans>
            <Plural value={busy} one="# queue run" other="# queue runs" /> and{' '}
            <Plural value={streams} one="# analysis board" other="# analysis boards" /> are
            running.
          </Trans>
        </p>
      </div>

      <div className="flex flex-col gap-px border-t border-hairline pt-3">
        <h3 className="mb-1 text-label font-medium text-dim">
          <Trans>Advertised engines</Trans>
        </h3>
        <MachineEngineList
          engines={runner.engines}
          streamable={streamable}
          connected={runner.connected}
        />
      </div>

      <div className="flex flex-col gap-1.5 border-t border-hairline pt-3">
        {/* The confirm sentence and its two buttons need a second line on a phone. */}
        <div className="flex items-center gap-2 max-md:flex-wrap max-md:justify-end">
          {confirmRevoke ? (
            <>
              <span className="flex-1 text-label leading-[1.6] text-blunder">
                <Trans>
                  Revoking closes the link, deletes the engines it advertised and hands its
                  running work back to the queue with the attempt refunded. The token stops
                  working; a new one means a new runner.
                </Trans>
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setConfirmRevoke(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(runner.id)}
              >
                {revoke.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                <Trans context="button">Revoke</Trans>
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                onClick={() => setConfirmRevoke(true)}
              >
                <Trash2 aria-hidden />
                <Trans context="button">Revoke…</Trans>
              </Button>
              <div className="flex-1" />
            </>
          )}
        </div>
        {/*
          Outside the branches: a refused DELETE leaves the row confirming, and a click
          that appears to have done nothing is the one that most needs a reason next to it.
        */}
        {revoke.isError ? <p className="text-label text-blunder">{revoke.error.message}</p> : null}
      </div>
    </section>
  )
}
