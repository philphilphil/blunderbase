/**
 * Every engine on every game, on one screen — IDeA's status window, which is the thing a
 * multi-game correspondence player looks at first.
 *
 * A card per search rather than a row per game: a game can carry two engines and a machine
 * can carry four searches, and the question this section answers is "what is my hardware
 * doing", not "what are my games doing" — the tables above already answer that one.
 *
 * The paused ones are here too, greyed, saying how much memory they still keep. Leaving them
 * out would make the section disagree with the capacity strip three lines above it. So are
 * the **quick looks** (`task` in the code and the API), marked as such: they are the other
 * half of what the hardware is doing, and a dozen of them out on a runner is exactly the
 * thing this section exists to show. One carries its budget rather than a depth — nothing
 * streams pictures out of the analysis queue — and the host it names is where its engine
 * lives.
 *
 * Each card carries the game, the move, the engine's own number and both of its counters —
 * depth and nodes — because for Leela the second is the one that means anything. The number is
 * White's like every other on the page, and the move stands beside it because the search may
 * be on a side line: without it the number would read as the game's own evaluation, and two
 * searches in one game could not be told apart.
 *
 * A card that opens its game is a clickable row in card form: it lifts to `raised` under
 * the pointer like every row does. Its state is the status dot's grammar — green (pulsing)
 * while an engine works, amber paused with its memory, grey waiting — and "quick look" is a
 * borderless tint.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from 'react-router-dom'

import { StatusDot } from '@/components/badges/StatusDot'
import { Badge } from '@/components/ui/badge'

import type {
  CorrespondenceGameSummary,
  CorrespondenceSearch,
  CorrespondenceStatus,
} from '@/lib/api/types'
import { formatNodes, formatScore } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'

import { opponentOf, rowAsWhite } from '../format'
import {
  formatSpan,
  heldMegabytes,
  isLive,
  isTask,
  isWarm,
  pausedWords,
  runningSeconds,
} from '../searches'

/** The game a search belongs to, by id, so a card can name it and link to it. */
export function gamesById(
  games: readonly CorrespondenceGameSummary[],
): Map<number, CorrespondenceGameSummary> {
  return new Map(games.map((game) => [game.game_id, game]))
}

function Card({
  search,
  game,
  host,
  memory,
  now,
}: {
  search: CorrespondenceSearch
  game: CorrespondenceGameSummary | undefined
  /** Where this one is being worked: a runner's name, or null for this machine. */
  host: string | null
  /** What its process holds while it is paused, in MB, or null when nobody set a Hash. */
  memory: number | null
  now: number
}) {
  const { t } = useLingui()
  const notate = useNotation()
  const live = isLive(search)
  const warm = isWarm(search)
  const task = isTask(search)
  const snapshot = live ? (search.snapshot ?? null) : null
  const elapsed = runningSeconds(search, now)
  const last = search.san ? notate(search.san) : null
  const detail = [
    game ? opponentOf(game) : null,
    // A task sends no snapshots — it is a run in the analysis queue and nobody is watching
    // it half a second at a time — so what it can say about its size is its budget, which
    // is what it was queued with: nodes, or the time a refresh gives each position.
    task && search.limit_nodes ? t`up to ${formatNodes(search.limit_nodes)} nodes` : null,
    task && search.limit_seconds ? t`up to ${formatSpan(search.limit_seconds)}` : null,
    snapshot?.depth ? t`depth ${snapshot.depth}` : null,
    snapshot?.nodes ? t`${formatNodes(snapshot.nodes)} nodes` : null,
    live && elapsed !== null ? formatSpan(elapsed) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const body = (
    <div
      data-testid={`running-search-${search.id}`}
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2.5 gap-y-0.5 rounded-md border border-line bg-surface px-2.5 py-2',
        game && 'transition-colors group-hover/card:bg-raised',
        !live && 'opacity-70',
      )}
    >
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate text-data font-semibold text-ink">
          {search.engine_name ?? t`Engine`}
        </span>
        {task ? (
          <Badge
            className="flex-none"
            title={t`A short look with a fixed limit, in the analysis queue`}
          >
            <Trans>quick look</Trans>
          </Badge>
        ) : null}
      </span>
      <span className="flex items-baseline gap-2">
        <span className="whitespace-nowrap text-meta text-dim">
          {last ? t`after ${last}` : t`starting position`}
        </span>
        <span className="font-mono text-lead font-semibold text-body">
          {formatScore(rowAsWhite(snapshot?.lines?.[0], { turn: search.turn ?? 'white' }))}
        </span>
      </span>
      <span className="col-span-2 truncate text-meta text-dim">{detail || '—'}</span>
      <span className="col-span-2 flex items-center gap-1.5 text-meta text-dim-2">
        <StatusDot tone={live ? 'working' : warm ? 'degraded' : 'waiting'} />
        {task && live ? (
          <Trans>being worked on</Trans>
        ) : task ? (
          <Trans>waiting in the analysis queue</Trans>
        ) : live ? (
          <Trans>searching</Trans>
        ) : search.status === 'paused' ? (
          pausedWords(search, memory)
        ) : (
          <Trans>waiting for a slot</Trans>
        )}
        {/* Where the work is. A search says so on its own row; a task says where its
            engine lives, which is the same answer — a task runs on its engine's host, and
            that is the whole reason a runner's engine may be the task engine. */}
        <span className="ml-auto">{host ?? <Trans>this machine</Trans>}</span>
      </span>
    </div>
  )

  return game ? (
    <Link
      to={`/correspondence/${game.game_id}?node=${search.node_id}`}
      className="group/card block rounded-md no-underline"
    >
      {body}
    </Link>
  ) : (
    body
  )
}

export function RunningNow({
  searches,
  games,
  status,
  hosts,
  now,
}: {
  searches: readonly CorrespondenceSearch[]
  games: readonly CorrespondenceGameSummary[]
  /** Where the memory of a paused search is read from. */
  status: CorrespondenceStatus | undefined
  /** Engine id → the runner it lives on, absent or null for this machine. */
  hosts?: ReadonlyMap<number, string | null>
  /** Now, in milliseconds — the page owns the clock so one tick redraws the whole section. */
  now: number
}) {
  const byId = gamesById(games)
  if (searches.length === 0) {
    return (
      <p className="py-4 text-data text-dim">
        <Trans>No engine is on a correspondence position right now.</Trans>
      </p>
    )
  }
  return (
    <div
      data-testid="correspondence-running"
      className="grid gap-2.5 pt-3 [grid-template-columns:repeat(auto-fill,minmax(17rem,1fr))]"
    >
      {searches.map((search) => (
        <Card
          key={search.id}
          search={search}
          game={search.game_id === null ? undefined : byId.get(search.game_id ?? -1)}
          host={(search.engine_id === null ? null : hosts?.get(search.engine_id ?? -1)) ?? null}
          memory={heldMegabytes(search, status)}
          now={now}
        />
      ))}
    </div>
  )
}
