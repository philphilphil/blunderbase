/**
 * The wire types, mirroring `backend/api/schemas.py`.
 *
 * Response models on the backend are `extra="allow"` and drop `None` keys, so every
 * optional field here is genuinely optional and payloads may carry more than is
 * documented — hence the `Extra` index signature on the payload-shaped types.
 */

export type Extra = Record<string, unknown>

// --- enums (backend/db/enums.py) ------------------------------------------

/**
 * `masters` is a game added from the reference explorer's masters archive — never synced.
 * `iccf` is a correspondence game the owner started here, its `source_id` the ICCF game
 * number; it belongs to no platform, so nothing maps it to one.
 */
export type Source = 'lichess' | 'chesscom' | 'fics' | 'pgn' | 'manual' | 'masters' | 'iccf'
export type Platform = 'lichess' | 'chesscom' | 'fics' | 'otb'
export type Color = 'white' | 'black'
export type Result = '1-0' | '0-1' | '1/2-1/2' | '*'
export type Speed = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence'
export type RunStatus = 'queued' | 'running' | 'done' | 'failed'
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type Classification = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder'
/** What went wrong in a mistake or a blunder. The words are in `lib/chess/errorKinds.ts`. */
export type ErrorKind = 'hung' | 'tactic' | 'missed' | 'positional'
export type EngineKind = 'uci' | 'maia'
export type Outcome = 'win' | 'loss' | 'draw'

export const SOURCES: readonly Source[] = [
  'lichess',
  'chesscom',
  'fics',
  'pgn',
  'manual',
  'masters',
  'iccf',
]
export const SPEEDS: readonly Speed[] = [
  'bullet',
  'blitz',
  'rapid',
  'classical',
  'correspondence',
]
export const CLASSIFICATIONS: readonly Classification[] = [
  'best',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
]

// --- errors ---------------------------------------------------------------

export interface ErrorBody {
  error: string
  detail: string
  fields?: { field: string; message: string }[]
  /** On a search that could not be opened: the engine that was asked for one. */
  engine_id?: number | null
}

// --- auth -----------------------------------------------------------------

export interface RuntimeCapabilities {
  password_auth: boolean
  mcp: boolean
  remote_runners: boolean
  /**
   * The public demo: the library cannot be changed from here, and every write answers
   * 403 `read_only`. The shell says so up front rather than letting a visitor find out.
   */
  read_only: boolean
}

export const SERVER_CAPABILITIES: RuntimeCapabilities = {
  password_auth: true,
  mcp: true,
  remote_runners: true,
  read_only: false,
}

/**
 * What every `/auth` route answers with: is there a password, and do I have it.
 *
 * It doubles as the app's bootstrap payload — it is the one call made before anything
 * renders — so the deployment-wide Maia target elo rides along on it. The Maia page
 * owns that value (`AppSettings` below), but every other screen needs it to render and
 * none of them should wait on a second call for it.
 */
export interface AuthStatus {
  setup_required: boolean
  authenticated: boolean
  capabilities: RuntimeCapabilities
  /** The first of `maia_elos` — for a screen that shows a single level. */
  maia_target_elo: number
  /**
   * Every rating this deployment asks Maia at, lowest first.
   *
   * Optional only because the client makes one `AuthStatus` up rather than reading it (the
   * signed-out one, where the deployment's levels are not knowable): every answer the
   * backend sends carries the list.
   */
  maia_elos?: number[]
}

// --- settings --------------------------------------------------------------

/**
 * The level a deployment that has chosen none is pinned to — the backend's own default
 * (`services/app_settings.py`), repeated here because the client has to name it in the one
 * place it makes an `AuthStatus` up rather than reading one: a session it just lost.
 */
export const DEFAULT_MAIA_TARGET_ELO = 2000

/** The band Maia's weights cover (`backend/config.py`), and the step a level is picked in. */
export const MAIA_MIN_ELO = 1100
export const MAIA_MAX_ELO = 2600
export const MAIA_ELO_STEP = 50
/** How many levels one deployment may ask about at once (`services/app_settings.py`). */
export const MAX_MAIA_ELOS = 5

/**
 * `GET`/`PUT /settings` — analysis configuration: eleven numbers, ten of them
 * nullable.
 *
 * Null is not "unset yet" pending a load: it is the deployment's answer that nobody has
 * set this one, and what is in force is the default the backend names. The page shows
 * that default under an empty box rather than pretending to a value.
 *
 * The target elo is the exception. Every Maia question is asked at a rating, so what comes
 * back is the rating in force rather than the row behind it — sending null still puts it
 * back to the default, and the default is what answers.
 */
export interface AppSettings {
  /** The first of `maia_elos`, for a caller that shows a single level. */
  maia_target_elo: number
  /**
   * Every rating Maia is asked at, lowest first — one to five of them, and never empty:
   * there is no such thing as a deployment that asks Maia at no rating.
   *
   * Optional in the type rather than in the answer, so that a client which builds settings
   * it was not told (a test fixture, an optimistic write) does not have to invent a list.
   */
  maia_elos?: number[]
  /**
   * The three switches over the Maia pass itself, stored as 0 or 1 rather than as booleans
   * — they are rows of the same numeric settings table as the budgets, and the PUT has to
   * carry them as the numbers the backend clamps.
   *
   * `maia_on_analysis` defaults on, `maia_both_sides` on.
   */
  maia_on_analysis: number | null
  maia_both_sides: number | null
  /**
   * The analysis pass: nodes per move for every import and backfill run, and the lines it
   * keeps (1 to 5). A run somebody asks for from the Analyse dialog starts from these too,
   * which is why one pair serves both rather than a budget per kind of run.
   */
  analysis_nodes: number | null
  analysis_multipv: number | null
  inaccuracy_threshold: number | null
  mistake_threshold: number | null
  blunder_threshold: number | null
  /**
   * From which speed a game the owner imports from now on arrives with its engine hidden
   * (`GameSummary.engine_hidden`) until they show it on that game: 0 never, else a rank on
   * the backend's speed ladder — 1 bullet, 2 blitz, 3 rapid, 4 classical — meaning that
   * speed and everything slower. 0 by default; optional in the type for the reason the
   * correspondence fields are.
   */
  hide_engine_new_games?: number | null
  /**
   * Correspondence mode: whether it exists at all for this owner (0 or 1, off by default),
   * the reply window a new game is given, and how many lines a search over one node keeps.
   *
   * Optional in the type for the same reason `maia_elos` is — a fixture or an optimistic
   * write need not invent them — but every one of them is a full member of the settings
   * registry, so `completeUpdate` has to carry them or the next save of any form clears
   * the mode.
   */
  correspondence_enabled?: number | null
  correspondence_multipv?: number | null
  /**
   * The other switch of Settings › General › Features, 0 or 1 and off on a fresh installation: the
   * AI assistant (`/mcp` answers and keys can be minted only while it is on), and with it
   * the assistant's panels on the Board (`/board`), which is always there itself.
   * Optional and carried by `completeUpdate` for the reason `correspondence_enabled` is.
   */
  assistant_enabled?: number | null
  /**
   * The third switch of Settings › General › Features, 0 or 1 and off on a fresh installation: the
   * repertoire — its rail entry and page, and its section of the Board's position panel.
   * An installation that already held a repertoire move was switched on by its upgrade.
   * Optional and carried by `completeUpdate` for the reason `correspondence_enabled` is.
   */
  repertoire_enabled?: number | null
  /**
   * Maia, 0 or 1 and off on a fresh installation: while it is off no run and no board asks
   * it, and no game carries its stored predictions. Registering a new Maia engine switches
   * it on, and so did the upgrade where one was in use.
   * Not carried by `completeUpdate`: left out of a save, it stays as it is.
   */
  maia_enabled?: number | null
  /**
   * Note sharing, 0 or 1 and off on a fresh installation: the icon on a saved note that
   * copies a link to it. `note_previews_enabled` is the step above it and has an effect only
   * while this is on too: the copied link is then the signed one the server draws a preview
   * for (`NoteResponse.share_url`), readable without the password.
   * Not carried by `completeUpdate`: left out of a save, the two stay as they are, and
   * sharing switched off clears the previews with it.
   */
  note_sharing_enabled?: number | null
  note_previews_enabled?: number | null
  /**
   * Engine processes this host runs at once, 1 to 64 — passes, analysis boards and
   * correspondence searches together, applied live: a save resizes the running workers.
   * Null is the machine's cores minus two — and while `BLUNDERBASE_ANALYSIS_CONCURRENCY` is
   * set the row is ignored, which `/runners/status` reports as `local.slots_source === 'env'`.
   */
  analysis_concurrency?: number | null
  /**
   * The bounded half of the mode. A *task* is one `AnalysisRun` over one node's position,
   * so these two are its budget in the sense `analysis_nodes` is a pass's: read when the task
   * is queued and copied onto its run. The line count doubles as how wide an expansion is
   * that names no width, because the children come from those lines.
   */
  correspondence_task_nodes?: number | null
  correspondence_task_multipv?: number | null
}

/**
 * A PUT carries the whole of the settings, not a patch of them: a field sent as null is
 * cleared back to its default — the target elo included, which is why every field is
 * nullable on the way in and only ten of them are on the way back. Out of range is
 * clamped by the backend rather than refused, so the response is what is in force — not
 * always what was sent. The one refusal is a set of classification thresholds that does
 * not rise, which comes back as a 422.
 */
export type AppSettingsUpdate = { [K in keyof AppSettings]: AppSettings[K] | null }

/**
 * `GET`/`PUT /settings/tour` — whether the owner has been through the orientation tour.
 *
 * Stored on the deployment rather than in this browser because it is a fact about the
 * person: a tour that came back on a second machine, or after clearing site data, would be
 * a tour that had not run once. The demo is the exception and keeps its own copy — see
 * `lib/tour/seen.ts`.
 */
export interface TourState {
  seen: boolean
}

/**
 * `GET`/`PUT /settings/game-columns` — which of the games list's columns are shown, and in
 * what order (`routes/games/components/columns.ts`).
 *
 * Stored with the library rather than in this browser for the tour's reason: it is the
 * owner's choice about their own list, and a second machine drawing the list differently
 * would be a second list. `order` is every column, left to right, hidden ones included —
 * and any id this build does not know, kept in its place so an older tab cannot drop a
 * newer build's column; `hidden` is the ones not shown. Empty lists are the default. The
 * demo is the exception and keeps its own copy — see `lib/games/demoColumns.ts`.
 */
export interface GameColumns {
  order: string[]
  hidden: string[]
}

/** The body of the `PUT`: the whole arrangement, or `order: null` to put the default back. */
export interface GameColumnsUpdate {
  order: string[] | null
  hidden: string[]
}

// --- games ----------------------------------------------------------------

