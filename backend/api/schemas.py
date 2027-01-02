"""Request and response models.

Two kinds live here. A request model is strict: it rejects a field it does not know, so a
typo in a body is a 422 rather than a silently ignored option. A response model built from
a service payload is permissive (`extra="allow"`): the documented fields are what a client
can rely on, and anything the service adds — a dimension's own keys, a new field on a game
card — still reaches the client instead of being filtered out of the response.

Service payloads drop keys that are None (they are read by a chat model as often as by a
browser), so every documented field carries a default.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ModelWrapValidatorHandler,
    computed_field,
    model_validator,
)

from backend.db.enums import (
    Classification,
    Color,
    EngineKind,
    EngineRole,
    ErrorKind,
    JobStatus,
    NoteSource,
    Platform,
    Result,
    RunStatus,
    Source,
    Speed,
)
from backend.runtime import RuntimeCapabilities


class Payload(BaseModel):
    """A response built by a service: documented fields, plus whatever else it carries."""

    model_config = ConfigDict(extra="allow")


class Input(BaseModel):
    """A request body. An unknown field is a mistake, not something to ignore."""

    model_config = ConfigDict(extra="forbid")


class Row(BaseModel):
    """A response read straight off a service's ORM row."""

    model_config = ConfigDict(from_attributes=True)


# --- auth -----------------------------------------------------------------


class AuthStatus(BaseModel):
    """What the page asks before it renders anything: is there a password, and do I have it.

    It is also the only payload every screen already has by the time it renders, which is
    why runtime capabilities and the deployment-wide Maia configuration ride along on it.
    The browser can hide unavailable surfaces before they mount or issue requests.
    """

    setup_required: bool
    authenticated: bool
    capabilities: RuntimeCapabilities = Field(
        description="optional surfaces exposed by this running installation",
    )
    maia_target_elo: int = Field(
        description="the first rating every Maia question on this deployment is asked at",
    )
    maia_elos: list[int] = Field(
        default_factory=list,
        description="every rating this deployment asks Maia at, lowest first",
    )


class PasswordSetup(Input):
    """First run. The length rule is the service's, so a short password is a named
    refusal (`weak_password`) rather than an anonymous validation error."""

    password: str = Field(min_length=1)


class PasswordLogin(Input):
    password: str = Field(min_length=1)


class PasswordChange(Input):
    current: str = Field(min_length=1)
    new: str = Field(min_length=1)


# --- settings --------------------------------------------------------------


class AppSettings(BaseModel):
    """Everything the Analysis pass and Maia sections show.

    Most of them are nullable, and null is never "not loaded yet" — it is the deployment
    saying nobody has set this one, and what is in force is the default
    `services.app_settings` names, which is why the page can show that default under an
    empty box rather than pretending to a value.

    The Maia levels are the exception: every Maia question is asked at a rating, so the
    answer is the ratings in force rather than the row behind them. Clearing them on a PUT is
    still how they go back to the default, and what comes back is that default.
    `maia_target_elo` is the first of `maia_elos` — the same value, for a caller that only
    ever shows one level.
    """

    maia_target_elo: int = Field(
        description="the first of `maia_elos`, for a caller that shows a single level",
    )
    maia_elos: list[int] = Field(
        default_factory=list,
        description="every rating Maia is asked at, lowest first",
    )
    maia_on_analysis: int | None = Field(
        default=None, description="1 if an analysis pass also asks the human-move model"
    )
    maia_both_sides: int | None = Field(
        default=None,
        description="1 to ask Maia about every ply, 0 for the owner's own moves only",
    )
    analysis_nodes: int | None = Field(
        default=None,
        description="nodes per position in the analysis pass on import and backfill, and "
        "the nodes limit a requested run starts from",
    )
    analysis_multipv: int | None = Field(
        default=None,
        description="how many lines an analysis pass keeps per position, 1 to 5",
    )
    inaccuracy_threshold: float | None = Field(
        default=None, description="win-percentage points lost that make a move an inaccuracy"
    )
    mistake_threshold: float | None = Field(
        default=None, description="win-percentage points lost that make a move a mistake"
    )
    blunder_threshold: float | None = Field(
        default=None, description="win-percentage points lost that make a move a blunder"
    )
    hide_engine_new_games: int | None = Field(
        default=None,
        description="from which speed a game the owner imports arrives with its engine "
        "hidden (`engine_hidden` on the game) until they show it on that game: 0 never, "
        "else 1 bullet, 2 blitz, 3 rapid or 4 classical, meaning that speed and anything "
        "slower; 0 by default",
    )
    correspondence_enabled: int | None = Field(
        default=None,
        description="1 if correspondence mode is on; the rail entry and the "
        "`/correspondence` routes exist only while it is",
    )
    assistant_enabled: int | None = Field(
        default=None,
        description="1 if the AI assistant is on; while it is off the served `/mcp` answers "
        "403, no MCP key can be minted and the Board hides the assistant's panels",
    )
    repertoire_enabled: int | None = Field(
        default=None,
        description="1 if the repertoire is on; its page, its section of the Board's position "
        "panel and its MCP tools exist only while it is",
    )
    maia_enabled: int | None = Field(
        default=None,
        description="1 if Maia is on; while it is off no run and no board asks it, and no "
        "game shows its stored predictions, which stay until `DELETE /maia/predictions`",
    )
    note_sharing_enabled: int | None = Field(
        default=None,
        description="1 if note sharing is on; notes carry a button that copies a link to them "
        "only while it is",
    )
    note_previews_enabled: int | None = Field(
        default=None,
        description="1 if a copied note link shows that note and its position to anyone who "
        "has it, without the password; has no effect while `note_sharing_enabled` is off",
    )
    correspondence_multipv: int | None = Field(
        default=None, description="how many lines a correspondence search keeps, 1 to 5"
    )
    analysis_concurrency: int | None = Field(
        default=None,
        description="engine processes this host runs at once — passes, analysis boards and "
        "correspondence searches together — 1 to 64; null is the machine's cores minus "
        "two. A save resizes the running workers, and the row is ignored while "
        "BLUNDERBASE_ANALYSIS_CONCURRENCY is set",
    )
    correspondence_task_nodes: int | None = Field(
        default=None, description="the node budget one correspondence task is queued with"
    )
    correspondence_task_multipv: int | None = Field(
        default=None,
        description="how many lines a task keeps, 1 to 5, and how wide an expansion is "
        "that names no width, since the children come from those lines",
    )


class AppSettingsUpdate(Input):
    """A change to the settings. Null clears one back to its default.

    A PUT carries the whole of the settings rather than a patch of them, so an omitted
    field means the same as a null one: cleared. The two switches of note sharing and Maia's
    are the exception and keep their value when omitted (`services.app_settings.replace`).

    Out of range is clamped rather than refused, which is the rule the whole store follows
    (`services.app_settings`): an owner aiming at 2200 gets Maia's top level, not a form
    that will not save. The one refusal is a set of classification thresholds that does not
    rise, because no clamp rescues an inaccuracy that costs more than a blunder.
    """

    maia_target_elo: int | None = None
    maia_elos: list[int] | None = Field(
        default=None,
        description="one to five ratings; a longer list keeps the lowest, out of range is "
        "clamped, and null clears them back to the default",
    )
    maia_on_analysis: int | None = Field(
        default=None, description="1 if an analysis pass also asks the human-move model"
    )
    maia_both_sides: int | None = Field(
        default=None,
        description="1 to ask Maia about every ply, 0 for the owner's own moves only",
    )
    analysis_nodes: int | None = None
    analysis_multipv: int | None = None
    inaccuracy_threshold: float | None = None
    mistake_threshold: float | None = None
    blunder_threshold: float | None = None
    hide_engine_new_games: int | None = Field(
        default=None,
        description="0 never, or 1 bullet / 2 blitz / 3 rapid / 4 classical: hide the engine "
        "on games imported from now on at that speed and anything slower",
    )
    correspondence_enabled: int | None = Field(
        default=None, description="1 to show correspondence mode, 0 or null to hide it"
    )
    assistant_enabled: int | None = Field(
        default=None, description="1 to open `/mcp` to the AI assistant, 0 or null to close it"
    )
    repertoire_enabled: int | None = Field(
        default=None, description="1 to show the repertoire, 0 or null to hide it"
    )
    maia_enabled: int | None = Field(
        default=None,
        description="1 to use Maia, 0 or null to not; omitted, it stays as it is. Going off "
        "takes the waiting Maia fills out of the queue",
    )
    note_sharing_enabled: int | None = Field(
        default=None,
        description="1 to offer links to notes, 0 or null to not; omitted, it stays as it is",
    )
    note_previews_enabled: int | None = Field(
        default=None,
        description="1 to let a copied note link open without the password, 0 or null to not; "
        "omitted, it stays as it is, and it is cleared while `note_sharing_enabled` is off",
    )
    correspondence_multipv: int | None = Field(
        default=None, description="1 to 5 lines per correspondence search"
    )
    analysis_concurrency: int | None = Field(
        default=None, description="1 to 64 engine processes at once on this host"
    )
    correspondence_task_nodes: int | None = Field(
        default=None, description="the node budget of one task; at least 1"
    )
    correspondence_task_multipv: int | None = Field(
        default=None, description="1 to 5 lines per task"
    )
    correspondence_stale_depth: int | None = Field(
        default=None,
        deprecated=True,
        description="ignored: a refresh asks for its depth instead (`below_depth`). Still "
        "taken, so that a client which sends back what it once read can save",
    )


class TourState(BaseModel):
    """Whether the owner has been through the orientation tour.

    Its own tiny payload rather than a field on `AppSettings`: that shape is the analysis
    form's, a PUT of it replaces every key it names, and a flag about the person would be
    cleared by the next save of a node budget.
    """

    seen: bool = Field(description="true once the tour has been finished or skipped")


class TourUpdate(Input):
    """Mark the tour seen, or put it back so Settings can replay it."""

    seen: bool


# The most column ids one save may carry; `services.app_settings.MAX_GAME_COLUMNS` again,
# refused here so an oversized body never reaches the cleaner.
MAX_GAME_COLUMN_IDS = 64


class GameColumns(BaseModel):
    """The games list's columns as the owner arranged them; empty lists are the default.

    Its own payload for the reason `TourState` is: a PUT of `AppSettings` replaces every key
    it names, and a layout choice has no business being reset by a save of a node budget.
    The ids are the web app's; an id the running build does not know is kept in its place.
    """

    order: list[str] = Field(description="every column id, left to right, hidden ones included")
    hidden: list[str] = Field(description="the ids in `order` that are not shown")


class GameColumnsUpdate(Input):
    """The whole arrangement, or `order: null` to put the default back.

    `order` is required so that a body which forgot it is a 422 rather than a silent reset.
    """

    order: list[str] | None = Field(max_length=MAX_GAME_COLUMN_IDS)
    hidden: list[str] = Field(default_factory=list, max_length=MAX_GAME_COLUMN_IDS)


# --- games ----------------------------------------------------------------

# How many games one request may name — a batch to analyse, or a selection to delete. A
# selection is made by hand on the games page, so the ceiling is only there to keep a stray
# client from asking for a transaction the size of the library; `blunderbase analyze` with
# no game is what queues everything.
MAX_BATCH_GAMES = 500


