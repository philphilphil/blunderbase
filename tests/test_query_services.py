from __future__ import annotations

import threading
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import event, func, inspect, select, update
from sqlalchemy.orm import Session

from backend.db.enums import (
    Classification,
    Color,
    EngineKind,
    ErrorKind,
    NoteSource,
    Platform,
    Result,
    RunStatus,
    Source,
    Speed,
)
from backend.db.models import (
    Account,
    AnalysisRun,
    Engine,
    Game,
    GamePosition,
    ImportJob,
    MoveEval,
    Note,
    Position,
    PositionMove,
    PositionTotal,
)
from backend.services import analysis, explorer, notes, stats
from backend.services import collections as collections_service
from backend.services import games as games_service
from backend.services import live as live_service
from backend.services.games import GameFilters
from backend.services.import_service import run_import

pytestmark = pytest.mark.usefixtures("maia_switched_on")

OWNER = "blunderbase"
START_EPD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
AFTER_E4_E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -"
# Two kings, two rooks and pawns: well under the endgame material threshold.
ENDGAME_FEN = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 4 30"

# The same Ruy Lopez the fixture's first two games play, by a move order that reaches it
# from the other side: a transposition, which is what a positional book has to count.
TRANSPOSED_PGN = """[Event "Rated Blitz game"]
[Site "https://lichess.org/qg000007"]
[Date "2026.04.01"]
[White "blunderbase"]
[Black "transposer"]
[Result "1-0"]
[UTCDate "2026.04.01"]
[UTCTime "12:00:00"]
[WhiteElo "1770"]
[BlackElo "1750"]
[TimeControl "300+3"]
[ECO "C65"]
[Opening "Ruy Lopez: Berlin Defense"]
[Termination "Normal"]

1. Nf3 Nc6 2. e4 e5 3. Bb5 Nf6 4. d3 d6 1-0
"""


@dataclass(slots=True)
class Library:
    """The six imported fixture games, addressable by the site ID they came in with."""

    session: Session
    by_source_id: dict[str, Game]

    def __getitem__(self, source_id: str) -> Game:
        return self.by_source_id[source_id]

    @property
    def all(self) -> list[Game]:
        return list(self.by_source_id.values())


@pytest.fixture()
def library(session: Session, fixtures_dir: Path) -> Library:
    """The fixture PGN imported through the real pipeline, owned by one account."""
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    job = run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    assert job.games_imported == 6, job.errors
    stored = session.scalars(select(Game).order_by(Game.id)).all()
    return Library(session=session, by_source_id={game.source_id: game for game in stored})


@pytest.fixture()
def engine_row(session: Session) -> Engine:
    engine = Engine(name="stockfish-test", kind=EngineKind.UCI, path="/nonexistent/stockfish")
    session.add(engine)
    session.commit()
    return engine


def analyse(
    session: Session,
    game: Game,
    evals: Sequence[dict[str, Any]],
    *,
    engine: Engine | None = None,
    priority: int = 0,
    status: RunStatus = RunStatus.DONE,
    ply_start: int | None = None,
    ply_end: int | None = None,
    created_at: datetime | None = None,
    maia_only: bool = False,
) -> AnalysisRun:
    """Hand-write one finished run over a game, the way a worker eventually will."""
    run = AnalysisRun(
        game_id=game.id,
        engine_id=engine.id if engine is not None else None,
        priority=priority,
        status=status,
        ply_start=ply_start,
        ply_end=ply_end,
        maia_only=maia_only,
        finished_at=datetime.now(UTC),
    )
    if created_at is not None:
        run.created_at = created_at
    session.add(run)
    session.flush()
    for entry in evals:
        ply = entry["ply"]
        session.add(
            MoveEval(
                run_id=run.id,
                ply=ply,
                move_san=entry.get("san", game.moves_san[ply] if ply < game.ply_count else None),
                move_uci=entry.get("uci", game.moves_uci[ply] if ply < game.ply_count else None),
                classification=entry.get("classification"),
                win_loss=entry.get("win_loss"),
                win_before=entry.get("win_before"),
                win_after=entry.get("win_after"),
                eval_after_cp=entry.get("cp"),
                eval_before_mate=entry.get("mate_before"),
                eval_after_mate=entry.get("mate_after"),
                best_move_uci=entry.get("best_move_uci"),
                best_lines=entry.get("best_lines"),
                maia_policy=entry.get("maia_policy"),
                position_id=entry.get("position_id"),
            )
        )
    session.commit()
    return run


@pytest.fixture()
def analysed(library: Library, engine_row: Engine) -> Library:
    """Import passes over the short Ruy Lopez and the long Italian, plus a decoy.

    The decoy — a game where only the opponent blundered — is what proves every count
    below is the owner's own moves and not simply every classified ply.
    """
    session = library.session
    analyse(
        session,
        library["qg000001"],
        [
            {"ply": 0, "classification": Classification.GOOD, "win_loss": 1.0, "win_after": 52.0},
            {"ply": 1, "classification": Classification.BLUNDER, "win_loss": 50.0},
            {"ply": 2, "classification": Classification.INACCURACY, "win_loss": 6.0},
            {"ply": 3, "classification": Classification.BLUNDER, "win_loss": 51.0},
            {"ply": 4, "classification": Classification.MISTAKE, "win_loss": 12.0},
            {"ply": 6, "classification": Classification.BLUNDER, "win_loss": 30.0},
            {
                "ply": 8,
                "classification": Classification.BLUNDER,
                "win_loss": 42.0,
                "win_after": 12.0,
                "best_move_uci": "d2d3",
            },
        ],
        engine=engine_row,
    )
    analyse(
        session,
        library["qg000006"],
        [
            {"ply": 20, "classification": Classification.GOOD, "win_loss": 2.0},
            {"ply": 24, "classification": Classification.INACCURACY, "win_loss": 7.0},
            {"ply": 26, "classification": Classification.MISTAKE, "win_loss": 15.0},
            {"ply": 28, "classification": Classification.BLUNDER, "win_loss": 35.0},
            {
                "ply": 30,
                "classification": Classification.BLUNDER,
                "win_loss": 55.0,
                "best_move_uci": "g1h2",
            },
        ],
        engine=engine_row,
    )
    analyse(
        session,
        library["qg000003"],
        [{"ply": 5, "classification": Classification.BLUNDER, "win_loss": 60.0}],
        engine=engine_row,
    )
    return library


# --------------------------------------------------------------------------- games


def test_search_returns_every_owned_game_newest_first(library: Library) -> None:
    found = games_service.search_games(library.session, GameFilters())
    assert [game.source_id for game in found] == [
        "qg000006",
        "qg000005",
        "qg000004",
        "qg000003",
        "qg000002",
        "qg000001",
    ]


def test_search_paginates(library: Library) -> None:
    session = library.session
    page = games_service.search_games(session, GameFilters(), limit=2, offset=2)
    assert [game.source_id for game in page] == ["qg000004", "qg000003"]
    assert games_service.count_games(session, GameFilters()) == 6


def test_search_orders_by_a_named_column(library: Library) -> None:
    """The order is over the whole filtered library, not over a page of it."""
    session = library.session
    by_opponent = games_service.search_games(
        session, GameFilters(), order="opponent", direction="asc"
    )
    assert [game.source_id for game in by_opponent] == [
        "qg000002",  # berlinwall
        "qg000003",  # italianjob
        "qg000004",  # queensgambit
        "qg000001",  # ruyfan
        "qg000005",  # sicilianfan — the one the owner had black in
        "qg000006",  # slowburner
    ]
    # The opponent is whoever the owner was not, which is what makes the fifth game sort
    # under "s" rather than under the owner's own name.
    page = games_service.search_games(
        session, GameFilters(), limit=2, offset=4, order="opponent", direction="asc"
    )
    assert [game.source_id for game in page] == ["qg000005", "qg000006"]


def test_an_order_reversed_is_the_same_order_backwards(library: Library) -> None:
    session = library.session
    ascending = games_service.search_games(
        session, GameFilters(), order="opponent_rating", direction="asc"
    )
    descending = games_service.search_games(
        session, GameFilters(), order="opponent_rating", direction="desc"
    )
    assert [game.id for game in descending] == [game.id for game in reversed(ascending)]


CLOCKS: dict[str, tuple[str | None, int | None, int | None, Speed | None]] = {
    "bullet": ("60+1", 60, 1, Speed.BULLET),
    "lichess ten": ("600+0", 600, None, Speed.RAPID),
    "chesscom ten": ("600", 600, 0, Speed.RAPID),
    # Shorter on the clock than ten minutes, longer to play.
    "five and ten": ("300+10", 300, 10, Speed.RAPID),
    "classical": ("1800+10", 1800, 10, Speed.CLASSICAL),
    "daily": ("1/86400", None, None, Speed.CORRESPONDENCE),
    "every third day": ("1/259200", None, None, Speed.CORRESPONDENCE),
    # A daily game out of a PGN file, which never says that it is one.
    "daily from a file": ("1/172800", None, None, None),
    "iccf": ("10 moves / 50 days", None, None, Speed.CORRESPONDENCE),
    "tournament": ("40/9000:1800", None, None, None),
    "no clock": (None, None, None, None),
}


@pytest.fixture()
def clocks(session: Session) -> Session:
    """One game per way a source writes its clock, named after it."""
    for source_id, (time_control, initial, increment, speed) in CLOCKS.items():
        session.add(
            Game(
                source=Source.PGN,
                source_id=source_id,
                dedup_hash=source_id,
                white_name=OWNER,
                black_name="opponent",
                result=Result.DRAW,
                pgn="*",
                ply_count=0,
                time_control=time_control,
                initial_clock=initial,
                increment=increment,
                speed=speed,
            )
        )
    session.commit()
    return session


def test_the_time_column_sorts_by_how_long_a_game_takes(clocks: Session) -> None:
    def ordered(direction: str) -> list[str | None]:
        found = games_service.search_games(
            clocks, GameFilters(), order="time_control", direction=direction
        )
        return [game.source_id for game in found]

    longest = [
        "iccf",
        "every third day",
        "daily from a file",
        "daily",
        "classical",
        "five and ten",
    ]
    tens = ["chesscom ten", "lichess ten"]
    # No clock to go by: at the end whichever way the column points.
    clockless = ["no clock", "tournament"]
    assert ordered("asc") == ["bullet", *tens, *reversed(longest), *clockless]
    assert ordered("desc") == [*longest, *tens, "bullet", *clockless]


@pytest.mark.parametrize(
    ("asked", "found"),
    [
        ("600+0", {"lichess ten", "chesscom ten"}),
        ("600", {"lichess ten", "chesscom ten"}),
        ("300+10", {"five and ten"}),
        ("300", set()),
        # Not a clock, so the text is all there is to compare.
        ("1/86400", {"daily"}),
        ("40/9000:1800", {"tournament"}),
        ("9" * 30, set()),
    ],
)
def test_a_clock_is_found_however_its_source_spells_it(
    clocks: Session, asked: str, found: set[str]
) -> None:
    games = games_service.search_games(clocks, GameFilters(time_control=asked))
    assert {game.source_id for game in games} == found


def test_an_unknown_order_is_a_refusal_rather_than_the_default(library: Library) -> None:
    with pytest.raises(ValueError, match="unknown order"):
        games_service.search_games(library.session, GameFilters(), order="favourite")
    with pytest.raises(ValueError, match="unknown direction"):
        games_service.search_games(library.session, GameFilters(), direction="sideways")


def test_ordering_by_the_worst_moment_reads_the_stored_card(
    library: Library, engine_row: Engine
) -> None:
    """The same number the `Worst` column shows, and an unanalysed game sinks either way."""
    session = library.session
    analyse(
        session,
        library["qg000001"],
        [{"ply": 0, "classification": Classification.MISTAKE, "win_loss": 12.0}],
        engine=engine_row,
    )
    analyse(
        session,
        library["qg000003"],
        [{"ply": 0, "classification": Classification.BLUNDER, "win_loss": 44.0}],
        engine=engine_row,
    )
    for game in library.all:
        games_service.refresh_card(session, game)
    session.commit()

    worst_first = games_service.search_games(
        session, GameFilters(), order="worst", direction="desc"
    )
    assert [game.source_id for game in worst_first][:2] == ["qg000003", "qg000001"]
    # Ascending puts the smaller drop first and still leaves the four unanalysed games last:
    # a game nobody has looked at is not "the least bad".
    least_first = games_service.search_games(
        session, GameFilters(), order="worst", direction="asc"
    )
    assert [game.source_id for game in least_first][:2] == ["qg000001", "qg000003"]


def test_an_old_bookmark_ordering_by_tier_reads_as_the_default_order(library: Library) -> None:
    session = library.session
    legacy = games_service.search_games(session, GameFilters(), order="tier", direction="desc")
    default = games_service.search_games(session, GameFilters())
    assert [game.id for game in legacy] == [game.id for game in default]


# --------------------------------------------------------------------------- deleting games


def test_deleting_a_game_takes_everything_that_was_only_about_it(
    library: Library, engine_row: Engine
) -> None:
    session = library.session
    doomed = library["qg000001"]
    kept = library["qg000002"]
    run = analyse(
        session,
        doomed,
        [{"ply": 0, "classification": Classification.BLUNDER, "win_loss": 40.0}],
        engine=engine_row,
    )
    analyse(
        session,
        kept,
        [{"ply": 0, "classification": Classification.GOOD, "win_loss": 1.0}],
        engine=engine_row,
    )
    line = notes.save_line(session, game_id=doomed.id, base_ply=2, moves=["g1f3"])
    session.add_all(
        [
            Note(text="about the game", game_id=doomed.id),
            Note(text="about the line", line_id=line.id),
            Note(text="about the position", position_id=doomed.positions[0].position_id),
        ]
    )
    session.commit()

    deleted = games_service.delete_games(session, [doomed.id])

    assert deleted.games == 1
    assert deleted.runs == 1
    assert deleted.notes == 1
    assert deleted.lines == 1
    assert session.get(Game, doomed.id) is None
    assert session.get(Game, kept.id) is not None
    assert session.scalars(select(MoveEval).where(MoveEval.run_id == run.id)).all() == []
    gone = select(GamePosition).where(GamePosition.game_id == doomed.id)
    assert session.scalars(gone).all() == []
    # A note about the position outlives the game that reached it; one about the kept
    # line survives with its anchor cleared rather than being taken by a game it never named.
    assert sorted(note.text for note in session.scalars(select(Note))) == [
        "about the line",
        "about the position",
    ]


def test_a_deleted_game_is_written_down_so_an_import_cannot_bring_it_back(
    library: Library, fixtures_dir: Path
) -> None:
    """The whole point: the delete leaves nothing for `identify` to find in `games`."""
    session = library.session
    doomed = library["qg000001"]

    games_service.delete_games(session, [doomed.id])
    reimport = run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))

    assert reimport.games_blocked == 1
    assert reimport.games_imported == 0
    assert reimport.games_skipped == 5
    assert games_service.count_games(session, GameFilters()) == 5
    rows, total = games_service.list_deletions(session)
    assert total == 1
    assert (rows[0].source_id, rows[0].white_name, rows[0].black_name) == (
        "qg000001",
        OWNER,
        "ruyfan",
    )


def test_forgetting_a_deletion_lets_the_next_import_store_the_game_again(
    library: Library, fixtures_dir: Path
) -> None:
    session = library.session
    games_service.delete_games(session, [library["qg000001"].id])
    rows, _ = games_service.list_deletions(session)

    assert games_service.forget_deletions(session, [rows[0].id]) == 1

    reimport = run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    assert reimport.games_blocked == 0
    assert reimport.games_imported == 1
    assert games_service.count_games(session, GameFilters()) == 6
    # The game is back, but it is a new game: nothing that was about the old one survived.
    assert games_service.list_deletions(session)[1] == 0


def test_forgetting_every_deletion_takes_the_whole_list(library: Library) -> None:
    session = library.session
    games_service.delete_games(session, [library["qg000001"].id, library["qg000002"].id])

    assert games_service.forget_deletions(session) == 2
    assert games_service.list_deletions(session)[1] == 0


def test_a_pgn_of_a_deleted_game_is_refused_by_its_hash(library: Library) -> None:
    """A game with no source ID of its own is still the game the owner threw away."""
    session = library.session
    run_import(session, Source.PGN, text=TRANSPOSED_PGN, analyze=False)
    stored = games_service.search_games(session, GameFilters(text="transposer"))
    assert len(stored) == 1

    games_service.delete_games(session, [stored[0].id])
    again = run_import(session, Source.PGN, text=TRANSPOSED_PGN, analyze=False)

    assert again.games_blocked == 1
    assert games_service.search_games(session, GameFilters(text="transposer")) == []


def test_deleting_the_same_game_twice_writes_one_record(
    library: Library, fixtures_dir: Path
) -> None:
    session = library.session
    games_service.delete_games(session, [library["qg000001"].id])
    rows, _ = games_service.list_deletions(session)
    games_service.forget_deletions(session, [rows[0].id])
    run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    stored = games_service.search_games(session, GameFilters(text="ruyfan"))

    deleted = games_service.delete_games(session, [stored[0].id])

    assert deleted.remembered == 1
    assert games_service.list_deletions(session)[1] == 1


def test_deleting_games_leaves_the_sync_history_alone(library: Library) -> None:
    """Unlike a reset: the next sync must not fetch back what the owner just deleted."""
    session = library.session
    before = session.scalar(select(func.count()).select_from(ImportJob))

    games_service.delete_games(session, [library["qg000001"].id])

    assert session.scalar(select(func.count()).select_from(ImportJob)) == before


