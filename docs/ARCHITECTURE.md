# Architecture

Decisions made in phase 1 that everything later has to live with. The visual design lives
in `docs/design/`; this file is only about the shape of the code.

This document describes the current application architecture. The target hosting,
synchronization, and data-ownership model is defined in
[distribution.md](distribution.md).

## One service layer, three consumers

```
backend/
  adapters/   # network- and process-facing: lichess, chesscom, fics, pgn_import, engines
  db/         # models, engine/session factory, Alembic wiring
  services/   # ALL business logic
  workers/    # background analysis queue
  api/        # FastAPI — thin HTTP wrappers over services
  mcp/        # MCP server — thin tool wrappers over the SAME services
  cli.py
```

**Invariant: `api/` and `mcp/` never touch the database.** Neither imports
`backend.db.models`, writes a query, or opens a Session of its own for business purposes —
they call `backend.services`, which is the only place a "blunder", a "recent game" or a
stat is defined. That is what stops the coach and the web UI from disagreeing.

The mirror of that rule points the other way: nothing in `backend/services/` imports
FastAPI or the MCP SDK, and every service function takes an explicit `Session` as its
first argument rather than reaching for a global. A service is callable from a request
handler, an MCP tool, a worker task and a test with equal ease.

`backend/adapters/` knows nothing about the database at all. An adapter fetches, parses or
drives a subprocess and hands plain data back to a service.

## Sync SQLAlchemy, not async

The database layer is synchronous: `Session`, `sessionmaker`, `create_engine`. The
analysis workers are asyncio tasks, and they do database work on one dedicated worker
thread rather than through an async Session. Engine calls still use the event loop's
general thread executor and remain parallel up to `analysis_concurrency`.

Why:

- The expensive thing in an analysis run is the engine subprocess, not the database. A run
  buffers its `MoveEval` rows in memory and commits them once at the end, so the write
  lock is held for milliseconds. SQLite has one writer, so several queue DB threads add
  waiting connections rather than throughput; one thread dispatches every local claim,
  heartbeat and completion while the engines work in parallel.
- SQLite's asyncio support is a thread pool underneath in any case, so an async Session
  would be the same threads with more machinery.
- The predecessor ran this exact pattern in production against the same workload, and
  Alembic, the FastAPI dependency style and the test fixtures are all simpler for it.

Practical consequence: a `Session` belongs to one thread. `backend.db.session` pools with
the default `QueuePool`, so every Session gets its own connection; never share one across
threads, and never hold one open across an `await`. A local analysis run opens separate,
short Sessions to claim, prepare and finish; it holds no connection while an engine thinks.

## One SQLite file

SQLite in WAL mode is the store, and the only one: the file at `BLUNDERBASE_DB_PATH` is
what the app, the CLI and Alembic all open. A personal archive is a single-writer workload
with one reader who is the same person, which is the shape SQLite is best at, and "back up
the `/data` volume" is the whole backup story. The rules that follow from it:

- Access through SQLAlchemy only — no hand-written SQL, no `INSERT OR REPLACE`.
- Enums are plain `VARCHAR` columns validated in Python (`backend.db.types.EnumString`
  over the `StrEnum`s in `backend.db.enums`). SQLite has no enum type, and a `CHECK`
  constraint would be one more thing every batch migration has to recreate.
- Timestamps are stored as naive UTC through `backend.db.types.UtcDateTime` and read back
  as aware UTC. SQLite carries no zone, so the conversion is done in Python.
- Parsed move lists, clock times, multi-PV lines, note tags and per-game import errors are
  `sqlalchemy.JSON` columns.
- Maia policies are dicts in Python and packed bytes in the file (`backend.db.maia_policy`,
  the only module that knows the bytes). As JSON they were more than half of a library.
  Raw SQL cannot look inside one: read the column through the model.
- Migrations run with `render_as_batch=True`, because SQLite has no `ALTER` worth the name
  and a change to a column is a table copy.

### Demo data is another deployment

`blunderbase demo create` writes a separate SQLite file rather than adding demo rows and a
filter to the personal library. This preserves the one-file invariant: each running process
still has one database, every existing service remains unaware of demo data, and fake ratings
cannot leak into real stats. The command reads analyzed standard games from the source and
retains only chess facts (moves and evaluations). It rebuilds PGNs and replaces identities,
ratings, dates, source IDs, accounts and notes, and drops engine configuration entirely.

**The seed holds no engine, and every game in it is already analyzed.** Those two facts are
one invariant: nothing a visitor does can make the machine serving the demo start a search.
The evaluations are copied in and the runs that carry them name no engine row, so the
Engines page has nothing to show and no role is assigned for a run to claim. In demo mode
the browser does not fall back to the server either — the analysis board, the import pass and the Analyse dialog run
on Stockfish in the visitor's own tab (`web/src/lib/demo/`), and what it computes stays
there. Both server guards stay in place regardless: `analyze_position` and the stream broker
refuse a local engine under `settings.demo`, because a seed that predates this is a file the
owner may still have on disk.

Read-only behavior and the open door do not belong in the seed generator; they are a runtime
mode (`BLUNDERBASE_RUNTIME_MODE=demo`) and live at the two seams a request passes on its way
in — the auth guard lets everyone through, and `api/readonly.py` beside it refuses every
write. A locally served seed without that mode therefore behaves like a normal deployment,
password and all — server engines and runners included; with it, the same file is what
demo.blunderbase.org serves.

WAL, `foreign_keys=ON` and a busy timeout are set by a `connect` event installed in
`backend.db.session.create_db_engine`. They are per-connection pragmas, so they have to be
set on every connection the pool opens; the listener is bound to the engine instance
rather than to the `Engine` class, so it reaches that engine's connections and no others.

## Source-adapter registration

`backend.services.import_service.SOURCES` maps a source name to the dotted
`module:attribute` path of its adapter's entry point:

```python
SOURCES = {
    "lichess": "backend.adapters.lichess:run",
    "chesscom": "backend.adapters.chesscom:run",
    "fics": "backend.adapters.fics:run",
    "pgn": "backend.adapters.pgn_import:run",
}
```

`get_adapter(source)` imports the module on first use and returns the callable;
`register_source(name, target)` adds or replaces an entry (that is how `manual` arrives
with the UI). Registration is by path rather than by import so that

- an adapter that is still a stub raises `SourceNotImplementedError` when it is *called*,
  not at start-up, which is what lets the CLI and the tests exist before the importers do;
- adding a source is one dict entry, not an edit to an import list that every parallel
  branch would conflict on;
- nothing at module scope in `import_service` pulls `httpx` or `chess` into a process that
  only wanted to serve `/health`.

Every adapter implements the `ImportAdapter` protocol —
`(session, job, **options) -> ImportResult` — and reports per-game failures in
`ImportResult.errors` instead of raising. A bad game never aborts a sync.

## The import pipeline

`run_import(session, source, *, progress=None, **options)` opens the `ImportJob`, calls
the adapter under it and folds the result back into the row. An adapter-level error is
recorded as a failed job and *not* re-raised: the row is the record of what happened, and
raising would roll it back.

An adapter's only job is to turn what it fetched into `ParsedGame`s — plain data, no
database — and to hand the stream to `ingest_games`, which does everything else:

```python
def run(session, job, *, path=None, max_games=None, progress=None, **options):
    return ingest_games(session, job, parse_stream(...), progress=progress)
```

What a game it could not parse becomes is an `ImportFailure(ref, error)` yielded in the
stream's place, so one broken game costs exactly that game. `ingest_games` then, per game:

- **Dedups.** `(source, source_id)` where the source has an ID, and a `dedup_hash` —
  sha256 over both player names, the calendar day and the UCI move list — for the routes
  that carry no ID. The hash is what catches the same game arriving twice by two routes,
  so it is stored on every game: a PGN export of an already-synced Lichess game keeps its
  moves, its date and its players while its source and its source ID both change. It is
  only ever *matched* against games the incoming source has not named differently, because
  two IDs from one source are two games however identical they look — a rematch of a short
  trap line shares every scrap of the hash's material.