class GameSummary(Payload):
    """`services.games.game_summary`: the compact game every payload embeds."""

    id: int
    source: Source
    source_id: str | None = None
    # The game's page on the site it came from (`services.games.game_url`); absent for a
    # game that has none.
    url: str | None = None
    played_at: datetime | None = None
    color: Color | None = None
    # False for a game added from the reference books: kept for study, counted nowhere.
    is_owner_game: bool = True
    # True while the engine's verdict on this game is held back from the screen — set by an
    # import under `hide_engine_new_games`, cleared by `PUT /games/{id}/engine`.
    engine_hidden: bool = False
    result: str | None = None
    outcome: str | None = None
    white: str | None = None
    black: str | None = None
    white_rating: int | None = None
    black_rating: int | None = None
    opponent: str | None = None
    opponent_rating: int | None = None
    rating: int | None = None
    speed: str | None = None
    time_control: str | None = None
    # The clock as numbers, for the move-time chart: seconds at the start and seconds added
    # per move. `time_control` is the same fact as text, and is what the library filters on.
    initial_clock: int | None = None
    increment: int | None = None
    rated: bool | None = None
    variant: str | None = None
    # The FEN the game starts from (`services.games.start_fen`) — a chess960 array, a game
    # set up from a position. Absent for a game from the initial array.
    start_fen: str | None = None
    # Replayed as chess960 (`services.games.is_chess960`): by variant, or by castling rights
    # only a chess960 start can have. Absent for a standard game.
    chess960: bool | None = None
    eco: str | None = None
    opening: str | None = None
    termination: str | None = None
    ply_count: int | None = None
    # The ids of the collections the game is in (`services.collections`), [] for none.
    # Looked up for the games list and the game detail; an embedding that did not look
    # them up reads [] too, so a client never has to ask whether the key is there.
    collections: list[int] = Field(default_factory=list)
    # How many notes were written on this game (`services.games.note_counts`) — its own, not
    # the ones from other games that reached its positions. Looked up for the games list;
    # absent where nobody counted, rather than a 0 that would claim it has none.
    note_count: int | None = None


class GameEngineUpdate(Input):
    """`PUT /games/{id}/engine`: show the engine on this game, or hold it back again.

    `hidden: false` is the button on the game — the owner has read it and wants the verdict
    now. `hidden: true` puts a game back the way an import under `hide_engine_new_games`
    stored it, for a game they would rather read again unaided.
    """

    hidden: bool


class GamesEngineUpdate(Input):
    """`POST /games/engine`: the same flag over a selection, with a delete's ceiling."""

    game_ids: list[int] = Field(min_length=1, max_length=MAX_BATCH_GAMES)
    hidden: bool

    @model_validator(mode="after")
    def _distinct_games(self) -> GamesEngineUpdate:
        self.game_ids = list(dict.fromkeys(self.game_ids))
        return self


class GamesEngineChanged(BaseModel):
    """How many of the named games now read the way the request asked."""

    games: int = 0


class GameCard(GameSummary):
    """A summary plus the eval curve and the worst moments, for a dashboard strip."""

    analyzed: bool = False
    # A run somebody asked for — whole game or a window — is done over this game.
    requested: bool = False
    # An analysis run over this game is waiting in the queue or running now.
    queued: bool = False
    eval_curve: list[dict[str, Any]] = Field(default_factory=list)
    worst_moments: list[dict[str, Any]] = Field(default_factory=list)


class GameList(BaseModel):
    """`cards=true` adds every `GameCard` field to each entry."""

    games: list[GameSummary]
    total: int
    limit: int
    offset: int


class SyncedGames(BaseModel):
    """How many games a reset would take: the owner's own from the synced sites."""

    games: int = 0


class SyncedGamesResetRequest(Input):
    """The owner's password again where password authentication is available.

    Desktop has a native, single-owner session and confirms the destructive action in its
    dialog without inventing a persistent password solely for this request.
    """

    password: str | None = Field(default=None, min_length=1)


class SyncedGamesReset(BaseModel):
    """What the reset removed, so the page can say it rather than only imply it.

    `import_jobs` is in the answer because it is the surprising half: the sync history goes
    with the games, which is what makes the next sync of a source a fresh one. `notes` counts
    the ones that are gone, not the ones on positions that stayed without their game.
    """

    games: int = 0
    runs: int = 0
    notes: int = 0
    import_jobs: int = 0


class GameDeleteRequest(Input):
    """The games one delete takes. One game is a batch of one.

    The same ceiling and the same de-duplication as a batch analysis request, for the same
    reason: a selection is made by hand on the games page, and the cap is only there to
    keep a stray client from asking for a transaction the size of the library.
    """

    game_ids: list[int] = Field(min_length=1, max_length=MAX_BATCH_GAMES)

    @model_validator(mode="after")
    def _distinct_games(self) -> GameDeleteRequest:
        self.game_ids = list(dict.fromkeys(self.game_ids))
        return self


class GamesRemoved(BaseModel):
    """What one delete of a selection took.

    `import_jobs` has no place here, unlike in `SyncedGamesReset`: the sync history survives a
    delete of some games, so the next sync does not fetch them straight back. `lines` is the
    kept variations off those games, which go with them, and `remembered` is how many were
    written into `deleted_games` so no import quietly brings them back. `notes` counts the
    ones that are gone, not the ones on positions that stayed without their game.
    """

    games: int = 0
    runs: int = 0
    notes: int = 0
    lines: int = 0
    remembered: int = 0


class DeletedGameRow(Row):
    """One game an import is refusing to store again, as the Manage screen lists it.

    The game itself is gone, so everything here is the snapshot taken when it went: the
    source and its ID are what a sync offers and therefore what it is matched on, and the
    names and the date are how a person recognises which game a row is.
    """

    id: int
    source: Source
    source_id: str | None = None
    dedup_hash: str
    white_name: str
    black_name: str
    played_at: datetime | None = None
    deleted_at: datetime


class DeletedGameList(BaseModel):
    games: list[DeletedGameRow]
    total: int


class ForgetDeletions(Input):
    """Which deletions to forget. Omitting `ids` forgets every one of them.

    Null rather than a separate route because "forget these three" and "forget all" are the
    same act with a different scope, and a client that means all of them should not have to
    page through the list to name them.
    """

    ids: list[int] | None = Field(default=None, min_length=1, max_length=MAX_BATCH_GAMES)


class DeletionsForgotten(BaseModel):
    """How many records went. The games do not come back; the refusal does."""

    forgotten: int = 0


class BackupEstimate(BaseModel):
    """Approximate bytes in the consistent SQLite snapshot offered for download."""

    estimated_bytes: int = Field(ge=0)


class BackupPrepared(BaseModel):
    """A verified snapshot ready for one native browser download."""

    token: str
    filename: str
    bytes: int = Field(ge=0)


class MoveRow(Payload):
    ply: int
    move_number: int | None = None
    color: Color | None = None
    san: str | None = None
    uci: str | None = None
    clock: float | None = None
    by_owner: bool | None = None
    win_before: float | None = None
    win_after: float | None = None
    win_loss: float | None = None
    classification: Classification | None = None
    # On the owner's mistakes and blunders only; None when the run kept no line to read it off.
    error_kind: ErrorKind | None = None
    best_move_uci: str | None = None
    best_lines: list[dict[str, Any]] | None = None
    maia: dict[str, Any] | None = None
    run_id: int | None = None


class GameBookMove(Payload):
    """One continuation out of a position the owner has stood in before.

    Deliberately the same quantities, under the same names, that `/explorer`'s move tree
    reports for a continuation (`services.explorer._node`), so the strip beside the board
    and the explorer page read as one feature rather than two vocabularies for one fold.
    `games`, the split and `score` count every game through the move whoever played it;
    `avg_win_loss` and `blunders` count the owner's own moves alone, which is why they are
    null / zero on a continuation only the opponent ever played there (`owner_moves == 0`).
    """

    uci: str
    san: str | None = None
    games: int = 0
    wins: int = 0
    draws: int = 0
    losses: int = 0
    score: float | None = Field(default=None, description="0..1, the owner's score from here")
    occurrences: int = 0
    owner_moves: int = 0
    evaluated: int = 0
    avg_win_loss: float | None = Field(
        default=None,
        description="win percentage the owner gave away playing this move, averaged over "
        "the times they were the one to move; null until something has analysed one",
    )
    blunders: int = 0
    avg_ply: float | None = None
    last_played: str | None = None
    eco: str | None = None
    name: str | None = Field(
        default=None,
        description="what the opening book calls the position this move reaches; null unless "
        "the book names that position itself",
    )


class GameBookEntry(Payload):
    """What the owner's other games did from one position of this game."""

    games: int = Field(default=0, description="the owner's games that reached this position")
    wins: int = 0
    draws: int = 0
    losses: int = 0
    score: float | None = None
    moves: list[GameBookMove] = Field(default_factory=list)


class GameOpening(Payload):
    """A position along the game that the vendored opening book names."""

    ply: int = Field(description="how many moves have been played to reach the position")
    eco: str
    name: str


class GameDetail(Payload):
    """`services.games.get_game_detail`."""

    game: GameSummary
    ply_range: list[int] | None = None
    moves: list[MoveRow] = Field(default_factory=list)
    runs: list[dict[str, Any]] = Field(default_factory=list)
    notes: list[dict[str, Any]] | None = None
    book: dict[int, GameBookEntry] = Field(
        default_factory=dict,
        description="the explorer's answer for the positions this game stood in, keyed by "
        "the ply *before* which the position sits — so the key is how many moves have been "
        "played, and it is the position on the board at that point. A key exists only where "
        "at least two of the owner's games reached the position, which is the explorer's own "
        "definition of book; the overwhelming majority of positions are reached by one game "
        "and carry no key at all rather than an empty one, so a typical game has entries for "
        "its opening and nothing after. Shipped with the game rather than fetched per "
        "position, because stepping through a game must not be a request per ply. The keys "
        "are strings in JSON, as every integer-keyed mapping is",
    )
    openings: list[GameOpening] = Field(
        default_factory=list,
        description="every position along the game the opening book names, root first; the "
        "opening at a ply is the last entry at or before it",
    )


# --- accounts -------------------------------------------------------------


class AccountResponse(Payload):
    """`services.accounts.account_payload`: one username the owner plays under."""

    id: int
    platform: Platform
    username: str
    display_name: str | None = None
    is_owner: bool = True
    games: int = Field(default=0, description="stored games this account is a player in")
    created_at: datetime | None = None


class AccountCreate(Input):
    """Register an account. Registering also repairs the games it already played in."""

    platform: Platform
    username: str = Field(min_length=1, max_length=64)
    display_name: str | None = Field(default=None, max_length=128)


class Reconciliation(BaseModel):
    """What a repair filled in, and what it could not: games nobody is a player in."""

    linked: int = Field(default=0, description="game sides that gained their account link")
    colored: int = Field(default=0, description="games that gained an owner colour")
    unclaimed: int = Field(default=0, description="games left with no owner colour at all")


class AccountRegistered(BaseModel):
    account: AccountResponse
    reconciled: Reconciliation


# --- import ---------------------------------------------------------------


class SyncSchedule(BaseModel):
    """How often every connected account is synced on its own. Null: never."""

    minutes: int | None
    disabled_sources: list[Literal["lichess", "chesscom", "fics"]] = Field(default_factory=list)


class SyncScheduleUpdate(Input):
    """The same, as the import page posts it: a number to switch on, null to switch off."""

    minutes: int | None = Field(default=None, ge=1)
    disabled_sources: list[Literal["lichess", "chesscom", "fics"]] | None = None


class ImportRequest(Input):
    """The options an import adapter takes. An adapter ignores the ones it does not use."""

    username: str | None = None
    path: str | None = None
    text: str | None = Field(default=None, description="PGN text, for the `pgn` source")
    since: str | None = Field(default=None, description="resume from this cursor")
    max_games: int | None = Field(default=None, ge=1)
    analyze: bool = Field(
        default=True, description="queue the analysis pass over each game as it lands"
    )
    mine: bool = Field(
        default=True,
        description="the games are the owner's own; false stores them as somebody else's "
        "(`pgn` only — a sync's games are the account's by definition)",
    )
    wait: bool = Field(default=False, description="run the sync inline and return the finished job")

    def options(self) -> dict[str, Any]:
        """Only the flags that were given, so an adapter sees its own defaults."""
        given = self.model_dump(exclude={"wait"}, exclude_none=True)
        # `analyze` and `mine` are plain bools, so they are never "not given" the way the
        # rest are: each travels only when it is switched off, which leaves every adapter's
        # own default in charge, exactly as it was before the flag existed.
        for flag in ("analyze", "mine"):
            if given.get(flag) is not False:
                given.pop(flag, None)
        return {key: value for key, value in given.items() if value != ""}


