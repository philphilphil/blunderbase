from __future__ import annotations

import io
import sqlite3
import zipfile
from collections.abc import Callable
from datetime import date
from typing import Any

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from backend.adapters import fics
from backend.db.enums import Color, JobStatus, Platform, Source, Speed
from backend.db.models import Account, Game, ImportJob
from backend.services import import_service

PLAYER = "ExamplePlayer"
TODAY = date(2026, 8, 31)

PGN = """[Event "FICS rated blitz game"]
[Site "FICS freechess.org"]
[FICSGamesDBGameNo "740792994"]
[White "ExamplePlayer"]
[Black "Allnovice"]
[WhiteElo "1559"]
[BlackElo "1475"]
[TimeControl "360+0"]
[Date "2026.08.31"]
[Time "13:37:00"]
[WhiteClock "0:06:00.000"]
[BlackClock "0:06:00.000"]
[ECO "A00"]
[Result "1-0"]

1. g3 {[%emt 00:00:01]} d5 {[%emt 00:00:02]} 2. Bg2 {[%emt 00:00:03]} e5 {[%emt 00:00:04]} 1-0
"""


# The same export with a second, older game in it, so a scan has a day to stop on that is
# neither where it started nor the day it ran.
EARLY_PGN = """[Event "FICS rated blitz game"]
[Site "FICS freechess.org"]
[FICSGamesDBGameNo "740792993"]
[White "ExamplePlayer"]
[Black "Allnovice"]
[WhiteElo "1550"]
[BlackElo "1470"]
[TimeControl "360+0"]
[Date "2026.08.20"]
[Time "11:00:00"]
[ECO "A00"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0
"""

CRAZYHOUSE_PGN = """[Event "FICS rated crazyhouse game"]
[Site "FICS freechess.org"]
[FICSGamesDBGameNo "740792995"]
[White "ExamplePlayer"]
[Black "Allnovice"]
[TimeControl "360+0"]
[Date "2026.08.31"]
[Time "18:00:00"]
[Variant "Crazyhouse"]
[Result "1-0"]

1. e4 e5 1-0
"""


def zipped(text: str = PGN) -> bytes:
    target = io.BytesIO()
    with zipfile.ZipFile(target, "w") as archive:
        archive.writestr("games.pgn", text)
    return target.getvalue()


def archive_of(*games: str) -> bytes:
    """One export holding these games, blank-line separated the way a PGN file is."""
    return zipped("\n".join(games))


class FakeDatabase:
    def __init__(self, response: Callable[[httpx.Request], httpx.Response] | None = None) -> None:
        self.requests: list[httpx.Request] = []
        self.response = response

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.response is not None:
            return self.response(request)
        return httpx.Response(200, content=zipped(), headers={"content-type": "application/zip"})

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handle))


def sync(session: Session, database: FakeDatabase, **options: Any) -> ImportJob:
    with database.client() as client:
        return import_service.run_import(
            session,
            Source.FICS,
            username=PLAYER,
            client=client,
            today=TODAY,
            sleep=lambda _: None,
            **options,
        )


def test_a_rate_limit_that_never_clears_fails_the_job_by_name(session: Session) -> None:
    job = sync(session, FakeDatabase(lambda _: httpx.Response(429)), since="2026-01-02")

    assert job.status is JobStatus.FAILED
    # The browser reads this prefix (`syncFailure.ts`).
    assert (job.message or "").startswith("RateLimitedError: fics is rate limiting")


def test_a_yearly_export_is_stored_as_fics_games_owned_by_the_connected_account(
    session: Session,
) -> None:
    database = FakeDatabase()

    job = sync(session, database, since="2026-01-02")

    assert job.status is JobStatus.DONE
    assert (job.games_seen, job.games_imported, job.games_failed) == (1, 1, 0)
    assert job.cursor == "2026-08-31"
    account = session.scalars(select(Account)).one()
    assert (account.platform, account.username, account.is_owner) == (
        Platform.FICS,
        PLAYER,
        True,
    )
    assert job.account_id == account.id

    game = session.scalars(select(Game)).one()
    assert (game.source, game.source_id) == (Source.FICS, "740792994")
    assert game.owner_color is Color.WHITE
    assert (game.white_rating, game.black_rating) == (1559, 1475)
    assert (game.rated, game.speed) == (True, Speed.BLITZ)
    assert game.played_at is not None
    assert game.played_at.isoformat() == "2026-08-31T17:37:00+00:00"
    assert game.clocks == [359.0, 358.0, 356.0, 354.0]

    request = database.requests[0]
    params = dict(request.url.params)
    assert (request.method, f"{request.url.scheme}://{request.url.host}{request.url.path}") == (
        "GET",
        fics.DOWNLOAD_URL,
    )
    assert params == {
        "gametype": "11",
        "player": PLAYER,
        "year": "2026",
        "month": "0",
        "movetimes": "1",
    }


