/**
 * The whole repertoire of one colour, as a tree that only branches where the repertoire
 * does — the page's second view, for looking a line up rather than walking to it.
 *
 * A row is a *run* (`collapseTree`): the moves from one fork to the next, written on one
 * line as movetext, with the alternatives at its end indented under it. The tree this
 * replaced printed a row per move, and since most moves in a repertoire have exactly one
 * continuation, most of its rows decided nothing; here the number of rows is about the
 * number of choices. Every move is still its own target — a click jumps the board there —
 * and a move with a comment carries the speech-bubble mark, with the text on hover: the
 * text itself lives under the board, beside the position it is about.
 *
 * A line that transposes is stored only as far as the move that gets there, so its row stops
 * in the middle of an opening; **transposes** at its end says that it goes on elsewhere.
 *
 * A fork folds (the chevron before its run), and a folded fork says how many lines it is
 * hiding, so an opening the owner is not looking at takes one row.
 *
 * The filters are asked of whole lines (`pruneTree`), because a line is what is being
 * looked for, and they are the questions a repertoire actually gets asked:
 *
 * - the text field finds a move or a word from a comment;
 * - **With comments** keeps the lines the owner wrote something on;
 * - **No answer yet** keeps the lines that stop on the opponent's move — the holes, where
 *   a reply was entered and the owner's own move never was. A line that stops because it
 *   transposes into one with an answer is not a hole;
 * - **From this position** keeps what runs through the position on the board, by any order.
 *
 * They are chips because they combine (`FilterChip`: any of these), and the count beside
 * them says how much of the repertoire is left. None of them is in the URL: they are how
 * the list is being read right now, not a place.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, MessageSquare } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { FilterChip } from '@/components/ui/chip'
import { SearchInput } from '@/components/ui/input'
import type { Color, RepertoireNode } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'
import { plyLabel } from '@/routes/explorer/line'

import {
  collapseTree,
  movesAt,
  pruneTree,
  transposes,
  type PositionBook,
  type RepertoireRun,
} from './tree'

/** One indent step per fork, in rem. */
const INDENT_REM = 1.125

/** The move a run ends on: what a fold is remembered by. */
function forkId(run: RepertoireRun): number {
  return run.moves[run.moves.length - 1].node.id
}

/** Every fork in the tree, for "fold all". */
function forkIds(runs: readonly RepertoireRun[]): number[] {
  return runs.flatMap((run) =>
    run.branches.length > 0 ? [forkId(run), ...forkIds(run.branches)] : [],
  )
}

function countRuns(runs: readonly RepertoireRun[]): number {
  return runs.reduce((total, run) => total + run.lines, 0)
}