class ImportJobResponse(Row):
    id: int
    source: Source
    account_id: int | None = None
    status: JobStatus
    cursor: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    games_seen: int = 0
    games_imported: int = 0
    games_skipped: int = 0
    games_blocked: int = 0
    games_failed: int = 0
    errors: list[dict[str, Any]] = Field(default_factory=list)
    message: str | None = None


class ImportJobList(BaseModel):
    """One page of the sync history.

    An object rather than the bare array this used to be: the table under it pages, and a
    pager cannot say "page 2 of 7" without being told how many jobs there are.
    """

    jobs: list[ImportJobResponse]
    total: int
    limit: int
    offset: int


class ImportStarted(BaseModel):
    """What a triggered sync answers with. The job row is the record of what happened."""

    source: str
    status: str
    job_id: int | None = None
    job: ImportJobResponse | None = None


class ImportCancelling(BaseModel):
    """The stop signal was taken; the run ends after the game it is on.

    `status` is what the row says at this moment, which is still `running` — the loop has
    not reached its next check yet. `import.finished` is the frame that says `cancelled`,
    and the job row is what it was when it stopped.
    """

    job_id: int
    source: str
    status: JobStatus


# --- analysis -------------------------------------------------------------


class AnalysisRequest(Input):
    """Ask for one run, the way the game's Analyse dialog does. Exactly one of `game_id` and `fen`.

    Always a requested run: it jumps the import queue, and there is no priority to pass
    because nothing a person asks for from here should wait behind a backfill. The run
    stops each move at one limit — `nodes`, `depth` or `seconds` — and giving none takes
    the `analysis_nodes` setting; giving two is refused, because a search that stops at
    whichever comes first is not what either number on the dialog promised.
    """

    game_id: int | None = None
    fen: str | None = None
    ply_start: int | None = Field(default=None, ge=0)
    ply_end: int | None = Field(default=None, ge=0)
    engine_id: int | None = Field(
        default=None, description="any enabled UCI engine; omitted, the analysis role's"
    )
    multipv: int | None = Field(
        default=None, ge=1, le=5, description="lines kept per position; omitted, `analysis_multipv`"
    )
    nodes: int | None = Field(default=None, ge=1, description="nodes per move")
    depth: int | None = Field(default=None, ge=1, description="depth per move")
    seconds: float | None = Field(default=None, gt=0, description="seconds per move")
    elos: list[int] | None = Field(
        default=None,
        description="Maia levels for this run alone; omitted, it uses the configured ones",
    )
    maia: bool | None = Field(
        default=None,
        description="whether this run also asks the human-move model; omitted, "
        "`maia_on_analysis` decides",
    )

    @model_validator(mode="after")
    def _paired_ply_range(self) -> AnalysisRequest:
        if (self.ply_start is None) != (self.ply_end is None):
            raise ValueError("ply_start and ply_end have to be given together")
        return self

    @model_validator(mode="after")
    def _one_limit(self) -> AnalysisRequest:
        given = [name for name in ("nodes", "depth", "seconds") if getattr(self, name) is not None]
        if len(given) > 1:
            raise ValueError(f"a run stops at one limit, not {' and '.join(given)}")
        return self

    @property
    def ply_range(self) -> tuple[int, int] | None:
        if self.ply_start is None or self.ply_end is None:
            return None
        return self.ply_start, self.ply_end


class BatchAnalysisRequest(Input):
    """Enqueue one pass over each of several games.

    Its own body rather than a third alternative on `AnalysisRequest`, because a batch
    does not answer with a run: a route here declares one response shape, and a `game_ids`
    field that silently changed what a 202 carries is a thing neither the OpenAPI schema
    nor the typed client could describe.

    No ply range and no FEN: a window belongs to one game, and a position is one run. No
    engine, limit or priority either: this is the Games table's "Queue analysis", which
    queues the same import pass a new game gets, at the budget the Settings page shows —
    a selection of five hundred games must not jump ahead of what a person asked for.
    """

    game_ids: list[int] = Field(min_length=1, max_length=MAX_BATCH_GAMES)

    @model_validator(mode="after")
    def _distinct_games(self) -> BatchAnalysisRequest:
        # A selection cannot hold the same game twice, so a repeat is a client bug rather
        # than a request for two identical runs. Dropped, not refused, and in the order
        # the batch was asked for.
        self.game_ids = list(dict.fromkeys(self.game_ids))
        return self


class MaiaFillRequest(Input):
    """Fill in the Maia levels the library was never analysed at.

    No games given means every analysed game, which is what the Analysis page sends: the
    point of the button is a library that speaks for the same set of humans throughout.
    """

    game_ids: list[int] | None = Field(
        default=None, description="omit for every analysed game", min_length=1
    )


class MaiaFillReceipt(Payload):
    """What a fill queued, and how much of the library needed nothing.

    `already_complete` counts the games that have every configured level — including the
    ones whose fill is still in the queue from an earlier press, so pressing twice queues
    the work once.
    """

    queued: int = 0
    already_complete: int = 0


class MaiaFillStatus(Payload):
    """What the fill button shows before anybody presses it."""

    missing_games: int = 0
    configured: list[int] = Field(default_factory=list)


class QueuedRun(BaseModel):
    """One game of a batch that is now in the queue, and the run that will work it."""

    game_id: int
    run_id: int


class RefusedGame(BaseModel):
    """One game of a batch that is not, and what the enqueue path said about it."""

    game_id: int
    reason: str


class BatchAnalysisResponse(BaseModel):
    """What a batch queued and what it would not, in the order the ids were given.

    A refusal is per game — an id that is not there — and never the batch's: everything
    else queued anyway, which is the whole point of asking for them together.
    """

    queued: list[QueuedRun] = Field(default_factory=list)
    refused: list[RefusedGame] = Field(default_factory=list)


class BackfillPreview(BaseModel):
    """How many games a backfill would queue if it were started now.

    What the button reads to label itself and to switch itself off: `pending` at zero means
    every game already has a live analysis pass and there is nothing to ask for.
    """

    pending: int


class BackfillReceipt(BaseModel):
    """What a backfill put in the queue, and how deep the full-game queue is now.

    `queued` counts only this call's rows; `outstanding` is every queued and running
    full-game pass, so a second press while the first pass is still draining reports a
    small `queued` and a large `outstanding`.
    """

    queued: int
    outstanding: int


class BackfillCancelled(BaseModel):
    """How many queued runs the stop button took back, and what is left working.

    `outstanding` is rarely zero: the runs a worker had already claimed are left to finish
    — see `analysis.cancel_queued`.
    """

    dropped: int
    outstanding: int


class RunCancelled(BaseModel):
    """Whether the stop button took a run back. False: it had already finished or failed."""

    cancelled: bool


class QueueCleared(BaseModel):
    """How many queued runs the whole-queue reset took back, and what is left working.

    Wider than `BackfillCancelled`, which takes back only import passes: `dropped` covers
    every shape of run — requested, windowed, full-game, Maia-fill alike. `outstanding` is
    what a worker had already claimed, left to finish — see
    `analysis.clear_queue`.
    """

    dropped: int
    outstanding: int


class CoverageLevel(Payload):
    """One Maia level and how many games carry it."""

    elo: int
    games: int = 0


class CoverageMaia(Payload):
    """Which Maia levels the library carries, against the ones configured now.

    `games_with_any` and `per_level` are two different readings and a page needs both: a
    library analysed while Maia was centred on each game's own rating has Maia everywhere
    and none of it at the level the owner is asking about today. Those levels are
    `orphan_levels`, and `missing_games` is what the fill button would queue.
    """

    configured: list[int] = Field(default_factory=list)
    games_with_any: int = 0
    per_level: list[CoverageLevel] = Field(default_factory=list)
    missing_games: int = 0
    orphan_levels: list[CoverageLevel] = Field(default_factory=list)


class CoverageEstimates(Payload):
    """What finishing the library would cost, in engine-seconds, from this deployment's own history.

    Raw seconds of work rather than of waiting: `concurrency` is how many of them run at
    once, so the wall-clock answer is the one divided by the other. Null where too few
    finished runs carry the budget configured now to average — a made-up number on this
    page is worse than an empty space.

    Each estimate includes matching work already queued or running, so it remains a useful
    remaining-time estimate after a backfill is pressed. `analysis_seconds` is sampled only
    from import passes at the node budget configured now: a requested run at depth 30 says
    nothing about what the next backfill costs. `maia_seconds` prices the other button, the
    fill: measured off finished `maia_only` runs, which cost what asking the human-move
    model costs and nothing like what a search does.
    """

    analysis_seconds: float | None = None
    maia_seconds: float | None = None
    concurrency: int = 1


class AnalysisCoverage(Payload):
    """The whole library's analysis state, as the Analysis page reads it.

    `no_pass` and `analysed` partition the library and add up to `total`. `missing` is what
    a backfill would queue now, which is not quite `no_pass`: a game whose pass is already
    queued has none yet and is not missing one.
    """

    total: int = 0
    analysed: int = 0
    no_pass: int = 0
    missing: int = 0
    failed: int = 0
    maia: CoverageMaia = Field(default_factory=CoverageMaia)
    estimates: CoverageEstimates = Field(default_factory=CoverageEstimates)


class RetryFailedRequest(Input):
    """Which failed runs to pick back up. Empty means every one of them."""

    run_ids: list[int] | None = Field(
        default=None, description="the failed runs to retry; omitted means all of them"
    )


class RetryFailedReceipt(Payload):
    """What a retry queued, and how many failures it did not turn into a run.

    `skipped` counts a game whose pass has since succeeded, a second failure over a game
    already being retried, and a run over a bare FEN, which names no game to re-analyse.
    """

    queued: int = 0
    skipped: int = 0


class RunResponse(Row):
    id: int
    game_id: int | None = None
    fen: str | None = None
    engine_id: int | None = None
    status: RunStatus
    # The limit each move's search stopped at. A requested run carries exactly one of the
    # three; an import pass carries `nodes`. What a badge prints comes from these, not from
    # a name for the pass.
    depth: int | None = None
    nodes: int | None = None
    seconds: float | None = None
    multipv: int = 1
    ply_start: int | None = None
    ply_end: int | None = None
    priority: int = 0
    attempts: int = 0
    # A pass that asks the human-move model and nothing else. It borrows the analysis role's
    # engine and an import pass's place in the queue, so neither says what the run did:
    # `maia_only` is what tells a fill from an analysis pass.
    maia_only: bool = False
    # Whether this run's search is followed by a human-move pass, as it was settled when the
    # run was queued: what the caller asked for, or `maia_on_analysis` at that moment.
    maia: bool = True
    maia_elos: list[int] | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: str | None = None
    stderr: str | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def requested(self) -> bool:
        """Somebody asked for this run, rather than an import or a backfill queuing it.

        Said outright rather than left to `priority > 0` in every client, because the
        band a correspondence task sits in is a detail of the queue and not something a
        badge should have to know.
        """
        return self.priority > 0


class MoveEvalResponse(Row):
    ply: int
    move_uci: str | None = None
    move_san: str | None = None
    eval_before_cp: int | None = None
    eval_before_mate: int | None = None
    eval_after_cp: int | None = None
    eval_after_mate: int | None = None
    win_before: float | None = None
    win_after: float | None = None
    win_loss: float | None = None
    classification: Classification | None = None
    best_move_uci: str | None = None
    best_lines: list[dict[str, Any]] | None = None
    maia_policy: dict[str, Any] | None = None


class QueueDestination(Payload):
    """`services.runners.queue_destinations`: one place the backlog can be worked.

    A run with no engine, or one whose engine is switched off, counts as `local` — that is
    where the worker's fallback sends it, whatever it was queued against.
    """

    destination: str = Field(description="local | runner")
    runner_id: int | None = None
    name: str
    connected: bool = True
    slots: int | None = None
    queued: int = 0
    running: int = 0
    streams: int = 0


class QueuePaused(BaseModel):
    """What `/queue/pause` and `/queue/resume` answer: the switch, and the depth it acts on.

    The depth comes back with the flag because the two are one sentence — "paused, with
    seven waiting" — and a client that had to read them from two calls could show a queue
    that is stopped and moving at once.
    """

    paused: bool
    queued: int
    running: int


