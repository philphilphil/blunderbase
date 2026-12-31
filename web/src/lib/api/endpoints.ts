/**
 * One function per backend route (`backend/api/routes/*.py`), typed against
 * `backend/api/schemas.py`. Nothing here caches — that is TanStack Query's job in
 * `queries.ts`.
 */
import { desktopBootstrapHeaders } from '@/lib/desktop/nativeBridge'

import { apiUrl, http, requestDownload, type QueryValue } from './client'
import type {
  AnalysisCoverage,
  AnalysisRequest,
  AppSettings,
  AppSettingsUpdate,
  AuthStatus,
  BackfillCancelled,
  BlunderList,
  BackfillPreview,
  BackfillStarted,
  BackupEstimate,
  BackupPrepared,
  BatchAnalysisRequest,
  BatchAnalysisResponse,
  Collection,
  CollectionCreate,
  CollectionGamesAdded,
  CollectionGamesRemoved,
  CollectionList,
  CollectionOverview,
  CollectionUpdate,
  Color,
  ComparisonResponse,
  CorrespondenceExpand,
  CorrespondenceExpansion,
  CorrespondenceFinishRequest,
  CorrespondenceGameCreate,
  CorrespondenceGameDetail,
  CorrespondenceGameFinished,
  CorrespondenceGameList,
  CorrespondenceGameUpdate,
  CorrespondenceNode,
  CorrespondenceNodeAdded,
  CorrespondenceNodeCreate,
  CorrespondenceNodeUpdate,
  CorrespondencePgnImport,
  CorrespondenceRefresh,
  CorrespondenceSearch,
  CorrespondenceSearchCreate,
  CorrespondenceSearchEngine,
  CorrespondenceSearchList,
  CorrespondenceSearchOptions,
  CorrespondenceState,
  CorrespondenceStatus,
  DimensionList,
  EngineCreate,
  EngineDeleteResult,
  EngineResponse,
  EngineRolesResponse,
  EngineRolesUpdate,
  EngineUpdate,
  ErrorKind,
  ExplorerResponse,
  GameCardList,
  GameColumns,
  GameColumnsUpdate,
  GameDetail,
  GameFilters,
  GameList,
  GameSummary,
  DeletedGameList,
  DeletionsForgotten,
  GamesRemoved,
  Health,
  ImportJob,
  ImportCancelling,
  ImportJobList,
  ImportRequest,
  ImportStarted,
  SyncedGames,
  SyncedGamesReset,
  SyncSchedule,
  LineCreate,
  LichessConnection,
  LichessConnectRequest,
  LichessConnectStarted,
  LineResponse,
  LiveNote,
  LiveOpen,
  LiveState,
  MaiaFillReceipt,
  MaiaFillStatus,
  MaiaPolicyRequest,
  MaiaPolicyResponse,
  MaiaModel,
  MaiaModelSpeed,
  MaiaPredictions,
  MaiaPredictionsDeleted,
  MaiaSize,
  PracticeMoveRequest,
  PracticeMoveResponse,
  PracticeOpponents,
  McpKeyCreate,
  McpKeyCreated,
  McpKeyResponse,
  MomentResponse,
  MoveEvalResponse,
  NoteCreate,
  NoteExportFormat,
  NoteResponse,
  NoteScope,
  NoteSource,
  NoteSymbols,
  NoteUpdate,
  Outcome,
  PositionAnalysis,
  GameBookEntry,
  PositionKnowledge,
  PositionOccurrence,
  ProbeRequest,
  ProbeResponse,
  ProfileResponse,
  QueueCleared,
  QueuePaused,
  RunCancelled,
  QueueStatus,
  ReferenceExplorerResponse,
  ReferenceGame,
  ReferenceImported,
  ReferenceSource,
  ReferenceTokenStatus,
  RepertoireLineCreate,
  RepertoireImported,
  RepertoireLineCreated,
  RepertoireMoveUpdate,
  RepertoireNode,
  RepertoireTree,
  RetryFailedReceipt,
  RunnerCreate,
  RunnerCreated,
  RunnerResponse,
  RunnersStatus,
  RunnerUpdate,
  RunResponse,
  RunStatus,
  SampleRequest,
  SampleResponse,
  SearchResponse,
  Source,
  Speed,
  StatsDashboardResponse,
  StatsResponse,
  StoredFilter,
  StoredFilterCreate,
  StoredFilterList,
  StreamCreate,
  StreamResponse,
  StreamUpdate,
  TagCount,
  TourState,
} from './types'

function filterParams(filters: GameFilters = {}): Record<string, QueryValue> {
  return filters as Record<string, QueryValue>
}

// --- meta -----------------------------------------------------------------

export const health = () => http.get<Health>('/health')

// --- auth -----------------------------------------------------------------

/** Never guarded — this is the call the page makes before it renders anything. */
export const authStatus = () =>
  http.get<AuthStatus>('/auth/status', { headers: desktopBootstrapHeaders() })

/** First run only: a second caller gets a 409 `already_configured`. */
export const setupPassword = (password: string) =>
  http.post<AuthStatus>('/auth/setup', { body: { password } })

export const login = (password: string) =>
  http.post<AuthStatus>('/auth/login', { body: { password } })

/** Always 204, cookie cleared — a browser asking to be signed out is never refused. */
export const logout = () => http.post<void>('/auth/logout')

/** Signs every other browser out and hands this one a fresh cookie. */
export const changePassword = (current: string, next: string) =>
  http.post<AuthStatus>('/auth/password', { body: { current, new: next } })

// --- settings --------------------------------------------------------------

export const getAppSettings = () => http.get<AppSettings>('/settings')

/**
 * The whole of the settings, not a patch of them. The answer is what is in force
 * afterwards: an out-of-range level comes back clamped rather than refused.
 */
export const saveAppSettings = (body: AppSettingsUpdate) =>
  http.put<AppSettings>('/settings', { body })