export function LinesTree({
  color,
  roots,
  book,
  selected,
  onJump,
}: {
  color: Color
  roots: readonly RepertoireNode[]
  /** The same tree by position. */
  book: PositionBook
  /** The move the line on the board stands on, or null off the repertoire and at the start. */
  selected: RepertoireNode | null
  onJump: (path: string[]) => void
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const [noted, setNoted] = useState(false)
  const [open, setOpen] = useState(false)
  const [here, setHere] = useState(false)
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())

  const needle = query.trim().toLowerCase()
  const standing = selected?.epd ?? null
  const fromHere = here && standing !== null

  const all = useMemo(() => collapseTree(roots), [roots])
  const runs = useMemo(() => {
    if (!needle && !noted && !open && !fromHere) return all
    const kept = pruneTree(roots, (line) => {
      if (noted && !line.some((node) => node.comment)) return false
      // The last move of the line was the opponent's when the two sides' parities differ:
      // ply 0 is White's, so an even last index is a White move.
      if (open && ((line.length - 1) % 2 === 0) === (color === 'white')) return false
      if (open && movesAt(book, line[line.length - 1].epd).length > 0) return false
      if (fromHere && !line.some((node) => node.epd === standing)) return false
      if (needle && !line.some((node) => matches(node, needle))) return false
      return true
    })
    return collapseTree(kept)
  }, [all, roots, book, needle, noted, open, fromHere, standing, color])

  const total = countRuns(all)
  const shown = countRuns(runs)
  const forks = useMemo(() => forkIds(runs), [runs])
  const anyFolded = forks.some((id) => folded.has(id))

  function toggle(id: number) {
    setFolded((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <SearchInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t`Filter lines…`}
          aria-label={t`Filter lines by a move or a word from a comment`}
          wrapperClassName="w-44 max-md:w-full"
        />
        <div role="group" aria-label={t`Which lines to show`} className="flex flex-wrap gap-1.5">
          <FilterChip
            label={t`With comments`}
            on={noted}
            onClick={() => setNoted((was) => !was)}
            title={t`Only lines with a comment on one of their moves`}
          />
          <FilterChip
            label={t`No answer yet`}
            on={open}
            onClick={() => setOpen((was) => !was)}
            title={t`Only lines that stop on the opponent’s move`}
          />
          <FilterChip
            label={t`From this position`}
            on={fromHere}
            disabled={selected === null}
            onClick={() => setHere((was) => !was)}
            title={t`Only lines through the position on the board`}
          />
        </div>
        <div className="flex-1" />
        <span className="font-mono text-label tabular text-dim">
          {shown === total ? (
            <Plural value={total} one="# line" other="# lines" />
          ) : (
            <Trans>
              {shown} of {total} lines
            </Trans>
          )}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={forks.length === 0}
          onClick={() => setFolded(anyFolded ? new Set() : new Set(forks))}
        >
          {anyFolded ? <ChevronsUpDown aria-hidden /> : <ChevronsDownUp aria-hidden />}
          {anyFolded ? <Trans>Unfold all</Trans> : <Trans>Fold all</Trans>}
        </Button>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-[0.5625rem] border border-dashed border-edge-strong bg-panel/60 px-5 py-8 text-center">
          <p className="text-data leading-relaxed text-dim">
            <Trans>No line matches.</Trans>
          </p>
        </div>
      ) : (
        <div role="group" aria-label={t`Repertoire lines`} className="flex flex-col gap-px">
          {runs.map((run) => (
            <Run
              key={run.moves[0].node.id}
              run={run}
              book={book}
              depth={0}
              selected={selected?.id ?? null}
              needle={needle}
              folded={folded}
              onFold={toggle}
              onJump={onJump}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Whether a move answers the text filter: its SAN, or a word in its comment. */
function matches(node: RepertoireNode, needle: string): boolean {
  return (
    node.san.toLowerCase().includes(needle) || node.comment.toLowerCase().includes(needle)
  )
}

/**
 * One run and, unless it is folded, the runs that branch off its end.
 *
 * The chevron is the only thing in the row that is not a move, and it is a ghost icon
 * button: a face on every row would be louder than the moves it sits before. A run with
 * nothing branching off it keeps the chevron's width empty, so the moves of every row
 * start on the same column.
 */
function Run({
  run,
  book,
  depth,
  selected,
  needle,
  folded,
  onFold,
  onJump,
}: {
  run: RepertoireRun
  book: PositionBook
  depth: number
  selected: number | null
  needle: string
  folded: ReadonlySet<number>
  onFold: (id: number) => void
  onJump: (path: string[]) => void
}) {
  const { t } = useLingui()
  const notate = useNotation()
  const id = forkId(run)
  const forks = run.branches.length > 0
  const shut = forks && folded.has(id)
  const hidden = run.branches.reduce((total, branch) => total + branch.lines, 0)

  return (
    <>
      <div
        className="flex items-start gap-1 py-px"
        style={{ paddingLeft: `${depth * INDENT_REM}rem` }}
      >
        {forks ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className="flex-none"
            aria-expanded={!shut}
            aria-label={shut ? t`Unfold this branch` : t`Fold this branch`}
            onClick={() => onFold(id)}
          >
            {shut ? <ChevronRight aria-hidden /> : <ChevronDown aria-hidden />}
          </Button>
        ) : (
          <span aria-hidden className="size-6 flex-none" />
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-px font-mono text-lead">
          {run.moves.map((move, index) => {
            const active = move.node.id === selected
            // White's moves carry their number; Black's only where the run starts on one.
            const numbered = move.ply % 2 === 0 || index === 0
            return (
              <button
                key={move.node.id}
                type="button"
                aria-current={active ? 'true' : undefined}
                title={move.node.comment || undefined}
                onClick={() => onJump(move.path)}
                className={cn(
                  'flex h-6 items-center gap-1 rounded-sm px-1 transition-colors',
                  active ? 'bg-selected text-ink' : 'hover:bg-raised',
                  !active && (needle && matches(move.node, needle) ? 'text-accent-teal' : 'text-body'),
                )}
              >
                <span>
                  {numbered ? <span className="text-dim">{plyLabel(move.ply)}</span> : null}
                  {notate(move.node.san)}
                </span>
                {move.node.comment ? (
                  <MessageSquare
                    role="img"
                    aria-label={t`has a comment`}
                    className="size-2.5 flex-none text-accent-teal"
                  />
                ) : null}
              </button>
            )
          })}
          {shut ? (
            <span className="pl-1.5 font-sans text-label text-dim">
              <Plural value={hidden} one="# line folded" other="# lines folded" />
            </span>
          ) : null}
          {transposes(book, run.moves[run.moves.length - 1].node) ? (
            <span
              title={t`Goes on in another line that reaches this position`}
              className="pl-1.5 font-sans text-label text-dim"
            >
              <Trans comment="After the last move of a line that runs into another prepared line">
                transposes
              </Trans>
            </span>
          ) : null}
        </div>
      </div>
      {shut
        ? null
        : run.branches.map((branch) => (
            <Run
              key={branch.moves[0].node.id}
              run={branch}
              book={book}
              depth={depth + 1}
              selected={selected}
              needle={needle}
              folded={folded}
              onFold={onFold}
              onJump={onJump}
            />
          ))}
    </>
  )
}