class QueueStatus(BaseModel):
    queued: int
    running: int
    paused: bool = Field(
        default=False, description="whether the workers are stopped from claiming new runs"
    )
    workers: bool = Field(description="whether this process is draining the queue")
    busy: int = Field(default=0, description="runs executing in this process right now")
    destinations: list[QueueDestination] = Field(
        default_factory=list, description="the same backlog, split by where it will be run"
    )


class PositionAnalysisRequest(Input):
    fen: str
    nodes: int = Field(default=200_000, ge=1, le=50_000_000)


class PositionAnalysis(Payload):
    """`services.analysis.analyze_position`: a bounded synchronous "what if"."""

    fen: str
    engine_id: int | None = None
    engine_name: str | None = None
    depth: int | None = None
    nodes: int | None = None
    cp: int | None = None
    mate: int | None = None
    win_percent: float | None = None
    best_move: dict[str, Any] | None = None
    lines: list[dict[str, Any]] = Field(default_factory=list)


# --- maia -----------------------------------------------------------------


class PracticeStrength(Payload):
    """The ratings an engine declares it can be held to (`UCI_Elo`'s own bounds)."""

    min: int
    max: int
    default: int


class PracticeEngine(Payload):
    engine_id: int
    name: str
    runner_id: int | None = None
    available: bool
    reason: str | None = None
    # None when the engine does not declare `UCI_LimitStrength` and `UCI_Elo`: it plays at
    # full strength and the picker offers no rating.
    strength: PracticeStrength | None = None


class PracticeMaia(Payload):
    available: bool
    reason: str | None = None


class PracticeMovetime(Payload):
    default: int
    min: int
    max: int


class PracticeOpponents(Payload):
    """`services.practice.PracticeBroker.opponents`: who a practice game can be against."""

    engines: list[PracticeEngine] = Field(default_factory=list)
    default_engine_id: int | None = None
    maia: PracticeMaia
    movetime_ms: PracticeMovetime


class PracticeMoveRequest(Input):
    """The engine's reply in a position. `engine_id` omitted takes the analysis role's."""

    fen: str = Field(min_length=1)
    engine_id: int | None = None
    elo: int | None = Field(
        default=None, ge=1, description="clamped to the engine's declared UCI_Elo range"
    )
    movetime_ms: int = Field(default=1000, ge=100, le=10_000)


class PracticeMoveResponse(Payload):
    uci: str
    san: str
    engine_id: int
    engine: str
    runner_id: int | None = None
    # The rating the engine was held to, after clamping; null at full strength.
    elo: int | None = None
    movetime_ms: int


class MaiaPolicyRequest(Input):
    """Ask the human-move model about a position the analysis board made up.

    Only `fen` is required: the level defaults to the deployment's target elo, the width to
    what a batch pass stores, and no `rollout_plies` means the policy alone.
    """

    fen: str = Field(min_length=1)
    elo: int | None = Field(
        default=None, ge=1, description="clamped to what the build can answer for"
    )
    elos: list[int] | None = Field(
        default=None,
        description="several levels in one query; omitted, the deployment's configured ones",
    )
    moves: int | None = Field(default=None, ge=1, le=10, description="policy entries wanted")
    rollout_plies: int = Field(
        default=0, ge=0, le=20, description="0 for no rollout; both sides play at `elo`"
    )


class MaiaPredictions(Payload):
    """The predictions stored in the library, for the delete under Maia's switch."""

    positions: int = Field(description="positions that carry at least one prediction")
    bytes: int = Field(description="what the predictions take in the library file")


class MaiaPredictionsDeleted(MaiaPredictions):
    """What was deleted, counted as in `MaiaPredictions`."""

    compacted: bool = Field(
        description="false if the library file kept its size, because the disk was too full or "
        "the library too busy; `blunderbase db compact` shrinks it later"
    )


class MaiaModelSize(Payload):
    """One size of the built-in Maia, as the Maia team publishes it."""

    size: str = Field(description="`small`, `medium` or `large`")
    bytes: int = Field(description="what the download takes")
    guessed: float = Field(description="share of real moves it puts first, 0 to 1")
    page: str = Field(description="the model's page at Hugging Face")


class MaiaDownload(Payload):
    """The download that is running."""

    size: str
    received: int
    bytes: int


class MaiaElsewhere(Payload):
    """The machine the games are analysed on, where it is not this one."""

    name: str
    browser: bool = Field(description="it is the engine inside a browser tab")


class MaiaModelResponse(Payload):
    """`services.maia_model.status`: setting up the built-in Maia, and how far that is."""

    sizes: list[MaiaModelSize]
    installed: str | None = Field(description="the size that answers for human moves now")
    other_engine: str | None = Field(
        description="the owner's own Maia engine, where that one answers instead"
    )
    elsewhere: MaiaElsewhere | None = Field(
        description="set where the games are analysed on another machine, so that Maia cannot "
        "be set up on this one"
    )
    download: MaiaDownload | None
    error: str | None = Field(
        description="why the last download did not arrive: `network`, `damaged`, `disk_full`, "
        "`disk` or `failed`"
    )


class MaiaModelRequest(Input):
    size: str


class MaiaModelSpeed(Payload):
    """Seconds per game of forty moves, measured on this machine, by size."""

    seconds: dict[str, float]


class MaiaPolicyResponse(Payload):
    """`services.maia_live.live_policy`: what a human at `elo` plays here, and next.

    `elo` is the level the engine really used — the clamped request for a build that takes
    one, the level its weights are for where a fixed-weights build names them, and `null`
    where such a build never says which human it plays as (the panel then shows no number
    rather than the one nobody honoured). `p` is absent from an entry whose build publishes
    no policy figure, exactly as in the stored `MoveEval.maia_policy` blob.
    """

    elo: int | None = None
    policy: list[dict[str, Any]] = Field(default_factory=list)
    rollout: list[dict[str, Any]] = Field(default_factory=list)
    levels: dict[str, Any] = Field(
        default_factory=dict,
        description="one {elo, policy, rollout} per level asked about, keyed by the level; "
        "the top-level fields are the first of these",
    )


# --- explorer -------------------------------------------------------------


class ExplorerResponse(Payload):
    """`services.explorer.opening_explorer`."""

    fen: str | None = None
    eco: str | None = None
    color: Color | None = None
    side_to_move: Color | None = None
    path: list[dict[str, Any]] = Field(default_factory=list)
    root_ply: int | None = None
    opening: dict[str, Any] | None = Field(
        default=None,
        description="what the vendored book calls this position — `eco`, `name` and the "
        "`ply` the name was found at. The book stops naming positions three to five plies "
        "in, so with a `line` the name is the deepest *ancestor* it knows and `ply` says "
        "which one; without a line only the position itself is looked up and `ply` is null. "
        "Null when the book names nothing along the way",
    )
    totals: dict[str, Any] = Field(default_factory=dict)
    moves: list[dict[str, Any]] = Field(
        default_factory=list,
        description="one entry per continuation (`services.explorer._node`): frequency, "
        "score, average win percentage given away, and `eco`/`name` — what the vendored "
        "book calls the position *this move reaches*. Null far more often than not: a name "
        "is reported only when that child position is itself in the book, never inherited "
        "from the parent, because the book stops naming positions three to five plies in "
        "and inheriting would repeat the same string down every row after that. `note` is "
        "the owner's own newest note on that same child position — `{id, text, shapes}`, the "
        "text whole rather than shortened and empty on a note that is only a drawing, and "
        "null where they have written and drawn nothing",
    )
    main_line: list[dict[str, Any]] = Field(default_factory=list)
    book_depth: int = Field(
        default=0,
        description="plies from the queried position that at least two of the owner's "
        "games played *end to end*, not merely one position at a time. Each step of "
        "`main_line` is still chosen from the games standing in that position, so its "
        "`games` count can be higher than the number that played the whole line",
    )
    leaves_book_with: dict[str, Any] | None = Field(
        default=None,
        description="the move the games that got to `book_depth` played next — the first "
        "improvisation. Null when every one of them ended there",
    )
    leaves_book_because: str | None = None


class PositionOccurrence(Payload):
    """One game that reached the queried position."""

    game: GameSummary
    ply: int
    move_number: int | None = None
    move_uci: str | None = None
    move_san: str | None = None
    win_loss: float | None = None
    classification: Classification | None = None


# --- stats ----------------------------------------------------------------


class StatsResponse(Payload):
    """One aggregation. The keys beyond these are the dimension's own."""

    dimension: str
    since: datetime | None = None
    until: datetime | None = None


class StatsDashboardResponse(Payload):
    """Every Stats-page aggregation over one server-anchored window."""

    anchor: datetime
    since: datetime | None = None
    # None on all time, which has no upper bound: one at the anchor would drop undated games.
    until: datetime | None = None
    dimensions: dict[str, StatsResponse]


class ComparisonResponse(Payload):
    """`services.stats.compare_periods`."""

    dimension: str
    then: dict[str, Any]
    now: dict[str, Any]
    delta: dict[str, Any]


class ProfileResponse(Payload):
    """`services.games.get_player_profile`."""

    accounts: list[dict[str, Any]] = Field(default_factory=list)
    ratings: list[dict[str, Any]] = Field(default_factory=list)
    volume: dict[str, Any] = Field(default_factory=dict)


class MomentResponse(Payload):
    """One of the worst recent moments, with the position and the better move."""

    game: GameSummary
    ply: int
    move_number: int | None = None
    san: str | None = None
    uci: str | None = None
    classification: Classification | None = None
    win_loss: float | None = None
    phase: str | None = None
    piece: str | None = None
    fen: str | None = None
    best_move_uci: str | None = None
    best_move_san: str | None = None
    # None when the run kept no line to read a kind off.
    kind: ErrorKind | None = None
    run_id: int | None = None


class BlunderResponse(MomentResponse):
    """One of the blunders behind a row of the Stats page."""

    # Seconds on the owner's clock once the move was played; None for a game without clock times.
    clock_left: float | None = None


class BlunderListResponse(BaseModel):
    """A page of them, and how many there are: the count on the row."""

    total: int
    blunders: list[BlunderResponse]


class DimensionList(BaseModel):
    dimensions: list[str]
    planned: list[str]


# --- engines --------------------------------------------------------------


class EngineResponse(Row):
    id: int
    # `name` is the engine's identity — unique, and for a runner's engine written by its
    # yaml. `display_name` is the owner's label for it, and `label` is what every screen
    # shows: the display name, else the name (`Engine.label`).
    name: str
    display_name: str | None = None
    label: str
    kind: EngineKind
    path: str
    version: str | None = None
    options: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True
    created_at: datetime
    # The runner whose engine this is, None for one on this host. It comes with the row, so a
    # page never has to conclude "local" from a runner list that is older than the engine.
    runner_id: int | None = None
    # None means `path` is a path on some filesystem. A scheme — `wasm` — means it is not,
    # and the UI has to say where the engine lives ("in this browser") instead of showing
    # `wasm:stockfish-18` as though it were a file. Derived here so no client has to parse
    # the path to find out, which would be one more copy of the vocabulary.
    path_scheme: str | None = None
    # Why this engine cannot start here, in a sentence — its binary or model is no longer
    # at `path` — or None. Only for an engine on this host with a real path: a runner's
    # path is on another filesystem, and a `wasm:` one is not a path. The same sentence
    # `GET /engines/roles` gives for the role the engine holds, so the page can show it on
    # the engine, where the path is edited, whether or not it is assigned to anything.
    problem: str | None = None

    @model_validator(mode="after")
    def _scheme(self) -> EngineResponse:
        from backend.services.engines import path_scheme

        self.path_scheme = path_scheme(self.path)
        return self

    @model_validator(mode="wrap")
    @classmethod
    def _problem(cls, data: Any, handler: ModelWrapValidatorHandler[EngineResponse]) -> Any:
        """Read off the row itself: a payload that does not say where the engine runs is not
        one of this host's, which the field's default cannot tell apart."""
        from backend.services.engines import missing_binary_reason, path_scheme

        response = handler(data)
        local = getattr(data, "runner_id", "unknown") is None
        if local and path_scheme(response.path) is None:
            response.problem = missing_binary_reason(response.label, response.kind, response.path)
        return response


