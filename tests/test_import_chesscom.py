from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable, Iterator
from datetime import date
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from backend.adapters import chesscom
from backend.db.enums import Color, EngineKind, JobStatus, Platform, Result, Source, Speed
from backend.db.models import Account, AnalysisRun, Engine, Game, GamePosition
from backend.services import import_service

BASE = "https://api.chess.com/pub/player/blunderbase/games"
ARCHIVES = f"{BASE}/archives"
START_EPD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
DECEMBER = f"{BASE}/2025/12"
JANUARY = f"{BASE}/2026/01"
FEBRUARY = f"{BASE}/2026/02"


class FakeApi:
    """The archive fixture served over an httpx transport, remembering what was asked for."""

    def __init__(self, site: dict[str, Any]) -> None:
        self.site = site
        self.requests: list[httpx.Request] = []
        self.responses: dict[str, list[httpx.Response]] = {}

    def queue(self, url: str, *responses: httpx.Response) -> None:
        """Answer the next requests for one URL with these, before falling back to the site."""
        self.responses.setdefault(url, []).extend(responses)

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        url = str(request.url)
        queued = self.responses.get(url)
        if queued:
            return queued.pop(0)
        document = self.site.get(url)
        if document is None:
            return httpx.Response(404, json={"code": 0, "message": "Not Found"})
        return httpx.Response(200, json=document)

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handle))

    @property
    def urls(self) -> list[str]:
        return [str(request.url) for request in self.requests]


@pytest.fixture()
def api(fixtures_dir: Path) -> Iterator[FakeApi]:
    site = json.loads((fixtures_dir / "chesscom_archives.json").read_text(encoding="utf-8"))
    yield FakeApi(site)


@pytest.fixture()
def sync(api: FakeApi) -> Callable[..., Any]:
    """Run a chess.com import against the fake API with its own client."""

    def run(session: Session, **options: Any) -> Any:
        # A day in the newest month the fixture lists, whatever day the test runs on.
        options.setdefault("today", date(2026, 2, 20))
        with api.client() as client:
            return import_service.run_import(
                session, "chesscom", username="blunderbase", client=client, **options
            )

    return run


def _count(session: Session, model: Any) -> int:
    return session.scalar(select(func.count()).select_from(model))


def _game(session: Session, source_id: str) -> Game:
    return session.scalars(select(Game).where(Game.source_id == source_id)).one()


def _owner(session: Session) -> Account:
    account = Account(platform=Platform.CHESSCOM, username="Blunderbase", is_owner=True)
    session.add(account)
    session.commit()
    return account


