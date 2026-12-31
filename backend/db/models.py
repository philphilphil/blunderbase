from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
    true,
)
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship
from sqlalchemy.sql.elements import ColumnElement

from backend.db.base import Base
from backend.db.enums import (
    Classification,
    Color,
    CorrespondenceMark,
    EngineKind,
    JobStatus,
    NoteSource,
    Platform,
    Result,
    RunStatus,
    SearchKind,
    SearchStatus,
    Source,
    Speed,
    Tier,
)
from backend.db.maia_policy import MaiaPolicy
from backend.db.types import EnumString, UtcDateTime, utcnow

FEN_LENGTH = 120
ZOBRIST_LENGTH = 16
UCI_LENGTH = 8
SAN_LENGTH = 16


class Account(Base):
    """A username the owner plays under. Defines which side of a game is "you"."""

    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint("platform", "username", name="uq_accounts_platform_username"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    platform: Mapped[Platform] = mapped_column(EnumString(Platform), nullable=False)
    username: Mapped[str] = mapped_column(String(64), nullable=False)
    display_name: Mapped[str | None] = mapped_column(String(128))
    is_owner: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)


class Credential(Base):
    """The owner's password. One row, because Blunderbase has one user by design.

    Never the password itself: a scrypt hash over a per-credential random salt, with the
    cost parameters stored beside it so they can be raised later — an old row is still
    verifiable with the numbers it was written under, and the next password change writes
    the new ones. The failure counter and the lockout live here too: one user means
    "consecutive failures" is a single number rather than a table.
    """

    __tablename__ = "credentials"
    __table_args__ = (CheckConstraint("id = 1", name="singleton"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    algorithm: Mapped[str] = mapped_column(String(16), nullable=False, default="scrypt")
    salt: Mapped[str] = mapped_column(String(64), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    scrypt_n: Mapped[int] = mapped_column(Integer, nullable=False)
    scrypt_r: Mapped[int] = mapped_column(Integer, nullable=False)
    scrypt_p: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )
    last_login_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    # Consecutive failures since the last success, and how long the door stays shut.
    failed_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(UtcDateTime)


class AuthSession(Base):
    """One signed-in browser. The cookie's value is never stored, only its SHA-256.

    A stolen database is then not a stolen session: the token exists in the owner's cookie
    jar and nowhere else, and it is high-entropy enough that hashing it once is the whole
    of the protection it needs.
    """

    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    # Moved on use, which is what makes the expiry slide rather than run out mid-session.
    last_seen_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False)


class AppSetting(Base):
    """One piece of deployment configuration the owner edits in the analysis UI.

    Key and value rather than a column apiece: these are single values a person changes
    from a form, not a schema anything joins against, and the set of them is expected to
    grow one at a time. `services/app_settings.py` is the only module that reads or writes
    them, and it is where each key's type and range live.

    An absent row is the setting nobody has chosen, which is why clearing one deletes the
    row instead of writing a null: "unset" has to be tellable from "set to nothing", and
    the value column is where a `null` would be indistinguishable from either.
    """

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )


class Engine(Base):
    """A configured analysis engine. Managed from the UI, not from a config file."""

    __tablename__ = "engines"
    # AUTOINCREMENT, so an id is never handed out twice: a runner's advertisement that is
    # still being written when its row is deleted must find no row, not the next engine.
    __table_args__ = (
        Index("ix_engines_runner_id", "runner_id"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # The engine's identity: unique, what a runner's advertisement is matched by and what a
    # runner is told to start. A runner writes it from its yaml, so it is not the owner's
    # to change there — what a person reads is `label`.
    name: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    # The owner's name for it, editable on every engine, a runner's included. NULL means
    # the engine is shown by `name`. Never written by a runner's advertisement.
    display_name: Mapped[str | None] = mapped_column(String(64))
    kind: Mapped[EngineKind] = mapped_column(EnumString(EngineKind), nullable=False)
    path: Mapped[str] = mapped_column(String(512), nullable=False)
    version: Mapped[str | None] = mapped_column(String(64))
    options: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    # What the binary declared at its last probe (`UciOption.as_dict()` per entry), kept so
    # a question about the engine's abilities — can it play at a rating, and between which
    # — is answered by the engine rather than guessed. NULL until it has been probed since
    # the column was added; `services.engines.declared_options` fills a local one on demand.
    declared_options: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Whether the host that advertised this engine answers `stream_open` — its own word,
    # persisted rather than inferred. A binary on this host advertises nothing and drives
    # a board as it always has, which is what the default says; a runner that implements
    # queue work and no analysis boards says `streams: false` in its `hello`, and the
    # picker has to be able to see that rather than offer a board nobody will answer.
    streams: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    # No `default_tier`: an engine says what kind of thing it is and nothing about which
    # job it does. The two jobs are assignments the owner makes, stored as settings and
    # resolved by `services.engines` — see `EngineRole`.
    # NULL means the binary is on this host. A row that names a runner is that runner's
    # advertisement of what it can run, and `path` is a path on *its* filesystem.
    runner_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("runners.id"))
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)

    @hybrid_property
    def label(self) -> str:
        """What a person reads the engine as: the owner's display name, else its `name`.

        The one definition of it, in Python and in SQL alike (`select(Engine.label)`), so a
        picker, an error sentence and an MCP answer cannot disagree about what an engine is
        called. Anything a machine reads — a runner's protocol, its yaml, uniqueness — stays
        on `name`.
        """
        return self.display_name or self.name

    @label.inplace.expression
    @classmethod
    def _label_expression(cls) -> ColumnElement[str]:
        return func.coalesce(cls.display_name, cls.name)


class Runner(Base):
    """A machine that hosts engines for this deployment and dials in for work.

    The token is never stored, only its SHA-256 — the same reasoning as `AuthSession`, and
    the same one-time-display rule: 32 random bytes need no scrypt, and a copy of the
    database is then not a way to impersonate a runner.

    `connected` is a persisted column rather than a fact the gateway keeps in memory,
    because the questions that need it — can this role run, where will the backlog be
    worked — are answered by pure database reads that have no gateway to ask. A process
    that dies leaves the flag set, so a starting one clears every row the way it collects
    the runs a dead process left `running`.
    """

    # AUTOINCREMENT, so an id is never handed out twice. The gateway knows a link by the id
    # its token opened, and a revoked runner's link that outlives its row must find nothing
    # under that id rather than the runner registered after it.
    __tablename__ = "runners"
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    # Concurrent engine jobs plus stream sessions, as the owner set it in the app.
    slots: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # The most the machine itself will take, as its last `hello` said; null for one that
    # leaves the number to the app. `services.runners.effective_slots` is the lower of the
    # two. A column like `connected`, because `blunderbase runners list` has no gateway.
    reported_slots: Mapped[int | None] = mapped_column(Integer)
    version: Mapped[str | None] = mapped_column(String(32))
    connected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Whether this runner is a browser tab rather than a process on a machine, as it said
    # so in its `hello`. Written on every connection, because the same token could be used
    # by a tab today and by a script tomorrow. What it is for is `requeue_stale_runs`: a
    # tab is expected to vanish — a closed laptop, a locked phone, a background tab whose
    # timers are throttled — and a run it was holding when it did must not spend one of its
    # two attempts on that.
    browser: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    last_seen_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)


