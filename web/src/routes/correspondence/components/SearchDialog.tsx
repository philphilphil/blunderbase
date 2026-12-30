/**
 * **Search with…** — one engine, one position, and what if anything should end it.
 *
 * The default is bounded on purpose: the dialog opens on **Stop it at: Minutes, 60**, so
 * pick the engine, press the button, and the slot is back in an hour. An engine left on one
 * position for a day buys three or four plies; the same day spent on the positions at the
 * end of its line and on the opponent's other tries moves the tree far more, which is what
 * quick looks are for. **Nothing** is still offered — some positions really are still moving at
 * depth 50 — but it is a choice, not what happens by default. Switching the kind resets the
 * value to that kind's sensible default (depth 45, an hour), so two clicks still do.
 *
 * The engines offered are `GET /correspondence/status`'s `engines[]`, every enabled UCI
 * engine the deployment has; the ones a search cannot run on yet (a runner's, one that
 * drives no board) are greyed with the reason rather than hidden, and the analysis role's is
 * preselected (`EnginePicker`).
 *
 * **Threads** and **Hash** are this search's alone: one that runs for a day is worth more of
 * the machine than the import pass on the same engine, and without them that took a second
 * entry of the same binary. They open filled with what the last search on this engine had, else
 * with the engine's own values, so an hour's look costs no typing and the numbers are on
 * screen before the memory is gone. A value that equals the engine's own, or an emptied box, is
 * sent as nothing: the search then follows the engine, and raising its threads on the Engines
 * page still reaches the next one. What can be typed is checked as Engines checks it — the
 * binary's own bounds refuse, more threads than cores only warns. An engine without one of the
 * options, and one on a runner (started over there with its own), does not show the field.
 *
 * **Only these moves** is `root_moves`: the candidates already under this node, chosen by
 * hand, sent as UCI `searchmoves`. It is offered rather than typed because the moves that
 * matter are already in the tree — a correspondence player is deciding between three of
 * them, and this is how they tell the engine to spend an hour on exactly those. The chips
 * are the whole control: none picked is every move, so a checkbox before them would ask the
 * same thing twice. The hint says what a pick costs, because the server never stores a
 * verdict on a shortlist (`services/correspondence.py`, `checkpoint`).
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'

import { EnginePicker, preferredEngine } from '@/components/engine-dialog/EnginePicker'
import { Field, Frame } from '@/components/engine-dialog/DialogFrame'
import { LimitField } from '@/components/engine-dialog/LimitField'
import { LinesField } from '@/components/engine-dialog/LinesField'
import { Button } from '@/components/ui/button'
import { FilterChip } from '@/components/ui/chip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCorrespondenceSearchOptions } from '@/lib/api/queries'
import type {
  CorrespondenceSearchCreate,
  CorrespondenceSearchEngine,
  CorrespondenceSearchOption,
  CorrespondenceTreeNode,
} from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { optionError } from '@/routes/engines/options'

import { sortSiblings } from '../tree'

type LimitKind = 'none' | 'depth' | 'nodes' | 'minutes'

/** What each kind opens on. Nodes has no sensible default: it depends on the engine. */
const LIMIT_DEFAULTS: Record<LimitKind, string> = { none: '', depth: '45', nodes: '', minutes: '60' }
const DEFAULT_LIMIT: LimitKind = 'minutes'

function positive(value: string): number | null {
  const parsed = Number(value.trim())
  return value.trim() === '' || !Number.isFinite(parsed) || parsed < 1
    ? null
    : Math.trunc(parsed)
}

/** One of the two cost boxes: what it shows, what is wrong with that, and what is sent. */
interface Cost {
  value: string
  error: string | null
  /** The number in the box, null while it is empty or wrong. */
  number: number | null
  /** What the request carries: null where the engine's own value is meant. */
  send: number | null
}