export interface GameSummary extends Extra {
  id: number
  source: Source
  source_id?: string | null
  /**
   * The game's page on the site it came from — `lichess.org/<id>`, chess.com's game page
   * — or absent for a game that has none (FICS, OTB, a typed correspondence game). The
   * source chip in the games list and the header is a link while this is set.
   */
  url?: string | null
  played_at?: string | null
  color?: Color | null
  /**
   * False for a game added from the reference books: somebody else's, kept for study,
   * analysed and annotated like any other and counted in nothing. Absent means true.
   */
  is_owner_game?: boolean
  /**
   * True while the engine's verdict on this game is held back until the owner asks for it
   * on the game itself — set by an import under the `hide_engine_new_games` setting,
   * cleared by `PUT /games/{id}/engine`. Absent means false. The per-game twin of the
   * browser's ⇧E mode (`lib/ui/engineVisibility`): every screen that shows a verdict hides
   * it for this game while it is set, whatever the mode says.
   */
  engine_hidden?: boolean
  result?: string | null
  outcome?: string | null
  white?: string | null
  black?: string | null
  white_rating?: number | null
  black_rating?: number | null
  opponent?: string | null
  opponent_rating?: number | null
  rating?: number | null
  speed?: string | null
  time_control?: string | null
  /** The clock as numbers: seconds at the start and seconds added per move. */
  initial_clock?: number | null
  increment?: number | null
  rated?: boolean | null
  variant?: string | null
  /**
   * The FEN the game starts from — a chess960 array, a game set up from a position. Absent
   * for a game from the initial array. `gameModel.buildGameLine` replays from it and
   * `gameModel.plyOffset` numbers the moves from its side to move and move number.
   */
  start_fen?: string | null
  /**
   * The game is replayed as chess960 — by its variant, or by castling rights only a chess960
   * start can have (`services.games.is_chess960`). Absent for a standard game. `gameStart`
   * reads it so castling is spelled and offered the way the backend stored it.
   */
  chess960?: boolean | null
  eco?: string | null
  opening?: string | null
  termination?: string | null
  ply_count?: number | null
  /**
   * The ids of every collection this game is in, `[]` when none. The backend always sends
   * it on `/games` rows and on a game's detail; optional here only so a fixture or a
   * payload from before collections still type-checks — read it as `game.collections ?? []`.
   */
  collections?: number[]
  /**
   * How many notes were written on this game — its own, not the ones from other games at a
   * shared position. Sent on `/games` rows; absent where nobody counted.
   */
  note_count?: number | null
}

/** One point of a game's eval curve: `win` is the win percentage, 0..100. */
export interface EvalPoint extends Extra {
  ply: number
  win?: number | null
  cp?: number | null
  mate?: number | null
}

export interface WorstMoment extends Extra {
  ply: number
  move_number?: number | null
  san?: string | null
  uci?: string | null
  classification?: Classification | null
  win_loss?: number | null
  best_move_uci?: string | null
}

/** `GET /games?cards=true` and the dashboard strip. */
export interface GameCard extends GameSummary {
  analyzed: boolean
  /** A run somebody asked for — whole game or a window — is done over this game. */
  requested: boolean
  /** An analysis run over this game is waiting in the queue or running now. */
  queued?: boolean
  eval_curve: EvalPoint[]
  worst_moments: WorstMoment[]
}

export interface GameList {
  games: GameSummary[]
  total: number
  limit: number
  offset: number
}

export interface GameCardList extends GameList {
  games: GameCard[]
}

/** `GET /library/synced-games` — how many games a reset would take. */
export interface SyncedGames {
  games: number
}

/**
 * `POST /library/synced-games/reset` — what the reset took. `import_jobs` is the surprising
 * one and is reported for that reason: the sync history goes with the games, which is what
 * makes the next sync of a source a fresh one.
 */
export interface SyncedGamesReset {
  games: number
  runs: number
  notes: number
  import_jobs: number
}

/**
 * `POST /games/delete` — what one delete of a selection took. No `import_jobs`, unlike a
 * reset: the sync history survives, so the next sync does not fetch the deleted games back.
 */
export interface GamesRemoved {
  games: number
  runs: number
  notes: number
  lines: number
  /** How many were written into the deletion record, so no import brings them back. */
  remembered: number
}

/**
 * `GET /library/deleted-games` — one game an import is refusing to store again.
 *
 * The game is gone, so every field is the snapshot taken when it went: `source` and
 * `source_id` are what a sync is matched on, `dedup_hash` catches the same game arriving
 * as a PGN with no ID, and the names and the date are how a person recognises the row.
 */
export interface DeletedGame {
  id: number
  source: Source
  source_id?: string | null
  dedup_hash: string
  white_name: string
  black_name: string
  played_at?: string | null
  deleted_at: string
}

export interface DeletedGameList {
  games: DeletedGame[]
  total: number
}

/** `POST /library/deleted-games/forget` — how many records went, not how many games came back. */
export interface DeletionsForgotten {
  forgotten: number
}

export interface BackupEstimate {
  estimated_bytes: number
}

export interface BackupPrepared {
  token: string
  filename: string
  bytes: number
}

export interface EngineLine extends Extra {
  multipv?: number
  cp?: number | null
  mate?: number | null
  pv?: string[]
  san?: string[]
  move_uci?: string | null
  move_san?: string | null
}

export interface MaiaPolicy extends Extra {
  /** rating band -> predicted moves; the exact shape is the engine adapter's. */
  [key: string]: unknown
}

// --- practice (`/practice`) ------------------------------------------------

/** The ratings an engine declares it can be held to — `UCI_Elo`'s own bounds. */
export interface PracticeStrength {
  min: number
  max: number
  default: number
}

export interface PracticeEngine {
  engine_id: number
  name: string
  runner_id: number | null
  available: boolean
  /** Why it cannot answer right now, in the backend's words. */
  reason: string | null
  /** Null: the engine declares no rating and plays at full strength. */
  strength: PracticeStrength | null
}

export interface PracticeOpponents {
  engines: PracticeEngine[]
  default_engine_id: number | null
  maia: { available: boolean; reason: string | null }
  movetime_ms: { default: number; min: number; max: number }
}

export interface PracticeMoveRequest {
  fen: string
  engine_id?: number | null
  elo?: number | null
  movetime_ms?: number
}

export interface PracticeMoveResponse {
  uci: string
  san: string
  engine_id: number
  engine: string
  runner_id: number | null
  /** The rating actually played at, after clamping; null at full strength. */
  elo: number | null
  movetime_ms: number
}

// --- live Maia (`POST /maia/policy`) --------------------------------------

/** One move the human model offers, as both the stored blob and the live endpoint write it. */
export interface MaiaPolicyMove {
  uci: string
  san?: string | null
  rank?: number | null
  /** The policy share, 0..1. Omitted where the build publishes no figure. */
  p?: number | null
}

export interface MaiaPolicyRequest {
  fen: string
  /** One level. The older spelling of `elos: [elo]`, kept because it still works. */
  elo?: number | null
  /**
   * Every level wanted, in one call — omitted, the deployment's configured ones.
   *
   * One call rather than one per level on purpose: behind the endpoint is a single warm
   * process under a single lock, so asking separately serialises the same work.
   */
  elos?: number[] | null
  /** Maximum policy entries; defaults to the batch pass's `MAIA_POLICY_MOVES`. */
  moves?: number | null
  /** 0 or absent asks for no rollout. */
  rollout_plies?: number | null
}

/** One level's answer: what a human of that rating plays here, and what follows. */
export interface MaiaLevelPolicy extends Extra {
  /**
   * The level actually used — the clamped request, or a fixed-weights engine's own level
   * where its weights name one. Null where such an engine never says which human it is,
   * and the panel then shows no number rather than one the engine did not honour.
   */
  elo: number | null
  policy: MaiaPolicyMove[]
  /** The most likely continuation, both sides conditioned at `elo`. Absent when not asked for. */
  rollout?: MaiaPolicyMove[] | null
}

/**
 * `409` means no backend-local Maia is available; the caller hides its live section
 * rather than reporting an error (see `useLiveMaia`).
 *
 * `levels` is one entry per level asked about, keyed by the level *asked for* — so a
 * caller finds its answer where it put the question, and reads the entry's own `elo` for
 * what actually played. The top-level `elo`/`policy`/`rollout` are the first of them,
 * which is the shape the board read before there was more than one level. A fixed-weights
 * build answers with one entry however many were asked for: it is one rating, and the same
 * policy in five columns would invent a comparison.
 */
export interface MaiaPolicyResponse extends MaiaLevelPolicy {
  levels?: Record<string, MaiaLevelPolicy>
}

export interface MoveRow extends Extra {
  ply: number
  move_number?: number | null
  color?: Color | null
  san?: string | null
  uci?: string | null
  clock?: number | null
  by_owner?: boolean | null
  win_before?: number | null
  win_after?: number | null
  win_loss?: number | null
  classification?: Classification | null
  /** What kind of mistake it was: on the owner's own mistakes and blunders, where it can be told. */
  error_kind?: ErrorKind | null
  best_move_uci?: string | null
  best_lines?: EngineLine[] | null
  maia?: MaiaPolicy | null
  run_id?: number | null
  /** Undocumented on the schema but always sent by `games.get_game_detail`. */
  eval_before_cp?: number | null
  eval_before_mate?: number | null
  eval_after_cp?: number | null
  eval_after_mate?: number | null
}

/**
 * The compact run row a game detail carries — not a full `RunResponse`: the service
 * names the engine instead of its id and leaves out the queue bookkeeping.
 */
export interface GameRunSummary extends Extra {
  id: number
  engine_id?: number | null
  /**
   * Somebody asked for this run from the Analyse dialog (or an assistant did), rather than
   * an import or a backfill queuing it. Always sent, because it is what the badge colours
   * by and what decides which run answers for a move (`gameModel.bestRun`).
   */
  requested: boolean
  /**
   * A pass that asked the human-move model and searched nothing. It borrows the analysis
   * role's engine, so the engine alone does not say what the run did; only a fill carries
   * the key.
   */
  maia_only?: boolean
  /** Whether a human-move pass followed the search, as settled when the run was queued. */
  maia?: boolean | null
  status: RunStatus
  engine?: string | null
  engine_kind?: EngineKind | null
  /**
   * The limit each move's search stopped at. A requested run carries one of the three, an
   * import pass `nodes`; a legacy row may carry nodes alone. Never the depth a search
   * reached — that lives on each move's eval.
   */
  depth?: number | null
  nodes?: number | null
  seconds?: number | null
  multipv?: number
  /** The window a run covered; both absent is the whole game. */
  ply_start?: number | null
  ply_end?: number | null
  finished_at?: string | null
}

/**
 * One continuation out of the owner's own games, from a position this game passed through.
 *
 * A strict subset of `ExplorerMove` — same field names, minus the per-page extras — because
 * it is the same fold over the same table (`services/explorer.position_books`). That is what
 * lets the game screen's book table use the explorer's own `splitOf`/`scorePercent`/
 * `formatAvgDrop` rather than a second, subtly different set.
 */