class EngineCreate(Input):
    name: str = Field(min_length=1, max_length=64)
    path: str = Field(min_length=1, max_length=512)
    kind: EngineKind = EngineKind.UCI
    options: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True


class EngineUpdate(Input):
    """Only the fields that are present are changed.

    `display_name` is the only one a runner's engine accepts; blank or null clears it, and
    the engine reads as its `name` again.
    """

    name: str | None = Field(default=None, min_length=1, max_length=64)
    display_name: str | None = Field(default=None, max_length=64)
    path: str | None = Field(default=None, min_length=1, max_length=512)
    kind: EngineKind | None = None
    options: dict[str, Any] | None = None
    enabled: bool | None = None

    def changes(self) -> dict[str, Any]:
        """A field that was sent is applied; one that was left out is not touched."""
        return self.model_dump(exclude_unset=True)


class EngineDeleteResponse(BaseModel):
    """How many of its queued runs had nowhere left to run and were dropped with it."""

    unqueued: int


class ProbeRequest(Input):
    path: str = Field(min_length=1, max_length=512)
    kind: EngineKind = EngineKind.UCI


class ProbeResponse(Payload):
    """What a binary said about itself when it was asked to identify."""

    name: str | None = None
    author: str | None = None
    options: list[dict[str, Any]] = Field(default_factory=list)


class SampleRequest(Input):
    """The test-run button: one position, a budget sized for someone waiting on it."""

    fen: str | None = None
    nodes: int = Field(default=200_000, ge=1, le=50_000_000)
    multipv: int = Field(default=3, ge=1, le=10)
    ratings: list[int] | None = Field(default=None, description="Maia rating levels to ask about")


class SampleResponse(Payload):
    engine_id: int
    engine_name: str
    kind: EngineKind
    fen: str
    elapsed_ms: int
    depth: int | None = None
    nodes: int | None = None
    cp: int | None = None
    mate: int | None = None
    best_move: dict[str, Any] | None = None
    lines: list[dict[str, Any]] | None = None
    policy: dict[str, Any] | None = None


class RoleStatusResponse(BaseModel):
    """One role and the engine assigned to it — `services.engines.role_status`.

    `configured` separates "the owner has not chosen an engine for this", which is a shape
    and not a fault, from "they chose one and it cannot run", which always names it.
    `apart` is a Maia that works but is on another machine than the analysis engine.
    """

    role: EngineRole
    engine_id: int | None = None
    engine_name: str | None = None
    available: bool = False
    configured: bool = False
    reason: str | None = None
    apart: bool = False


class EngineRoles(Input):
    """The assignment to write. A key that was not sent is left alone.

    `null` is a real value here and means "unassign", which is why absence has to mean
    something else: a form that saves one dropdown must not clear the other.
    """

    analysis: int | None = None
    human: int | None = None

    def changes(self) -> dict[str, int | None]:
        return self.model_dump(exclude_unset=True)


class EngineRolesResponse(BaseModel):
    """What runs what: one status per role, in ANALYSIS, HUMAN order.

    Two roles because there are two different questions — what the best move was, and what
    a person would have played — and one engine seldom answers both. See
    `db.enums.EngineRole`.
    """

    roles: list[RoleStatusResponse] = Field(default_factory=list)


# --- notes ----------------------------------------------------------------


class LineResponse(Payload):
    """`services.notes.line_payload`: one kept variation off a game.

    `sans` is derived at read time rather than stored — see the service — so it can never
    disagree with the game the line hangs off.
    """

    id: int
    game_id: int
    base_ply: int = 0
    moves: list[str] = Field(default_factory=list)
    sans: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    notes: list[NoteResponse] = Field(default_factory=list)


class LineCreate(Input):
    """The variation to keep: where it branches from, and how it went."""

    game_id: int
    base_ply: int = Field(default=0, ge=0)
    moves: list[str] = Field(min_length=1)


class LineShorten(Input):
    """How many of a kept line's moves stay."""

    length: int = Field(ge=1)


class NoteShape(Input):
    """An arrow drawn on a note's board, or a circle where `dest` is null."""

    orig: str = Field(description="the square it starts on, e.g. `e2`")
    dest: str | None = None
    brush: Literal["green", "red", "blue", "yellow"]


class NoteResponse(Payload):
    """`services.notes.note_payload`.

    Permissive rather than strict because the anchors come resolved: the FEN of the
    position, a small summary of the game and the whole line ride along, so a client that
    renders a note never has to fetch the three things it is about.
    """

    id: int
    #: Empty on a note that is only symbols or only a drawing.
    text: str
    tags: list[str] = Field(default_factory=list)
    #: The signs on the move it was written on (`services.note_symbols`), which belong to
    #: that move alone: empty in a list asked for by position.
    symbols: list[str] = Field(default_factory=list)
    shapes: list[NoteShape] = Field(default_factory=list)
    game_id: int | None = None
    position_id: int | None = None
    line_id: int | None = None
    ply: int | None = None
    #: It was saved from the Board and keeps every line of it: `POST /live/open` puts it back.
    has_board: bool = False
    #: Its variation was unpinned or its move taken back: `ply` names another move of the
    #: game now (`services.notes.strays`), and the note takes no symbols or shapes.
    stray: bool = False
    source: str = "web"
    fen: str | None = None
    line: LineResponse | None = None
    game: dict[str, Any] | None = None
    #: The move it was written on, labelled — `services.notes.note_move`. Null where there
    #: is no move to name: the starting position, a note about a game as a whole, or a stray.
    move: dict[str, Any] | None = None
    #: How many of the owner's games pass through the note's position, and how many model
    #: games do. Both 0 for a note on a position no stored game ever reached.
    position_games: int = 0
    position_reference_games: int = 0
    #: The note's public link, `/s/<id>-<signature>` (`services.note_links`), with
    #: `public_url` in front where that is configured. `/game` after it opens the note
    #: inside its game. Only the `/notes` routes fill it in, and only while
    #: link previews are on: a note embedded in anything else says null.
    share_url: str | None = None
    created_at: datetime
    updated_at: datetime


class NoteLineInput(Input):
    """A variation a note is being written about, persisted before the note is."""

    game_id: int
    base_ply: int = Field(default=0, ge=0)
    moves: list[str] = Field(min_length=1)


class NoteCreate(Input):
    """A note and as much of a position as the writer could name.

    Every anchor is optional and they compose; `from_live` fills in whatever the caller did
    not name from the board the coach and the owner are looking at.

    Text, a symbol or a shape, any one of them is enough; symbols need a move to stand on
    and shapes a position (`services.notes.save_note`).
    """

    text: str = ""
    tags: list[str] = Field(default_factory=list)
    symbols: list[str] = Field(default_factory=list)
    shapes: list[NoteShape] = Field(default_factory=list)
    game_id: int | None = None
    fen: str | None = None
    ply: int | None = Field(default=None, ge=0)
    line_id: int | None = None
    line: NoteLineInput | None = None
    source: NoteSource = NoteSource.WEB
    from_live: bool = False
    keep_board: bool = Field(
        default=False,
        description="Keep the Board with the note, every line on it, standing at the note's "
        "position. Without effect where that position is not on the Board.",
    )


class NoteUpdate(Input):
    """What is left out stays as it was; an empty string or list clears it. Clearing the
    last thing on a note, its tags included, is a 422: that is a DELETE."""

    text: str | None = None
    tags: list[str] | None = None
    symbols: list[str] | None = None
    shapes: list[NoteShape] | None = None


class TagCount(BaseModel):
    tag: str
    notes: int


class OwnSymbol(Input):
    """A sign of the owner's own beside the shared ones, and what it stands for."""

    sign: str = Field(description="1 to 3 characters without a space")
    meaning: str = Field(description="1 to 40 characters")


class SymbolCount(BaseModel):
    symbol: str
    notes: int


class NoteSymbols(BaseModel):
    own: list[OwnSymbol] = Field(description="the owner's own signs, in the order they were added")
    pinned: list[str] = Field(description="the signs on the note box beside `!` to `??`")
    used: list[SymbolCount] = Field(
        description="every symbol a note carries, most used first; one removed from `own` "
        "stays here while a note still has it"
    )


class NoteSymbolsUpdate(Input):
    """Either list, whole; one left out stays as it is. Notes keep a sign removed from `own`."""

    own: list[OwnSymbol] | None = None
    pinned: list[str] | None = None


# --- reference explorer ----------------------------------------------------


class ReferencePlayer(Payload):
    """A side of a reference game. `?` where the PGN did not say who it was."""

    name: str = "?"
    rating: int | None = None


class ReferenceOpening(Payload):
    """What Lichess calls the position, when it calls it anything."""

    eco: str | None = None
    name: str | None = None


class ReferenceTotals(Payload):
    """The position's own record. Counts, not percentages — the page derives those."""

    games: int = 0
    white: int = 0
    draws: int = 0
    black: int = 0


class ReferenceMove(Payload):
    """One continuation in the reference database, with how the games after it went."""

    uci: str = ""
    san: str = ""
    games: int = 0
    white: int = 0
    draws: int = 0
    black: int = 0
    # Masters answers with the players' average rating and the rated pools with the
    # opponents'; both mean "how strong were the people who played this", and neither is
    # always there.
    average_rating: int | None = None
    # What the vendored book calls the position this move reaches — the child's own name,
    # never inherited from the parent, exactly as `ExplorerResponse.moves` reports it.
    # Null on most rows past an opening's first few moves, because the book stops there.
    eco: str | None = None
    name: str | None = None


class ReferenceTopGame(Payload):
    """A game Lichess offers to show from this position. `winner` is null on a draw."""

    id: str
    white: ReferencePlayer = Field(default_factory=ReferencePlayer)
    black: ReferencePlayer = Field(default_factory=ReferencePlayer)
    winner: str | None = None
    year: int | None = None
    month: str | None = None
    speed: str | None = None


class ReferenceExplorer(Payload):
    """One position in a reference database: `services.reference.explore`.

    Deliberately the *other* explorer: nothing here is the owner's, nothing is stored, and
    the counts never mix with the ones `/explorer` answers with.
    """

    source: str
    fen: str
    opening: ReferenceOpening | None = None
    totals: ReferenceTotals = Field(default_factory=ReferenceTotals)
    moves: list[ReferenceMove] = Field(default_factory=list)
    top_games: list[ReferenceTopGame] = Field(default_factory=list)


class ReferenceGameMove(Payload):
    """One half-move of a reference game. `ply` counts from zero, as it does everywhere."""

    ply: int
    uci: str
    san: str


class ReferenceGame(Payload):
    """A reference game as it is read: headers, moves, and where to see it in the original."""

    source: str
    id: str
    white: ReferencePlayer = Field(default_factory=ReferencePlayer)
    black: ReferencePlayer = Field(default_factory=ReferencePlayer)
    result: str = "*"
    event: str | None = None
    site: str | None = None
    date: str | None = None
    moves: list[ReferenceGameMove] = Field(default_factory=list)
    lichess_url: str | None = None


class ReferenceImported(Payload):
    """A reference game now in the library: `services.reference.import_game`.

    `created` is false when the library already had it — asking twice opens the same game.
    """

    game: GameSummary
    created: bool


class ReferenceToken(Payload):
    """Whether a Lichess token is stored. The token itself is never answered with."""

    configured: bool = False


class ReferenceTokenUpdate(Input):
    """A token to store. Null or empty takes the stored one away."""

    token: str | None = None


# --- lichess connection ----------------------------------------------------


class LichessConnection(Payload):
    """The owner's Lichess sign-in: `services.lichess_connection.connection`."""

    connected: bool = False
    # Only set when the token came from signing in; a pasted token has no name.
    username: str | None = None
    # Whether the library syncs that account, which the event stream needs.
    synced: bool = False
    stream: Literal["off", "connecting", "live", "rejected"] = "off"


