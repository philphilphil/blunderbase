from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from typing import Any

from mcp.server import MCPServer
from mcp.types import TextContent
from sqlalchemy.orm import Session, sessionmaker

from backend.config import Settings, get_settings
from backend.db.enums import NoteSource, Platform, Result
from backend.db.session import get_sessionmaker
from backend.mcp import arguments as args
from backend.mcp import payloads
from backend.mcp.errors import (
    BAD_ARGUMENT,
    NOT_IMPLEMENTED,
    QUEUE_FULL,
    UNKNOWN_GAME,
    CoachError,
    guarded,
)
from backend.mcp.features import FeatureGate
from backend.services import accounts as accounts_service
from backend.services import analysis as analysis_service
from backend.services import collections as collections_service
from backend.services import explorer as explorer_service
from backend.services import games as games_service
from backend.services import live as live_service
from backend.services import maia_live as maia_live_service
from backend.services import mcp_tools as mcp_tools_service
from backend.services import notes as notes_service
from backend.services import position_knowledge as position_knowledge_service
from backend.services import reference as reference_service
from backend.services import repertoire as repertoire_service
from backend.services import repertoire_deviations as deviations_service
from backend.services import runners as runners_service
from backend.services import stats as stats_service
from backend.services.games import GameFilters

SERVER_NAME = "blunderbase"

# Defaults and caps. A coach tool answers into a chat turn, so every list has a ceiling
# and the default is the smallest answer that is still an answer; the drill-down is
# always another call with a bigger number or a narrower filter.
DEFAULT_GAMES = 5
MAX_GAMES = 25
DEFAULT_WORST_MOMENTS = 3
MAX_WORST_MOMENTS = 8
DEFAULT_MOMENTS = 5
MAX_MOMENTS = 25
DEFAULT_SEARCH = 20
MAX_SEARCH = 100
DEFAULT_POSITIONS = 10
MAX_POSITIONS = 50
# Plies of each game find_positions writes out when asked: twenty moves is past any opening.
MAX_OPENING_PLIES = 40
DEFAULT_DEVIATIONS = 10
MAX_DEVIATIONS = 50
DEFAULT_DEPARTURES = 15
MAX_DEPARTURES = 60
# Openings one get_stats answer lists. A library has a few hundred ECO codes in it, and
# past the first few dozen each one is a game or two.
MAX_OPENINGS = 40
DEFAULT_CONTINUATIONS = 12
MAX_CONTINUATIONS = 40
DEFAULT_NOTES = 20
MAX_NOTES = 100
# An export is a document rather than a listing, and a document the size of the whole
# memory is one nobody reads. This is the ceiling; the filters are the answer.
MAX_EXPORT_NOTES = 200
DEFAULT_RATING_POINTS = 24
MAX_RATING_POINTS = 200
# Games one add_to_collection / remove_from_collection call moves: the ceiling the web
# app's own request has, so the two surfaces refuse the same list.
MAX_COLLECTION_GAMES = 500

# Points kept from a game's eval curve. Enough to see the shape of the game; the moves
# themselves are what `get_game` is for.
CURVE_POINTS = 16

# `analyze_position` blocks the caller's turn, so its budget is bounded no matter what
# was asked for.
DEFAULT_BUDGET_NODES = 500_000
MAX_BUDGET_NODES = 5_000_000

# Refuse to enqueue past this many waiting runs: a queue nobody will reach the end of is
# worse than a "not now", and the coach can say so.
MAX_QUEUED_RUNS = 200

# How much of a failed run's error text a status answer carries.
ERROR_TAIL = 400

# The instructions a client is sent on connecting, in the order they are read. A section
# keyed by an optional feature (`services.mcp_tools.FEATURES`) is sent only while that
# feature is switched on, so the text never mentions a tool the list does not carry —
# `FeatureGate` composes it per request with `instructions`. Each section stands on its
# own for the same reason: none leans on one that may be left out.
INSTRUCTION_SECTIONS: tuple[tuple[str | None, str], ...] = (
    (
        None,
        """Blunderbase is the owner's personal chess database: every game they
have played, with pre-computed engine analysis.

Answer chess questions from these tools rather than from the board — the engine numbers
here are the truth, and your job is to read them, plan training and remember.
Evaluations are in win percentage (0-100) from the mover's side; `win_loss` is how much
of it a move gave away, and a classification only appears on an inaccuracy, mistake or
blunder. `cp` (centipawns) and `mate` are from the mover's side too, in engine lines as
well: positive is good for the mover, White or Black.
Stats and the worst recent moments also say what kind of error a mistake or
blunder was: `hung` (a piece gone at once, or mate in one allowed), `tactic` (a piece lost a
few moves later, or a longer mate allowed), `missed` (no piece lost, but a piece, a mate or a
winning lead let slip) or `positional` (no piece lost, just worse).
Start wide (get_last_games, get_worst_recent_moments, get_stats) and drill down
(find_blunders, get_game, opening_explorer, find_positions) rather than pulling whole games first.
A tool that takes a position takes it as a `fen` or, where it has one, as `moves` from the
start ("e4 c5"). get_position says at once what the owner knows about one.
A requested analysis is queued, not immediate: request_analysis returns a run id to poll.
Write what you learn down with save_note, and open a session with search_notes; a note can
be pinned to a variation as well as to a move (save_line, get_lines), and export_notes
hands the memory back as one document.
The owner groups games into named collections (a league, a training block): read
list_collections, then pass `collection` — its name or id — to search_games,
get_last_games, get_stats, find_blunders, find_positions or opening_explorer to ask about
just those games.""",
    ),
    (
        mcp_tools_service.REPERTOIRE.key,
        """The owner keeps two opening repertoires, one per colour — what they mean to play,
not what they have played: read get_repertoire before recommending an opening move, and say
when a position is outside it. repertoire_deviations puts the two together: where their
games left the repertoire, and who left it.""",
    ),
    (
        None,
        """Theory comes from reference_explorer — the masters and rated-lichess databases,
everyone else's games rather than theirs, where opening_explorer is the owner's own. Keep
the two apart when you quote numbers. A model game worth studying can be brought in with
import_reference_game: it becomes a library game they did not play, analysed and
annotatable, and still counts in nothing.""",
    ),
    (
        mcp_tools_service.MAIA.key,
        """Maia predicts what a human at a rating plays, beside the engine's best move.
Maia is asked at every level this deployment is configured for, so the reading is a
comparison: get_game carries them per ply with `include_maia`, maia_policy asks a live position, and
maia_fill backfills a level a game was analysed before.""",
    ),
    (
        None,
        """The owner may have Blunderbase open beside this chat: show_game, show_position, make_move
and annotate drive the board they are looking at, so show a position rather than spelling
one out. Those moves are an analysis board — they never change a stored game.""",
    ),
)


def instructions(switched_on: frozenset[str]) -> str:
    """The instructions for a server whose optional features `switched_on` are on."""
    return "\n".join(
        text for feature, text in INSTRUCTION_SECTIONS if feature is None or feature in switched_on
    )


# What the server is built with: every optional feature off. `FeatureGate` replaces it on
# every answer that carries it, so this is only what a path around the gate would see.
INSTRUCTIONS = instructions(frozenset())

STATS_DESCRIPTION = (
    "One aggregation over the owner's games. `dimension` is one of: "
    + ", ".join(stats_service.DIMENSIONS)
    + ". Windows accept an ISO date or a relative window like '90d'; `rated` keeps to rated "
    "(true) or casual (false) games; `collection` (a name or id from list_collections) "
    "keeps to the owner's games in that collection. Each answer carries "
    "its buckets and their totals: counts, scores and average win% given away. Compare "
    "speeds, hours, kinds and periods by blunders_per_100_moves, not blunders_per_game: "
    "games differ in length; blunder_rate is the same rate as a fraction of the moves. "
    "blunders_by_kind counts mistakes and blunders as hung (a piece gone at once, or mate in "
    "one allowed), tactic (a piece lost a few moves later, or a longer mate allowed), missed "
    "(no piece lost, but a piece, a mate or a winning lead let slip), positional (no piece "
    "lost, just worse) or unknown (no line to read it off); rating_trend carries hung per game. "
    "Speeds, hours and periods carry winning_games, the analysed games in which the owner had "
    "a win% of 75 or more at some point, and winning_games_won_rate, the share they won. "
    "performance_by_opening has one bucket per ECO code, `name` its commonest opening name, "
    f"and lists the {MAX_OPENINGS} most played (`buckets_left_out` counts the rest); give a "
    "`color` to ask about the openings of one side."
)


