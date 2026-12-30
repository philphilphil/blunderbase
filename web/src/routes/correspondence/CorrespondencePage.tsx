/**
 * `/correspondence` — every game the owner is playing over weeks, in three sections.
 *
 * **Your move**, sorted by due date, is the whole reason the screen exists: it is the list
 * of what has to be answered and by when. **Waiting for the opponent** is the same rows with
 * the clock running the other way, and **Finished** is the last few, each a link into the
 * library — a finished correspondence game is a library game like any other, and this page
 * is not a second place to read one.
 *
 * The sections are a client-side split of one ordering rather than three calls: the backend
 * sends the list already sorted (`format.ts`'s `sections`), so the page decides which
 * heading a row falls under and nothing else.
 *
 * Under the heading is the capacity strip — slots in use, paused engines and their memory,
 * hosts — and between **Waiting for the opponent** and **Finished** is **Running now**:
 * every engine on every game, one card each. Those two are about the machine rather than
 * about a game, which is why they are not columns in the tables.
 *
 * **Pause searches** / **Resume searches** stand at the end of that strip, beside the slots
 * they free and take back: one gesture for the whole install, for a laptop that is closing or
 * has been opened again. Not "all", which it was: the quick looks go on. The button that shows
 * is the one that would do something — with nothing running there is nothing to pause. In the
 * titlebar they stood a few pixels from the
 * analysis queue's own Pause, which stops other work, and left no room for the page's title.
 *
 * **Import PGN…** and **New game…** in the titlebar open their dialogs; New game is the
 * bar's one primary, last, because starting a game is what the list is the front door to.
 *
 * The two tables' rows are the app's clickable rows (`ui/row.ts`), their heads column
 * heads, and what an engine is doing is a borderless tint with the status dot's grammar
 * (green alive, amber paused, grey waiting): a boxed chip had read as a button.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { FileText, Pause, Play, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { StatusDot } from '@/components/badges/StatusDot'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Section } from '@/components/shell/Section'
import { Button } from '@/components/ui/button'
import { COLUMN_HEAD, ROW } from '@/components/ui/row'
import { Skeleton } from '@/components/ui/skeleton'
import { TextLink } from '@/components/ui/text-link'
import {
  useCorrespondenceGames,
  useCorrespondenceSearches,
  useCorrespondenceStatus,
  useCreateCorrespondenceGame,
  useImportCorrespondenceGame,
  usePauseAllCorrespondenceSearches,
  useResumeAllCorrespondenceSearches,
  useRunnersStatus,
} from '@/lib/api/queries'
import type { CorrespondenceGameSummary } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { formatNodes, formatScore } from '@/lib/chess/evaluation'
import { engineHosts } from '@/lib/engines/hosts'
import { useDateFormat } from '@/lib/i18n/dateFormat'
import { cn } from '@/lib/utils'

import { CapacityStrip } from './components/CapacityStrip'
import { ImportPgnDialog, NewGameDialog } from './components/NewGameDialog'
import { RunningNow } from './components/RunningNow'
import { heldMegabytes, isInfinite, isLive, isTask, pausedWords } from './searches'
import { useSearchClock } from './useSearchClock'
import {
  duePhrase,
  dueTone,
  iccfNumber,
  opponentOf,
  opponentRating,
  ownerColor,
  sections,
  shortDate,
} from './format'

const DUE_CLASS: Record<string, string> = {
  late: 'text-blunder',
  soon: 'text-mistake',
  calm: 'text-body',
  none: 'text-dim',
}

/** The owner's colour as the dot the rows are read by. */
function Side({ color }: { color: 'white' | 'black' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2.5 flex-none rounded-full border align-[-0.0625rem]',
        color === 'white'
          ? 'border-side-white-edge bg-side-white'
          : 'border-side-black-edge bg-side-black',
      )}
    />
  )
}

function Due({ game }: { game: CorrespondenceGameSummary }) {
  const { i18n } = useLingui()
  const dateFormat = useDateFormat()
  const tone = dueTone(game)
  const phrase = duePhrase(game.days_left)
  if (!phrase) return <span className="text-label text-dim">—</span>
  return (
    <span className="flex flex-col">
      <span className={cn('text-data', DUE_CLASS[tone])}>
        {i18n._({ ...phrase.message, values: phrase.values })}
      </span>
      <span className="mt-px font-mono text-meta text-dim-2">
        {shortDate(game.reply_due, dateFormat)}
      </span>
    </span>
  )
}