- **Extracts positions.** The move list is replayed and every position reached becomes a
  `Position` keyed by its normalised FEN — `board.epd()`: placement, side to move,
  castling rights, a legal en-passant square, and deliberately no move counters — plus one
  `GamePosition(game, ply, position)` row, `ply_count + 1` of them, the last with no move.
  New positions are inserted in one batch and existing ones are looked up, so a position
  is one row however many games reach it.
- **Resolves the owner.** `AccountIndex` matches player names against `accounts`. A source
  that names a platform matches on that platform only; a PGN or a manual game has no
  platform and matches on the username alone. No match means `owner_color` stays NULL.
  An account is a first-class row rather than a side effect of a sync — `blunderbase
  accounts add` and `POST /accounts` write one — and both of those, like the sync itself,
  then run `reconcile_games`: the same match re-applied to the games already stored, which
  is what repairs a library imported before any account named its owner. The repair only
  ever fills in an empty column, so it is idempotent and never revises a decided game.
- **Enqueues the analysis pass.** A `queued` `AnalysisRun` per imported game at
  `IMPORT_PRIORITY`, against the engine the owner assigned to the analysis role, with
  `analysis_nodes` and `analysis_multipv` copied onto the row. Nothing falls back, and no
  engine means no run — an import must never fail because no engine is assigned.

Each game is its own transaction, so a sync that dies half-way keeps what it got, and the
job's counters and error list are rewritten after every game.

`progress` is an optional `Callable[[dict], None]`; `run_import` passes it to the adapter,
which forwards it to `ingest_games`. Four event shapes, which the `/events` WebSocket
will forward as they are:

| `event` | when | fields beyond `event`, `job_id`, `source` |
|---|---|---|
| `import.started` | job opened | `at` |
| `import.waiting` | the source asked for a pause, and again when it is over | `seconds` (0 when over), `at` |
| `import.game` | per game | `ref`, `status` (`imported`/`skipped`/`failed`), `game_id`, `error`, `seen`, `imported`, `skipped`, `failed` |
| `import.finished` | job closed | `status` (`done`/`failed`), `seen`, `imported`, `skipped`, `failed`, `message`, `at` |

A subscriber that raises is ignored: it must never be able to abort a sync.

## Analysis queue

The queue is the `analysis_runs` table, not a broker: a run survives a restart because it
is a row. Workers claim the highest `priority` queued row (`REQUESTED_PRIORITY` = 10 beats
`IMPORT_PRIORITY` = 0, so a run someone asked for and is waiting on jumps the FIFO) with one conditional `UPDATE …
RETURNING`, mark it `running`, and on completion write every `MoveEval` and the terminal
status in one commit. The claim index matches that mixed order — priority descending,
then creation and id ascending — so a library backfill is an index walk rather than one
temporary sort per game.

All local queue database transitions pass through one dedicated thread. This does not cap
engine concurrency: N workers can still have N engines searching, but only one of their
short SQLite transactions can hold a pooled connection. Pool checkout exhaustion and
SQLite busy/locked errors are retried with backoff around the same transition, retaining
the buffered result and attempt; they are infrastructure pressure, not engine failures.
A crash writes `failed` with the engine's stderr and buys one retry (`attempts` <
`MAX_ATTEMPTS`). Re-analysis is always a new run; old runs are never overwritten.

## The query side

`games`, `explorer`, `stats` and `notes` are read-mostly and share four decisions.