export const getTourState = () => http.get<TourState>('/settings/tour')

/** `seen: false` is "Show the tour again"; the answer is the flag in force afterwards. */
export const setTourSeen = (seen: boolean) =>
  http.put<TourState>('/settings/tour', { body: { seen } })

export const getGameColumns = (signal?: AbortSignal) =>
  http.get<GameColumns>('/settings/game-columns', { signal })

/**
 * The whole arrangement, never a patch of it; `order: null` puts the default back. The
 * answer is what was kept: badly formed and repeated ids are dropped on the way in.
 */
export const saveGameColumns = (body: GameColumnsUpdate) =>
  http.put<GameColumns>('/settings/game-columns', { body })

// --- games ----------------------------------------------------------------

export interface GameQuery extends GameFilters {
  limit?: number
  offset?: number
  /**
   * Which column the whole filtered library is ordered by, and which way — the table's own
   * `SortKey` (`src/routes/games/sorting.ts`), which is deliberately the vocabulary
   * `backend/services/games.py: GAME_ORDERS` answers to. Sorting is the server's job
   * because a page is a page: reordering the fifty rows a client holds would answer a
   * different question than the one the column header asks.
   */
  order?: string
  direction?: 'asc' | 'desc'
}

export const listGames = (query: GameQuery = {}) =>
  http.get<GameList>('/games', { query: { ...filterParams(query), cards: false } })

/** The same page with the eval curve and the worst moments attached. */
export const listGameCards = (query: GameQuery = {}) =>
  http.get<GameCardList>('/games', { query: { ...filterParams(query), cards: true } })

export interface GameDetailQuery {
  ply_start?: number
  ply_end?: number
  notes?: boolean
}

export const getGame = (id: number, query: GameDetailQuery = {}) =>
  http.get<GameDetail>(`/games/${id}`, { query: query as Record<string, QueryValue> })

/**
 * The named games and everything that was only about them: their analysis, the notes
 * written against them and the variations kept off them. One id is a batch of one, so a
 * row's own delete and the selection footer's are the same call. The sync history stays —
 * an owner who deleted a game did not ask for the next sync to fetch it back.
 */
export const deleteGames = (gameIds: number[]) =>
  http.post<GamesRemoved>('/games/delete', { body: { game_ids: gameIds } })

/**
 * Show the engine on one game, or hold it back again (`GameSummary.engine_hidden`). The
 * "Show the engine" button on a game an import stored with the verdict held back; nothing
 * about the analysis moves, only whether this game's screens show it.
 */
export const setGameEngineHidden = (gameId: number, hidden: boolean) =>
  http.put<GameSummary>(`/games/${gameId}/engine`, { body: { hidden } })

/** The same over a selection; answers with how many games changed. */
export const setGamesEngineHidden = (gameIds: number[], hidden: boolean) =>
  http.post<{ games: number }>('/games/engine', { body: { game_ids: gameIds, hidden } })


/** Every stored game with notes and saved lines layered onto its original PGN. */
export const exportLibrary = () =>
  requestDownload('/games/export', { fallbackName: 'blunderbase-library.pgn' })

/** One game as PGN, with its notes, symbols, drawings and pinned lines: what is copied. */
export const getGamePgn = async (id: number): Promise<string> =>
  (await requestDownload(`/games/${id}/pgn`)).blob.text()

/** Approximate snapshot size without creating or scanning the backup. */
export const getBackupEstimate = () => http.get<BackupEstimate>('/library/backup/estimate')

/** Create and verify the snapshot while the calling screen can show preparation progress. */
export const prepareBackup = () => http.post<BackupPrepared>('/library/backup/prepare')

/** How many games `resetSyncedGames` would take. */
export const getSyncedGames = () => http.get<SyncedGames>('/library/synced-games')

/**
 * The owner's own games from Lichess, Chess.com and FICS, with what hangs off them and the
 * sync history the next import would otherwise resume from. Every other game stays. Server
 * mode checks its password again; desktop confirms through its native, passwordless
 * session. A 409 `sync_running` while one of the three sites is being synced.
 */
export const resetSyncedGames = (password?: string) =>
  http.post<SyncedGamesReset>('/library/synced-games/reset', { body: { password } })

/**
 * The games an import is refusing to store again, newest deletion first.
 *
 * Deleting a game deletes the only record of it, so these are what stop the next sync of a
 * source bringing it back as something new (`backend/db/models.py: DeletedGame`).
 */
export const listDeletedGames = (query: { limit?: number; offset?: number } = {}) =>
  http.get<DeletedGameList>('/library/deleted-games', {
    query: query as Record<string, QueryValue>,
  })

/**
 * Forget some deletions, or every one of them when `ids` is omitted.
 *
 * No game comes back from this call: what comes back is the ability to import one. The
 * next sync of that source, or a PGN carrying the game, stores it again as a new game —
 * without the analysis and the notes, which went with the original.
 */
export const forgetDeletions = (ids?: number[]) =>
  http.post<DeletionsForgotten>('/library/deleted-games/forget', { body: { ids } })

/** One prepared snapshot, streamed by the browser rather than buffered into a JS blob. */
export const preparedBackupUrl = (token: string) =>
  apiUrl(`/library/backup/prepared/${encodeURIComponent(token)}`)

// --- collections ------------------------------------------------------------

/** Every collection, by name (case-insensitive), each with its game count. */
export const listCollections = () => http.get<CollectionList>('/collections')

/** Every collection with its score line too — the Collections screen's cards. */
export const getCollectionOverview = () =>
  http.get<CollectionOverview>('/collections', { query: { with_summary: true } })

/**
 * A 409 `name_taken` for a name another collection already has, whatever its case; a 422
 * for a colour or a rule the backend does not know.
 */
export const createCollection = (body: CollectionCreate) =>
  http.post<Collection>('/collections', { body })