class LichessConnectRequest(Input):
    """Where Lichess should send the browser back to, and where the app goes after."""

    redirect_uri: str
    return_to: str | None = None
    # The desktop app signs in through the person's own browser, which gets a page to
    # close rather than a redirect into an app it has no session for.
    desktop: bool = False


class LichessConnectStarted(Payload):
    """The Lichess approval page to send the browser to."""

    url: str


# --- repertoire ------------------------------------------------------------


class RepertoireMoveResponse(Payload):
    """One move in a repertoire, on its own: `services.repertoire.move_payload`.

    `rank` is the order among the moves answering the same position and 0 is the main
    line, `epd` is the normalised position after the move (which is what makes a
    transposition findable), and `comment` is `""` rather than null when nothing is
    written on it. No `children`, deliberately: this is the shape used where a single node
    is the answer — the tip a line ended on, a move that was just edited — and reporting
    an empty list there would say something false about a node that has continuations.
    """

    id: int
    uci: str
    san: str
    comment: str = ""
    rank: int = 0
    epd: str


class RepertoireNode(RepertoireMoveResponse):
    """The same move inside the tree, carrying the moves that answer it in `rank` order."""

    children: list[RepertoireNode] = Field(default_factory=list)


# The one self-referencing model here: the annotation names the class inside its own body,
# so the schema is finished by hand once the name exists.
RepertoireNode.model_rebuild()


class RepertoireTree(Payload):
    """One colour's whole repertoire. `moves` is the first moves from the start position."""

    color: Color
    moves: list[RepertoireNode] = Field(default_factory=list)


class RepertoireLineCreate(Input):
    """A line to add, in UCI, played from the standard start position."""

    ucis: list[str] = Field(min_length=1)


class RepertoireLineAdded(Payload):
    """What adding a line did: how many moves were new, and where the line ends."""

    created: int = 0
    tip: RepertoireMoveResponse


class RepertoireImport(Input):
    """A PGN to replace one colour's repertoire with: one game with variations, or many."""

    pgn: str = Field(min_length=1)


class RepertoireImported(Payload):
    """What an import did: how many moves the repertoire holds now, and how many it lost."""

    color: str
    moves: int
    replaced: int = 0


class RepertoireMoveUpdate(Input):
    """An edit to one move. `comment: null` clears it; leaving it out leaves it alone."""

    comment: str | None = None
    promote: bool = False


# --- position knowledge ---------------------------------------------------


class PositionKnowledgeGames(Payload):
    """The owner's games through the position: the whole count, its score, the newest few.

    `total` and the score are the explorer's totals for the position; `recent` is
    `find_positions`' rows, capped, so `total` can be larger than the list. `score` is the
    owner's points per decided game (0..1), null with nothing decided. `reference_games` is
    how many model games stand in the position too — a count, never a list.
    """

    total: int = 0
    wins: int = 0
    draws: int = 0
    losses: int = 0
    score: float | None = None
    reference_games: int = 0
    recent: list[PositionOccurrence] = Field(default_factory=list)


class PositionRepertoire(Payload):
    """What one colour's repertoire says at the position.

    `moves` are its continuations from here in `rank` order, `comment` is written on the
    move that reached the position (`""` for none) and `line` is the UCI path the tree
    reaches it by — empty at the start position, whose continuations are the first moves.
    """

    color: Color
    line: list[str] = Field(default_factory=list)
    comment: str = ""
    moves: list[RepertoireMoveResponse] = Field(default_factory=list)


class PositionKnowledge(Payload):
    """`services.position_knowledge.position_knowledge`: what the owner already knows here.

    Every part is matched on the normalised position, so a transposition finds the same
    notes, games and preparation as the move order they were written under. `repertoire`
    holds an entry only for a colour whose tree contains the position.
    """

    fen: str
    side_to_move: Color
    notes: list[NoteResponse] = Field(default_factory=list)
    games: PositionKnowledgeGames = Field(default_factory=PositionKnowledgeGames)
    repertoire: list[PositionRepertoire] = Field(default_factory=list)


# --- correspondence -------------------------------------------------------


class CorrespondenceGameCreate(Input):
    """A correspondence game the owner is starting.

    `owner_color` is required and is not a guess: half of what the mode does — whose move
    it is, when the reply is due, which way the tree reads — is that colour, and a
    correspondence handle need not be an account in this library at all. An `iccf_id` makes
    the game a `Source.ICCF` one with that number as its `source_id`; without one it is
    `Source.MANUAL`.
    """

    white: str = Field(min_length=1, max_length=128)
    black: str = Field(min_length=1, max_length=128)
    owner_color: Color
    event: str | None = None
    url: str | None = Field(default=None, description="the game's page on the server")
    iccf_id: str | None = Field(default=None, description="the ICCF game number")
    time_control: str | None = Field(default=None, description="free text, e.g. 10 days/move")
    start_fen: str | None = Field(default=None, description="null is the initial array")
    reply_due: datetime | None = Field(
        default=None, description="when the reply is due, as the server shows it; never computed"
    )
    white_rating: int | None = None
    black_rating: int | None = None


class CorrespondencePgnImport(Input):
    """One PGN, as the server the game is played on exports it, with the moves so far."""

    pgn: str = Field(min_length=1)
    owner_color: Color
    event: str | None = None
    url: str | None = None
    iccf_id: str | None = None
    reply_due: datetime | None = None


class CorrespondenceGameUpdate(Input):
    """What the owner keeps about a game. A field left out is left alone; null clears it."""

    event: str | None = None
    url: str | None = None
    reply_due: datetime | None = None


class CorrespondenceMoveCreate(Input):
    """One move, either side's, in UCI. Illegal here is a 422 and writes nothing."""

    uci: str = Field(min_length=4, max_length=8)


class CorrespondenceFinish(Input):
    """How the game ended. `*` is not a result, and the tree freezes with the game."""

    result: Result
    termination: str | None = None


class CorrespondenceNodeCreate(Input):
    """A move, or a whole line, to put into the tree under one node.

    Exactly one of `uci` and `ucis`: a drag on the board is one move, "send this line to
    the tree" is the list. A move already stored under the walked parent is reused.
    """

    parent_id: int
    uci: str | None = None
    ucis: list[str] | None = None

    @model_validator(mode="after")
    def _one_of(self) -> CorrespondenceNodeCreate:
        if bool(self.uci) == bool(self.ucis):
            raise ValueError("give either uci or ucis, not both and not neither")
        return self


class CorrespondenceNodeUpdate(Input):
    """An edit to one node. A field left out is left alone; null clears it."""

    comment: str | None = None
    mark: str | None = Field(
        default=None, description="good | interesting | dubious | bad | excluded, or null"
    )
    pinned_engine_id: int | None = Field(
        default=None, description="which engine's verdict this node reads; null is deepest"
    )
    conditional: bool | None = None
    collapsed: bool | None = Field(
        default=None,
        description=(
            "fold the lines under this move away on screen; "
            "the one edit a finished game's tree still takes"
        ),
    )
    promote: bool = False


class CorrespondenceScore(Payload):
    """A node's number in its own frame — the side that played the move into it."""

    cp: int | None = None
    mate: int | None = None
    depth: int | None = None
    engine_id: int | None = None
    engine_name: str | None = None


class CorrespondenceEvalRow(Payload):
    """One engine's verdict on one position, from the side to move's point of view."""

    engine_id: int | None = None
    engine_name: str
    engine_version: str | None = None
    cp: int | None = None
    mate: int | None = None
    depth: int | None = None
    nodes: int | None = None
    time_ms: int | None = None
    best_lines: list[dict[str, Any]] | None = None
    history: list[dict[str, Any]] = Field(default_factory=list)
    tablebase: dict[str, Any] | None = None
    stale: bool = Field(
        default=False,
        description="the verdict came from a version of the engine that is no longer installed",
    )
    updated_at: str | None = None


class CorrespondenceSearchRow(Payload):
    """One engine at work on one node, or parked on it.

    Row plus picture: `snapshot` is the worker's last `correspondence.snapshot` for this
    search, merged in so that a pane opened mid-search draws numbers immediately instead of
    waiting for the next one to arrive over `/events`. It is absent for a search that is
    not running here, and for every search once the process has ended.
    """

    id: int
    node_id: int
    game_id: int | None = None
    san: str | None = Field(
        default=None,
        description="the move into the position, in the list of searches only; null on the "
        "game's first position",
    )
    turn: str | None = Field(
        default=None,
        description="whose move it is there, in the list of searches only: the snapshot's "
        "numbers are from this side's point of view",
    )
    engine_id: int | None = None
    engine_name: str | None = None
    kind: str
    status: str
    warm: bool = False
    multipv: int = 1
    run_id: int | None = None
    runner_id: int | None = None
    limit_depth: int | None = None
    limit_nodes: int | None = None
    limit_seconds: int | None = None
    root_moves: list[str] | None = None
    threads: int | None = Field(
        default=None, description="this search's own `Threads`; null is the engine's"
    )
    hash_mb: int | None = Field(
        default=None, description="this search's own `Hash` in MB; null is the engine's"
    )
    created_at: str | None = None
    started_at: str | None = None
    paused_at: str | None = None
    finished_at: str | None = None
    heartbeat_at: str | None = None
    error: str | None = None
    stderr: str | None = Field(default=None, description="a failed engine's dying words")
    snapshot: CorrespondenceSnapshot | None = None


class CorrespondenceSnapshot(Payload):
    """One picture of a running search — the shape `correspondence.snapshot` carries.

    The same vocabulary the analysis board's snapshots speak (`MoveEval.best_lines`, from
    the side to move's point of view), with the search, node and engine named so a page
    can place it without asking anything.
    """

    search_id: int
    node_id: int | None = None
    game_id: int | None = None
    engine_id: int | None = None
    engine_name: str | None = None
    seq: int = 0
    depth: int | None = None
    nodes: int | None = None
    nps: int | None = None
    time_ms: int | None = None
    lines: list[dict[str, Any]] = Field(default_factory=list)


CorrespondenceSearchRow.model_rebuild()


class CorrespondenceSearchCreate(Input):
    """Put one engine on one node, with or without an end to it.

    All three limits left out is the ordinary case: a correspondence search runs until the
    owner has decided, which may be next Tuesday. `root_moves` restricts it to the
    candidates being decided between — UCI, legal in that position, refused if not.

    `kind: "task"` is the other engine mode and takes none of that: a bounded run through
    the analysis queue, with the deployment's node budget and line count, so the only field
    it reads besides `node_id` is `engine_id` — and that one may name a runner's engine.
    """

    node_id: int
    kind: str = Field(
        default="search",
        pattern="^(search|task)$",
        description="`search` is infinite and runs in the correspondence pool; `task` is "
        "bounded and goes through the analysis queue, on this host or on a runner",
    )
    engine_id: int | None = Field(
        default=None,
        description="required for a search; for a task, null is the analysis role's engine",
    )
    multipv: int | None = Field(default=None, ge=1, description="null is the deployment's default")
    limit_depth: int | None = Field(default=None, ge=1)
    limit_nodes: int | None = Field(default=None, ge=1)
    limit_seconds: int | None = Field(default=None, ge=1)
    root_moves: list[str] | None = Field(
        default=None, description="UCI `searchmoves`; null searches everything"
    )
    threads: int | None = Field(
        default=None,
        description="the engine's `Threads` for this search only; null is the engine's own "
        "value, and a runner's engine takes no other",
    )
    hash_mb: int | None = Field(
        default=None, description="the engine's `Hash` in MB, under the same rules"
    )


class CorrespondenceSearchOption(Payload):
    """One engine option a search may set for itself, and what is known about it."""

    own: int | None = Field(default=None, description="the engine's own value")
    last: int | None = Field(
        default=None,
        description="what the last search on this engine was given; null where it was given "
        "nothing and took the engine's own",
    )
    min: int | None = None
    max: int | None = None


class CorrespondenceSearchOptions(Payload):
    """What a search on one engine may set: null for an option that engine does not have."""

    engine_id: int
    cores: int | None = Field(default=None, description="this machine's CPU count")
    threads: CorrespondenceSearchOption | None = None
    hash_mb: CorrespondenceSearchOption | None = None