**"You" is `Game.owner_color`, and a ply's parity is who moved.** Ply `p` is White's
move when `p + Game.ply_offset` is even, so an owner move is
`owner_color == white AND (ply + ply_offset) % 2 = 0` (or the mirror);
`games.owner_move_condition()` is that clause and every blunder count in `stats` uses it.
A game whose owner is unknown contributes every ply, because there is no "you" to filter
by. `ply_offset` is `games.ply_offset(start_fen)`, written when the game is stored: zero
for standard and 960, odd for a game set up with Black to move, and it also shifts move
numbers for a game that starts past move 1. The FEN in the PGN is the source; the column
is the copy SQL can read per row. Python paths that already hold the game number from it
too (`_move_row`, `build_card`, note labels, worst moments, the explorer's occurrences).

**One filter vocabulary.** `games.GameFilters` is the only place a search predicate is
spelled, and `games.game_conditions(filters)` turns it into WHERE clauses that drop into a
`select(Game)`, a `count`, or a stats join without changing the row count (every one is a
column comparison or a correlated EXISTS). `get_stats` therefore takes the same filter
object the games table is already showing. Outcomes are owner-relative — `outcome="win"`
matches a `0-1` game the owner had Black in.

**Which run answers.** One key, `games.run_rank` = `(priority > 0, id)`, and the later run
by it wins. A run somebody asked for outranks every import pass whatever their ages — a
person chose its engine and its limit, and a backfill queued afterwards must not quietly
replace that — and among equals the newer one wins. Legacy deep rows carry priority 10, so
a library analysed under the old tiers ranks as it always did. `games.get_game_detail`
merges *all* of a game's done runs in that order per ply, so a requested look at one window
shows there and the import pass everywhere else, and a Maia run adds a policy without
erasing an eval. `stats.primary_runs()` deliberately does not merge: an aggregation reads
exactly one run per game — the last done, full-game, UCI run by the same key, folded into
one integer because SQL has no tuple max — because a dimension half from one search and half
from another is not a number. `explorer` breaks its occurrence ties by the same key. The
budgets behind those primary runs do differ between games now (a d24 run on one, the import
budget on the next); that is the price of letting a person's deeper look count, and the
node budget is still what the bulk of a library is read from.

**Aggregation in Python, filtering in SQL.** Phase (needs the board), piece moved (needs
the SAN), time trouble (needs the game's clock list) and time of day (needs the viewer's
zone) are not things SQL can work out. The queries fetch narrow tuples under SQL filters;
the bucketing happens in Python. What kind of mistake a mistake was is the same again: the
rule (`services/error_kinds.py`) is a pure function of a board, the engine's lines on that
ply and the next, and a few numbers, so nothing about a run or an eval row knows a kind
exists and changing the rule never means analysing again. `stats._kinds_of` fetches those
lines for the owner's mistakes and blunders only, in chunks, and both the fold and the scan
go through it. Same reason `notes` matches tags after the read:
`notes.tags` is a plain JSON column, and searching inside one is a scan either way.

**What a game says about itself is written down when it changes.** Two columns' worth: a
game's `card` (its eval curve and worst moments, folded out of every finished run) and its
`stat_summary` plus the four scalars beside it (its contribution to every aggregation,
folded out of the one primary run). Both are rewritten inside `analysis.complete_run`'s
commit — the only moment either can change — so nothing can read a fold that describes
evals it cannot see, or miss one it can. Without them a page of fifty games is a hundred
queries and a dimension is a walk over every analysed ply in the library: 194k rows for one
answer at nine thousand games, several of them at a hundred thousand. With them a dimension
sums one row per game and the worst-moments ranking is an index walk over
`games.stat_worst_win_loss`. Narrowed to one kind, the ranking reads the summary's
`worst_by_kind` with `json_extract` instead: the worst blunder of each kind, kept apart from
the capped `worst` list so that a game's mildest kind is not trimmed out of it.

A change to what a fold holds, or to the kind rule, needs a migration that clears the stat
columns (0039 is one): a fold names its run and not the code that wrote it, so the sweep
below only finds the ones that are missing or describe another run.

Neither is a source of truth, and that is what keeps them safe. A missing card is computed
on the way out; the summaries are read only while `stats._summaries_ready()` — no game with
a primary run is missing one or describing an older one — and the scan is what answers
until then, so a library upgraded from before the columns existed is slow rather than
wrong. `stats.rebuild_stat_summaries` is the sweep that ends that, a committed chunk at a
time: the server runs it in the background at boot, and `blunderbase db rebuild-stats` runs
it by hand. A question the folds do not hold — time trouble at bands of the caller's own,
worst moments of some other classification — takes the scan whatever the state of the
library.

Two conventions worth knowing: a `limit` of 0 means "no limit" throughout, and payload
builders drop `None` keys, because a chat model pays for every one of them.

The explorer is a `GamePosition` index walk, never a PGN scan. A tree is one query over
the position's join rows; the "where do I leave book" walk follows the most-played
continuation one position at a time, and it is *positional* — every game that has ever
stood in a position counts at that node, whether or not it was following the line at the
previous one, which is what a book means everywhere else and what makes a transposition
count. Book means the owner's own book — a reference database is never folded into it — so
the walk stops at the first move they have played in only one game.

The **reference explorer** is the other database, and it is deliberately a different one.
`services/reference.py` is a proxy over Lichess's opening explorer — the masters archive
and the rated pools — through `adapters/reference.py`, and a lookup writes nothing: no
game is imported, no `positions` row is created, no counter moves. That is the whole
separation issue #3 asked for, and it is why it is its own service and its own router
rather than a `source=` parameter on `/explorer`: a client that mixes reference numbers into
the owner's has to do it on purpose. The one door is `import_game`, which stores a model
game through the ordinary PGN path (`import_service.import_one`) with `Game.is_owner_game`
off. That flag is what keeps the wall: `GameFilters.mine` defaults to the owner's games, so
every statistic, the games list and the coach's searches leave such a game out without
being told, `owner_move_condition` contributes none of its plies, and the explorer's
per-colour book never sees it because it has no owner colour. It is still a game — analysed
on arrival, opened at `/games/:id`, annotated — which is the point of letting it in. What
the service does keep for lookups is a bounded TTL cache in the process
(a dict behind a lock, masters for a day, the rated pools for six hours, a fetched game for
a week), because a board stepped through an opening asks a dozen positions in a row and
Blunderbase is a guest on that API. The explorer endpoints no longer answer anonymous
requests, so every call to them carries the owner's personal Lichess token, stored as the
`lichess_token` setting row and read where it is used — the exception is a lichess model
game, which comes from the public export and is fetched without one. Without a token the
service raises rather than answering an empty tree, which is a state the page can explain
and a shrug is not.

The separation is about what the reference sources contribute, not about where the owner is
standing when they write something down. A note is still theirs, so `PositionNotes` stays on
screen while a reference line is walked, and saving one resolves its FEN through `notes` in
the usual way — which creates a bare `positions` row if no game of theirs ever reached it.
That row is an anchor for a note and nothing else: the explorer's counts come through
`game_positions`, which such a row has none of, so it moves no number the owner reads.

Which is why a note payload carries its own provenance. A note pinned to a position appears
at that position wherever it turns up — the game, the explorer, the repertoire — so the
payload says where it was written (`move`, plus the `game` brief with `is_owner_game` on it,
which is how a note made on a model game is told apart from one made on the owner's own) and
how far the position reaches (`position_games`, `position_reference_games`). The reach is
counted the way the explorer counts, over games with an `owner_color`, so the number a note
shows and the tree the link opens are the same set of games. It is one grouped query per
page of notes (`notes.note_payloads`), never one per note: a list endpoint that fanned out
per row is the shape that took the server down once already.

The explorer has its own written-down fold, for the same reason the games do, and one
extra: a position is shared by every game that reached it, so the numbers change when
*any* of them does. `position_moves` is one row per (position, owner colour, move) holding
exactly the counters the tree accumulates, and `position_totals` is the position's own row
— not the sum of the moves', because a game that visits a position twice and plays two
different moves is counted once by the totals and under both moves. Only the hot positions
get rows (`explorer.BOOK_MIN_OCCURRENCES`): on a real library 452k of 463k positions are
reached by exactly one game and fold live in microseconds, while a thousand-odd carry the
whole cost. `positions.book_state` says which side of that cut a position is on and is the
sweep's work queue — every writer that can change a fold (an import, a finished run, a
reconciliation, a delete) marks the positions it touched dirty inside its own transaction,
and `explorer.rebuild_position_books` settles them a committed chunk at a time, in the
background at boot and by hand as `blunderbase db rebuild-book`. A position the sweep has
not reached folds live, so an un-swept library is slow rather than wrong.

The **repertoires** are the one thing on this side of the codebase that describe games
nobody has played, and they join to nothing in the library on purpose: a plan in
`positions` would make the explorer's counts lie about what the owner has actually done.
`repertoire_moves` is one self-referential table holding exactly two trees, keyed by the
colour the *owner* plays; a node's `parent_id` is the move it answers and a NULL parent is
a first move from the standard start position, so there is no root row — the start position
is not a choice. The moves of a position are ordered by `rank` and rank 0 is the main line,
which makes promoting a move a renumbering of the others rather than a flag two moves could
both carry. Every node also stores the normalised EPD *after* its move, through the explorer's
own `normalize_fen`, and that is what makes the tree transposition-aware:
`repertoire.subtrees_at` answers "what does my repertoire say here" for a position reached
any way at all, without walking a path to it. Adding a line replays it from `chess.Board()`
end to end before writing anything — the replay is both the validation and where the SAN
comes from — and reuses the moves already stored for a position, whichever branch holds
them: re-adding a line creates nothing, and a line that transposes ends where the prepared
one takes over. So a write is about the position too. Ranks count across the branches that
reach it, a deleted move goes from all of them, and what came after it is hung onto a branch
that still gets there, if there is one, before the subtree is deleted in Python rather than
by a cascade. The web page reads the tree the same way (`routes/repertoire/tree.ts`).
The tree is read in one SELECT and assembled in memory; a repertoire is hundreds of rows,
and the caller wants all of it. The page and the assistant both write it, by move id, so every
write emits `repertoire.changed` and an id is never reused (AUTOINCREMENT): a page a moment
behind gets a 404 rather than deleting the move that was added next.

**Collections** are a filter dimension and nothing more. `collections` holds the name, a
palette key and an optional `rule`; `game_collections` is the membership, keyed by the pair,
with `added_by` saying whether a hand or the rule put the game there. Nothing hides a game:
`GameFilters.collection` is one more condition in `game_conditions` (an uncorrelated `IN`
over the members), so the games list, Stats, search and the explorer's scope all narrow by
a collection without knowing what one is. A rule is a subset of the same vocabulary
(`collections.RULE_KEYS`) turned into `GameFilters(mine=True, …)`;
`import_service.ingest_game` — the one function every route in stores through — matches a
new game against every rule inside the game's own transaction — the rules read once per
stream (`collections.RuleBook`, read again only when a write in the process changed one)
and asked in one query per game, a column per rule. The import announces
`collections.changed` once, after its last commit (`announce_collections`: once per sync
stream or per single game, never per game of a stream), and `accounts.reconcile_games` asks
the rules again about games whose side it has just learned, as `correspondence.play_move` and
`undo_move` do for a game whose moves have just changed its opening (`follow_opening`: a game
joins when a rule matches and leaves when it stops) — only the rules that cover the game:
those that stood, in their current form, when it was imported (`Collection.rule_set_at`), and
those the owner has run over the library (`Collection.rule_reaches_back`), so a rule written
later never reaches an old game on its own. A game taken out by hand is written down
(`collection_removals`), so neither of the two brings it back. The frame carries `membership`: whether
games moved. Only a membership change drops Stats answers, and only the ones whose key names
a collection (`stats.forget_collection_payloads`; every other key keeps serving, because a
collection hides no game); a scoped computation already running publishes nothing
(`stats._COLLECTION_GENERATION`), so a collection's Stats is never answered from its old
membership. The tab that made a write refreshes once and drops the socket's echo of it
(`web/src/lib/events/ownWrites.ts`), so the echo cannot cancel those refetches; the echo is
known by its `collection_id` and `membership`, not by the query keys it names. Rules never
re-run over the library on their own; `apply_rule` is the explicit catch-up, and the one way
a rule brings back a game taken out by hand. A page of games reads its memberships in one query
(`collections.collections_of`), never one per row.

**Saved filters** (`services/saved_filters.py`) are a name and a set of the library's filters
in the page's own spelling (`FILTER_KEYS`, which mirrors `LibraryFilters` in
`web/src/routes/games/filters.ts` — a filter added there is added here). They are stored in
one normal form, so `filters` is unique in the table and saving a cut twice answers with the
row it has. That makes the one-time hand-over from a browser's `localStorage`
(`web/src/routes/games/savedFilterHandover.ts`) safe to repeat. "Losses as black" and
"Blunders" are written by migration 0044 and are rows like any other.