export const updateCollection = (id: number, body: CollectionUpdate) =>
  http.patch<Collection>(`/collections/${id}`, { body })

/** The collection goes; its games stay in the library, untouched. */
export const deleteCollection = (id: number) => http.delete<void>(`/collections/${id}`)

/** Put games in by hand. A game already in is a no-op, an unknown id is ignored. */
export const addToCollection = (id: number, gameIds: number[]) =>
  http.post<CollectionGamesAdded>(`/collections/${id}/games`, { body: { game_ids: gameIds } })

/** Take games out. The rule never puts them back on its own — only a new import can match. */
export const removeFromCollection = (id: number, gameIds: number[]) =>
  http.post<CollectionGamesRemoved>(`/collections/${id}/games/remove`, {
    body: { game_ids: gameIds },
  })

/** Run the collection's rule over the games already in the library, once. */
export const applyCollectionRule = (id: number) =>
  http.post<CollectionGamesAdded>(`/collections/${id}/apply-rule`)

// --- saved filters ----------------------------------------------------------

/** Every saved filter, in the order they were saved. */
export const listSavedFilters = () => http.get<StoredFilterList>('/saved-filters')

/** A cut that is already saved answers with the row it has, under its old name. */
export const saveFilter = (body: StoredFilterCreate) =>
  http.post<StoredFilter>('/saved-filters', { body })

export const forgetFilter = (id: number) => http.delete<void>(`/saved-filters/${id}`)

// --- import ---------------------------------------------------------------

export const listImportJobs = (
  query: { source?: Source; limit?: number; offset?: number } = {},
) => http.get<ImportJobList>('/import/jobs', { query })

export const getImportJob = (id: number) => http.get<ImportJob>(`/import/jobs/${id}`)

export const startImport = (source: Source, body: ImportRequest = {}) =>
  http.post<ImportStarted>(`/import/${source}`, { body })

/**
 * Stop a running import. It ends after the game it is on, so the answer still reads
 * `running` — the `import.finished` frame is what says `cancelled`.
 */
export const cancelImportJob = (id: number) =>
  http.post<ImportCancelling>(`/import/jobs/${id}/cancel`)

/**
 * The PGN itself is the request body; `wait` runs the sync inline.
 *
 * `mine: false` stores the file as somebody else's games — analysable and annotatable,
 * counted in no statistic. Left out, the upload is the owner's own games.
 */
export const uploadPgn = (
  pgn: string,
  query: { wait?: boolean; max_games?: number; analyze?: boolean; mine?: boolean } = {},
) => http.post<ImportStarted>('/import/pgn/upload', { text: pgn, query })

export const getSyncSchedule = () => http.get<SyncSchedule>('/import/schedule')

export const putSyncSchedule = (body: SyncSchedule) =>
  http.put<SyncSchedule>('/import/schedule', { body })

// --- analysis -------------------------------------------------------------

/**
 * One run somebody asked for — the Analyse dialog's press. Always the requested priority;
 * a refusal is a 409 `engine_unavailable` or a 422 naming the field.
 */
export const requestAnalysis = (body: AnalysisRequest) =>
  http.post<RunResponse>('/analysis', { body })

/**
 * The import pass over each of several games, in one call and one transaction. A game that
 * could not be queued comes back in `refused` rather than failing the rest of them.
 */
export const requestAnalysisBatch = (body: BatchAnalysisRequest) =>
  http.post<BatchAnalysisResponse>('/analysis/batch', { body })

/**
 * The engines the Analyse dialog offers: every enabled UCI engine, the analysis role's
 * marked `default`. The correspondence status's `engines` rows, so one picker reads both.
 */
export const listAnalysisEngines = () =>
  http.get<CorrespondenceSearchEngine[]>('/analysis/engines')

export const getQueue = () => http.get<QueueStatus>('/analysis/queue')

/** How many games a backfill would take on, without taking any of them on. */
export const getBackfill = () => http.get<BackfillPreview>('/analysis/backfill')

/**
 * A pass over the whole library, in one call. Unlike `/analysis/batch` there is no cap and
 * no per-game receipt: the answer is a count, and the socket says `analysis.backfill` once
 * rather than once per game.
 */
export const startBackfill = () => http.post<BackfillStarted>('/analysis/backfill')

/**
 * Drops the import passes still queued. Runs already on an engine are left to finish, and
 * a run somebody asked for from a game stays — that is `clearQueue`'s job.
 */
export const cancelBackfill = () => http.post<BackfillCancelled>('/analysis/backfill/cancel')

/**
 * Drops everything still queued, whatever shape it is queued in — the undo for a queue
 * built up by mistake. Runs already on an engine are left to finish.
 */
export const clearQueue = () => http.post<QueueCleared>('/analysis/queue/clear')

/**
 * Stops the workers claiming anything else — every machine's, not only this one's, since
 * the pause is a stored flag both halves of the queue read. A run already claimed finishes.
 */
export const pauseQueue = () => http.post<QueuePaused>('/analysis/queue/pause')

/** Lets the queue drain again, and nudges the workers so it starts without a poll's wait. */
export const resumeQueue = () => http.post<QueuePaused>('/analysis/queue/resume')

/**
 * The whole library's analysis state in one call — what has been analysed with what, what
 * a backfill would queue, and what this deployment's own history says it and the Maia fill
 * would cost. The Analysis page renders from nothing else.
 */
export const getCoverage = () => http.get<AnalysisCoverage>('/analysis/coverage')

/**
 * Newest first. One of `gameId` and `status` has to be given: the backend refuses a
 * listing that narrows by neither rather than paging the whole run table.
 */
export const listRuns = (gameId?: number, query: { status?: RunStatus; limit?: number } = {}) =>
  http.get<RunResponse[]>('/analysis/runs', {
    query: { game_id: gameId, status: query.status, limit: query.limit },
  })