class CorrespondenceSearchList(Payload):
    """Searches, newest first. `active` is the queued, running and parked ones."""

    searches: list[CorrespondenceSearchRow] = Field(default_factory=list)


class CorrespondenceParked(Payload):
    """One paused search whose process is still here, and what it is holding."""

    search_id: int
    node_id: int
    engine_id: int | None = None
    engine_name: str | None = None
    hash_mb: int | None = Field(
        default=None, description="the search's own `Hash` in MB, else its engine's"
    )


class CorrespondenceHost(Payload):
    """One machine's share of the searching. Only this one, until runners join in."""

    runner_id: int | None = None
    host: str
    slots: int
    in_use: int = 0
    parked: int = 0


class CorrespondenceSearchEngine(Payload):
    """One engine the mode's pickers offer: every enabled UCI engine, this host's and the
    runners'. `default` marks the analysis role's engine, which every picker preselects;
    `search_trouble` says why a *search* cannot run on it (a runner's engine, no board
    driving, a missing binary) and is null where one can — a task can run on any of them."""

    engine_id: int
    name: str
    version: str | None = None
    hash_mb: int | None = None
    default: bool = False
    runner_id: int | None = None
    host: str = "this host"
    search_trouble: str | None = None


class CorrespondenceTasks(Payload):
    """The bounded half of the mode, counted apart from the searches.

    Tasks hold no correspondence slot: each is an `AnalysisRun` in the ordinary queue and
    may be running on a runner on another machine. The strip says how many are out there
    all the same.
    """

    queued: int = 0
    running: int = 0


class CorrespondenceStatus(Payload):
    """The capacity strip: slots, what is in them, what is parked, and where."""

    slots: int
    in_use: int = 0
    queued: int = 0
    paused: int = 0
    tasks: CorrespondenceTasks = Field(default_factory=CorrespondenceTasks)
    parked: list[CorrespondenceParked] = Field(default_factory=list)
    hosts: list[CorrespondenceHost] = Field(default_factory=list)
    engines: list[CorrespondenceSearchEngine] = Field(
        default_factory=list,
        description="every enabled UCI engine the deployment has, this host's first; the "
        "analysis role's carries `default`, and `search_trouble` names the ones a search "
        "cannot run on",
    )


class CorrespondenceNodeResponse(Payload):
    """One node on its own, with nothing that needs the rest of the tree.

    What a create or a patch answers with; the tree adds `own`, `backed`, `evals`,
    `searches`, `flags` and `children`.
    """

    id: int
    game_id: int
    parent_id: int | None = None
    uci: str | None = None
    san: str | None = None
    epd: str
    ply: int
    rank: int = 0
    played: bool = False
    conditional: bool = False
    mark: str | None = None
    glyph: str | None = None
    comment: str = ""
    pinned_engine_id: int | None = None


class CorrespondenceTreeNode(CorrespondenceNodeResponse):
    """The same node inside the tree: its numbers, its engines and its children."""

    fen: str
    turn: Color
    frame: Color = Field(description="whose point of view `own` and `backed` are from")
    own: CorrespondenceScore | None = None
    backed: CorrespondenceScore | None = None
    chosen_engine_id: int | None = Field(
        default=None, description="whose verdict `own` is: the pin, else the deepest"
    )
    evals: list[CorrespondenceEvalRow] = Field(default_factory=list)
    searches: list[CorrespondenceSearchRow] = Field(default_factory=list)
    disagree: bool = False
    stale: bool = Field(
        default=False,
        description="the verdict this node shows is from an engine version that has since "
        "been upgraded",
    )
    task: CorrespondenceTask | None = Field(
        default=None, description="the task queued or running on this position, if there is one"
    )
    flags: dict[str, Any] = Field(default_factory=dict)
    notes: int = Field(
        default=0, description="how many notes are pinned to this position, comment aside"
    )
    children: list[CorrespondenceTreeNode] = Field(default_factory=list)


class CorrespondenceTask(Payload):
    """A bounded run over this node's position: the tree's queue mark and its spinner."""

    search_id: int
    run_id: int | None = None
    status: str = Field(description="queued or running")
    engine_id: int | None = None
    engine_name: str | None = None
    stages: int | None = Field(
        default=None, description="how many stages of expansion this task still owes"
    )
    width: int | None = Field(default=None, description="how many children each stage makes")


CorrespondenceTreeNode.model_rebuild()


class CorrespondenceGameSummary(Payload):
    """One correspondence game as the list page and the game header read it."""

    game_id: int
    white: str
    black: str
    owner_color: Color | None = None
    event: str | None = None
    url: str | None = None
    result: Result
    state: str
    finished: bool = False
    ply_count: int = 0
    move_number: int = 1
    to_move: Color
    your_move: bool = False
    reply_due: str | None = None
    days_left: float | None = None
    root_eval: CorrespondenceScore | None = Field(
        default=None,
        description="the verdict on the position the game stands in, in White's frame",
    )
    current_node_id: int | None = None


class CorrespondenceGameList(Payload):
    """Every correspondence game, your move first and soonest due at the top."""

    games: list[CorrespondenceGameSummary] = Field(default_factory=list)
    counts: dict[str, int] = Field(default_factory=dict)


class CorrespondenceGameDetail(Payload):
    """One game, its whole tree and every search over it, in one payload."""

    game: CorrespondenceGameSummary
    tree: CorrespondenceTreeNode | None = None
    searches: list[CorrespondenceSearchRow] = Field(default_factory=list)


class CorrespondenceNodeAdded(Payload):
    """What adding a move or a line did: how many nodes were new, and where it ends."""

    game_id: int
    created: int = 0
    tip: CorrespondenceNodeResponse


class CorrespondenceExpand(Input):
    """How far to expand a node: how many children per stage, and how many stages.

    `tasks: false` makes the children and sets no engine on them, which is "put these moves
    in the tree" rather than "go and look at them". The marks under the node change both
    numbers as the expansion goes — see the manual's *Tasks and expansion*.
    """

    width: int | None = Field(
        default=None, ge=1, le=5, description="null is the deployment's task line count"
    )
    stages: int = Field(default=1, ge=1, le=3)
    tasks: bool = True
    engine_id: int | None = Field(
        default=None,
        description="the engine every task of this expansion runs on, later stages "
        "included; null is the analysis role's engine",
    )


class CorrespondenceExpansion(Payload):
    """What an expansion or a refresh did: nodes made, tasks queued, and which ones."""

    game_id: int
    created: int = 0
    queued: int = 0
    stale: int | None = Field(
        default=None,
        description="how many positions under the node a refresh found below its depth",
    )
    searches: list[CorrespondenceSearchRow] = Field(default_factory=list)


class CorrespondenceRefresh(Input):
    """What a refresh asks again, for how long, and which engine it asks."""

    engine_id: int | None = Field(default=None, description="null is the analysis role's engine")
    below_depth: int = Field(
        default=30,
        ge=1,
        description="every position whose verdict has not reached this depth gets a task, "
        "and every one that has none",
    )
    seconds: int | None = Field(
        default=None,
        ge=1,
        description="how long each task may take; null is `correspondence_task_nodes`",
    )


# --- runner gateway -------------------------------------------------------


class Frame(BaseModel):
    """A body a runner sends over the poll fallback.

    Deliberately **not** an `Input`: the wire protocol's own rule is that a field the
    receiver does not know is ignored, so that a newer runner talking to an older server
    is a missing feature rather than a 422 on every poll. A browser typing a field name
    wrongly wants the opposite, which is why `Input` stays strict for everything else.
    """

    model_config = ConfigDict(extra="ignore")


class RunnerActiveRun(Frame):
    """One run the runner says it is still executing, and the attempt it holds it under."""

    run_id: int
    attempt_token: str


class RunnerPoll(Frame):
    """`POST /runner/poll`: announce, say how much room there is, and take work away."""

    proto: int = 1
    runner: str = ""
    version: str | None = None
    # The runner's own limit, as in a `hello`: omitted by one that leaves the number to the app.
    slots: int | None = Field(default=None, ge=0)
    # Omitted after the first poll means "what I advertised last still stands"; an empty
    # list means "I advertise nothing", which switches the previous ones off.
    engines: list[dict[str, Any]] | None = None
    free_slots: int | None = Field(default=None, ge=0)
    active_runs: list[RunnerActiveRun] = Field(default_factory=list)
    # The same field a `hello` carries, so a poller registers exactly as a socket does. No
    # browser is expected here — a tab that could only poll would have no analysis board —
    # but the two transports describing themselves differently would be a trap.
    browser: bool = False
    # `protocol.FEATURES` a poller has, as a hello names them. Without it a poller counts as
    # a runner from before any, and is only handed runs that stop on a node budget.
    features: list[str] = Field(default_factory=list)


class RunnerPollResponse(BaseModel):
    runner_id: int
    proto: int
    runner: str
    slots: int = Field(description="how many jobs this runner takes at once, as it stands now")
    poll_seconds: float
    engines: list[dict[str, Any]] = Field(default_factory=list)
    dispatch: list[dict[str, Any]] = Field(default_factory=list)
    cancel: list[int] = Field(default_factory=list)


class RunnerHeartbeat(Frame):
    attempt_token: str
    done: int = 0
    total: int = 0


class RunnerHeartbeatResponse(BaseModel):
    ok: bool
    cancel: bool = Field(
        default=False, description="the run is no longer this runner's; abandon it"
    )


class RunnerResult(Frame):
    """A finished run: exactly one of `evals` and `error`."""

    attempt_token: str
    evals: list[dict[str, Any]] | None = None
    note: str | None = None
    error: str | None = None
    stderr: str | None = None
    retry: bool = True

    @model_validator(mode="after")
    def _one_answer(self) -> RunnerResult:
        if (self.evals is None) == (self.error is None):
            raise ValueError("a result carries exactly one of evals and error")
        return self


class RunnerResultResponse(BaseModel):
    """A dropped payload is a 200: the runner did nothing wrong, and a 4xx would retry."""

    accepted: bool
    reason: str | None = None


# --- runners ---------------------------------------------------------------


class RunnerEngine(Payload):
    """`services.runners.engine_payload`: an engine as its host advertises it.

    A runner-bound engine is read-mostly here — its truth is the configuration on that
    machine, and `path` is a path over there — so the UI shows it rather than offering to
    edit it. Unless `path_scheme` is set, in which case `path` is not a path at all but the
    name of an engine the runner carries inside itself.
    """

    id: int
    name: str
    display_name: str | None = None
    label: str = Field(description="`display_name`, or `name` where there is none")
    kind: EngineKind
    version: str | None = None
    path: str | None = None
    path_scheme: str | None = Field(
        default=None,
        description="`wasm` where `path` names an engine inside the runner rather than a file",
    )
    enabled: bool = True
    streams: bool = Field(default=False, description="whether it can drive an analysis board")


class RunnerResponse(Payload):
    """`services.runners.runner_payload`: one registered machine.

    The row and the live picture in one object: `connected`, `last_seen_at` and the two
    `slots` come from columns, while `transport`, `busy`, `streams` and `free_slots` are what
    the gateway knows about the link it is holding. A process with no gateway reports the row
    alone.
    """

    id: int
    name: str
    slots: int = Field(default=1, description="engine jobs and boards at once, as in force")
    slots_configured: int = Field(
        default=1,
        description="the number set in the app; `slots` is lower when the runner limits itself",
    )
    version: str | None = None
    connected: bool = False
    browser: bool = Field(
        default=False, description="a browser tab rather than a process on a machine"
    )
    transport: str | None = Field(default=None, description="websocket | poll | null")
    last_seen_at: datetime | None = None
    created_at: datetime | None = None
    busy: int = Field(default=0, description="slots holding a queue run")
    streams: int = Field(default=0, description="slots holding an analysis board")
    free_slots: int = 0
    queued_eligible: int = Field(default=0, description="queued runs only this runner can take")
    engines: list[RunnerEngine] = Field(default_factory=list)


class RunnerCreate(Input):
    name: str = Field(min_length=1, max_length=64)
    slots: int = Field(default=1, ge=1, description="engine jobs and boards at once, 1 to 64")