export interface GameBookMove extends Extra {
  uci: string
  san?: string | null
  games: number
  wins?: number
  draws?: number
  losses?: number
  score?: number | null
  occurrences?: number
  owner_moves?: number
  evaluated?: number
  avg_win_loss?: number | null
  blunders?: number
  avg_ply?: number | null
  last_played?: string | null
  /** What the opening book calls the position this move reaches; null unless it names it. */
  eco?: string | null
  name?: string | null
}

/** One position's book: how often the owner reached it, and what they played from it. */
export interface GameBookEntry extends Extra {
  games: number
  wins?: number
  draws?: number
  losses?: number
  score?: number | null
  moves: GameBookMove[]
}

export interface GameDetail extends Extra {
  game: GameSummary
  ply_range?: [number, number] | null
  moves: MoveRow[]
  runs: GameRunSummary[]
  notes?: NoteResponse[] | null
  /**
   * The owner's own tree at the plies that have one, keyed by half-move **count** — the
   * position *before* that ply, which is the position on the board after `count` moves. JSON
   * object keys are strings, so the lookup is `book?.[String(ply)]`; a missing key means
   * there is no book here, which is the common case (`0017_explorer_book`: 452k of 463k
   * positions are reached by exactly one game).
   *
   * It ships with the game rather than from a per-position endpoint on purpose: a fetch per
   * ply while stepping is the pattern that took the server down once already
   * (`memory/blunderbase-meltdown-root-cause.md`).
   */
  book?: Record<string, GameBookEntry>
  /**
   * Every position along the game the vendored opening book names, root first. The opening
   * at a ply is the last entry at or before it (`openingAt`); the book stops naming a few
   * plies in, so there are only ever a handful.
   */
  openings?: GameOpening[]
}

/** A position along a game that the vendored opening book names. */
export interface GameOpening extends Extra {
  ply: number
  eco: string
  name: string
}

/** The query vocabulary shared by `/games` and every `/stats` dimension. */
export interface GameFilters {
  since?: string
  until?: string
  source?: Source
  color?: Color
  eco?: string
  result?: Result
  outcome?: Outcome
  /**
   * One speed, or the set of them to count. Repeated in the query string
   * (`speed=blitz&speed=rapid`), which is how FastAPI reads a set — see `toQuery`.
   */
  speed?: Speed | readonly Speed[]
  time_control?: string
  opponent?: string
  variant?: string
  has_blunders?: boolean
  analyzed?: boolean
  text?: string
  /**
   * Whose games: the owner's (`mine`, the default when absent), the ones added from the
   * reference books (`others`), or both (`all`).
   */
  whose?: Whose
  /** Only the games in this collection (its id). */
  collection?: number
  /** Rated games only (`true`), casual only (`false`), or both when absent. */
  rated?: boolean
}

export type Whose = 'mine' | 'others' | 'all'

// --- collections ------------------------------------------------------------

/**
 * The seven colours a collection can wear — keys, not hex, because the palette is the
 * theme's (`lib/collections.ts` maps each onto its token classes). The backend validates
 * against the same list.
 */
export type CollectionColor =
  | 'accent'
  | 'good'
  | 'otb'
  | 'way-back'
  | 'mistake'
  | 'info'
  | 'blunder'

/**
 * A collection's rule: a subset of the library's own filter vocabulary, matched against
 * each game as an import stores it. Every key is optional; a rule with none is no rule and
 * travels as `null`.
 */
export interface CollectionRule {
  source?: Source
  speed?: Speed[]
  /** The stored clock, seconds + increment: `"2700+45"`. */
  time_control?: string
  rated?: boolean
  color?: Color
  /** A prefix: `C6` is C60–C69. */
  eco?: string
  /** Part of a name. */
  opponent?: string
  variant?: string
}

/** `GET /collections` rows, and what every write answers with. */
export interface Collection extends Extra {
  id: number
  name: string
  color: CollectionColor
  description: string | null
  /** Whether the rail shows it under Collections. */
  pinned: boolean
  rule: CollectionRule | null
  game_count: number
  created_at: string
}

/** The score line on a collection's card, always from the owner's side of the board. */
export interface CollectionSummary extends Extra {
  games: number
  wins: number
  draws: number
  losses: number
  points: number
  avg_opponent_rating: number | null
  blunders_per_100_moves: number | null
  first_played_at: string | null
  last_played_at: string | null
}

/** A collection with its score line: one card on the Collections screen. */
export interface CollectionDetail extends Collection {
  summary: CollectionSummary
}

export interface CollectionList {
  collections: Collection[]
}

/** `GET /collections?with_summary=true`: every collection with its score line. */
export interface CollectionOverview {
  collections: CollectionDetail[]
}

export interface CollectionCreate {
  name: string
  color?: CollectionColor
  description?: string | null
  pinned?: boolean
  rule?: CollectionRule | null
  /** Run the rule over the games already in the library, once. */
  apply_to_existing?: boolean
  /** Games to put in by hand as it is made — "New collection from these N". */
  game_ids?: number[]
}

/**
 * `GET /saved-filters` rows. `filters` is the library's vocabulary as the page's address
 * spells it; `routes/games/savedFilters.ts` reads it into `LibraryFilters`.
 */
export interface StoredFilter extends Extra {
  id: number
  name: string
  filters: Record<string, unknown>
  created_at: string
}

export interface StoredFilterList {
  filters: StoredFilter[]
}

export interface StoredFilterCreate {
  name: string
  filters: Record<string, unknown>
}

/** A key left out is unchanged; `rule: null` clears the rule. */
export interface CollectionUpdate {
  name?: string
  color?: CollectionColor
  description?: string | null
  pinned?: boolean
  rule?: CollectionRule | null
}

export interface CollectionGamesAdded {
  added: number
  collection: Collection
}

export interface CollectionGamesRemoved {
  removed: number
  collection: Collection
}

// --- import ---------------------------------------------------------------

export interface ImportRequest {
  username?: string
  path?: string
  text?: string
  since?: string
  max_games?: number
  /** Left unset by default; `false` lands the games without queueing an analysis pass. */
  analyze?: boolean
  wait?: boolean
}

/**
 * `GET`/`PUT /import/schedule` — how often every connected account is synced on its own.
 * Null is off. The number is minutes, floored at one by the backend.
 */
export interface SyncSchedule {
  disabled_sources?: ('lichess' | 'chesscom' | 'fics')[]
  minutes: number | null
}

export interface ImportJob {
  id: number
  source: Source
  account_id?: number | null
  status: JobStatus
  cursor?: string | null
  created_at: string
  started_at?: string | null
  finished_at?: string | null
  games_seen: number
  games_imported: number
  games_skipped: number
  /** Games this run left alone because they are in the deletion record. */
  games_blocked: number
  games_failed: number
  errors: { ref?: string; error?: string }[]
  message?: string | null
}

/**
 * `GET /import/jobs` — one page of the sync history.
 *
 * An object rather than a bare array: the history table pages, and a pager cannot say
 * "page 2 of 7" without being told how many syncs there have been.
 */
export interface ImportJobList {
  jobs: ImportJob[]
  total: number
  limit: number
  offset: number
}

export interface ImportStarted {
  source: string
  status: string
  job_id?: number | null
  job?: ImportJob | null
}

/**
 * `POST /import/jobs/{id}/cancel` — the stop signal was taken.
 *
 * `status` is the row as it is at that moment, still `running`: the import ends after the
 * game it is on, and the `import.finished` frame is what reports `cancelled`.
 */
export interface ImportCancelling {
  job_id: number
  source: string
  status: JobStatus
}

// --- analysis -------------------------------------------------------------

/**
 * One run somebody asked for — what the game's Analyse dialog sends. Always queued at the
 * requested priority, so there is no priority to send.
 *
 * The search stops each move at one limit: `nodes`, `depth` or `seconds`. None takes the
 * `analysis_nodes` setting; two is a 422, because "whichever comes first" is not what
 * either number on the dialog promised. `ply_start`/`ply_end` go together, and a window
 * over the whole game is stored as no window at all.
 */
export interface AnalysisRequest {
  game_id?: number
  fen?: string
  ply_start?: number
  ply_end?: number
  /** Any enabled UCI engine; omitted, the analysis role's. */
  engine_id?: number
  /** Lines kept per position, 1 to 5; omitted, `analysis_multipv`. */
  multipv?: number
  nodes?: number
  depth?: number
  seconds?: number
  /** Maia levels for this run alone; omitted, it uses the deployment's configured ones. */
  elos?: number[]
  /** Whether a human-move pass follows; omitted, `maia_on_analysis` decides. */
  maia?: boolean
}

/**
 * The import pass over each of several games — the Games table's "Queue analysis". Its own
 * body rather than a list on `AnalysisRequest`, because the answer is not a run (see
 * `BatchAnalysisResponse`), and nothing but ids, because a selection of five hundred games
 * runs at the Settings page's budget and must not jump ahead of what a person asked for.
 */
export interface BatchAnalysisRequest {
  game_ids: number[]
}

/**
 * `POST /analysis/maia-fill` — add the configured Maia levels to games that already have a
 * pass, without redoing the search. No games named means every analysed game.
 */
export interface MaiaFillRequest {
  game_ids?: number[]
}

/**
 * What a fill queued. `already_complete` counts the games that have every configured level
 * *including* the ones whose fill is still in the queue, so pressing twice queues it once.
 */
export interface MaiaFillReceipt {
  queued: number
  already_complete: number
}

/** What the fill button shows before anybody presses it. */
export interface MaiaFillStatus {
  missing_games: number
  configured: number[]
}

export interface QueuedRun {
  game_id: number
  run_id: number
}

export interface RefusedGame {
  game_id: number
  reason: string
}

/** What a batch queued and what it would not, in the order the ids were given. */
export interface BatchAnalysisResponse {
  queued: QueuedRun[]
  refused: RefusedGame[]
}

/**
 * The whole library in one pass, for the nights the owner wants every game covered.
 *
 * `pending` is how many games have no live analysis pass — what a backfill would take on.
 * `outstanding` is queued-plus-running full-game passes, which is what tells a caller
 * whether a pass it started is still going.
 */
export interface BackfillPreview {
  pending: number
}

export interface BackfillStarted {
  queued: number
  outstanding: number
}

/**
 * Cancelling drops the import passes still queued; what is already running is left to
 * finish, and a run somebody asked for from a game is not a backfill and stays.
 */
export interface BackfillCancelled {
  dropped: number
  outstanding: number
}

/**
 * The whole-queue reset: every shape of queued run — requested, windowed, full-game,
 * Maia-fill — dropped in one call. Wider than `BackfillCancelled`, which takes back only
 * import passes.
 */