def test_a_second_sync_refetches_only_the_cursors_year_and_deduplicates(
    session: Session,
) -> None:
    database = FakeDatabase()

    first = sync(session, database, since="2026-01-02")
    second = sync(session, database)

    assert first.cursor == second.cursor == "2026-08-31"
    assert (second.games_seen, second.games_imported, second.games_skipped) == (1, 0, 1)
    assert [request.url.params["year"] for request in database.requests] == [
        "2026",
        "2026",
    ]


def test_session_cookie_redirect_warms_homepage_and_retries_download(
    session: Session,
) -> None:
    """Mojolicious redirects cookie-less download requests to `/` with 302; warming `/`
    obtains the `fv` session cookie so the retried download succeeds."""
    def response(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/":
            return httpx.Response(
                200,
                text="<html>home</html>",
                headers={"set-cookie": "fv=1--testtoken; Path=/; HttpOnly"},
            )
        if request.url.path == "/search.pgn":
            if "fv=1--testtoken" not in request.headers.get("cookie", ""):
                return httpx.Response(302, headers={"location": "/"})
            # One day before the cursor, whose UTC date can be ahead of the site's US one.
            assert request.url.params["from"] == "2024-12-31"
            assert request.url.params["to"] == "2026-08-31"
            return httpx.Response(
                200, content=zipped(), headers={"content-type": "application/zip"}
            )
        raise AssertionError(f"unexpected request: {request.method} {request.url}")

    database = FakeDatabase(response)

    job = sync(session, database, since="2025-01-01")

    assert job.status is JobStatus.DONE
    assert job.games_imported == 1
    assert [(r.method, r.url.path) for r in database.requests] == [
        ("GET", "/search.pgn"),
        ("GET", "/"),
        ("GET", "/search.pgn"),
    ]


def test_a_name_with_no_games_leaves_no_account_behind(session: Session) -> None:
    """The games database answers a name it has never seen with an empty archive, so a
    game of theirs is the only proof a player exists. A mistyped name must not leave an
    owner account behind for the schedule to sync for ever; the first game registers it."""
    empty = FakeDatabase(lambda _: httpx.Response(200, text="<p>No games found</p>"))

    missing = sync(session, empty, since="2026-01-02")

    assert missing.status is JobStatus.DONE
    assert missing.account_id is None
    assert session.scalars(select(Account)).all() == []

    found = sync(session, FakeDatabase(), since="2026-01-02")

    account = session.scalars(select(Account)).one()
    assert found.account_id == account.id
    assert session.scalars(select(Game)).one().owner_color is Color.WHITE


def test_a_known_account_is_named_by_a_sync_that_finds_nothing(session: Session) -> None:
    sync(session, FakeDatabase(), since="2026-01-02")
    empty = FakeDatabase(lambda _: httpx.Response(200, text="<p>No games found</p>"))

    quiet = sync(session, empty)

    assert quiet.account_id == session.scalars(select(Account.id)).one()


def test_a_generated_temporary_archive_is_polled_until_ready(session: Session) -> None:
    temporary = f"{fics.BASE_URL}/tmp/player.pgn.zip"
    polls = 0

    def response(request: httpx.Request) -> httpx.Response:
        nonlocal polls
        if request.url.path == "/download/games":
            return httpx.Response(200, text=f'<a href="{temporary}">archive</a>')
        polls += 1
        if polls == 1:
            return httpx.Response(404)
        return httpx.Response(200, content=zipped())

    database = FakeDatabase(response)

    job = sync(session, database, since="2026-01-02")

    assert job.status is JobStatus.DONE
    assert job.games_imported == 1
    assert [request.url.path for request in database.requests] == [
        "/download/games",
        "/tmp/player.pgn.zip",
        "/tmp/player.pgn.zip",
    ]


def test_custom_search_is_used_when_the_bulk_download_is_temporarily_disabled(
    session: Session,
) -> None:
    def response(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/download/games":
            return httpx.Response(
                200, text="Downloads are currently not available, please check back later."
            )
        if request.method == "GET" and request.url.path == "/search.pgn":
            assert request.url.params["white"] == PLAYER
            assert request.url.params["colors"] == "1"
            assert request.url.params["from"] == "2026-01-01"
            assert request.url.params["to"] == "2026-08-31"
            return httpx.Response(200, text=PGN)
        raise AssertionError(f"unexpected request: {request.method} {request.url}")

    database = FakeDatabase(response)

    job = sync(session, database, since="2026-01-02")

    assert job.status is JobStatus.DONE
    assert job.games_imported == 1
    assert [(request.method, request.url.path) for request in database.requests] == [
        ("GET", "/download/games"),
        ("GET", "/search.pgn"),
    ]


def test_a_bulk_outage_searches_the_whole_remaining_history_once(
    session: Session,
) -> None:
    game_path = "/game/740792994.pgn"
    searches = 0

    def response(request: httpx.Request) -> httpx.Response:
        nonlocal searches
        if request.url.path == "/download/games":
            return httpx.Response(
                200, text="Downloads are currently not available, please check back later."
            )
        if request.method == "GET" and request.url.path == "/search.pgn":
            searches += 1
            assert request.url.params["from"] == "1999-11-01"
            assert request.url.params["to"] == "2026-08-31"
            return httpx.Response(200, text="Error saving search result (E001)")
        if request.method == "GET" and request.url.path == "/search":
            searches += 1
            assert request.url.params["from"] == "1999-11-01"
            assert request.url.params["to"] == "2026-08-31"
            return httpx.Response(
                200,
                text=f'<table class="result-table"><a href="{game_path}">Download</a></table>',
            )
        if request.method == "GET" and request.url.path == game_path:
            return httpx.Response(200, text=PGN)
        raise AssertionError(f"unexpected request: {request.method} {request.url}")

    database = FakeDatabase(response)

    job = sync(session, database, since="all")

    assert job.status is JobStatus.DONE
    assert job.games_imported == 1
    assert searches == 2


def test_a_paged_result_list_fails_instead_of_importing_its_first_page(
    session: Session,
) -> None:
    """Taking one page for the whole range would move the cursor past the other games."""

    def response(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/search.pgn":
            return httpx.Response(200, text="Error saving search result (E001)")
        if request.url.path == "/search":
            return httpx.Response(
                200,
                text='<a class="btn" href="/search?white=ExamplePlayer&amp;before=740792994'
                '&amp;page=2">Next page</a><a href="/game/740792994.pgn">Download</a>',
            )
        raise AssertionError(f"unexpected request: {request.method} {request.url}")

    job = sync(session, FakeDatabase(response), since="all")

    assert job.status is JobStatus.FAILED
    assert "too many games" in (job.message or "")
    assert job.cursor is None
    assert session.scalars(select(Game)).all() == []


def test_a_new_years_day_cursor_still_reads_the_last_day_of_the_old_year(
    session: Session,
) -> None:
    """At 01:00 UTC on 1 January it is still New Year's Eve where the site dates games."""
    database = FakeDatabase()

    sync(session, database, since="2026-01-01")

    (request,) = database.requests
    assert request.url.path == "/search.pgn"
    assert request.url.params["from"] == "2025-12-31"


def test_individual_games_are_saved_when_a_temporary_archive_never_appears(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(fics, "POLL_ATTEMPTS", 2)
    temporary = f"{fics.BASE_URL}/tmp/search.pgn.zip"
    game_path = "/game/740792994.pgn"
    polls = 0

    def response(request: httpx.Request) -> httpx.Response:
        nonlocal polls
        if request.url.path == "/download/games":
            return httpx.Response(
                200, text="Downloads are currently not available, please check back later."
            )
        if request.method == "GET" and request.url.path == "/search.pgn":
            return httpx.Response(200, text=f'<a href="{temporary}">archive</a>')
        if request.method == "GET" and request.url.path == "/search":
            return httpx.Response(
                200,
                text=f'<table class="result-table"><a href="{game_path}">Download</a></table>',
            )
        if request.method == "GET" and str(request.url) == temporary:
            polls += 1
            return httpx.Response(404)
        if request.method == "GET" and request.url.path == game_path:
            return httpx.Response(200, text=PGN)
        raise AssertionError(f"unexpected request: {request.method} {request.url}")

    database = FakeDatabase(response)

    job = sync(session, database, since="2026-01-02")

    assert job.status is JobStatus.DONE
    assert job.games_imported == 1
    assert polls == 2


def test_individual_games_are_saved_when_search_archive_generation_fails(
    session: Session,
) -> None:
    game_path = "/game/740792994.pgn"

    def response(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/download/games":
            return httpx.Response(
                200, text="Downloads are currently not available, please check back later."
            )
        if request.method == "GET" and request.url.path == "/search.pgn":
            return httpx.Response(
                200,
                text='<title>FICS Games Database - Error</title>'
                '<div class="messagetext">'
                'Error encountered when saving search result (E001)'
                '</div>',
            )
        if request.method == "GET" and request.url.path == "/search":
            return httpx.Response(
                200,
                text=f'<table class="result-table"><a href="{game_path}">Download</a></table>',
            )
        if request.method == "GET" and request.url.path == game_path:
            return httpx.Response(200, text=PGN)
        raise AssertionError(f"unexpected request: {request.method} {request.url}")

    database = FakeDatabase(response)

    job = sync(session, database, since="2026-01-02")

    assert job.status is JobStatus.DONE
    assert job.games_imported == 1
    assert [(request.method, request.url.path) for request in database.requests] == [
        ("GET", "/download/games"),
        ("GET", "/search.pgn"),
        ("GET", "/search"),
        ("GET", game_path),
    ]


def _locked() -> OperationalError:
    """What SQLAlchemy raises while another writer holds SQLite's single write lock."""
    return OperationalError("INSERT INTO games", {}, sqlite3.OperationalError("database is locked"))


def test_a_game_the_database_would_not_take_keeps_the_cursor_behind_it(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A FICS cursor is a day, and a complete scan normally hands back the day it ran on
    rather than the day of its last game. That shortcut may only be taken when the whole
    range settled: a write lock held past the retries is not an answer, and a cursor on
    today would step over the lost game's whole year."""
    database = FakeDatabase(
        lambda _: httpx.Response(
            200,
            content=archive_of(EARLY_PGN, PGN),
            headers={"content-type": "application/zip"},
        )
    )
    stored = import_service.ingest_game

    def busy(session_: Session, job_: Any, parsed: Any, *args: Any, **options: Any) -> Any:
        if parsed.source_id == "740792994":
            raise _locked()
        return stored(session_, job_, parsed, *args, **options)

    monkeypatch.setattr(import_service, "ingest_game", busy)

    job = sync(session, database, since="2026-01-02")

    assert job.status is JobStatus.DONE
    assert (job.games_imported, job.games_failed) == (1, 1)
    assert "database is locked" in job.errors[0]["error"]
    assert job.cursor == "2026-08-20", "the cursor stopped at the day before the busy game"

    monkeypatch.undo()
    again = sync(session, database)

    assert (again.games_imported, again.games_skipped) == (1, 1)
    assert sorted(game.source_id or "" for game in session.scalars(select(Game))) == [
        "740792993",
        "740792994",
    ]


def test_a_game_refused_for_its_content_lets_the_cursor_past(session: Session) -> None:
    """A variant the pipeline cannot replay is not coming in on any sync. It settles like
    any other item, so the scan still counts as complete and the cursor reaches today —
    the game is reported once instead of holding the account's cursor back for ever."""
    database = FakeDatabase(
        lambda _: httpx.Response(
            200,
            content=archive_of(EARLY_PGN, CRAZYHOUSE_PGN),
            headers={"content-type": "application/zip"},
        )
    )

    job = sync(session, database, since="2026-01-02")

    assert (job.games_imported, job.games_failed) == (1, 1)
    assert "crazyhouse" in job.errors[0]["error"]
    assert job.cursor == "2026-08-31"


def test_an_archive_in_windows_1252_keeps_its_accents() -> None:
    """The archive's bytes go through the PGN adapter's charset rule, not a lossy UTF-8."""
    text = PGN.replace('[Site "FICS freechess.org"]', '[Site "Zürich"]')
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("games.pgn", text.encode("cp1252"))

    assert fics._decode_archive(buffer.getvalue()) == text
    assert fics._decode_archive(text.encode("cp1252")) == text
