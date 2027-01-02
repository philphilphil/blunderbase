/**
 * The `/events` frames, as `backend/api/routes/events.py` sends them: one service event
 * per frame, flat, with the `event` key naming it.
 */
import type {
  CorrespondenceSearchKind,
  CorrespondenceSearchStatus,
  JobStatus,
  LineResponse,
  LiveState,
  NoteSource,
  RunStatus,
  RunnerTransport,
  Source,
  StreamEndReason,
  StreamLine,
  StreamSurface,
} from '@/lib/api/types'

export const EVENT_NAMES = [
  'ping',
  'import.started',
  'import.waiting',
  'import.game',
  'import.finished',
  'analysis.queued',
  'analysis.running',
  'analysis.progress',
  'analysis.done',
  'analysis.failed',
  'analysis.cancelled',
  'analysis.backfill',
  'analysis.paused',
  'note.created',
  'note.updated',
  'note.deleted',
  'line.created',
  'line.deleted',
  'live.updated',
  'stream.started',
  'stream.snapshot',
  'stream.ended',
  'maia.updated',
  'runner.connected',
  'runner.disconnected',
  'runner.updated',
  'correspondence.updated',
  'correspondence.search',
  'correspondence.snapshot',
  'lichess.connection',
  'collections.changed',
  'saved_filters.changed',
  'repertoire.changed',
] as const

export type EventName = (typeof EVENT_NAMES)[number]

export interface PingEvent {
  event: 'ping'
}

interface ImportBase {
  job_id: number | null
  source: Source
}

export interface ImportStartedEvent extends ImportBase {
  event: 'import.started'
  at: string
}

export interface ImportWaitingEvent extends ImportBase {
  event: 'import.waiting'
  /** How long the source asked the sync to hold off; 0 once the wait is over. */
  seconds: number
  at: string
}

export interface ImportGameEvent extends ImportBase {
  event: 'import.game'
  ref: string
  status: string
  game_id: number | null
  error: string | null
  seen: number
  imported: number
  skipped: number
  /** Games not stored because the owner had deleted them; see `DeletedGame`. */
  blocked: number
  failed: number
}

export interface ImportFinishedEvent extends ImportBase {
  event: 'import.finished'
  status: JobStatus
  seen: number
  imported: number
  skipped: number
  blocked: number
  failed: number
  message: string | null
  at: string
}

export type ImportEvent =
  | ImportStartedEvent
  | ImportWaitingEvent
  | ImportGameEvent
  | ImportFinishedEvent

interface AnalysisBase {
  run_id: number
  game_id: number | null
  status: RunStatus
  engine_id?: number | null
  /**
   * What the run stops each move at, and whether somebody is waiting on it — the facts a
   * run badge is drawn from — so a client can label a run it has only heard about without
   * fetching the row. One of the three limits on a requested run, `nodes` on an import pass.
   */
  nodes?: number | null
  depth?: number | null
  seconds?: number | null
  multipv?: number
  requested?: boolean
  /**
   * A Maia fill: the run asks the human-move model about levels the game is missing and
   * searches nothing. Fills carry the import pass's node budget, so a reader that goes by
   * the limits alone shows one as a pass over the game.
   */
  maia_only?: boolean
  at?: string
}

export interface AnalysisRunEvent extends AnalysisBase {
  event:
    | 'analysis.queued'
    | 'analysis.running'
    | 'analysis.done'
    | 'analysis.failed'
    | 'analysis.cancelled'
  fen?: string | null
  priority?: number
  attempts?: number
  evals?: number
  error?: string
  stderr?: string | null
  will_retry?: boolean
}

export interface AnalysisProgressEvent extends AnalysisBase {
  event: 'analysis.progress'
  done: number
  total: number
}

/**
 * One frame per bulk operation, not per game: a backfill over ten thousand games says
 * this once. It carries no run, so it is not an `AnalysisBase` — `outstanding` is every
 * queued-plus-running import pass, which is what a client watching the pass reads.
 */
export interface AnalysisBackfillEvent {
  event: 'analysis.backfill'
  queued: number
  outstanding: number
  /** True for a Maia fill, whose runs queue like import passes but search nothing. */
  maia_only?: boolean
}

/**
 * The queue stopped or started again. Not a backfill frame: nothing was queued and nothing
 * was dropped, so `queued` and `running` are the depth as it already stood — they ride
 * along so a widget hears the whole of the queue's state at once.
 */