export interface QueueCleared {
  dropped: number
  outstanding: number
}

export interface RunResponse {
  id: number
  game_id?: number | null
  fen?: string | null
  engine_id?: number | null
  status: RunStatus
  /**
   * The limit each move's search stopped at: a requested run carries one of the three, an
   * import pass `nodes`. What a badge prints comes from these, not from a name for the pass.
   */
  depth?: number | null
  nodes?: number | null
  seconds?: number | null
  multipv: number
  ply_start?: number | null
  ply_end?: number | null
  priority: number
  /**
   * Somebody asked for this run rather than an import or a backfill queuing it. Read this,
   * not `priority > 0`: the band a correspondence task sits in is the queue's business.
   */
  requested: boolean
  attempts: number
  /** A Maia fill: this run asks the human-move model and searches nothing. */
  maia_only?: boolean
  /** Whether this run's search is followed by a human-move pass, as settled when queued. */
  maia?: boolean
  /** The levels this run was queued for; null means whatever is configured when it runs. */
  maia_elos?: number[] | null
  created_at: string
  started_at?: string | null
  finished_at?: string | null
  error?: string | null
  stderr?: string | null
}

// --- the library's analysis coverage --------------------------------------

/** One Maia level and how many games carry it. */
export interface CoverageLevel {
  elo: number
  games: number
}

/**
 * Which Maia levels the library carries, against the ones configured now.
 *
 * `games_with_any` and `per_level` are two different readings and the page needs both: a
 * library analysed while Maia was centred on each game's own rating has Maia everywhere
 * and none of it at the level configured today. Those are the `orphan_levels`, and
 * `missing_games` is what the fill button would queue.
 */
export interface CoverageMaia {
  configured: number[]
  games_with_any: number
  per_level: CoverageLevel[]
  missing_games: number
  orphan_levels: CoverageLevel[]
}

/**
 * What finishing each piece of work would cost, in engine-seconds measured off this
 * deployment's own finished runs. Matching work already queued or running is included,
 * so the estimate keeps counting down after a backfill is pressed.
 *
 * Seconds of *work*, not of waiting: `concurrency` is how many run at once, so the
 * wall-clock answer is the one divided by the other. Null where too few finished runs
 * carry the budget configured now to average — an empty space beats a made-up number on a
 * page whose whole purpose is "what will this cost me".
 */
export interface CoverageEstimates {
  /**
   * The backfill, sampled only off import passes at the node budget configured now: a
   * requested run at depth 30 says nothing about what the next backfill costs.
   */
  analysis_seconds: number | null
  /** The fill, priced off finished `maia_only` runs rather than off a pass that searches. */
  maia_seconds: number | null
  concurrency: number
}

/**
 * `GET /analysis/coverage` — the whole library's analysis state in one answer.
 *
 * One call rather than six, so the page cannot show a breakdown that fails to add up to
 * its own total: `no_pass` and `analysed` partition the library and sum to `total`.
 */
export interface AnalysisCoverage {
  total: number
  analysed: number
  no_pass: number
  /**
   * What a backfill would queue now. Not quite `no_pass`: a game whose pass is already
   * queued has none yet and is not missing one.
   */
  missing: number
  failed: number
  maia: CoverageMaia
  estimates: CoverageEstimates
}

/**
 * What a retry queued, and how many failures it did not turn into a run.
 *
 * `skipped` counts a game whose pass has since succeeded, a second failure over a game
 * already being retried, and a run over a bare FEN, which names no game to re-analyse.
 */
export interface RetryFailedReceipt {
  queued: number
  skipped: number
}

export interface MoveEvalResponse {
  ply: number
  move_uci?: string | null
  move_san?: string | null
  eval_before_cp?: number | null
  eval_before_mate?: number | null
  eval_after_cp?: number | null
  eval_after_mate?: number | null
  win_before?: number | null
  win_after?: number | null
  win_loss?: number | null
  classification?: Classification | null
  best_move_uci?: string | null
  best_lines?: EngineLine[] | null
  maia_policy?: MaiaPolicy | null
}

/**
 * One place the backlog can be worked. A run with no engine, or one whose engine is
 * switched off, counts as `local` — that is where the worker's fallback sends it.
 */
export interface QueueDestination extends Extra {
  destination: 'local' | 'runner'
  runner_id?: number | null
  name: string
  connected: boolean
  slots?: number | null
  queued: number
  running: number
  streams: number
}

export interface QueueStatus {
  queued: number
  running: number
  /** The owner has stopped the workers claiming; what one already claimed still finishes. */
  paused: boolean
  workers: boolean
  busy: number
  /** Always sent by the backend (`default_factory`); consumers still read `?? []`. */
  destinations: QueueDestination[]
}

/** What stopping one run answers. False: it had already finished or failed. */
export interface RunCancelled {
  cancelled: boolean
}

/** What pausing or resuming answers: the switch, and the depth it was thrown over. */
export interface QueuePaused {
  paused: boolean
  queued: number
  running: number
}

export interface PositionAnalysis extends Extra {
  fen: string
  engine_id?: number | null
  engine_name?: string | null
  depth?: number | null
  nodes?: number | null
  cp?: number | null
  mate?: number | null
  win_percent?: number | null
  best_move?: (Extra & { uci?: string; san?: string }) | null
  lines: EngineLine[]
}

// --- explorer -------------------------------------------------------------

export interface ExplorerMove extends Extra {
  uci: string
  san: string
  games: number
  wins?: number
  draws?: number
  losses?: number
  /** 0..1, the owner's score from here. */
  score?: number | null
  occurrences?: number
  owner_moves?: number
  evaluated?: number
  /** Win percentage given away on this move, averaged. */
  avg_win_loss?: number | null
  blunders?: number
  avg_ply?: number | null
  last_played?: string | null
  /**
   * What the vendored opening book calls the position *this move reaches* — null far more
   * often than not. Reported only when that child position is itself named in the book;
   * an unnamed child never inherits its parent's name, since the book stops naming
   * positions three to five plies in and inheriting would repeat the same string down
   * every row after that. A name here reads as "this move enters that opening".
   */
  eco?: string | null
  name?: string | null
  /**
   * The owner's own newest note on the position this move reaches, whole rather than
   * shortened — the table truncates it, and `PositionNotes` is where it is written and
   * read in full. Null where they have written nothing about where this move goes.
   */
  note?: ExplorerMoveNote | null
}

/** A note as a move row carries it: enough to show it and to find it again. */
export interface ExplorerMoveNote extends Extra {
  id: number
  text: string
  /** What stands in for the words of a note that is only a drawing. */
  shapes?: NoteShape[]
}

/**
 * What the vendored opening book calls a position. `ply` is where along the queried line
 * the name was found — the book stops naming positions three to five plies in, so it is
 * usually an ancestor rather than the position itself, and it is null when no line was
 * sent and only the position was looked up.
 */
export interface ExplorerOpening extends Extra {
  eco: string
  name: string
  ply?: number | null
}

export interface ExplorerResponse extends Extra {
  fen?: string | null
  eco?: string | null
  color?: Color | null
  side_to_move?: Color | null
  path: (Extra & { uci?: string; san?: string; ply?: number })[]
  root_ply?: number | null
  opening?: ExplorerOpening | null
  totals: Extra & { games?: number; wins?: number; draws?: number; losses?: number }
  moves: ExplorerMove[]
  main_line: ExplorerMove[]
  book_depth: number
  leaves_book_with?: Extra | null
  leaves_book_because?: string | null
}

export interface PositionOccurrence extends Extra {
  game: GameSummary
  ply: number
  move_number?: number | null
  move_uci?: string | null
  move_san?: string | null
  win_loss?: number | null
  classification?: Classification | null
}

// --- reference explorer ---------------------------------------------------

/**
 * The two outside books, served through `GET /reference/*` from Lichess's opening-explorer
 * API. They are read and never stored: nothing under this heading is a row in the owner's
 * database, and no count here is ever folded into `ExplorerResponse`, whose numbers are
 * the owner's own games and must stay that way.
 *
 * The counts are games, not percentages — the frontend derives the shares — and the names
 * are the backend's normalisation of Lichess's camelCase, so nothing in the app has to
 * know which of `averageRating` / `averageOpponentRating` the upstream sent.
 */
export type ReferenceSource = 'masters' | 'lichess'

/**
 * What Lichess calls the position. Either half can be null: the backend answers with the
 * object as soon as one of the two is known and with `null` when neither is, so a name
 * without an ECO code (or the reverse) is a shape the page has to survive rather than a
 * bug. Reading either one needs a fallback.
 */
export interface ReferenceOpening extends Extra {
  eco: string | null
  name: string | null
}

/** A player as a reference game names them; the rating is missing on some masters games. */
export interface ReferencePlayer extends Extra {
  name: string
  rating?: number | null
}

export interface ReferenceMove extends Extra {
  uci: string
  san: string
  games: number
  /** Game counts from White's point of view — there is no owner here to score for. */
  white: number
  draws: number
  black: number
  average_rating?: number | null
  /**
   * What the vendored book calls the position this move reaches — the child's own name,
   * never inherited, same rule as `ExplorerMove`. Null on most rows past the first moves.
   */
  eco?: string | null
  name?: string | null
}

export interface ReferenceTotals extends Extra {
  games: number
  white: number
  draws: number
  black: number
}

/** One of the games Lichess returns for a position, enough to list it and to open it. */
export interface ReferenceTopGame extends Extra {
  id: string
  white: ReferencePlayer
  black: ReferencePlayer
  /** Null for a draw. */
  winner?: 'white' | 'black' | null
  year?: number | null
  month?: string | null
  /** Lichess source only — a masters game has no time control worth naming. */
  speed?: string | null
}

export interface ReferenceExplorerResponse extends Extra {
  source: ReferenceSource
  /** The position the answer is about, as the backend normalised it. */
  fen: string
  opening?: ReferenceOpening | null
  totals: ReferenceTotals
  moves: ReferenceMove[]
  top_games: ReferenceTopGame[]
}

export interface ReferenceGameMove extends Extra {
  /** 0-based and absolute, like `LineStep.ply`: ply 0 is White's first move. */
  ply: number
  uci: string
  san: string
}

export interface ReferenceGame extends Extra {
  source: ReferenceSource
  id: string
  white: ReferencePlayer
  black: ReferencePlayer
  result: string
  event?: string | null
  site?: string | null
  date?: string | null
  moves: ReferenceGameMove[]
  /** Present for a lichess game, and for a masters game whose site is known. */
  lichess_url?: string | null
}

/**
 * A reference game now in the library. `created` is false when it already was — asking
 * twice opens the same game.
 */
export interface ReferenceImported extends Extra {
  game: GameSummary
  created: boolean
}

/** Whether a Lichess API token is stored. The token itself is never sent back. */
export interface ReferenceTokenStatus extends Extra {
  configured: boolean
}