class McpKey(Base):
    """A bearer key the owner minted for one MCP client, so the password stays theirs.

    The password opens the browser; handing it to every coach configuration that wants
    `/mcp` means rotating it everywhere the day one of them leaks. A key is a separate,
    revocable secret per client — and the same rules as `Runner`: only the SHA-256 is
    kept, 32 random bytes need no scrypt, and the token is shown at the moment it is minted
    and never again. `last_used_at` is what tells the owner which key they can safely
    delete.
    """

    __tablename__ = "mcp_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    key_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class ImportJob(Base):
    """One sync of one source: its cursor, its counts and its per-game failures."""

    __tablename__ = "import_jobs"
    __table_args__ = (Index("ix_import_jobs_source_created_at", "source", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source: Mapped[Source] = mapped_column(EnumString(Source), nullable=False)
    account_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("accounts.id"))
    status: Mapped[JobStatus] = mapped_column(
        EnumString(JobStatus), nullable=False, default=JobStatus.QUEUED
    )
    # Whatever the source needs to resume: a Lichess `since` millisecond stamp, a
    # chess.com archive month. Opaque to everything but the adapter that wrote it.
    cursor: Mapped[str | None] = mapped_column(String(128))
    # Games the source listed as not over yet, which the next sync asks for by ID: a
    # Lichess correspondence game can end long after the cursor has moved past its start.
    # Null for a source that has none to remember, or a job from before there were any.
    unfinished: Mapped[list[str] | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    # Empty while the job runs, and for good on one a crash or a quit cut off.
    finished_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    games_seen: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    games_imported: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    games_skipped: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Games this run found in `deleted_games` and would not store again. Its own count
    # rather than part of `games_skipped`: "you already have this" and "you threw this
    # away" are different facts, and only one of them has a button that changes it.
    games_blocked: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    games_failed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # One entry per game that could not be parsed or stored; a bad game never aborts a sync.
    errors: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    message: Mapped[str | None] = mapped_column(Text)

    account: Mapped[Account | None] = relationship()


class DeletedGame(Base):
    """A game the owner deleted, remembered so that an import cannot quietly bring it back.

    Deleting a game deletes the only record of it, and the importer's deduplication is a
    lookup in `games` (`services.games.identify`) — so without this row the next import
    that offers it stores it again as a brand-new game. A sync from the beginning offers
    every game there is, a PGN export all of its own, and even an ordinary Lichess sync the
    newest game it already had.

    Both identities the importer matches on are kept, because the same game arrives by more
    than one route: `source` + `source_id` is what a sync offers, and `dedup_hash` is what
    a PGN of that same game carries when it has no ID of its own. The names and the date
    are a snapshot for the screen that lists these — the game is gone, so there is nothing
    left to join to, and nobody can decide anything about a bare hash.

    Nothing here is a foreign key and nothing cascades: the row outlives its game on
    purpose. Forgetting one (`services.games.forget_deletions`, "Allow again" on the page)
    is the undo, and the next import that offers the game stores it like any other new one.
    A reset of the synced games writes none of these: it is there to have a sync bring them
    all back.
    """

    __tablename__ = "deleted_games"
    __table_args__ = (
        Index("ix_deleted_games_dedup_hash", "dedup_hash"),
        Index("ix_deleted_games_source_source_id", "source", "source_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source: Mapped[Source] = mapped_column(EnumString(Source), nullable=False)
    source_id: Mapped[str | None] = mapped_column(String(64))
    dedup_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    white_name: Mapped[str] = mapped_column(String(128), nullable=False)
    black_name: Mapped[str] = mapped_column(String(128), nullable=False)
    played_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    deleted_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)


class Position(Base):
    """A position reached in any game, stored once and pointed at by every game that hit it."""

    __tablename__ = "positions"
    __table_args__ = (
        Index("ix_positions_zobrist_key", "zobrist_key"),
        Index("ix_positions_book_state", "book_state"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # The normalised FEN (board, side to move, castling, en passant) — the identity of the
    # position, and the unique key. The move and halfmove counters are deliberately absent.
    fen: Mapped[str] = mapped_column(String(FEN_LENGTH), nullable=False, unique=True)
    # python-chess's polyglot zobrist hash as hex, for cheap lookups next to the FEN.
    zobrist_key: Mapped[str] = mapped_column(String(ZOBRIST_LENGTH), nullable=False)
    side_to_move: Mapped[Color] = mapped_column(EnumString(Color), nullable=False)
    # Whether the precomputed book below describes this position, and if not, why not.
    # 0 dirty — something that feeds the book changed, rebuild me; 1 built — the
    # `position_moves` and `position_totals` rows are authoritative; 2 cold — deliberately
    # left out because too few games reach it to be worth a row, so it is computed live.
    # `services.explorer` owns the values (`BOOK_DIRTY` / `BOOK_BUILT` / `BOOK_COLD`) and
    # the sweep that settles them; indexed because that sweep's whole job is finding 0s.
    book_state: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )


class Game(Base):
    """One game from one source, with its parsed move list and clock times."""

    __tablename__ = "games"
    __table_args__ = (
        UniqueConstraint("source", "source_id", name="uq_games_source_source_id"),
        Index("ix_games_played_at", "played_at"),
        Index("ix_games_dedup_hash", "dedup_hash"),
        # For the deletes of import jobs, which look here for games that still name the job.
        Index("ix_games_import_job_id", "import_job_id"),
        Index("ix_games_stat_worst_win_loss", "stat_worst_win_loss"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source: Mapped[Source] = mapped_column(EnumString(Source), nullable=False)
    # The source's own ID where it has one. NULL for PGN and manual games, and NULLs do
    # not collide in a unique constraint on either back end.
    source_id: Mapped[str | None] = mapped_column(String(64))
    # Hash of moves + date + players: catches the same game arriving twice by two routes,
    # e.g. a PGN export of an already-synced Lichess game. Not unique — the service layer
    # decides what a collision means.
    dedup_hash: Mapped[str] = mapped_column(String(64), nullable=False)

    white_name: Mapped[str] = mapped_column(String(128), nullable=False)
    black_name: Mapped[str] = mapped_column(String(128), nullable=False)
    white_rating: Mapped[int | None] = mapped_column(Integer)
    black_rating: Mapped[int | None] = mapped_column(Integer)
    white_account_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("accounts.id"))
    black_account_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("accounts.id"))
    owner_color: Mapped[Color | None] = mapped_column(EnumString(Color))
    # Whether the owner is taken to have played this game. On for everything a sync or a
    # PGN brings in, even when `owner_color` is still unknown — that is a game of theirs
    # whose side has not been worked out yet. Off only for a game added from the reference
    # books (`services.reference.import_game`) in which no owner account was recognised:
    # a model game kept for study, analysed and annotated like any other, and left out of
    # every statistic and the explorer's tree because none of its moves are theirs.
    is_owner_game: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    # Whether the engine's verdict on this game is kept off the screen until the owner asks
    # for it. Set when the game is stored, from `app_settings.hide_engine_new_games`, and
    # cleared by the owner on the game itself ("Show the engine"); never by an analysis run,
    # whose results it is there to hold back. Nothing about the analysis changes with it —
    # the runs happen and the evals are stored — only what the game screen and the lists
    # show. Off for every game that predates the column, which is what those games did.
    engine_hidden: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    result: Mapped[Result] = mapped_column(EnumString(Result), nullable=False)
    termination: Mapped[str | None] = mapped_column(String(64))
    variant: Mapped[str] = mapped_column(String(32), nullable=False, default="standard")
    rated: Mapped[bool | None] = mapped_column(Boolean)
    speed: Mapped[Speed | None] = mapped_column(EnumString(Speed))
    time_control: Mapped[str | None] = mapped_column(String(32))
    initial_clock: Mapped[int | None] = mapped_column(Integer)
    increment: Mapped[int | None] = mapped_column(Integer)
    eco: Mapped[str | None] = mapped_column(String(8))
    opening_name: Mapped[str | None] = mapped_column(String(128))

    played_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    imported_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)

    pgn: Mapped[str] = mapped_column(Text, nullable=False)
    moves_uci: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    moves_san: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    # Seconds remaining after each ply, aligned with the move lists; NULL when the source
    # carries no clock information.
    clocks: Mapped[list[float | None] | None] = mapped_column(JSON)
    ply_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # `services.games.ply_offset` of the game's start FEN, written when the game is stored:
    # ply `p` is White's move when `(p + ply_offset)` is even. The FEN in the PGN is the
    # source; this copy is for SQL, where "the owner's moves" (`owner_move_condition`) has
    # to be answered per row without parsing a PGN. Zero for a game from the initial array.
    ply_offset: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    # The analysis half of the game's card — the eval curve, the worst moments, whether a
    # run somebody asked for reached it — as `services.games` builds it. Written in the
    # same commit that changes the game's finished runs, because a listing of fifty games
    # cannot afford to read every MoveEval of every run behind each of them. NULL for a
    # game nothing has analysed yet, and for one analysed before this column existed: a
    # reader that finds NULL computes the card the slow way.
    card: Mapped[dict[str, Any] | None] = mapped_column(JSON)

    # The stats half of the same idea: this game's contribution to every aggregation,
    # folded out of its primary run (`stats.primary_runs()` — the newest done, full-game,
    # UCI pass) and written in the same commit that finishes one. A dimension used to
    # hydrate every analysed ply of every game in the library to answer; with these it sums
    # one row per game. `services.stats` builds it and is the only thing that reads it.
    #
    # NULL for a game no full-game pass has finished, and for one analysed before the
    # column existed: the full scan is still there, and is what answers until the backfill
    # sweep has been over the library.
    #
    # Deferred, because it is several kilobytes of JSON that only `services.stats` reads
    # and every other `select(Game)` in the app — a games page, a game detail, an import
    # sweep — was paying to fetch and parse it per row. The one path that hydrates games to
    # read it (`stats._worst_moments_from_summaries`) undefers it on its own query, so no
    # reader trades the eager parse for a lazy load per row.
    #
    # `none_as_null`, because clearing it is how a new fold is asked for (`accounts`), and
    # the sweep looks for SQL NULL. As JSON's `null` a cleared fold was never folded again.
    stat_summary: Mapped[dict[str, Any] | None] = mapped_column(
        JSON(none_as_null=True), deferred=True
    )
    # Analysed owner moves and owner blunders in that run — the two numbers the per-game
    # dimensions are a rate over — as columns rather than inside the JSON, so a query that
    # already selects game rows picks them up without parsing anything.
    stat_owner_moves: Mapped[int | None] = mapped_column(Integer)
    stat_blunders: Mapped[int | None] = mapped_column(Integer)
    # Owner mistakes and blunders of that run that simply hung something
    # (`ErrorKind.HUNG`), beside the blunders for the same reason: the trend reads both.
    stat_hung: Mapped[int | None] = mapped_column(Integer)
    # The most win percentage the owner gave away in a single blunder of that run; NULL
    # when it holds none. A real, indexed column because "the worst moments in the library"
    # is then an ordered walk of that index over games rather than a scan of every eval
    # behind them.
    stat_worst_win_loss: Mapped[float | None] = mapped_column(Float)
    # The best win percentage the owner had on any of their turns in that run. The level and
    # not "was winning", so what counts as winning stays the service's to say.
    stat_best_win: Mapped[float | None] = mapped_column(Float)

    import_job_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("import_jobs.id"))

    import_job: Mapped[ImportJob | None] = relationship()
    positions: Mapped[list[GamePosition]] = relationship(
        back_populates="game",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="GamePosition.ply",
    )
    runs: Mapped[list[AnalysisRun]] = relationship(
        back_populates="game", cascade="all, delete-orphan", passive_deletes=True
    )


class GamePosition(Base):
    """Game × ply × position. Turns "have I been here before?" into a lookup."""

    __tablename__ = "game_positions"
    __table_args__ = (
        UniqueConstraint("game_id", "ply", name="uq_game_positions_game_id_ply"),
        Index("ix_game_positions_position_id", "position_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("games.id", ondelete="CASCADE"), nullable=False
    )
    ply: Mapped[int] = mapped_column(Integer, nullable=False)
    position_id: Mapped[int] = mapped_column(Integer, ForeignKey("positions.id"), nullable=False)
    # The move played from this position in this game; NULL at the final position.
    move_uci: Mapped[str | None] = mapped_column(String(UCI_LENGTH))
    move_san: Mapped[str | None] = mapped_column(String(SAN_LENGTH))

    game: Mapped[Game] = relationship(back_populates="positions")
    position: Mapped[Position] = relationship()


class PositionMove(Base):
    """One continuation out of one position, already folded. The explorer's book.

    The explorer used to fold every `game_positions` row of a position on every request,
    and the initial array is nine and a half thousand of them. A position's continuations
    only change when a game that reaches it is imported, analysed, recoloured or deleted,
    so the fold is written down then — one row per (position, owner colour, move), holding
    exactly the counters `services.explorer._tree` accumulates.

    Only *hot* positions get rows: `explorer.BOOK_MIN_OCCURRENCES` is the cut, and the
    long tail of positions one game has ever reached folds live in microseconds. Which
    side of the cut a position is on is `positions.book_state`.

    Per owner colour rather than summed, because every read is filtered by colour or by
    neither, and the sums merge — a game has one owner colour, so "both" is white's row
    plus black's. `next_position_id` is what makes the book walk positional: it is where
    this move lands, so the walk follows a pointer instead of replaying a board.
    """

    __tablename__ = "position_moves"
    __table_args__ = (
        UniqueConstraint(
            "position_id",
            "owner_color",
            "move_uci",
            name="uq_position_moves_position_id_owner_color_move_uci",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    position_id: Mapped[int] = mapped_column(Integer, ForeignKey("positions.id"), nullable=False)
    owner_color: Mapped[Color] = mapped_column(EnumString(Color), nullable=False)
    move_uci: Mapped[str] = mapped_column(String(UCI_LENGTH), nullable=False)
    move_san: Mapped[str | None] = mapped_column(String(SAN_LENGTH))
    # The position this move reaches, NULL only where no game carried on far enough to
    # record one. Chess makes it a property of (position, move), not of the game.
    next_position_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("positions.id"))

    # Distinct games that played the move, and the rows they did it in: a game that reached
    # the position twice and played the same move both times is one game, two occurrences.
    games: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    occurrences: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Occurrences where the owner was the one to move, and where an eval reached the ply.
    # The three accuracy counters are the owner's alone: a row whose `owner_color` is not
    # the position's `side_to_move` folded only opponent moves and counts none of them.
    # Rows written before that rule still hold the mover's numbers and the explorer reads
    # them as zero (`services.explorer._tree_from_book`) until the sweep rebuilds them.
    owner_moves: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    evaluated: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    blunders: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Distinct games again, split by how they ended for the owner. Their sum falls short of
    # `games` by the games with no decided result.
    wins: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    draws: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    losses: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Sums rather than averages, because an average cannot be merged with another one:
    # `avg_win_loss` is `loss_sum / evaluated` and `avg_ply` is `ply_sum / occurrences`.
    loss_sum: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    ply_sum: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_played: Mapped[datetime | None] = mapped_column(UtcDateTime)


class PositionTotal(Base):
    """A position's own row in the book: every game through it, however it continued.

    Not the sum of its `PositionMove` rows, and that is the whole reason it exists. The
    explorer's totals count a game once per position, but a game that visits a position
    twice and plays two different moves is counted under both moves — summing the moves
    would report it twice. `ended_here` is the other half: occurrences with no move at all,
    which no move row could hold.
    """

    __tablename__ = "position_totals"
    __table_args__ = (
        UniqueConstraint(
            "position_id", "owner_color", name="uq_position_totals_position_id_owner_color"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    position_id: Mapped[int] = mapped_column(Integer, ForeignKey("positions.id"), nullable=False)
    owner_color: Mapped[Color] = mapped_column(EnumString(Color), nullable=False)

    games: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    wins: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    draws: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    losses: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Occurrences where the game stopped here rather than playing on.
    ended_here: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # How many occurrences arrived at each ply, keyed by ply as a string because JSON has
    # no integer keys. The explorer reports the commonest as the tree's `root_ply`, and a
    # mode is the one number here that cannot be recovered from a sum or an average.
    ply_counts: Mapped[dict[str, int]] = mapped_column(JSON, nullable=False, default=dict)


class AnalysisRun(Base):
    """One engine pass over one game (or one standalone position). Re-analysis is a new run."""

    __tablename__ = "analysis_runs"
    # AUTOINCREMENT, so an id is never handed out twice: a worker still searching for a game
    # that was deleted must find no run to write its result to, not the next game's.
    __table_args__ = (
        Index("ix_analysis_runs_game_id", "game_id"),
        Index("ix_analysis_runs_correspondence_search_id", "correspondence_search_id"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("games.id", ondelete="CASCADE"))
    # Set instead of `game_id` for a run over a position that is not part of a stored game.
    fen: Mapped[str | None] = mapped_column(String(FEN_LENGTH))
    # The correspondence search this run is carrying, for a `task`: a bounded search over
    # one node's position, queued here so it runs on whatever host the queue has. Set on a
    # run with a `fen` and no `game_id`, exactly as a `POST /analysis/position` run is, and
    # what `complete_run` reads to hand the run's one `MoveEval` back to the tree.
    #
    # Not a foreign key, and neither is `correspondence_searches.run_id` pointing back:
    # two enforced references between the same pair of tables is a cycle, and adding a
    # constraint to this table at all would mean a batch rebuild of `analysis_runs` on
    # SQLite — which would silently recreate the mixed-direction claim index below without
    # its directions (0028 had to rebuild it anyway, and re-creates the index by hand). A
    # search that is gone reads as no search, which is what the absorbing side does with it.
    correspondence_search_id: Mapped[int | None] = mapped_column(Integer)
    engine_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("engines.id"))
    # What a run queued before the single analysis pass was queued as, quick or deep. Kept
    # so those rows still load; nothing writes it, and a run's budget is its limit columns.
    tier: Mapped[Tier | None] = mapped_column(EnumString(Tier), nullable=True)
    status: Mapped[RunStatus] = mapped_column(
        EnumString(RunStatus), nullable=False, default=RunStatus.QUEUED
    )
    # Where each move's search stops — the request, not what the engine reached (that is
    # `MoveEval.depth` / `MoveEval.nodes`). An import-priority run carries `nodes` alone,
    # copied off `analysis_nodes` when it is queued; a run a person asked for carries exactly
    # one of the three. `seconds` is per move, handed to python-chess as `Limit(time=)`. The
    # service enforces "one of", not a CHECK: a constraint would mean rebuilding this table.
    depth: Mapped[int | None] = mapped_column(Integer)
    nodes: Mapped[int | None] = mapped_column(Integer)
    seconds: Mapped[float | None] = mapped_column(Float)
    multipv: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # The window a run covers. NULL/NULL is the whole game; a request that names the first
    # and last ply is stored as NULL/NULL too, so "a full-game run" has one spelling.
    ply_start: Mapped[int | None] = mapped_column(Integer)
    ply_end: Mapped[int | None] = mapped_column(Integer)
    # Higher runs first. 0 is the import priority (imports, backfill, the Games table's
    # "Queue analysis", fills); 10 is a run a person asked for and is waiting on, which is
    # also what an old deep run was queued with; correspondence tasks sit in between. Also
    # what decides which of a game's runs answers: requested beats import, then newest.
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Whether a Maia pass follows this run's search at all. Copied off `maia_on_analysis`
    # when the run is queued, for the reason the budget is: a run queued to be searched and
    # nothing else must not grow a human-move pass because a setting moved while it waited.
    # Always true on a `maia_only` row — a fill with no Maia would be no pass at all.
    maia: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="1")
    # A pass that asks Maia and nothing else: no search, and its rows carry a policy and no
    # evaluation. What "fill in the missing Maia levels" queues over a game that has already
    # been searched, so the levels are added without paying for Stockfish twice.
    maia_only: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # The Maia levels this run was queued for, where they are not the deployment's current
    # ones: a fill run's missing levels, or an explicit override. NULL means "whatever is
    # configured when the plan is built".
    maia_elos: Mapped[list[int] | None] = mapped_column(JSON)
    # A crashed engine buys one retry; after that the run stays failed.
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Written by every claim. A result is only accepted while the run is `running` under
    # the token it was dispatched with, which is what lets a late answer from a runner that
    # was already given up on be dropped instead of overwriting the retry's work.
    attempt_token: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    # Touched while a worker is executing this run. A `running` row whose heartbeat has
    # gone quiet is one a dead process left behind; a fresh one belongs to a live worker,
    # which is what keeps a second worker set from taking work off the first.
    heartbeat_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    error: Mapped[str | None] = mapped_column(Text)
    stderr: Mapped[str | None] = mapped_column(Text)

    game: Mapped[Game | None] = relationship(back_populates="runs")
    engine: Mapped[Engine | None] = relationship()
    move_evals: Mapped[list[MoveEval]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="MoveEval.ply",
    )


# Mixed directions matter: claims take high priority first and FIFO inside it. Declared
# against the mapped columns so SQLAlchemy preserves those directions in schema creation.
Index(
    "ix_analysis_runs_status_priority_created_at",
    AnalysisRun.status,
    AnalysisRun.priority.desc(),
    AnalysisRun.created_at.asc(),
    AnalysisRun.id.asc(),
)


class MoveEval(Base):
    """One ply of one run: what the engine thought before and after the move played."""

    __tablename__ = "move_evals"
    __table_args__ = (UniqueConstraint("run_id", "ply", name="uq_move_evals_run_id_ply"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("analysis_runs.id", ondelete="CASCADE"), nullable=False
    )
    ply: Mapped[int] = mapped_column(Integer, nullable=False)
    position_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("positions.id"))
    move_uci: Mapped[str | None] = mapped_column(String(UCI_LENGTH))
    move_san: Mapped[str | None] = mapped_column(String(SAN_LENGTH))
    # Scores are from the side to move's point of view; exactly one of cp / mate is set.
    eval_before_cp: Mapped[int | None] = mapped_column(Integer)
    eval_before_mate: Mapped[int | None] = mapped_column(Integer)
    eval_after_cp: Mapped[int | None] = mapped_column(Integer)
    eval_after_mate: Mapped[int | None] = mapped_column(Integer)
    # Win percentages and the drop between them: classification is win%-based, so a
    # middlegame swing is not overweighted the way raw centipawns would.
    win_before: Mapped[float | None] = mapped_column(Float)
    win_after: Mapped[float | None] = mapped_column(Float)
    win_loss: Mapped[float | None] = mapped_column(Float)
    classification: Mapped[Classification | None] = mapped_column(EnumString(Classification))
    best_move_uci: Mapped[str | None] = mapped_column(String(UCI_LENGTH))
    # Multi-PV lines: [{"multipv": 1, "cp": 34, "mate": null, "pv": ["e2e4", ...]}, ...]
    # `none_as_null` because "there is no policy here" has to be SQL NULL:
    # a plain JSON column stores Python None as the JSON literal `null`, which is a value,
    # and a row holding it answers `IS NOT NULL` while decoding to None. That is what had
    # `_settled_maia_levels` reading whole runs as carrying no Maia levels at all (0011).
    best_lines: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON(none_as_null=True))
    # Where the search that produced `eval_before_*` actually got to, as the engine
    # reported it: the depth of its last iteration and the nodes it had visited. What the
    # budget bought rather than what it asked for — `AnalysisRun.nodes`/`depth`/`seconds`
    # are the request, and these are the answer, which is why a correspondence task can
    # only be compared with a three-day search on these. NULL on a terminal position,
    # which no engine was asked about, and on a row that came from a runner too old to send
    # them.
    depth: Mapped[int | None] = mapped_column(Integer)
    nodes: Mapped[int | None] = mapped_column(Integer)
    # Maia's predicted human move per rating level: {"1700": [{"uci": "e2e4", "p": 0.31}, ...]}
    # A dict here and packed bytes in the file, where the JSON was more than half of it.
    maia_policy: Mapped[dict[str, Any] | None] = mapped_column(MaiaPolicy)

    run: Mapped[AnalysisRun] = relationship(back_populates="move_evals")
    position: Mapped[Position | None] = relationship()


class Line(Base):
    """A variation off a stored game: the moves somebody actually walked from one position.

    A game carries one line of play and there is nowhere in `games` to put a second, so
    every variation the owner clicked through has always died with the tab. This is where
    the ones worth keeping go: `base_ply` names the mainline position it branches from —
    the position *after* that many half-moves, 0 being the start — and `moves` is the
    variation in UCI, replayed against the game rather than stored as a second board.

    Kept deliberately flat rather than as a move tree. What a reader wants back is "the
    line I looked at", and a list of lines off their branch points is that, with no tree to
    merge and no ordering to preserve. Two lines off the same position where one is the
    head of the other are one line walked twice, which `services.notes.save_line` folds
    into the longer of them — the same rule the move list applies to unsaved variations.
    """

    __tablename__ = "lines"
    __table_args__ = (Index("ix_lines_game_id", "game_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("games.id", ondelete="CASCADE"), nullable=False
    )
    base_ply: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    moves: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )

    game: Mapped[Game] = relationship()
    notes: Mapped[list[Note]] = relationship(back_populates="line")


class Note(Base):
    """Coach-written memory: free text plus tags, attached to a game, a position or nothing.

    Three anchors, and a note may carry any combination of them. `game_id` says which game
    it is about, `position_id` which position (that is what lets the explorer find the note
    for a position, however the owner reached it), and `line_id` which variation. `ply` reads
    against whichever of the first two applies: a half-move count into the game's mainline,
    or — with `line_id` set — a half-move count on the same scale as the line's `base_ply`,
    so `ply == base_ply` is the branch point and `base_ply + k` is k moves into the line.

    `text` may be empty, because `symbols` (the signs on the move, `services.note_symbols`)
    or `shapes` (what was drawn on the board: `{orig, dest, brush}`, `dest` null for a
    circle) are a note on their own. Symbols judge the move at `ply` and nothing else, so
    they are read through `services.notes.symbols_of` rather than off the row.

    `source` is who wrote it, which is worth keeping because the three surfaces mean
    different things by a note; see `db.enums.NoteSource`.
    """

    __tablename__ = "notes"
    # AUTOINCREMENT, so an id is never handed out twice. The assistant rewrites notes by id,
    # and one it still holds after the owner deleted the note must find nothing rather than
    # the note that was written next.
    __table_args__ = (
        Index("ix_notes_created_at", "created_at"),
        Index("ix_notes_game_id", "game_id"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    symbols: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    shapes: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    game_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("games.id", ondelete="CASCADE"))
    position_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("positions.id"))
    # SET NULL rather than CASCADE: unpinning a line must not silently take the thinking
    # that was written about it, and a note whose line is gone still says something.
    line_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("lines.id", ondelete="SET NULL")
    )
    ply: Mapped[int | None] = mapped_column(Integer)
    # The Board the note was saved from, every line of it (`services.live.snapshot`). Deferred,
    # since a pasted analysis can be a thousand moves and a list of notes shows none of them;
    # `has_board` is what a list needs to know.
    board: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True), deferred=True)
    has_board: Mapped[bool] = column_property(board.is_not(None))
    source: Mapped[NoteSource] = mapped_column(
        EnumString(NoteSource), nullable=False, default=NoteSource.WEB
    )
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )

    game: Mapped[Game | None] = relationship()
    position: Mapped[Position | None] = relationship()
    line: Mapped[Line | None] = relationship(back_populates="notes")


