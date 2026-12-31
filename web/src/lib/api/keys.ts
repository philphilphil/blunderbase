import type { QueryKey } from '@tanstack/react-query'

import type { Color, GameFilters, Source } from './types'
import type {
  BlundersQuery,
  CompareQuery,
  ExplorerQuery,
  GameDetailQuery,
  GameQuery,
  NoteQuery,
  PositionsQuery,
  ReferenceExplorerQuery,
  StatsDashboardQuery,
  WorstMomentsQuery,
} from './endpoints'

/**
 * One place every query key is built.
 *
 * The keys are hierarchical on purpose: `['games']` invalidates every games query,
 * `['games', 'detail', 7]` only that game. `src/lib/events/invalidation.ts` maps socket
 * events onto these prefixes, so the two files have to stay in step.
 */
export const queryKeys = {
  health: (): QueryKey => ['health'],

  /**
   * The one query that survives signing out — everything else is cleared with the session,
   * and `AuthProvider` tells the two apart by this prefix.
   */
  auth: (): QueryKey => ['auth'],

  /** The analysis configuration read. Its Maia values also ride on `auth()`. */
  settings: (): QueryKey => ['settings'],

  /**
   * Whether the owner has seen the orientation tour. Under a key of its own rather than
   * `settings()`: the analysis form's PUT writes that key wholesale, and a flag about the
   * person must not be replaced by an answer that never mentions it.
   */
  tour: (): QueryKey => ['tour'],

  /**
   * The games list's columns, as the owner arranged them. A root of its own for the tour's
   * reason, and not under `games()` either: every import and delete invalidates that root,
   * and none of them says anything about which columns the list shows.
   */
  gameColumns: (): QueryKey => ['gameColumns'],

  games: (): QueryKey => ['games'],
  gameList: (query: GameQuery = {}): QueryKey => ['games', 'list', query],
  gameCards: (query: GameQuery = {}): QueryKey => ['games', 'cards', query],
  /**
   * How many games a reset of the synced games would take. A corner of `['games']` although
   * it is read from `/library`: every import and every delete moves it.
   */
  syncedGames: (): QueryKey => ['games', 'synced'],
  gameDetails: (): QueryKey => ['games', 'detail'],
  gameDetail: (id: number, query: GameDetailQuery = {}): QueryKey => [
    'games',
    'detail',
    id,
    query,
  ],

  /**
   * The collections. Their own root rather than a corner of `['games']`: a rename or a new
   * colour moves no game row (rows carry ids only), and every import invalidates
   * `['games']` — which would refetch every collection's count and score line for a sync
   * that matched no rule.
   * Membership moving is announced as `collections.changed`, which takes both roots.
   */
  collections: (): QueryKey => ['collections'],
  collectionList: (): QueryKey => ['collections', 'list'],
  /**
   * Every collection with its score line — the Collections screen. The one collections key
   * an analysis moves (blunders per 100 moves), so `analysis.done` names it alone.
   */
  collectionOverview: (): QueryKey => ['collections', 'overview'],

  /**
   * The rail's Filters fold and `⌘K`. A root of its own: only saving or forgetting one moves
   * it (`saved_filters.changed`), and neither moves a game.
   */
  savedFilters: (): QueryKey => ['saved-filters'],

  library: (): QueryKey => ['library'],
  backupEstimate: (): QueryKey => ['library', 'backup-estimate'],
  /**
   * The deletion record. Under `['library']` because it is an installation-wide list
   * rather than a cut of the games — and deliberately *not* under `['games']`, whose every
   * socket event would otherwise refetch a list that only a delete or a forget can change.
   */
  deletedGames: (query: { limit?: number; offset?: number } = {}): QueryKey => [
    'library',
    'deleted-games',
    query,
  ],

  analysis: (): QueryKey => ['analysis'],
  queue: (): QueryKey => ['analysis', 'queue'],
  backfill: (): QueryKey => ['analysis', 'backfill'],
  /**
   * Under `['analysis']` on purpose: every analysis event marks it stale, so the count on
   * the fill button catches up as the runs it queued come back.
   */
  maiaFill: (): QueryKey => ['analysis', 'maia-fill'],
  /**
   * The Analysis page's whole picture. Under `['analysis']` for the same reason the fill
   * count is: every socket frame about a run makes the split, the backlog counts and the
   * estimates stale, and `invalidationsFor` already names that prefix.
   */
  coverage: (): QueryKey => ['analysis', 'coverage'],
  runs: (gameId: number): QueryKey => ['analysis', 'runs', gameId],
  /** The failures, listed by status rather than by game — no game to key them under. */
  failedRuns: (limit: number): QueryKey => ['analysis', 'runs', 'failed', limit],
  run: (runId: number): QueryKey => ['analysis', 'run', runId],
  runEvals: (runId: number, window: { ply_start?: number; ply_end?: number } = {}): QueryKey => [
    'analysis',
    'run',
    runId,
    'evals',
    window,
  ],

  imports: (): QueryKey => ['import'],
  importJobs: (query: { source?: Source; limit?: number; offset?: number } = {}): QueryKey => [
    'import',
    'jobs',
    query,
  ],
  importJob: (id: number): QueryKey => ['import', 'job', id],
  syncSchedule: (): QueryKey => ['import', 'schedule'],

  explorer: (): QueryKey => ['explorer'],
  explorerTree: (query: ExplorerQuery = {}): QueryKey => ['explorer', 'tree', query],
  // Keyed by the position, not by the game: walking back and forth over the same square
  // asks once, and two games that transpose share the answer.
  explorerBook: (fen: string): QueryKey => ['explorer', 'book', fen],
  explorerPositions: (fen: string, query: PositionsQuery = {}): QueryKey => [
    'explorer',
    'positions',
    fen,
    query,
  ],
  /**
   * What the owner knows about a position (`/positions/knowledge`), one entry per square.
   * A corner of `['explorer']` on purpose: everything that makes the explorer stale — any
   * note written, a finished analysis, a collection or a correspondence move — moves this
   * answer too, so it rides on those invalidations rather than being listed beside them.
   * Repertoire writes are the one thing the explorer ignores, so they name `positionKnowledgeAll`.
   */
  positionKnowledgeAll: (): QueryKey => ['explorer', 'knowledge'],
  positionKnowledge: (fen: string): QueryKey => ['explorer', 'knowledge', fen],

  /**
   * The outside books — Lichess's masters and rated databases, read through
   * `/reference/*`. Their own root and emphatically not a corner of `['explorer']`: that
   * prefix is invalidated by every analysis event and every note write, and none of those
   * can change what a million strangers played in 1997. Sharing it would put a request to
   * Lichess behind every game the owner imports.
   */
  reference: (): QueryKey => ['reference'],
  referenceExplorer: (query: ReferenceExplorerQuery): QueryKey => [
    'reference',
    'explorer',
    query,
  ],
  referenceGame: (source: string, gameId: string): QueryKey => [
    'reference',
    'game',
    source,
    gameId,
  ],
  /** Under the same root, so connecting Lichess refetches the tree that failed without it. */
  referenceToken: (): QueryKey => ['reference', 'token'],

  /**
   * The owner's Lichess sign-in. Its own root, so the live import saying it reconnected
   * refreshes the status line and not every reference lookup; a connect or a disconnect
   * invalidates `['reference']` beside it (`lib/events/invalidation.ts`).
   */
  lichess: (): QueryKey => ['lichess'],
  lichessConnection: (): QueryKey => ['lichess', 'connection'],

  /**
   * The two opening repertoires. Their own root and deliberately not a corner of
   * `['explorer']`: a repertoire is what the owner *intends* to play and changes only when
   * they edit it, so no analysis event and no import may mark it stale — and one edit to
   * White's tree must not refetch Black's, which is why the colour is part of the key.
   */
  repertoire: (): QueryKey => ['repertoire'],
  repertoireTree: (color: Color): QueryKey => ['repertoire', 'tree', color],

  stats: (): QueryKey => ['stats'],
  statsDimensions: (): QueryKey => ['stats', 'dimensions'],
  statsProfile: (): QueryKey => ['stats', 'profile'],
  statsDashboard: (query: StatsDashboardQuery = {}): QueryKey => [
    'stats',
    'dashboard',
    query,
  ],
  statsDimension: (dimension: string, filters: GameFilters = {}): QueryKey => [
    'stats',
    'dimension',
    dimension,
    filters,
  ],
  worstMoments: (query: WorstMomentsQuery = {}): QueryKey => [
    'stats',
    'worst-moments',
    query,
  ],
  blunders: (query: BlundersQuery = {}): QueryKey => ['stats', 'blunders', query],
  compare: (query: CompareQuery): QueryKey => ['stats', 'compare', query],

  engines: (): QueryKey => ['engines'],
  engineList: (enabledOnly = false): QueryKey => ['engines', 'list', enabledOnly],
  engine: (id: number): QueryKey => ['engines', 'detail', id],
  /** Under `engines`, so anything that changes an engine refreshes who can be played. */
  practiceOpponents: (): QueryKey => ['engines', 'practice'],
  engineRoles: (): QueryKey => ['engines', 'roles'],
  /**
   * The Analyse dialog's engine list. Under `['engines']` rather than `['analysis']`: what
   * moves it is an engine added, switched off, reassigned or a runner coming and going —
   * all of which already invalidate that prefix — and not every run the queue finishes.
   */
  analysisEngines: (): QueryKey => ['engines', 'analysis'],

  runners: (): QueryKey => ['runners'],
  runnerList: (): QueryKey => ['runners', 'list'],
  runnersStatus: (): QueryKey => ['runners', 'status'],

  mcpKeys: (): QueryKey => ['mcp-keys'],

  streams: (): QueryKey => ['streams'],
  streamList: (): QueryKey => ['streams', 'list'],

  /** One entry per query text, so re-typing a query the palette already asked is instant. */
  search: (q: string, limit: number): QueryKey => ['search', q, limit],

  notes: (): QueryKey => ['notes'],
  noteList: (query: NoteQuery = {}): QueryKey => ['notes', 'list', query],
  note: (id: number): QueryKey => ['notes', 'detail', id],
  /** The notes on the Board's moves. `board` names those moves: they are the question. */
  boardNotes: (board: string): QueryKey => ['notes', 'board', board],
  noteTags: (): QueryKey => ['notes', 'tags'],
  noteSymbols: (): QueryKey => ['notes', 'symbols'],

  /**
   * Kept variations. Their own prefix rather than a corner of `['games']`: pinning a line
   * changes no game row, and every note event that names a line invalidates this alone.
   */
  lines: (): QueryKey => ['lines'],
  gameLines: (gameId: number): QueryKey => ['lines', 'game', gameId],

  maia: (): QueryKey => ['maia'],
  /**
   * One entry per position and set of levels, so stepping back into a line is instant.
   *
   * The levels are part of the key rather than a filter over one answer: a query for
   * 1500-and-1900 and a query for 1500 alone are different requests, and the second must
   * not read the first's cache entry as though it had asked for one level.
   */
  maiaPredictions: (): QueryKey => ['maia', 'predictions'],
  maiaModel: (): QueryKey => ['maia', 'model'],
  /** Outside `maia`: a measurement of the machine, which nothing the app does makes stale. */
  maiaSpeed: (): QueryKey => ['maia-speed'],
  maiaPolicy: (
    fen: string,
    elos: readonly number[] | null,
    rolloutPlies: number,
  ): QueryKey => ['maia', 'policy', fen, elos, rolloutPlies],

  live: (): QueryKey => ['live'],

  /**
   * The correspondence games and their trees. Their own root rather than a corner of
   * `['games']`: the tree, the deadlines and the move list are one document that only a
   * correspondence write changes, and `['games']` is invalidated by every import and every
   * finished analysis run — which would refetch a tree of two hundred nodes for news that
   * cannot have touched it.
   *
   * `correspondenceGame` is keyed by the *library* game id, which is what the route
   * `/correspondence/:id` carries and what `correspondence.updated` names.
   */
  correspondence: (): QueryKey => ['correspondence'],
  correspondenceGames: (state?: 'ongoing' | 'finished'): QueryKey => [
    'correspondence',
    'list',
    state ?? null,
  ],
  /**
   * Every cached cut of the list at once — what a snapshot patches, since each row carries
   * the game's running searches as engine chips and the state is part of the key.
   */
  correspondenceGameLists: (): QueryKey => ['correspondence', 'list'],
  correspondenceGame: (gameId: number): QueryKey => ['correspondence', 'game', gameId],
  /**
   * Every search over every game — what "Running now" reads. Under the same root as the
   * games, so `correspondence.search` invalidating `['correspondence']` catches the list,
   * the trees and this at once.
   */
  correspondenceSearches: (active = true): QueryKey => ['correspondence', 'searches', active],
  /** Slots, parked processes, hosts and the engines the picker offers. */
  correspondenceStatus: (): QueryKey => ['correspondence', 'status'],
  /** The threads and hash one engine may be given for a search, and what the last one had. */
  correspondenceSearchOptions: (engineId: number | null): QueryKey => [
    'correspondence',
    'search-options',
    engineId,
  ],
} as const