/**
 * Queue a fresh run for every game behind a failed one — the one press that clears a few
 * hundred failures from a day the analysis role had no engine. Each keeps its failure's
 * engine, limit, window and priority. No ids means every failure. 409 `engine_unavailable`
 * when the engine still cannot run.
 */
export const retryFailedRuns = (runIds?: number[]) =>
  http.post<RetryFailedReceipt>('/analysis/runs/retry-failed', {
    body: runIds && runIds.length > 0 ? { run_ids: runIds } : {},
  })

export const getRun = (runId: number) => http.get<RunResponse>(`/analysis/runs/${runId}`)

/**
 * Stops one run, whether it is still queued or an engine is already searching it — the
 * game view's stop button. The row is gone afterwards; `cancelled` is false when the run
 * had already finished.
 */
export const cancelRun = (runId: number) =>
  http.post<RunCancelled>(`/analysis/runs/${runId}/cancel`)

/** The window is half-open, the way a run is configured. */
export const getRunEvals = (
  runId: number,
  window: { ply_start?: number; ply_end?: number } = {},
) => http.get<MoveEvalResponse[]>(`/analysis/runs/${runId}/evals`, { query: window })

export const analyzePosition = (fen: string, nodes?: number) =>
  http.post<PositionAnalysis>('/analysis/position', { body: { fen, nodes } })

/** How many analysed games are missing one of the configured Maia levels. */
export const getMaiaFillStatus = () => http.get<MaiaFillStatus>('/analysis/maia-fill/status')

/**
 * Add the missing Maia levels to games that already have a pass — a Maia-only run per
 * game, merged into what is stored, so a new level costs minutes rather than a re-analysis
 * of the library. No ids means every analysed game.
 */
export const maiaFill = (gameIds?: number[]) =>
  http.post<MaiaFillReceipt>('/analysis/maia-fill', {
    body: gameIds && gameIds.length > 0 ? { game_ids: gameIds } : {},
  })

// --- explorer -------------------------------------------------------------

export interface ExplorerQuery {
  fen?: string
  eco?: string
  color?: 'white' | 'black'
  limit?: number
  min_games?: number
  /**
   * `e2e4,e7e5` — how this position was reached. Naming only: the tree is still the one
   * `fen` asks for. The opening book stops naming positions a few plies in, so a position
   * any deeper takes its name from an ancestor, and only the path says which one.
   */
  line?: string
  /** Only games at these speeds; left out, every game counts. */
  speed?: Speed[]
  /** Only games played in the last this many days. */
  days?: number
  /** Only games played at or after this instant (ISO); wins over `days`. */
  since?: string
  /** Only games played at or before this instant (ISO). */
  until?: string
  /** Only the games in this collection (its id). */
  collection?: number
}

export const explore = (query: ExplorerQuery = {}) =>
  http.get<ExplorerResponse>('/explorer', { query: query as Record<string, QueryValue> })

export interface PositionsQuery {
  color?: 'white' | 'black'
  limit?: number
  speed?: Speed[]
  days?: number
  since?: string
  until?: string
  /** The same collection lens as `ExplorerQuery`, so the games under a scoped tree match it. */
  collection?: number
}

export const findPositions = (fen: string, query: PositionsQuery = {}) =>
  http.get<PositionOccurrence[]>('/explorer/positions', { query: { fen, ...query } })

/**
 * One position's strip of continuations, for a board that has left the game line.
 *
 * A game ships the book for its own plies, so stepping through it costs no request. This is
 * the other half: once the reader plays a move of their own — walking a book line, or just
 * dragging a piece — the board stands somewhere that payload cannot describe. Null for the
 * overwhelming majority of positions, which no two of the owner's games ever reached.
 */
export const getPositionBook = (fen: string, query: { color?: 'white' | 'black' } = {}) =>
  http.get<GameBookEntry | null>('/explorer/book', { query: { fen, ...query } })

// --- reference explorer ---------------------------------------------------

export interface ReferenceExplorerQuery {
  source: ReferenceSource
  /** The initial array when left out. */
  fen?: string
  /** `blitz,rapid,classical` — lichess source only, ignored by masters. */
  speeds?: string
  /** `1600,1800,2000` — Lichess rating buckets, lichess source only. */
  ratings?: string
  /** How many continuations; the backend caps this at 30. */
  moves?: number
  /**
   * How many model games; the backend caps this at 15. For the lichess source it is asked
   * of both Lichess lists, top and recent, which are folded into one — and Lichess caps
   * each at four, so that source answers with eight at most.
   */
  top_games?: number
}

/**
 * A position in one of the outside books. The backend proxies Lichess and normalises the
 * payload; nothing it answers with is written to the database, which is why this lives
 * under `/reference` rather than beside `/explorer`.
 */
export const referenceExplorer = (query: ReferenceExplorerQuery) =>
  http.get<ReferenceExplorerResponse>('/reference/explorer', {
    query: query as unknown as Record<string, QueryValue>,
  })

/** One model game, fetched as PGN upstream and handed over as moves. */
export const getReferenceGame = (source: ReferenceSource, gameId: string) =>
  http.get<ReferenceGame>(`/reference/games/${source}/${encodeURIComponent(gameId)}`)

/**
 * Add a reference game to the library as one the owner did not play. The one call on this
 * side of the app that writes: the game comes back as a library row, analysed and
 * annotated like any other from here on, and counted in nothing.
 */
export const importReferenceGame = (source: ReferenceSource, gameId: string) =>
  http.post<ReferenceImported>(
    `/reference/games/${source}/${encodeURIComponent(gameId)}/import`,
  )

/** Whether a Lichess token is stored — both explorer databases now require one. */
export const getReferenceToken = () => http.get<ReferenceTokenStatus>('/reference/token')

// --- lichess connection ---------------------------------------------------