## Testing

`tests/conftest.py` gives every later test the same two starting points: `session`, an
in-memory SQLite database built from the models with a `StaticPool` (so one connection is
shared across Sessions and threads and the database survives), and `settings`, a
`tmp_path` file database for anything that needs real Alembic migrations. Engine adapters
are tested against scripted fake UCI processes; tests that need a real Stockfish or Maia
binary carry the `engine` marker and are excluded from the default run.

`tests/fake_uci.py` is that fake: a real subprocess speaking real UCI over a real pipe,
scripted by a JSON scenario (declared options, one reply per `go`, a crash, a handshake
that never finishes) and optionally logging every command it received with its pid and a
timestamp. Driving a process rather than stubbing `chess.engine.SimpleEngine` is what makes
the adapter tests worth having: option round-trips, info-line parsing, a dead process and
the pool's start/reuse/quit behaviour are all observed the way production sees them.

## Engines

Engines are rows, and three modules divide the work:

- `adapters/stockfish.py` is the **UCI core**: `command_for` (a stored path is a file, a
  command line, or a name on PATH), `open_engine`, `probe_engine`, the `UciOption` /
  `EngineProbe` model, `Score` / `Candidate` / `AnalysisResult`, and the `EngineError`
  taxonomy. `adapters/maia.py` drives a Maia that speaks UCI and imports all of that rather
  than repeating it; `adapters/maia3.py` is the one with no process at all.
- `adapters/pool.py` keeps **warm processes per `EngineSpec`** — the spec's key covers
  path, kind and options, so editing an engine's options in the UI starts a fresh process
  instead of leaving the old settings warm. One process per caller up to the
  `analysis_concurrency` app setting (`BLUNDERBASE_ANALYSIS_CONCURRENCY` overrides it), not
  one per spec: every import pass resolves the
  analysis role to the same engine row, and a single process would queue the whole pool behind
  one search. The pool is asyncio-facing because the analysis
  workers are asyncio tasks: every blocking engine call goes out through
  `pool.run(spec, work)` / `asyncio.to_thread`, and one semaphore of that cap governs
  concurrent engine work across all engines. A call
  that raises drops its process (a corpse in the slot would be handed to the next caller)
  and always releases its slot.
- `services/engines.py` owns the policy: probe on add, options validated against what the
  binary declared, and roles that degrade. The owner assigns one engine to each of Analysis
  and Human moves (`EngineRole`, two `app_settings` rows); nothing falls back, so a
  role whose engine is missing, switched off, of the wrong kind or on a runner that is not
  connected simply does not run. `engine_for_role` returns `None`, `role_status(role)`
  explains why in words a UI can show — `configured` telling "you have not chosen one" from
  "the one you chose is down" — and only `require_engine_for_role` raises, as
  `EngineUnavailableError` (`engine_unavailable` at the API and in MCP), never as whatever
  the process layer threw. The role only names the default: a run somebody asks for may
  name any enabled UCI engine, and `analysis_engines` lists them in the same shape the
  correspondence pickers use. `assign_default_roles`
  is the one write that happens without the owner asking: a role nobody has filled goes to
  the first engine of a kind that fits it, at `add_engine` and for a runner's new engines,
  which is what makes a fresh install run without a visit to the form. It imports the
  adapters inside its functions so that listing engines does not pull python-chess into the
  server.

## Analysis

An `AnalysisRun` row *is* the queue. There is no broker, no Redis and no Celery: a run is
enqueued by writing a row, claimed by a conditional `UPDATE`, and survives a restart
because it never lived anywhere else. `services/analysis.py` owns every rule and does it
all synchronously; `workers/analysis_queue.py` owns nothing but the asyncio plumbing.

**Claiming.** `claim_next_run` reads the top candidate by `(priority DESC, created_at,
id)` and then updates it `WHERE id = ? AND status = 'queued'`. A second worker's update
matches no row and it moves on to the next candidate. SQLite has no row locks at all, so
there is no `SELECT … FOR UPDATE SKIP LOCKED` to reach for: the conditional UPDATE is the
claim.

**Scheduling.** The queue's own work — the import pass, a backfill, a Maia fill, the Games
table's "Queue analysis" — is FIFO at `IMPORT_PRIORITY` (0); a run somebody asked for (the
Analyse dialog, MCP `request_analysis`, `blunderbase analyze --game-id`) jumps it at
`REQUESTED_PRIORITY` (10) because someone is waiting on it, and correspondence tasks sit in
between. Concurrency is one semaphore of
`analysis_concurrency` inside the engine pool, shared across every engine process.

**What a run stops at is on the row.** A run carries exactly one limit per move: `nodes`,
`depth` or `seconds` (python-chess `Limit(time=)`), plus `multipv`. An import-priority run
always carries `nodes` — `analysis_nodes` at enqueue — and a requested run carries whichever
the caller chose, `analysis_nodes` when it chose none; the service refuses two. Like every
budget it is copied when the run is queued, not looked up when it executes, and `depth` is
only ever the limit — nothing writes "depth reached" into it. A seconds limit is the one
that depends on the machine; that is the caller's choice, and the badge says `10s` rather
than pretending it is a node count. `tier` stays a nullable column so rows from before read;
nothing writes it.

**One transaction per run.** `build_plan` reads what a run needs into a `RunPlan` — plain
values, no Session, no ORM object — so `analyse_plan` can be handed to a thread. It passes
whichever limit is set and never backfills nodes beside a depth or a time. It
returns unattached `MoveEval` objects that are buffered in memory until `complete_run`
writes them all in one commit. This is the whole reason SQLite's single writer is a
non-issue: the write lock is held for milliseconds, never for the length of a search.

**Two passes, never nested.** Stockfish evaluates, then Maia predicts, each acquiring the
pool separately. A worker that held one slot while waiting for a second would deadlock the
moment `analysis_concurrency` is 1. Maia is asked at the deployment's `maia_elos` — one to
five rating levels, clamped to what the build declares it can answer — because the reading
that teaches something is a comparison: what a 1500 plays here beside what a 1900 plays
here. The levels are the deployment's and never vary by game or by player, which is what
makes two games comparable: a move Maia's answer changed between them is the play
changing, not the question. No Maia engine, or a Maia that will not answer, degrades: the
evaluation is still worth having, and the reason is recorded on the run. A `maia_only` fill
is the exception (`analysis.finish_run`): it is nothing but its Maia pass, so a skipped one
fails it through the ordinary retry rather than finishing it, because a finished fill
settles the levels it asked for and the fill would never ask for them again.

**The second pass is not part of what a run is.** It costs 40-70% of a node-budget pass —
375 ms a ply against Stockfish's ~480 at 250k nodes — and a second search over the same
game would spend it recomputing a policy it already has, since Maia answers a position
rather than a search budget. So a run carries a `maia` flag, written when it is queued from
`maia_on_analysis` the way its node budget is written from `analysis_nodes` — on by
default, and a caller may say either explicitly. `maia_both_sides`, read per
plan like the thresholds, is the other half of the cost — on, every ply is asked about,
because "what will a human opposite me fall into" is a question about the positions the
*opponent* moves in; off, only the plies the owner moved in are, which halves the pass. A
run with no Maia pass never starts the process and never takes the pool slot. The two
switched-off cases meet at `maia_only`, the fill pass that adds levels to a game already
searched: it is always a Maia pass, whatever `maia_on_analysis` says, because a fill
without one would be no pass at all.