export interface AnalysisPausedEvent {
  event: 'analysis.paused'
  paused: boolean
  queued: number
  running: number
}

export type AnalysisEvent =
  | AnalysisRunEvent
  | AnalysisProgressEvent
  | AnalysisBackfillEvent
  | AnalysisPausedEvent

/**
 * A note written or rewritten — the whole note payload, flat, with `note_id` for its id.
 * The coach over MCP writes these, and so does another tab.
 */
export interface NoteWrittenEvent {
  event: 'note.created' | 'note.updated'
  note_id: number
  text: string
  tags: string[]
  game_id: number | null
  position_id: number | null
  line_id?: number | null
  /** A half-move count: 0 is the start, `n` the position after `n` half-moves. */
  ply?: number | null
  source?: NoteSource
  fen?: string | null
  line?: LineResponse | null
  created_at: string
  updated_at: string
}

/** A note forgotten. Only the anchors, because the note itself is gone. */
export interface NoteDeletedEvent {
  event: 'note.deleted'
  note_id: number
  game_id: number | null
  line_id: number | null
}

export type NoteEvent = NoteWrittenEvent | NoteDeletedEvent

/** A variation pinned — the whole line payload, flat, with `line_id` for its id. */
export interface LineCreatedEvent {
  event: 'line.created'
  line_id: number
  game_id: number
  base_ply: number
  moves: string[]
  sans: string[]
  created_at: string
  updated_at: string
}

/** A variation unpinned. Notes about it survive with their `line_id` cleared. */
export interface LineDeletedEvent {
  event: 'line.deleted'
  line_id: number
  game_id: number
}

export type LineEvent = LineCreatedEvent | LineDeletedEvent

export type LiveUpdatedEvent = { event: 'live.updated' } & LiveState

/**
 * A collection made, changed or deleted, or games put in or taken out — by hand, by an
 * MCP client, or by a rule while an import stored them. `collection_id` is null when the
 * change was about more than one (an import matching several rules).
 *
 * `membership` is whether games moved in or out: false for a change to the collection
 * alone (made empty, renamed, recoloured, a rule edited but not applied), which moves
 * nothing but the collections themselves. Optional because a server from before the key
 * existed sends none, and that frame is read as a membership change — the safe answer.
 */
export interface CollectionsChangedEvent {
  event: 'collections.changed'
  collection_id: number | null
  membership?: boolean
}

/** A filter saved or forgotten, in any tab. The list is short, so the frame only says so. */
export interface SavedFiltersChangedEvent {
  event: 'saved_filters.changed'
}

/** A repertoire written to, in any tab or by the assistant. A tree is read whole anyway. */
export interface RepertoireChangedEvent {
  event: 'repertoire.changed'
}

/**
 * The Lichess connection changed. With `stream`, it is only the live import reporting its
 * own state; with `sync`, Lichess was taken back into syncing (true) or left out of it
 * (false); with neither, somebody connected or disconnected.
 */
export interface LichessConnectionEvent {
  event: 'lichess.connection'
  stream?: 'off' | 'connecting' | 'live' | 'rejected'
  sync?: boolean
}

/**
 * ~2 per second per open board. Delivery is lossy and may reorder (`CLIENT_BACKLOG = 256`,
 * oldest dropped): `seq` is monotonic per session and is what lets a consumer drop a stale
 * frame. `fen`/`multipv` are the session's, so a frame for a position the board has
 * already left can be recognised and dropped.
 */
export interface StreamSnapshotEvent {
  event: 'stream.snapshot'
  session_id: string
  seq: number
  engine_id: number
  engine: string
  runner_id: number | null
  fen: string
  multipv: number
  depth: number | null
  nodes: number | null
  nps: number | null
  time_ms: number | null
  lines: StreamLine[]
  at: string
}

export interface StreamStartedEvent {
  event: 'stream.started'
  session_id: string
  surface: StreamSurface
  engine_id: number
  engine: string
  runner_id: number | null
  runner: string | null
  fen: string
  multipv: number
  at: string
}

/** NOTE: carries no `surface` — match on `session_id` alone. */
export interface StreamEndedEvent {
  event: 'stream.ended'
  session_id: string
  reason: StreamEndReason
  error: string | null
  engine_id: number
  runner_id: number | null
  at: string
}

export type StreamEvent = StreamStartedEvent | StreamSnapshotEvent | StreamEndedEvent