// --- lichess connection ---------------------------------------------------

/**
 * The owner's Lichess sign-in. `username` is only there when the token came from signing
 * in (a token pasted before the button existed has none); `synced` says the library syncs
 * that account, which the live import needs; `stream` is the live import's own state.
 */
export interface LichessConnection extends Extra {
  connected: boolean
  username: string | null
  synced: boolean
  stream: 'off' | 'connecting' | 'live' | 'rejected'
}

export interface LichessConnectRequest {
  redirect_uri: string
  return_to?: string
  desktop?: boolean
}

export interface LichessConnectStarted extends Extra {
  url: string
}

// --- repertoire -----------------------------------------------------------

/**
 * One move of a repertoire, and everything played after it.
 *
 * `rank` orders the moves of a position and `0` is the main move — the reply the owner
 * intends to play, not merely the first one they entered — so the tree renders in movetext
 * order without the client deciding what is main. `comment` is `""` rather than null when
 * unset, so a textarea can be bound to it directly.
 *
 * `epd` is the position *after* the move, which is what a line is looked up by: two move
 * orders into one position are two nodes with one `epd`, and share what follows
 * (`routes/repertoire/tree.ts`).
 */
export interface RepertoireNode extends Extra {
  id: number
  uci: string
  san: string
  comment: string
  rank: number
  epd: string
  /** Absent on the single node a write answers with — only the tree read nests them. */
  children?: RepertoireNode[]
}

/** A whole colour's repertoire: the moves playable from the initial array, and their trees. */
export interface RepertoireTree extends Extra {
  color: Color
  moves: RepertoireNode[]
}

/** The UCI path from the initial array, in full — the backend creates whatever is missing. */
export interface RepertoireLineCreate {
  ucis: string[]
}

/** How many nodes the path actually created, and the node it ends on. */
export interface RepertoireLineCreated extends Extra {
  created: number
  tip: RepertoireNode
}

/** What replacing a repertoire with a PGN did: the moves it holds now, and those it lost. */
export interface RepertoireImported extends Extra {
  color: Color
  moves: number
  replaced: number
}

/** `comment: null` clears it; `promote: true` makes the move main among its siblings. */
export interface RepertoireMoveUpdate {
  comment?: string | null
  promote?: boolean
}

// --- position knowledge (`GET /positions/knowledge`) ------------------------

/**
 * The owner's games through one position. `total` and the score are the explorer's totals
 * for it; `recent` is the newest few of them, capped, so `total` can be the larger number.
 * `score` is points per decided game (0..1), null with nothing decided. `reference_games`
 * counts the model games standing there too — a number, never a list.
 */
export interface PositionKnowledgeGames extends Extra {
  total: number
  wins: number
  draws: number
  losses: number
  score: number | null
  reference_games: number
  recent: PositionOccurrence[]
}

/**
 * What one colour's repertoire says at the position. `moves` are its continuations from
 * here in rank order (no `children`), `comment` is the one on the move that reached it, and
 * `line` the UCI path the tree reaches it by — empty at the start position.
 */
export interface PositionRepertoire extends Extra {
  color: Color
  line: string[]
  comment: string
  moves: RepertoireNode[]
}

/**
 * What the owner already knows about a position, matched on the position itself so a
 * transposition finds the same notes, games and preparation. `repertoire` holds an entry
 * only for a colour whose tree contains the position.
 */
export interface PositionKnowledge extends Extra {
  /** The normalised EPD the answer is keyed by. */
  fen: string
  side_to_move: Color
  /** Every note on the position, newest first. */
  notes: NoteResponse[]
  games: PositionKnowledgeGames
  repertoire: PositionRepertoire[]
}

// --- stats ----------------------------------------------------------------

/**
 * Every dimension answers in the same shape: named buckets plus a total row. The keys
 * beyond `key` are the dimension's own (`blunder_rate`, `score`, `end_rating`, …).
 */
export interface StatsBucket extends Extra {
  key: string
}

export interface StatsResponse extends Extra {
  dimension: string
  since?: string | null
  until?: string | null
  buckets?: StatsBucket[]
  total?: StatsBucket
}

export interface StatsDashboardResponse extends Extra {
  anchor: string
  since?: string | null
  /** Null on all time, so a game with no date stays in it. */
  until?: string | null
  dimensions: Record<string, StatsResponse>
}

export interface ComparisonResponse extends Extra {
  dimension: string
  then: Extra
  now: Extra
  delta: Extra
}

export interface RatingPoint extends Extra {
  at: string
  rating: number
  game_id?: number
}

/** One platform+speed rating history, as `/stats/profile` returns it. */
export interface RatingSeries extends Extra {
  platform: Platform
  speed: string
  games: number
  current?: number | null
  min?: number | null
  max?: number | null
  points: RatingPoint[]
}

export interface AccountSummary extends Extra {
  id: number
  platform: Platform
  username: string
  display_name?: string | null
  is_owner?: boolean
  games?: number
  first_game?: string | null
  last_game?: string | null
}

export interface ProfileResponse extends Extra {
  accounts: AccountSummary[]
  ratings: RatingSeries[]
  volume: Extra
}

export interface MomentResponse extends Extra {
  game: GameSummary
  ply: number
  move_number?: number | null
  san?: string | null
  uci?: string | null
  classification?: Classification | null
  win_loss?: number | null
  phase?: string | null
  piece?: string | null
  /** What kind of error it was; null where no kind could be read, absent on an older server. */
  kind?: ErrorKind | null
  fen?: string | null
  best_move_uci?: string | null
  best_move_san?: string | null
  run_id?: number | null
}

/** One of the blunders behind a row of the Stats page. */
export interface BlunderResponse extends MomentResponse {
  /** Seconds on the owner's clock once the move was played; null without clock times. */
  clock_left?: number | null
}

export interface BlunderList {
  /** How many there are over every page: the count on the row. */
  total: number
  blunders: BlunderResponse[]
}

export interface DimensionList {
  dimensions: string[]
  planned: string[]
}

// --- engines --------------------------------------------------------------

export interface EngineResponse {
  id: number
  /** The engine's identity: unique, and for a runner's engine written by its yaml. */
  name: string
  /** The owner's name for it; null ⇒ it is shown by `name`. */
  display_name?: string | null
  /** What every screen shows: `display_name`, else `name`. */
  label: string
  kind: EngineKind
  path: string
  version?: string | null
  options: Record<string, unknown>
  enabled: boolean
  created_at: string
  /** The runner whose engine this is; null ⇒ it is on the host Blunderbase runs on. */
  runner_id?: number | null
  /**
   * null ⇒ `path` is a path on some filesystem. A scheme — `wasm` — means it is not one at
   * all, and the page has to say where the engine lives ("in this browser") rather than
   * render `wasm:stockfish-18` as though it were a file. The backend derives it so no
   * client parses the path for itself.
   */
  path_scheme?: string | null
  /**
   * Why this engine cannot start, in the backend's sentence — its binary or model is no
   * longer at `path` — or null. Only ever set for an engine on the host itself. The same
   * sentence `/engines/roles` gives for the role it holds; here it is the engine's own.
   */
  problem?: string | null
}

export interface EngineCreate {
  name: string
  path: string
  kind?: EngineKind
  options?: Record<string, unknown>
  enabled?: boolean
}

export interface EngineUpdate {
  name?: string
  /** The only field a runner's engine accepts; blank or null clears it back to `name`. */
  display_name?: string | null
  path?: string
  kind?: EngineKind
  options?: Record<string, unknown>
  enabled?: boolean
}

/** `DELETE /engines/{id}` — queued runs bound to the engine are removed as a side effect. */
export interface EngineDeleteResult {
  unqueued: number
}

export interface ProbeRequest {
  path: string
  kind?: EngineKind
}

export interface ProbeOption extends Extra {
  name?: string
  type?: string
  default?: unknown
  min?: number
  max?: number
  /** A combo option's choices. `var` is the wire key — python-chess's own spelling. */
  var?: string[]
  /** Set per analysis by the driver (MultiPV, Ponder …); the backend refuses to store it. */
  managed?: boolean
}

export interface ProbeResponse extends Extra {
  name?: string | null
  author?: string | null
  options: ProbeOption[]
}

export interface SampleRequest {
  fen?: string
  nodes?: number
  multipv?: number
  ratings?: number[]
}

export interface SampleResponse extends Extra {
  engine_id: number
  engine_name: string
  kind: EngineKind
  fen: string
  elapsed_ms: number
  depth?: number | null
  nodes?: number | null
  cp?: number | null
  mate?: number | null
  best_move?: (Extra & { uci?: string; san?: string }) | null
  lines?: EngineLine[] | null
  policy?: MaiaPolicy | null
}

/**
 * The two jobs an engine can be assigned to, in the order `/engines/roles` lists them.
 *
 * Two because there are two different questions — what the best move was, and what a
 * person would have played — and one engine seldom answers both. `db.enums.EngineRole` is
 * the same list on the backend.
 */
export type EngineRoleName = 'analysis' | 'human'

export const ENGINE_ROLES: readonly EngineRoleName[] = ['analysis', 'human']

/**
 * One role and the engine assigned to it — `services.engines.role_status`.
 *
 * `configured` and `available` are two different questions and the form draws them
 * differently. `configured` is "the owner has chosen an engine for this"; `available` is
 * "that engine can run this second". Unconfigured is not a fault — a deployment that has
 * not chosen a human-move model has one fewer column, not a broken role — while configured
 * and unavailable is one, and `reason` then names the engine and what is wrong with it in
 * the same words a failed run would use. `apart` is a Maia that works but is on another
 * machine than the analysis engine, so analyses go without it.
 */
export interface EngineRoleStatus {
  role: EngineRoleName
  engine_id?: number | null
  engine_name?: string | null
  available: boolean
  configured: boolean
  reason?: string | null
  apart?: boolean
}

/** `GET /engines/roles` / `PUT /engines/roles` — one status per role, in `ENGINE_ROLES` order. */
export interface EngineRolesResponse {
  roles: EngineRoleStatus[]
}

/**
 * The assignment to write. A key that is left out is left alone; `null` unassigns.
 *
 * That distinction is the whole shape: saving one dropdown must not clear the other, so
 * absence cannot mean "no engine" — only an explicit `null` does.
 */
export interface EngineRolesUpdate {
  analysis?: number | null
  human?: number | null
}

// --- notes ----------------------------------------------------------------

/** Who wrote a note: this app, the coach over MCP, or a snapshot of the live board. */
export type NoteSource = 'web' | 'mcp' | 'live'

export const NOTE_SOURCES: readonly NoteSource[] = ['web', 'mcp', 'live']

/**
 * Which anchors a note has, as `GET /notes?scope=` names them: `game` is about a game,
 * `position` about a FEN and no game, `line` about a kept variation, `free` about nothing
 * but itself.
 */