class Coach:
    """The session-owning half of the coach surface: one Session per tool call.

    Tools are sync functions, which the SDK runs on a worker thread, so each call takes
    its own Session out of the same pool the API and the workers use. Nothing here
    touches the database itself — every statement below this line is a service call.
    """

    def __init__(
        self, settings: Settings | None = None, sessions: sessionmaker[Session] | None = None
    ) -> None:
        self._settings = settings
        self._sessions = sessions

    @property
    def settings(self) -> Settings:
        return self._settings or get_settings()

    @contextmanager
    def session(self) -> Iterator[Session]:
        factory = self._sessions or get_sessionmaker(self._settings)
        with factory() as session:
            try:
                yield session
                session.commit()
            except Exception:
                session.rollback()
                raise

    def tool_offer(self) -> mcp_tools_service.ToolOffer:
        """What the switches offer right now — asked by `FeatureGate` on each request."""
        with self.session() as session:
            return mcp_tools_service.current_offer(session)


def build_server(
    settings: Settings | None = None,
    sessions: sessionmaker[Session] | None = None,
    *,
    name: str = SERVER_NAME,
) -> MCPServer:
    """The MCP coach surface, ready for either transport.

    `sessions` is the injection seam: a test hands in its own in-memory sessionmaker, and
    everything else lets the shared one be resolved on first use so building a server
    never opens a database.
    """
    coach = Coach(settings, sessions)
    server: MCPServer = MCPServer(name=name, instructions=INSTRUCTIONS)
    server.middleware.append(FeatureGate(coach.tool_offer, instructions))
    _register_convenience(server, coach)
    _register_query(server, coach)
    _register_accounts(server, coach)
    _register_insight(server, coach)
    _register_analysis(server, coach)
    _register_memory(server, coach)
    _register_collections(server, coach)
    _register_runners(server, coach)
    _register_live(server, coach)
    return server


# --- convenience -----------------------------------------------------------