def test_every_month_is_read_oldest_first(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    job = sync(session)

    assert job.status is JobStatus.DONE
    assert (job.games_seen, job.games_imported, job.games_skipped, job.games_failed) == (6, 4, 0, 2)
    assert api.urls == [ARCHIVES, DECEMBER, JANUARY, FEBRUARY]
    assert _count(session, Game) == 4
    assert {game.source for game in session.scalars(select(Game))} == {Source.CHESSCOM}
    assert _count(session, GamePosition) == 11 + 21 + 9 + 5


def test_the_cursor_is_the_last_archive_and_how_much_of_it_was_read(
    session: Session, sync: Callable[..., Any]
) -> None:
    job = sync(session)

    assert job.cursor == f"{FEBRUARY}|3"
    assert import_service.latest_cursor(session, "chesscom") == f"{FEBRUARY}|3"


def test_a_cursor_belongs_to_the_account_it_was_read_for(
    session: Session, sync: Callable[..., Any]
) -> None:
    """Two chess.com accounts in one database have two archive lists: resuming one from
    the other's cursor names a month this player's list does not have, and `select_archives`
    then walks the whole history again on every second sync."""
    sync(session)

    assert chesscom.stored_cursor(session, "Blunderbase") == f"{FEBRUARY}|3"
    assert chesscom.stored_cursor(session, "someone-else") is None


def test_a_sync_is_attributed_to_the_owners_account(
    session: Session, sync: Callable[..., Any]
) -> None:
    account = _owner(session)

    job = sync(session)

    assert job.account_id == account.id


def test_a_sync_registers_the_account_it_was_asked_for(
    session: Session, sync: Callable[..., Any]
) -> None:
    """The username a sync was asked for is the owner's, whether or not a row said so."""
    job = sync(session)

    account = session.scalars(select(Account)).one()
    assert (account.platform, account.username, account.is_owner) == (
        Platform.CHESSCOM,
        "blunderbase",
        True,
    )
    assert job.account_id == account.id
    assert _game(session, "111111111").owner_color is Color.WHITE


def test_a_sync_heals_the_games_a_previous_one_stored_without_an_account(
    session: Session, sync: Callable[..., Any]
) -> None:
    """The production case: games synced before any account row named their owner."""
    stale = Game(
        source=Source.CHESSCOM,
        source_id="900000001",
        dedup_hash="stale",
        white_name="Blunderbase",
        black_name="rival",
        result=Result.WHITE_WIN,
        pgn="",
    )
    session.add(stale)
    session.commit()

    sync(session)

    assert stale.owner_color is Color.WHITE
    assert stale.white_account_id == session.scalars(select(Account.id)).one()


def test_metadata_comes_off_the_json_over_the_pgn(
    session: Session, sync: Callable[..., Any]
) -> None:
    _owner(session)
    sync(session)
    game = _game(session, "111111111")

    assert (game.white_name, game.black_name) == ("Blunderbase", "opponent1")
    assert (game.white_rating, game.black_rating) == (1503, 1488)
    assert game.owner_color is Color.WHITE
    assert game.result is Result.WHITE_WIN
    assert game.termination == "Blunderbase won by resignation"
    assert game.rated is True
    assert game.speed is Speed.BLITZ
    assert (game.time_control, game.initial_clock, game.increment) == ("300+5", 300, 5)
    assert game.eco == "C54"
    assert game.opening_name == "Italian Game Classical Variation"
    assert game.variant == "standard"
    assert game.played_at is not None
    assert game.played_at.isoformat() == "2026-01-12T19:22:04+00:00"
    assert game.ply_count == 20
    assert game.moves_uci[:4] == ["e2e4", "e7e5", "g1f3", "b8c6"]
    assert game.moves_san[-1] == "O-O"
    assert game.clocks is not None
    assert game.clocks[:2] == [300.0, 300.0]


def test_a_game_keeps_the_castling_rights_it_started_with(
    session: Session, sync: Callable[..., Any]
) -> None:
    """The archive entry's `initial_setup` is a placement; reading it as a FEN loses these."""
    sync(session)
    game = _game(session, "111111111")
    positions = session.scalars(
        select(GamePosition).where(GamePosition.game_id == game.id).order_by(GamePosition.ply)
    ).all()

    assert positions[0].position.fen == START_EPD
    assert [position.move_uci for position in positions[-3:]] == ["e1g1", "e8g8", None]


def test_a_daily_game_keeps_its_pace_but_stores_no_clock(
    session: Session, sync: Callable[..., Any]
) -> None:
    _owner(session)
    sync(session)
    game = _game(session, "222222222")

    assert game.speed is Speed.CORRESPONDENCE
    assert game.time_control == "1/259200"
    assert (game.initial_clock, game.increment) == (None, None)
    assert game.clocks is None
    assert game.owner_color is Color.BLACK
    assert game.result is Result.DRAW


def test_a_game_that_cannot_be_read_is_recorded_and_the_sync_keeps_going(
    session: Session, sync: Callable[..., Any]
) -> None:
    job = sync(session)

    refs = {error["ref"]: error["error"] for error in job.errors}
    assert set(refs) == {
        "https://www.chess.com/game/live/444444444",
        "https://www.chess.com/game/live/555555555",
    }
    assert "Qxf7" in refs["https://www.chess.com/game/live/444444444"]
    assert "bughouse" in refs["https://www.chess.com/game/live/555555555"]
    # The game after the two failures is in the database, and so is the one before them.
    assert _game(session, "333333333") is not None
    assert _count(session, Game) == 4


def test_a_stored_cursor_skips_finished_months_and_re_reads_the_open_one(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    sync(session)
    api.requests.clear()

    job = sync(session)

    assert api.urls == [ARCHIVES, FEBRUARY]
    assert (job.games_seen, job.games_imported, job.games_skipped) == (0, 0, 0)
    assert job.cursor == f"{FEBRUARY}|3"
    assert _count(session, Game) == 4


def test_a_re_read_month_does_not_import_a_game_twice(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    sync(session)
    # A cursor whose count is behind what the month already holds: every one of its games is
    # fetched again, and only the dedup on the source ID keeps them out of the database.
    stale = _game(session, "111111111")
    stale.dedup_hash = "not-the-hash-of-these-moves"
    session.commit()
    api.requests.clear()

    job = sync(session, cursor=f"{JANUARY}|0")

    assert api.urls == [ARCHIVES, JANUARY, FEBRUARY]
    assert (job.games_seen, job.games_imported, job.games_skipped, job.games_failed) == (5, 0, 3, 2)
    assert _count(session, Game) == 4
    assert job.cursor == f"{FEBRUARY}|3"


def test_a_limit_stops_inside_a_month_and_the_cursor_resumes_there(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    first = sync(session, max_games=2)

    assert api.urls == [ARCHIVES, DECEMBER, JANUARY]
    assert (first.games_seen, first.games_imported) == (2, 2)
    assert first.cursor == f"{JANUARY}|1"
    api.requests.clear()

    second = sync(session)

    assert api.urls == [ARCHIVES, JANUARY, FEBRUARY]
    assert (second.games_seen, second.games_imported, second.games_failed) == (4, 2, 2)
    assert second.cursor == f"{FEBRUARY}|3"
    assert _count(session, Game) == 4


def test_a_game_the_database_would_not_take_keeps_the_cursor_behind_it(
    session: Session, sync: Callable[..., Any], api: FakeApi, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The cursor moves over games the library answered for, not over games it was handed.
    A write lock held past the retries is no answer: a cursor past that game would skip it
    on every later sync; one behind it costs the next sync a duplicate it skips."""
    stored = import_service.ingest_game

    def busy(session_: Session, job_: Any, parsed: Any, *args: Any, **options: Any) -> Any:
        if parsed.source_id == "222222222":
            raise OperationalError(
                "INSERT INTO games", {}, sqlite3.OperationalError("database is locked")
            )
        return stored(session_, job_, parsed, *args, **options)

    monkeypatch.setattr(import_service, "ingest_game", busy)
    monkeypatch.setattr(import_service, "DB_RETRY_ATTEMPTS", 1)

    first = sync(session)

    assert first.status is JobStatus.DONE
    assert "database is locked" in str(first.errors)
    assert first.cursor == f"{JANUARY}|1"

    monkeypatch.undo()
    api.requests.clear()
    second = sync(session)

    assert api.urls == [ARCHIVES, JANUARY, FEBRUARY]
    assert _game(session, "222222222") is not None
    assert second.cursor == f"{FEBRUARY}|3"


def test_a_mistyped_name_leaves_no_account_behind(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    """An owner account is what the schedule syncs; one for a name chess.com does not know
    would be synced, and fail, for ever."""
    api.site.pop(ARCHIVES)

    job = sync(session)

    assert job.status is JobStatus.FAILED
    assert _count(session, Account) == 0


def test_an_account_a_mistyped_name_left_behind_goes_at_the_next_not_found(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    _owner(session)
    api.site.pop(ARCHIVES)

    sync(session)

    assert _count(session, Account) == 0


def test_a_sync_that_fails_before_chesscom_answers_is_still_the_accounts(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    """The schedule finds an account's last sync by the account it names. A failed sync
    that named none would leave the last good one as the newest, and the account would be
    due again on every tick for as long as chess.com is down — or for good, once it has
    closed the account."""
    from datetime import timedelta

    from backend.services.auto_sync import due_syncs

    good = sync(session)
    good.created_at = good.started_at = good.started_at - timedelta(hours=2)
    session.commit()
    account_id = session.scalars(select(Account.id)).one()

    api.queue(ARCHIVES, httpx.Response(500, text="down"))
    down = sync(session)
    api.site.pop(ARCHIVES)
    closed = sync(session)

    assert (down.status, closed.status) == (JobStatus.FAILED, JobStatus.FAILED)
    assert (down.account_id, closed.account_id) == (account_id, account_id)
    assert _count(session, Account) == 1
    assert due_syncs(session, 60, closed.created_at + timedelta(minutes=1)) == []


def test_a_sync_can_store_its_games_without_queueing_a_pass(
    session: Session, sync: Callable[..., Any]
) -> None:
    """The adapter forwards `analyze` to the pipeline like every other option it is given."""
    session.add(
        Engine(
            name="Stockfish",
            kind=EngineKind.UCI,
            path="/opt/homebrew/bin/stockfish",
            enabled=True,
        )
    )
    session.commit()

    job = sync(session, analyze=False)

    assert job.games_imported == 4
    assert _count(session, AnalysisRun) == 0


def test_since_names_the_first_month_to_read(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    job = sync(session, since="2026-01")

    assert api.urls == [ARCHIVES, JANUARY, FEBRUARY]
    assert job.games_imported == 3


def test_every_request_says_which_application_it_is(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    sync(session)

    assert api.requests
    for request in api.requests:
        assert request.headers["user-agent"].startswith("Blunderbase/")
        assert request.headers["accept"] == "application/json"


def test_an_unknown_player_fails_the_job_and_imports_nothing(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    api.site.pop(ARCHIVES)

    job = sync(session)

    assert job.status is JobStatus.FAILED
    assert job.message is not None and "blunderbase" in job.message
    assert _count(session, Game) == 0


def test_a_rate_limited_request_is_tried_again(
    session: Session,
    sync: Callable[..., Any],
    api: FakeApi,
) -> None:
    waited: list[float] = []
    events: list[dict[str, Any]] = []
    api.queue(FEBRUARY, httpx.Response(429, headers={"retry-after": "2"}))

    job = sync(session, sleep=waited.append, progress=events.append)

    assert waited == [2]
    assert api.urls.count(FEBRUARY) == 2
    assert job.status is JobStatus.DONE
    assert job.games_imported == 4
    # Whoever is watching hears how long the wait is, and then that it is over.
    waits = [event for event in events if event["event"] == import_service.EVENT_IMPORT_WAITING]
    assert [(event["job_id"], event["source"], event["seconds"]) for event in waits] == [
        (job.id, "chesscom", 2),
        (job.id, "chesscom", 0),
    ]


def test_a_rate_limit_that_never_clears_fails_the_job_by_name(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    api.queue(ARCHIVES, *(httpx.Response(429) for _ in range(chesscom.MAX_ATTEMPTS)))

    job = sync(session, sleep=lambda _: None)

    assert job.status is JobStatus.FAILED
    # The browser reads this prefix (`syncFailure.ts`).
    assert (job.message or "").startswith("RateLimitedError: chess.com is rate limiting")


def test_a_new_month_is_read_before_the_list_of_months_has_it(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    """The list is a cached copy, hours old at times, so it can lack the month being played."""
    listed = api.site[ARCHIVES]
    api.site[ARCHIVES] = {"archives": [DECEMBER, JANUARY]}

    job = sync(session)

    assert api.urls == [ARCHIVES, DECEMBER, JANUARY, FEBRUARY]
    assert job.games_imported == 4
    # Left in the month before, whose own copy may be just as old.
    assert job.cursor == f"{JANUARY}|2"

    api.site[ARCHIVES] = listed
    job = sync(session)

    assert (job.games_imported, job.cursor) == (0, f"{FEBRUARY}|3")
    assert _count(session, Game) == 4


def test_a_month_nothing_was_played_in_is_not_a_failure(
    session: Session, sync: Callable[..., Any], api: FakeApi
) -> None:
    job = sync(session, today=date(2026, 3, 1))

    assert api.urls[-1] == f"{BASE}/2026/03"
    assert job.status is JobStatus.DONE
    assert job.cursor == f"{FEBRUARY}|3"


def test_a_name_typed_with_capitals_reads_the_lowercase_archives(
    session: Session, api: FakeApi
) -> None:
    """chess.com answers `/pub/player/Trevizer/…` with a 301 to the lowercase path (#47)."""
    with api.client() as client:
        job = import_service.run_import(session, "chesscom", username="BlunderBase", client=client)

    assert job.status is JobStatus.DONE
    assert api.urls[0] == ARCHIVES
    assert job.games_imported == 4


def test_a_username_that_is_not_one_is_refused_before_any_request(
    session: Session, api: FakeApi
) -> None:
    with api.client() as client:
        job = import_service.run_import(
            session, "chesscom", username="../player/someone-else", client=client
        )

    assert job.status is JobStatus.FAILED
    assert api.requests == []


def test_parse_cursor_reads_what_the_run_wrote() -> None:
    assert chesscom.parse_cursor(f"{FEBRUARY}|12") == (FEBRUARY, 12)
    assert chesscom.parse_cursor(FEBRUARY) == (FEBRUARY, 0)
    assert chesscom.parse_cursor(None) == (None, 0)
    assert chesscom.ArchiveCursor(FEBRUARY, 12).text() == f"{FEBRUARY}|12"
    assert chesscom.ArchiveCursor().text() is None


def test_select_archives_keeps_the_cursor_month_and_everything_after_it() -> None:
    archives = [DECEMBER, JANUARY, FEBRUARY]

    assert chesscom.select_archives(archives, cursor_url=JANUARY) == [JANUARY, FEBRUARY]
    assert chesscom.select_archives(archives) == archives
    # A cursor from an account that has been renamed names a month this list does not have.
    assert chesscom.select_archives(archives, cursor_url=f"{BASE}/2019/07") == archives
    assert chesscom.select_archives(archives, month=(2026, 2)) == [FEBRUARY]


def test_since_reads_a_month_a_date_or_a_cursor() -> None:
    assert chesscom.read_since("2026-02") == (None, (2026, 2))
    assert chesscom.read_since("2026/2") == (None, (2026, 2))
    assert chesscom.read_since("2026-02-14T08:00:00") == (None, (2026, 2))
    assert chesscom.read_since(f"{FEBRUARY}|3") == (f"{FEBRUARY}|3", None)
    # Neither a cursor nor a first month: every archive there is, which is the word every
    # source takes for "start from the beginning" (`backend.adapters.FULL_ARCHIVE`).
    assert chesscom.read_since("all") == (None, None)
    assert chesscom.read_since("  ALL ") == (None, None)
    with pytest.raises(ValueError):
        chesscom.read_since("last tuesday")


def test_the_source_id_falls_back_to_the_archive_uuid() -> None:
    assert chesscom.source_id({"url": "https://www.chess.com/game/live/42"}) == "42"
    assert chesscom.source_id({"url": "https://www.chess.com/live", "uuid": "abc"}) == "abc"
    assert chesscom.source_id({}) is None
    # A page named by its UUID is not game 4.
    uuid = "4d51db30-0596-11f2-ab81-c3d7e201000f"
    page = f"https://www.chess.com/game/live/{uuid}"
    assert chesscom.source_id({"url": page, "uuid": uuid}) == uuid


def test_thematic_game_without_json_eco_falls_back_to_pgn_ecourl() -> None:
    payload = {
        "url": "https://www.chess.com/game/daily/1050755778",
        "rules": "chess",
        "time_class": "daily",
        "time_control": "1/86400",
        "rated": True,
        "end_time": 1793454501,
        "white": {"username": "alice", "rating": 1627, "result": "win"},
        "black": {"username": "bob", "rating": 1500, "result": "resigned"},
        "pgn": (
            '[Event "Halloween Gambit Thematic"]\n'
            '[Site "Chess.com"]\n'
            '[White "alice"]\n'
            '[Black "bob"]\n'
            '[Result "1-0"]\n'
            '[SetUp "1"]\n'
            '[FEN "r1bqkb1r/pppp1ppp/2n2n2/4N3/4P3/2N5/PPPP1PPP/R1BQKB1R b KQkq - 0 4"]\n'
            '[ECO "C47"]\n'
            '[ECOUrl "https://www.chess.com/openings/Four-Knights-Game-Halloween-Gambit"]\n\n'
            "4... Nxe5 5. d4 Ng6 1-0\n"
        ),
    }
    parsed = chesscom.parse_game(payload)
    assert parsed.eco == "C47"
    assert parsed.opening_name == "Four Knights Game Halloween Gambit"