class Collection(Base):
    """A named, coloured group of games: a league, a club season, the games against a rival.

    A grouping and a filter, never a hiding place. A game in a collection is still one of
    the owner's games everywhere — the library, Stats, the dashboard and the explorer count
    it exactly as before — and the collection is one more thing any of them can be narrowed
    to. A game may sit in any number of them.

    `rule` is an optional library filter over *new* imports, a subset of the `/games` query
    vocabulary (`services.collections.RULE_KEYS`): every game an import stores that matches
    it joins the collection as it arrives. A rule never re-runs over old games on its own;
    that is the explicit "apply to existing". NULL is no rule, and an empty rule is stored as
    NULL rather than as a filter that matches all.

    `color` is a key into the app's palette rather than a colour (`services.collections
    .COLORS`), so a theme change recolours every collection with it. `name` is unique
    case-insensitively, which the service enforces; the constraint here is the exact-case
    backstop.

    AUTOINCREMENT, so an id is never handed out twice: a rule book another process loaded
    (a CLI sync) and a bookmarked `/games?collection=` both hold ids, and a deleted
    collection's id reused by a new one would file games into, or show, the wrong group.
    """

    __tablename__ = "collections"
    __table_args__ = (
        UniqueConstraint("name", name="uq_collections_name"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(40), nullable=False)
    color: Mapped[str] = mapped_column(
        String(16), nullable=False, default="accent", server_default="accent"
    )
    description: Mapped[str | None] = mapped_column(Text)
    # Whether the rail shows it under Collections, one click from anywhere. The owner's
    # choice per collection; nothing else reads it.
    pinned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    rule: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))
    # When `rule` took the form it has now: set with the collection and moved by every edit
    # that really changes the rule. A game whose side or opening is learned after it was
    # imported is offered to the rules that stood when it arrived — a rule written since would
    # be reaching back into the library, which is `apply_rule`'s job alone.
    rule_set_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    # Whether the owner has run the rule, in the form it has now, over the games already there
    # (`apply_rule`). Then it covers those too: one that did not match only because its side or
    # its opening was not known yet is offered to it like a game that arrived later.
    rule_reaches_back: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)