class RunnerUpdate(Input):
    """Only the fields that are present are changed."""

    name: str | None = Field(default=None, min_length=1, max_length=64)
    slots: int | None = Field(default=None, ge=1, description="1 to 64")


class RunnerCreated(BaseModel):
    """The one answer that carries a token. It is not readable again from anywhere."""

    runner: RunnerResponse
    token: str = Field(description="shown once; the runner's whole identity")
    config_yaml: str = Field(description="a paste-ready runner.yaml with the token in it")


class McpKeyResponse(Payload):
    """`services.mcp_keys.key_payload`: one minted `/mcp` bearer key, never its hash.

    `last_used_at` moves at a minute's granularity, which is all the owner needs to tell a
    key a client still uses from one that can go.
    """

    id: int
    name: str
    created_at: datetime
    last_used_at: datetime | None = None


class McpKeyCreate(Input):
    name: str = Field(min_length=1, max_length=64)


class McpKeyCreated(BaseModel):
    """The one answer that carries the token. It is not readable again from anywhere."""

    key: McpKeyResponse
    token: str = Field(description="shown once; paste it into the client's Authorization header")


class LocalHost(Payload):
    """`services.runners.local_row`: this machine, described as one more destination."""

    name: str = "local"
    slots: int | None = Field(
        default=None,
        description="engine processes the queue runs here at once — the cap the workers "
        "started with, or what the setting would give a process that runs none",
    )
    slots_source: Literal["env", "setting", "default"] | None = Field(
        default=None,
        description="what decides the cap: BLUNDERBASE_ANALYSIS_CONCURRENCY, the "
        "`analysis_concurrency` setting, or the machine's cores minus two",
    )
    slots_configured: int | None = Field(
        default=None,
        description="what the cap will be after a restart: the setting as it stands now, "
        "which differs from `slots` once it has been changed since the workers started",
    )
    cores: int | None = Field(
        default=None, description="this machine's CPU count, which threads × processes has to fit"
    )
    busy: int = 0
    streams: int = 0
    # Correspondence searches holding one of the same slots right now: the third thing, with
    # the passes and the boards, that the cap is spent on.
    searches: int = 0
    workers: bool = Field(default=False, description="whether this process drains the queue")
    queued: int = 0
    running: int = 0
    engines: list[RunnerEngine] = Field(default_factory=list)


class QueueTotals(BaseModel):
    queued: int = 0
    running: int = 0


class RunnersStatus(BaseModel):
    """Where engine work can run right now — the read the Engines page and the coach share."""

    runners: list[RunnerResponse] = Field(default_factory=list)
    local: LocalHost
    queue: QueueTotals


# --- streams ---------------------------------------------------------------


class StreamCreate(Input):
    """Open an analysis board. `engine_id` omitted takes the analysis role's engine."""

    fen: str = Field(min_length=1)
    engine_id: int | None = None
    multipv: int = Field(default=1, ge=1, le=5)
    surface: str = Field(
        default="game", description="game | live | companion — one session each"
    )
    # Echoed back untouched, so the page can tell which board a session belongs to.
    game_id: int | None = None
    ply: int | None = None


class StreamUpdate(Input):
    """A position change or a new multipv. Only what is sent changes."""

    fen: str | None = Field(default=None, min_length=1)
    multipv: int | None = Field(default=None, ge=1, le=5)


class StreamResponse(Payload):
    """`services.streams.StreamSession.payload`: one analysis board.

    `runner_id: null` is a local engine, and that is the only thing that distinguishes
    the two — the snapshots on `/events` are identical either way.
    """

    id: str
    surface: str
    fen: str
    multipv: int = 1
    engine_id: int
    engine: str
    runner_id: int | None = None
    runner: str | None = None
    state: str = "starting"
    reason: str | None = None
    seq: int = 0
    created_at: datetime
    last_snapshot_at: datetime | None = None
    game_id: int | None = None
    ply: int | None = None


# --- live -----------------------------------------------------------------


class LiveArrow(BaseModel):
    """An arrow drawn on the live board, as chessground takes one."""

    from_: str = Field(alias="from")
    to: str
    color: str


class LiveSquare(BaseModel):
    square: str
    color: str


class LiveGamePosition(BaseModel):
    ply: int
    fen: str
    san: str | None = None
    uci: str | None = None


class LiveLineMove(BaseModel):
    """One move of the board's line, as the move list prints it."""

    uci: str
    san: str


class LiveTreeMove(BaseModel):
    """One move on the board, main line or side line."""

    id: int
    # The move it was played after, or null where it was played from `root_fen`. Of several
    # with the same one, the first leads the line on and the others are side lines.
    parent: int | None = None
    uci: str
    san: str
    # Part of the game or the main line the board was set up with, so not to be removed.
    given: bool = False


class LiveState(Payload):
    """`services.live.get_state`: the board the owner and the coach share, whole.

    The page fetches this once on load or reconnect and follows `live.updated` from there,
    which is why every field the socket carries is documented here too. `line_moves` is the
    whole line the board is in, from `root_fen` and with the moves ahead of the board, and
    `line_cursor` is how many of them the board has played. `movetext` is those as written
    down ("1. e4 e6 2. d4"). `tree` is every line on the board, a move always after the one
    it follows, and `at` the move the board stands after.
    """

    position_index: int = 0
    position_count: int = 0
    game_positions: list[LiveGamePosition] = Field(default_factory=list)
    active: bool = False
    game_id: int | None = None
    ply: int | None = None
    fen: str | None = None
    turn: str | None = None
    root_fen: str | None = None
    line_moves: list[LiveLineMove] = Field(default_factory=list)
    line_cursor: int = 0
    movetext: str = ""
    tree: list[LiveTreeMove] = Field(default_factory=list)
    at: int | None = None
    moves: list[str] = Field(default_factory=list)
    last_move: str | None = None
    arrows: list[LiveArrow] = Field(default_factory=list)
    squares: list[LiveSquare] = Field(default_factory=list)
    text: str | None = None
    # `assistant` or `owner`: who last changed the board. On air is the assistant driving.
    driver: str | None = None
    viewer_count: int = 0
    # The note the board was saved in or opened from, and whether that has all its lines.
    note_id: int | None = None
    note_saved: bool = False
    updated_at: datetime | None = None


class LiveNote(Payload):
    """A note on one of the Board's positions, with the move it stands at (none: the start)."""

    move_id: int | None = None
    note: NoteResponse


class LiveMove(Input):
    """A move the owner played on the board, in UCI (`e2e4`, `e7e8n`)."""

    uci: str = Field(max_length=8)


class LiveLine(Input):
    """Several moves to play on the board in order, in UCI: an engine line up to a move."""

    ucis: list[str] = Field(min_length=1, max_length=200)
    # How many of them the board stands after; the rest stay ahead to step through.
    stand: int | None = Field(default=None, ge=1)


class LiveSetup(Input):
    """A pasted FEN or PGN to set the board up from; the service tells the two apart and
    says what is wrong with either, an empty paste included."""

    text: str


class LiveOpenLine(Input):
    base_ply: int = Field(ge=0)
    moves: list[str] = Field(max_length=1000)


class LiveOpen(Input):
    """What to put on the board: a note, a stored game, a PGN, or a position (`fen`, the
    initial one without it). `services.live.open_board` says how the rest is read."""

    note_id: int | None = None
    game_id: int | None = None
    pgn: str | None = Field(default=None, max_length=100_000)
    fen: str | None = Field(default=None, max_length=200)
    ply: int = Field(default=0, ge=0, description="how far into the game the board stands")
    moves: list[str] = Field(
        default_factory=list, max_length=1000, description="moves in UCI beyond `ply`"
    )
    lines: list[LiveOpenLine] = Field(
        default_factory=list, max_length=200, description="side lines to bring along"
    )


# --- search ----------------------------------------------------------------


class OpponentHit(BaseModel):
    """One opponent the search box matched: how often, and how the owner did."""

    name: str
    games: int
    # The owner's score over those games as a percentage: a win is a point, a draw half.
    score: float


class OpeningHit(BaseModel):
    """One opening the search box matched, by name or by ECO prefix."""

    eco: str = ""
    name: str = ""
    games: int


class SearchResponse(BaseModel):
    """`services.search.global_search`: one query, four groups, each capped on its own.

    A query too short to answer is four empty groups, not an error — the box searches as
    it is typed.
    """

    games: list[GameSummary] = Field(default_factory=list)
    opponents: list[OpponentHit] = Field(default_factory=list)
    openings: list[OpeningHit] = Field(default_factory=list)
    notes: list[NoteResponse] = Field(default_factory=list)


# --- collections -------------------------------------------------------------


class CollectionRule(Input):
    """What a collection's rule may narrow by: a subset of the `/games` query vocabulary.

    Each key means what the same query parameter means on `/games`; `time_control` is the
    stored form (`"2700+45"`), `speed` a set. Every key is optional and absent means "any".
    """

    source: Source | None = None
    speed: list[Speed] | None = None
    time_control: str | None = Field(default=None, max_length=32)
    rated: bool | None = None
    color: Color | None = None
    eco: str | None = Field(default=None, max_length=8)
    opponent: str | None = Field(default=None, max_length=128)
    variant: str | None = Field(default=None, max_length=32)


class CollectionResponse(Payload):
    """`services.collections.collection_payload`: one collection and how many games it has.

    `rule` carries only the keys it narrows by — `{"source": "lichess", "rated": true}` —
    and is null for a collection filled by hand alone.
    """

    id: int
    name: str
    color: str
    description: str | None = None
    # Whether the rail shows it under Collections.
    pinned: bool = False
    rule: dict[str, Any] | None = None
    game_count: int = 0
    created_at: datetime


class CollectionSummary(BaseModel):
    """The score line a collection's card leads with, from the owner's side.

    The same definitions Stats uses: `points` counts a draw as half, and both blunder rates
    are over the games with a finished analysis and null when none has one.
    """

    games: int = 0
    wins: int = 0
    draws: int = 0
    losses: int = 0
    points: float = 0.0
    avg_opponent_rating: int | None = None
    blunders_per_game: float | None = None
    blunders_per_100_moves: float | None = None
    first_played_at: datetime | None = None
    last_played_at: datetime | None = None


class CollectionDetail(CollectionResponse):
    summary: CollectionSummary


class CollectionListEntry(CollectionResponse):
    """A `/collections` row: `summary` is there only when `with_summary=true` asked for it."""

    summary: CollectionSummary | None = None


class CollectionList(BaseModel):
    collections: list[CollectionListEntry]


class CollectionCreate(Input):
    """`POST /collections`. `game_ids` go in by hand; `apply_to_existing` runs the rule once."""

    name: str = Field(max_length=200)
    color: str = "accent"
    description: str | None = None
    pinned: bool = False
    rule: CollectionRule | None = None
    apply_to_existing: bool = False
    game_ids: list[int] = Field(default_factory=list, max_length=MAX_BATCH_GAMES)


class CollectionUpdate(Input):
    """`PATCH /collections/{id}`: a key that is absent is left alone; `rule: null` clears it."""

    name: str | None = Field(default=None, max_length=200)
    color: str | None = None
    description: str | None = None
    pinned: bool | None = None
    rule: CollectionRule | None = None


class CollectionGames(Input):
    """The games one membership change is about. Unknown ids are ignored, not refused."""

    game_ids: list[int] = Field(min_length=1, max_length=MAX_BATCH_GAMES)


class CollectionGamesAdded(BaseModel):
    added: int
    collection: CollectionResponse


class CollectionGamesRemoved(BaseModel):
    removed: int
    collection: CollectionResponse


# --- saved filters --------------------------------------------------------


class SavedFilterResponse(Row):
    """One named cut. `filters` carries only the keys it narrows by."""

    id: int
    name: str
    filters: dict[str, Any]
    created_at: datetime


class SavedFilterList(BaseModel):
    filters: list[SavedFilterResponse]


class SavedFilterCreate(Input):
    """`POST /saved-filters`. The service says which keys and values `filters` may hold."""

    name: str = Field(max_length=200)
    filters: dict[str, Any]