/** Whether Lichess is connected, as whom, and whether the live import is following it. */
export const getLichessConnection = () => http.get<LichessConnection>('/lichess/connection')

/** Start a sign-in. The answer is the Lichess approval page to send the browser to. */
export const connectLichess = (body: LichessConnectRequest) =>
  http.post<LichessConnectStarted>('/lichess/connect', { body })

/** Forget the token and revoke it on Lichess. */
export const disconnectLichess = () => http.delete<void>('/lichess/connection')

// --- repertoire -----------------------------------------------------------

/** One whole colour's tree. There are exactly two, and neither has to be created first. */
export const getRepertoire = (color: Color) => http.get<RepertoireTree>(`/repertoire/${color}`)

/**
 * Add a line, named by its full UCI path from the initial array.
 *
 * Idempotent by shape: the backend walks the path and creates only the nodes that are
 * missing, so replaying a line already in the repertoire writes nothing and answers with
 * the node it ends on. That is what lets the page treat walking and adding as one gesture
 * — a move is played on the board, and whether it existed is the server's problem.
 */
export const addRepertoireLine = (color: Color, body: RepertoireLineCreate) =>
  http.post<RepertoireLineCreated>(`/repertoire/${color}/line`, { body })

/** Comment a move, or promote it to main. Answers with the node alone, never its subtree. */
export const updateRepertoireMove = (id: number, body: RepertoireMoveUpdate) =>
  http.patch<RepertoireNode>(`/repertoire/moves/${id}`, { body })

/** Delete the move and everything played after it. */
export const deleteRepertoireMove = (id: number) => http.delete<void>(`/repertoire/moves/${id}`)

/** One colour's whole tree as a PGN game with variations. Hand it to `saveDownload`. */
export const exportRepertoirePgn = (color: Color) =>
  requestDownload(`/repertoire/${color}/pgn`, {
    fallbackName: `blunderbase-repertoire-${color}.pgn`,
  })

/**
 * Replace one colour's repertoire with a PGN. Everything the colour held is deleted, so
 * the caller asks first; a PGN the backend cannot read is a 422 and deletes nothing.
 */
export const importRepertoirePgn = (color: Color, pgn: string) =>
  http.put<RepertoireImported>(`/repertoire/${color}/pgn`, { body: { pgn } })

// --- position knowledge ---------------------------------------------------

/**
 * What the owner already knows about a position: its notes, the games of theirs that
 * reached it, and what either repertoire says there — matched on the position, so a
 * transposition finds the same answer. A FEN that is not a position is a 422.
 */
export const getPositionKnowledge = (fen: string) =>
  http.get<PositionKnowledge>('/positions/knowledge', { query: { fen } })

// --- stats ----------------------------------------------------------------

export const listDimensions = () => http.get<DimensionList>('/stats/dimensions')

export const getProfile = () => http.get<ProfileResponse>('/stats/profile')

export interface StatsDashboardQuery extends GameFilters {
  days?: number
  /** The equally long window before that one instead; only with `days`. */
  previous?: boolean
}

export const getStatsDashboard = (query: StatsDashboardQuery = {}) =>
  http.get<StatsDashboardResponse>('/stats/dashboard', { query: filterParams(query) })

export interface WorstMomentsQuery extends GameFilters {
  days?: number
  amount?: number
  /** Only blunders of this kind; absent for every kind. */
  kind?: ErrorKind
}

export const getWorstMoments = (query: WorstMomentsQuery = {}) =>
  http.get<MomentResponse[]>('/stats/worst-moments', { query: filterParams(query) })

/** The dashboard's own filters, and the bucket of it whose blunders are wanted. */
export interface BlundersQuery extends GameFilters {
  days?: number
  kind?: string
  phase?: string
  piece?: string
  clock?: string
  sort?: 'worst' | 'newest'
  limit?: number
  offset?: number
}

export const listBlunders = (query: BlundersQuery = {}) =>
  http.get<BlunderList>('/stats/blunders', { query: filterParams(query) })

export interface CompareQuery extends GameFilters {
  dimension: string
  then_start: string
  then_end: string
  now_start: string
  now_end: string
}

export const comparePeriods = (query: CompareQuery) =>
  http.get<ComparisonResponse>('/stats/compare', { query: filterParams(query) })

export const getStats = (dimension: string, filters: GameFilters = {}) =>
  http.get<StatsResponse>(`/stats/${dimension}`, { query: filterParams(filters) })

// --- engines --------------------------------------------------------------

export const listEngines = (enabledOnly = false) =>
  http.get<EngineResponse[]>('/engines', { query: { enabled_only: enabledOnly } })

export const getEngine = (id: number) => http.get<EngineResponse>(`/engines/${id}`)

export const addEngine = (body: EngineCreate) =>
  http.post<EngineResponse>('/engines', { body })

export const updateEngine = (id: number, body: EngineUpdate) =>
  http.patch<EngineResponse>(`/engines/${id}`, { body })

export const deleteEngine = (id: number) => http.delete<EngineDeleteResult>(`/engines/${id}`)

export const probeEngine = (body: ProbeRequest) =>
  http.post<ProbeResponse>('/engines/probe', { body })

/** What runs what: the engine assigned to each of the two roles, in one read. */
export const listEngineRoles = () => http.get<EngineRolesResponse>('/engines/roles')

/**
 * Assign engines to roles. Only the keys that are sent are written, so the roles form saves
 * one dropdown without touching the other, and `null` is how a role is emptied.
 *
 * The response is the whole assignment afterwards — every role's status, not just the one
 * that changed — because the page redraws both from one answer rather than guessing what a
 * write did to the role it did not name.
 */
export const setEngineRoles = (body: EngineRolesUpdate) =>
  http.put<EngineRolesResponse>('/engines/roles', { body })

export const testRunEngine = (id: number, body: SampleRequest = {}) =>
  http.post<SampleResponse>(`/engines/${id}/test-run`, { body })