class GameCollection(Base):
    """One game in one collection, and how it got there.

    `added_by` is `manual` for a game the owner put there and `rule` for one the
    collection's rule took in as it was imported (or by an explicit "apply to existing").
    The two are kept apart because they answer different questions later — which games a
    rule is responsible for — and because a rule never takes back what a hand put in
    (`services.collections.follow_opening`).

    Both keys cascade: deleting a game or a collection takes the membership with it, and
    `services.games.delete_games` deletes these rows first anyway, child-first, for a
    database whose foreign keys are not enforced.
    """

    __tablename__ = "game_collections"
    __table_args__ = (Index("ix_game_collections_collection_id", "collection_id"),)

    game_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("games.id", ondelete="CASCADE"), primary_key=True
    )
    collection_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True
    )
    added_by: Mapped[str] = mapped_column(String(16), nullable=False)
    added_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)


class CollectionRemoval(Base):
    """One game the owner took out of one collection by hand.

    A rule is asked about the same game again when something it names becomes known late: the
    owner's side, or the opening of a correspondence game as its moves are entered. Without
    this row that second answer would bring back what a hand took out. It goes when the owner
    puts the game back, by hand or by asking for the matching games again.

    Deleted with its game or its collection the way `GameCollection` is.
    """

    __tablename__ = "collection_removals"

    game_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("games.id", ondelete="CASCADE"), primary_key=True
    )
    collection_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True
    )