/** The built-in Maia's download is over, whichever way it ended. */
export interface MaiaUpdatedEvent {
  event: 'maia.updated'
  at: string
}

export interface RunnerConnectedEvent {
  event: 'runner.connected'
  runner_id: number
  name: string
  slots: number
  version: string | null
  transport: RunnerTransport
  /** Advertised engine names. */
  engines: string[]
  at: string
}

export interface RunnerDisconnectedEvent {
  event: 'runner.disconnected'
  runner_id: number
  name: string
  reason: 'socket_closed' | 'timeout' | 'revoked' | 'replaced' | 'shutdown'
  at: string
}

/** A state change only — never a heartbeat, never a snapshot. */
export interface RunnerUpdatedEvent {
  event: 'runner.updated'
  runner_id: number
  name: string
  slots: number
  connected: boolean
  busy: number
  streams: number
  free_slots: number
  at: string
}

export type RunnerEvent = RunnerConnectedEvent | RunnerDisconnectedEvent | RunnerUpdatedEvent

/**
 * Something about one correspondence game changed — a move, an edit, a node, a deadline.
 *
 * One event for all of them, on purpose: the tree, the move list and the deadlines are one
 * document, so the page refetches `GET /correspondence/games/{id}` (and the list) rather
 * than trying to apply nine different kinds of patch to a tree it holds.
 *
 * `scope` says how wide that refetch has to be. `game` means the `Game` row itself moved —
 * a move played, a game created or finished — so the library and the explorer are behind
 * too. `tree` is a node, an eval or a task, and touches nothing outside correspondence:
 * an overnight expansion lands one of those per absorbed task, and each of them dragging
 * the games table and the explorer along is the refetch storm this field prevents. Absent
 * on a frame from an older server, which is read as `game`.
 */
export interface CorrespondenceUpdatedEvent {
  event: 'correspondence.updated'
  game_id: number
  scope?: 'game' | 'tree'
}

/**
 * One search changed state — queued, running, paused, done, stopped or failed. One frame
 * per transition, so it is both the "refetch the correspondence keys" signal and the
 * "your search finished" toast; `warm` flips in a frame of its own a moment after a pause,
 * when the worker has actually parked the process.
 */
export interface CorrespondenceSearchEvent {
  event: 'correspondence.search'
  search_id: number
  node_id: number
  game_id: number | null
  engine_id: number | null
  /**
   * Which of the two engine modes moved. A task's transitions arrive on this same event —
   * `queued` when it is written, `running` when a worker claims its run, then `done`,
   * `failed` or `stopped` — and a reader that cannot tell them apart would announce a
   * dozen finished tasks from one expansion as a dozen finished searches.
   */
  kind?: CorrespondenceSearchKind
  status: CorrespondenceSearchStatus
  warm: boolean
}

/**
 * ~2 per second per running search. Written into the query cache by `search_id` and never
 * refetched on — a tree of two hundred nodes refetched twice a second for three days is
 * exactly what this event exists to avoid. `seq` rises per search, so a frame that arrived
 * after a newer one is discardable.
 */
export interface CorrespondenceSnapshotEvent {
  event: 'correspondence.snapshot'
  search_id: number
  node_id: number | null
  game_id: number | null
  engine_id: number | null
  engine_name: string | null
  seq: number
  depth: number | null
  nodes: number | null
  nps: number | null
  time_ms: number | null
  lines: StreamLine[]
}

export type BlunderbaseEvent =
  | PingEvent
  | ImportEvent
  | AnalysisEvent
  | NoteEvent
  | LineEvent
  | LiveUpdatedEvent
  | LichessConnectionEvent
  | StreamEvent
  | RunnerEvent
  | CorrespondenceUpdatedEvent
  | CorrespondenceSearchEvent
  | CorrespondenceSnapshotEvent
  | CollectionsChangedEvent
  | SavedFiltersChangedEvent
  | RepertoireChangedEvent

/** A frame carrying an event name we do not model yet. */
export interface UnknownEvent {
  event: string
  [key: string]: unknown
}

export type AnyEvent = BlunderbaseEvent | UnknownEvent

/** Parse one socket frame. Returns null for anything that is not a shaped event. */
export function parseEvent(raw: string): AnyEvent | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const event = (parsed as { event?: unknown }).event
  if (typeof event !== 'string') return null
  return parsed as AnyEvent
}