**Maia as a whole has a switch** (`maia_enabled`, Settings › Features, off on a fresh
installation; migration 0056 turned it on wherever a Maia engine or a stored prediction
was). It is read in one place, `engines.engine_for_role(HUMAN)`, which answers None while it
is off, so no run, fill or board can reach a Maia by another way. A full run keeps the `maia`
flag it was queued with and simply runs without the pass; a waiting fill is dropped. What is
stored stays and is not sent (`games.get_game_detail`), so switching on brings it back, and
`services/maia_switch.py` deletes it when the owner asks, refusing while the switch is on.
`finish_run` drops the predictions of a run that was already asking, so none lands after a
delete. Registering a new Maia (`engines.put_to_work`) switches it on; a runner that comes
back with one it already had does not.

**The built-in Maia** is Maia-3 computed with NumPy in the process (`adapters/maia3.py`), so
neither lc0 nor PyTorch is shipped. A Maia engine whose path is a `.pt` file is loaded this way
(`adapters.maia.open_maia`); pool, roles, runners and "the file is missing" treat it as any
other engine row. The file is PyTorch's format, which is a pickle: the reader admits tensors of
floats and refuses everything else. `services/maia_model.py` downloads one of three sizes, each
pinned to a revision, a byte count and a checksum, puts it under `<data_dir>/maia` and gives it
the human-move role. It refuses where the analysis role is on a runner or in the browser: the
two passes of a run share a host, so a Maia here would block every analysis there. The time per
game the setup shows is measured on the spot with networks of the same shape and no training;
the share of human moves guessed right is ours, from 40,000 moves of rated games.

**Classification** is win-percentage based, à la Lichess:
`win% = 100 / (1 + exp(-0.00368208 × cp))` with the centipawn score clamped to ±1000 and a
mate in N read as `(21 - min(10, N))` pawns. Both readings of a move are taken in the
mover's own frame, so `win_loss` is what that player gave away. The thresholds
(`inaccuracy` / `mistake` / `blunder`, default 5 / 10 / 15 points — Lichess's own cuts on
this curve) are app settings, read
per plan and refused rather than clamped when they do not rise. Playing the engine's own first choice is checked before them: a top move that still shows
a large drop is two search depths disagreeing, not a blunder.

**Failure.** A crashed engine's stderr goes to a `StderrCapture` — an unlinked temp file
the adapter hands the process, not a pipe, because nothing in this process drains a pipe
while a search runs. The worker reads its tail before the exception leaves the pool's
context manager (which drops the dead process), and writes it onto the run. The first
failure requeues the run with its error still visible; the second fails it for good. A
failure that will not improve on a retry — a binary that is no longer where the engine row
says — skips the retry. The game stays browsable with whatever runs it has.

**Restart.** A worker set marks the runs it is executing alive every
`HEARTBEAT_SECONDS`. Starting one calls `requeue_stale_runs`, which collects the `running`
rows whose heartbeat has been quiet for `STALE_AFTER_SECONDS` — a dead process's rows, and
never one another live worker set is still searching, which is what makes
`blunderbase analyze` safe to run while the server is up. A run that has already spent its
retry is failed instead, so a pass that takes the engine down with it cannot survive
restarts forever. A graceful shutdown hands its run back with the attempt refunded: the
pass was taken away from it, it did not fail. The sweep also runs every `SWEEP_SECONDS`
from the heartbeat loop, leaving out the set's own runs and remote engines' (the runner
gateway sweeps those): a process killed and replaced inside the stale window — the desktop
shell quitting and reopening — leaves rows the sweep at start still sees as alive. Each run
is taken back by a guarded UPDATE (still running, still quiet), so two sweepers reading the
same row cannot requeue a run claimed again in between.

**Events.** `analysis.subscribe(hook)` receives every lifecycle transition as a plain
dict: `analysis.queued` / `.running` / `.progress` / `.done` / `.failed`, each carrying
`run_id`, `game_id`, `fen`, `status`, `engine_id`, `priority`, `requested`, `nodes`,
`depth`, `seconds`, `multipv`, `attempts`, `maia_only` and `at`, plus `evals` on done, `error` / `stderr` / `will_retry` on failed, and `done` /
`total` on progress. Events are emitted from whichever thread reached the transition, so
the WebSocket layer has to bounce them onto its own loop. A subscriber that raises is
ignored — it must never be able to fail a run. `analysis.queued` waits for the transaction
that created the run to commit — the import pipeline enqueues the analysis pass inside the
one that stores the game — so a rolled-back import never announces a run id that does not
exist.

A library-wide write announces itself differently. `analysis.backfill` carries
`queued`, `outstanding` and `maia_only`, and names no run at all, because the alternative is ten thousand
`analysis.queued` frames down every open socket in one burst — the shape of storm this
deployment has fallen over on before. `POST /analysis/backfill` queues a full-game pass over
every game with no live run, uncapped (`/analysis/batch` keeps its five-hundred
ceiling: that one serves a selection made by hand), `GET /analysis/backfill` is the count the
button labels itself with, and `POST /analysis/backfill/cancel` drops what is still queued
while leaving the runs a worker already claimed to finish — there is no cancelled status to
move them to — and drops import-priority runs only, so a run somebody asked for survives a
backfill being stopped. A client that sees the event refetches the queue.

Two kinds of import-priority work share the analysis role's engine, and `maia_only` is what
tells them apart. A Maia fill (`POST /analysis/maia-fill`) borrows that engine and the
import pass's place in the queue; it searches nothing and asks the human-move model for the
levels a game is missing. So the engine and priority a run was queued with do not say what
it did: a client that labels a fill by them reports an analysis pass over a game nobody
asked to re-analyse, coverage counts that treated one as a pass would leave the game permanently
out of a backfill, and `/analysis/backfill/cancel` leaves fills alone — `POST
/analysis/queue/clear` is what takes those back.

**Stopping one run.** `POST /analysis/runs/{id}/cancel` is the one cancel that reaches a
claimed run: the game view's stop button, for a deep look nobody wants to wait an hour for.
`analysis.cancel_run` deletes the row — a queued or running run has written no evals, so
there is nothing to keep and no cancelled status to invent — and announces
`analysis.cancelled`. Then whoever holds the search is told. The route cancels the local
worker's execution task, which unwinds through the engine pool and shuts the process down
mid-`analyse`; a worker in another process (`blunderbase analyze`) sees the row missing at
its next heartbeat and does the same. The gateway sends the runner holding it a
`run_cancel`, and any late answer for that attempt is refused as unknown. A correspondence
task is refused here: `cancel_task` closes both halves of one.

**Pausing.** `POST /analysis/queue/pause` and `/queue/resume` throw one stored flag
(`app_settings.queue_paused`), and `claim_next_run` is the only thing that reads it: both
the local worker set and the runner gateway take their work through that one claim, so a
check there stops every machine rather than only this one, and it holds across a restart.
It is deliberately outside `SETTINGS` and outside `app_settings.replace`, which rewrites the
whole set of keys it knows — a member would be un-paused by the next save of the analysis
form. A run already claimed finishes, for the reason a cancel leaves one alone. The switch
announces itself as `analysis.paused` with `paused`, `queued` and `running`, not as an
`analysis.backfill`: nothing was queued and nothing was dropped.

**Where the workers run.** The FastAPI lifespan starts and stops a set
(`analysis_workers = false` turns that off), and `blunderbase analyze` starts the same set
headless, drains the queue and exits. Each set owns its own engine pool, so stopping one
really does stop the processes it started.

## Remote runners