export type NoteScope = 'game' | 'position' | 'line' | 'free'

export const NOTE_SCOPES: readonly NoteScope[] = ['game', 'position', 'line', 'free']

/** Just enough of a game to label a note with it (`services.notes.game_brief`). */
export interface NoteGameBrief extends Extra {
  id: number
  white?: string | null
  black?: string | null
  result?: string | null
  /** The day it was played, `YYYY-MM-DD`, or null for a game that carries no date. */
  date?: string | null
  /** False for a model game from the reference books — one kept for study, not played. */
  is_owner_game?: boolean
  /** The other side, by the owner's colour — null on a game no account of theirs played. */
  opponent?: string | null
  opponent_rating?: number | null
  /** The owner's result; null where they did not play. */
  outcome?: Outcome | null
  speed?: Speed | null
}

/**
 * The move a note was written on, already spelled (`services.notes.note_move`).
 *
 * `ply` is the half-move **count** after the move, so the move itself is at `ply - 1`;
 * `on_line` marks a move inside a pinned variation rather than one of the game's own.
 */
export interface NoteMove extends Extra {
  ply: number
  move_number: number
  color: Color
  san: string
  /** `3. Bb5` or `3... a6` — what a person writes. */
  label: string
  on_line?: boolean
}

/**
 * One kept variation off a game — `POST /lines`, `GET /games/{id}/lines`.
 *
 * `base_ply` is the mainline ply it branches from (0 from the start) and `moves` is UCI.
 * `sans` is the same line in SAN, derived by the backend at read time rather than stored,
 * so it is shorter than `moves` for a line whose game no longer replays it.
 */
export interface LineResponse extends Extra {
  id: number
  game_id: number
  base_ply: number
  moves: string[]
  sans: string[]
  created_at: string
  updated_at: string
  /** Only where the route carries them: `POST /lines` and `GET /games/{id}/lines`. */
  notes?: NoteResponse[]
}

/**
 * The variation to keep. Deduped by shape rather than by id: a line already covered by a
 * kept one comes back as that one, and a line that continues a kept one extends it — so
 * pinning the same branch twice keeps one row.
 */
export interface LineCreate {
  game_id: number
  base_ply?: number
  moves: string[]
}

/** An arrow drawn on the board and kept with a note, or a circle where `dest` is null. */
export interface NoteShape {
  orig: string
  dest: string | null
  brush: 'green' | 'red' | 'blue' | 'yellow'
}

/** A sign of the owner's own beside the ones every chess book shares, and what it stands for. */
export interface OwnSymbol {
  sign: string
  meaning: string
}

/** `GET /notes/symbols`: the owner's own signs, and every sign any note carries. */
export interface NoteSymbols {
  own: OwnSymbol[]
  /** The signs on the note box beside `!` to `??`, in the order they were pinned. */
  pinned: string[]
  used: { symbol: string; notes: number }[]
}

/**
 * A note with its anchors resolved: the FEN of the position, the whole line and a small
 * summary of the game ride along, so nothing that renders a note has to fetch them.
 *
 * `ply` is a half-move **count**, not a move index — 0 is the starting position and `n` the
 * position after `n` half-moves. On a line note it is `line.base_ply + k`: the position
 * after `k` moves of the variation.
 */
export interface NoteResponse extends Extra {
  id: number
  /** May be empty: a note can be only a symbol, or only what was drawn. */
  text: string
  tags: string[]
  /** The signs on the move (`lib/chess/noteSymbols`). Empty away from the move's own game. */
  symbols?: string[]
  shapes?: NoteShape[]
  game_id?: number | null
  position_id?: number | null
  line_id?: number | null
  ply?: number | null
  /** Saved from the Board, every line of which it keeps (`openOnBoard`). */
  has_board?: boolean
  source?: NoteSource
  fen?: string | null
  line?: LineResponse | null
  game?: NoteGameBrief | null
  /**
   * The move it was written on, so a note that resurfaces at a position reached some other
   * way can still name where it came from. Null when there is no move to name.
   */
  move?: NoteMove | null
  /** How many of the owner's games pass through this note's position. 0 when none do. */
  position_games?: number
  /** How many model games do — kept for study, outside the explorer's tree. */
  position_reference_games?: number
  /**
   * The signed public address of this note, `/s/<id>-<signature>`, with the server's public
   * address in front where it was told one; `/game` after it is the
   * copy made inside a game. Only the `/notes` routes fill it, and only while note sharing
   * and link previews are both on: a note embedded in another payload never carries it.
   */
  share_url?: string | null
  created_at: string
  updated_at: string
}

/**
 * A note and as much of a position as the writer could name. Every anchor is optional and
 * they compose.
 */
export interface NoteCreate {
  text: string
  tags?: string[]
  symbols?: string[]
  shapes?: NoteShape[]
  game_id?: number | null
  fen?: string | null
  /** The mainline ply the note is about, or the index into `line` (`base_ply + k`). */
  ply?: number | null
  /** Pin the note to a variation that is already kept. */
  line_id?: number | null
  /** Keep this variation first, then pin the note to it — a note on a line always pins it. */
  line?: LineCreate | null
  source?: NoteSource
  /**
   * Snapshot the live board instead of naming a position: its FEN, the game it is
   * following and, off the mainline, the departure as a kept line. `source` becomes `live`.
   */
  from_live?: boolean
  /** Keep the Board with the note, every line on it, standing at the note's position. */
  keep_board?: boolean
}

/** What is left out stays as it was; an empty list or string clears it. */
export interface NoteUpdate {
  text?: string
  tags?: string[]
  symbols?: string[]
  shapes?: NoteShape[]
}

export interface TagCount {
  tag: string
  notes: number
}

/** Why a note came back up: its position recurred in a recent game, or it has gone quiet. */
/** `md` for a person to read, `pgn` for a board program to open. */
export type NoteExportFormat = 'md' | 'pgn'

export const NOTE_EXPORT_FORMATS: readonly NoteExportFormat[] = ['md', 'pgn']

// --- live -----------------------------------------------------------------

export interface LiveArrow {
  from: string
  to: string
  color: string
}

export interface LiveSquare {
  square: string
  color: string
}

/** One move on the board, main line or side line. */
export interface LiveTreeMove {
  id: number
  /**
   * The move it was played after, or null at the start. Of several with the same one, the
   * first leads the line on and the others are side lines.
   */
  parent: number | null
  uci: string
  san: string
  /** Part of the game or the main line the board was set up with, so not to be removed. */
  given: boolean
}

/**
 * What to put on the board: a note, a stored game, a PGN that is none, or a position (the
 * initial one without a `fen`). The board stands `moves` beyond `ply`, with `lines` beside it.
 */
export interface LiveOpen {
  note_id?: number
  game_id?: number
  pgn?: string
  fen?: string
  ply?: number
  moves?: string[]
  lines?: { base_ply: number; moves: string[] }[]
}

/** `GET /live/notes`: a note on one of the Board's positions. */
export interface LiveNote {
  /** The move it stands at (`LiveTreeMove.id`), or null for the position they start from. */
  move_id: number | null
  /** Its `scope` is `game` for a note of the game the Board follows, else `position`. */
  note: NoteResponse
}

export interface LiveState extends Extra {
  position_index?: number
  position_count?: number
  game_positions?: { ply: number; fen: string; san: string | null; uci: string | null }[]
  active: boolean
  game_id?: number | null
  ply?: number | null
  fen?: string | null
  turn?: string | null
  /**
   * The line the board is in: where it starts, every move of it in SAN — the ones ahead of
   * the board included, so stepping forward has somewhere to go — and how many the board has
   * played. Optional because a payload from before the Board carried none of it.
   */
  root_fen?: string | null
  line_moves?: { uci: string; san: string }[]
  line_cursor?: number
  /** That line as far as the board, as it is written down: `1. e4 e6 2. d4`. */
  movetext?: string
  /** Every line on the board, a move always after the one it follows. */
  tree?: LiveTreeMove[]
  /** The move of `tree` the board stands after, or null at the start. */
  at?: number | null
  moves: string[]
  last_move?: string | null
  arrows: LiveArrow[]
  squares: LiveSquare[]
  text?: string | null
  /** Who last changed the board: the assistant over MCP, or the owner on the page. */
  driver?: 'assistant' | 'owner' | null
  viewer_count: number
  /** The note the board was saved in or opened from. */
  note_id?: number | null
  /** That note has every line on the board. Stepping along them does not change it. */
  note_saved?: boolean
  updated_at?: string | null
}

// --- runners --------------------------------------------------------------

export type RunnerTransport = 'websocket' | 'poll'

/**
 * An engine as its host advertises it. A runner-bound row is read-mostly here — its truth
 * is the yaml on that machine, and `path` is a path over there.
 */
export interface RunnerEngine extends Extra {
  id: number
  name: string
  /** As on `EngineResponse`: the owner's name for it, and what the screen shows. */
  display_name?: string | null
  label: string
  kind: EngineKind
  version?: string | null
  /** The path on THAT machine; read-only here. */
  path?: string | null
  /** As on `EngineResponse`: `wasm` means `path` names a browser engine, not a file. */
  path_scheme?: string | null
  enabled: boolean
  /**
   * Whether this engine can drive a board at all: its kind (false for Maia) and what its
   * host advertised (false for a runner that takes queue work only). It does not know the
   * transport, which changes per connection: see `lib/engines/hosts.ts`, where "queue only"
   * is decided.
   */
  streams: boolean
}

export interface RunnerResponse extends Extra {
  id: number
  name: string
  /** Jobs and boards at once, as in force: lower than the app's number if the runner limits itself. */
  slots: number
  /** The number set in the app; the same as `slots` unless the runner's own limit is lower. */
  slots_configured?: number
  version?: string | null
  connected: boolean
  /**
   * What kind of host last dialled in. A browser tab is a runner that closes when someone
   * shuts it, so it is listed differently and forgiven differently than a machine that is
   * supposed to be there.
   */
  browser?: boolean
  transport?: RunnerTransport | null
  last_seen_at?: string | null
  created_at?: string | null
  /** Slots holding a queue run. */
  busy: number
  /** Slots holding an analysis board. */
  streams: number
  free_slots: number
  /** Queued runs only this runner can take. */
  queued_eligible: number
  engines: RunnerEngine[]
}

export interface RunnerCreate {
  name: string
  /** >= 1, default 1. */
  slots?: number
}

export interface RunnerUpdate {
  name?: string
  slots?: number
}

/** The one answer that carries a token. It is not readable again from anywhere. */
export interface RunnerCreated {
  runner: RunnerResponse
  token: string
  /** A paste-ready `runner.yaml` with the token already in it. */
  config_yaml: string
}