def _register_convenience(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def get_last_games(
        amount: int = DEFAULT_GAMES,
        platform: str | None = None,
        time_control: str | None = None,
        worst_moments: int = DEFAULT_WORST_MOMENTS,
        collection: str | int | None = None,
        rated: bool | None = None,
    ) -> TextContent:
        """The owner's newest games as compact cards: result, colour, opponent and
        rating, opening, the eval curve as [ply, win%] pairs, and the worst moments with
        their classifications. Each win% in the curve is for the player who made that
        ply's move, so it changes sides from one ply to the next: ply 0 is the game's first
        move, so even plies are White's, or Black's when `start_fen` has Black to move.
        `platform` is lichess, chesscom, fics, pgn, manual or otb; `time_control` is
        either a speed (blitz) or a literal clock with its base in seconds (300+3 is five
        minutes plus three seconds a move); `rated` keeps to rated (true) or casual (false)
        games; `collection` (a name or id from list_collections) keeps to the owner's games
        in that collection — search_games lists every game in it."""
        count = args.capped(amount, DEFAULT_GAMES, MAX_GAMES)
        speeds, literal = args.time_control(time_control)
        filters = GameFilters(
            source=args.platform(platform),
            speeds=speeds,
            time_control=literal,
            rated=args.flag(rated, "rated"),
        )
        worst = max(0, min(int(worst_moments), MAX_WORST_MOMENTS))
        ref = args.collection(collection)
        with coach.session() as session:
            filters = _in_collection(session, filters, ref)
            found = games_service.search_games(session, filters, limit=count)
            cards = games_service.game_cards(session, found, worst=worst)
        return payloads.result(
            {
                "games": [payloads.game_card(card, curve_points=CURVE_POINTS) for card in cards],
                "count": len(cards),
            }
        )

    @server.tool()
    @guarded
    def get_worst_recent_moments(
        days: int | None = None, amount: int = DEFAULT_MOMENTS, kind: str | None = None
    ) -> TextContent:
        """The owner's recent blunders, ranked by the win% they gave away — "what should
        I train?". One moment per game, its worst: a game that collapsed would otherwise
        fill the list with one mistake seen three times. Each carries the position, what was
        played, what was better, the phase and the piece, and the game it happened in.
        Its `kind` says how it went wrong: `hung` (a piece gone at once, or mate in one
        allowed), `tactic` (a piece lost a few moves later, or a longer mate allowed),
        `missed` (no piece lost, but a piece, a mate or a winning lead let slip),
        `positional` (no piece lost, just worse), or null when there was no line to read it
        off. Pass `kind` to rank only blunders of that kind, one per game: the worst of that
        kind.
        `days` narrows to games played that recently; `amount` caps the list. The rest of a
        bad game — and every smaller mistake — is on that game's own card."""
        count = args.capped(amount, DEFAULT_MOMENTS, MAX_MOMENTS)
        window = max(1, int(days)) if days is not None else None
        wanted = args.error_kind(kind)
        with coach.session() as session:
            moments = stats_service.get_worst_recent_moments(
                session, days=window, amount=count, kind=wanted
            )
        return payloads.result(
            {
                "moments": [payloads.worst_moment(entry) for entry in moments],
                "count": len(moments),
                "days": window,
            }
        )

    @server.tool()
    @guarded
    def find_blunders(
        kind: str | None = None,
        phase: str | None = None,
        piece: str | None = None,
        clock: str | None = None,
        since: str | None = None,
        until: str | None = None,
        platform: str | None = None,
        color: str | None = None,
        time_control: str | None = None,
        collection: str | int | None = None,
        rated: bool | None = None,
        sort: str = "worst",
        limit: int = DEFAULT_MOMENTS,
        offset: int = 0,
    ) -> TextContent:
        """Every blunder behind a number in get_stats, one by one: "show me my hung pieces",
        "which knight moves lost me endgames?". Unlike get_worst_recent_moments a game is
        not cut down to its worst. `kind` (hung, tactic, missed, positional), `phase`
        (opening, middlegame, endgame), `piece` (pawn to king) and `clock` ('<10s', '<30s',
        '<60s', '>=60s') are get_stats' own buckets; give several to narrow to blunders in
        all of them. The other filters are get_stats' too, so `total` is the count it gave.
        `sort` is worst (win% given away) or newest; page with `limit` and `offset`."""
        speeds, literal = args.time_control(time_control)
        filters = GameFilters(
            since=args.when(since, "since"), until=args.when(until, "until"),
            source=args.platform(platform), color=args.color(color), speeds=speeds,
            time_control=literal, rated=args.flag(rated, "rated"),
        )
        wanted = args.error_kind(kind)
        ref = args.collection(collection)
        with coach.session() as session:
            found = stats_service.list_blunders(
                session,
                filters=_in_collection(session, filters, ref),
                kind=wanted,
                phase=args.one_of(phase, stats_service.PHASES, "phase"),
                piece=args.one_of(piece, stats_service.PIECES, "piece"),
                clock=args.one_of(clock, stats_service.CLOCK_BANDS, "clock"),
                sort=args.one_of(sort, stats_service.BLUNDER_SORTS, "sort") or "worst",
                limit=args.capped(limit, DEFAULT_MOMENTS, MAX_MOMENTS),
                offset=args.offset(offset),
            )
        return payloads.result(
            {
                "blunders": [payloads.blunder(entry) for entry in found["blunders"]],
                "count": len(found["blunders"]),
                "total": found["total"],
            }
        )

    @server.tool()
    @guarded
    def compare_periods(
        dimension: str,
        then_start: str,
        then_end: str,
        now_start: str,
        now_end: str | None = None,
    ) -> TextContent:
        """The same stats dimension across two windows — "am I getting better at X?".
        Each bound is an ISO date or a relative window like '90d'; `now_end` defaults to
        now. The answer carries both periods and the delta between them."""
        then = args.period(then_start, then_end, "then")
        now = args.period(now_start, now_end, "now")
        with coach.session() as session:
            comparison = stats_service.compare_periods(session, dimension.strip(), then, now)
        if comparison["dimension"] == stats_service.BY_OPENING:
            comparison = payloads.most_played(comparison, MAX_OPENINGS)
        return payloads.result(comparison)


# --- query -----------------------------------------------------------------


def _register_query(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def search_games(
        since: str | None = None,
        until: str | None = None,
        platform: str | None = None,
        color: str | None = None,
        eco: str | None = None,
        result: str | None = None,
        outcome: str | None = None,
        time_control: str | None = None,
        opponent: str | None = None,
        variant: str | None = None,
        has_blunders: bool | None = None,
        analyzed: bool | None = None,
        text: str | None = None,
        limit: int = DEFAULT_SEARCH,
        offset: int = 0,
        whose: str | None = None,
        collection: str | int | None = None,
        rated: bool | None = None,
    ) -> TextContent:
        """Games matching any combination of filters, newest first, as compact rows.
        `outcome` is win/loss/draw from the owner's side; `result` is the PGN result
        (1-0, 0-1, 1/2-1/2). `eco` matches a code or a prefix (C6 for all of C60-C69),
        `text` searches names, openings and terminations, `rated` keeps to rated (true) or
        casual (false) games. Dates accept an ISO date or a relative window like '30d'.
        `whose` is "mine" (the owner's games), "others" (games added from the reference
        books) or "all"; it defaults to "mine", and to "all" when `collection` is given,
        because a collection's games are every game in it. `collection` is a name or id
        from list_collections; a row's `collections` lists the ids it is in. Follow up with
        get_game for the moves."""
        ref = args.collection(collection)
        speeds, literal = args.time_control(time_control)
        filters = GameFilters(
            since=args.when(since, "since"),
            until=args.when(until, "until"),
            source=args.platform(platform),
            color=args.color(color),
            eco=eco,
            result=args.member(Result, result, "result"),
            outcome=outcome,
            speeds=speeds,
            time_control=literal,
            opponent=opponent,
            variant=variant,
            has_blunders=has_blunders,
            analyzed=analyzed,
            text=text,
            rated=args.flag(rated, "rated"),
            # A collection's card in the web app opens every game in it too
            # (`collectionPath`, web/src/lib/collections.ts).
            mine=args.whose(whose or ("all" if ref is not None else "mine")),
        )
        count = args.capped(limit, DEFAULT_SEARCH, MAX_SEARCH)
        start = args.offset(offset)
        with coach.session() as session:
            filters = _in_collection(session, filters, ref)
            found = games_service.search_games(session, filters, limit=count, offset=start)
            rows = [
                payloads.game_row(summary)
                for summary in games_service.game_summaries(session, found)
            ]
            total = games_service.count_games(session, filters)
        return payloads.result(
            {"games": rows, "count": len(rows), "total": total, "offset": start}
        )

    @server.tool()
    @guarded
    def get_game(
        game_id: int,
        ply_start: int | None = None,
        ply_end: int | None = None,
        include_notes: bool = True,
        include_lines: bool = False,
        include_maia: bool = False,
    ) -> TextContent:
        """One game move by move, with the eval after each ply, the classification and
        better move on every inaccuracy, mistake and blunder, and any notes. `cp`, `mate`
        and `win_after` are from the side of the player who made the move: positive is good
        for them, also for Black.
        `include_maia` adds what Maia expects a human to play in each position, at every
        level a Maia pass has run for, and nothing while the owner has Maia switched off.
        That is ten times the rest of the answer, so ask for it with a ply range, for the
        moves in question. Its `expected_score` (0-1) and `wdl` (win, draw, loss, per
        thousand) are from the same player's side.
        Each move says its `color` and `move_number`; read those rather than ply parity,
        since a game with a `start_fen` may begin with Black or deep into the game.
        Narrow a long game with a ply range (half-moves, end exclusive); `include_lines` adds
        the engine's multi-PV lines for the position before the move, from the same player's
        side, which are large."""
        window = args.ply_range(ply_start, ply_end)
        detail_range = None if window is None else (window[0], window[1] - 1)
        with coach.session() as session:
            detail = games_service.get_game_detail(
                session, int(game_id), ply_range=detail_range, include_notes=include_notes
            )
        if detail is None:
            raise CoachError(UNKNOWN_GAME, f"no game with id {game_id}", game_id=int(game_id))

        payload = {
            "game": payloads.game_row(detail["game"]),
            "ply_range": list(window) if window is not None else None,
            "moves": [
                payloads.move_row(move, include_lines=include_lines, include_maia=include_maia)
                for move in detail["moves"]
            ],
            "runs": [payloads.run_row(run) for run in detail["runs"]],
        }
        if include_notes:
            payload["notes"] = [payloads.note_row(note) for note in detail.get("notes", ())]
        return payloads.result(payload)

    @server.tool()
    @guarded
    def find_positions(
        fen: str | None = None,
        moves: str | list[str] | None = None,
        color: str | None = None,
        speeds: list[str] | None = None,
        since: str | None = None,
        until: str | None = None,
        collection: str | int | None = None,
        opening_plies: int = 0,
        limit: int = DEFAULT_POSITIONS,
        offset: int = 0,
        motif: str | None = None,
    ) -> TextContent:
        """"Have I been here before?" and "show me all my Sicilians" — the owner's games
        that reached a position, newest first, with the move played there, what it cost, and
        how the game ended. Name the position by `fen` (a full FEN or an EPD; move counters
        are ignored) or by the `moves` that lead to it from the start, like "e4 c5". What is
        matched is the position, so games that got there by another move order are found too.
        `speeds` (like ["blitz","rapid"]), `since` and `until` (ISO dates or timestamps, or a
        relative window like '90d') and `collection` (a name or id from list_collections)
        narrow the games. `opening_plies` (up to 40) adds the first that many half-moves of
        each game as `opening_moves`, to compare openings without opening every game. A game
        is listed once; `visits` says when it stood there more often. `total` counts them
        all; page with `limit` and `offset`."""
        if motif:
            raise CoachError(
                NOT_IMPLEMENTED,
                "motif filters need tactical motif detection, which no analysis pass "
                "produces yet; search by FEN, or use get_stats for what is aggregated",
                motif=motif,
            )
        position, _line = args.position(fen, moves)
        count = args.capped(limit, DEFAULT_POSITIONS, MAX_POSITIONS)
        start = args.offset(offset)
        ref = args.collection(collection)
        with coach.session() as session:
            page = explorer_service.games_through(
                session,
                str(position),
                color=args.color(color),
                limit=count,
                offset=start,
                opening_plies=max(0, min(int(opening_plies), MAX_OPENING_PLIES)),
                speeds=args.speeds(speeds),
                since=args.when(since, "since"),
                until=args.when(until, "until"),
                collection=_collection_id(session, ref),
            )
        found = [{**row, "game": payloads.game_row(row["game"])} for row in page["games"]]
        return payloads.result(
            {"games": found, "count": len(found), "total": page["total"], "offset": start}
        )

    @server.tool()
    @guarded
    def get_position(
        fen: str | None = None, moves: str | list[str] | None = None
    ) -> TextContent:
        """What the owner already knows about one position, in one call: their notes on it,
        how many of their games stood there and how those went, the newest few of them, how
        many model games pass through it, and, while the repertoire is switched on, what it
        says there for each colour. Name the position by `fen` or by the `moves` that lead to
        it, like "e4 c5"; any move order into it counts. There is no evaluation here:
        analyze_position gives one, and opening_explorer the whole tree of moves."""
        position, _line = args.position(fen, moves)
        with coach.session() as session:
            answer = position_knowledge_service.position_knowledge(session, str(position))
        return payloads.result(payloads.knowledge(answer))

    @server.tool()
    @guarded
    def get_player_profile(rating_points: int = DEFAULT_RATING_POINTS) -> TextContent:
        """Who the owner is, by the numbers: their accounts, ratings over time per
        platform and speed, and volume by source, speed and year. `rating_points` caps
        how many points each rating series carries."""
        points = args.capped(rating_points, DEFAULT_RATING_POINTS, MAX_RATING_POINTS)
        with coach.session() as session:
            profile = games_service.get_player_profile(session, max_points=points)
        return payloads.result(profile)


# --- accounts --------------------------------------------------------------


def _register_accounts(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def register_account(platform: str, username: str) -> TextContent:
        """Tell the database that a username on `lichess`, `chesscom`, or `fics` is one
        the owner plays under, and claim the games already stored under it. This is the fix
        when games come back with no colour, opponent or rating: they were imported before any
        account named their owner. Safe to repeat — a game whose side is already known
        keeps it."""
        kind = args.member(Platform, platform, "platform")
        if kind is None:
            raise CoachError(BAD_ARGUMENT, "a platform is required")
        with coach.session() as session:
            account, filled = accounts_service.register_and_reconcile(session, kind, username)
            payload = accounts_service.account_payload(
                account, accounts_service.attributed_counts(session).get(account.id, 0)
            )
            unclaimed = accounts_service.unclaimed_games(session)
        return payloads.result(
            {
                "account": payload,
                "linked": filled.linked,
                "colored": filled.colored,
                "unclaimed": unclaimed,
            }
        )


# --- stats and explorer ----------------------------------------------------


def _register_insight(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def opening_explorer(
        fen: str | None = None,
        moves: str | list[str] | None = None,
        eco: str | None = None,
        color: str | None = None,
        limit: int = DEFAULT_CONTINUATIONS,
        min_games: int = 1,
        speeds: list[str] | None = None,
        since: str | None = None,
        until: str | None = None,
        collection: str | int | None = None,
    ) -> TextContent:
        """The owner's personal opening tree from a position: how often they played each
        continuation, how they scored, the average win% they gave away playing it, and
        where they leave their own book. Enter by FEN, by the `moves` from the start (like
        "e4 c5"), by ECO code, or by none of them for the starting position. There is no
        reference database here — this is their games only.
        `speeds` (like ["blitz","rapid"]), `since` and `until` (ISO dates or timestamps, or
        a relative window like '90d') and `collection` (a name or id from list_collections)
        narrow which of their games count.
        The accuracy numbers (`blunders`, `avg_win_loss`) count the owner's own moves, so
        they are zero and null on a continuation only the opponent ever played there."""
        start, line = args.position(fen, moves, required=False)
        ref = args.collection(collection)
        with coach.session() as session:
            tree = explorer_service.opening_explorer(
                session,
                fen=start,
                eco=eco,
                color=args.color(color),
                limit=args.capped(limit, DEFAULT_CONTINUATIONS, MAX_CONTINUATIONS),
                min_games=max(1, int(min_games)),
                line=line,
                speeds=args.speeds(speeds),
                since=args.when(since, "since"),
                until=args.when(until, "until"),
                collection=_collection_id(session, ref),
            )
        return payloads.result(tree)

    @server.tool()
    @guarded
    def reference_explorer(
        source: str,
        fen: str | None = None,
        moves: str | list[str] | None = None,
        speeds: list[str] | None = None,
        ratings: list[int] | None = None,
        limit: int = reference_service.DEFAULT_MOVES,
        top_games: int = reference_service.DEFAULT_TOP_GAMES,
    ) -> TextContent:
        """The *reference* database from a position — everyone else's games, not the
        owner's. `source` is "masters" (over-the-board games between titled players) or
        "lichess" (the rated online pools, narrowable with `speeds` like ["blitz","rapid"]
        and `ratings` like [1800,2000]). Name the position by `fen` or by the `moves` to it,
        like "e4 c5". Use it for theory — what is played here, and how
        it scores — and use opening_explorer for what the owner themselves has played;
        never add the two together. Read-only: nothing here is in their library, and the
        `top_games` entries can be opened with get_reference_game (for "lichess" they are
        the highest-rated games first, then recent ones). It is served by Lichess
        and needs the owner to have connected Lichess, so a `reference_token_missing`
        error means asking them to press Connect Lichess in the explorer or on the Import
        page, not that the position is unknown."""
        wanted = str(source or "").strip().casefold()
        if wanted not in reference_service.SOURCES:
            raise CoachError(
                BAD_ARGUMENT,
                f"unknown reference source {source!r}",
                allowed=list(reference_service.SOURCES),
            )
        position, _line = args.position(fen, moves, required=False)
        with coach.session() as session:
            payload = reference_service.explore(
                session,
                source=wanted,
                fen=position,
                speeds=args.tags(speeds),
                ratings=args.ratings(ratings, "ratings") or (),
                limit=args.capped(
                    limit, reference_service.DEFAULT_MOVES, reference_service.MAX_MOVES
                ),
                top_games=args.capped(
                    top_games, reference_service.DEFAULT_TOP_GAMES, reference_service.MAX_TOP_GAMES
                ),
            )
        return payloads.result(payload)

    @server.tool()
    @guarded
    def get_reference_game(source: str, game_id: str) -> TextContent:
        """One game from the reference database, by the id reference_explorer listed under
        `top_games`. `source` is the one it came from — "masters" or "lichess". The answer
        is the players, the result and every move in SAN and UCI: a model game to walk the
        owner through, not one of theirs. Reading it stores nothing and there are no engine
        numbers for it; import_reference_game adds it to the library if they want those."""
        with coach.session() as session:
            payload = reference_service.model_game(
                session, source=str(source or "").strip().casefold(), game_id=str(game_id)
            )
        return payloads.result(payload)

    @server.tool()
    @guarded
    def import_reference_game(source: str, game_id: str) -> TextContent:
        """Add one reference game to the owner's library, by the same `source` and id
        get_reference_game takes. It becomes a library game they did not play: the
        analysis pass is queued, get_game reads it with engine numbers once done, notes
        can be pinned to it — but it counts in no statistic and is not in opening_explorer,
        and search_games finds it only with `whose` "others" or "all", or in a collection
        it is in. Asking twice opens the same game. Answers with the library game and
        whether it was new."""
        with coach.session() as session:
            outcome = reference_service.import_game(
                session, source=str(source or "").strip().casefold(), game_id=str(game_id)
            )
            assert outcome.game is not None
            payload = {
                "game": games_service.game_summary(outcome.game),
                "created": outcome.created,
            }
        return payloads.result(payload)

    @server.tool(description=STATS_DESCRIPTION)
    @guarded
    def get_stats(
        dimension: str,
        since: str | None = None,
        until: str | None = None,
        platform: str | None = None,
        color: str | None = None,
        time_control: str | None = None,
        collection: str | int | None = None,
        rated: bool | None = None,
    ) -> TextContent:
        speeds, literal = args.time_control(time_control)
        filters = GameFilters(
            source=args.platform(platform), color=args.color(color), speeds=speeds,
            time_control=literal, rated=args.flag(rated, "rated"),
        )
        ref = args.collection(collection)
        with coach.session() as session:
            filters = _in_collection(session, filters, ref)
            payload = stats_service.get_stats(
                session,
                dimension.strip(),
                since=args.when(since, "since"),
                until=args.when(until, "until"),
                filters=filters,
            )
        if payload["dimension"] == stats_service.BY_OPENING:
            payload = payloads.most_played(payload, MAX_OPENINGS)
        return payloads.result(payload)

    @server.tool()
    @guarded
    def get_repertoire(
        color: str, fen: str | None = None, moves: str | list[str] | None = None
    ) -> TextContent:
        """What the owner *intends* to play as White or as Black — their prepared opening
        tree, which is a plan and not a record of games. `color` is the side they play.
        Each move carries its `rank` among the moves answering the same position, where
        rank 0 is the main line and the rest are alternatives, plus the owner's own comment
        on it. Give a `fen`, or the `moves` to it like "e4 c5", to ask what the repertoire
        says in one position: it is matched on the position itself, so a transposition finds
        the same preparation. In the tree
        a line that transposes into another one ends where it gets there; ask with that
        move's `epd` as the `fen` before you call it unanswered. Read this
        before recommending an opening move — say what their repertoire says, or say
        plainly that the position is outside it."""
        side = args.color(color)
        if side is None:
            raise CoachError(BAD_ARGUMENT, "a color is required", allowed=["white", "black"])
        position, _line = args.position(fen, moves, required=False)
        with coach.session() as session:
            if position is None:
                payload = repertoire_service.tree(session, side)
            else:
                found = repertoire_service.subtrees_at(session, side, position)
                payload = {
                    "color": str(side),
                    "fen": position,
                    "matches": found,
                    "count": len(found),
                }
        return payloads.result(payload)

    @server.tool()
    @guarded
    def repertoire_deviations(
        color: str,
        by: str | None = None,
        reason: str | None = None,
        speeds: list[str] | None = None,
        since: str | None = None,
        until: str | None = None,
        collection: str | int | None = None,
        departures: int = DEFAULT_DEPARTURES,
        limit: int = DEFAULT_DEVIATIONS,
        offset: int = 0,
    ) -> TextContent:
        """Where the owner's games with `color` left the repertoire they keep for it: "do I
        play what I prepared?", "what should I prepare next?". Positions are compared, not
        move orders, so a game that transposes back has not left yet.
        `departures` groups the games by the position and the move that left it, most
        frequent first, with their score; `games` is the games themselves, newest first,
        paged with `limit` (0 for the groups alone) and `offset`. Both give the last prepared
        position as `fen`, the `line` to it, the `move_san` played there and the `prepared`
        moves. `reason` is `left` (another move than the prepared ones), `line_ended`
        (nothing is prepared from there, so the line could be extended), `game_ended` (the
        game was over first) or `unfinished` (it has no result, like a correspondence game
        still being played, and is in the repertoire so far); the last two have no
        `departures` row. `by` is whose move it was, `owner`
        or `opponent`. Pass either to see only those. `win_after` is for whoever played the
        move, where the game is analysed. `counts` covers every game whatever `by` and
        `reason` say; `outside` are games set up from a position the repertoire never
        reaches. `repertoire_empty` means nothing is prepared for that colour yet.
        `speeds`, `since`, `until` and `collection` narrow the games as in find_positions."""
        side = args.color(color)
        if side is None:
            raise CoachError(BAD_ARGUMENT, "a color is required", allowed=["white", "black"])
        start = args.offset(offset)
        ref = args.collection(collection)
        with coach.session() as session:
            answer = deviations_service.deviations(
                session,
                side,
                scope=explorer_service.GameScope(
                    speeds=tuple(args.speeds(speeds)) or None,
                    since=args.when(since, "since"),
                    until=args.when(until, "until"),
                    collection=_collection_id(session, ref),
                ),
                by=args.one_of(by, deviations_service.MOVERS, "by"),
                reason=args.one_of(reason, deviations_service.REASONS, "reason"),
                limit=max(0, min(int(limit), MAX_DEVIATIONS)),
                offset=start,
                departures=args.capped(departures, DEFAULT_DEPARTURES, MAX_DEPARTURES),
            )
        answer["games"] = [payloads.deviation_game(entry) for entry in answer["games"]]
        return payloads.result({**answer, "offset": start})

    @server.tool()
    @guarded
    def add_repertoire_line(color: str, ucis: list[str]) -> TextContent:
        """Add a line to one of the owner's two repertoires: `ucis` in UCI from the
        starting position, e.g. ["e2e4","e7e5","g1f3"]. Moves already in the tree are
        reused rather than duplicated, also when another move order leads to them, so
        extending a line means sending it whole from move one. A new move goes in as an
        alternative below its siblings; promote_repertoire_move makes it the main one.
        An illegal move stores nothing at all."""
        side = args.color(color)
        if side is None:
            raise CoachError(BAD_ARGUMENT, "a color is required", allowed=["white", "black"])
        wanted = args.moves(ucis)
        if not wanted:
            raise CoachError(BAD_ARGUMENT, "a repertoire line needs at least one move in UCI")
        with coach.session() as session:
            payload = repertoire_service.add_line(session, side, wanted)
        return payloads.result(payload)

    @server.tool()
    @guarded
    def set_repertoire_comment(move_id: int, comment: str) -> TextContent:
        """Write the note on one repertoire move — the PGN-comment-style line the owner
        reads when they arrive there: the plan, the trap, why this move and not the other.
        `move_id` comes from get_repertoire. An empty comment clears the one that is
        there."""
        with coach.session() as session:
            payload = repertoire_service.update_move(session, int(move_id), comment=comment)
        return payloads.result(payload)

    @server.tool()
    @guarded
    def promote_repertoire_move(move_id: int) -> TextContent:
        """Make one repertoire move the main line of its position (`rank` 0). The others keep
        their order below it, and nothing is removed, so promoting the old main move puts it
        back. `move_id` comes from get_repertoire."""
        with coach.session() as session:
            payload = repertoire_service.update_move(session, int(move_id), promote=True)
        return payloads.result(payload)

    @server.tool()
    @guarded
    def delete_repertoire_move(move_id: int) -> TextContent:
        """Take one move out of a repertoire, with everything prepared after it. There is no
        undo: do this only when the owner asked for this move to go, and tell them first how
        much stands behind it. To play something else, add the new move and promote it; the
        old one can stay as an alternative. What another move order still leads to is kept.
        `move_id` comes from get_repertoire. The answer is what putting it back takes: the
        `lines` that went, for add_repertoire_line in the order given, which keeps the main
        lines main, the `comments` that were on them, and `was_main`, whether it was the main
        move of its position."""
        with coach.session() as session:
            payload = repertoire_service.delete_move(session, int(move_id))
        return payloads.result(payload)


# --- analysis --------------------------------------------------------------


def _register_analysis(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def request_analysis(
        game_id: int | None = None,
        fen: str | None = None,
        engine_id: int | None = None,
        lines: int | None = None,
        nodes: int | None = None,
        depth: int | None = None,
        seconds: float | None = None,
        ply_start: int | None = None,
        ply_end: int | None = None,
        elos: list[int] | None = None,
        maia: bool | None = None,
    ) -> TextContent:
        """Queue an engine run over one game or one position and get a run id back.
        It goes ahead of the import backlog, the way the owner's own Analyse dialog does.
        A run takes minutes, so this never blocks: poll get_analysis_status, and read the
        result with get_game once it is done — a requested run answers over the import
        pass wherever it reaches. Each move's search stops at one limit: `nodes`, `depth`
        or `seconds` (give at most one; none uses the deployment's node budget). `lines`
        is how many lines to keep, 1 to 5. `engine_id` picks any enabled engine; left out,
        the analysis role's. A ply range (half-moves, end exclusive) looks at one phase
        only. Re-analysis never overwrites an old run. `elos` asks Maia at those ratings
        for this run only; left out, the run uses the deployment's configured levels,
        which is what keeps games comparable. `maia` says whether this run asks the
        human-move model at all; left out, the deployment's setting decides. Both are refused
        while the owner has Maia switched off."""
        window = args.ply_range(ply_start, ply_end)
        levels = args.ratings(elos)
        multipv = args.lines(lines)
        want_nodes, want_depth, want_seconds = args.limit(nodes, depth, seconds)
        human = args.flag(maia, "maia")
        position = args.fen(fen, required=False)
        with coach.session() as session:
            depth = _queue_state(session)
            if depth["queued"] >= MAX_QUEUED_RUNS:
                raise CoachError(
                    QUEUE_FULL,
                    f"{depth['queued']} runs are already waiting; "
                    + (
                        "the queue is paused, so it will not drain until the owner "
                        "resumes it"
                        if depth["paused"]
                        else "try again once the queue has drained"
                    ),
                    **depth,
                )
            if game_id is not None and games_service.get_game(session, int(game_id)) is None:
                raise CoachError(
                    UNKNOWN_GAME, f"no game with id {game_id}", game_id=int(game_id)
                )
            run = analysis_service.request_analysis(
                session,
                game_id=int(game_id) if game_id is not None else None,
                fen=position,
                engine_id=int(engine_id) if engine_id is not None else None,
                ply_range=window,
                multipv=multipv,
                nodes=want_nodes,
                depth=want_depth,
                seconds=want_seconds,
                priority=analysis_service.REQUESTED_PRIORITY,
                elos=levels,
                maia=human,
            )
            engine = run.engine
            payload = {
                "run_id": run.id,
                "status": str(run.status),
                "game_id": run.game_id,
                "fen": run.fen,
                "requested": run.priority > 0,
                "engine_id": run.engine_id,
                "engine": engine.label if engine is not None else None,
                "nodes": run.nodes,
                "depth": run.depth,
                "seconds": run.seconds,
                "multipv": run.multipv,
                "ply_start": run.ply_start,
                "ply_end": run.ply_end,
                "maia": run.maia,
                "maia_only": bool(run.maia_only),
                "maia_elos": run.maia_elos,
                "queue": _queue_state(session),
            }
        return payloads.result(payload)

    @server.tool()
    @guarded
    def clear_queue() -> TextContent:
        """Drop every run still queued, requested or not, windowed or full-game, fill or not —
        the undo for a queue built up by mistake, such as a fill or a backfill fired at the
        wrong scope. A run a worker has already claimed is left to finish, since there is
        no cancelled status to move it to. Answers how many rows went and how deep the
        queue still is."""
        with coach.session() as session:
            dropped = analysis_service.clear_queue(session)
            payload = {"dropped": dropped, "queue": _queue_state(session)}
        return payloads.result(payload)

    @server.tool()
    @guarded
    def get_analysis_status(run_id: int) -> TextContent:
        """Where a queued analysis pass has got to: queued, running, done or failed,
        with how many plies it has written and what is still ahead of it. A failed run
        carries the engine's own last words. The `queue` it reports says whether the owner
        has paused it: a paused queue is not draining, however short it is, so a queued run
        is not about to start."""
        with coach.session() as session:
            run = analysis_service.require_run(session, int(run_id))
            evals = len(analysis_service.get_move_evals(session, run.id))
            engine = run.engine
            payload = {
                "run_id": run.id,
                "status": str(run.status),
                "requested": run.priority > 0,
                "game_id": run.game_id,
                "fen": run.fen,
                "engine_id": run.engine_id,
                "engine": engine.label if engine is not None else None,
                "nodes": run.nodes,
                "depth": run.depth,
                "seconds": run.seconds,
                "multipv": run.multipv,
                "ply_start": run.ply_start,
                "ply_end": run.ply_end,
                "maia": run.maia,
                "maia_only": bool(run.maia_only),
                "attempts": run.attempts,
                "created_at": payloads.stamp(run.created_at),
                "started_at": payloads.stamp(run.started_at),
                "finished_at": payloads.stamp(run.finished_at),
                "evals": evals,
                "error": _tail(run.error),
                "queue": _queue_state(session),
            }
        return payloads.result(payload)

    @server.tool()
    @guarded
    def analyze_position(fen: str, budget: int = DEFAULT_BUDGET_NODES) -> TextContent:
        """A synchronous engine eval of one position, for a "what if" line mid-
        conversation. `budget` is a node count, capped so the answer arrives inside the
        turn; a whole game belongs in request_analysis. `cp`, `mate`, `win_percent` and the
        numbers in `lines` are from the side to move: positive is good for it, also when
        that is Black. Returns an error with code engine_unavailable when no engine is
        enabled."""
        position = args.fen(fen)
        nodes = args.capped(budget, DEFAULT_BUDGET_NODES, MAX_BUDGET_NODES)
        with coach.session() as session:
            payload = analysis_service.analyze_position(session, str(position), nodes)
        return payloads.result(payloads.position_eval(payload))

    @server.tool()
    @guarded
    def maia_policy(
        fen: str,
        elos: list[int] | None = None,
        moves: int | None = None,
        rollout_plies: int = 0,
    ) -> TextContent:
        """What a human of a given rating would actually play in a position — the other
        half of analyze_position, which answers what is *best*. One entry per level under
        `levels`, keyed by the rating, each with the most likely moves and their policy
        share. `expected_score` (0-1) and `wdl` (win, draw, loss, per thousand) are from the
        side to move, also when that is Black. `rollout_plies` also plays the
        line out with both sides at that level. Levels default to the deployment's
        configured ones, so a comparison between them is one call. Answers
        engine_unavailable where no human-move model is installed here; a stored game's
        human-move data comes off get_game instead of from this."""
        position = args.fen(fen)
        levels = args.ratings(elos)
        with coach.session() as session:
            payload = maia_live_service.live_policy(
                session,
                fen=str(position),
                elos=levels,
                # The policy width the batch pass stores, and a rollout no longer than the
                # live surface will play out however long a turn asks for.
                moves=(
                    None
                    if moves is None
                    else args.capped(moves, analysis_service.MAIA_POLICY_MOVES, 10)
                ),
                rollout_plies=(
                    args.capped(rollout_plies, 0, maia_live_service.MAX_ROLLOUT_PLIES)
                    if rollout_plies
                    else 0
                ),
            )
        return payloads.result(payload)

    @server.tool()
    @guarded
    def maia_fill(game_ids: list[int] | None = None) -> TextContent:
        """Fill in the Maia levels the library was never analysed at. After a level is
        added in Settings, the games already analysed carry the old ones only; this queues
        a human-move-only pass over each of them — no Stockfish, so it is minutes rather
        than a weekend — and the new level is merged into what is already stored. Answers
        how many games were queued and how many already had every level."""
        wanted = [int(game_id) for game_id in (game_ids or ())] or None
        with coach.session() as session:
            receipt = analysis_service.queue_maia_fill(session, wanted)
            payload = {
                "queued": receipt["queued"],
                "already_complete": receipt["already_complete"],
                **analysis_service.maia_fill_status(session),
            }
        return payloads.result(payload)


# --- memory ----------------------------------------------------------------


def _register_memory(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def save_note(
        text: str = "",
        tags: list[str] | None = None,
        game_id: int | None = None,
        fen: str | None = None,
        ply: int | None = None,
        line: list[str] | None = None,
        base_ply: int = 0,
        from_live: bool = False,
        symbols: list[str] | None = None,
        arrows: list[str] | None = None,
    ) -> TextContent:
        """Write something down: what you worked on, a plan, a weakness, a session
        summary. Tags are how you find it again, so use consistent ones. A note can hang
        off a game, off a position, off a variation, or off nothing. `ply` is a half-move
        count into the game (0 is the starting position), which is what makes a note land
        on the move it is about. `line` is a variation in UCI played from `base_ply` of
        that game — it is kept as a real line, so the note has something to point at.
        `from_live` writes the note against the board you and the owner are looking at
        right now, moves played on it included; nothing else needs to be given. They are kept
        as a line of the game the board follows, or, where the note is not on that game,
        written under the text. The note also keeps the whole board, side lines included, and
        the owner can open it again from their Notes page.
        `symbols` annotate the move that led to `ply`, so they need a game and a ply above
        0 — a move get_game lists at ply 4 is reached at 5 here. One of `!` `!!` `!?` `?!`
        `?` `??` `□` (only move), one of `=` `∞` (unclear) `⩲` `⩱` `±`
        `∓` `+-` `-+` for the position, any of `↑` (initiative) `→` (attack) `⇆`
        (counterplay) `∆` (with the idea) `=∞` (compensation) `⨀` (zugzwang) `⊕` (time
        trouble) `N` (novelty), or a sign of the owner's own. `arrows` are drawn on the
        position after `ply`: "e2e4", or "e2e4:red" (green, red, blue, yellow); a single
        square is a circle. Text may be left out when there is a symbol or an arrow."""
        position = args.fen(fen, required=False)
        moves = args.moves(line)
        shapes = args.arrows(arrows)
        with coach.session() as session:
            if game_id is not None and games_service.get_game(session, int(game_id)) is None:
                raise CoachError(
                    UNKNOWN_GAME, f"no game with id {game_id}", game_id=int(game_id)
                )
            if moves and game_id is None and not from_live:
                raise CoachError(BAD_ARGUMENT, notes_service.LINE_NEEDS_A_GAME)
            game = int(game_id) if game_id is not None else None
            note = notes_service.save_note(
                session,
                text,
                args.tags(tags),
                game_id=game,
                fen=position,
                ply=int(ply) if ply is not None else None,
                # Without a game it is one of the game on the board, with `from_live`.
                line=(
                    {"game_id": game, "base_ply": int(base_ply), "moves": moves}
                    if moves
                    else None
                ),
                source=NoteSource.MCP,
                from_live=bool(from_live),
                live_moves=bool(from_live),
                symbols=args.tags(symbols),
                shapes=shapes,
            )
            payload = notes_service.note_payload(session, note)
        return payloads.result(payloads.note_row(payload))

    @server.tool()
    @guarded
    def update_note(
        note_id: int,
        text: str | None = None,
        tags: list[str] | None = None,
        symbols: list[str] | None = None,
        arrows: list[str] | None = None,
    ) -> TextContent:
        """Rewrite a note that is already there instead of saving a second one beside it.
        `note_id` is the `id` search_notes gives. What you leave out stays as it is; what you
        give replaces the old value whole, so send the full new `text` and every tag, and an
        empty value clears it. `symbols` and `arrows` are written as in save_note. The game
        or position the note is on does not change, and a note cannot be emptied entirely.
        Only a note whose `source` is `mcp` is surely yours. `web` was written by the owner and
        `live` may have been: change one of those only when they ask you to."""
        with coach.session() as session:
            note = notes_service.update_note(
                session,
                int(note_id),
                text=text,
                tags=None if tags is None else args.tags(tags),
                symbols=None if symbols is None else args.tags(symbols),
                shapes=None if arrows is None else args.arrows(arrows),
            )
            payload = notes_service.note_payload(session, note)
        return payloads.result(payloads.note_row(payload))

    @server.tool()
    @guarded
    def save_line(game_id: int, base_ply: int, moves: list[str]) -> TextContent:
        """Keep a variation off one of the owner's games so it is still there tomorrow:
        `moves` in UCI, played from the position `base_ply` half-moves into the game. Use
        it for a line worth coming back to, then hang a note off it with save_note. A line
        already covered by a kept one comes back as that one rather than as a duplicate."""
        wanted = args.moves(moves)
        if not wanted:
            raise CoachError(BAD_ARGUMENT, "a line needs at least one move in UCI")
        with coach.session() as session:
            line = notes_service.save_line(session, int(game_id), int(base_ply), wanted)
            payload = notes_service.line_payload(session, line, with_notes=True)
        return payloads.result(payloads.line_row(payload))

    @server.tool()
    @guarded
    def get_lines(game_id: int) -> TextContent:
        """The variations kept on one game, in SAN as well as UCI, each with the notes
        written about it. This is the reading of a game that survived the session it
        happened in — check it before working through the same game again."""
        with coach.session() as session:
            if games_service.get_game(session, int(game_id)) is None:
                raise CoachError(
                    UNKNOWN_GAME, f"no game with id {game_id}", game_id=int(game_id)
                )
            rows = [
                payloads.line_row(notes_service.line_payload(session, line, with_notes=True))
                for line in notes_service.get_lines(session, int(game_id))
            ]
        return payloads.result({"lines": rows, "count": len(rows)})

    @server.tool()
    @guarded
    def export_notes(
        format: str = "md",
        query: str | None = None,
        tags: list[str] | None = None,
        since: str | None = None,
        until: str | None = None,
        game_id: int | None = None,
        fen: str | None = None,
        scope: str | None = None,
        opponent: str | None = None,
        outcome: str | None = None,
        limit: int = MAX_EXPORT_NOTES,
        symbols: list[str] | None = None,
    ) -> TextContent:
        """The notes the same filters as search_notes would find, as one document:
        'md' for Markdown to hand over or paste into a summary, 'pgn' for a file a board
        program opens, with each note as a comment at the move it is about and its symbols
        and arrows the way PGN writes them. Returns the
        document itself, so ask for a narrow filter unless you want everything."""
        wanted = str(format).strip().casefold()
        if wanted not in notes_service.EXPORT_FORMATS:
            raise CoachError(
                BAD_ARGUMENT,
                f"unknown format {format!r}",
                allowed=sorted(notes_service.EXPORT_FORMATS),
            )
        position = args.fen(fen, required=False)
        count = args.capped(limit, MAX_EXPORT_NOTES, MAX_EXPORT_NOTES)
        with coach.session() as session:
            found = notes_service.search_notes(
                session,
                query=query,
                tags=args.tags(tags),
                since=args.when(since, "since"),
                until=args.when(until, "until"),
                game_id=int(game_id) if game_id is not None else None,
                fen=position,
                scope=scope,
                opponent=opponent,
                outcome=outcome,
                limit=count,
                symbols=args.tags(symbols),
            )
            document = notes_service.export_notes(session, found, fmt=wanted)
        return TextContent(type="text", text=document)

    @server.tool()
    @guarded
    def search_notes(
        query: str | None = None,
        tags: list[str] | None = None,
        since: str | None = None,
        until: str | None = None,
        game_id: int | None = None,
        fen: str | None = None,
        scope: str | None = None,
        line_id: int | None = None,
        opponent: str | None = None,
        outcome: str | None = None,
        limit: int = DEFAULT_NOTES,
        symbols: list[str] | None = None,
    ) -> TextContent:
        """What was written down before — start a session with this. Free text, tags
        (all of them must match), a date window ('30d' works), a game or a position;
        newest first. `symbols` like ["??"] or ["!?", "⊕"] finds the moves annotated with
        every one of them, and a note shows its own as `symbols` and `shapes` (arrows, or a
        circle where there is no `dest`); asked by `fen`, symbols stay off, because they
        judge the move of one game and not the position. `scope` narrows by what a note is
        attached to rather than to what:
        'game', 'position', 'line' or 'free'. `opponent` (part of a name) and `outcome`
        ('win', 'loss', 'draw') narrow to notes on games against that player or that went
        that way; `game.opponent` and `game.outcome` say it per note. With no arguments it
        returns the most recent notes and every tag in use. Each note says where it was
        written — `move` is the move, `game` the game it was on, `stray` that the game no
        longer has the move the note was about (`move` is then missing), and `game.is_owner_game`
        false means a model game the owner only studied — and how far the position
        reaches: `position_games` is how many of their own games pass through it,
        `position_reference_games` how many model games do."""
        position = args.fen(fen, required=False)
        count = args.capped(limit, DEFAULT_NOTES, MAX_NOTES)
        with coach.session() as session:
            found = notes_service.search_notes(
                session,
                query=query,
                tags=args.tags(tags),
                since=args.when(since, "since"),
                until=args.when(until, "until"),
                game_id=int(game_id) if game_id is not None else None,
                fen=position,
                scope=scope,
                line_id=int(line_id) if line_id is not None else None,
                opponent=opponent,
                outcome=outcome,
                limit=count,
                symbols=args.tags(symbols),
            )
            rows = [
                payloads.note_row(payload)
                for payload in notes_service.note_payloads(
                    session, found, at_position=position is not None
                )
            ]
            payload = {"notes": rows, "count": len(rows)}
            filtered = (query, tags, since, until, game_id, fen, scope, line_id, opponent, outcome)
            if not any(filtered) and not symbols:
                payload["tags"] = notes_service.list_tags(session)
        return payloads.result(payload)


# --- collections -----------------------------------------------------------


def _register_collections(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def list_collections() -> TextContent:
        """The owner's collections — named groups of their games, like a league or a
        training block — each with its id, colour, game count (every game in it, the
        owner's and any reference game put in by hand) and, where it has one, the rule that
        files the owner's new imports into it. A rule's keys are the library's: `source`
        is search_games' `platform`, `speed` and `time_control` both go to its
        `time_control`, and `rated`, `color`, `eco`, `opponent` and `variant` are its own.
        Pass a name or id as `collection` to search_games (every game in it by default),
        or to get_last_games, get_stats, find_positions or opening_explorer (the owner's games
        in it) to ask about just those games. A collection only groups: its games still count
        everywhere else. Rules, renaming and deleting are done in the web app."""
        with coach.session() as session:
            rows = collections_service.list_payloads(session)
        return payloads.result({"collections": rows, "count": len(rows)})

    @server.tool()
    @guarded
    def create_collection(name: str) -> TextContent:
        """Make a new, empty collection with this name; fill it with add_to_collection. Read
        list_collections first: a name that is taken, in any case, is refused. Answers with
        the collection and its id."""
        with coach.session() as session:
            created = collections_service.create_collection(session, name=str(name))
            payload = collections_service.payload(session, created)
        return payloads.result({"collection": payload})

    @server.tool()
    @guarded
    def add_to_collection(collection: str | int, game_ids: list[int]) -> TextContent:
        """Put games in one of the owner's collections, by its name (any case) or id and
        the game ids search_games lists. A game already in it and an id no game has are
        both skipped; `added` is how many actually went in. Answers with the collection
        as it now reads."""
        ref = args.collection(collection)
        wanted = args.game_ids(game_ids, MAX_COLLECTION_GAMES)
        with coach.session() as session:
            found = _resolve_collection(session, ref)
            added = collections_service.add_games(session, found.id, wanted)
            payload = {"added": added, "collection": collections_service.payload(session, found)}
        return payloads.result(payload)

    @server.tool()
    @guarded
    def remove_from_collection(collection: str | int, game_ids: list[int]) -> TextContent:
        """Take games out of one of the owner's collections, by its name (any case) or id.
        The games themselves stay in the library. Taking one out sticks: the
        collection's rule does not put it back, not at the next sync either. `removed` is how
        many were in it; answers with the collection as it now reads."""
        ref = args.collection(collection)
        wanted = args.game_ids(game_ids, MAX_COLLECTION_GAMES)
        with coach.session() as session:
            found = _resolve_collection(session, ref)
            removed = collections_service.remove_games(session, found.id, wanted)
            payload = {
                "removed": removed,
                "collection": collections_service.payload(session, found),
            }
        return payloads.result(payload)


def _resolve_collection(session: Session, ref: str | int | None) -> Any:
    """The collection `ref` names — the service's row, handed straight back to the service."""
    if ref is None:
        raise CoachError(BAD_ARGUMENT, "a collection is required: its name or its id")
    return collections_service.resolve_collection(session, ref)


def _collection_id(session: Session, ref: str | int | None) -> int | None:
    """The id a tool's `collection` argument names, or None where it named none."""
    return None if ref is None else _resolve_collection(session, ref).id


def _in_collection(session: Session, filters: GameFilters, ref: str | int | None) -> GameFilters:
    """`filters` narrowed to the collection `ref` names, once a session can look it up."""
    if ref is None:
        return filters
    return replace(filters, collection=_collection_id(session, ref))


# --- runners ---------------------------------------------------------------


def _register_runners(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def runners_status() -> TextContent:
        """Where engine work can actually run right now: this host and each remote runner,
        whether it is connected, which engines it advertises, and how much of the backlog
        is waiting on it. Read this when analysis is queued but nothing is finishing — a
        runner that is offline is a queue that cannot move, and that is not something
        get_analysis_status can tell you. Read-only: registering a runner or revoking one
        means handling its token, which stays out of this conversation."""
        with coach.session() as session:
            payload = runners_service.status_payload(session)
        return payloads.result(payload)


# --- live session ----------------------------------------------------------


def _register_live(server: MCPServer, coach: Coach) -> None:
    @server.tool()
    @guarded
    def show_positions(positions: list[dict[str, Any]]) -> TextContent:
        """Push 1–100 positions at once, replacing the live queue. Each object has either
        fen or game_id and optional ply (default 0), plus optional text, arrows, squares.
        The first appears immediately; the user can browse with Next/Prev. A game reference
        also shows its moves and a smaller replay board. Invalid batches change nothing."""
        with coach.session() as session:
            state = live_service.show_positions(session, positions)
        return payloads.result(payloads.live_state(state))

    @server.tool()
    @guarded
    def show_game(game_id: int, ply: int = 0) -> TextContent:
        """Put one of the owner's games on the board they are watching, `ply` half-moves
        in (0 is the starting position). Use this instead of describing a position in
        words. The answer is the live state, which also says whether a browser is
        actually following along."""
        with coach.session() as session:
            state = live_service.show_game(session, int(game_id), int(ply))
        return payloads.result(payloads.live_state(state))

    @server.tool()
    @guarded
    def show_position(fen: str) -> TextContent:
        """Put an ad-hoc position on the board they are watching. Takes a FEN or an EPD.
        This leaves whatever game was showing: it is an analysis board from here, and
        nothing done on it changes a stored game."""
        position = args.fen(fen)
        state = live_service.show_position(str(position))
        return payloads.result(payloads.live_state(state))

    @server.tool()
    @guarded
    def make_move(uci: str) -> TextContent:
        """Play one move on the live board, in UCI (e2e4, e7e8q for a promotion), and let
        the browser animate it. Walk a line one call at a time. An illegal move is
        refused with code illegal_move rather than being shown; playing the followed
        game's own next move keeps the board on that game. Another move than the one that is
        already there starts a side line, and the line it leaves stays on the board. An empty
        board is the initial position. The owner plays on the same board, so read
        get_live_state first."""
        state = live_service.make_move(str(uci))
        return payloads.result(payloads.live_state(state))

    @server.tool()
    @guarded
    def annotate(
        arrows: list[str] | None = None,
        squares: list[str] | None = None,
        text: str | None = None,
    ) -> TextContent:
        """Draw on the live board. An arrow is "e2e4" or "e2e4:blue"; a highlighted square
        is "e4" or "e4:red"; colours are green, red, blue and yellow. `text` is the comment
        shown under the board. Each argument replaces what was there and an empty list
        clears it; the marks are wiped whenever the position changes."""
        state = live_service.annotate(arrows=arrows, squares=squares, text=text)
        return payloads.result(payloads.live_state(state))

    @server.tool()
    @guarded
    def get_live_state() -> TextContent:
        """What the owner's board is showing right now, and whether anyone is looking:
        `viewer_count` is how many browsers are subscribed. The owner plays on this board
        too: `line_moves` is the line it is in (SAN, from `root_fen`), `line_cursor` how far
        into it the board is, and `pgn` everything on it, the other lines the owner tried
        included. Read this before driving the board in a new session, or after being told
        the page was reloaded. show_game, show_position and show_positions replace all of
        it."""
        state = live_service.get_state()
        if state["active"]:
            state["pgn"] = live_service.pgn()
        return payloads.result(payloads.live_state(state))


def _queue_state(session: Session) -> dict[str, Any]:
    """The depth, plus whether anything is being taken out of it.

    Every payload that reports the queue reports both: "7 runs queued" about a queue the
    owner has paused is a wait the coach would otherwise tell them to sit through.
    """
    return {
        **analysis_service.queue_depth(session),
        "paused": analysis_service.get_queue_paused(session),
    }


def _tail(text: str | None) -> str | None:
    if not text:
        return None
    return text if len(text) <= ERROR_TAIL else "..." + text[-ERROR_TAIL:]