// --- notes ----------------------------------------------------------------

export interface NoteQuery {
  query?: string
  /** Notes carrying *every* one of these tags. */
  tags?: string[]
  /** Notes carrying *every* one of these symbols (`lib/chess/noteSymbols`). */
  symbols?: string[]
  since?: string
  until?: string
  game_id?: number
  /** Notes on exactly this position. */
  fen?: string
  /** Which anchors the note has — see `NoteScope`. */
  scope?: NoteScope
  /** Notes pinned to one kept variation. */
  line_id?: number
  /** True for only the notes that know their position, false for only those that do not. */
  has_position?: boolean
  /** Notes on games against this player — part of a name, as the library matches it. */
  opponent?: string
  /** Notes on games the owner won, lost or drew. */
  outcome?: Outcome
  /** Who wrote it — see `NoteSource`. */
  source?: NoteSource
  limit?: number
}

/** `NoteQuery` minus the page size: an export is a document, and the backend caps it. */
export type NoteExportQuery = Omit<NoteQuery, 'limit'>

function noteParams(query: NoteQuery | NoteExportQuery = {}): Record<string, QueryValue> {
  return query as Record<string, QueryValue>
}

export const searchNotes = (query: NoteQuery = {}) =>
  http.get<NoteResponse[]>('/notes', { query: noteParams(query) })

export const getNote = (id: number) => http.get<NoteResponse>(`/notes/${id}`)

export const saveNote = (body: NoteCreate) => http.post<NoteResponse>('/notes', { body })

export const updateNote = (id: number, body: NoteUpdate) =>
  http.patch<NoteResponse>(`/notes/${id}`, { body })

export const deleteNote = (id: number) => http.delete<void>(`/notes/${id}`)

export const listTags = () => http.get<TagCount[]>('/notes/tags')

export const getNoteSymbols = () => http.get<NoteSymbols>('/notes/symbols')

/** Replace the owner's own signs or the pinned ones, each list whole; one left out stays. */
export const saveNoteSymbols = (change: Partial<Pick<NoteSymbols, 'own' | 'pinned'>>) =>
  http.put<NoteSymbols>('/notes/symbols', { body: change })

/**
 * The notes worth re-reading: ones whose position came back in a recently imported game,
 * and ones nobody has touched in three weeks. Each item says which of the two it is.
 */
/** The href of an export, for a link that wants one. `exportNotes` is what a button uses. */
export const exportNotesUrl = (format: NoteExportFormat = 'md', query: NoteExportQuery = {}) =>
  apiUrl('/notes/export', { ...noteParams(query), format })

/**
 * The notes the same filters would list, as a document to keep — Markdown for a person,
 * PGN for a board program.
 *
 * Fetched rather than linked to: a link cannot report a failure (the browser would navigate
 * to the error body) and cannot read the filename the backend chose. Hand the result to
 * `saveDownload` from `./client` to put it on disk.
 */
export const exportNotes = (format: NoteExportFormat = 'md', query: NoteExportQuery = {}) =>
  requestDownload('/notes/export', {
    query: { ...noteParams(query), format },
    fallbackName: format === 'pgn' ? 'blunderbase-notes.pgn' : 'blunderbase-notes.md',
  })

// --- lines ----------------------------------------------------------------

/**
 * Pin a variation off a game. Idempotent by shape rather than by id — a line already
 * covered by a kept one comes back as that one, and a longer one extends it — so pinning
 * the same branch twice is one row, and the answer says which row it is.
 */
export const saveLine = (body: LineCreate) => http.post<LineResponse>('/lines', { body })

/** Every kept variation of a game, each with the notes hanging off it. */
export const listLines = (gameId: number) =>
  http.get<LineResponse[]>(`/games/${gameId}/lines`)

/**
 * Keep only the first `length` moves of a pinned line. What is left may already be the start of
 * another one, and then that is the row that answers: the id can differ from the one asked for.
 */
export const shortenLine = (id: number, length: number) =>
  http.patch<LineResponse>(`/lines/${id}`, { body: { length } })

/** Unpin it. Notes written about the line survive with their `line_id` cleared. */
export const deleteLine = (id: number) => http.delete<void>(`/lines/${id}`)

// --- search ---------------------------------------------------------------

/**
 * The command palette's one box: games, opponents, openings and notes at once.
 *
 * `limit` caps each group on its own (1..20). A query under two characters is answered
 * with four empty groups by the backend, so nothing here has to guard the first letter.
 */
export const search = (q: string, limit?: number) =>
  http.get<SearchResponse>('/search', { query: { q, limit } })

// --- runners --------------------------------------------------------------

export const listRunners = () => http.get<RunnerResponse[]>('/runners')

/** Where engine work can run right now: this host, every runner, the backlog between them. */
export const getRunnersStatus = () => http.get<RunnersStatus>('/runners/status')

/** The one answer that carries a token — nothing stores it, so nothing can show it again. */
export const createRunner = (body: RunnerCreate) =>
  http.post<RunnerCreated>('/runners', { body })

export const updateRunner = (id: number, body: RunnerUpdate) =>
  http.patch<RunnerResponse>(`/runners/${id}`, { body })

export const deleteRunner = (id: number) => http.delete<void>(`/runners/${id}`)

// --- mcp keys -------------------------------------------------------------

export const listMcpKeys = () => http.get<McpKeyResponse[]>('/mcp-keys')

/** The one answer that carries a token — nothing stores it, so nothing can show it again. */
export const createMcpKey = (body: McpKeyCreate) =>
  http.post<McpKeyCreated>('/mcp-keys', { body })

export const deleteMcpKey = (id: number) => http.delete<void>(`/mcp-keys/${id}`)

/**
 * The extension for the Claude app, with this server's address in it and no key. A POST, so
 * that the backend can take the address from the browser's `Origin`.
 */
