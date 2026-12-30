import { Trans, useLingui } from '@lingui/react/macro'
import { Copy, Loader2, Plus } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCreateRunner } from '@/lib/api/queries'
import type { RunnerCreated } from '@/lib/api/types'
import { copyText } from '@/lib/clipboard'

import { MAX_AT_ONCE } from './runners'

/**
 * Register a remote machine and hand over its token.
 *
 * The token is in the create response and nowhere else — only its SHA-256 is stored — so it
 * is held in this component's own state and dies with the panel. Nothing writes it to the
 * query cache, and there is no second reading of it to offer later.
 *
 * The form's footer is every form's: Cancel as a secondary face, then the one primary.
 * Once registered, Done is the panel's one primary, and each Copy is a secondary face.
 */
export function CreateRunnerForm({ onCancel }: { onCancel: () => void }) {
  const { t } = useLingui()
  const [name, setName] = useState('')
  const [slots, setSlots] = useState('1')
  const [invalid, setInvalid] = useState<string | null>(null)
  const [created, setCreated] = useState<RunnerCreated | null>(null)

  const create = useCreateRunner({ onSuccess: setCreated })

  function submit(event: FormEvent) {
    event.preventDefault()
    const count = Number.parseInt(slots, 10)
    if (!name.trim()) {
      setInvalid(t`a runner needs a name`)
      return
    }
    if (!(count >= 1 && count <= MAX_AT_ONCE)) {
      setInvalid(t`a runner takes 1 to ${MAX_AT_ONCE} jobs at once`)
      return
    }
    setInvalid(null)
    create.mutate({ name: name.trim(), slots: count })
  }

  if (created) {
    const runnerName = created.runner.name
    return (
      <div
        aria-live="polite"
        className="flex flex-col gap-3 rounded-xl border border-line bg-panel px-3.5 py-3.5"
      >
        <div className="flex items-center gap-2.5">
          <span className="text-data font-semibold text-ink">
            <Trans>{runnerName} is registered</Trans>
          </span>
          <div className="flex-1" />
          <Button type="button" size="sm" onClick={onCancel}>
            <Trans>Done</Trans>
          </Button>
        </div>

        <p className="rounded-md border border-mistake/28 bg-mistake/5 px-3 py-2 text-label leading-[1.6] text-mistake">
          <Trans>
            Shown once. Nothing stores it, so nothing can show it again — a lost token is a revoke
            and a new runner.
          </Trans>
        </p>

        <CopyField label={t`Token`} copyLabel={t`Copy token`} value={created.token}>
          <code className="block truncate font-mono text-data text-ink">
            {created.token}
          </code>
        </CopyField>

        {/* The yaml's own file name is the label, so it is not a word to translate — only
            the verb in front of it on the button is. */}
        <CopyField label="runner.yaml" copyLabel={t`Copy runner.yaml`} value={created.config_yaml}>
          <pre className="overflow-x-auto font-mono text-label leading-[1.6] text-soft">
            {created.config_yaml}
          </pre>
        </CopyField>

        <p className="text-label leading-[1.6] text-dim">
          <Trans>
            Save that as <span className="font-mono text-soft">runner.yaml</span> on the other
            machine, edit the engine paths, and start it with{' '}
            <span className="font-mono text-soft">blunderbase-runner --config runner.yaml</span>.
          </Trans>
        </p>
      </div>
    )
  }

  return (
    <form
      data-shot="add-runner"
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-xl border border-line bg-panel px-3.5 py-3.5"
    >
      <h2 className="text-data font-semibold text-ink">
        <Trans>Add a remote runner</Trans>
      </h2>

      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-runner-name">
            <Trans>Name</Trans>
          </Label>
          <Input
            id="add-runner-name"
            value={name}
            spellCheck={false}
            autoComplete="off"
            placeholder="gpu-box"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-runner-slots">
            <Trans>Runs at once</Trans>
          </Label>
          <Input
            id="add-runner-slots"
            value={slots}
            inputMode="numeric"
            className="font-mono"
            onChange={(event) => setSlots(event.target.value)}
          />
        </div>
      </div>

      {invalid ? <p className="text-label text-blunder">{invalid}</p> : null}
      {create.isError ? (
        <p className="text-label text-blunder">{create.error.message}</p>
      ) : null}

      <div className="flex items-center gap-2">
        <p className="flex-1 text-label leading-[1.6] text-dim">
          <Trans>
            Counts engine jobs and analysis boards together. The token is minted here and shown
            once.
          </Trans>
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" size="sm" disabled={create.isPending}>
          {create.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          <Trans>Register remote runner</Trans>
        </Button>
      </div>
    </form>
  )
}

/** A block of text with a Copy button (`copyText`, which also works over plain HTTP). */
function CopyField({
  label,
  copyLabel,
  value,
  children,
}: {
  label: string
  /** The button's resting words, resolved by the caller: one of the two labels is a file name. */
  copyLabel: string
  value: string
  children: ReactNode
}) {
  const { t } = useLingui()
  const [copied, setCopied] = useState(false)

  async function copy() {
    setCopied(await copyText(value))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Label>{label}</Label>
        <div className="flex-1" />
        <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
          <Copy aria-hidden />
          {copied ? t`Copied` : copyLabel}
        </Button>
      </div>
      {/* Sunk like a field: it is text to take away, not a card and not a control. */}
      <div className="rounded-md border border-edge-input bg-field px-3 py-2 shadow-field">
        {children}
      </div>
    </div>
  )
}