A runner is a remote **worker**, not a remote engine. Whole jobs go out — a serialized
`RunPlan` — and whole results come back as `MoveEval` payloads. The alternative, tunnelling
UCI per position, would have put a network round trip inside every search and made the
protocol a second engine API to keep honest; this way `analyse_plan` runs unchanged on the
far machine and there is still exactly one definition of what a blunder is.

**The database stays the one queue.** A runner claims nothing itself: the gateway on the
server claims through the same `claim_next_run`, narrowed to `engine_ids` — the engines
that runner advertises — and the local worker set claims with `exclude_engine_ids` so it
never picks up work only another machine can start. One queue, one claim, two kinds of
worker reading it. Scheduling therefore survives a runner dying exactly the way it survives
a restart: the rows are still there.

**The attempt token** is what makes a remote result safe. Every claim writes
`analysis_runs.attempt_token`, every dispatch carries it, and `complete_run` accepts a
payload only while the run is `running` under that token. A runner that reconnected twice
and finally answers for a run the stale sweep took away is told `run_ack{accepted: false}`
and its payload is dropped — idempotent by construction rather than by luck.

**Layering.** `backend/runners/` is a peer of `workers/`, and it is the one package both
halves import: `protocol.py` is the wire contract, so a frame the server sends is a frame
the runner can decode by construction. The rule that keeps it importable from both sides is
that **nothing in it opens a `Session`** — `backend.db.models` is imported because a
`MoveEval` row is what crosses the wire, and `services/analysis.py` because the runner
computes what the server would have, but the database is the server's business alone.

**The runner process** (`runners/client.py`, `blunderbase-runner`) reads a `runner.yaml`,
probes every binary once at startup — which is what replaces the server-side probe for a
remote engine, so a bad UCI option is a rejected advertisement with a reason rather than a
run that fails on another machine an hour later — and owns an `EnginePool` with room for as
many jobs as the server hands it at once. Progress doubles as the run's heartbeat:
`analyse_plan` reports every few positions, and a reporter task sends one at least every
heartbeat interval anyway, because a single very deep position is otherwise a silence the
stale sweep collects.

**One run, one machine.** A run's evaluation and its human-move passes share a process, so
both engines have to be on one host. There is no field in an analysis request that could
say "this Stockfish and that Maia", so a search engine on a host with no Maia is refused at
enqueue when the deployment's only Maia is somewhere else, naming both machines. Only a
run somebody asked for is refused: an import, a backfill or a queued selection runs without
its Maia pass instead, and the Engines page says so (`RoleStatus.apart`). The rule
is about a run with *two* passes: `maia` is settled before the check, and a run queued
without one has a single pass and a single host, so it is never refused for this. A
deployment with no Maia at all is unaffected either way — the pass simply does not happen,
exactly as before runners existed.

**The socket is the transport, polling is the fallback.** After
`reconnect.websocket_failures` consecutive failures the runner starts polling `/runner/poll`
instead and keeps retrying the socket every `reconnect.retry_websocket_seconds`. A redirect
of the same path to another address ends the process with that address in the log: it is never
followed, because the first hop has already carried the token. Both modes
execute a job identically; only where the frames go differs. Stream sessions are
unavailable while polling, and an engine advertised over a poll link reports
`streams: false` for exactly that reason — `POST /streams` on one is refused with
`stream_unavailable` at the request, rather than opening a board that never draws and holds
a slot until the idle reaper takes it.

**A new kind of limit is a hello feature, not a protocol version.** The plan frame gained
`seconds` and a nullable `nodes` beside `depth`, and a runner that honours all three says
`run_limits` in its hello. `PROTO_VERSION` stayed at 1 because a bump would have refused
every runner in the field for work most of them can still do: a runner without the feature
is handed only runs that carry `nodes` and neither other limit (`claim_next_run(...,
node_budget_only=True)`, filtered in the candidate query so a wrong-kind claim never comes
back round), and every plan still carries `"tier": "quick"` as a constant because an old
decoder requires the key. A requested depth or seconds run on such a runner's engine waits
until the runner is updated. `runner.yaml`'s `tier:` is accepted and ignored, any value.

**The app says how much a runner does at once; the machine may say less.** `runners.slots` is
the owner's number. A `slots` in the runner's own yaml is a limit, reported in its `hello`
and kept in `runners.reported_slots`, and `services.runners.effective_slots` is the lower of
the two: the number the gateway hands work out by and the one every screen, `/analysis/queue`
and `blunderbase runners list` show. The limit is a column so that a process with no gateway
reads the same number. In a payload `slots` is that number and `slots_configured` the
owner's, the same pair the local host reports. A changed number reaches a live runner as a
`set_slots` frame, another hello feature, and a polling one in the next answer. The runner
only ever grows its pool: the server keeps a lowered number by handing out less, while a
shrinking pool would make a board wait for runs that are still going.

**Whether an engine drives a board is the host's own word, and a column.** `EngineAd.streams`
is written onto `engines.streams` by `sync_runner_engines` rather than inferred from the
engine's kind, because a host may honestly run queue work and answer no `stream_open` at
all. `engine_payload` reports `engine.streams and kind == "uci"` — the kind still has the
last word, since a Maia answers with a policy however it advertises — and `_resolve` refuses
a session on one, so a coach asking by id gets a sentence instead of a board waiting forever
for a `stream_started`. Every row that predates the column defaults to `true`: a binary on
this host advertises nothing and has always driven a board.

**A runner's engine row is an advertisement, not a binary here.** Its `path` is a path on
that machine, so the two things that start a binary in this process refuse it by name: the
synchronous `POST /analysis/position` resolves the analysis role `local_only` and says plainly that
the role's own engine is on another machine rather than handing the work to one nobody
assigned, and the Engines page's test-run button says whose machine the engine is on. Tunnelling a single position to a runner is deliberately outside the
protocol — a runner carries whole runs.

**A browser tab is a runner too.** It speaks the same protocol over the same socket, and
three things bend around it rather than for it. It cannot set an `Authorization` header, so
`/runner/ws` also reads the bearer token out of `Sec-WebSocket-Protocol` behind a sentinel
(`runners.config.WS_SUBPROTOCOL`), which the accept echoes back; never out of the query
string, where a proxy would log it. Its engine is not a binary on any filesystem, so
`engines.path` carries a scheme — `wasm:stockfish-18` — and `services.engines.is_binary_path`
is the single answer to "may this host stat, split or start it", asked by `binary_present`,
`spec_for`, `probe_engine`, `sample_eval` and `command_for` alike. And it is expected to
vanish — a closed laptop, a locked phone, a background tab throttled past the detach window
— so `Runner.browser` is written from its `hello`, and `requeue_stale_runs` gives a run
orphaned by one its attempt back instead of spending it. A run that genuinely *fails* on a
browser engine goes through `fail_run` and costs an attempt like any other: the refund is
for the host going away, not for the work going wrong. The page itself is served
cross-origin isolated so a multi-threaded WASM build can have a `SharedArrayBuffer` — see
`api/web.py` for what `require-corp` costs.

**Two prefixes, deliberately.** `/runner` (singular) is the transport: it carries a
per-runner bearer token and is exempt from the session cookie. `/runners` (plural) is the
owner's CRUD over the same rows and is guarded like everything else — `AuthGuard`'s rule is
`path == prefix or path.startswith(prefix + "/")`, so the plural never falls under the
singular's exemption. Minting a token is the most privileged operation in the application;
it lives behind the same door as the rest of the database.