export const downloadClaudeExtension = () =>
  requestDownload('/claude-extension', { body: {}, fallbackName: 'blunderbase.mcpb' })

// --- streams --------------------------------------------------------------

export const listStreams = () => http.get<StreamResponse[]>('/streams')

export const openStream = (body: StreamCreate) => http.post<StreamResponse>('/streams', { body })

/** A position change is a restart on the same slot, never a teardown. */
export const restartStream = (id: string, body: StreamUpdate) =>
  http.patch<StreamResponse>(`/streams/${id}`, { body })

export const closeStream = (id: string) => http.delete<void>(`/streams/${id}`)

// --- maia -----------------------------------------------------------------

/**
 * The human model on an arbitrary position — the analysis board's Maia column.
 *
 * One shot, not a stream: the query is a 1-node policy read, milliseconds on a warm
 * engine. `409` means the deployment has no backend-local Maia, which is a reason to
 * show nothing rather than an error to report.
 */
export const maiaPolicy = (body: MaiaPolicyRequest) =>
  http.post<MaiaPolicyResponse>('/maia/policy', { body })

/** How much of the library Maia's stored predictions take. */
export const getMaiaPredictions = () => http.get<MaiaPredictions>('/maia/predictions')

/** Delete them all. Refused while Maia is switched on. */
export const deleteMaiaPredictions = () =>
  http.delete<MaiaPredictionsDeleted>('/maia/predictions')

export const getMaiaModel = () => http.get<MaiaModel>('/maia/model')

/** Download this size and put it to work. Answers at once, with the download running. */
export const setUpMaia = (size: MaiaSize) => http.post<MaiaModel>('/maia/model', { body: { size } })

export const cancelMaiaDownload = () => http.delete<MaiaModel>('/maia/model/download')

/** How long each size takes over a game there. A second or two, measured on the spot. */
export const getMaiaModelSpeed = () => http.get<MaiaModelSpeed>('/maia/model/speed')

// --- practice -------------------------------------------------------------

/** Every engine a practice game can be against, with its rating range, and Maia. */
export const practiceOpponents = () => http.get<PracticeOpponents>('/practice/opponents')

/**
 * The engine's reply in a position: a bounded search that answers with the move it plays,
 * held to `elo` where given. `409` is a sentence about why it cannot answer right now.
 */
export const practiceMove = (body: PracticeMoveRequest) =>
  http.post<PracticeMoveResponse>('/practice/move', { body })

// --- live -----------------------------------------------------------------

export const getLiveState = () => http.get<LiveState>('/live')

export const resetLive = () => http.post<LiveState>('/live/reset')
export const selectLivePosition = (index: number) => http.post<LiveState>(`/live/positions/${index}`)
/** The owner's move on the shared board, in UCI; `422` says why it is not legal there. */
export const playLiveMove = (uci: string) => http.post<LiveState>('/live/move', { body: { uci } })
/**
 * Play an engine line on the board in one write and stand after its `stand`-th move (the
 * one that was clicked); the rest stays ahead to step through. All of it or none: `422`
 * when a move is not legal where it stands.
 */
export const playLiveLine = (ucis: string[], stand: number) =>
  http.post<LiveState>('/live/line', { body: { ucis, stand } })
/** Step along the board's line to `cursor` moves from its start. */
export const stepLiveLine = (cursor: number) => http.post<LiveState>(`/live/cursor/${cursor}`)
/** Stand after any move on the board, by its id in `LiveState.tree`. */
export const goToLiveMove = (id: number) => http.post<LiveState>(`/live/moves/${id}`)
/** Make the line a move is in the main line; the board stays where it is. */
export const promoteLiveLine = (id: number) =>
  http.post<LiveState>(`/live/moves/${id}/promote`)
/** Take a move away with everything after it, or with `after` only what follows it. */
export const removeLiveMoves = (id: number, after: boolean) =>
  http.delete<LiveState>(`/live/moves/${id}`, { query: { after } })
/** Everything on the board as PGN, side lines included. */
export const getLivePgn = async (): Promise<string> =>
  (await requestDownload('/live/pgn')).blob.text()
/** The notes on every position on the Board, in the order its moves are read. */
export const getLiveNotes = () => http.get<LiveNote[]>('/live/notes')
/** Keep the board as it is now in the note it belongs to (`LiveState.note_id`). */
export const updateLiveNote = () => http.post<LiveState>('/live/note')
/** Put a game, a position or a note on the board, in place of what is there. */
export const openLive = (body: LiveOpen) => http.post<LiveState>('/live/open', { body })
/** Set the board up from a pasted FEN or PGN; `422` says what is wrong with it. */
export const setUpLive = (text: string) => http.post<LiveState>('/live/setup', { body: { text } })

// --- correspondence -------------------------------------------------------

/**
 * The games the owner is playing over weeks, and the tree behind each of them
 * (`backend/api/routes/correspondence.py`).
 *
 * The routes are deliberately not gated on `correspondence_enabled`: that setting decides
 * whether the rail entry and the client routes exist, and a deployment that has switched
 * the mode off must still be able to read the games it already holds.
 *
 * A node is addressed by its own id rather than under its game, because an id is enough to
 * find it and making the client repeat the game would let the two disagree.
 */
export const listCorrespondenceGames = (state?: CorrespondenceState) =>
  http.get<CorrespondenceGameList>('/correspondence/games', { query: { state } })

export const createCorrespondenceGame = (body: CorrespondenceGameCreate) =>
  http.post<CorrespondenceGameDetail>('/correspondence/games', { body })

/** One PGN as the server the game is played on exports it, with the moves so far. */
export const importCorrespondenceGame = (body: CorrespondencePgnImport) =>
  http.post<CorrespondenceGameDetail>('/correspondence/games/import', { body })

