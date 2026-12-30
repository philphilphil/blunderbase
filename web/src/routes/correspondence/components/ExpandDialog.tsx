/**
 * **Expand…** — the verb that fills an evening of engine time in one press.
 *
 * Three answers, and the third is the one that surprises people: *moves per position* (the
 * API's `width`), *levels* (its `stages`), and **Take a quick look at each** off (the API's
 * `tasks`), which means put the moves in the tree and calculate nothing. The sum is printed
 * under them, level by level, because the two multiply — three and three is 3 + 9 + 27
 * positions, an evening of one engine — and nobody does that in their head while deciding.
 * The server keeps to it: a task keeps as many lines as its next level needs, and a position
 * with fewer than that stored is looked at again first. The first level is no larger than the
 * moves this position has; how many the later ones have, nobody knows yet.
 *
 * The moves per position are left blank by default rather than filled in: blank is the
 * deployment's **Lines per quick look**, the same rule every other correspondence number follows,
 * and a box that pre-filled the current default would quietly freeze it the first time the
 * setting moved.
 *
 * The engine is chosen here, once, for every task of the expansion — the later levels
 * included, which the server carries on each task's row. Any enabled UCI engine will do,
 * a runner's included: a task is ordinary queue work, and the machine bought for
 * correspondence is usually the runner.
 *
 * What the marks under the node do to both numbers is the manual's business
 * (`guide/correspondence`, *Quick looks and expansion*) and the server's; the dialog says the one
 * sentence that stops it being a surprise and does not restate the table.
 */
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Field, Frame } from '@/components/engine-dialog/DialogFrame'
import { EnginePicker, preferredEngine } from '@/components/engine-dialog/EnginePicker'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Segmented } from '@/components/ui/segmented'
import type {
  CorrespondenceExpand,
  CorrespondenceSearchEngine,
  CorrespondenceTreeNode,
} from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'

import { countMoves } from '../moves'

/** 1 to 3, and the server clamps to the same — see `MAX_EXPAND_STAGES`. */
const LEVELS = [1, 2, 3] as const

export interface ExpandDialogProps {
  node: CorrespondenceTreeNode
  /** Every offered engine; the one flagged `default` is preselected. */
  engines: CorrespondenceSearchEngine[]
  /** The deployment's `correspondence_task_multipv`, shown as the width placeholder. */
  defaultWidth: number
  pending: boolean
  error: string | null
  onExpand: (body: CorrespondenceExpand) => void
  onClose: () => void
}

function width(value: string): number | null {
  const parsed = Number(value.trim())
  if (value.trim() === '' || !Number.isFinite(parsed)) return null
  return Math.max(1, Math.min(5, Math.trunc(parsed)))
}

/** How many positions each level adds: the first moves, then `w` for every one before. */
export function expansionLevels(w: number, levels: number, first = w): number[] {
  return Array.from({ length: levels }, (_, level) => first * w ** level)
}

/** How many moves the position's shown verdict has a line for: what a first level is made of. */
function knownMoves(node: CorrespondenceTreeNode): number {
  const shown = node.evals.find((row) => row.engine_id === node.chosen_engine_id)
  return shown?.best_lines?.length ?? 0
}