/**
 * One chip per engine at work on the game, with the counter it is measured by.
 *
 * Depth for a Stockfish, nodes for a Leela: the chip prints whichever the snapshot has and
 * both when it has both, because a Leela chip reading "d22" would say nothing at all. A
 * paused engine keeps its chip and turns amber — it may still hold memory, which the hover
 * says, and the row would otherwise look idle.
 *
 * A quick look (`task`) wears the tree's queue mark before the engine's name and carries no counter: it
 * streams nothing while it waits its turn in the analysis queue, and a chip that showed a
 * depth for one would be showing somebody else's.
 */
function EngineChips({ game }: { game: CorrespondenceGameSummary }) {
  const { t } = useLingui()
  const { data: status } = useCorrespondenceStatus()
  const searches = game.searches ?? []
  if (searches.length === 0) return null
  return (
    <span className="flex flex-wrap gap-1">
      {searches.map((search) => {
        const live = isLive(search)
        const task = isTask(search)
        const snapshot = live ? (search.snapshot ?? null) : null
        const counter = [
          snapshot?.depth ? `d${snapshot.depth}` : null,
          snapshot?.nodes ? formatNodes(snapshot.nodes) : null,
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <span
            key={search.id}
            data-testid={`engine-chip-${search.id}`}
            title={
              task
                ? live
                  ? t`quick look · running`
                  : t`quick look · waiting in the queue`
                : search.status === 'paused'
                  ? pausedWords(search, heldMegabytes(search, status))
                  : undefined
            }
            className={cn(
              'inline-flex items-center gap-1.5 rounded-sm px-1.5 py-px font-mono text-meta',
              // Waiting its turn is quieter than working: no tint, dim text.
              search.status === 'queued' ? 'text-dim' : 'bg-chip-neutral text-body',
            )}
          >
            <StatusDot
              tone={live ? 'healthy' : search.status === 'paused' ? 'degraded' : 'waiting'}
            />
            {/* The queue mark the tree uses, so one glyph means one thing on both screens. */}
            {task ? <span className="text-dim">◌</span> : null}
            {search.engine_name ?? '—'}
            {counter ? <span className="text-dim">{counter}</span> : null}
          </span>
        )
      })}
    </span>
  )
}

function OngoingRow({ game }: { game: CorrespondenceGameSummary }) {
  const { t } = useLingui()
  const notate = useNotation()
  const navigate = useNavigate()
  const number = iccfNumber(game)
  const rating = opponentRating(game)
  const last = game.last_move_san ? notate(game.last_move_san) : null
  return (
    <tr
      className={cn(ROW, 'cursor-pointer border-t border-hairline')}
      onClick={() => void navigate(`/correspondence/${game.game_id}`)}
    >
      <td className="py-2 pr-3 align-middle">
        <Link
          to={`/correspondence/${game.game_id}`}
          className="flex items-center gap-2 text-lead font-medium text-ink underline-offset-2 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          <Side color={ownerColor(game)} />
          <span className="truncate">{opponentOf(game)}</span>
          {rating ? <span className="font-mono text-meta text-dim">{rating}</span> : null}
        </Link>
        <span className="mt-0.5 block text-meta text-dim">
          {[game.event, number ? t`ICCF ${number}` : null].filter(Boolean).join(' · ') || '—'}
        </span>
      </td>
      <td className="py-2 pr-3 align-middle">
        <span className="font-mono text-data text-body">
          {last ? t`after ${last}` : t`no moves yet`}
        </span>
        <span className="mt-0.5 block text-meta text-dim">
          {game.to_move === 'white'
            ? t`move ${game.move_number}, White to play`
            : t`move ${game.move_number}, Black to play`}
        </span>
      </td>
      <td className="py-2 pr-3 align-middle">
        <Due game={game} />
      </td>
      <td className="py-2 pr-3 align-middle">
        <EngineChips game={game} />
      </td>
      <td className="py-2 text-right align-middle font-mono text-data font-semibold text-body">
        {formatScore(game.root_eval ?? null)}
      </td>
    </tr>
  )
}