/** Keyed by the *library* game id, which is what `/correspondence/:id` carries. */
export const getCorrespondenceGame = (gameId: number) =>
  http.get<CorrespondenceGameDetail>(`/correspondence/games/${gameId}`)

/** A field left out is left alone; a field sent as null is cleared. */
export const updateCorrespondenceGame = (gameId: number, body: CorrespondenceGameUpdate) =>
  http.patch<CorrespondenceGameDetail>(`/correspondence/games/${gameId}`, { body })

/** Either side's move: it is appended to the game and the child node is marked played. */
export const playCorrespondenceMove = (gameId: number, uci: string) =>
  http.post<CorrespondenceGameDetail>(`/correspondence/games/${gameId}/moves`, { body: { uci } })

/** The node stays behind with `played: false`, and keeps its subtree and its comments. */
export const undoCorrespondenceMove = (gameId: number) =>
  http.delete<CorrespondenceGameDetail>(`/correspondence/games/${gameId}/moves/last`)

/** Queues the ordinary analysis pass and freezes the tree. */
export const finishCorrespondenceGame = (gameId: number, body: CorrespondenceFinishRequest) =>
  http.post<CorrespondenceGameFinished>(`/correspondence/games/${gameId}/finish`, { body })

/** The played line as the mainline, every other node a variation, with evals and NAGs. */
export const exportCorrespondencePgn = (gameId: number) =>
  requestDownload(`/correspondence/games/${gameId}/pgn`, {
    fallbackName: `correspondence-${gameId}.pgn`,
  })

/**
 * A move, or a whole line, under one node — the board's drag and "send this line to the
 * tree" are the same call. Idempotent: a move already stored under the walked parent is
 * reused and `created` counts only what was new.
 */
export const addCorrespondenceNode = (body: CorrespondenceNodeCreate) =>
  http.post<CorrespondenceNodeAdded>('/correspondence/nodes', { body })

export const updateCorrespondenceNode = (id: number, body: CorrespondenceNodeUpdate) =>
  http.patch<CorrespondenceNode>(`/correspondence/nodes/${id}`, { body })

/** The subtree, and the surviving siblings renumbered. Refused while a search runs inside. */
export const deleteCorrespondenceNode = (id: number) =>
  http.delete<void>(`/correspondence/nodes/${id}`)

/**
 * Make the node's best moves into children and put a task under each of them.
 *
 * A node with a stored verdict is expanded now; one nobody has looked at gets a single
 * task carrying the whole expansion, which unwinds server-side when that task answers —
 * either way the page learns of it through `correspondence.updated` and refetches.
 */
export const expandCorrespondenceNode = (id: number, body: CorrespondenceExpand) =>
  http.post<CorrespondenceExpansion>(`/correspondence/nodes/${id}/expand`, { body })

/**
 * A task on every position from this node down that is not deep enough. 409
 * `correspondence_refresh_too_large` when there are more than one press may queue, and the
 * message names how many were found.
 */
export const refreshCorrespondenceSubtree = (id: number, body: CorrespondenceRefresh = {}) =>
  http.post<CorrespondenceExpansion>(`/correspondence/nodes/${id}/refresh`, { body })

/**
 * Put one engine on one node.
 *
 * A 201 means the row is written and it *will* be searched, not that an engine is already
 * going: the worker takes a slot when there is one, and `correspondence.search` says
 * `running` when it has. A search that waited three days for a slot would be a strange
 * thing for a POST to hang on.
 */
export const startCorrespondenceSearch = (body: CorrespondenceSearchCreate) =>
  http.post<CorrespondenceSearch>('/correspondence/searches', { body })

/** `active` is queued + running + paused; `false` adds the done, stopped and failed ones. */
export const listCorrespondenceSearches = (query?: {
  active?: boolean
  game_id?: number
  node_id?: number
}) => http.get<CorrespondenceSearchList>('/correspondence/searches', { query })

/**
 * Park one search: the status is `paused` at once, and `warm` flips a moment later — when
 * the worker has actually got the process out of the pool — as a second event.
 */
export const pauseCorrespondenceSearch = (id: number) =>
  http.post<CorrespondenceSearch>(`/correspondence/searches/${id}/pause`)

/** Back to `queued`. Refused for a search that is already done, stopped or failed. */
export const resumeCorrespondenceSearch = (id: number) =>
  http.post<CorrespondenceSearch>(`/correspondence/searches/${id}/resume`)

/** The end of it: `stopped`, and the process quit or handed back to the pool. */
export const stopCorrespondenceSearch = (id: number) =>
  http.post<CorrespondenceSearch>(`/correspondence/searches/${id}/stop`)

/**
 * Take a queued task back out of the queue: its run is deleted and the row comes back
 * `stopped`. Idempotent on a task that has already ended; 409 `correspondence_task_running`
 * when a worker already has it, because a pass mid-search is cheaper finished than thrown
 * away. `stop` on a task delegates here, so either button does the right thing.
 */
export const cancelCorrespondenceTask = (id: number) =>
  http.post<CorrespondenceSearch>(`/correspondence/searches/${id}/cancel`)

/** The laptop is closing. Answers with the rows it moved, which may be none. */
export const pauseAllCorrespondenceSearches = () =>
  http.post<CorrespondenceSearchList>('/correspondence/searches/pause-all')

/** Every parked search whose engine is still usable. */
export const resumeAllCorrespondenceSearches = () =>
  http.post<CorrespondenceSearchList>('/correspondence/searches/resume-all')

/** Slots, what is in them, what is parked, and the engines the picker offers. */
export const getCorrespondenceStatus = () =>
  http.get<CorrespondenceStatus>('/correspondence/status')

/** The threads and hash a search on this engine may be given. 404 on an engine that is gone. */
export const getCorrespondenceSearchOptions = (engineId: number) =>
  http.get<CorrespondenceSearchOptions>(`/correspondence/engines/${engineId}/search-options`)
