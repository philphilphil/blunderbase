/**
 * **Quick look…** and **Refresh subtree…** — one bounded look, or one on every shallow
 * position under a move. "Quick look" is the screen's word for what the code and the API call
 * a task.
 *
 * A dialog rather than a bare menu verb, because the engine is worth choosing: a task is
 * ordinary queue work and may run on a runner's engine, which a search cannot, and the
 * machine bought for correspondence is usually that runner. Everything else a single task
 * takes — the node budget, the line count — is the deployment's and is not asked again here.
 *
 * A refresh asks two things more, in one sentence with a box in each place: below which
 * depth, and for how long. Both used to be settings, and with the same budget a refresh
 * landed on the same depth and changed nothing. Minutes rather than a depth to reach,
 * because a Leela may never get to thirty.
 *
 * The two verbs share the dialog because the engine and the footer are the same; the
 * sentence under the title says which it is. The footer is every dialog's: Cancel as the
 * secondary face, then the one primary.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Frame } from '@/components/engine-dialog/DialogFrame'
import { EnginePicker, preferredEngine } from '@/components/engine-dialog/EnginePicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { CorrespondenceSearchEngine, CorrespondenceTreeNode } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'

export type TaskVerb = 'task' | 'refresh'

/** What a refresh opens on, and what an emptied box means. */
const DEFAULT_DEPTH = 30
const DEFAULT_MINUTES = 5

function whole(value: string, fallback: number): number {
  const parsed = Number(value.trim())
  return value.trim() === '' || !Number.isFinite(parsed) || parsed < 1
    ? fallback
    : Math.trunc(parsed)
}

/** What a refresh queues: every position below `depth` again, `minutes` long each. */
export interface RefreshScope {
  depth: number
  minutes: number
}

export interface TaskDialogProps {
  node: CorrespondenceTreeNode
  verb: TaskVerb
  engines: CorrespondenceSearchEngine[]
  pending: boolean
  error: string | null
  /** `scope` is a refresh's; a single task ignores it. */
  onQueue: (engineId: number, scope: RefreshScope) => void
  onClose: () => void
}

export function TaskDialog({
  node,
  verb,
  engines,
  pending,
  error,
  onQueue,
  onClose,
}: TaskDialogProps) {
  const { t } = useLingui()
  const notate = useNotation()
  const [engineId, setEngineId] = useState<number | null>(preferredEngine(engines, 'task'))
  const [depth, setDepth] = useState(String(DEFAULT_DEPTH))
  const [minutes, setMinutes] = useState(String(DEFAULT_MINUTES))
  const where = node.san ? notate(node.san) : t`the starting position`

  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || engineId === null) return
    onQueue(engineId, {
      depth: whole(depth, DEFAULT_DEPTH),
      minutes: whole(minutes, DEFAULT_MINUTES),
    })
  }

  return (
    <Frame
      labelledBy="correspondence-task-title"
      title={verb === 'task' ? <Trans>Quick look…</Trans> : <Trans>Refresh subtree…</Trans>}
      description={
        verb === 'task'
          ? t`A short look at ${where}, with a fixed limit. It waits its turn in the analysis queue and ends by itself.`
          : t`A new look at every position from ${where} down that is not deep enough yet, those without an evaluation included.`
      }
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {verb === 'refresh' ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-data text-body">
            <Trans>
              Search everything below depth{' '}
              <Input
                aria-label={t`Depth`}
                type="number"
                min={1}
                inputMode="numeric"
                className="w-20"
                placeholder={String(DEFAULT_DEPTH)}
                value={depth}
                onChange={(event) => setDepth(event.target.value)}
              />{' '}
              again,{' '}
              <Input
                aria-label={t`Minutes`}
                type="number"
                min={1}
                inputMode="numeric"
                className="w-20"
                placeholder={String(DEFAULT_MINUTES)}
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
              />{' '}
              minutes each
            </Trans>
          </p>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <Label>
            <Trans>Engine</Trans>
          </Label>
          <EnginePicker engines={engines} mode="task" value={engineId} onChange={setEngineId} />
          <p className="text-meta leading-[1.5] text-dim-2">
            {verb === 'task' ? (
              <Trans>
                Any engine that is switched on, on this machine or on a runner. The limit and
                the number of lines are set under Settings › Correspondence.
              </Trans>
            ) : (
              <Trans>Any engine that is switched on, on this machine or on a runner.</Trans>
            )}
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-label text-blunder">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            disabled={pending || engineId === null}
            title={engineId === null ? t`Pick an engine` : undefined}
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {verb === 'task' ? <Trans>Start quick look</Trans> : <Trans>Refresh</Trans>}
          </Button>
        </div>
      </form>
    </Frame>
  )
}