function readCost(
  option: CorrespondenceSearchOption | null | undefined,
  typed: string | null,
): Cost {
  if (!option) return { value: '', error: null, number: null, send: null }
  const value = typed ?? String(option.last ?? option.own ?? '')
  const error = optionError(
    {
      name: '',
      type: 'spin',
      default: '',
      min: option.min ?? null,
      max: option.max ?? null,
      choices: [],
      managed: false,
    },
    value,
  )
  const number = error || value.trim() === '' ? null : Number.parseInt(value, 10)
  return { value, error, number, send: number === option.own ? null : number }
}

function CostField({
  id,
  label,
  cost,
  own,
  loading,
  onChange,
}: {
  id: string
  label: ReactNode
  cost: Cost
  /** The engine's own value, which an emptied box stands for. */
  own: number | null | undefined
  loading: boolean
  onChange: (value: string) => void
}) {
  return (
    <Field id={id} label={label} className="w-28">
      <Input
        id={id}
        inputMode="numeric"
        value={cost.value}
        placeholder={own === null || own === undefined ? undefined : String(own)}
        disabled={loading}
        aria-invalid={cost.error !== null}
        aria-describedby={cost.error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {cost.error ? (
        <p id={`${id}-error`} className="text-label text-blunder">
          {cost.error}
        </p>
      ) : null}
    </Field>
  )
}

export interface SearchDialogProps {
  node: CorrespondenceTreeNode
  /** Every offered engine; the one flagged `default` is preselected where it can search. */
  engines: CorrespondenceSearchEngine[]
  /** The deployment's `correspondence_multipv`, shown as the placeholder. */
  defaultMultipv: number
  pending: boolean
  error: string | null
  onStart: (body: CorrespondenceSearchCreate) => void
  onClose: () => void
}

export function SearchDialog({
  node,
  engines,
  defaultMultipv,
  pending,
  error,
  onStart,
  onClose,
}: SearchDialogProps) {
  const { t } = useLingui()
  const notate = useNotation()
  const [engineId, setEngineId] = useState<number | null>(preferredEngine(engines, 'search'))
  const [multipv, setMultipv] = useState('')
  const [limit, setLimit] = useState<LimitKind>(DEFAULT_LIMIT)
  const [limitValue, setLimitValue] = useState(LIMIT_DEFAULTS[DEFAULT_LIMIT])

  function chooseLimit(kind: LimitKind) {
    setLimit(kind)
    setLimitValue(LIMIT_DEFAULTS[kind])
  }
  const [moves, setMoves] = useState<string[]>([])

  // Null is a box nobody has touched: it shows what the server answers for this engine.
  const [typedThreads, setTypedThreads] = useState<string | null>(null)
  const [typedHash, setTypedHash] = useState<string | null>(null)
  const local = engines.some(
    (engine) => engine.engine_id === engineId && (engine.runner_id ?? null) === null,
  )
  const options = useCorrespondenceSearchOptions(local ? engineId : null)
  // The first answer about an engine may have to start it. Until it is there the boxes are
  // empty and shut, and so is the button: a search must not start on numbers nobody saw.
  const loading = options.isLoading
  const threads = readCost(options.data?.threads, typedThreads)
  const hash = readCost(options.data?.hash_mb, typedHash)
  const cores = options.data?.cores ?? null
  const blocked = loading || threads.error !== null || hash.error !== null

  function chooseEngine(next: number) {
    setEngineId(next)
    setTypedThreads(null)
    setTypedHash(null)
  }

  const candidates = sortSiblings(node.children).filter((child) => child.uci)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || blocked || engineId === null) return
    const value = positive(limitValue)
    onStart({
      node_id: node.id,
      engine_id: engineId,
      multipv: positive(multipv),
      limit_depth: limit === 'depth' ? value : null,
      limit_nodes: limit === 'nodes' ? value : null,
      // The row counts seconds; a person thinks in minutes.
      limit_seconds: limit === 'minutes' && value !== null ? value * 60 : null,
      root_moves: moves.length > 0 ? moves : null,
      threads: threads.send,
      hash_mb: hash.send,
    })
  }

  const where = node.san ? notate(node.san) : t`the starting position`

  return (
    <Frame
      labelledBy="correspondence-search-title"
      title={<Trans>Search with…</Trans>}
      description={t`One engine on ${where}, for as long as you let it. It keeps its slot until it finishes or you pause it.`}
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label>
            <Trans>Engine</Trans>
          </Label>
          <EnginePicker engines={engines} mode="search" value={engineId} onChange={chooseEngine} />
          {engines.length > 0 && engineId === null ? (
            <p className="text-label text-mistake">
              <Trans>
                None of these can run a search here: one is needed on this machine that can
                drive a board. Each greyed engine says why under the pointer.
              </Trans>
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-start gap-4">
            {loading || options.data?.threads ? (
              <CostField
                id="correspondence-search-threads"
                label={<Trans>Threads</Trans>}
                cost={threads}
                own={options.data?.threads?.own}
                loading={loading}
                onChange={setTypedThreads}
              />
            ) : null}
            {loading || options.data?.hash_mb ? (
              <CostField
                id="correspondence-search-hash"
                label={<Trans>Hash (MB)</Trans>}
                cost={hash}
                own={options.data?.hash_mb?.own}
                loading={loading}
                onChange={setTypedHash}
              />
            ) : null}
            <LinesField
              id="correspondence-search-multipv"
              value={multipv}
              placeholder={defaultMultipv}
              onChange={setMultipv}
            />
          </div>
          {cores !== null && threads.number !== null && threads.number > cores ? (
            <p className="text-label text-mistake">
              <Trans>
                This machine has <Plural value={cores} one="# core" other="# cores" />. More
                threads than that slow a search down.
              </Trans>
            </p>
          ) : null}
        </div>

        <LimitField
          label={<Trans>Stop it at</Trans>}
          groupLabel={t`Stop it at`}
          kinds={[
            { kind: 'minutes', label: <Trans>Minutes</Trans> },
            { kind: 'depth', label: <Trans>Depth</Trans> },
            { kind: 'nodes', label: <Trans>Nodes</Trans> },
            { kind: 'none', label: <Trans>Nothing</Trans>, unbounded: true },
          ]}
          kind={limit}
          value={limitValue}
          onKindChange={chooseLimit}
          onValueChange={setLimitValue}
          hint={
            limit === 'none' ? (
              <Trans>
                Runs until you pause or end it. Worth it only where the number is still
                moving between depths; the tree gains more from the time than the root does.
              </Trans>
            ) : (
              <Trans>Left empty, the limit is ignored and it runs on.</Trans>
            )
          }
        />

        {candidates.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t border-hairline pt-3">
            <Label>
              <Trans>Only these moves</Trans>
            </Label>
            <div role="group" aria-label={t`Only these moves`} className="flex flex-wrap gap-1.5">
              {candidates.map((child) => {
                const uci = child.uci as string
                const on = moves.includes(uci)
                // A chip: "any of these", set membership, one click each. Every picked
                // move narrows the search, so an on chip is always the narrowed look.
                return (
                  <FilterChip
                    key={child.id}
                    on={on}
                    name={notate(child.san ?? uci)}
                    label={<span className="font-mono">{notate(child.san ?? uci)}</span>}
                    onClick={() =>
                      setMoves((was) =>
                        was.includes(uci) ? was.filter((one) => one !== uci) : [...was, uci],
                      )
                    }
                  />
                )
              })}
            </div>
            <p className="text-meta leading-[1.5] text-dim-2">
              <Trans>
                Pick none and the engine looks at every move. With a pick, the result is not
                saved in the tree.
              </Trans>
            </p>
          </div>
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
            disabled={pending || blocked || engineId === null}
            title={engineId === null ? t`Pick an engine that can search here` : undefined}
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            <Trans>Start searching</Trans>
          </Button>
        </div>
      </form>
    </Frame>
  )
}
