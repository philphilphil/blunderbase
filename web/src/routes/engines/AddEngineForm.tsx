import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useMutation } from '@tanstack/react-query'
import { Check, Loader2, Plus, Search } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { probeEngine } from '@/lib/api/endpoints'
import { useAddEngine } from '@/lib/api/queries'
import type { EngineKind, EngineResponse, ProbeResponse } from '@/lib/api/types'
import { useFeatures } from '@/lib/features'

/**
 * Add an engine by path.
 *
 * The backend probes on the way in and refuses a binary it cannot start, so the Probe
 * button is not a formality: it is the same check, run early, with the engine's own name
 * and option count as the receipt.
 *
 * Kind is the only thing the form says about what the engine is *for*, and it says it in
 * the owner's words rather than the protocol's — a normal engine, or one that plays like a
 * person. Which job it does is not asked here: a new engine fills any role still empty
 * (`services.engines.assign_default_roles`), and the rest is decided under "What runs what"
 * where both roles are seen together.
 *
 * The footer is every form's: Cancel as a secondary face, then the one primary, Add engine.
 * Cancel had been a bare word in the head, where it read as a caption.
 */
export function AddEngineForm({
  onAdded,
  onCancel,
}: {
  onAdded: (engine: EngineResponse) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  // A Maia is added once Maia is switched on (Settings › Features).
  const { maia } = useFeatures()
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const [kind, setKind] = useState<EngineKind>('uci')
  const [invalid, setInvalid] = useState<string | null>(null)

  const probe = useMutation<ProbeResponse, Error, void>({
    mutationFn: () => probeEngine({ path: path.trim(), kind }),
    onSuccess: (result) => {
      if (!name.trim() && result.name) setName(result.name.slice(0, 64))
    },
  })
  const add = useAddEngine({ onSuccess: onAdded })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !path.trim()) {
      setInvalid(t`an engine needs a name and a path`)
      return
    }
    setInvalid(null)
    add.mutate({ name: name.trim(), path: path.trim(), kind, enabled: true })
  }

  const declared = probe.data?.options?.length ?? 0

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-xl border border-line bg-panel px-3.5 py-3.5"
    >
      <h2 className="text-data font-semibold text-ink">
        <Trans>Add an engine</Trans>
      </h2>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="add-engine-path">
          <Trans>Path</Trans>
        </Label>
        <div className="flex gap-2">
          <Input
            id="add-engine-path"
            value={path}
            spellCheck={false}
            autoComplete="off"
            className="font-mono"
            placeholder="/opt/homebrew/bin/stockfish"
            onChange={(event) => {
              setPath(event.target.value)
              probe.reset()
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!path.trim() || probe.isPending}
            title={!path.trim() ? t`Type a path first` : undefined}
            onClick={() => probe.mutate()}
          >
            {probe.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
            <Trans>Probe</Trans>
          </Button>
        </div>
      </div>

      {probe.isError ? (
        <div className="rounded-md border border-blunder/28 bg-blunder/5 px-3 py-2.5">
          <p className="text-data text-blunder">
            <Trans>That binary could not be started.</Trans>
          </p>
          <p className="mt-1 font-mono text-label leading-[1.5] text-blunder/80">
            {probe.error.message}
          </p>
        </div>
      ) : null}

      {probe.isSuccess ? (
        <div className="flex items-center gap-2.5 rounded-md border border-good/30 bg-good/8 px-3 py-2">
          <Check className="size-3.5 flex-none text-good" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-mono text-data text-good">
            {probe.data.name ?? t`unnamed engine`}
          </span>
          <span className="font-mono text-label text-good/70 tabular">
            <Plural value={declared} one="# option" other="# options" />
          </span>
        </div>
      ) : null}

      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_11.25rem]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-engine-name">
            <Trans>Name</Trans>
          </Label>
          <Input
            id="add-engine-name"
            value={name}
            spellCheck={false}
            placeholder="Stockfish 17"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-engine-kind">
            <Trans>Kind</Trans>
          </Label>
          <NativeSelect
            id="add-engine-kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as EngineKind)}
            className="h-8"
          >
            <option value="uci">{t`Normal engine`}</option>
            {maia ? <option value="maia">{t`Human moves (Maia)`}</option> : null}
          </NativeSelect>
        </div>
      </div>

      {invalid ? <p className="text-label text-blunder">{invalid}</p> : null}
      {add.isError ? <p className="text-label text-blunder">{add.error.message}</p> : null}

      <div className="flex items-center gap-2">
        <p className="flex-1 text-label text-dim">
          {maia ? (
            <Trans>
              A Maia model is a network behind an lc0-style binary — give the command line as the
              path.
            </Trans>
          ) : null}
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" size="sm" disabled={add.isPending}>
          {add.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          <Trans>Add engine</Trans>
        </Button>
      </div>
    </form>
  )
}