**The management surface.** `GET /runners` is the row and the live picture in one object:
`connected` and `last_seen_at` are columns, while `transport`, `busy`, `streams` and
`free_slots` are what the gateway knows about the link it is holding. That split is why the
`/runners` handlers are the rare `async def` ones — the gateway's dictionaries belong to the
event loop, so the live half is read there and only the database half goes to a thread.
`POST /runners` answers with the token and a paste-ready `runner.yaml` **once**; only a
SHA-256 is stored, so there is no second reading to offer, and a lost token is a revoke and
a new runner. `DELETE` closes the link with 4403, hands back what it was running with the
attempts refunded — the owner took the machine away, which is not a failed try — and deletes
the engine rows it advertised, because a runner-bound engine is an advertisement rather than
configuration. `GET /runners/status` is the one read the Engines page, the CLI and the
coach's `runners_status` share, so the three cannot drift into three accounts of the same
deployment; `GET /analysis/queue` splits the same backlog by destination, which is what
tells "the queue is long" from "the only machine with that engine is offline". A run with no
engine, or one on a *local* engine that has been switched off, counts as local work — that
is where the worker will look for the analysis role's engine. Only import-priority work is
moved that way: a run somebody asked for named its engine on purpose, so when that engine is
gone `_prepare` fails it with an `engine_unavailable` sentence naming the engine rather
than quietly running it somewhere else. A run on a runner's engine stays that runner's
even while the runner is away: the local set claims with every remote engine excluded,
disabled ones included, so nothing here would ever drain it, and counting it as local would
show a backlog against a host that cannot touch it.

**What the coach can and cannot do.** `runners_status` is read-only and reads rows: the MCP
server may be a different process with no gateway to ask, which is the reason `connected` is
a column at all rather than a fact about a socket. Registering a runner means handling a
token, and that stays out of a chat transcript.

## Infinite analysis

An analysis board is a *stream session*: "search this FEN at multipv N until I stop you".
It is ephemeral in the same way the live session is — `services/streams.py` holds the
sessions in memory and **nothing is written to the database**, because a board is a slot on
an engine and a place to send pictures to, and losing one costs a click rather than a row.

**One driver, two backends.** `adapters/infinite.py` is the `go infinite` loop, written
once: a blocking driver a thread owns, merging the engine's per-multipv `info` lines into
one picture and handing it over no more often than `stream_snapshot_interval`. The local
backend (`workers/local_streams.py`) runs it on a slot out of the analysis workers' own
`EnginePool`; the remote one (`workers/runner_streams.py`) sends three frames down a
runner's socket and relays the snapshots back. The broker cannot tell them apart, and
neither can the browser: `runner_id` on the response is context, not a different kind of
session.

**A session belongs to a surface, and a surface holds one.** `game` is the game page's
analysis board, `live` the live board, `companion` the iOS app's — a second board on the
same surface closes the first with `replaced`, which is how a page that has moved on stops
searching a position nobody is looking at. They are separate so that switching the engine on
from the phone does not take the browser's board away, and `stream_max_sessions` defaults to
three for the same reason: one slot per surface.

**Throttling belongs to the producer**, which is what keeps a runner from putting a flood
on the wire for this process to thin out. **Numbering belongs to the broker**: `seq` is
assigned here so a local board and a remote one are read the same way on `/events`, which
drops its oldest frames rather than growing without bound.

**A board outranks queue work.** On a runner, opening one reserves a slot through the
gateway, preempting the most recently started run if it has to — that run goes back to the
queue with its attempt refunded, because it was taken away rather than failed. A position
change is a stop-and-go on the same slot, never a teardown, so the engine cannot be lost to
the queue in the gap. And a slot nobody is using is a slot the queue should have back: the
reaper ends every session `stream_idle_seconds` after the last `/events` listener leaves.

## The HTTP API

`backend/api/` is a wrapper and nothing else. A handler reads its arguments, calls one
service function and returns what it got; the only database thing in the package is the
Session factory the dependency yields (`api/deps.py`), and no handler writes a query.

**Handlers are sync (`def`), not `async def`.** The Session is synchronous, so a handler
that awaited would block the loop for the length of its query. FastAPI runs a `def`
handler in its threadpool, which is where a blocking database call belongs. The exceptions
are the handlers that do no database work of their own and have an asyncio thing to await
instead: the import trigger, the `/events` socket, the runner transport, and `/streams`,
whose broker owns tasks rather than queries.

**Errors.** `api/errors.py` maps each typed service exception to a status code and a
stable name, and every response body is the same `ErrorResponse` shape — `error` (a name
a client can branch on), `detail` (words for a person) and `fields` on a validation
failure. The table is ordered most-specific-first and looked up along the exception's MRO,
so a new subclass of `EngineValidationError` is a 422 without anyone editing it. Two
catch-alls close the gap: `LookupError` is a 404, `ValueError` a 422, and anything else at
all is `{"error": "internal_error"}` with the exception type named and no traceback.

**Response models.** A model built from a service payload allows extra keys
(`schemas.Payload`): the documented fields are the contract, and a key the service adds —
a stats dimension's own buckets, a new field on a game card — still reaches the client
instead of being filtered out of the response. Request bodies are the opposite
(`schemas.Input`, `extra="forbid"`): a typo in a body is a 422, never a silently dropped
option.

**Imports are not request-shaped.** A first Lichess archive walk takes minutes, so
`POST /import/{source}` resolves the adapter (an unknown source is a 404 before anything
is written), starts `run_import` in a worker thread under its own transaction, and answers
`202` as soon as the `ImportJob` row exists — the id comes from the `import.started` event
the pipeline emits before the adapter's first call. `wait=true` runs it inline and answers
with the finished job instead, which is what the PGN paths and the tests use.
`POST /import/pgn/upload` takes the PGN as the raw request body rather than a multipart
form, so the API needs no form-parsing dependency.

**Stopping one.** `POST /import/jobs/{id}/cancel` adds the job id to a set in
`import_service`, and `ingest_games` reads it between two games — which is the only place a
run can stop with everything before it committed and nothing after it begun. The row is
marked `cancelled` when the loop notices, not when the request returns, and the run keeps
no cursor: an adapter that advances its own as the stream yields has named a game the run
stopped short of storing, and resuming from it would step over that game for good. Lichess,
chess.com and FICS all do not — `ingest_games` calls their `settled` hook per item, so a
cursor only ever names a game the database answered for, and a game a held write lock kept
out leaves the cursor behind it rather than losing the game to the next `since`. Lichess's
export filters on when a game began, so a correspondence game finishing after a newer one
sits behind the cursor for good; a Lichess sync therefore writes the IDs of the games it saw
still running onto its job (`import_jobs.unfinished`, `lichess.Unfinished`), and the next
one fetches those by ID, keeping any the database did not take. A sync from a cursor also
lists the account's running games without `since`, which is how one begun behind the
cursor is found when nothing remembered it. The cursor itself is never held back for a
running game: that would re-read every game since it began on each sync while it runs. Every reader of a cursor asks for a `done` job, so the next run starts where the
last finished one did and deduplicates its way back. The set is memory in the serve
process, because an import is a thread in that same process — a signal that outlived it
would have nothing left to signal — which is also why a `blunderbase import` running in its
own terminal is stopped there rather than from the page.

**`/events`.** One WebSocket carrying three hooks: `analysis.subscribe` for run lifecycle,
the `progress=` callable each import is given, and `services.events.subscribe` for what
belongs to neither a run nor a job — `note.created` / `note.updated`, and `live.updated`.
`api/events.py` is the boundary between them — all are called from whichever thread
reached the transition, so `publish` bounces the event onto the loop the sockets live on
and returns immediately. Delivery is deliberately lossy: a socket that falls more than
`CLIENT_BACKLOG` events behind drops its oldest, and a dropped connection is not repaired.
The UI refetches on reconnect.

## The live session

`services/live.py` is one board held in memory, because there is one owner: the game and
ply the coach is showing, a pasted PGN or FEN, or an ad-hoc FEN with the moves played on
top of it, plus arrows, highlights and a comment. The web app calls it the Board
(`routes/board`, `/board`) and it is always there; the owner plays on it through
`POST /live/move`, steps along the line it is in through `POST /live/cursor/{n}`, goes to a
move of any line through `POST /live/moves/{id}` (`DELETE` takes it away,
`/promote` makes its line the main one) and sets it up through `POST /live/setup`, while the MCP tools `show_game`, `show_position`, `make_move` and
`annotate` drive the same state, and `GET /live` reads it. `driver` says which of the two
last changed it. Every mutation publishes `live.updated`
carrying the *whole* new state, so a socket that has the event never needs the route again.
The state lives on the server rather than in the socket, which is what makes a refresh or a
reconnect restore it: the page fetches `/live` once and follows the events.