def test_deleting_games_sends_their_positions_back_to_the_sweep(
    library: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = library.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(session):
        pass
    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_BUILT

    games_service.delete_games(session, [library["qg000001"].id])

    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_DIRTY
    assert explorer.opening_explorer(session)["totals"]["games"] == 5


def test_deleting_an_id_that_is_not_there_is_a_no_op(library: Library) -> None:
    """A stale row in a browser is not a reason to refuse the rest of the selection."""
    session = library.session
    deleted = games_service.delete_games(session, [library["qg000001"].id, 99999])

    assert deleted.games == 1
    assert games_service.count_games(session, GameFilters()) == 5
    assert games_service.delete_games(session, []).games == 0


def test_filters_narrow_by_colour_speed_and_eco(library: Library) -> None:
    session = library.session
    black = games_service.search_games(session, GameFilters(color=Color.BLACK))
    assert [game.source_id for game in black] == ["qg000005"]

    blitz = games_service.search_games(session, GameFilters(speeds=(Speed.BLITZ,)))
    assert {game.source_id for game in blitz} == {"qg000001", "qg000002", "qg000005"}

    # Speeds are a set: naming two keeps both and leaves the bullet game out. An empty
    # tuple is no filter rather than no games — it is what "nothing excluded" arrives as.
    quick = games_service.search_games(session, GameFilters(speeds=(Speed.BLITZ, Speed.RAPID)))
    assert {game.source_id for game in quick} == {
        "qg000001",
        "qg000002",
        "qg000003",
        "qg000005",
        "qg000006",
    }
    assert len(games_service.search_games(session, GameFilters(speeds=()))) == 6

    # An ECO filter is a prefix, so "C6" is the whole Ruy Lopez range and not one code.
    ruy = games_service.search_games(session, GameFilters(eco="C6"))
    assert {game.source_id for game in ruy} == {"qg000001", "qg000002"}
    berlin = games_service.search_games(session, GameFilters(eco="C65"))
    assert {game.source_id for game in berlin} == {"qg000001"}


def test_outcome_is_read_from_the_owner_side_of_the_board(library: Library) -> None:
    session = library.session
    wins = games_service.search_games(session, GameFilters(outcome="win"))
    # The Sicilian was black's win, and it counts as a win even though the result is 0-1.
    assert {game.source_id for game in wins} == {"qg000001", "qg000004", "qg000005", "qg000006"}
    losses = games_service.search_games(session, GameFilters(outcome="loss"))
    assert [game.source_id for game in losses] == ["qg000002"]
    draws = games_service.search_games(session, GameFilters(outcome="draw"))
    assert [game.source_id for game in draws] == ["qg000003"]
    assert games_service.outcome_of(library["qg000005"]) == "win"
    assert library["qg000005"].result == Result.BLACK_WIN


def test_unknown_outcome_is_rejected(library: Library) -> None:
    with pytest.raises(ValueError, match="unknown outcome"):
        games_service.search_games(library.session, GameFilters(outcome="victory"))


def test_opponent_filter_looks_at_the_other_side_whichever_colour(library: Library) -> None:
    session = library.session
    # Owner was black here, so the opponent is the white player.
    assert [
        game.source_id
        for game in games_service.search_games(session, GameFilters(opponent="SICILIANfan"))
    ] == ["qg000005"]
    # And the owner's own name never matches the opponent filter.
    assert games_service.search_games(session, GameFilters(opponent=OWNER)) == []


def test_like_metacharacters_are_not_wildcards(library: Library) -> None:
    assert games_service.search_games(library.session, GameFilters(opponent="%")) == []
    assert games_service.search_games(library.session, GameFilters(text="ruy_an")) == []


def test_free_text_searches_the_metadata_a_game_is_looked_up_by(library: Library) -> None:
    session = library.session
    assert {
        game.source_id for game in games_service.search_games(session, GameFilters(text="berlin"))
    } == {"qg000001", "qg000002"}
    assert {
        game.source_id for game in games_service.search_games(session, GameFilters(text="giuoco"))
    } == {"qg000006"}


def test_has_blunders_counts_only_the_owners_own_moves(analysed: Library) -> None:
    session = analysed.session
    with_blunders = games_service.search_games(session, GameFilters(has_blunders=True))
    # qg000003's only blunder is on a black ply and the owner had white there.
    assert {game.source_id for game in with_blunders} == {"qg000001", "qg000006"}
    without = games_service.search_games(session, GameFilters(has_blunders=False))
    assert "qg000003" in {game.source_id for game in without}


def test_has_blunders_reads_only_the_run_that_answers(
    analysed: Library, engine_row: Engine
) -> None:
    """A blunder a deeper run has since called a mistake is no blunder, as in Stats."""
    session = analysed.session
    game = analysed["qg000006"]  # owner blunders on plies 28 and 30 in the import pass

    def listed(has_blunders: bool) -> bool:
        found = games_service.search_games(session, GameFilters(has_blunders=has_blunders))
        return game.id in {row.id for row in found}

    # A look at a window and a Maia fill are no verdict on the whole game: still a blunder.
    analyse(
        session,
        game,
        [{"ply": 28, "classification": Classification.MISTAKE}],
        engine=engine_row,
        priority=10,
        ply_start=26,
        ply_end=30,
    )
    analyse(session, game, [{"ply": 30}], engine=engine_row, maia_only=True)
    assert listed(True) and not listed(False)

    deeper = analyse(
        session,
        game,
        [
            {"ply": 28, "classification": Classification.MISTAKE, "win_loss": 14.0},
            {"ply": 30, "classification": Classification.MISTAKE, "win_loss": 18.0},
        ],
        engine=engine_row,
        priority=10,
    )
    assert stats.primary_run_id(session, game.id) == deeper.id
    assert not listed(True) and listed(False)
    in_stats = stats.get_stats(session, "blunders_by_phase", filters=GameFilters(has_blunders=True))
    assert in_stats["total"]["blunder"] == 2  # qg000001's, none of this game's

    # An import pass re-queued afterwards does not take over from the requested run.
    analyse(
        session,
        game,
        [{"ply": 28, "classification": Classification.BLUNDER, "win_loss": 40.0}],
        engine=engine_row,
    )
    assert not listed(True) and listed(False)


def test_a_card_says_when_a_requested_run_is_done(analysed: Library, engine_row: Engine) -> None:
    session = analysed.session
    game = analysed["qg000001"]
    assert games_service.build_card(session, game)["requested"] is False
    analyse(
        session,
        game,
        [{"ply": 6, "classification": Classification.MISTAKE, "win_loss": 11.0}],
        engine=engine_row,
        priority=10,
        ply_start=6,
        ply_end=8,
    )
    assert games_service.build_card(session, game)["requested"] is True


def test_a_card_folded_before_the_single_pass_still_reads(analysed: Library) -> None:
    """Stored cards are not refolded by the migration, so the old `deep` key still answers."""
    session = analysed.session
    game = analysed["qg000001"]
    games_service.refresh_card(session, game)
    stored = dict(game.card or {})
    del stored["requested"]
    stored["deep"] = True
    game.card = stored
    session.commit()

    assert games_service.game_cards(session, [game])[0]["requested"] is True


def test_analyzed_filter_means_a_finished_pass(analysed: Library, engine_row: Engine) -> None:
    session = analysed.session
    done = games_service.search_games(session, GameFilters(analyzed=True))
    assert {game.source_id for game in done} == {"qg000001", "qg000003", "qg000006"}

    missing = games_service.search_games(session, GameFilters(analyzed=False))
    assert {game.source_id for game in missing} == {"qg000002", "qg000004", "qg000005"}

    analyse(
        session,
        analysed["qg000002"],
        [],
        engine=engine_row,
        status=RunStatus.QUEUED,
    )
    still_missing = games_service.search_games(session, GameFilters(analyzed=False))
    assert "qg000002" in {game.source_id for game in still_missing}


def test_a_queued_run_is_not_an_analysis(library: Library, engine_row: Engine) -> None:
    analyse(
        library.session,
        library["qg000001"],
        [{"ply": 6, "classification": Classification.BLUNDER, "win_loss": 30.0}],
        engine=engine_row,
        status=RunStatus.QUEUED,
    )
    assert games_service.search_games(library.session, GameFilters(has_blunders=True)) == []


def test_game_detail_carries_moves_clocks_and_evals(analysed: Library) -> None:
    detail = games_service.get_game_detail(analysed.session, analysed["qg000001"].id)
    assert detail is not None
    assert len(detail["moves"]) == 10
    first = detail["moves"][0]
    assert first["san"] == "e4"
    assert first["uci"] == "e2e4"
    assert first["clock"] == 295.0
    assert first["color"] == "white"
    assert first["by_owner"] is True
    blunder = detail["moves"][8]
    assert blunder["classification"] == "blunder"
    assert blunder["win_loss"] == 42.0
    assert blunder["best_move_uci"] == "d2d3"
    # Ply 5 was never analysed, so it carries the move and nothing else.
    assert "classification" not in detail["moves"][5]
    assert [run["requested"] for run in detail["runs"]] == [False]
    assert all("tier" not in run for run in detail["runs"])


def test_a_requested_run_wins_only_over_the_plies_it_covers(
    analysed: Library, engine_row: Engine
) -> None:
    session = analysed.session
    game = analysed["qg000001"]
    requested = analyse(
        session,
        game,
        [
            {"ply": 6, "classification": Classification.MISTAKE, "win_loss": 11.0},
            {"ply": 8, "classification": Classification.MISTAKE, "win_loss": 19.0},
        ],
        engine=engine_row,
        priority=10,
        ply_start=6,
        ply_end=8,
    )
    detail = games_service.get_game_detail(session, game.id)
    assert detail is not None
    assert detail["moves"][8]["classification"] == "mistake"
    assert detail["moves"][8]["run_id"] == requested.id
    # Outside the requested window the import pass still answers.
    assert detail["moves"][4]["classification"] == "mistake"
    assert detail["moves"][4]["win_loss"] == 12.0
    assert detail["moves"][4]["run_id"] != requested.id


def test_a_later_import_pass_does_not_replace_a_requested_run(
    analysed: Library, engine_row: Engine
) -> None:
    """Rank is (requested, id): a backfill re-queued afterwards must not take over."""
    session = analysed.session
    game = analysed["qg000001"]
    requested = analyse(
        session,
        game,
        [{"ply": 8, "classification": Classification.MISTAKE, "win_loss": 19.0}],
        engine=engine_row,
        priority=10,
    )
    later = analyse(
        session,
        game,
        [{"ply": 8, "classification": Classification.INACCURACY, "win_loss": 6.0}],
        engine=engine_row,
    )
    assert later.id > requested.id

    detail = games_service.get_game_detail(session, game.id)
    assert detail is not None
    assert detail["moves"][8]["run_id"] == requested.id
    assert stats.primary_run_id(session, game.id) == requested.id


def test_a_maia_run_adds_a_policy_without_replacing_the_eval(analysed: Library) -> None:
    session = analysed.session
    maia = Engine(name="maia-1700", kind=EngineKind.MAIA, path="/nonexistent/maia")
    session.add(maia)
    session.commit()
    analyse(
        session,
        analysed["qg000001"],
        [{"ply": 8, "maia_policy": {"1700": [{"uci": "d2d3", "p": 0.41}]}}],
        engine=maia,
    )
    detail = games_service.get_game_detail(session, analysed["qg000001"].id)
    assert detail is not None
    move = detail["moves"][8]
    assert move["maia"] == {"1700": [{"uci": "d2d3", "p": 0.41}]}
    assert move["classification"] == "blunder"
    assert move["win_loss"] == 42.0


def test_game_detail_narrows_to_a_ply_range(analysed: Library) -> None:
    detail = games_service.get_game_detail(
        analysed.session, analysed["qg000001"].id, ply_range=(6, 8)
    )
    assert detail is not None
    assert [move["ply"] for move in detail["moves"]] == [6, 7, 8]
    assert detail["ply_range"] == [6, 8]


def test_game_detail_ships_the_book_of_the_positions_the_library_repeats(
    analysed: Library,
) -> None:
    """The book rides along with the game, keyed by the ply its position sits before.

    The fixture's first game is a Ruy Lopez the library plays twice, so the first six
    positions of it are book and everything after 3…a6 is the owner's alone.
    """
    session = analysed.session
    detail = games_service.get_game_detail(session, analysed["qg000001"].id)
    assert detail is not None
    book = detail["book"]

    assert sorted(book) == [0, 1, 2, 3, 4, 5]
    assert book[0]["games"] == 6
    assert book[0]["score"] == 0.75
    assert [(move["san"], move["games"]) for move in book[0]["moves"]] == [("e4", 5), ("d4", 1)]
    # A tie between two continuations goes to the move that sorts first, as in the explorer.
    assert [(move["san"], move["games"]) for move in book[4]["moves"]] == [("Bb5", 2), ("Bc4", 2)]
    # Nothing comes back empty: a key means there is something to draw under it.
    assert all(entry["moves"] for entry in book.values())

    # And it is the explorer's own answer for the same position, quantity for quantity —
    # the two screens read one fold. Only what a per-position *page* adds is missing.
    page = explorer.opening_explorer(session, fen=AFTER_E4_E5)["moves"]
    assert book[2]["moves"] == [
        {key: value for key, value in node.items() if key != "note"}
        for node in page
    ]
    assert book[2]["moves"][0]["avg_win_loss"] is not None


def test_game_detail_names_the_openings_along_the_game(analysed: Library) -> None:
    """The book's names ride along too, sparse and root first, so the Book tab can head itself."""
    detail = games_service.get_game_detail(analysed.session, analysed["qg000001"].id)
    assert detail is not None
    named = detail["openings"]

    assert named
    plies = [entry["ply"] for entry in named]
    assert plies == sorted(plies) and len(set(plies)) == len(plies)
    # The fixture's first game is a Ruy Lopez, and the deepest name says so.
    assert named[-1]["name"].startswith("Ruy Lopez")
    assert named[-1]["eco"].startswith("C")


def test_the_shipped_book_stops_where_a_position_stops_repeating(library: Library) -> None:
    """Two of the owner's games is the cut, and it is the position's count that decides."""
    session = library.session
    game = library["qg000001"]
    book = games_service.game_book(session, game.id)

    assert max(book) == 5
    assert book[5]["games"] == 2
    assert 6 not in book

    # Not because the position after 3…a6 has nothing to say — it has a continuation and a
    # game standing in it. It is left out because only one game ever stood there.
    after_a6 = session.scalars(
        select(GamePosition.position_id).where(
            GamePosition.game_id == game.id, GamePosition.ply == 6
        )
    ).one()
    assert [move["san"] for move in explorer.position_books(
        session, [after_a6], min_games=1
    )[after_a6]["moves"]] == ["Ba4"]
    assert explorer.position_books(session, [after_a6]) == {}


def test_a_game_nothing_else_repeats_ships_no_book_for_three_queries(session: Session) -> None:
    """The common case, and it has to be free: one game, so every position is a singleton.

    Of 463k positions in a real library 452k are reached by exactly one game, so this is
    what most plies of most games look like. Three statements settle the whole game — the
    plies it stood on, the positions they name, and how many games reached those — and
    nothing folds.
    """
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    job = run_import(session, Source.PGN, text=TRANSPOSED_PGN, analyze=False)
    assert job.games_imported == 1, job.errors
    game = session.scalars(select(Game)).one()

    with counting_statements(session) as statements:
        book = games_service.game_book(session, game.id)

    assert book == {}
    assert len(statements) == 3
    detail = games_service.get_game_detail(session, game.id)
    assert detail is not None and detail["book"] == {}


def test_the_shipped_book_reads_the_same_built_or_cold(
    library: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The stored book is a cache, so the strip must not be able to tell which path answered.

    Six games clear no real hotness threshold, so it is lowered to put the opening positions
    on the built side of the cut and leave the deeper ones cold — which makes both paths,
    and a game that runs through the two of them, part of the comparison.
    """
    session = library.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    cold = games_service.game_book(session, library["qg000001"].id)
    assert cold

    while explorer.rebuild_position_books(session):
        pass
    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_BUILT

    assert games_service.game_book(session, library["qg000001"].id) == cold


def test_the_shipped_book_follows_a_ply_window(analysed: Library) -> None:
    """A windowed request carries the book of the positions that window can stand on —
    which is one more than the moves it lists, because the board can sit after the last."""
    detail = games_service.get_game_detail(
        analysed.session, analysed["qg000001"].id, ply_range=(2, 4)
    )
    assert detail is not None
    assert sorted(detail["book"]) == [2, 3, 4, 5]


def test_game_detail_gathers_notes_on_the_game_and_on_its_positions(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    notes.save_note(session, "stop playing Ba4 on autopilot", ["ruy"], game_id=game.id)
    notes.save_note(session, "the Berlin again", ["opening"], fen=START_EPD)

    detail = games_service.get_game_detail(session, game.id)
    assert detail is not None
    scopes = {note["scope"] for note in detail["notes"]}
    assert scopes == {"game", "position"}
    position_note = next(note for note in detail["notes"] if note["scope"] == "position")
    assert position_note["ply"] == 0


def test_the_games_list_counts_each_games_own_notes_and_sorts_by_them(library: Library) -> None:
    """The games list's Notes column: what was written *on* a game, not the notes it only
    meets because another game, or the explorer, reached one of its positions."""
    session = library.session
    noted, other = library["qg000001"], library["qg000002"]
    notes.save_note(session, "stop playing Ba4 on autopilot", game_id=noted.id)
    notes.save_note(session, "the plan was wrong from move one", game_id=noted.id)
    # On the starting position every game in the library reaches, from no game at all.
    notes.save_note(session, "the Berlin again", fen=START_EPD)

    found = games_service.search_games(session, GameFilters())
    by_id = {row["id"]: row["note_count"] for row in games_service.game_summaries(session, found)}
    assert by_id[noted.id] == 2
    assert by_id[other.id] == 0
    cards = games_service.game_cards(session, found)
    assert {card["id"]: card["note_count"] for card in cards} == by_id

    # A summary nobody counted for says nothing rather than claiming none.
    assert "note_count" not in games_service.game_summary(noted)

    # Sorted by it, a game with none sorts as 0 rather than sinking with the NULLs.
    most = games_service.search_games(session, GameFilters(), order="notes", direction="desc")
    assert most[0].id == noted.id
    fewest = games_service.search_games(session, GameFilters(), order="notes", direction="asc")
    assert fewest[-1].id == noted.id


def test_get_game_detail_of_an_unknown_game_is_none(library: Library) -> None:
    assert games_service.get_game_detail(library.session, 9999) is None


def test_get_last_games_and_cards(analysed: Library) -> None:
    session = analysed.session
    last = games_service.get_last_games(session, amount=2)
    assert [game.source_id for game in last] == ["qg000006", "qg000005"]

    card = games_service.game_card(session, analysed["qg000001"], worst=2)
    assert card["analyzed"] is True
    assert card["requested"] is False
    assert card["opponent"] == "ruyfan"
    assert [moment["win_loss"] for moment in card["worst_moments"]] == [42.0, 30.0]
    assert card["eval_curve"] == [{"ply": 0, "win": 52.0}, {"ply": 8, "win": 12.0}]


def _no_fallback(*args: Any, **kwargs: Any) -> dict[str, Any]:
    raise AssertionError("the card was recomputed when the stored one should have answered")


def test_a_stored_card_answers_without_touching_the_evals(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The whole point of the column: a page of cards must not read move_evals at all."""
    session = analysed.session
    game = analysed["qg000001"]
    games_service.refresh_card(session, game)
    session.commit()

    monkeypatch.setattr(games_service, "build_card", _no_fallback)
    card = games_service.game_cards(session, [game], worst=2)[0]

    assert card["analyzed"] is True
    assert card["requested"] is False
    assert card["opponent"] == "ruyfan"
    assert [moment["win_loss"] for moment in card["worst_moments"]] == [42.0, 30.0]
    assert card["eval_curve"] == [{"ply": 0, "win": 52.0}, {"ply": 8, "win": 12.0}]


def test_a_stored_card_and_a_computed_one_are_the_same_payload(analysed: Library) -> None:
    session = analysed.session
    game = analysed["qg000001"]
    computed = games_service.game_card(session, game, worst=3)

    games_service.refresh_card(session, game)
    session.commit()

    assert games_service.game_card(session, game, worst=3) == computed


def test_asking_for_more_moments_than_a_card_keeps_reads_the_evals(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = analysed.session
    game = analysed["qg000001"]
    games_service.refresh_card(session, game)
    session.commit()
    assert game.card is not None
    assert len(game.card["worst_moments"]) == games_service.CARD_WORST_MOMENTS

    asked: list[int] = []
    build_card = games_service.build_card

    def _counted(session: Session, game: Game, *, worst: int) -> dict[str, Any]:
        asked.append(worst)
        return build_card(session, game, worst=worst)

    monkeypatch.setattr(games_service, "build_card", _counted)
    card = games_service.game_card(session, game, worst=8)

    assert asked == [8]
    assert [moment["win_loss"] for moment in card["worst_moments"]] == [
        42.0,
        30.0,
        12.0,
        6.0,
        1.0,
    ]


def test_a_card_that_kept_every_moment_answers_any_amount(
    library: Library, engine_row: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Fewer moments than the cap means the game had no more, not that the card was cut."""
    session = library.session
    game = library["qg000001"]
    analyse(
        session,
        game,
        [
            {"ply": 0, "classification": Classification.MISTAKE, "win_loss": 12.0},
            {"ply": 2, "classification": Classification.BLUNDER, "win_loss": 40.0},
        ],
        engine=engine_row,
    )
    games_service.refresh_card(session, game)
    session.commit()

    monkeypatch.setattr(games_service, "build_card", _no_fallback)
    card = games_service.game_card(session, game, worst=8)

    assert [moment["win_loss"] for moment in card["worst_moments"]] == [40.0, 12.0]


def test_rebuilding_the_cards_covers_every_analysed_game(analysed: Library) -> None:
    session = analysed.session
    assert all(game.card is None for game in analysed.all)

    rebuilt = games_service.rebuild_game_cards(session, chunk=2)

    assert rebuilt == 3
    # Re-read rather than trusting the fixture's instances: the sweep lets go of them, and
    # what matters is what it committed.
    stored = {
        game.source_id: game.card
        for game in session.scalars(select(Game))
        if game.card is not None
    }
    assert set(stored) == {"qg000001", "qg000003", "qg000006"}
    assert stored["qg000001"]["eval_curve"] == [{"ply": 0, "win": 52.0}, {"ply": 8, "win": 12.0}]
    assert [moment["win_loss"] for moment in stored["qg000001"]["worst_moments"]] == [
        42.0,
        30.0,
        12.0,
        6.0,
        1.0,
    ]


def test_player_profile_series_are_per_platform_and_speed(library: Library) -> None:
    profile = games_service.get_player_profile(library.session)
    assert profile["volume"]["games"] == 6
    assert profile["volume"]["wins"] == 4
    assert profile["volume"]["score"] == 0.75
    assert profile["volume"]["by_speed"] == {"blitz": 3, "bullet": 1, "rapid": 2}
    assert profile["accounts"][0]["games"] == 6

    keyed = {(row["platform"], row["speed"]): row for row in profile["ratings"]}
    assert keyed[("lichess", "blitz")]["current"] == 1820
    assert keyed[("lichess", "rapid")]["min"] == 1800
    assert keyed[("lichess", "bullet")]["games"] == 1


def test_player_profile_splits_a_two_account_library_by_platform(library: Library) -> None:
    """Which platform a game counts under is the account that played it, not its source.

    The one-account fixture never tells the account lookup from the source fallback; two
    accounts on two sites do, and the profile reads those ids off the game rows.
    """
    session = library.session
    chesscom = Account(platform=Platform.CHESSCOM, username="blunderbase-cc", is_owner=True)
    session.add(chesscom)
    session.commit()
    # The two January blitz games move to the other site; the owner played white in both.
    for source_id in ("qg000001", "qg000002"):
        library[source_id].white_account_id = chesscom.id
    session.commit()

    profile = games_service.get_player_profile(session)

    assert profile["volume"]["games"] == 6
    assert profile["volume"]["by_platform"] == {"chesscom": 2, "lichess": 4}
    assert {row["username"]: row["games"] for row in profile["accounts"]} == {
        OWNER: 4,
        "blunderbase-cc": 2,
    }
    keyed = {(row["platform"], row["speed"]): row for row in profile["ratings"]}
    assert keyed[("chesscom", "blitz")]["games"] == 2
    assert keyed[("chesscom", "blitz")]["current"] == 1760
    # And the site the owner still plays on keeps only the blitz game that stayed.
    assert keyed[("lichess", "blitz")]["games"] == 1
    assert keyed[("lichess", "blitz")]["current"] == 1820


def test_player_profile_keeps_a_fully_recent_series_uncapped(library: Library) -> None:
    """The fixture's games all fall within a year of each other, so a tiny cap doesn't thin them."""
    profile = games_service.get_player_profile(library.session, max_points=2)
    blitz = next(row for row in profile["ratings"] if row["speed"] == "blitz")
    assert blitz["games"] == 3
    assert len(blitz["points"]) == 3
    assert blitz["points"][-1]["rating"] == 1820


def test_downsample_keeps_a_dense_recent_cluster_intact() -> None:
    """A year-old-plus prefix gets thinned; the last year, however dense, does not."""
    start = datetime(2021, 1, 1, tzinfo=UTC)
    old = [
        {"at": (start + timedelta(days=i)).isoformat(), "rating": 1500 + i, "game_id": i}
        for i in range(900)
    ]
    # A burst of activity in the series' final month, well within the last year.
    cluster_start_day = 1399
    cluster = [
        {
            "at": (start + timedelta(days=cluster_start_day + i * 30 / 99)).isoformat(),
            "rating": 2000 + i,
            "game_id": 900 + i,
        }
        for i in range(100)
    ]
    points = old + cluster

    result = games_service._downsample(points, 200)

    kept_ats = {point["at"] for point in result}
    assert {point["at"] for point in cluster} <= kept_ats  # whole recent cluster survives
    assert result[0]["at"] == points[0]["at"]  # first point of the series is kept
    assert result[-1]["at"] == points[-1]["at"]  # last point is kept
    assert [point["at"] for point in result] == sorted(point["at"] for point in result)
    assert len(kept_ats) == len(result)  # no duplicates

    old_ats = {point["at"] for point in old}
    kept_old = kept_ats & old_ats
    assert 0 < len(kept_old) < len(old)  # old prefix thinned, not dropped entirely
    assert len(result) <= 220  # stays roughly within budget, plus the recency-floor slack


# ------------------------------------------------------------------------ explorer


def test_tree_from_the_initial_position(library: Library) -> None:
    tree = explorer.opening_explorer(library.session)
    assert tree["fen"] == START_EPD
    assert tree["totals"]["games"] == 6
    assert tree["totals"]["score"] == 0.75
    keyed = {node["uci"]: node for node in tree["moves"]}
    assert keyed["e2e4"]["games"] == 5
    assert keyed["e2e4"]["san"] == "e4"
    assert keyed["d2d4"]["games"] == 1
    assert keyed["e2e4"]["owner_moves"] == 4
    assert keyed["e2e4"]["wins"] == 3


def test_tree_filtered_to_one_colour(library: Library) -> None:
    tree = explorer.opening_explorer(library.session, color=Color.WHITE)
    assert tree["totals"]["games"] == 5
    keyed = {node["uci"]: node for node in tree["moves"]}
    assert keyed["e2e4"]["games"] == 4
    assert keyed["e2e4"]["owner_moves"] == 4


def test_the_book_walk_stops_at_the_first_move_played_only_once(library: Library) -> None:
    tree = explorer.opening_explorer(library.session)
    assert [(node["san"], node["games"]) for node in tree["main_line"]] == [
        ("e4", 5),
        ("e5", 4),
        ("Nf3", 4),
        ("Nc6", 4),
        ("Bb5", 2),
        ("a6", 1),
    ]
    assert tree["book_depth"] == 5
    assert tree["leaves_book_with"]["san"] == "a6"
    assert tree["leaves_book_because"] == "novelty"


def test_an_eco_query_roots_at_the_deepest_shared_position(library: Library) -> None:
    tree = explorer.opening_explorer(library.session, eco="C6")
    assert [node["san"] for node in tree["path"]] == ["e4", "e5", "Nf3", "Nc6", "Bb5"]
    assert tree["side_to_move"] == "black"
    assert tree["totals"]["games"] == 2
    assert tree["totals"]["score"] == 0.5
    assert {node["san"] for node in tree["moves"]} == {"a6", "Nf6"}


def test_the_tree_averages_the_eval_given_away_per_continuation(analysed: Library) -> None:
    after_e4_e5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -"
    tree = explorer.opening_explorer(analysed.session, fen=after_e4_e5)
    knight = next(node for node in tree["moves"] if node["uci"] == "g1f3")
    # Four games play Nf3 here; only qg000001's run reaches this ply, so the average eval
    # drop is that one game's and the other three do not dilute it with a zero.
    assert knight["games"] == 4
    assert knight["evaluated"] == 1
    assert knight["avg_win_loss"] == 6.0
    assert knight["blunders"] == 0


def test_a_continuation_the_owner_never_played_reports_no_accuracy(analysed: Library) -> None:
    """The tree is the owner's, so a move only the opponent made says nothing about them.

    After 3.Bc4 it is Black's move and the owner is White in both games that get here, one
    of which — the decoy — has that very ply classified a blunder. Counting it would put an
    opponent's mistake in a column headed by the owner's name; reporting a clean zero
    instead would credit them with a move they never played. Both are wrong, so the answer
    is no owner moves, no blunders and no average at all.
    """
    session = analysed.session
    after_bc4 = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq -"
    decoy = analysed["qg000003"]
    assert decoy.owner_color == Color.WHITE
    blunder = session.scalars(
        select(MoveEval).join(AnalysisRun).where(AnalysisRun.game_id == decoy.id, MoveEval.ply == 5)
    ).one()
    assert blunder.classification == Classification.BLUNDER  # Black's move, and a bad one

    tree = explorer.opening_explorer(session, fen=after_bc4)
    assert tree["side_to_move"] == "black"
    bishop = next(node for node in tree["moves"] if node["uci"] == "f8c5")
    assert bishop["games"] == 2
    assert bishop["owner_moves"] == 0
    assert bishop["blunders"] == 0
    assert bishop["evaluated"] == 0
    assert bishop["avg_win_loss"] is None


def test_a_book_built_before_the_owner_only_rule_still_reads_as_the_owner(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No migration, no rebuild: the read path is what makes an old row the owner's.

    A `position_moves` row is keyed by owner colour and `side_to_move` belongs to the
    position, so a row where the two differ folded the opponent's moves and nothing else —
    whatever it stored in the accuracy columns. Poking a pre-fix build's numbers back into
    such a row stands in for a library nobody has swept, and the tree must not repeat them.
    """
    session = analysed.session
    after_bc4 = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq -"
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(session):
        pass
    position = explorer.find_position(session, after_bc4)
    assert position.book_state == explorer.BOOK_BUILT

    session.execute(
        update(PositionMove)
        .where(PositionMove.position_id == position.id, PositionMove.move_uci == "f8c5")
        .values(evaluated=1, blunders=1, loss_sum=60.0)
    )
    session.commit()

    bishop = next(
        node
        for node in explorer.opening_explorer(session, fen=after_bc4)["moves"]
        if node["uci"] == "f8c5"
    )
    assert bishop["games"] == 2  # the frequency columns are untouched
    assert bishop["owner_moves"] == 0
    assert bishop["blunders"] == 0
    assert bishop["evaluated"] == 0
    assert bishop["avg_win_loss"] is None


def test_find_positions_lists_the_games_that_reached_one(library: Library) -> None:
    rows = explorer.find_positions(library.session, START_EPD)
    assert len(rows) == 6
    assert rows[0]["game"]["id"] == library["qg000006"].id
    assert rows[0]["ply"] == 0
    assert rows[0]["move_san"] == "e4"

    white_only = explorer.find_positions(library.session, START_EPD, color=Color.BLACK)
    assert [row["game"]["source_id"] for row in white_only] == ["qg000005"]


def test_the_stored_book_answers_exactly_as_the_live_fold_does(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The book is a cache, so a built position and a cold one have to be indistinguishable.

    Every position starts dirty, so the first pass over these queries is the live fold; the
    second is the same queries after the sweep has built the hot ones and marked the rest
    cold. Six games clear no real hotness threshold, so the threshold is lowered to put the
    opening positions on the built side of the cut and leave the deep ones on the other —
    which is what makes both paths, and the walk that mixes them, part of the comparison.
    """
    session = analysed.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)

    queries: list[dict[str, Any]] = [
        {},
        {"color": Color.WHITE},
        {"color": Color.BLACK},
        {"fen": AFTER_E4_E5},
        {"fen": AFTER_E4_E5, "min_games": 2},
        {"fen": AFTER_E4_E5, "limit": 1},
        {"eco": "C6"},
    ]
    live = [explorer.opening_explorer(session, **query) for query in queries]

    while explorer.rebuild_position_books(session):
        pass
    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_BUILT
    assert {state for state in session.scalars(select(Position.book_state))} == {
        explorer.BOOK_BUILT,
        explorer.BOOK_COLD,
    }

    assert [explorer.opening_explorer(session, **query) for query in queries] == live


def test_the_tree_narrows_to_speeds_and_a_start_date(
    library: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A narrowed tree counts only its games, even where the stored book counted them all."""
    session = library.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(session):
        pass
    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_BUILT

    # 60+0 is the one bullet game, and it is the one d4.
    bullet = explorer.opening_explorer(session, speeds=[Speed.BULLET])
    assert bullet["totals"]["games"] == 1
    assert [node["uci"] for node in bullet["moves"]] == ["d2d4"]
    assert bullet["book_depth"] == 0

    recent = explorer.opening_explorer(session, since=datetime(2026, 2, 12, tzinfo=UTC))
    assert recent["totals"]["games"] == 3
    keyed = {node["uci"]: node["games"] for node in recent["moves"]}
    assert keyed == {"e2e4": 2, "d2d4": 1}

    both = explorer.opening_explorer(
        session, speeds=[Speed.BLITZ, Speed.RAPID], since=datetime(2026, 2, 12, tzinfo=UTC)
    )
    assert both["totals"]["games"] == 2
    assert both["book_depth"] == 1
    assert both["leaves_book_with"]["san"] == "c5"

    rows = explorer.find_positions(session, START_EPD, speeds=[Speed.BULLET])
    assert [row["game"]["id"] for row in rows] == [library["qg000004"].id]


def test_the_tree_narrows_to_a_collection(
    library: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A collection's tree counts its games only, off the live fold and never the book.

    The book is built for the initial array, so an unnarrowed read answers from it; the
    collection has to be what sends the read down the live path, or it would count all six.
    """
    session = library.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(session):
        pass
    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_BUILT
    picked = [library["qg000001"].id, library["qg000004"].id, library["qg000006"].id]
    league = collections_service.create_collection(session, name="League", game_ids=picked)
    assert explorer.GameScope(collection=league.id).narrows

    tree = explorer.opening_explorer(session, collection=league.id)
    assert tree["totals"]["games"] == 3
    keyed = {node["uci"]: node["games"] for node in tree["moves"]}
    assert keyed == {"e2e4": 2, "d2d4": 1}
    # The unnarrowed tree still counts every game: a collection groups and hides nothing.
    assert explorer.opening_explorer(session)["totals"]["games"] == 6

    # It composes with the other lenses and with an ECO entry.
    assert explorer.opening_explorer(
        session, collection=league.id, speeds=[Speed.BULLET]
    )["totals"]["games"] == 1
    assert explorer.opening_explorer(session, collection=league.id, eco="C")["totals"][
        "games"
    ] == 2

    rows = explorer.find_positions(session, START_EPD, collection=league.id)
    assert sorted(row["game"]["id"] for row in rows) == sorted(picked)
    empty = collections_service.create_collection(session, name="Empty")
    assert explorer.opening_explorer(session, collection=empty.id)["totals"]["games"] == 0
    assert explorer.find_positions(session, START_EPD, collection=empty.id) == []


def test_find_positions_caps_the_newest_games_in_the_database(library: Library) -> None:
    """The ordering and the cap are SQL's: the tail is never fetched to be thrown away."""
    rows = explorer.find_positions(library.session, START_EPD, limit=2)
    assert [row["game"]["source_id"] for row in rows] == ["qg000006", "qg000005"]


def test_a_line_is_read_however_it_is_written() -> None:
    fen, ucis = explorer.read_line("e4 c5 Nf3")
    assert ucis == ["e2e4", "c7c5", "g1f3"]
    for same in ("1. e4 c5 2. Nf3", "1.e4 c5 2.Nf3!?", "1. e4 1... c5 2. Nf3", ucis):
        assert explorer.read_line(same) == (fen, ucis), same
    castled, _ = explorer.read_line("e4 e5 Nf3 Nc6 Bc4 Bc5 O-O")
    assert " b kq " in castled


@pytest.mark.parametrize(
    ("line", "message"),
    [
        ("e4 c5 Ke3", "'Ke3' cannot be played after e4 c5"),
        ("Qh5", "from the starting position"),
        ("e4 --", "'--' cannot be played"),
        ("0000", "'0000' cannot be played"),
        ("1.", "at least one move"),
        ([], "at least one move"),
    ],
)
def test_a_line_that_cannot_be_played_names_the_move(line: Any, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        explorer.read_line(line)


def test_games_through_pages_and_counts_what_the_tree_counts(library: Library) -> None:
    session = library.session
    first = explorer.games_through(session, START_EPD, limit=4)
    rest = explorer.games_through(session, START_EPD, limit=4, offset=4)
    assert first["total"] == rest["total"] == 6
    ids = [row["game"]["id"] for row in (*first["games"], *rest["games"])]
    listed = explorer.find_positions(session, START_EPD)
    assert ids == [row["game"]["id"] for row in listed]
    assert "opening_moves" not in first["games"][0] and "visits" not in first["games"][0]

    fen, _ = explorer.read_line("e4 e5 Nf3 Nc6")
    for color in (None, Color.WHITE, Color.BLACK):
        tree = explorer.opening_explorer(session, fen=fen, color=color)
        assert explorer.games_through(session, fen, color)["total"] == tree["totals"]["games"]
    unseen, _ = explorer.read_line("a4 a5")
    assert explorer.games_through(session, unseen) == {"games": [], "total": 0}


def test_a_game_that_stood_there_twice_is_one_game_through_it(
    library: Library, tmp_path: Path
) -> None:
    session = library.session
    path = tmp_path / "shuffle.pgn"
    path.write_text(
        '[Site "https://lichess.org/shuffle1"]\n[Date "2026.04.01"]\n[White "blunderbase"]\n'
        '[Black "x"]\n[Result "1/2-1/2"]\n\n1. Nf3 Nf6 2. Ng1 Ng8 3. e4 e5 1/2-1/2\n'
    )
    assert run_import(session, Source.PGN, path=str(path)).games_imported == 1

    page = explorer.games_through(session, START_EPD, limit=50, opening_plies=5)
    assert page["total"] == len(page["games"]) == 7
    newest = page["games"][0]
    assert (newest["visits"], newest["ply"], newest["move_san"]) == (2, 0, "Nf3")
    assert newest["opening_moves"] == "Nf3 Nf6 Ng1 Ng8 e4"
    # The board's list is of visits, and still says both.
    assert len(explorer.find_positions(session, START_EPD, limit=50)) == 8


def test_performance_by_opening_counts_per_code(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, stats.BY_OPENING)
    buckets = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert payload["buckets"][0]["key"] == "C50"
    assert (buckets["C50"]["games"], buckets["C50"]["score"]) == (2, 0.75)
    assert buckets["D06"]["name"] == "Queen's Gambit"
    assert payload["total"]["games"] == 6
    black = stats.get_stats(
        analysed.session, stats.BY_OPENING, filters=GameFilters(color=Color.BLACK)
    )
    assert [bucket["key"] for bucket in black["buckets"]] == ["B50"]


def test_only_the_positions_enough_games_reach_are_worth_a_book(library: Library) -> None:
    """The long tail is deliberately left out: a six-game library is entirely long tail."""
    session = library.session
    settled = 0
    while done := explorer.rebuild_position_books(session):
        settled += done

    assert settled == session.scalar(select(func.count()).select_from(Position))
    assert {state for state in session.scalars(select(Position.book_state))} == {
        explorer.BOOK_COLD
    }
    assert session.scalar(select(func.count()).select_from(PositionMove)) == 0
    assert session.scalar(select(func.count()).select_from(PositionTotal)) == 0


def test_an_import_sends_the_positions_it_touched_back_to_the_sweep(
    library: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = library.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(session):
        pass
    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_BUILT

    run_import(session, Source.PGN, text=TRANSPOSED_PGN)

    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_DIRTY
    # And the answer is right again straight away, because a dirty position folds live.
    assert explorer.opening_explorer(session)["totals"]["games"] == 7


def test_a_finished_run_sends_the_games_positions_back_to_the_sweep(
    library: Library, engine_row: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = library.session
    monkeypatch.setattr(explorer, "BOOK_MIN_OCCURRENCES", 2)
    while explorer.rebuild_position_books(session):
        pass

    run = AnalysisRun(
        game_id=library["qg000001"].id,
        engine_id=engine_row.id,
        status=RunStatus.RUNNING,
    )
    session.add(run)
    session.commit()
    analysis.complete_run(
        session,
        run,
        [MoveEval(ply=1, classification=Classification.BLUNDER, win_loss=50.0)],
    )

    assert explorer.find_position(session, START_EPD).book_state == explorer.BOOK_DIRTY


def test_the_book_walk_counts_a_game_that_transposed_into_the_line(library: Library) -> None:
    """The walk is positional: standing in the position is what counts, not how you got there.

    The seventh game plays the same Ruy Lopez by a different move order, so it never
    appears in the first four plies of the line and joins it at the fifth. Bb5 goes from
    two games to three — and that is exactly where the difference between a *position's*
    statistics and a *line's* depth shows: from the initial array the transposing game
    never played those first four moves, so the Berlin it agrees on is not a line anyone
    played end to end and the depth stops at Bb5. Ask from the Berlin's own position, where
    the transposition is real, and it is book.
    """
    session = library.session
    before = explorer.opening_explorer(session)
    assert [(node["san"], node["games"]) for node in before["main_line"]][4:] == [
        ("Bb5", 2),
        ("a6", 1),
    ]

    run_import(session, Source.PGN, text=TRANSPOSED_PGN)

    after = explorer.opening_explorer(session)
    assert [(node["san"], node["games"]) for node in after["main_line"]] == [
        ("e4", 5),
        ("e5", 4),
        ("Nf3", 4),
        ("Nc6", 4),
        # Three games stand here, but only the two that came the direct way played the
        # whole line to get here, and they part company immediately afterwards.
        ("Bb5", 3),
        ("a6", 1),
    ]
    assert after["book_depth"] == 5
    assert after["leaves_book_because"] == "line not played"

    after_bb5 = "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq -"
    berlin = explorer.opening_explorer(session, fen=after_bb5)
    assert [(node["san"], node["games"]) for node in berlin["main_line"]] == [
        ("Nf6", 2),
        ("d3", 2),
        ("d6", 1),
    ]
    assert berlin["book_depth"] == 2
    assert berlin["leaves_book_because"] == "novelty"


def _games_that_played(session: Session, ucis: Sequence[str]) -> set[int]:
    """Games whose first plies are exactly these moves, worked out the naive way.

    Deliberately not the service's own join: a check that the reported depth is a line
    somebody played is worth nothing if it is computed by the code under test.
    """
    played: dict[int, dict[int, str | None]] = {}
    for game_id, ply, move_uci in session.execute(
        select(GamePosition.game_id, GamePosition.ply, GamePosition.move_uci)
    ):
        played.setdefault(game_id, {})[ply] = move_uci
    return {
        game_id
        for game_id, moves in played.items()
        if all(moves.get(ply) == uci for ply, uci in enumerate(ucis))
    }


def test_the_book_depth_stops_where_the_line_stops_being_one_anyone_played(
    library: Library,
) -> None:
    """A depth is a claim about a line, so it has to be a line games actually played.

    The greedy walk chooses each move from the games standing in that one position, which
    lets it stitch a run out of games that never met — every step reporting a real two, no
    game having played the whole thing. What comes back is capped to the deepest prefix
    `BOOK_MIN_GAMES` games played end to end.
    """
    session = library.session
    run_import(session, Source.PGN, text=TRANSPOSED_PGN)

    tree = explorer.opening_explorer(session)
    depth = tree["book_depth"]
    ucis = [node["uci"] for node in tree["main_line"]]
    # Every step of the walk is still chosen positionally — three games stand after Bb5.
    assert [node["games"] for node in tree["main_line"][:depth]] == [5, 4, 4, 4, 3]
    assert len(_games_that_played(session, ucis[:depth])) >= explorer.BOOK_MIN_GAMES
    # And one move further is where it stops being a line: the departing move belongs to a
    # single game, which is what ends the book rather than what extends it.
    assert len(_games_that_played(session, ucis[: depth + 1])) < explorer.BOOK_MIN_GAMES


def test_a_position_no_game_reached_is_an_empty_tree(library: Library) -> None:
    fen = "rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1"
    tree = explorer.opening_explorer(library.session, fen=fen)
    assert tree["moves"] == []
    assert tree["totals"]["games"] == 0
    assert tree["leaves_book_because"] == "no games"
    assert explorer.find_positions(library.session, fen) == []


def test_the_tree_names_the_queried_position_out_of_the_book(library: Library) -> None:
    after_e4_e5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -"
    tree = explorer.opening_explorer(library.session, fen=after_e4_e5)
    # No line, so only the position itself is looked up and nothing knows how deep it is.
    assert tree["opening"] == {"eco": "C20", "name": "King's Pawn Game", "ply": None}


def test_a_line_past_the_book_takes_its_name_from_an_ancestor(library: Library) -> None:
    # 1.d4 Nf6 2.c4 e6 3.Nf3 d5 4.Nc3 Bb4 — the Ragozin, which the book does name.
    ragozin = ["d2d4", "g8f6", "c2c4", "e7e6", "g1f3", "d7d5", "b1c3", "f8b4"]
    tree = explorer.opening_explorer(library.session, line=ragozin)
    assert tree["opening"] == {
        "eco": "D38",
        "name": "Queen's Gambit Declined: Ragozin Defense",
        "ply": 8,
    }

    # …and eight plies further, where the book has nothing at all to say. The name is the
    # ancestor's and `ply` says which ancestor, which is the whole reason `line` exists.
    deeper = [*ragozin, "c1g5", "h7h6", "g5h4", "c7c5", "e2e3", "b8c6", "a2a3", "b4c3"]
    assert explorer.opening_explorer(library.session, line=deeper)["opening"] == tree["opening"]


def test_the_line_names_the_opening_and_never_chooses_the_position(library: Library) -> None:
    after_e4 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
    tree = explorer.opening_explorer(
        library.session, fen=after_e4, line=["d2d4", "g8f6", "c2c4", "e7e6"]
    )
    # The tree is still the initial array's; only the name came from the line.
    assert tree["fen"] == after_e4
    assert tree["totals"]["games"] == 6
    assert tree["opening"]["name"] == "Indian Defense: Normal Variation"


def test_an_unplayable_move_truncates_the_naming_walk(library: Library) -> None:
    tree = explorer.opening_explorer(library.session, line=["e2e4", "e7e5", "e2e4"])
    assert tree["opening"] == {"eco": "C20", "name": "King's Pawn Game", "ply": 2}
    garbled = explorer.opening_explorer(library.session, line=["not-a-move"])
    assert garbled["opening"] is None


def test_a_position_the_book_does_not_name_reports_no_opening(library: Library) -> None:
    assert explorer.opening_explorer(library.session)["opening"] is None


def test_a_continuation_names_the_opening_it_leads_into(library: Library) -> None:
    """Both first moves are named a ply in, so both continuations carry a name."""
    tree = explorer.opening_explorer(library.session)
    keyed = {node["uci"]: node for node in tree["moves"]}
    assert keyed["e2e4"]["eco"] == "B00"
    assert keyed["e2e4"]["name"] == "King's Pawn Game"
    assert keyed["d2d4"]["eco"] == "A40"
    assert keyed["d2d4"]["name"] == "Queen's Pawn Game"


def test_an_unnamed_child_does_not_inherit_the_parents_name(library: Library) -> None:
    """1.e4 e5 2.Nf3 Nc6 3.Bb5 a6, the Morphy Defense, is named — but nobody in the
    library plays anything from here except 4.Ba4, and that position is not in the book.
    The continuation has to report no name rather than repeating its parent's.
    """
    morphy = "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq -"
    tree = explorer.opening_explorer(library.session, fen=morphy)
    assert tree["opening"] == {"eco": "C70", "name": "Ruy Lopez: Morphy Defense", "ply": None}
    keyed = {node["uci"]: node for node in tree["moves"]}
    assert keyed["b5a4"]["eco"] is None
    assert keyed["b5a4"]["name"] is None


def test_an_illegal_continuation_gets_no_name_rather_than_raising(library: Library) -> None:
    """A move node's `uci` always comes from a game that actually played it, so this is
    only ever reached defensively — but a caller-supplied `fen` can still make the root
    itself unparseable, and that must not turn into a 500."""
    session = library.session
    moves: list[dict] = [{"uci": "e2e4"}]
    explorer._annotate_continuations(session, moves, "not a position")
    assert moves == [{"uci": "e2e4", "eco": None, "name": None, "note": None}]

    moves = [{"uci": "e2e5"}]  # e2 to e5 in one move: not legal from the start
    explorer._annotate_continuations(session, moves, explorer.START_EPD)
    assert moves == [{"uci": "e2e5", "eco": None, "name": None, "note": None}]


def test_a_continuation_carries_the_owners_note_on_where_it_leads(library: Library) -> None:
    """A note about a move is a note about the position it reaches, and the newest wins.

    The note is written with a full FEN, counters and an illegal en-passant square and all,
    the way anything pasted into the app arrives; it has to land on the same position the
    tree walked its way to, or the table and the notes card would be talking past each
    other.
    """
    session = library.session
    after_e4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"
    notes.save_note(session, "played this for years")
    older = notes.save_note(session, "the open games, when I want a fight", fen=after_e4)
    newer = notes.save_note(session, "stop playing the Italian on autopilot", fen=after_e4)

    keyed = {node["uci"]: node for node in explorer.opening_explorer(session)["moves"]}
    assert keyed["e2e4"]["note"] == {
        "id": newer.id,
        "text": "stop playing the Italian on autopilot",
        "shapes": [],
    }
    assert older.id != newer.id


def test_a_continuation_with_nothing_written_about_it_reports_no_note(library: Library) -> None:
    """Null rather than a missing key — and never the queried position's own note, which
    belongs to the card under the table rather than to every row in it."""
    session = library.session
    notes.save_note(session, "the first move is the whole plan", fen=START_EPD)

    keyed = {node["uci"]: node for node in explorer.opening_explorer(session)["moves"]}
    assert keyed["e2e4"]["note"] is None
    assert keyed["d2d4"]["note"] is None


def test_an_empty_tree_still_carries_the_book_name(library: Library) -> None:
    # 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7 6.Re1 b5 — nobody in the library has
    # gone this far, so there is no tree to show, and the position is still called something.
    line = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6", "e1g1", "f8e7",
            "f1e1", "b7b5"]
    tree = explorer.opening_explorer(
        library.session,
        fen="r1bqk2r/2ppbppp/p1n2n2/1p2p3/B3P3/5N2/PPPP1PPP/RNBQR1K1 w kq -",
        line=line,
    )
    assert tree["totals"]["games"] == 0
    assert tree["opening"] == {"eco": "C84", "name": "Ruy Lopez: Closed", "ply": 10}


def test_get_or_create_position_normalises_and_is_idempotent(session: Session) -> None:
    first = explorer.get_or_create_position(
        session, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    )
    session.commit()
    second = explorer.get_or_create_position(session, START_EPD)
    assert first.id == second.id
    assert first.fen == START_EPD
    assert first.side_to_move == Color.WHITE
    assert len(first.zobrist_key) == 16
    assert session.scalar(select(Position).where(Position.fen == START_EPD)) is not None


def test_a_fen_that_is_not_a_position_is_rejected(session: Session) -> None:
    with pytest.raises(ValueError, match="not a position"):
        explorer.normalize_fen("not a fen at all")


# --------------------------------------------------------------------------- stats


def test_blunders_by_phase(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "blunders_by_phase")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert set(keyed) == {"opening", "middlegame"}
    assert keyed["opening"]["moves"] == 6
    assert keyed["opening"]["blunder"] == 2
    assert keyed["opening"]["mistake"] == 1
    assert keyed["opening"]["inaccuracy"] == 1
    assert keyed["middlegame"]["moves"] == 4
    assert keyed["middlegame"]["blunder"] == 2
    assert payload["total"]["moves"] == 10
    assert payload["total"]["blunder"] == 4
    assert payload["total"]["blunder_rate"] == 0.4


def test_the_endgame_bucket_reads_the_position_the_eval_points_at(
    library: Library, engine_row: Engine
) -> None:
    session = library.session
    endgame = explorer.get_or_create_position(session, ENDGAME_FEN)
    session.commit()
    analyse(
        session,
        library["qg000004"],
        [
            {"ply": 0, "classification": Classification.GOOD, "win_loss": 1.0},
            {
                "ply": 2,
                "classification": Classification.BLUNDER,
                "win_loss": 44.0,
                "position_id": endgame.id,
            },
        ],
        engine=engine_row,
    )
    payload = stats.get_stats(session, "blunders_by_phase")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert keyed["endgame"]["moves"] == 1
    assert keyed["endgame"]["blunder"] == 1
    assert keyed["opening"]["moves"] == 1


def test_phase_heuristic_directly() -> None:
    assert stats.phase_of(START_EPD, 0) == "opening"
    assert stats.phase_of(START_EPD, 40) == "middlegame"
    # Material decides regardless of how early it is.
    assert stats.phase_of(ENDGAME_FEN, 4) == "endgame"
    assert stats.phase_of(None, 4) == "opening"


def test_blunders_by_piece(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "blunders_by_piece")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert keyed["pawn"]["moves"] == 1
    assert keyed["knight"]["moves"] == 3
    assert keyed["bishop"]["moves"] == 3
    assert keyed["bishop"]["blunder"] == 1
    # Castling is the king moving, whatever the SAN looks like.
    assert keyed["king"]["moves"] == 1
    assert keyed["king"]["blunder"] == 1
    assert keyed["rook"]["blunder"] == 1
    assert keyed["queen"]["blunder"] == 1


def test_piece_heuristic_directly() -> None:
    assert stats.piece_of("O-O", "e1g1", None) == "king"
    assert stats.piece_of("Nxe5", None, None) == "knight"
    assert stats.piece_of("exd5", None, None) == "pawn"
    assert stats.piece_of(None, "e2e4", START_EPD) == "pawn"
    assert stats.piece_of(None, "d1h5", START_EPD) == "queen"
    assert stats.piece_of(None, "e4e5", START_EPD) == "unknown"


@pytest.fixture()
def kinded(library: Library, engine_row: Engine) -> Library:
    """Two of the owner's games as White whose runs kept enough to read the kinds off.

    The second game's one hung piece is only its fourth worst move, behind three tactics.
    """
    session = library.session
    short, long = library["qg000001"], library["qg000006"]

    def played(game: Game, ply: int) -> list[dict[str, Any]]:
        return [
            {"multipv": 2, "pv": ["a1a1"]},
            {"multipv": 1, "pv": game.moves_uci[ply : ply + 2]},
        ]

    def error(ply: int, loss: float, classification: Any = Classification.BLUNDER, **rest: Any):
        return {"ply": ply, "win_loss": loss, "classification": classification, **rest}

    mated = {"mate_after": -1, "win_after": 0.1}
    analyse(
        session,
        short,
        [
            {"ply": 0, "classification": Classification.GOOD, "win_loss": 1.0},
            error(2, 12.0, Classification.MISTAKE, **mated),
            # Bb5, met by a6 and, once White has looked away, axb5.
            error(4, 40.0, best_lines=[{"multipv": 1, "pv": ["f1c4", "g8f6"]}]),
            {
                "ply": 5,
                "best_lines": [
                    {"multipv": 1, "pv": ["a7a6", "a2a3", "a6b5", "b2b3", "h7h6", "h2h3"]}
                ],
            },
            error(6, 90.0, **mated),
            # The last row there is: nothing after it says what it allowed.
            error(8, 35.0),
        ],
        engine=engine_row,
    )
    forked = {"mate_after": -4, "win_after": 0.1}
    analyse(
        session,
        long,
        [
            error(18, 80.0, **forked),
            error(20, 70.0, **forked),
            error(22, 60.0, **forked),
            error(24, 32.0, **mated),
            # Be3, and the bishop comes off for a bishop.
            error(26, 30.0, win_before=90.0, win_after=60.0),
            {"ply": 27, "best_lines": played(long, 27)},
            error(28, 15.0, Classification.MISTAKE, win_before=45.0, win_after=30.0),
            {"ply": 29, "best_lines": played(long, 29)},
            {"ply": 30, "classification": Classification.INACCURACY, "win_loss": 7.0},
        ],
        engine=engine_row,
    )
    return library


def test_a_game_names_the_kinds_of_the_owners_errors_when_asked(kinded: Library) -> None:
    """The game page reads the kind Stats counts, and nobody else pays for it."""
    game_id = kinded["qg000001"].id
    detail = games_service.get_game_detail(kinded.session, game_id, include_kinds=True)
    assert detail is not None
    kinds = {move["ply"]: move["error_kind"] for move in detail["moves"] if "error_kind" in move}
    listed = stats.list_blunders(kinded.session, limit=50)["blunders"]
    counted = {
        row["ply"]: str(row["kind"])
        for row in listed
        if row["game"]["id"] == game_id and row["kind"] is not None
    }
    # Ply 8 is a blunder too, with nothing after it to say what it allowed.
    assert kinds == {2: "hung", 4: "tactic", 6: "hung"}
    assert counted and counted.items() <= kinds.items()

    plain = games_service.get_game_detail(kinded.session, game_id)
    assert plain is not None
    assert not any("error_kind" in move for move in plain["moves"])


def test_blunders_by_kind(kinded: Library) -> None:
    payload = stats.get_stats(kinded.session, "blunders_by_kind")
    assert payload["dimension"] == "blunders_by_kind"
    assert payload["buckets"] == [
        {
            "key": "hung",
            "mistake": 1,
            "blunder": 2,
            "errors": 3,
            "per_game": 1.5,
            "blunders_per_100_moves": 16.6667,
            "avg_win_loss": 44.6667,
        },
        {
            "key": "tactic",
            "mistake": 0,
            "blunder": 4,
            "errors": 4,
            "per_game": 2.0,
            "blunders_per_100_moves": 33.3333,
            "avg_win_loss": 62.5,
        },
        {
            "key": "missed",
            "mistake": 0,
            "blunder": 1,
            "errors": 1,
            "per_game": 0.5,
            "blunders_per_100_moves": 8.3333,
            "avg_win_loss": 30.0,
        },
        {
            "key": "positional",
            "mistake": 1,
            "blunder": 0,
            "errors": 1,
            "per_game": 0.5,
            # Blunders alone, unlike `per_game`: a mistake is not in the owner's average.
            "blunders_per_100_moves": 0.0,
            "avg_win_loss": 15.0,
        },
        {
            "key": "unknown",
            "mistake": 0,
            "blunder": 1,
            "errors": 1,
            "per_game": 0.5,
            "blunders_per_100_moves": 8.3333,
            "avg_win_loss": 35.0,
        },
    ]
    assert payload["total"] == {
        "key": "total",
        "mistake": 2,
        "blunder": 8,
        "errors": 10,
        "per_game": 5.0,
        "blunders_per_100_moves": 66.6667,
        "moves": 12,
        "analyzed_games": 2,
    }


@pytest.mark.parametrize("folded", [False, True])
def test_kinds_over_no_analysed_games_are_no_rate(library: Library, folded: bool) -> None:
    if folded:
        fold_every_summary(library.session)
    payload = stats.get_stats(library.session, "blunders_by_kind")
    assert payload["buckets"] == []
    assert payload["total"]["errors"] == 0
    assert payload["total"]["per_game"] is None
    assert payload["total"]["blunders_per_100_moves"] is None
    speeds = stats.get_stats(library.session, "performance_by_speed")["buckets"]
    assert [bucket["blunders_per_100_moves"] for bucket in speeds] == [None] * len(speeds)
    trend = stats.get_stats(library.session, "rating_trend")
    assert trend["total"]["hung"] == 0
    assert trend["total"]["hung_per_game"] is None
    assert trend["buckets"][0]["hung_per_game"] is None


def test_the_trend_counts_hung_mistakes_and_blunders_per_analysed_game(
    kinded: Library,
) -> None:
    payload = stats.get_stats(kinded.session, "rating_trend")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert (keyed["2026-01"]["hung"], keyed["2026-01"]["hung_per_game"]) == (2, 2.0)
    assert (keyed["2026-02"]["hung"], keyed["2026-02"]["hung_per_game"]) == (0, None)
    assert (keyed["2026-03"]["hung"], keyed["2026-03"]["hung_per_game"]) == (1, 1.0)
    assert (payload["total"]["hung"], payload["total"]["hung_per_game"]) == (3, 1.5)


def test_kinds_compare_between_two_periods(kinded: Library) -> None:
    payload = stats.compare_periods(
        kinded.session,
        "blunders_by_kind",
        (datetime(2026, 1, 1, tzinfo=UTC), datetime(2026, 2, 1, tzinfo=UTC)),
        (datetime(2026, 3, 1, tzinfo=UTC), datetime(2026, 4, 1, tzinfo=UTC)),
    )
    delta = {bucket["key"]: bucket for bucket in payload["delta"]["buckets"]}
    assert delta["hung"]["errors"] == -1
    assert delta["tactic"]["per_game"] == 2.0
    assert payload["delta"]["total"]["analyzed_games"] == 0


def test_a_kind_only_one_period_has_moves_from_a_rate_of_zero(kinded: Library) -> None:
    """A window without a kind has no bucket for it, which is a rate of zero and not a gap,
    as on the Stats page. A window with nothing analysed has no rate to move from."""
    january = (datetime(2026, 1, 1, tzinfo=UTC), datetime(2026, 2, 1, tzinfo=UTC))
    february = (datetime(2026, 2, 1, tzinfo=UTC), datetime(2026, 3, 1, tzinfo=UTC))
    march = (datetime(2026, 3, 1, tzinfo=UTC), datetime(2026, 4, 1, tzinfo=UTC))

    def compared(then: Any, now: Any) -> tuple[dict[str, Any], dict[str, Any]]:
        payload = stats.compare_periods(kinded.session, "blunders_by_kind", then, now)
        return payload, {bucket["key"]: bucket for bucket in payload["delta"]["buckets"]}

    payload, delta = compared(january, march)
    assert "missed" not in {bucket["key"] for bucket in payload["then"]["buckets"]}
    assert "unknown" not in {bucket["key"] for bucket in payload["now"]["buckets"]}
    # One blunder in the seven moves of March, and one in the five of January.
    assert delta["missed"]["blunder"] == 1
    assert delta["missed"]["blunders_per_100_moves"] == 14.2857
    assert delta["missed"]["per_game"] == 1.0
    assert delta["unknown"]["blunders_per_100_moves"] == -20.0
    assert delta["unknown"]["per_game"] == -1.0
    # What it cost on average is still nothing to compare: there was none to cost anything.
    assert delta["missed"]["avg_win_loss"] is None

    payload, delta = compared(february, march)
    assert payload["then"]["total"]["moves"] == 0
    assert delta["missed"]["blunder"] == 1
    assert delta["missed"]["blunders_per_100_moves"] is None
    assert delta["missed"]["per_game"] is None


def test_the_lines_behind_the_kinds_are_read_in_chunks(
    kinded: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Ten mistakes and blunders over two games are one read of the lines, not ten; and a
    smaller chunk is more reads of the same answer."""
    session = kinded.session
    with counting_statements(session) as statements:
        whole = stats.get_stats(session, "blunders_by_kind")
    assert len([statement for statement in statements if "best_lines" in statement]) == 1

    stats.reset_stats_cache()
    monkeypatch.setattr(stats, "ERROR_KIND_LOOKUP_CHUNK", 3)
    with counting_statements(session) as statements:
        assert stats.get_stats(session, "blunders_by_kind") == whole
    assert len([statement for statement in statements if "best_lines" in statement]) == 4


@pytest.mark.parametrize(
    "lines", [{}, "e7e5", [None], [{"multipv": 2, "pv": ["e7e5"]}], [{"pv": None}], [{"pv": "e7"}]]
)
def test_a_fold_survives_lines_it_cannot_read(
    library: Library, engine_row: Engine, lines: Any
) -> None:
    session = library.session
    analyse(
        session,
        library["qg000001"],
        [
            {
                "ply": 0,
                "classification": Classification.BLUNDER,
                "win_loss": 30.0,
                "best_lines": lines,
            },
            {"ply": 1, "best_lines": lines},
        ],
        engine=engine_row,
    )
    assert fold_every_summary(session) == 1
    stats.reset_stats_cache()
    payload = stats.get_stats(session, "blunders_by_kind")
    assert [bucket["key"] for bucket in payload["buckets"]] == ["unknown"]


def test_performance_by_speed(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "performance_by_speed")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert keyed["blitz"]["games"] == 3
    assert keyed["blitz"]["wins"] == 2
    assert keyed["blitz"]["losses"] == 1
    assert keyed["blitz"]["score"] == 0.6667
    assert keyed["blitz"]["avg_opponent_rating"] == 1756.6667
    assert keyed["blitz"]["analyzed_games"] == 1
    assert keyed["blitz"]["blunders_per_game"] == 2.0
    assert keyed["rapid"]["score"] == 0.75
    assert keyed["bullet"]["score"] == 1.0
    assert payload["total"]["games"] == 6


@pytest.mark.parametrize("folded", [False, True])
def test_every_dimension_and_a_collection_give_one_blunder_rate(
    kinded: Library, folded: bool
) -> None:
    """Eight blunders in twelve moves is 66.7 per 100 wherever it is asked, scanned or folded."""
    session = kinded.session
    if folded:
        fold_every_summary(session)
        stats.reset_stats_cache()
    for dimension in (
        "blunders_by_kind",
        "performance_by_speed",
        "performance_by_hour",
        "rating_trend",
    ):
        total = stats.get_stats(session, dimension)["total"]
        assert total["blunders_per_100_moves"] == 66.6667, dimension
    phase = stats.get_stats(session, "blunders_by_phase")["total"]
    assert phase["blunder_rate"] == 0.6667
    assert stats.outcome_summary(session, GameFilters())["blunders_per_100_moves"] == 66.6667


def test_a_speed_of_short_games_is_not_cleaner_for_it(library: Library, engine_row: Engine) -> None:
    """One blunder a game each, in two of the owner's moves and in four."""
    session = library.session
    short, long = library["qg000001"], library["qg000006"]
    assert short.speed != long.speed
    blunder = {"classification": Classification.BLUNDER, "win_loss": 30.0}
    good = {"classification": Classification.GOOD, "win_loss": 1.0}
    analyse(session, short, [{"ply": 0, **blunder}, {"ply": 2, **good}], engine=engine_row)
    analyse(
        session,
        long,
        [{"ply": 0, **blunder}, *({"ply": ply, **good} for ply in (2, 4, 6))],
        engine=engine_row,
    )
    payload = stats.get_stats(session, "performance_by_speed")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    first, second = keyed[str(short.speed)], keyed[str(long.speed)]
    assert (first["blunders_per_game"], second["blunders_per_game"]) == (1.0, 1.0)
    assert (first["owner_moves"], first["blunders_per_100_moves"]) == (2, 50.0)
    assert (second["owner_moves"], second["blunders_per_100_moves"]) == (4, 25.0)
    # Over all the moves, not the mean of the two rates.
    assert payload["total"]["blunders_per_100_moves"] == 33.3333


def test_performance_by_hour_buckets_in_the_callers_timezone(library: Library) -> None:
    utc = stats.get_stats(library.session, "performance_by_hour")
    keyed = {bucket["key"]: bucket["games"] for bucket in utc["buckets"]}
    assert keyed == {"09": 1, "10": 1, "18": 2, "21": 1, "23": 1}
    assert [bucket["key"] for bucket in utc["buckets"]] == sorted(keyed)

    shifted = stats.get_stats(library.session, "performance_by_hour", tz_offset=2)
    moved = {bucket["key"]: bucket["games"] for bucket in shifted["buckets"]}
    assert moved == {"01": 1, "11": 1, "12": 1, "20": 2, "23": 1}
    assert shifted["tz_offset"] == 2.0


def test_time_trouble_loss(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "time_trouble_loss")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    # A move is bucketed by what the clock read when it was played — the `%clk` beside it,
    # the number the game screen's move table prints — so the owner's 4. Ba4 (0:05) and
    # 5. O-O (0:03) are the two under ten seconds, not only the move after them.
    assert keyed["<10s"]["moves"] == 2
    assert keyed["<10s"]["blunder"] == 2
    assert keyed["<10s"]["avg_win_loss"] == 36.0
    assert keyed[">=60s"]["moves"] == 3
    assert keyed[">=60s"]["blunder"] == 0
    # The long game carries no clock times at all, so its moves are honestly unknown.
    assert keyed["unknown"]["moves"] == 5
    assert payload["thresholds"] == [10.0, 30.0, 60.0]


def test_time_trouble_thresholds_are_the_callers(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "time_trouble_loss", thresholds=[150])
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert keyed["<150s"]["moves"] == 3
    assert keyed[">=150s"]["moves"] == 2


def test_rating_trend(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "rating_trend")
    keyed = {bucket["key"]: bucket for bucket in payload["buckets"]}
    assert [bucket["key"] for bucket in payload["buckets"]] == ["2026-01", "2026-02", "2026-03"]
    assert keyed["2026-01"]["games"] == 2
    assert keyed["2026-01"]["avg_rating"] == 1755.0
    assert keyed["2026-01"]["end_rating"] == 1760
    assert keyed["2026-01"]["owner_moves"] == 5
    assert keyed["2026-01"]["blunders"] == 2
    assert keyed["2026-01"]["blunders_per_100_moves"] == 40.0
    assert keyed["2026-02"]["avg_rating"] == 1700.0
    assert keyed["2026-03"]["blunders_per_100_moves"] == 40.0
    # Summing a rating across periods would be meaningless, so the total does not.
    assert "end_rating" not in payload["total"]


def test_rating_trend_takes_its_bucket_from_the_caller(analysed: Library) -> None:
    payload = stats.get_stats(analysed.session, "rating_trend", bucket="year")
    assert [bucket["key"] for bucket in payload["buckets"]] == ["2026"]
    with pytest.raises(ValueError, match="unknown bucket"):
        stats.get_stats(analysed.session, "rating_trend", bucket="fortnight")


def test_a_window_narrows_every_dimension(analysed: Library) -> None:
    payload = stats.get_stats(
        analysed.session,
        "performance_by_speed",
        since=datetime(2026, 3, 1, tzinfo=UTC),
    )
    assert payload["total"]["games"] == 2
    assert payload["since"] == "2026-03-01T00:00:00+00:00"


def test_the_dashboard_matches_every_dimension_but_reads_games_once(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = analysed.session
    fold_every_summary(session)
    stats.reset_stats_cache()
    assert stats._summaries_ready(session) is True

    game_reads = counting(monkeypatch, stats, "_game_rows")
    eval_reads = counting(monkeypatch, stats, "_eval_rows")
    dashboard = stats.get_dashboard(session, days=90)

    assert game_reads == [1]
    assert eval_reads == [0]
    scope = GameFilters(
        since=datetime.fromisoformat(dashboard["since"]),
        until=datetime.fromisoformat(dashboard["until"]),
    )
    expected = {
        # The page's trend is drawn as finely as its games allow, where the dimension asked
        # for on its own is monthly.
        dimension: stats.get_stats(
            session,
            dimension,
            filters=scope,
            **({"bucket": "week"} if dimension == "rating_trend" else {}),
        )
        for dimension in stats.DIMENSIONS
        # The page has no card for openings, so it does not pay for them.
        if dimension != stats.BY_OPENING
    }
    assert dashboard["dimensions"] == expected


def test_the_dashboard_answers_for_the_window_before(analysed: Library) -> None:
    session = analysed.session
    now = stats.get_dashboard(session, days=30)
    before = stats.get_dashboard(session, days=30, previous=True)

    # The two meet, and the anchor is the newest game for both.
    assert before["anchor"] == now["anchor"]
    assert before["until"] == now["since"]
    span = datetime.fromisoformat(now["until"]) - datetime.fromisoformat(now["since"])
    assert datetime.fromisoformat(before["until"]) - span == datetime.fromisoformat(
        before["since"]
    )
    scope = GameFilters(
        since=datetime.fromisoformat(before["since"]),
        until=datetime.fromisoformat(before["until"]),
    )
    assert before["dimensions"]["blunders_by_phase"] == stats.get_stats(
        session, "blunders_by_phase", filters=scope
    )
    with pytest.raises(ValueError, match="no window before"):
        stats.get_dashboard(session, previous=True)


@pytest.mark.parametrize(
    ("days", "period"),
    [(0, "week"), (183, "week"), (184, "month"), (1098, "month"), (1099, "year")],
)
def test_the_trend_is_drawn_as_finely_as_its_games_allow(days: int, period: str) -> None:
    first = datetime(2020, 1, 1, tzinfo=UTC)

    def played(at: datetime | None) -> stats.GameRow:
        return stats.GameRow(1, at, None, None, None, None, None, None)

    rows = [played(first), played(None), played(first + timedelta(days=days))]
    assert stats._trend_period(rows) == period
    assert stats._trend_period([played(None)]) == "week"


@pytest.mark.parametrize("folded", [False, True])
def test_the_winning_games_are_counted_and_how_many_of_them_were_won(
    library: Library, engine_row: Engine, folded: bool
) -> None:
    """Winning is the owner's own 75% or more, on their own move, whatever came of it."""
    session = library.session
    # The result, and the owner's best and the opponent's best win% in the game.
    played = [
        (True, 75.0, 40.0),
        (True, 99.0, 90.0),
        (False, 80.0, 99.0),
        (None, 90.0, 60.0),
        # Never winning: won on time, say. The opponent's 99 is not the owner's.
        (True, 74.9, 99.0),
    ]
    games = sorted(library.all, key=lambda game: game.id)
    for game, (won, mine, theirs) in zip(games, played, strict=False):
        white = game.owner_color == Color.WHITE
        game.result = (
            Result.DRAW
            if won is None
            else Result.WHITE_WIN
            if won == white
            else Result.BLACK_WIN
        )
        own = 0 if white else 1
        evals = [
            {"ply": own, "win_before": 50.0},
            {"ply": own + 2, "win_before": mine},
            {"ply": 1 - own, "win_before": theirs},
        ]
        analyse(session, game, evals, engine=engine_row)
    session.commit()
    if folded:
        fold_every_summary(session)
    stats.reset_stats_cache()
    stats.reset_summaries_ready()
    assert stats._summaries_ready(session) is folded

    for dimension in ("performance_by_speed", "performance_by_hour", "rating_trend"):
        total = stats.get_stats(session, dimension)["total"]
        assert (total["winning_games"], total["winning_games_won"]) == (4, 2), dimension
        assert total["winning_games_won_rate"] == 0.5
    # The sixth game was never analysed, so nothing is known about it.
    nothing = stats.get_stats(
        session, "performance_by_speed", since=games[5].played_at, until=games[5].played_at
    )["total"]
    assert nothing.get("winning_games", 0) == 0
    assert nothing.get("winning_games_won_rate") is None


def test_a_game_with_no_side_of_the_owners_keeps_no_best_win(
    library: Library, engine_row: Engine
) -> None:
    game = library["qg000001"]
    game.owner_color = None
    analyse(library.session, game, [{"ply": 1, "win_before": 99.0}], engine=engine_row)
    stats.refresh_game_stats(library.session, game)
    assert game.stat_summary is not None
    assert game.stat_best_win is None


@pytest.mark.parametrize("folded", [False, True])
def test_an_undated_game_counts_on_all_time_but_in_no_day_window(
    analysed: Library, folded: bool
) -> None:
    """A PGN with `Date "????.??.??"` is still a game: all time counts it everywhere."""
    session = analysed.session
    undated = analysed["qg000001"]  # blitz, analysed, owner blunders on plies 6 and 8
    undated.played_at = None
    club = collections_service.create_collection(session, name="OTB", game_ids=[undated.id])
    session.commit()
    if folded:
        fold_every_summary(session)
    stats.reset_stats_cache()

    dashboard = stats.get_dashboard(session)
    assert dashboard["since"] is None and dashboard["until"] is None
    for dimension in ("performance_by_speed", "blunders_by_phase", "blunders_by_piece"):
        assert dashboard["dimensions"][dimension] == stats.get_stats(session, dimension)
    speed = dashboard["dimensions"]["performance_by_speed"]
    assert speed["total"]["games"] == len(games_service.search_games(session, GameFilters()))
    assert dashboard["dimensions"]["blunders_by_phase"]["total"]["blunder"] == 2 + 2

    scoped = GameFilters(collection=club.id)
    in_club = stats.get_dashboard(session, filters=scoped)["dimensions"]
    summary = stats.collection_outcome_summaries(session, [club.id])[club.id]
    assert in_club["performance_by_speed"]["total"]["games"] == summary["games"] == 1
    assert in_club["blunders_by_phase"]["total"]["blunder"] == 2

    # A game with no date is in no stretch of days, however long.
    windowed = stats.get_dashboard(session, days=3650)
    assert windowed["until"] == windowed["anchor"]
    assert windowed["dimensions"]["performance_by_speed"]["total"]["games"] == 5
    assert windowed["dimensions"]["blunders_by_phase"]["total"]["blunder"] == 2


def test_filters_narrow_a_dimension(analysed: Library) -> None:
    payload = stats.get_stats(
        analysed.session, "blunders_by_phase", filters=GameFilters(speeds=(Speed.RAPID,))
    )
    assert payload["total"]["moves"] == 5
    assert payload["total"]["blunder"] == 2


def test_compare_periods_reports_the_movement(analysed: Library) -> None:
    payload = stats.compare_periods(
        analysed.session,
        "performance_by_speed",
        (datetime(2026, 1, 1, tzinfo=UTC), datetime(2026, 2, 1, tzinfo=UTC)),
        (datetime(2026, 3, 1, tzinfo=UTC), datetime(2026, 4, 1, tzinfo=UTC)),
    )
    assert payload["then"]["total"]["games"] == 2
    assert payload["now"]["total"]["games"] == 2
    blitz = next(bucket for bucket in payload["delta"]["buckets"] if bucket["key"] == "blitz")
    # Two blitz games in January (one win, one loss), one in March (a win).
    assert blitz["games"] == -1
    assert blitz["score"] == 0.5
    rapid = next(bucket for bucket in payload["delta"]["buckets"] if bucket["key"] == "rapid")
    assert rapid["games"] == 1


def test_unknown_and_planned_dimensions_say_so(library: Library) -> None:
    with pytest.raises(stats.UnknownDimensionError, match="unknown stats dimension"):
        stats.get_stats(library.session, "blunders_by_vibe")
    with pytest.raises(stats.UnknownDimensionError, match="not implemented yet"):
        stats.get_stats(library.session, "blunders_by_motif")


def test_worst_recent_moments_rank_by_win_percentage_given_away(analysed: Library) -> None:
    moments = stats.get_worst_recent_moments(analysed.session, amount=3)
    # Two games hold the owner's blunders, so three were asked for and two came back: the
    # 35 is in the same game as the 55 and is not a second thing to work on.
    assert [moment["win_loss"] for moment in moments] == [55.0, 42.0]
    assert len({moment["game"]["id"] for moment in moments}) == 2
    worst = moments[0]
    assert worst["san"] == "Qb3"
    assert worst["piece"] == "queen"
    assert worst["phase"] == "middlegame"
    assert worst["game"]["source_id"] == "qg000006"
    assert worst["fen"].endswith(" w - -")
    # The better move arrives as UCI and is rendered in the notation a human reads.
    assert worst["best_move_uci"] == "g1h2"
    assert worst["best_move_san"] == "Kh2"
    # The opponent's 50-point blunders are not the owner's training material.
    assert all(moment["game"]["source_id"] != "qg000003" for moment in moments)


def test_worst_recent_moments_over_a_day_window(analysed: Library) -> None:
    assert stats.get_worst_recent_moments(analysed.session, days=100000, amount=1)
    narrowed = stats.get_worst_recent_moments(
        analysed.session,
        amount=5,
        filters=GameFilters(since=datetime(2026, 3, 1, tzinfo=UTC)),
    )
    assert {moment["game"]["source_id"] for moment in narrowed} == {"qg000006"}


def test_stats_read_the_newest_full_run(library: Library, engine_row: Engine) -> None:
    session = library.session
    game = library["qg000001"]
    analyse(
        session,
        game,
        [{"ply": 0, "classification": Classification.BLUNDER, "win_loss": 90.0}],
        engine=engine_row,
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
    )
    analyse(
        session,
        game,
        [{"ply": 0, "classification": Classification.GOOD, "win_loss": 1.0}],
        engine=engine_row,
        created_at=datetime(2026, 6, 1, tzinfo=UTC),
    )
    payload = stats.get_stats(session, "blunders_by_phase")
    assert payload["total"]["moves"] == 1
    assert payload["total"]["blunder"] == 0


def test_stats_ignore_partial_and_maia_runs(library: Library, engine_row: Engine) -> None:
    session = library.session
    game = library["qg000001"]
    maia = Engine(name="maia-1900", kind=EngineKind.MAIA, path="/nonexistent/maia")
    session.add(maia)
    session.commit()
    analyse(
        session,
        game,
        [{"ply": 0, "classification": Classification.BLUNDER, "win_loss": 80.0}],
        engine=engine_row,
        priority=10,
        ply_start=0,
        ply_end=2,
    )
    analyse(
        session,
        game,
        [{"ply": 2, "classification": Classification.BLUNDER, "win_loss": 70.0}],
        engine=maia,
    )
    payload = stats.get_stats(session, "blunders_by_phase")
    assert payload["total"]["moves"] == 0


def test_get_player_profile_is_reachable_from_stats(library: Library) -> None:
    assert stats.get_player_profile(library.session)["volume"]["games"] == 6


# --------------------------------------------------------------------- stats cache


def counting(monkeypatch: pytest.MonkeyPatch, module: Any, name: str) -> list[int]:
    """Count the calls into the library a dimension makes, without changing its answer."""
    original = getattr(module, name)
    calls = [0]

    def counted(*args: Any, **kwargs: Any) -> Any:
        calls[0] += 1
        return original(*args, **kwargs)

    monkeypatch.setattr(module, name, counted)
    return calls


def test_a_repeated_dimension_is_not_recomputed(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The refetch storm: the same question twice in a row is one scan of the library."""
    calls = counting(monkeypatch, stats, "_eval_rows")
    first = stats.get_stats(analysed.session, "blunders_by_phase")
    second = stats.get_stats(analysed.session, "blunders_by_phase")
    assert calls == [1]
    assert second is first
    assert first["total"]["blunder"] == 4


def test_a_cached_payload_is_recomputed_once_it_expires(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    moment = [1000.0]
    monkeypatch.setattr(stats, "_clock", lambda: moment[0])
    calls = counting(monkeypatch, stats, "_eval_rows")

    stats.get_stats(analysed.session, "blunders_by_phase")
    moment[0] += stats.STATS_CACHE_TTL_SECONDS / 2
    stats.get_stats(analysed.session, "blunders_by_phase")
    assert calls == [1]

    moment[0] += stats.STATS_CACHE_TTL_SECONDS
    stats.get_stats(analysed.session, "blunders_by_phase")
    assert calls == [2]


def test_resetting_the_cache_asks_the_library_again(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = counting(monkeypatch, stats, "_eval_rows")
    stats.get_stats(analysed.session, "blunders_by_phase")
    stats.reset_stats_cache()
    stats.get_stats(analysed.session, "blunders_by_phase")
    assert calls == [2]


def test_different_filters_are_different_entries(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = counting(monkeypatch, stats, "_eval_rows")
    everything = stats.get_stats(analysed.session, "blunders_by_phase")
    rapid = stats.get_stats(
        analysed.session, "blunders_by_phase", filters=GameFilters(speeds=(Speed.RAPID,))
    )
    assert calls == [2]
    assert rapid["total"]["moves"] < everything["total"]["moves"]
    # And each is still served from its own entry afterwards.
    assert stats.get_stats(analysed.session, "blunders_by_phase") is everything
    assert calls == [2]


def test_the_options_are_part_of_the_key(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Two calls that differ only in an option are two answers, not one served twice."""
    games = counting(monkeypatch, stats, "_game_rows")
    assert stats.get_stats(analysed.session, "performance_by_hour")["tz_offset"] == 0.0
    assert stats.get_stats(analysed.session, "performance_by_hour", tz_offset=2)["tz_offset"] == 2.0
    assert games == [2]

    # An option that is a list is still a key: `thresholds` cannot go into one as it is.
    evals = counting(monkeypatch, stats, "_eval_rows")
    narrow = stats.get_stats(analysed.session, "time_trouble_loss", thresholds=[150])
    assert stats.get_stats(analysed.session, "time_trouble_loss", thresholds=[150]) is narrow
    assert stats.get_stats(analysed.session, "time_trouble_loss")["thresholds"] != [150.0]
    assert evals == [2]


def test_the_cache_is_capped_and_drops_the_oldest(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Unbounded filter sets cannot grow it: one more entry pushes the first one out."""
    calls = counting(monkeypatch, stats, "_eval_rows")
    cap = stats.STATS_CACHE_MAX_ENTRIES
    oldest = GameFilters(opponent="opponent-0")
    for index in range(cap + 1):
        stats.get_stats(
            analysed.session,
            "blunders_by_phase",
            filters=GameFilters(opponent=f"opponent-{index}"),
        )
    assert calls == [cap + 1]

    # The newest is still there.
    stats.get_stats(
        analysed.session, "blunders_by_phase", filters=GameFilters(opponent=f"opponent-{cap}")
    )
    assert calls == [cap + 1]
    # The first one asked for is not: it was dropped to make room.
    stats.get_stats(analysed.session, "blunders_by_phase", filters=oldest)
    assert calls == [cap + 2]


def test_the_moments_are_cached_and_keyed_by_what_was_asked_for(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = counting(monkeypatch, stats, "_eval_rows")
    moments = stats.get_worst_recent_moments(analysed.session, amount=3)
    assert stats.get_worst_recent_moments(analysed.session, amount=3) is moments
    assert calls == [1]
    assert len(stats.get_worst_recent_moments(analysed.session, amount=1)) == 1
    assert calls == [2]


def test_the_profile_is_cached(analysed: Library, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = counting(monkeypatch, games_service, "get_player_profile")
    profile = stats.get_player_profile(analysed.session)
    assert stats.get_player_profile(analysed.session) is profile
    assert calls == [1]
    assert profile["volume"]["games"] == 6


def test_a_dimension_that_raises_is_never_cached(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An error is not an answer: it is raised again, and it stands in for nothing."""
    calls = counting(monkeypatch, stats, "_game_rows")
    for _ in range(2):
        with pytest.raises(ValueError, match="unknown bucket"):
            stats.get_stats(analysed.session, "rating_trend", bucket="fortnight")
    assert stats.get_stats(analysed.session, "rating_trend", bucket="year")["buckets"]
    assert calls == [1]


# ------------------------------------------------------- stats cache, under concurrency
#
# These three drive `_cached` directly rather than a dimension. The rule being proved is
# what happens to callers that arrive *during* a scan, which needs a compute that blocks
# until the test says so — and a real dimension would be blocking with the library's one
# Session half-read on another thread, which proves nothing about the cache and plenty
# about SQLAlchemy. The dimensions' route into `_cached` is covered above.

# The compute a caller must never reach, because it is being served from the cache.
def never() -> Any:
    raise AssertionError("the library was scanned again")


def test_a_stale_payload_is_served_while_one_caller_recomputes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Expiry means "start a refresh", not "everyone scan": the meltdown, in one test."""
    moment = [1000.0]
    monkeypatch.setattr(stats, "_clock", lambda: moment[0])
    key = stats._cache_key("stale")
    assert stats._cached(key, lambda: "first") == "first"
    moment[0] += stats.STATS_CACHE_TTL_SECONDS + 1

    started, released = threading.Event(), threading.Event()

    def slow() -> Any:
        started.set()
        assert released.wait(10)
        return "second"

    refreshed: list[Any] = []
    thread = threading.Thread(target=lambda: refreshed.append(stats._cached(key, slow)))
    thread.start()
    assert started.wait(10)

    # Arriving mid-scan: the payload being replaced, at once, off no connection at all.
    assert stats._cached(key, never) == "first"

    released.set()
    thread.join(10)
    assert refreshed == ["second"]
    # And the refresh is what everyone gets from here.
    assert stats._cached(key, never) == "second"


def test_concurrent_misses_on_one_key_are_one_scan() -> None:
    """A key nobody has computed has nothing to serve stale, so the waiters queue — but on
    the one computation, not on a scan each."""
    key = stats._cache_key("miss")
    calls = [0]
    # All five are through before any of them is, so the four that are not the computer are
    # provably inside `_cached` while the computer sits in `slow`.
    at_the_door = threading.Barrier(5)
    inside, released = threading.Event(), threading.Event()

    def slow() -> Any:
        calls[0] += 1
        inside.set()
        assert released.wait(10)
        return "only"

    answers: list[Any] = []
    guard = threading.Lock()

    def call() -> None:
        at_the_door.wait(10)
        answer = stats._cached(key, slow)
        with guard:
            answers.append(answer)

    threads = [threading.Thread(target=call) for _ in range(5)]
    for thread in threads:
        thread.start()
    assert inside.wait(10)
    released.set()
    for thread in threads:
        thread.join(10)

    assert calls == [1]
    assert answers == ["only"] * 5


def test_a_refresh_that_raises_leaves_the_stale_payload_standing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The one caller that ran the scan wears the error; nobody else sees it."""
    moment = [1000.0]
    monkeypatch.setattr(stats, "_clock", lambda: moment[0])
    key = stats._cache_key("failing-refresh")
    assert stats._cached(key, lambda: "first") == "first"
    moment[0] += stats.STATS_CACHE_TTL_SECONDS + 1

    started, released = threading.Event(), threading.Event()

    def boom() -> Any:
        started.set()
        assert released.wait(10)
        raise RuntimeError("the scan failed")

    raised: list[RuntimeError] = []

    def refresh() -> None:
        try:
            stats._cached(key, boom)
        except RuntimeError as error:
            raised.append(error)

    thread = threading.Thread(target=refresh)
    thread.start()
    assert started.wait(10)
    assert stats._cached(key, never) == "first"

    released.set()
    thread.join(10)
    assert [str(error) for error in raised] == ["the scan failed"]
    # The entry it could not replace is untouched, and the slot is free to try again.
    assert stats._CACHE[key][1] == "first"
    assert stats._cached(key, lambda: "second") == "second"


# ------------------------------------------------------ stats, off the stored folds
#
# Every dimension has two ways to the same answer: hydrate every analysed ply of every
# game, or add up what each game folded once when its run finished. The first test here is
# the one that matters — the two are asked the same questions and have to give the same
# payload, byte for byte, or a deployment's numbers would move on the day its backfill
# finished.


def fold_every_summary(session: Session) -> int:
    """Run the backfill to the end the way the server's own boot task does, and in chunks
    small enough that finishing takes several of them."""
    folded = 0
    while done := stats.rebuild_stat_summaries(session, limit=2):
        folded += done
    return folded


def every_aggregation(session: Session, **narrowing: Any) -> dict[str, Any]:
    """Every dimension and the worst-moments ranking, over the same narrowing."""
    payloads: dict[str, Any] = {
        dimension: stats.get_stats(session, dimension, **narrowing)
        for dimension in stats.DIMENSIONS
    }
    payloads["worst_moments"] = stats.get_worst_recent_moments(session, amount=5, **narrowing)
    for kind in ErrorKind:
        payloads[f"worst_{kind}"] = stats.get_worst_recent_moments(
            session, amount=5, kind=kind, **narrowing
        )
    return payloads


def test_the_folded_and_the_scanned_answers_are_the_same_payload(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = analysed.session
    assert stats._summaries_ready(session) is False
    narrowings = {
        "everything": {},
        "rapid": {"filters": GameFilters(speeds=(Speed.RAPID,))},
        "since march": {"filters": GameFilters(since=datetime(2026, 3, 1, tzinfo=UTC))},
    }
    scanned = {name: every_aggregation(session, **kwargs) for name, kwargs in narrowings.items()}

    assert fold_every_summary(session) == 3
    # Which also clears the memo of the library having been unfolded when it was asked.
    stats.reset_stats_cache()
    assert stats._summaries_ready(session) is True

    # Counted rather than assumed: an answer that agreed by quietly taking the scan again
    # would prove nothing about the folds at all.
    scans = [
        counting(monkeypatch, stats, name)
        for name in ("_eval_rows", "_blunder_counts", "_owner_move_counts")
    ]
    folded = {name: every_aggregation(session, **kwargs) for name, kwargs in narrowings.items()}
    assert scans == [[0], [0], [0]]
    assert folded == scanned
    # And the questions were not all answered with nothing.
    assert scanned["everything"]["blunders_by_phase"]["total"]["blunder"] == 4
    assert scanned["rapid"]["blunders_by_phase"]["total"]["moves"] == 5


def test_the_kinds_are_the_same_folded_and_scanned(
    kinded: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = kinded.session
    scanned = every_aggregation(session)
    dashboard = stats.get_dashboard(session)
    assert dashboard["dimensions"]["blunders_by_kind"] == scanned["blunders_by_kind"]
    weekly = stats.get_stats(session, "rating_trend", bucket="week")
    assert dashboard["dimensions"]["rating_trend"] == weekly

    assert fold_every_summary(session) == 2
    stats.reset_stats_cache()
    scans = counting(monkeypatch, stats, "_eval_rows")
    lookups = counting(monkeypatch, stats, "_kinds_of")
    assert every_aggregation(session) == scanned
    assert stats.get_dashboard(session) == dashboard
    assert (scans, lookups) == ([0], [0])
    assert [bucket["key"] for bucket in scanned["blunders_by_kind"]["buckets"]] == [
        *ErrorKind,
        "unknown",
    ]
    game = session.get(Game, kinded["qg000001"].id)
    assert game is not None
    assert (game.stat_blunders, game.stat_hung) == (3, 2)


# The dashboard's card, the argument that names one of its rows, and that row's key.
ROWS_OF = {
    "kind": "blunders_by_kind",
    "phase": "blunders_by_phase",
    "piece": "blunders_by_piece",
    "clock": "time_trouble_loss",
}


def listed(session: Session, **asked: Any) -> list[tuple[int, int]]:
    found = stats.list_blunders(session, **asked)
    return [(row["game"]["id"], row["ply"]) for row in found["blunders"]]


@pytest.mark.parametrize("folded", [False, True])
@pytest.mark.parametrize("days", [None, 30])
def test_a_row_of_the_stats_page_lists_as_many_blunders_as_it_counts(
    kinded: Library, monkeypatch: pytest.MonkeyPatch, folded: bool, days: int | None
) -> None:
    session = kinded.session
    game = kinded["qg000001"]
    # Clocks in three bands, so that card has rows to click too.
    game.clocks = [90.0, 90.0, 90.0, 90.0, 45.0, 90.0, 5.0, 90.0, 20.0]
    session.commit()
    if folded:
        fold_every_summary(session)
    stats.reset_stats_cache()

    scans = counting(monkeypatch, stats, "_eval_rows")
    lookups = counting(monkeypatch, stats, "_kinds_of")
    for filters in (GameFilters(), GameFilters(color=Color.WHITE, speeds=(Speed.RAPID,))):
        dimensions = stats.get_dashboard(session, days=days, filters=filters)["dimensions"]
        asked = {"days": days, "filters": filters}
        for name, dimension in ROWS_OF.items():
            for bucket in dimensions[dimension]["buckets"]:
                found = stats.list_blunders(session, **asked, **{name: bucket["key"]})
                assert found["total"] == len(found["blunders"]) == bucket["blunder"]
        everything = stats.list_blunders(session, **asked)
        assert everything["total"] == dimensions["blunders_by_phase"]["total"]["blunder"]
    if folded:
        assert (scans, lookups) == ([0], [0])


@pytest.mark.parametrize("folded", [False, True])
def test_the_list_of_blunders_is_ordered_paged_and_narrowed(
    kinded: Library, folded: bool
) -> None:
    session = kinded.session
    if folded:
        fold_every_summary(session)
        stats.reset_stats_cache()
    short, long = kinded["qg000001"], kinded["qg000006"]
    assert short.played_at is not None and long.played_at is not None

    worst = [
        (short.id, 6), (long.id, 18), (long.id, 20), (long.id, 22),
        (short.id, 4), (short.id, 8), (long.id, 24), (long.id, 26),
    ]
    assert listed(session) == worst
    assert listed(session, limit=3, offset=2) == worst[2:5]
    assert listed(session, offset=50) == []
    assert stats.list_blunders(session, limit=3, offset=50)["total"] == 8

    # Newest game first, and a game's own moves in the order they were played.
    games = sorted((short, long), key=lambda game: game.played_at, reverse=True)
    by_game = [(game.id, ply) for game in games for id_, ply in sorted(worst) if id_ == game.id]
    assert listed(session, sort="newest") == by_game

    hung = stats.list_blunders(session, kind="hung")["blunders"]
    assert [(row["ply"], row["kind"]) for row in hung] == [(6, "hung"), (24, "hung")]
    assert listed(session, kind="hung", piece=hung[0]["piece"], phase="endgame") == []


def test_a_game_with_more_blunders_than_its_fold_keeps_is_listed_whole(
    kinded: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = kinded.session
    whole = {sort: listed(session, sort=sort) for sort in stats.BLUNDER_SORTS}
    tactics = listed(session, kind="tactic")
    monkeypatch.setattr(stats, "STAT_SUMMARY_WORST_MOMENTS", 2)
    fold_every_summary(session)
    stats.reset_stats_cache()
    assert {sort: listed(session, sort=sort) for sort in stats.BLUNDER_SORTS} == whole
    assert listed(session, kind="tactic") == tactics


def test_a_list_of_something_there_is_no_row_for_is_refused(kinded: Library) -> None:
    for wrong in ({"kind": "blunder"}, {"phase": "late"}, {"clock": "<5s"}, {"sort": "best"}):
        with pytest.raises(ValueError, match="known: "):
            stats.list_blunders(kinded.session, **wrong)


@pytest.mark.parametrize("folded", [False, True])
def test_the_worst_of_one_kind_is_found_behind_worse_moves_of_another(
    kinded: Library, monkeypatch: pytest.MonkeyPatch, folded: bool
) -> None:
    """The long game's hung piece ranks fourth in it. With room for two worst moments its
    fold has trimmed that one from the list, and still knows it as the worst hung one."""
    session = kinded.session
    monkeypatch.setattr(stats, "STAT_SUMMARY_WORST_MOMENTS", 2)
    monkeypatch.setattr(stats, "WORST_MOMENT_GAME_MARGIN", 0)
    if folded:
        fold_every_summary(session)
        stats.reset_stats_cache()
        assert stats._summaries_ready(session) is True

    def ranked(**asked: Any) -> list[tuple[int, int, str | None]]:
        moments = stats.get_worst_recent_moments(session, **asked)
        return [(moment["game"]["id"], moment["ply"], moment["kind"]) for moment in moments]

    short, long = kinded["qg000001"].id, kinded["qg000006"].id
    assert ranked(amount=2) == [(short, 6, "hung"), (long, 18, "tactic")]
    assert ranked(amount=2, kind="hung") == [(short, 6, "hung"), (long, 24, "hung")]
    assert ranked(amount=1, kind="hung") == [(short, 6, "hung")]
    assert ranked(amount=5, kind=ErrorKind.TACTIC) == [(long, 18, "tactic"), (short, 4, "tactic")]
    assert ranked(amount=5, kind="missed") == [(long, 26, "missed")]
    # Only a mistake was positional, and the ranking is of blunders.
    assert ranked(amount=5, kind="positional") == []


def test_a_kind_there_is_no_such_thing_as_is_refused(kinded: Library) -> None:
    with pytest.raises(ValueError, match="known kinds: hung, tactic, missed, positional"):
        stats.get_worst_recent_moments(kinded.session, kind="unknown")


def test_a_game_folds_its_own_counts_onto_its_row(analysed: Library) -> None:
    session = analysed.session
    fold_every_summary(session)

    game = session.get(Game, analysed["qg000006"].id)
    assert game is not None
    assert game.stat_owner_moves == 5
    assert game.stat_blunders == 2
    assert game.stat_worst_win_loss == 55.0
    assert game.stat_summary is not None
    assert game.stat_summary["phases"]["middlegame"]["blunder"] == 2
    assert game.stat_summary["pieces"]["queen"]["moves"] == 1

    # A game nothing has analysed folds to nothing at all, and is left out of every
    # aggregation exactly as it is left out of the scan.
    untouched = session.get(Game, analysed["qg000002"].id)
    assert untouched is not None
    assert untouched.stat_summary is None
    assert untouched.stat_owner_moves is None
    assert untouched.stat_worst_win_loss is None


def test_a_cleared_fold_is_missing_and_not_a_fold_of_nothing(analysed: Library) -> None:
    """Clearing a fold is how the rest of the app asks for a new one (`accounts` does, when
    it learns whose side was whose). Stored as JSON's `null` it was a value to SQL: the
    sweep never saw it as missing, and every dimension read it as a fold."""
    session = analysed.session
    fold_every_summary(session)
    folded = stats.get_dashboard(session)

    session.execute(
        update(Game).where(Game.id == analysed["qg000006"].id).values({Game.stat_summary: None})
    )
    session.commit()
    stats.reset_stats_cache()

    assert stats._summaries_ready(session) is False
    assert stats.get_dashboard(session) == folded
    assert fold_every_summary(session) == 1
    stats.reset_stats_cache()
    assert stats._summaries_ready(session) is True
    assert stats.get_dashboard(session) == folded


@contextmanager
def counting_statements(session: Session) -> Iterator[list[str]]:
    """Every SQL statement the session's engine runs while the block is open."""
    statements: list[str] = []
    engine = session.get_bind()

    @event.listens_for(engine, "before_cursor_execute")
    def _record(conn, cursor, statement, parameters, context, executemany) -> None:  # type: ignore[no-untyped-def]
        statements.append(statement)

    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", _record)


def test_a_listing_never_reads_a_fold_and_the_ranking_reads_them_in_one_query(
    analysed: Library,
) -> None:
    """`stat_summary` is kilobytes of JSON per game that only the stats service reads.

    So it is deferred, and a page of games — which parses each row it does load — never
    fetches it at all. The one reader that hydrates games to read it asks for it on its own
    query, which is the half that matters: deferring a column a loop touches would trade
    one wide query for one narrow query per row.
    """
    session = analysed.session
    fold_every_summary(session)
    stats.reset_stats_cache()
    assert stats._summaries_ready(session) is True
    session.expunge_all()

    with counting_statements(session) as listing:
        listed = games_service.search_games(session, GameFilters(), limit=50)
    assert len(listed) == 6
    assert [statement for statement in listing if "stat_summary" in statement] == []
    assert all("stat_summary" in inspect(game).unloaded for game in listed)

    session.expunge_all()
    with counting_statements(session) as ranking:
        moments = stats.get_worst_recent_moments(session, amount=3)
    assert [moment["win_loss"] for moment in moments] == [55.0, 42.0]
    assert len([statement for statement in ranking if "stat_summary" in statement]) == 1


def test_a_question_the_folds_cannot_answer_still_scans(
    analysed: Library, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A summary carries the default clock bands and the owner's blunders. Anything else is
    a question about the evals, and is asked of them however folded the library is."""
    session = analysed.session
    fold_every_summary(session)
    stats.reset_stats_cache()
    assert stats._summaries_ready(session) is True
    calls = counting(monkeypatch, stats, "_eval_rows")

    stats.get_stats(session, "time_trouble_loss")
    stats.get_worst_recent_moments(session, amount=3)
    assert calls == [0]

    custom = stats.get_stats(session, "time_trouble_loss", thresholds=[150])
    mistakes = stats.get_worst_recent_moments(
        session, amount=3, classifications=(Classification.MISTAKE,)
    )
    assert calls == [2]
    assert {bucket["key"] for bucket in custom["buckets"]} == {"<150s", ">=150s", "unknown"}
    assert [moment["classification"] for moment in mistakes] == ["mistake", "mistake"]


def test_moments_that_gave_away_exactly_as_much_rank_the_same_way_either_side(
    library: Library, engine_row: Engine
) -> None:
    """Ties are the common case, not the exotic one: every blunder into a forced mate gives
    away the same 99.88. Which of them the ranking shows has to be the same answer however
    it was reached, and the same answer on the next refresh.

    It is also the shape the one-per-game rule exists for — a mate missed twice in a row is
    one lesson — so four were asked for and the three games hold three.
    """
    session = library.session
    for source_id in ("qg000001", "qg000004", "qg000006"):
        analyse(
            session,
            library[source_id],
            [
                {"ply": 0, "classification": Classification.BLUNDER, "win_loss": 99.88},
                {"ply": 2, "classification": Classification.BLUNDER, "win_loss": 99.88},
            ],
            engine=engine_row,
        )
    scanned = stats.get_worst_recent_moments(session, amount=4)

    fold_every_summary(session)
    stats.reset_stats_cache()

    folded = stats.get_worst_recent_moments(session, amount=4)
    assert [(moment["game"]["id"], moment["ply"]) for moment in folded] == [
        (moment["game"]["id"], moment["ply"]) for moment in scanned
    ]
    # One per game, the earliest ply of the tie, oldest game first — rather than whatever
    # the scan reached first.
    assert [moment["ply"] for moment in folded] == [0, 0, 0]
    assert len({moment["game"]["id"] for moment in folded}) == 3


def test_a_game_offers_its_worst_moment_and_no_other_however_it_is_read(
    library: Library, engine_row: Engine
) -> None:
    """A game that fell apart is one thing to work on, not four.

    The scan and the folds have to agree about that, since which of them answers depends on
    whether the library happens to be folded yet — see `_worst_moments_from_summaries`.
    """
    session = library.session
    analyse(
        session,
        library["qg000001"],
        [
            {"ply": 0, "classification": Classification.BLUNDER, "win_loss": 90.0},
            {"ply": 2, "classification": Classification.BLUNDER, "win_loss": 88.0},
            {"ply": 4, "classification": Classification.BLUNDER, "win_loss": 40.0},
        ],
        engine=engine_row,
    )
    analyse(
        session,
        library["qg000004"],
        [{"ply": 0, "classification": Classification.BLUNDER, "win_loss": 60.0}],
        engine=engine_row,
    )
    scanned = stats.get_worst_recent_moments(session, amount=5)
    assert [(moment["ply"], moment["win_loss"]) for moment in scanned] == [(0, 90.0), (0, 60.0)]

    fold_every_summary(session)
    stats.reset_stats_cache()
    folded = stats.get_worst_recent_moments(session, amount=5)
    assert [(moment["game"]["id"], moment["ply"]) for moment in folded] == [
        (moment["game"]["id"], moment["ply"]) for moment in scanned
    ]


def test_a_maia_fill_never_becomes_the_run_a_game_is_read_from(
    analysed: Library, engine_row: Engine
) -> None:
    """A fill pass is queued under the analysis role's Stockfish row, so its engine says
    nothing about what it stored: rows with a policy and no evaluation. Let one be the
    game's primary run and adding a Maia level to an analysed game would refold it off
    those rows, and a game with two blunders would quietly become a game with none."""
    session = analysed.session
    fold_every_summary(session)
    stats.reset_stats_cache()
    game = session.get(Game, analysed["qg000006"].id)
    assert game is not None
    searched = stats.primary_run_id(session, game.id)
    before = stats.get_stats(session, "blunders_by_phase")

    analyse(
        session,
        game,
        [{"ply": ply, "maia_policy": {"1700": {"g1h2": 0.42}}} for ply in (20, 24, 26, 28, 30)],
        engine=engine_row,
        maia_only=True,
    )
    # What `analysis._refresh_game_rollups` does inside the commit that finishes the fill.
    stats.refresh_game_stats(session, game)
    session.commit()
    stats.reset_stats_cache()

    assert stats.primary_run_id(session, game.id) == searched
    assert game.stat_owner_moves == 5
    assert game.stat_blunders == 2
    assert game.stat_worst_win_loss == 55.0
    assert game.stat_summary is not None
    assert game.stat_summary["run_id"] == searched
    assert game.stat_summary["evaluated"] == 5
    assert stats.get_stats(session, "blunders_by_phase") == before


def test_a_summary_folded_off_a_fill_pass_is_swept_up_and_refolded(
    analysed: Library, engine_row: Engine
) -> None:
    """A library folded while a fill pass could be primary heals itself, without a script:
    the summary names a run that is no longer the game's, which is the one thing
    `_stale_summary_ids` looks for, so the backfill the server idles on refolds it."""
    session = analysed.session
    fold_every_summary(session)
    game = session.get(Game, analysed["qg000006"].id)
    assert game is not None
    fill = analyse(
        session,
        game,
        [{"ply": ply, "maia_policy": {"1700": {"g1h2": 0.42}}} for ply in (20, 24, 26, 28, 30)],
        engine=engine_row,
        maia_only=True,
    )
    # The state the old subquery left behind: a summary folded off the fill's policy rows.
    game.stat_summary = stats._summarise(game, fill.id, [], {})
    game.stat_owner_moves = 0
    game.stat_blunders = 0
    game.stat_worst_win_loss = None
    session.commit()
    stats.reset_stats_cache()

    assert stats._summaries_ready(session) is False
    assert stats.rebuild_stat_summaries(session) == 1
    refolded = session.get(Game, analysed["qg000006"].id)
    assert refolded is not None
    assert refolded.stat_summary is not None
    assert refolded.stat_summary["run_id"] == stats.primary_run_id(session, refolded.id)
    assert refolded.stat_owner_moves == 5
    assert refolded.stat_blunders == 2
    assert refolded.stat_worst_win_loss == 55.0


def test_the_backfill_folds_one_chunk_at_a_time_and_says_when_it_is_done(
    analysed: Library,
) -> None:
    """Resumable rather than one long transaction: three analysed games, two at a time."""
    session = analysed.session
    assert stats.rebuild_stat_summaries(session, limit=2) == 2
    assert stats.rebuild_stat_summaries(session, limit=2) == 1
    assert stats.rebuild_stat_summaries(session, limit=2) == 0


# --------------------------------------------------------------------------- notes


def test_a_standalone_note_is_timestamped(session: Session) -> None:
    note = notes.save_note(session, "  work on rook endings  ", ["plan", "endgame"])
    assert note.text == "work on rook endings"
    assert note.tags == ["plan", "endgame"]
    assert note.game_id is None and note.position_id is None
    assert note.created_at.tzinfo is not None
    assert note.updated_at is not None


def test_an_empty_note_is_rejected(session: Session) -> None:
    with pytest.raises(ValueError, match="a note needs text"):
        notes.save_note(session, "   ")


def test_a_note_on_a_fen_creates_the_position_if_it_is_new(session: Session) -> None:
    note = notes.save_note(session, "always mishandle this", fen=ENDGAME_FEN)
    assert note.position_id is not None
    stored = session.get(Position, note.position_id)
    assert stored is not None
    assert stored.fen == "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - -"


def test_a_note_on_a_game(library: Library) -> None:
    note = notes.save_note(
        library.session, "lost the thread here", ["ruy"], game_id=library["qg000001"].id
    )
    assert note.game_id == library["qg000001"].id
    found = notes.search_notes(library.session, game_id=library["qg000001"].id)
    assert [row.id for row in found] == [note.id]


def test_tags_are_trimmed_and_deduplicated(session: Session) -> None:
    note = notes.save_note(session, "text", [" Ruy ", "ruy", "", "endgame"])
    assert note.tags == ["Ruy", "endgame"]
    assert notes.normalize_tags(["a", "A", "b"]) == ["a", "b"]


def test_search_matches_free_text_case_insensitively(session: Session) -> None:
    notes.save_note(session, "The Berlin Defense keeps biting me", ["opening"])
    notes.save_note(session, "rook endings", ["endgame"])
    found = notes.search_notes(session, query="berlin")
    assert len(found) == 1
    assert "Berlin" in found[0].text


def test_search_ands_its_tags(session: Session) -> None:
    both = notes.save_note(session, "both", ["opening", "ruy"])
    notes.save_note(session, "one", ["opening"])
    assert [note.id for note in notes.search_notes(session, tags=["opening", "ruy"])] == [both.id]
    assert len(notes.search_notes(session, tags=["opening"])) == 2
    assert len(notes.search_notes(session, tags=["OPENING", "RUY"])) == 1


def test_search_narrows_by_date_and_returns_newest_first(session: Session) -> None:
    old = notes.save_note(session, "old thought", ["plan"])
    new = notes.save_note(session, "new thought", ["plan"])
    old.created_at = datetime(2026, 1, 1, tzinfo=UTC)
    session.commit()

    assert [note.id for note in notes.search_notes(session, tags=["plan"])] == [new.id, old.id]
    recent = notes.search_notes(session, since=datetime(2026, 6, 1, tzinfo=UTC))
    assert [note.id for note in recent] == [new.id]
    ancient = notes.search_notes(session, until=datetime(2026, 2, 1, tzinfo=UTC))
    assert [note.id for note in ancient] == [old.id]


def test_search_by_fen(session: Session) -> None:
    notes.save_note(session, "this endgame", fen=ENDGAME_FEN)
    notes.save_note(session, "unrelated")
    found = notes.search_notes(session, fen=ENDGAME_FEN)
    assert [note.text for note in found] == ["this endgame"]
    assert notes.search_notes(session, fen=START_EPD) == []


def test_search_respects_its_limit(session: Session) -> None:
    for index in range(5):
        notes.save_note(session, f"note {index}", ["plan"])
    assert len(notes.search_notes(session, tags=["plan"], limit=2)) == 2


def test_update_and_delete(session: Session) -> None:
    note = notes.save_note(session, "first draft", ["plan"])
    updated = notes.update_note(session, note.id, text="second draft", tags=["plan", "done"])
    assert updated.text == "second draft"
    assert updated.tags == ["plan", "done"]
    assert updated.created_at == note.created_at

    assert notes.delete_note(session, note.id) is True
    assert notes.delete_note(session, note.id) is False
    assert notes.get_note(session, note.id) is None
    with pytest.raises(notes.NoteNotFoundError):
        notes.update_note(session, note.id, text="gone")


def test_list_tags_counts_usage(session: Session) -> None:
    notes.save_note(session, "a", ["opening", "ruy"])
    notes.save_note(session, "b", ["opening"])
    assert notes.list_tags(session) == [
        {"tag": "opening", "notes": 2},
        {"tag": "ruy", "notes": 1},
    ]


def test_note_payload_is_json_shaped(session: Session) -> None:
    note = notes.save_note(session, "payload", ["plan"])
    payload = notes.note_payload(session, note)
    assert payload["text"] == "payload"
    assert payload["tags"] == ["plan"]
    assert isinstance(payload["created_at"], str)


def test_a_note_carries_the_move_it_was_written_on(library: Library) -> None:
    """The anchor a note surfacing elsewhere is read by: which move, in which game."""
    session = library.session
    game = library["qg000001"]  # 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7
    note = notes.save_note(session, "why Bb5", game_id=game.id, ply=5)
    payload = notes.note_payload(session, note)
    assert payload["move"] == {
        "ply": 5,
        "move_number": 3,
        "color": "white",
        "san": "Bb5",
        "label": "3. Bb5",
        "on_line": False,
    }
    assert payload["game"]["is_owner_game"] is True

    # A note on a variation is labelled by the variation's own move, not by whatever the
    # game played at that ply — the ply is shared, the move is not.
    on_line = notes.save_note(
        session, "the other way", line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    )
    move = notes.note_payload(session, on_line)["move"]
    assert (move["label"], move["on_line"]) == ("2... d6", True)

    # Nothing to name at the start of the game, or for a note about a game as a whole.
    whole = notes.save_note(session, "opening", game_id=game.id)
    assert notes.note_payload(session, whole)["move"] is None


def test_a_note_counts_the_games_its_position_appears_in(library: Library) -> None:
    """The count behind the way back to the explorer, split the way the explorer is."""
    session = library.session
    game = library["qg000001"]
    # After 3. Bb5: the Berlin of qg000001 and qg000002, and nothing else in the fixture.
    note = notes.save_note(session, "the Ruy again", game_id=game.id, ply=5)
    payload = notes.note_payload(session, note)
    assert (payload["position_games"], payload["position_reference_games"]) == (2, 0)

    # A model game reaching the same position by another move order counts apart: it is
    # outside every statistic, and outside the tree the explorer button opens.
    run_import(session, Source.PGN, text=TRANSPOSED_PGN, analyze=False)
    model = games_service.search_games(session, GameFilters(text="transposer"))[0]
    model.is_owner_game = False
    model.owner_color = None
    session.commit()

    payload = notes.note_payload(session, note)
    assert (payload["position_games"], payload["position_reference_games"]) == (2, 1)

    # A note that names no position is not made to look like one on an empty board.
    loose = notes.note_payload(session, notes.save_note(session, "no anchors"))
    assert (loose["position_games"], loose["position_reference_games"]) == (0, 0)


def test_a_page_of_notes_counts_every_position_in_one_query(library: Library) -> None:
    """What `note_payloads` is for: a list endpoint must not fan out per note."""
    session = library.session
    game = library["qg000001"]
    for ply in (2, 4, 5):
        notes.save_note(session, f"at {ply}", game_id=game.id, ply=ply)
    found = notes.search_notes(session, game_id=game.id)

    with counting_statements(session) as statements:
        payloads = notes.note_payloads(session, found)

    # One for how many games reach the positions, one for which notes are strays.
    assert sum(1 for statement in statements if "game_positions" in statement) == 2
    # And the batch says what the single-note payload says, note for note.
    assert [payload["position_games"] for payload in payloads] == [
        notes.note_payload(session, note)["position_games"] for note in found
    ]


def test_deleting_a_game_takes_its_notes_with_it(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    notes.save_note(session, "attached", game_id=game.id)
    session.delete(game)
    session.commit()
    assert session.scalars(select(Note)).all() == []


# --------------------------------------------------------------------------- lines


def test_a_line_is_kept_with_its_moves_in_san(library: Library) -> None:
    game = library["qg000001"]
    line = notes.save_line(library.session, game.id, 3, ["d7d6", "d2d4"])
    assert (line.game_id, line.base_ply) == (game.id, 3)
    payload = notes.line_payload(library.session, line)
    assert payload["moves"] == ["d7d6", "d2d4"]
    assert payload["sans"] == ["d6", "d4"]


def test_a_line_already_kept_is_not_kept_twice(library: Library) -> None:
    """Prefix in, the stored one comes back; extension in, the stored one grows."""
    session = library.session
    game = library["qg000001"]
    first = notes.save_line(session, game.id, 3, ["d7d6", "d2d4"])
    assert notes.save_line(session, game.id, 3, ["d7d6"]).id == first.id
    grown = notes.save_line(session, game.id, 3, ["d7d6", "d2d4", "e5d4"])
    assert grown.id == first.id
    assert grown.moves == ["d7d6", "d2d4", "e5d4"]
    # A different branch point is a different line, however the moves read.
    other = notes.save_line(session, game.id, 5, ["g8f6", "e1g1"])
    assert other.id != first.id
    assert [line.id for line in notes.get_lines(session, game.id)] == [first.id, other.id]


def test_a_line_that_could_not_have_been_played_is_refused(library: Library) -> None:
    with pytest.raises(ValueError):
        notes.save_line(library.session, library["qg000001"].id, 3, ["e2e4"])
    with pytest.raises(ValueError, match="at least one move"):
        notes.save_line(library.session, library["qg000001"].id, 3, [])
    with pytest.raises(notes.UnknownGameError):
        notes.save_line(library.session, 9999, 0, ["e2e4"])


def test_unpinning_a_line_keeps_the_note_written_about_it(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    note = notes.save_note(
        session, "d6 holds", line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    )
    line_id = note.line_id
    assert line_id is not None
    assert notes.delete_line(session, line_id) is True
    assert notes.delete_line(session, line_id) is False
    session.refresh(note)
    assert note.line_id is None
    assert note.text == "d6 holds"


def test_a_note_on_a_line_pins_it_and_lands_on_its_tip(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    note = notes.save_note(
        session,
        "the whole point of the line",
        line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6", "d2d4"]},
    )
    assert note.game_id == game.id
    assert note.ply == 5
    # A line note knows its own position, which is what makes it resurface like a FEN one.
    assert note.position_id is not None
    payload = notes.note_payload(session, note)
    assert payload["line"]["sans"] == ["d6", "d4"]
    assert payload["game"]["white"] == "blunderbase"

    inside = notes.save_note(session, "and here", line_id=note.line_id, ply=4)
    assert inside.ply == 4
    with pytest.raises(ValueError, match="outside line"):
        notes.save_note(session, "nowhere", line_id=note.line_id, ply=9)
    with pytest.raises(notes.LineNotFoundError):
        notes.save_note(session, "nowhere", line_id=9999)


def test_a_note_on_a_ply_takes_the_position_of_that_ply(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    note = notes.save_note(session, "the tempo goes here", game_id=game.id, ply=4)
    assert note.position_id is not None
    assert notes.note_payload(session, note)["fen"] is not None
    with pytest.raises(ValueError, match="outside game"):
        notes.save_note(session, "past the end", game_id=game.id, ply=99)


TRANSPOSITION_PGN = """[Event "Direct"]
[Site "https://lichess.org/tp000001"]
[Date "2026.02.01"]
[White "blunderbase"]
[Black "ruyfan"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 1-0

[Event "The long way round"]
[Site "https://lichess.org/tp000002"]
[Date "2026.02.02"]
[White "blunderbase"]
[Black "ruyfan"]
[Result "0-1"]

1. Nf3 Nc6 2. Ng1 Nb8 3. e4 e5 4. Nf3 Nc6 5. Bc4 0-1
"""


def test_a_position_note_lands_on_the_ply_this_game_reached_it(session: Session) -> None:
    """A transposition: the note's own ply counts half-moves into the *other* game.

    Both games stand in the same position — one after five half-moves, one after nine — and
    the move list draws the marker where this game arrived, not where the note was written.
    """
    job = run_import(session, Source.PGN, text=TRANSPOSITION_PGN, analyze=False)
    assert job.games_imported == 2, job.errors
    direct, long_way = session.scalars(select(Game).order_by(Game.id)).all()
    note = notes.save_note(session, "the Italian bishop", game_id=long_way.id, ply=9)
    assert note.ply == 9 and note.position_id is not None

    rows = games_service.game_notes(session, direct.id)

    assert [row["scope"] for row in rows] == ["position"]
    assert rows[0]["ply"] == 5
    # And the game it was written against still reports its own ply, from the other loop.
    own = games_service.game_notes(session, long_way.id)
    assert [(row["scope"], row["ply"]) for row in own] == [("game", 9)]


def test_a_note_from_another_game_says_which_game_and_which_move(session: Session) -> None:
    """The panel has to be able to attribute it: unmarked, it reads as advice about *this*
    game, and a note written on somebody else's moves is not."""
    run_import(session, Source.PGN, text=TRANSPOSITION_PGN, analyze=False)
    direct, long_way = session.scalars(select(Game).order_by(Game.id)).all()
    notes.save_note(session, "the Italian bishop", game_id=long_way.id, ply=9)

    row = games_service.game_notes(session, direct.id)[0]

    assert row["scope"] == "position"
    assert row["game_id"] == long_way.id
    assert row["game"]["white"] == "blunderbase"
    # The move it was written on *there* — 5. Bc4 of the long way round, not 3. Bc4, which
    # is what this game played to arrive at the same board.
    assert row["move"]["label"] == "5. Bc4"

    # A note written on a bare position — in the explorer, on a board nobody had played —
    # names no game at all, and the panel must not invent one.
    notes.save_note(session, "just the shape", fen=AFTER_E4_E5)
    loose = next(
        found
        for found in games_service.game_notes(session, direct.id)
        if found["text"] == "just the shape"
    )
    assert loose["scope"] == "position"
    assert "game_id" not in loose and "game" not in loose
    # …and carries the position, which is where the panel links it back to.
    assert loose["fen"].split()[:4] == AFTER_E4_E5.split()[:4]


def test_a_note_from_a_line_unpinned_since_does_not_pass_for_a_move_played(
    session: Session,
) -> None:
    """The other game never stood in the position, and its own move at that ply is another."""
    run_import(session, Source.PGN, text=TRANSPOSITION_PGN, analyze=False)
    direct, long_way = session.scalars(select(Game).order_by(Game.id)).all()
    line = {"game_id": long_way.id, "base_ply": 0, "moves": ["e2e4"]}
    note = notes.save_note(session, "the open game", line=line)

    row = games_service.game_notes(session, direct.id)[0]
    assert (row["move"]["label"], row["move"]["on_line"]) == ("1. e4", True)
    assert "stray" not in row or row["stray"] is False

    assert note.line_id is not None
    notes.delete_line(session, note.line_id)
    session.expire_all()

    row = games_service.game_notes(session, direct.id)[0]
    assert row["game_id"] == long_way.id
    assert row["stray"] is True
    # The long way round began with 1. Nf3.
    assert "move" not in row


def test_a_note_on_what_a_game_could_have_reached_does_not_pass_for_its_position(
    session: Session,
) -> None:
    """A game and a FEN with no ply is how an assistant writes one, over MCP."""
    run_import(session, Source.PGN, text=TRANSPOSITION_PGN, analyze=False)
    direct, long_way = session.scalars(select(Game).order_by(Game.id)).all()
    after_nf3 = "rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq -"
    never = notes.save_note(session, "or 1. Nf3", game_id=direct.id, fen=after_nf3)
    both = notes.save_note(session, "the open game", game_id=direct.id, fen=AFTER_E4_E5)

    rows = {row["id"]: row for row in games_service.game_notes(session, long_way.id)}
    assert rows[never.id]["stray"] is True
    assert rows[both.id]["stray"] is False
    assert rows[both.id]["game_id"] == direct.id
    # On its own game's page there is nothing wrong with it: it claims no move there.
    own = {row["id"]: row for row in games_service.game_notes(session, direct.id)}
    assert own[never.id]["stray"] is False


def test_the_game_notes_a_line_note_shows_up_in(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    branch = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    notes.save_note(session, "on the line", line=branch)
    rows = games_service.game_notes(session, game.id)
    assert [row["scope"] for row in rows] == ["line"]
    assert rows[0]["ply"] == 4
    assert rows[0]["line_id"]


# --------------------------------------------------------------------------- notes: scope


def test_search_narrows_by_scope_and_by_line(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    free = notes.save_note(session, "a plan for the month", ["plan"])
    on_game = notes.save_note(session, "about the game", game_id=game.id)
    on_position = notes.save_note(session, "about a position", fen=ENDGAME_FEN)
    on_line = notes.save_note(
        session, "about a line", line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    )

    def ids(**filters: object) -> list[int]:
        return [note.id for note in notes.search_notes(session, **filters)]  # type: ignore[arg-type]

    assert ids(scope="free") == [free.id]
    assert ids(scope="game") == [on_game.id]
    assert ids(scope="position") == [on_position.id]
    assert ids(scope="line") == [on_line.id]
    assert ids(line_id=on_line.line_id) == [on_line.id]
    assert set(ids(has_position=True)) == {on_position.id, on_line.id}
    assert set(ids(has_position=False)) == {free.id, on_game.id}
    with pytest.raises(ValueError, match="unknown scope"):
        notes.search_notes(session, scope="sideways")


def test_search_narrows_by_the_game_a_note_was_written_on(library: Library) -> None:
    """Opponent and outcome mean what the library means by them; a loose note has neither."""
    session = library.session
    first = library.all[0]
    other = next(
        game
        for game in library.all
        if games_service.opponent_name(game) != games_service.opponent_name(first)
        and games_service.outcome_of(game) != games_service.outcome_of(first)
    )
    on_first = notes.save_note(session, "first", game_id=first.id)
    on_other = notes.save_note(session, "other", game_id=other.id)
    notes.save_note(session, "loose")
    live = notes.save_note(session, "from the coach", source="mcp")

    def ids(**filters: object) -> list[int]:
        return [note.id for note in notes.search_notes(session, **filters)]  # type: ignore[arg-type]

    opponent = games_service.opponent_name(first)
    assert opponent is not None
    assert ids(opponent=opponent[1:-1].upper()) == [on_first.id]
    assert ids(outcome=games_service.outcome_of(other)) == [on_other.id]
    assert ids(opponent=opponent, outcome=games_service.outcome_of(other)) == []
    assert ids(source="mcp") == [live.id]
    with pytest.raises(ValueError, match="unknown source"):
        notes.search_notes(session, source="fax")

    brief = notes.note_payload(session, on_first)["game"]
    assert brief["opponent"] == opponent
    assert brief["outcome"] == games_service.outcome_of(first)


def test_free_text_search_survives_a_database_without_the_index(session: Session) -> None:
    """FTS5 is an optimisation, not a dependency: the fallback has to find the same note."""
    from backend.db import fts

    notes.save_note(session, "The Berlin Defense keeps biting me", ["opening"])
    with session.begin_nested():
        fts.drop_notes_fts(session.connection())
    notes._FTS_READY.clear()

    found = notes.search_notes(session, query="berlin")
    assert [note.text for note in found] == ["The Berlin Defense keeps biting me"]


def test_a_note_from_the_live_board_snapshots_what_is_on_it(library: Library) -> None:
    """The one write where the caller names nothing: the board already says where it is."""
    session = library.session
    game = library["qg000001"]
    try:
        live_service.show_game(session, game.id, 4)
        live_service.make_move("f1c4")
        note = notes.save_note(session, "why not the Italian here", from_live=True)
    finally:
        live_service.clear()

    assert note.game_id == game.id
    assert note.source is NoteSource.LIVE
    assert note.position_id is not None
    # The board left the game, so the departure is kept as a line and the note sits on it.
    assert note.line is not None
    assert note.line.base_ply == 4
    assert note.line.moves == ["f1c4"]
    assert note.ply == 5


def test_a_note_from_an_empty_live_board_is_refused(session: Session) -> None:
    live_service.clear()
    with pytest.raises(live_service.NoLivePositionError):
        notes.save_note(session, "about nothing", from_live=True)


# --------------------------------------------------------------------------- resurfacing


# --------------------------------------------------------------------------- export


def test_markdown_export_groups_notes_under_their_game(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    notes.save_note(session, "the tempo goes here", ["plan"], game_id=game.id, ply=4)
    notes.save_note(
        session, "d6 holds", line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6", "d2d4"]}
    )
    notes.save_note(session, "this endgame", fen=ENDGAME_FEN)
    notes.save_note(session, "a plan for the month", ["plan"])

    document = notes.export_notes(session, notes.search_notes(session), fmt="md")
    assert "# Blunderbase notes" in document
    assert "## blunderbase – ruyfan, 1-0 (2026-01-05)" in document
    assert f"[/games/{game.id}](/games/{game.id})" in document
    # The move a note is about is named the way a person writes it.
    assert "**2... Nc6** — the tempo goes here" in document
    # A note on a variation is labelled by the variation's move, not by the game's.
    assert "**3. d4** — d6 holds" in document
    assert "line: 2... d6 3. d4" in document
    assert "#plan" in document
    assert "## Positions" in document
    assert "## Free notes" in document
    assert "a plan for the month" in document


def test_pgn_export_reads_back_as_pgn(library: Library) -> None:
    """The point of the PGN is that another program opens it, so parse it back."""
    import io

    import chess.pgn

    session = library.session
    game = library["qg000001"]
    notes.save_note(session, "the tempo goes here", game_id=game.id, ply=4)
    notes.save_note(
        session, "d6 holds", line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6", "d2d4"]}
    )
    notes.save_note(session, "this endgame", fen=ENDGAME_FEN)
    notes.save_note(session, "a plan for the month")

    document = notes.export_notes(session, notes.search_notes(session), fmt="pgn")
    stream = io.StringIO(document)
    parsed = []
    while (entry := chess.pgn.read_game(stream)) is not None:
        parsed.append(entry)
    assert len(parsed) == 3

    first = parsed[0]
    assert first.headers["White"] == "blunderbase"
    assert first.headers["Site"] == f"/games/{game.id}"
    comments = [node.comment for node in first.mainline() if node.comment]
    assert "the tempo goes here" in comments
    # The kept line came out as a real variation, with its note inside it.
    at_branch = list(first.mainline())[2]
    assert len(at_branch.variations) == 2
    variation = at_branch.variations[1]
    assert variation.san() == "d6"
    assert variation.variations[0].comment == "d6 holds"

    from_position = parsed[1]
    assert "Variant" not in from_position.headers
    assert from_position.headers["SetUp"] == "1"
    assert from_position.headers["FEN"].startswith("6k1/5ppp")
    assert from_position.comment == "this endgame"
    assert parsed[2].comment == "a plan for the month"


def test_library_pgn_exports_every_game_with_original_headers_and_annotations(
    library: Library,
) -> None:
    """The portable export is complete even when most games have no notes."""
    import io

    import chess.pgn

    session = library.session
    game = library["qg000001"]
    notes.save_note(session, "the tempo goes here", ["plan"], game_id=game.id, ply=4)
    notes.save_line(session, game.id, 3, ["d7d6", "d2d4"])

    document = notes.export_library_pgn(session)
    stream = io.StringIO(document)
    parsed = []
    while (entry := chess.pgn.read_game(stream)) is not None:
        parsed.append(entry)

    assert len(parsed) == len(library.by_source_id)
    exported = next(entry for entry in parsed if entry.headers.get("Site", "").endswith("qg000001"))
    assert exported.headers["WhiteElo"] == "1750"
    assert any("the tempo goes here [plan]" in node.comment for node in exported.mainline())
    branch = list(exported.mainline())[2]
    assert [variation.san() for variation in branch.variations] == ["Nc6", "d6"]


def test_one_game_is_copied_with_what_was_written_on_it(library: Library) -> None:
    """Comments, symbols, drawings and lines; the source's own words, and not its clocks."""
    import io

    import chess.pgn

    session = library.session
    game = library["qg000001"]
    source = chess.pgn.read_game(io.StringIO(game.pgn))
    assert source is not None
    first = source.next()
    assert first is not None
    first.comment = "a book move"
    first.set_clock(600)
    first.set_eval(chess.engine.PovScore(chess.engine.Cp(31), chess.WHITE))
    game.pgn = str(source)
    session.commit()
    arrow = {"orig": "e2", "dest": "e4", "brush": "green"}
    notes.save_note(
        session,
        "the tempo goes here",
        ["plan"],
        game_id=game.id,
        ply=4,
        symbols=["?"],
        shapes=[arrow],
    )
    notes.save_line(session, game.id, 3, ["d7d6", "d2d4"])
    notes.save_note(session, "about another game", game_id=library["qg000002"].id)

    document = notes.export_game_pgn(session, game.id)
    assert document is not None
    assert "%clk" not in document
    assert "%eval" not in document
    assert "about another game" not in document
    stream = io.StringIO(document)
    copied = chess.pgn.read_game(stream)
    assert copied is not None
    assert chess.pgn.read_game(stream) is None
    assert [move.uci() for move in copied.mainline_moves()] == list(game.moves_uci)
    assert copied.headers["WhiteElo"] == "1750"
    nodes = [copied, *copied.mainline()]
    assert nodes[1].comment == "a book move"
    assert "the tempo goes here [plan]" in nodes[4].comment
    assert nodes[4].nags == {chess.pgn.NAG_MISTAKE}
    assert [(a.tail, a.head) for a in nodes[4].arrows()] == [(chess.E2, chess.E4)]
    assert [variation.san() for variation in nodes[3].variations] == ["Nc6", "d6"]


def test_a_copied_game_is_one_game_even_where_a_note_has_lost_its_move(library: Library) -> None:
    """The export gives a stray drawing a board of its own; a paste has room for one game."""
    import io

    import chess.pgn

    session = library.session
    game = library["qg000001"]
    line = notes.save_line(session, game.id, 3, ["d7d6", "d2d4"])
    notes.save_note(
        session,
        "what d6 does",
        game_id=game.id,
        line_id=line.id,
        ply=4,
        shapes=[{"orig": "d6", "dest": None, "brush": "red"}],
    )
    notes.delete_line(session, line.id)
    assert notes.export_library_pgn(session).count("what d6 does") == 1

    document = notes.export_game_pgn(session, game.id)
    assert document is not None
    stream = io.StringIO(document)
    copied = chess.pgn.read_game(stream)
    assert copied is not None
    assert copied.comment == "what d6 does"
    assert chess.pgn.read_game(stream) is None


def test_a_game_without_a_readable_pgn_is_copied_from_its_moves(library: Library) -> None:
    session = library.session
    game = library["qg000001"]
    game.pgn = ""
    session.commit()
    notes.save_note(session, "still here", game_id=game.id, ply=1)
    document = notes.export_game_pgn(session, game.id)
    assert document is not None
    assert f'[White "{game.white_name}"]' in document
    assert "{ still here }" in document
    assert notes.export_game_pgn(session, 999_999) is None


def test_an_unknown_export_format_is_refused(session: Session) -> None:
    with pytest.raises(ValueError, match="unknown export format"):
        notes.export_notes(session, [], fmt="docx")