function OngoingTable({
  games,
  dueHeading,
}: {
  games: CorrespondenceGameSummary[]
  dueHeading: string
}) {
  return (
    <div className="overflow-x-auto">
      {/* Never squeezed below its columns: on a phone the table scrolls sideways in its
          own box rather than wrapping every cell to one word a line. */}
      <table className="w-full min-w-[40rem] border-collapse">
        <thead>
          <tr className={COLUMN_HEAD}>
            <th className="w-[38%] py-1.5 pr-3 text-left font-normal">
              <Trans>Game</Trans>
            </th>
            <th className="py-1.5 pr-3 text-left font-normal">
              <Trans>Position</Trans>
            </th>
            <th className="py-1.5 pr-3 text-left font-normal">{dueHeading}</th>
            <th className="py-1.5 pr-3 text-left font-normal">
              <Trans>Engines</Trans>
            </th>
            <th className="py-1.5 text-right font-normal">
              <Trans>Root</Trans>
            </th>
          </tr>
        </thead>
        <tbody>
          {games.map((game) => (
            <OngoingRow key={game.game_id} game={game} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Finished games link into the library: that is where a finished game is read. */
function FinishedRow({ game }: { game: CorrespondenceGameSummary }) {
  const dateFormat = useDateFormat()
  // With its year: a finished correspondence game may be a year or more behind.
  const date = shortDate(game.last_move_at ?? game.updated_at, dateFormat, { year: true })
  return (
    <div className="flex items-center gap-3 border-t border-hairline py-2">
      <Side color={ownerColor(game)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-lead font-medium text-ink">
          {opponentOf(game)}
        </span>
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-meta text-dim">
          {game.event ? <span>{game.event} ·</span> : null}
          <span className="font-mono">{game.result}</span>
          <span>
            ·{' '}
            <Plural value={Math.ceil(game.ply_count / 2)} one="1 move" other="# moves" />
          </span>
          {date ? <span>· {date}</span> : null}
        </span>
      </span>
      <TextLink to={`/games/${game.game_id}`} className="text-label">
        <Trans>Open in Games</Trans>
      </TextLink>
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-data text-dim">{children}</p>
}

export function CorrespondencePage() {
  const { t } = useLingui()
  const navigate = useNavigate()
  const games = useCorrespondenceGames()
  const status = useCorrespondenceStatus()
  const searches = useCorrespondenceSearches()
  const pauseAll = usePauseAllCorrespondenceSearches()
  const resumeAll = useResumeAllCorrespondenceSearches()
  const [dialog, setDialog] = useState<'new' | 'import' | null>(null)

  // Where each engine lives, so a task can name the machine it is being worked on: a task
  // is ordinary queue work and runs wherever its engine is, which is the whole reason a
  // runner's engine is allowed to be the task engine.
  const runners = useRunnersStatus()
  const hosts = useMemo(() => {
    const found = new Map<number, string | null>()
    for (const host of engineHosts(runners.data)) found.set(host.engineId, host.runnerName)
    return found
  }, [runners.data])

  // One clock for the section rather than one per card: the only thing on this page that
  // moves on its own is "2d 4h".
  const running = (searches.data?.searches ?? []).some(isLive)
  const now = useSearchClock(running)

  const opened = (gameId: number) => {
    setDialog(null)
    void navigate(`/correspondence/${gameId}`)
  }
  const create = useCreateCorrespondenceGame({
    onSuccess: (detail) => opened(detail.game.game_id),
  })
  const importPgn = useImportCorrespondenceGame({
    onSuccess: (detail) => opened(detail.game.game_id),
  })

  const cut = sections(games.data?.games ?? [])
  const rows = searches.data?.searches ?? []
  // What Pause searches would move, and what Resume searches would bring back. Quick looks
  // are left out of both counts: they hold no slot and cannot be paused, so a queue full of
  // them must not light up a Pause that would move nothing.
  const pool = rows.filter(isInfinite)
  const active = pool.filter((search) => search.status !== 'paused').length
  const paused = pool.filter((search) => search.status === 'paused').length

  return (
    <PageBody>
      <SetPageChrome
        breadcrumb={[{ label: t`Correspondence` }]}
        manual="guide/correspondence"
        actions={
          <>
            <Button type="button" size="sm" variant="secondary" onClick={() => setDialog('import')}>
              <FileText aria-hidden />
              <Trans>Import PGN…</Trans>
            </Button>
            <Button type="button" size="sm" onClick={() => setDialog('new')}>
              <Plus aria-hidden />
              <Trans>New game…</Trans>
            </Button>
          </>
        }
      />

      <CapacityStrip
        status={status.data}
        action={
          paused > 0 && active === 0 ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={resumeAll.isPending}
              title={t`Every paused search goes on as soon as there is a slot for it`}
              onClick={() => resumeAll.mutate()}
            >
              <Play aria-hidden />
              <Trans>Resume searches</Trans>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={active === 0 || pauseAll.isPending}
              title={
                active === 0
                  ? t`Nothing is searching, so there is nothing to pause`
                  : t`Every search frees its slot but keeps its memory. Quick looks go on.`
              }
              onClick={() => pauseAll.mutate()}
            >
              <Pause aria-hidden />
              <Trans>Pause searches</Trans>
            </Button>
          )
        }
      />

      {games.isPending ? <Skeleton className="h-24 w-full" data-testid="correspondence-loading" /> : null}
      {games.error ? (
        <div className="rounded-md border border-blunder/28 bg-blunder/5 px-3 py-2.5">
          <p className="text-data text-blunder">
            <Trans>The correspondence games could not be read.</Trans>
          </p>
          <p className="mt-1 font-mono text-label text-blunder/80">{games.error.message}</p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-2.5"
            onClick={() => void games.refetch()}
          >
            <RefreshCw aria-hidden />
            <Trans>Try again</Trans>
          </Button>
        </div>
      ) : null}

      {/* `flex-none` on every section: the page body is a scrolling column and a Section
          may shrink (`min-h-0`), so on a phone, where the page is taller than the screen,
          the sections had shrunk and drawn over each other instead of scrolling. */}
      {games.data ? (
        <>
          <Section
            className="flex-none"
            title={<Trans>Your move</Trans>}
            detail={t`by due date`}
            end={<span className="font-mono text-label text-dim">{cut.yourMove.length}</span>}
          >
            {cut.yourMove.length === 0 ? (
              <Empty>
                <Trans>Nothing is waiting on you.</Trans>
              </Empty>
            ) : (
              <OngoingTable games={cut.yourMove} dueHeading={t`Due`} />
            )}
          </Section>

          <Section
            className="flex-none"
            title={<Trans>Waiting for the opponent</Trans>}
            end={<span className="font-mono text-label text-dim">{cut.waiting.length}</span>}
          >
            {cut.waiting.length === 0 ? (
              <Empty>
                <Trans>No move of yours is out with an opponent.</Trans>
              </Empty>
            ) : (
              <OngoingTable games={cut.waiting} dueHeading={t`Sent`} />
            )}
          </Section>

          <Section
            className="flex-none"
            title={<Trans>Running now</Trans>}
            detail={t`every engine on every game`}
            end={<span className="font-mono text-label text-dim">{rows.length}</span>}
          >
            <RunningNow
              searches={rows}
              games={games.data.games}
              status={status.data}
              hosts={hosts}
              now={now}
            />
          </Section>

          <Section className="flex-none" title={<Trans>Finished</Trans>} detail={t`in the library now`}>
            {cut.finished.length === 0 ? (
              <Empty>
                <Trans>No correspondence game has finished yet.</Trans>
              </Empty>
            ) : (
              cut.finished
                .slice(0, 6)
                .map((game) => <FinishedRow key={game.game_id} game={game} />)
            )}
          </Section>
        </>
      ) : null}

      {dialog === 'new' ? (
        <NewGameDialog
          pending={create.isPending}
          error={create.error?.message ?? null}
          onCreate={(body) => create.mutate(body)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'import' ? (
        <ImportPgnDialog
          pending={importPgn.isPending}
          error={importPgn.error?.message ?? null}
          onImport={(body) => importPgn.mutate(body)}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </PageBody>
  )
}