class SavedFilter(Base):
    """A named cut of the library: one row of the rail's Filters fold.

    `filters` is what `services.saved_filters.normalize_filters` makes of it — the keys in one
    fixed order and none that narrows nothing — so its text is the cut's identity and the
    unique constraint is what keeps one cut from being saved twice. `name` is plain text and
    may repeat. AUTOINCREMENT, so a stale tab's "forget" can never reach a newer filter.
    """

    __tablename__ = "saved_filters"
    __table_args__ = (
        UniqueConstraint("filters", name="uq_saved_filters_filters"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(40), nullable=False)
    filters: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)


class RepertoireMove(Base):
    """One move in one of the owner's two opening repertoires: what they intend to play.

    A tree rather than a list of lines, because that is what a repertoire is: `parent_id`
    is the move this one answers and a NULL parent is a first move from the standard start
    position. There are exactly two trees, one per `color` — the colour the *owner* plays,
    which is what decides whose moves are choices and whose are the ones being prepared
    against. Nothing here is a game and nothing joins to `games`: this is what the owner
    means to play, not what they have played, and mixing the two would make the explorer's
    counts lie.

    `rank` orders siblings and 0 is the main line, so promoting a move is a renumbering of
    its siblings rather than a column that says "main". `epd` is the normalised position
    *after* the move, keyed exactly as `positions.fen` is (`explorer.normalize_fen`), which
    is what makes a repertoire lookup transposition-aware: two paths that reach the same
    position carry the same EPD and can be found from a board without walking the tree.

    `comment` is the PGN-comment-style note on the move, empty rather than NULL so a tree
    payload never has to distinguish "no comment" from "the comment is nothing".

    Deletes of a subtree are done in the service, in Python: SQLite would need the
    self-referential cascade turned on per connection, and a repertoire is small enough
    that collecting the descendants and deleting them by id is the honest version.
    """

    __tablename__ = "repertoire_moves"
    # AUTOINCREMENT, so an id is never handed out twice. The page and the assistant both
    # delete by id, and an id one of them still holds after the other deleted its move must
    # find nothing rather than the move that was added next.
    __table_args__ = (
        Index("ix_repertoire_moves_color_parent_id", "color", "parent_id"),
        Index("ix_repertoire_moves_color_epd", "color", "epd"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    color: Mapped[Color] = mapped_column(EnumString(Color), nullable=False)
    parent_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("repertoire_moves.id"))
    move_uci: Mapped[str] = mapped_column(String(UCI_LENGTH), nullable=False)
    move_san: Mapped[str] = mapped_column(String(SAN_LENGTH), nullable=False)
    epd: Mapped[str] = mapped_column(String(FEN_LENGTH), nullable=False)
    comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    rank: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )


class CorrespondenceGame(Base):
    """The live state of one correspondence game: one row per `Game` being played.

    A correspondence game *is* a `Game` — imported through the ordinary pipeline with
    `Source.ICCF` (or `MANUAL`), `Speed.CORRESPONDENCE` and `Result.UNKNOWN` — and this row
    is what is true only while it is still being played: where it is being played, when the
    owner's move is due, and how long they get after each of the opponent's. When the game
    finishes the row stays, because the tree hangs off it and the deadline arithmetic is
    part of the game's history.

    Two things are deliberately *not* stored. Whose move it is, is `Game.ply_count`'s parity
    against `Game.owner_color`; whether the game is finished is `Game.result != "*"`.
    Storing either would be a second copy of a fact the game already answers, and the two
    would eventually disagree — `services.correspondence` derives both on read.
    """

    __tablename__ = "correspondence_games"
    __table_args__ = (Index("ix_correspondence_games_reply_due", "reply_due"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("games.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    # The tournament and the game's page on the server it is played on. Both go into the
    # PGN headers (`Event`, `Site`) every time the move list is rebuilt.
    event: Mapped[str | None] = mapped_column(String(128))
    url: Mapped[str | None] = mapped_column(String(512))
    # When the owner's move is due. Typed by the owner off the server's page and cleared
    # when they move — never computed here, because the server the game is played on is the
    # authority on the clock and a guess at it would sort the list wrongly.
    reply_due: Mapped[datetime | None] = mapped_column(UtcDateTime)
    last_move_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )

    game: Mapped[Game] = relationship()


class CorrespondenceNode(Base):
    """One position in one correspondence game's tree: the move into it, and what it means.

    The tree is the player's work. Its root has no parent and no move and stands on the
    game's first position; every other node is a move played from its parent's position,
    and the nodes flagged `played` are the game as it has actually gone — one path from the
    root whose moves are `Game.moves_uci`, which `services.correspondence` enforces on
    every mutation.

    `epd` is the normalised position *after* the move, keyed exactly as `positions.fen` is
    (`explorer.normalize_fen`), which is what lets a node read the evaluations another
    branch, another game or another engine already earned for that position.

    Legality is not a constraint here and cannot be: a move is legal or not against its
    parent's board, so the replay in the service is the validation, and it is where
    `move_san` comes from — a stored SAN can never disagree with the position it was
    written in. Repetition, the fifty-move counter and a dead position are properties of
    the *path* to a node rather than of the node, so they are computed on read and stored
    nowhere.

    `rank` orders siblings and 0 is first, the repertoire's rule; deletes of a subtree are
    done in Python for the repertoire's reason.
    """

    __tablename__ = "correspondence_nodes"
    __table_args__ = (
        UniqueConstraint(
            "parent_id", "move_uci", name="uq_correspondence_nodes_parent_id_move_uci"
        ),
        Index("ix_correspondence_nodes_game_id_parent_id", "game_id", "parent_id"),
        Index("ix_correspondence_nodes_epd", "epd"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("games.id", ondelete="CASCADE"), nullable=False
    )
    parent_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("correspondence_nodes.id", ondelete="CASCADE")
    )
    # NULL on the root and nowhere else: the root is a position nobody moved into.
    move_uci: Mapped[str | None] = mapped_column(String(UCI_LENGTH))
    move_san: Mapped[str | None] = mapped_column(String(SAN_LENGTH))
    epd: Mapped[str] = mapped_column(String(FEN_LENGTH), nullable=False)
    # Half-moves from the game's first position, so the root is 0.
    ply: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rank: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    played: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Which engine's verdict the tree reads here; NULL is "the deepest one there is".
    pinned_engine_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("engines.id", ondelete="SET NULL")
    )
    mark: Mapped[CorrespondenceMark | None] = mapped_column(EnumString(CorrespondenceMark))
    # This move was sent to the opponent as a conditional continuation.
    conditional: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # The lines under this move are folded away on screen. A view preference, but one that
    # belongs to the line rather than to a browser: a tree the owner tidied on the desktop
    # arrives tidy on the laptop, and stays tidy after the game is finished.
    collapsed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # The owner's note on the move, empty rather than NULL so a tree payload never has to
    # tell "no comment" from "the comment is nothing".
    comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )


class CorrespondenceEval(Base):
    """What one engine knows about one position. Keyed by the position, not by the node.

    This is the one table here that does not hang off a game, and that is the whole design:
    a transposition inside one tree, the same opening in two of the owner's games, and a
    node deleted and added again all read the same verdict. The tree is where the player is
    looking; this is what the engines know.

    `engine_name` and `engine_version` are copied off the engine row so a verdict still
    reads after the row is deleted or upgraded — the id goes to NULL with the row, and the
    name is what the pane shows. Scores are from the side to move's point of view, exactly
    as `MoveEval` stores them, and exactly one of `cp` and `mate` is set.

    A checkpoint only ever moves a row forward: a shallower result never overwrites a
    deeper one, so a thirty-second task landing on a position a three-day search already
    settled changes nothing.
    """

    __tablename__ = "correspondence_evals"
    __table_args__ = (
        UniqueConstraint("epd", "engine_id", name="uq_correspondence_evals_epd_engine_id"),
        Index("ix_correspondence_evals_epd", "epd"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epd: Mapped[str] = mapped_column(String(FEN_LENGTH), nullable=False)
    engine_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("engines.id", ondelete="SET NULL")
    )
    engine_name: Mapped[str] = mapped_column(String(64), nullable=False)
    engine_version: Mapped[str | None] = mapped_column(String(64))
    cp: Mapped[int | None] = mapped_column(Integer)
    mate: Mapped[int | None] = mapped_column(Integer)
    depth: Mapped[int | None] = mapped_column(Integer)
    nodes: Mapped[int | None] = mapped_column(Integer)
    # Accumulated across pauses: a search resumed after a night is one search's time.
    time_ms: Mapped[int | None] = mapped_column(Integer)
    # `MoveEval.best_lines`' shape: [{"multipv": 1, "cp": 34, "mate": null, "pv": [...]}].
    # In this row's frame, which is the side to move's: line 1's score is the row's own
    # `cp`/`mate`, and a reader turns the whole row once or not at all.
    best_lines: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON(none_as_null=True))
    # One entry per completed depth, capped: [{"depth", "nodes", "cp", "mate", "best"}].
    # The eval's trajectory, which is how a player judges whether a number has settled.
    history: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    # {"wdl": ..., "dtz": ..., "source": ...} once a probe has answered, NULL otherwise. A
    # tablebase verdict outranks any search.
    tablebase: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))
    updated_at: Mapped[datetime] = mapped_column(
        UtcDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )


class CorrespondenceSearch(Base):
    """One engine at work on one node: the row that survives a restart.

    A search is Device-local work rather than Library data — the tree and its evaluations
    are what is worth keeping — but it is a row and not a dictionary in a process, because
    a search runs for days and a restart must be able to say what was running, what was
    parked and what was lost. The worker reacts to these rows; nothing but the worker owns
    a process.

    `kind` splits the two engine modes: a `search` is infinite and runs in the
    correspondence pool, a `task` is bounded and is carried by the `AnalysisRun` named in
    `run_id`. All three limits NULL is a search with no end but the owner's; a task always
    carries a node budget. `warm` says a paused search still holds its process, hash
    intact — which a restart makes false for every row.

    At most one search in `queued`, `running` or `paused` per (node, engine); the service
    enforces it, because "one at a time unless it has finished" is not a shape a unique
    index can hold.
    """

    __tablename__ = "correspondence_searches"
    # AUTOINCREMENT, as on `analysis_runs`: an engine needs a moment to stop, and what it
    # writes last must not end the search that was started after its own was deleted.
    __table_args__ = (
        Index("ix_correspondence_searches_node_id", "node_id"),
        Index("ix_correspondence_searches_status", "status"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    node_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("correspondence_nodes.id", ondelete="CASCADE"), nullable=False
    )
    engine_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("engines.id", ondelete="SET NULL")
    )
    multipv: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    kind: Mapped[SearchKind] = mapped_column(
        EnumString(SearchKind), nullable=False, default=SearchKind.SEARCH
    )
    # The queued run carrying a task; NULL for a search. Deliberately not a foreign key:
    # `analysis_runs.correspondence_search_id` already points the other way, and two
    # enforced references between the same pair of tables is a cycle neither SQLite's
    # `CREATE TABLE` order nor SQLAlchemy's topological sort can resolve. That column is
    # the one with the constraint, because it is what `complete_run` reads; this is the
    # search's own note of which run is carrying it, and a run that is gone reads as one.
    run_id: Mapped[int | None] = mapped_column(Integer)
    limit_depth: Mapped[int | None] = mapped_column(Integer)
    limit_nodes: Mapped[int | None] = mapped_column(Integer)
    limit_seconds: Mapped[int | None] = mapped_column(Integer)
    # The `Threads` and `Hash` (MB) of this search alone, kept because a restart starts its
    # process again and has to give it the same. NULL is the engine row's own value, read
    # when the process starts; always NULL on a task and on a runner's engine.
    threads: Mapped[int | None] = mapped_column(Integer)
    hash_mb: Mapped[int | None] = mapped_column(Integer)
    # What an expansion still has left to do below this task, carried on the row because
    # nothing else survives the hours between queueing a task and absorbing its answer: how
    # many children to make of the lines it comes back with, and how many stages of that to
    # go on for. NULL on a task that was queued on its own — one position, one verdict,
    # nothing under it — and on every `search`. Copied onto each child's own task as it is
    # queued, one stage lower, so an expansion unwinds without any state but these two.
    expand_width: Mapped[int | None] = mapped_column(Integer)
    expand_stages: Mapped[int | None] = mapped_column(Integer)
    # UCI `searchmoves`: the moves this search is restricted to, NULL for all of them.
    root_moves: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))
    status: Mapped[SearchStatus] = mapped_column(
        EnumString(SearchStatus), nullable=False, default=SearchStatus.QUEUED
    )
    warm: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Which host is running it; NULL for this one.
    runner_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("runners.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    paused_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    heartbeat_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    error: Mapped[str | None] = mapped_column(Text)
    stderr: Mapped[str | None] = mapped_column(Text)


# The notes full-text index is not a table SQLAlchemy can declare, so importing it here is
# what registers the hook that builds it alongside the tables that are.
from backend.db import fts  # noqa: E402, F401  (registers the notes_fts after_create hook)