export function ExpandDialog({
  node,
  engines,
  defaultWidth,
  pending,
  error,
  onExpand,
  onClose,
}: ExpandDialogProps) {
  const { t } = useLingui()
  const notate = useNotation()
  const [value, setValue] = useState('')
  const [levels, setLevels] = useState(1)
  const [tasks, setTasks] = useState(true)
  const [engineId, setEngineId] = useState<number | null>(preferredEngine(engines, 'task'))

  const chosen = width(value) ?? defaultWidth
  const where = node.san ? notate(node.san) : t`the starting position`
  const known = knownMoves(node)
  // A forced reply is one move, and needs no second line, however many are asked for.
  const first = Math.min(chosen, countMoves(node.fen))
  // Without tasks there is one level, made of the moves that are known already.
  const sizes = tasks ? expansionLevels(chosen, levels, first) : [Math.min(chosen, known)]
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const sum = sizes.join(' + ')
  // With the tasks off no engine is needed, but moves that one has found already; with them
  // on, one has to be picked.
  const ready = tasks ? engineId !== null : known > 0

  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || !ready) return
    onExpand({ width: width(value), stages: levels, tasks, engine_id: tasks ? engineId : null })
  }

  return (
    <Frame
      labelledBy="correspondence-expand-title"
      title={<Trans>Expand…</Trans>}
      description={t`The best moves after ${where} become branches of their own, and an engine looks at each of them.`}
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start gap-4">
          <Field
            id="correspondence-expand-width"
            label={<Trans>Moves per position</Trans>}
            className="w-38"
          >
            <Input
              id="correspondence-expand-width"
              type="number"
              min={1}
              max={5}
              inputMode="numeric"
              placeholder={String(defaultWidth)}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </Field>
          <div className="flex flex-col gap-1.5">
            <Label>
              <Trans>Levels</Trans>
            </Label>
            {/* One of three values, all on screen: the app's one-of-N control. */}
            <Segmented
              label={t`Levels`}
              value={String(tasks ? levels : 1)}
              onChange={(chosen) => setLevels(Number(chosen))}
              options={LEVELS.map((count) => ({ value: String(count), label: String(count) }))}
              disabled={!tasks}
              labelClassName="min-w-4 text-center"
            />
          </div>
          <p className="basis-full text-meta leading-[1.6] text-dim-2">
            <span className="text-body">
              {sizes.length > 1
                ? t`${sum} = ${total} positions.`
                : t`${plural(total, { one: '# position.', other: '# positions.' })}`}
            </span>{' '}
            {tasks ? (
              <Trans>Moves you marked ! or !? get more, ? gets fewer, ✕ none.</Trans>
            ) : null}
          </p>
        </div>

        <div className="flex flex-col gap-0.5 border-t border-hairline pt-3">
          <Checkbox
            checked={tasks}
            onCheckedChange={setTasks}
            label={<Trans>Take a quick look at each</Trans>}
            aria-describedby="correspondence-expand-tasks-hint"
            className="self-start"
          />
          <span
            id="correspondence-expand-tasks-hint"
            className="pl-6 text-meta leading-[1.5] text-dim-2"
          >
            <Trans>Off, the moves already found go into the tree and nothing is calculated.</Trans>
          </span>
        </div>

        {tasks ? (
          <div className="flex flex-col gap-1.5">
            <Label>
              <Trans>Engine</Trans>
            </Label>
            <EnginePicker engines={engines} mode="task" value={engineId} onChange={setEngineId} />
            <p className="text-meta leading-[1.5] text-dim-2">
              <Trans>
                It takes every quick look of this expansion, on the later levels too. An engine
                on a runner works as well.
              </Trans>
            </p>
          </div>
        ) : null}

        {!tasks && known === 0 ? (
          <p className="text-meta leading-[1.55] text-dim-2">
            <Trans>
              No engine has found moves for this position yet, so there is nothing to add without
              a quick look.
            </Trans>
          </p>
        ) : null}

        {tasks && known < first ? (
          <p className="text-meta leading-[1.55] text-dim-2">
            {node.evals.length === 0 ? (
              <Trans>
                No engine has looked at this position yet, so it gets a quick look first. The
                branches appear when that is done.
              </Trans>
            ) : (
              <Trans>
                Fewer moves than that are known here, so this position gets a quick look first.
                The branches appear when that is done.
              </Trans>
            )}
          </p>
        ) : null}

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
            disabled={pending || !ready}
            title={
              tasks && !ready ? t`Pick an engine, or untick Take a quick look at each` : undefined
            }
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            <Trans>Expand</Trans>
          </Button>
        </div>
      </form>
    </Frame>
  )
}