/** This host, described as one more destination. */
export interface LocalHost extends Extra {
  name: string
  /**
   * Engine processes this host runs at once: the running workers' cap — the setting as it
   * stood when they started or were last resized by a save — or what the setting would
   * give a process whose workers are not running.
   */
  slots?: number | null
  /** What decides that cap: the environment variable, the stored setting, or neither. */
  slots_source?: 'env' | 'setting' | 'default' | null
  /** The setting as it stands; the same as `slots` except in the moment a save is landing. */
  slots_configured?: number | null
  /** This machine's CPU count, which `Threads` × processes has to fit. */
  cores?: number | null
  /** Slots held by analysis passes right now. */
  busy: number
  /** Slots held by analysis boards right now. */
  streams: number
  /**
   * Slots held by correspondence searches right now — the same slots, for days at a time.
   * Optional in the type so a fixture built before it existed need not invent one.
   */
  searches?: number
  /** Whether this process drains the queue. */
  workers: boolean
  queued: number
  running: number
  engines: RunnerEngine[]
}

export interface QueueTotals {
  queued: number
  running: number
}

/** `GET /maia/predictions`: what a delete under Maia's switch would take. */
export interface MaiaPredictions {
  /** Positions that carry at least one prediction. */
  positions: number
  bytes: number
}

/** What was deleted, and whether the library file gave the space back. */
export interface MaiaPredictionsDeleted extends MaiaPredictions {
  compacted: boolean
}

export type MaiaSize = 'small' | 'medium' | 'large'

/** `GET /maia/model`: setting up the built-in Maia, and how far that is. */
export interface MaiaModel {
  sizes: {
    size: MaiaSize
    bytes: number
    /** Share of the moves people really played that it puts first, 0 to 1. */
    guessed: number
    /** Its page at Hugging Face. */
    page: string
  }[]
  /** The size that answers for human moves now. */
  installed: MaiaSize | null
  /** The owner's own Maia engine, where that one answers instead. */
  other_engine: string | null
  /** The machine the games are analysed on, where it is not this one. */
  elsewhere: { name: string; browser: boolean } | null
  download: { size: MaiaSize; received: number; bytes: number } | null
  /** Why the last download did not arrive. */
  error: 'network' | 'damaged' | 'disk_full' | 'disk' | 'failed' | null
}

/** `GET /maia/model/speed`: seconds per game on the server's machine. */
export interface MaiaModelSpeed {
  seconds: Record<MaiaSize, number>
}

export interface RunnersStatus {
  runners: RunnerResponse[]
  local: LocalHost
  queue: QueueTotals
}

// --- mcp keys -------------------------------------------------------------

/** A bearer key for `/mcp`, minus the secret: only its hash is stored. */
export interface McpKeyResponse extends Extra {
  id: number
  name: string
  created_at: string
  last_used_at?: string | null
}

export interface McpKeyCreate {
  name: string
}

/** The one answer that carries the token. It is not readable again from anywhere. */
export interface McpKeyCreated {
  key: McpKeyResponse
  token: string
}

// --- streams --------------------------------------------------------------

/**
 * One session per surface. `companion` is the iOS app's own, which is why turning its
 * engine on never takes the browser's board over; nothing in this app opens one.
 */
export type StreamSurface = 'game' | 'live' | 'companion'
export type StreamState = 'starting' | 'running' | 'ended'
export type StreamEndReason = 'closed' | 'replaced' | 'idle' | 'engine_failed' | 'runner_gone'

/**
 * One multi-PV line of a snapshot. `cp` is from the SIDE TO MOVE's point of view — the same
 * vocabulary as `MoveEval.best_lines`, and structurally compatible with `EngineLine`.
 */
export interface StreamLine extends Extra {
  multipv: number
  cp?: number | null
  mate?: number | null
  pv: string[]
}

export interface StreamCreate {
  fen: string
  /** Omitted or null ⇒ the analysis role's engine. */
  engine_id?: number | null
  /** 1..5, default 1. */
  multipv?: number
  /** One session per surface; a second POST replaces the first. */
  surface?: StreamSurface
  /** Echoed back untouched, for the page's own bookkeeping. */
  game_id?: number | null
  ply?: number | null
}

export interface StreamUpdate {
  fen?: string
  multipv?: number
}

export interface StreamResponse extends Extra {
  id: string
  surface: StreamSurface
  fen: string
  multipv: number
  engine_id: number
  engine: string
  /** null ⇒ a local engine; that is the only thing that distinguishes the two. */
  runner_id?: number | null
  runner?: string | null
  state: StreamState
  reason?: StreamEndReason | null
  seq: number
  created_at: string
  last_snapshot_at?: string | null
  game_id?: number | null
  ply?: number | null
}

// --- search (`GET /search`) -----------------------------------------------

/** One opponent the box matched: how often they were played, and how the owner did. */
export interface OpponentHit extends Extra {
  name: string
  games: number
  /** The owner's score over those games as a percentage — a win a point, a draw half. */
  score: number
}

/** One opening the box matched, by name or by ECO prefix. */
export interface OpeningHit extends Extra {
  eco: string
  name: string
  games: number
}

/**
 * `services.search.global_search`: one query, four groups, each capped on its own.
 *
 * A query shorter than two characters answers with four empty groups rather than an
 * error — the box is searched as it is typed.
 */
export interface SearchResponse {
  games: GameSummary[]
  opponents: OpponentHit[]
  openings: OpeningHit[]
  notes: NoteResponse[]
}

// --- correspondence (`/correspondence`) -----------------------------------

/** Ongoing games are the ones being played; finished ones are library games with a tree. */
export type CorrespondenceState = 'ongoing' | 'finished'

/**
 * The player's word about a move, against the engine's. The glyph is derived from it by
 * the backend and never sent by a client — see `CorrespondenceNode.glyph`.
 */
export type CorrespondenceMark = 'good' | 'interesting' | 'dubious' | 'bad' | 'excluded'

export const CORRESPONDENCE_MARKS: readonly CorrespondenceMark[] = [
  'good',
  'interesting',
  'dubious',
  'bad',
  'excluded',
]

/** `search` is an infinite one in the correspondence pool; `task` is a bounded queue run. */
export type CorrespondenceSearchKind = 'search' | 'task'

export type CorrespondenceSearchStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'done'
  | 'stopped'
  | 'failed'

/**
 * A node's number, in the frame the node names (`TreeNode.frame`) rather than the side to
 * move's — which is the one difference between this and `CorrespondenceEval` below.
 * Exactly one of `cp` and `mate` is set. `backed` is the narrow form: `cp` and `mate` only.
 */
export interface CorrespondenceScore extends Extra {
  cp?: number | null
  mate?: number | null
  depth?: number | null
  nodes?: number | null
  engine_id?: number | null
  engine_name?: string | null
  updated_at?: string | null
}

/**
 * One engine's raw row for a position, from the SIDE TO MOVE's point of view — the whole
 * row, `best_lines` included, so line 1's score is the row's own. A node's `own` and
 * `backed` are in the node's frame instead, so anything printing a row beside them turns it
 * first: `routes/correspondence/format.ts`'s `inNodeFrame`.
 */
export interface CorrespondenceEval extends Extra {
  engine_id?: number | null
  engine_name: string
  engine_version?: string | null
  cp?: number | null
  mate?: number | null
  depth?: number | null
  nodes?: number | null
  time_ms?: number | null
  best_lines?: { multipv: number; cp?: number | null; mate?: number | null; pv: string[] }[] | null
  history?: { depth?: number | null; nodes?: number | null; cp?: number | null; mate?: number | null; best?: string | null }[]
  tablebase?: { wdl?: number | null; dtz?: number | null; source?: string | null } | null
  /**
   * This verdict was written by a build of the engine that is no longer installed. Per
   * verdict rather than per node, so a pane can mark one engine's number old while
   * another's is current.
   */
  stale?: boolean
  updated_at?: string | null
}

/**
 * One picture of a running search — what `correspondence.snapshot` carries, and what a
 * search row arrives with when the worker in this process still holds one.
 *
 * The lines speak the same vocabulary as `stream.snapshot` and `MoveEval.best_lines`: from
 * the SIDE TO MOVE's point of view, so a pane drawing them beside a node's `own` turns them
 * first (`routes/correspondence/format.ts`'s `inNodeFrame`). `seq` rises per search, which
 * is what lets a frame that overtook another one be dropped.
 */
export interface CorrespondenceSnapshot extends Extra {
  search_id: number
  node_id?: number | null
  game_id?: number | null
  engine_id?: number | null
  engine_name?: string | null
  seq: number
  depth?: number | null
  nodes?: number | null
  nps?: number | null
  time_ms?: number | null
  lines: { multipv: number; cp?: number | null; mate?: number | null; pv: string[] }[]
}

/** One engine at work on one node, or parked on it. */
export interface CorrespondenceSearch extends Extra {
  id: number
  node_id: number
  game_id?: number | null
  /** The move into the position, null on the game's first one. In the list of searches only. */
  san?: string | null
  /**
   * Whose move it is there: the snapshot's numbers are from this side's point of view. In the
   * list of searches only; on a tree node the node says it.
   */
  turn?: Color
  engine_id?: number | null
  engine_name?: string | null
  kind: CorrespondenceSearchKind
  status: CorrespondenceSearchStatus
  warm?: boolean
  multipv?: number
  run_id?: number | null
  runner_id?: number | null
  /**
   * For a search on a runner: whether that runner is connected right now. A row that says
   * `running` while this is false is a search waiting for its host to come back — the
   * pane says so rather than "searching". Null on this host's searches.
   */
  host_connected?: boolean | null
  limit_depth?: number | null
  limit_nodes?: number | null
  limit_seconds?: number | null
  root_moves?: string[] | null
  /** This search's own `Threads` and `Hash`; null is the engine's. */
  threads?: number | null
  hash_mb?: number | null
  created_at?: string | null
  started_at?: string | null
  paused_at?: string | null
  finished_at?: string | null
  heartbeat_at?: string | null
  error?: string | null
  stderr?: string | null
  /**
   * The worker's last picture, merged onto the row by the server so a pane opened
   * mid-search draws numbers at once instead of waiting for the next frame. Absent for
   * anything not running on this host, and for every search once its process has ended.
   */
  snapshot?: CorrespondenceSnapshot | null
}

export interface CorrespondenceSearchList {
  /** Newest first. */
  searches: CorrespondenceSearch[]
}

/** What to put on a position, and what — if anything — should end it. */
export interface CorrespondenceSearchCreate {
  node_id: number
  /**
   * `search` is one engine on this position for as long as the owner lets it, in the
   * correspondence pool; `task` is one bounded run through the analysis queue, which takes
   * the deployment's engine, budget and line count and ignores everything below. Absent is
   * `search`, which is what the dialog sends.
   */
  kind?: CorrespondenceSearchKind
  /** Required for a search; for a task, null is the analysis role's engine. */
  engine_id?: number | null
  /** null is the deployment's `correspondence_multipv`. */
  multipv?: number | null
  limit_depth?: number | null
  limit_nodes?: number | null
  limit_seconds?: number | null
  /** UCI `searchmoves`, legal in the node's position; null searches everything. */
  root_moves?: string[] | null
  /** For this search only; null is the engine's own, and a runner's engine takes no other. */
  threads?: number | null
  hash_mb?: number | null
}