The moves are a tree (`services/live_tree.py`): another move than the one already played from
a position becomes a side line, and a pasted PGN brings its own. The payload says it twice.
`line_moves` and `line_cursor` are the one line the board is in, which is all an MCP client
has to understand to drive it; `tree` and `at` are every line with ids, for the page to draw
and click on, and are left out of the MCP answers, where `get_live_state` has the same as
`pgn`. `GET /live/pgn` is what the page copies.

Three rules hold it together. **It is ephemeral** — nothing here writes a `Game`, a
`Position` or a `MoveEval`, and the one query in the module reads a stored game only in
order to start from it, so the coach can play anything legal on the board without touching
what was actually played. What is to be kept goes into a note: one saved from the board takes
the whole tree along (`notes.board`), and `POST /live/open` puts it back, as it does a stored
game, a PGN or a position. The board then knows its note (`note_id`) and whether that has every
line on it (`note_saved`); `POST /live/note` brings the note up to date. A note from the page's note box takes the tree
along too (`keep_board`), standing at its own position, but the board does not become its. **Legality is the board's** — `make_move` parses the move against
the position as it stands, so an MCP client can never put the browser in a position that
does not exist; playing the followed game's own next move advances `ply` and keeps the
board on that game, and anything else lands in `moves` as a departure from it. **Watching
is countable** — `EventBroker.listen` is every `/events` socket's one entry and exit, so it
is what increments and decrements the `viewer_count` that `get_live_state` reports, which
is how the coach knows whether anyone is actually looking at the board.

The state is process-wide, which is the whole of its storage: one owner, one board, nothing
to migrate and nothing to clean up. That makes the process boundary the feature's one rule:
the browser sees what the coach does only when the MCP tools and the `/events` sockets run
in one process. `blunderbase serve` arranges exactly that — it always mounts the
streamable-HTTP transport at `/mcp` (behind the bearer guard) inside the API app, so a
coach connected there drives the board the browser is watching. It is MCP's only
transport: there is no stdio server and no standalone HTTP process, because each would be
its own process with its own board and no viewers, and a second door to keep in step with
the key check and the assistant switch. The Claude desktop app starts local servers over stdio
and nothing else, so it gets a relay and not a server: `services/claude_extension.py` packs
`backend/data/claude_extension/`, a dependency-free Node script that posts each message to
`/mcp`, into an `.mcpb` file with this server's address and no key. The script lives on in
Claude, where no update reaches it, so `/mcp` has to keep working with the copies out there.

**Binding.** `settings.host` defaults to `127.0.0.1`, and `blunderbase serve` binds what
it says. It is no longer what keeps the database private — see below.

## Authentication

The app is deployable on the open internet, so "one owner on loopback" stopped being a
policy and became an open database. There is still exactly one user: no user table, no
registration, and the `Credential` row *is* the account. Its absence is the setup-required
state, which is what the first-run screen routes on.

**Nothing is stored in the clear.** The password is `hashlib.scrypt` (stdlib, no new
dependency) over a per-credential random salt, with `n`, `r` and `p` written onto the row
so they can be raised later without invalidating the credential that exists; verification
is `hmac.compare_digest` against the row's own parameters. A **session token is hashed
too** — the cookie carries 32 random bytes and the database carries their SHA-256, so a
stolen database is not a stolen session and there is nothing in `auth_sessions` worth
reading. Expiry is 30 days, sliding, but the write only happens once a day: a slide per
request would be a write per request.

**Failures are counted per client address.** Five consecutive wrong passwords pause that
address for five seconds, doubling per further failure to a five-minute cap. HTTP callers
use the ASGI peer after Uvicorn's trusted-proxy handling, never raw forwarded headers.
A proxy that is not trusted is named in the log after a successful sign-in, and never
trusted by the app itself: a stranger on an open port can share its address.
Attempts are reserved under a lock before hashing, so concurrent guesses share the budget.
The process-local map keeps at most 4,096 addresses and forgets history after five minutes
without an admitted attempt; a success clears only that address. The legacy credential
lockout columns are ignored, so upgrading also frees an already locked account. The MCP
password fallback has its own limiter, independent of browser login.

**One guard, in front of everything.** `api/auth.py` is ASGI middleware rather than a
dependency, so a route added later is guarded by having been added and the `/events`
WebSocket is refused by the same rule as everything else (accepted, then closed with
`4401`, because closing before the accept would reject the handshake with a bare 403 the
page learns nothing from). It is installed *before* `install_web`, which puts it inside
`WebApp` and `ApiPrefix` in the stack: a static file is answered by the web layer and
never reaches it, and the paths it matches have already had `/api` stripped. So the
exemption list is short and all in one place:

| Exempt | Why |
|---|---|
| `/health` | the container's healthcheck has no cookie jar, and runs before setup |
| `/auth/*` | a locked door needs a handle |
| `/mcp` | its own bearer guard, in front of the protocol itself |
| `/s/*` | links to single notes, sent to people with no session; the signature in the address guards each one |
| the built web app and `index.html` | the page has to load in order to show the login screen |

An unauthenticated call is always JSON, never a redirect — the client is a `fetch`, and a
302 to a page it cannot render is worse than a status it can branch on. Before anyone has
chosen a password the body says `setup_required` rather than `unauthorized`, which is how
the UI knows which screen to show. The check is a database read, so it goes out to a
worker thread rather than blocking the loop, the same place a `def` handler's queries run.

**`/s` is the one public door to the library, and it opens on one note at a time.** Two
switches of Settings › Features stand in front of it, both off by default. They are the one
exception to `PUT /settings` being a replace: left out they keep their value, so a stale
settings page cannot reopen links, and sharing switched off clears the previews. A link is
`/s/<note id>-<signature>`; `services/note_links.py` signs the id *and* `created_at` with a
random secret in its own `app_settings` row (`note_link_secret`), because an id deleted before
migration 0054 may have been given to a later note. There is no table of shares, so nothing revokes a single link short
of deleting the note. A bad signature is a 404 for everyone; a good one redirects the owner
into the app, and everybody else too unless previews are on, in which case they get
`api/note_page.py`: script-free HTML with a hash-only content policy, showing exactly the
fields of `SharedNote`. The board beside it is laid out of ready-made tiles by
`services/board_image.py`, which writes the PNG itself, so there is no image library to carry. `share_url` is put on notes by the `/notes` routes alone, so
MCP, `/events` and embedded notes never carry a link. The secret is copied with the
database, so links keep working after a restore, and a backup holds the key to them like it
holds the owner's Lichess token.

**MCP accepts dedicated keys, never the owner's password.** Create a key per client on
Settings › AI / MCP. Keys (`services/mcp_keys.py`, the `mcp_keys` table) follow the runner-token
design: SHA-256 stored, shown once, and individually revocable. Password changes leave
these keys valid. `services.auth.verify_bearer` checks only minted keys, without password
derivation or spending browser login attempts. A minted key is the only thing `/mcp`
accepts; there is no key in the environment. After the key, the guard asks the
`assistant_enabled` switch: off is `403 assistant_disabled` for a right key and the plain
401 for a wrong one. `/mcp` is
mounted unconditionally — key or no key, password or none yet — because "is there a
password" is a row rather than a setting, and a row can change while the server is serving.
The route is added in the lifespan (after the migration) rather than in `create_app`, since
the lifespan is the only place that can open the task group the transport's sessions live
in and it runs exactly once. Without a minted key the bearer guard answers 401. A key created on
AI / MCP works immediately, with no restart.
