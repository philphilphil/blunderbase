import type { QueryKey } from '@tanstack/react-query'

import { queryKeys } from '@/lib/api/keys'

import type { AnyEvent } from './types'

/**
 * Which cached queries one socket event makes stale.
 *
 * Returned keys are *prefixes*: `['games']` is invalidated with the default
 * `exact: false`, so it takes every games list and every game detail with it. Kept
 * deliberately narrow where an event fires often — `analysis.progress` arrives once per
 * analysed ply and must not drag the games table along with it.
 *
 * `live.updated` returns nothing on purpose: the frame carries the whole `LiveState`, so
 * the events provider writes it into the cache instead of refetching `/live`.
 */
export function invalidationsFor(event: AnyEvent): QueryKey[] {
  switch (event.event) {
    // A sync writes games, so the tables, the counts and the aggregates all move; every
    // imported game is also enqueued for an analysis pass, which the queue widget shows.
    case 'import.started':
    case 'import.game':
    case 'import.finished':
      return [queryKeys.imports(), queryKeys.games(), queryKeys.stats(), queryKeys.queue()]

    // Lifecycle: the queue and the game's own analysis rows, which `['analysis']` covers as
    // the prefix of `['analysis', 'queue']`. The games table is deliberately *not* here —
    // queueing sixty games is sixty `queued` frames and sixty `running` frames, and each one
    // would send every loaded page of `/games?cards=true` plus the badge counts back out. The
    // queue widget is the live view of a run's lifecycle; the game's own badge catching up at
    // `analysis.done` is soon enough. The Games page's own Analyse refreshes the table once
    // when its request answers (`useRequestAnalysisBatch`), which is what turns its rows to
    // "In queue".
    case 'analysis.queued':
    case 'analysis.running':
      return [queryKeys.analysis()]

    // A run taken back wrote no evals, but its game's row said "In queue" and no longer
    // should. One frame per run a person stopped by hand, so the table can afford it.
    case 'analysis.cancelled':
      return [queryKeys.analysis(), queryKeys.games()]

    // Nothing about a run row changes while it works, only how far along it is.
    case 'analysis.progress':
      return [queryKeys.queue()]

    // A queue-wide write — a backfill, the backfill's stop, the queue cleared — announced
    // once for the whole operation rather than once per game. No evals moved, but every
    // affected row's "In queue" did, and one frame for ten thousand games is one refetch of
    // the table, which is what the per-run frames above could not afford.
    case 'analysis.backfill':
      return [queryKeys.analysis(), queryKeys.games()]

    // The button in the top bar, pressed here or in another tab. Narrower than the rest of
    // the analysis events on purpose: pausing changes nothing about any run row, only
    // whether the queue is moving, and `/analysis/queue` is the one answer that says so.
    case 'analysis.paused':
      return [queryKeys.queue()]

    // New evals: classifications, eval curves, worst moments, explorer eval drops — and the
    // Collections screen's "blunders / 100 moves", which is the one number on its cards an
    // analysis moves. Only the overview: the plain list's counts are membership, not
    // analysis, and every chip and name lookup reads that one.
    case 'analysis.done':
    case 'analysis.failed':
      return [
        queryKeys.analysis(),
        queryKeys.games(),
        queryKeys.stats(),
        queryKeys.explorer(),
        queryKeys.collectionOverview(),
      ]

    // A note the coach wrote over MCP, or one written in another tab. Notes ride along in
    // the game detail payload, so that one game is refetched, but the games *table* is
    // untouched. A note pinned to a variation also changes what that game's kept lines
    // carry, which is its own prefix — so only a note that names a line pays for it.
    // The explorer is unconditional: every move row in its tree carries the newest note on
    // the position that move leads to, and a note is written against a position whether or
    // not it names a game, so any note event can have changed one of those rows. So is
    // correspondence, for the same reason: a tree node carries how many notes its position
    // has, and a position note names no game.
    case 'note.created':
    case 'note.updated':
    case 'note.deleted': {
      const keys: QueryKey[] = [queryKeys.notes(), queryKeys.explorer(), queryKeys.correspondence()]
      const anchors = event as { game_id?: number | null; line_id?: number | null }
      if (typeof anchors.line_id === 'number') keys.push(queryKeys.lines())
      if (typeof anchors.game_id === 'number') keys.push(['games', 'detail', anchors.game_id])
      return keys
    }

    // A variation kept or unpinned: the lines, the notes hanging off them — unpinning
    // clears a note's `line_id` rather than deleting the note — and the one game, whose
    // detail payload names its notes.
    case 'line.created':
    case 'line.deleted': {
      const keys: QueryKey[] = [queryKeys.lines(), queryKeys.notes()]
      const gameId = (event as { game_id?: number | null }).game_id
      if (typeof gameId === 'number') keys.push(['games', 'detail', gameId])
      return keys
    }

    // A link coming or going changes where work can run: the runner rows, the backlog's
    // split between destinations, and the engines themselves — a disconnect flips
    // `enabled` on that runner's rows and with it whether a role's engine is available and
    // what the Analyse dialog offers (`['engines']` is a prefix of `['engines', 'roles']`
    // and `['engines', 'analysis']`). A new Maia on a runner also turns Maia's switch on,
    // which the settings carry.
    case 'runner.connected':
      return [
        queryKeys.runners(),
        queryKeys.queue(),
        queryKeys.engines(),
        queryKeys.settings(),
      ]
    // The built-in Maia's download is over: there may be a new engine in the human-move role,
    // and with it levels to fill in.
    case 'maia.updated':
      return [
        queryKeys.maia(),
        queryKeys.engines(),
        queryKeys.settings(),
        queryKeys.analysis(),
      ]
    case 'runner.disconnected':
      return [queryKeys.runners(), queryKeys.queue(), queryKeys.engines()]

    // Fires per slot taken and freed, so it must not drag the engine list along.
    case 'runner.updated':
      return [queryKeys.runners(), queryKeys.queue()]

    // A move, an edit, a node, a deadline: one frame for all of them, because the tree, the
    // move list and the deadlines are one document.
    // The correspondence root rather than the one game's key: the list is asked for in
    // three cuts (no state, ongoing, finished) and a move changes every one of them, so
    // naming the game alone would leave the sections behind. There are a handful of these
    // queries at most and one of them is mounted at a time.
    // The library keys ride along when the `Game` row itself moved, because a correspondence
    // game is a `Game` and playing a move rewrites it — `append_move` restamps the moves, the
    // ply count, the PGN, the opening and the dedup hash, clears the card and adds a
    // `GamePosition`, which is a row the games table, that game's page and the explorer's
    // counts all read. That frame arrives a few times a day, so the breadth costs nothing.
    // A `tree` frame is the opposite: a node, an eval or an absorbed task, one per finished
    // task, which an overnight `expand` fires up to a hundred and fifty of. Nothing outside
    // correspondence changed, and the 3s cooldown throttles a burst but not a stream one
    // every ninety seconds — so those keys stay out of it.
    case 'correspondence.updated': {
      const keys: QueryKey[] = [queryKeys.correspondence()]
      const scope = (event as { scope?: string }).scope
      if (scope !== 'tree') keys.push(queryKeys.games(), queryKeys.explorer())
      return keys
    }

    // A search changed state: queued, started, parked, ended. The correspondence root
    // only — a search touches the tree's stored evals at its FINAL checkpoint and says so
    // with its own `correspondence.updated`, so the library and the explorer stay out of
    // this. Six frames over three days, one per transition.
    case 'correspondence.search':
      return [queryKeys.correspondence()]

    // A sign-in or a sign-out changes what the reference books can answer, so their root
    // goes too. The live import reporting that it reconnected changes the status line and
    // nothing else, and a flaky network would otherwise re-ask Lichess for every open book.
    // Lichess ticked in or out of syncing leaves the sign-in alone as well, but moves the
    // box's tick, which the status line is read from: another window has to hear of it.
    case 'lichess.connection':
      if ('stream' in event && event.stream) return [queryKeys.lichess()]
      if ('sync' in event && event.sync !== undefined)
        return [queryKeys.lichess(), queryKeys.syncSchedule()]
      return [queryKeys.lichess(), queryKeys.reference()]

    // A collection made, renamed or deleted, or games put in or taken out. The counts and
    // the Collections screen's score lines are `['collections']`; every games row
    // carries its memberships and a list can be filtered to one collection; Stats and the
    // explorer can be scoped to one too. A change that moved no game — a rename, a colour,
    // a rule edited but not applied — says so (`membership: false`) and touches the first
    // of these alone: the others are the expensive reads, and none of their answers moved.
    // A frame without the key is from a server that did not say, and is taken as moved.
    case 'collections.changed':
      return (event as { membership?: boolean }).membership === false
        ? [queryKeys.collections()]
        : [queryKeys.collections(), queryKeys.games(), queryKeys.stats(), queryKeys.explorer()]

    case 'saved_filters.changed':
      return [queryKeys.savedFilters()]

    // The assistant writes the repertoire too, and a page still showing the old tree would
    // offer to delete moves that are gone. The same two keys as a write made here
    // (`repertoireWritten` in `lib/api/queries.ts`).
    case 'repertoire.changed':
      return [queryKeys.repertoire(), queryKeys.positionKnowledgeAll()]

    // Carried whole on the socket, and a keepalive is not news. `stream.snapshot` arrives
    // twice a second per open board — refetching on it would be a refetch loop, and
    // `correspondence.snapshot` is the same thing over a search that runs for days. Both
    // are written into the cache instead: `lib/events/correspondenceSnapshots.ts`.
    case 'stream.started':
    case 'stream.snapshot':
    case 'stream.ended':
    case 'correspondence.snapshot':
    case 'live.updated':
    case 'ping':
      return []

    default:
      return []
  }
}

/** Drop keys that another key in the list already covers, so one refetch does the work. */
export function dedupeKeys(keys: QueryKey[]): QueryKey[] {
  const unique = new Map<string, QueryKey>()
  for (const key of keys) unique.set(JSON.stringify(key), key)
  const candidates = [...unique.values()]
  return candidates.filter(
    (key) => !candidates.some((other) => other !== key && isPrefixOf(other, key)),
  )
}

function isPrefixOf(prefix: QueryKey, key: QueryKey): boolean {
  if (prefix.length >= key.length) return false
  return prefix.every((part, index) => JSON.stringify(part) === JSON.stringify(key[index]))
}