/** One engine option a search may set for itself. */
export interface CorrespondenceSearchOption {
  /** The engine's own value. */
  own?: number | null
  /** What the last search on this engine was given; null where it took the engine's own. */
  last?: number | null
  /** The bounds the binary declares. */
  min?: number | null
  max?: number | null
}

/** What a search on one engine may set: null for an option that engine does not have. */
export interface CorrespondenceSearchOptions extends Extra {
  engine_id: number
  /** This machine's CPU count. */
  cores?: number | null
  threads?: CorrespondenceSearchOption | null
  hash_mb?: CorrespondenceSearchOption | null
}

/**
 * How far to expand a node: how many moves each stage keeps, and how many stages.
 *
 * `tasks: false` makes the children and sets no engine on them — "put these moves in the
 * tree" rather than "go and look at them".
 */
export interface CorrespondenceExpand {
  /** 1 to 5; null is the deployment's `correspondence_task_multipv`. */
  width?: number | null
  /** 1 to 3. */
  stages?: number
  tasks?: boolean
  /** The engine every task of the expansion runs on, later stages too; null is the analysis role's. */
  engine_id?: number | null
}

/** What a refresh asks again, for how long, and which engine it asks. */
export interface CorrespondenceRefresh {
  /** Null is the analysis role's engine. */
  engine_id?: number | null
  /** Every position that has not reached this depth gets a task; the server's default is 30. */
  below_depth?: number
  /** How long each task may take; null is the deployment's `correspondence_task_nodes`. */
  seconds?: number | null
}

/**
 * What an expansion or a refresh did. `stale` is a refresh's own number — how many
 * positions under the node were below its depth — and null from an expansion, which was not
 * looking for any.
 */
export interface CorrespondenceExpansion {
  game_id: number
  created: number
  queued: number
  stale?: number | null
  searches: CorrespondenceSearch[]
}

/** One paused search whose process is still here, and what it is holding. */
export interface CorrespondenceParked extends Extra {
  search_id: number
  node_id: number
  engine_id?: number | null
  engine_name?: string | null
  /** The search's own `Hash` in MB, else its engine's. */
  hash_mb?: number | null
}

/** One machine's share of the searching. Only this one, until runners join in. */
export interface CorrespondenceHost extends Extra {
  runner_id?: number | null
  host: string
  slots: number
  in_use?: number
  parked?: number
  /** Always true for this host; a runner's link state. */
  connected?: boolean
}

/**
 * One engine a search can run on; `default` marks the picker's first.
 *
 * `GET /analysis/engines` answers with the same rows for the game's Analyse dialog, so one
 * engine picker serves both. There `search_trouble` is why a *run* queued on it now would
 * be refused (a local binary gone, Maia stranded on another host) — a runner that is not
 * connected is no trouble, because the run waits in the queue for it.
 */
export interface CorrespondenceSearchEngine extends Extra {
  engine_id: number
  name: string
  version?: string | null
  hash_mb?: number | null
  /** The analysis role's engine, which every picker opens on. */
  default?: boolean
  runner_id?: number | null
  /** Where it lives, in the backend's words: `this host` or the runner's name. */
  host?: string
  /** Why a search cannot run on it, or null where one can. A task can run on any. */
  search_trouble?: string | null
}

/** The capacity strip: slots, what is in them, what is parked, and where. */
export interface CorrespondenceStatus extends Extra {
  /** This host's engine slots (`analysis_concurrency`), which searches share with the queue. */
  slots: number
  /** Searches holding one of them here. */
  in_use: number
  queued: number
  paused: number
  /**
   * The bounded half of the mode, counted apart from the slots: a task is an ordinary
   * queue run and may be working on a runner, so it holds nothing here.
   */
  tasks?: { queued: number; running: number } & Extra
  parked: CorrespondenceParked[]
  hosts: CorrespondenceHost[]
  /**
   * Every enabled UCI engine the deployment has, this host's first. The analysis role's
   * carries `default`; the ones a search cannot run on carry `search_trouble`.
   */
  engines: CorrespondenceSearchEngine[]
}

/** What a node create or a node patch answers with: the node alone, no tree around it. */
export interface CorrespondenceNode extends Extra {
  id: number
  game_id: number
  parent_id?: number | null
  uci?: string | null
  san?: string | null
  epd: string
  ply: number
  rank: number
  played: boolean
  conditional: boolean
  /** The lines under this move are folded away on screen. Kept on the node, not the browser. */
  collapsed: boolean
  mark?: CorrespondenceMark | null
  /** `!`, `!?`, `?!`, `?`, `✕` — derived from `mark`, never sent by a client. */
  glyph?: string | null
  /** `""` rather than null. */
  comment: string
  pinned_engine_id?: number | null
  move_number?: number
  created_at?: string
  updated_at?: string
}

/**
 * A bounded run over one node's position, as the tree reads it.
 *
 * At most one per node: two engines on one position is the searches' business, and a queue
 * mark says "something is coming" rather than who is bringing it. `stages` and `width` are
 * what an expansion still owes below this node — they are why a task on a fresh branch can
 * unfold into a dozen positions when it answers.
 */
export interface CorrespondenceTask extends Extra {
  search_id: number
  run_id?: number | null
  status: 'queued' | 'running'
  engine_id?: number | null
  engine_name?: string | null
  stages?: number | null
  width?: number | null
}

/** What the path to a node says about itself: draws, mates and repetitions. */
export interface CorrespondenceNodeFlags extends Extra {
  repetition?: number
  threefold?: boolean
  halfmove_clock?: number
  fifty_move?: boolean
  dead_position?: boolean
  checkmate?: boolean
  stalemate?: boolean
}

/**
 * A node inside the tree: the same node plus what the engines say about it and what hangs
 * under it. `own` and `backed` are in `frame` — the side that played the move into this
 * node — so the two are comparable and the gap between them is the whole point.
 */
export interface CorrespondenceTreeNode extends CorrespondenceNode {
  fen: string
  turn: Color
  frame: Color
  own?: CorrespondenceScore | null
  backed?: CorrespondenceScore | null
  /** Whose verdict `own` is: `pinned_engine_id` when one is set, else the deepest. */
  chosen_engine_id?: number | null
  evals: CorrespondenceEval[]
  searches: CorrespondenceSearch[]
  /** Two engines more than 50 cp apart on this position. */
  disagree: boolean
  /**
   * The verdict this node *shows* — the pinned engine's, else the deepest — is from an
   * engine version that has since been upgraded. False when nothing has evaluated the node:
   * there is no number to be old.
   */
  stale?: boolean
  /** The task waiting on, or running over, this position: the queue mark and the spinner. */
  task?: CorrespondenceTask | null
  flags: CorrespondenceNodeFlags
  /** Notes pinned to this position, the move comment aside. The tree marks the move. */
  notes?: number
  /** In rank order, 0 first; the played child is promoted to rank 0. */
  children: CorrespondenceTreeNode[]
}

/** One correspondence game as the list page and the game header read it. */
export interface CorrespondenceGameSummary extends Extra {
  game_id: number
  white: string
  black: string
  white_rating?: number | null
  black_rating?: number | null
  owner_color?: Color | null
  source: Source
  source_id?: string | null
  event?: string | null
  url?: string | null
  time_control?: string | null
  result: Result
  termination?: string | null
  state: CorrespondenceState
  finished: boolean
  ply_count: number
  move_number: number
  to_move: Color
  your_move: boolean
  moves_uci: string[]
  moves_san: string[]
  last_move_san?: string | null
  /** Always a full FEN — the initial array for a game that started from one. */
  start_fen: string
  /** Typed by the owner off the server's page; never computed. Cleared when they move. */
  reply_due?: string | null
  /** Negative when the reply is late. */
  days_left?: number | null
  last_move_at?: string | null
  created_at: string
  updated_at: string
  /**
   * The verdict on the position the game STANDS IN — the played tip, not the tree root —
   * and in White's frame rather than the tip's, because it is printed on its own with no
   * move beside it to say whose point of view it is.
   */
  root_eval?: CorrespondenceScore | null
  root_backed?: CorrespondenceScore | null
  current_node_id?: number | null
  /** Only on a list row: the queued, running and paused searches — the engine chips. */
  searches?: CorrespondenceSearch[]
}

export interface CorrespondenceGameList {
  games: CorrespondenceGameSummary[]
  /** Always about every game, never about the filtered cut. */
  counts: { ongoing?: number; finished?: number; your_move?: number } & Extra
}

/** One game, its whole tree and every search over it, in one payload. */
export interface CorrespondenceGameDetail {
  game: CorrespondenceGameSummary
  tree: CorrespondenceTreeNode | null
  searches: CorrespondenceSearch[]
}

/** Finishing also queues the ordinary passes; the list is empty when no engine is assigned. */
export interface CorrespondenceGameFinished extends CorrespondenceGameDetail {
  queued_runs: number[]
}

/** What adding a move or a whole line did: how many nodes were new, and where it ends. */
export interface CorrespondenceNodeAdded {
  game_id: number
  created: number
  tip: CorrespondenceNode
}

export interface CorrespondenceGameCreate {
  white: string
  black: string
  owner_color: Color
  event?: string | null
  url?: string | null
  /** Set makes the game `iccf` with this as its `source_id`; absent makes it `manual`. */
  iccf_id?: string | null
  time_control?: string | null
  start_fen?: string | null
  reply_due?: string | null
  white_rating?: number | null
  black_rating?: number | null
}

export interface CorrespondencePgnImport {
  pgn: string
  owner_color: Color
  event?: string | null
  url?: string | null
  iccf_id?: string | null
  reply_due?: string | null
}

/** A field left out is left alone; a field sent as null is cleared. */
export interface CorrespondenceGameUpdate {
  event?: string | null
  url?: string | null
  reply_due?: string | null
}

export interface CorrespondenceFinishRequest {
  /** Never `*`. */
  result: Result
  termination?: string | null
}

/** Exactly one of `uci` and `ucis`: a drag is one move, "send this line" is the list. */
export interface CorrespondenceNodeCreate {
  parent_id: number
  uci?: string
  ucis?: string[]
}

export interface CorrespondenceNodeUpdate {
  comment?: string | null
  mark?: CorrespondenceMark | null
  pinned_engine_id?: number | null
  conditional?: boolean | null
  /** Fold the lines under this move away, or unfold them. Works on a finished game too. */
  collapsed?: boolean | null
  /** Renumber the sibling set so this node is rank 0. */
  promote?: boolean
}

// --- meta -----------------------------------------------------------------

export interface Health {
  status: string
}
