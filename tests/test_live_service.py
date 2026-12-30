"""The live session: one board, driven from the coach's side, watched from the browser's.

The state is process-wide by design — there is one owner and one board — so every test
starts from an empty one and takes its subscribers back off on the way out.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db.enums import Platform, Result, Source
from backend.db.models import Account, Game
from backend.services import events as events_service
from backend.services import games as games_service
from backend.services import live
from backend.services import notes as notes_service
from backend.services.import_service import run_import

OWNER = "blunderbase"
FRENCH = "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


@pytest.fixture(autouse=True)
def empty_board() -> Iterator[None]:
    """No test inherits the board — or the subscribers — of the one before it."""
    events_service.clear_subscribers()
    live.clear()
    yield
    live.clear()
    events_service.clear_subscribers()


@pytest.fixture()
def published() -> list[dict[str, Any]]:
    """Everything the live session announced, in order."""
    seen: list[dict[str, Any]] = []
    events_service.subscribe(seen.append)
    return seen


@pytest.fixture()
def game(session: Session, fixtures_dir: Path) -> Game:
    """One real imported game, so a live board can start from a stored one."""
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    stored = session.scalars(select(Game).order_by(Game.id)).first()
    assert stored is not None
    return stored


# --- what is on the board --------------------------------------------------


def test_an_untouched_session_is_an_empty_board() -> None:
    state = live.get_state()
    assert state["active"] is False
    assert state["fen"] is None
    assert state["game_id"] is None
    assert state["moves"] == []
    assert state["viewer_count"] == 0


def test_show_position_puts_an_ad_hoc_fen_on_the_board() -> None:
    state = live.show_position(FRENCH)
    assert state["active"] is True
    assert state["fen"] == FRENCH
    assert state["turn"] == "white"
    assert state["game_id"] is None
    assert live.get_state() == state


def test_show_position_accepts_an_epd_without_move_counters() -> None:
    state = live.show_position("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -")
    assert state["fen"] == START


def test_show_game_starts_from_the_game_and_a_ply(session: Session, game: Game) -> None:
    state = live.show_game(session, game.id, ply=4)
    assert state["game_id"] == game.id
    assert state["ply"] == 4
    assert state["moves"] == []
    assert state["last_move"] == game.moves_uci[3]
    assert state["turn"] == "white"
    assert state["active"] is True


def test_show_game_defaults_to_the_starting_position(session: Session, game: Game) -> None:
    state = live.show_game(session, game.id)
    assert state["ply"] == 0
    assert state["fen"] == START
    assert state["last_move"] is None


def test_show_game_reaches_the_final_position(session: Session, game: Game) -> None:
    state = live.show_game(session, game.id, ply=game.ply_count)
    assert state["ply"] == game.ply_count


def test_showing_something_else_replaces_what_was_there(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    live.annotate(text="watch the centre")
    state = live.show_position(FRENCH)
    assert state["game_id"] is None
    assert state["ply"] is None
    assert state["text"] is None
    assert state["arrows"] == []


def test_clear_takes_everything_off_the_board(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    state = live.clear()
    assert state["active"] is False
    assert state["game_id"] is None
    assert state["fen"] is None


# --- moving ----------------------------------------------------------------


def test_make_move_advances_an_ad_hoc_board() -> None:
    live.show_position(START)
    state = live.make_move("e2e4")
    assert state["moves"] == ["e2e4"]
    assert state["last_move"] == "e2e4"
    assert state["turn"] == "black"
    assert state["fen"].startswith("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b")


def test_the_games_own_next_move_keeps_the_board_on_the_game(
    session: Session, game: Game
) -> None:
    live.show_game(session, game.id, ply=0)
    state = live.make_move(game.moves_uci[0])
    assert state["ply"] == 1
    assert state["moves"] == [], "following the game is not a departure from it"
    assert state["game_id"] == game.id


def test_any_other_move_is_a_departure_from_the_game(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=0)
    played = "a2a3" if game.moves_uci[0] != "a2a3" else "h2h3"
    state = live.make_move(played)
    assert state["ply"] == 0, "the game is still at the ply it was shown at"
    assert state["moves"] == [played]
    assert state["game_id"] == game.id

    # And once the board has left the line, it stays left.
    following = live.make_move(game.moves_uci[1] if len(game.moves_uci) > 1 else "a7a6")
    assert following["ply"] == 0
    assert len(following["moves"]) == 2


def test_an_illegal_move_is_refused_and_changes_nothing() -> None:
    live.show_position(START)
    with pytest.raises(live.IllegalMoveError):
        live.make_move("e2e5")
    assert live.get_state()["fen"] == START


def test_a_line_is_played_in_one_step() -> None:
    live.show_position(START)
    state = live.play_line(["e2e4", "e7e5", "g1f3"], by=live.OWNER)
    assert state["moves"] == ["e2e4", "e7e5", "g1f3"]
    assert state["last_move"] == "g1f3"
    assert state["driver"] == "owner"
    assert state["line_cursor"] == 3


def test_a_line_clicked_in_the_middle_keeps_its_rest_ahead() -> None:
    live.show_position(START)
    state = live.play_line(["e2e4", "e7e5", "g1f3", "b8c6"], stand=2)
    assert state["moves"] == ["e2e4", "e7e5"]
    assert state["line_cursor"] == 2
    assert [move["uci"] for move in state["line_moves"]] == ["e2e4", "e7e5", "g1f3", "b8c6"]
    assert live.go_to(4)["moves"] == ["e2e4", "e7e5", "g1f3", "b8c6"]
    with pytest.raises(live.LiveRequestError):
        live.play_line(["e2e4"], stand=2)


def test_a_line_with_an_illegal_move_plays_none_of_it() -> None:
    live.show_position(START)
    with pytest.raises(live.IllegalMoveError):
        live.play_line(["e2e4", "e7e5", "e4e5"])
    assert live.get_state()["fen"] == START
    with pytest.raises(live.IllegalMoveError):
        live.play_line([])


def test_a_line_on_an_empty_board_starts_from_the_initial_position() -> None:
    state = live.play_line(["d2d4", "d7d5"])
    assert state["active"] is True
    assert state["root_fen"] == START
    assert state["moves"] == ["d2d4", "d7d5"]


def test_a_move_that_is_not_a_move_at_all_is_refused() -> None:
    live.show_position(START)
    with pytest.raises(live.IllegalMoveError):
        live.make_move("king to e4")


def test_moving_on_an_empty_board_starts_from_the_initial_position() -> None:
    """The page draws the initial position for an empty board, so that is what is played on."""
    state = live.make_move("e2e4")
    assert state["active"] is True
    assert state["moves"] == ["e2e4"]
    assert state["root_fen"] == START
    assert state["fen"].startswith("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b")


def test_an_illegal_first_move_leaves_the_board_empty() -> None:
    with pytest.raises(live.IllegalMoveError):
        live.make_move("e2e5")
    assert live.get_state()["active"] is False


def test_a_position_that_is_not_one_is_refused() -> None:
    with pytest.raises(live.LiveFenError):
        live.show_position("not a position")
    with pytest.raises(live.LiveFenError):
        live.show_position("   ")
    assert live.get_state()["active"] is False


def test_an_unknown_game_is_a_lookup_failure(session: Session) -> None:
    with pytest.raises(live.UnknownLiveGameError):
        live.show_game(session, 9999)


def test_a_ply_off_the_end_of_the_game_is_refused(session: Session, game: Game) -> None:
    with pytest.raises(live.LiveRequestError):
        live.show_game(session, game.id, ply=game.ply_count + 1)
    with pytest.raises(live.LiveRequestError):
        live.show_game(session, game.id, ply=-1)


def test_the_live_board_never_touches_the_stored_game(session: Session, game: Game) -> None:
    """The whole point of the invariant: driving the board is not editing history."""
    moves = list(game.moves_uci)
    live.show_game(session, game.id, ply=1)
    live.make_move("a7a6" if moves[1] != "a7a6" else "h7h6")
    session.expire_all()
    stored = session.get(Game, game.id)
    assert stored is not None
    assert stored.moves_uci == moves
    assert stored.ply_count == len(moves)


# --- drawing ---------------------------------------------------------------


def test_annotate_draws_arrows_squares_and_a_comment() -> None:
    live.show_position(START)
    state = live.annotate(
        arrows=["e2e4", "g1f3:blue"], squares=["d5", "f7:red"], text="  the two centre pawns  "
    )
    assert state["arrows"] == [
        {"from": "e2", "to": "e4", "color": "green"},
        {"from": "g1", "to": "f3", "color": "blue"},
    ]
    assert state["squares"] == [
        {"square": "d5", "color": "yellow"},
        {"square": "f7", "color": "red"},
    ]
    assert state["text"] == "the two centre pawns"


def test_annotate_also_takes_marks_as_objects() -> None:
    live.show_position(START)
    state = live.annotate(
        arrows=[{"from": "e2", "to": "e4", "color": "red"}],
        squares=[{"square": "e4", "color": "blue"}],
    )
    assert state["arrows"] == [{"from": "e2", "to": "e4", "color": "red"}]
    assert state["squares"] == [{"square": "e4", "color": "blue"}]


def test_annotate_leaves_what_it_was_not_given_alone() -> None:
    live.show_position(START)
    live.annotate(arrows=["e2e4"], text="first")
    state = live.annotate(text="second")
    assert state["arrows"] == [{"from": "e2", "to": "e4", "color": "green"}]
    assert state["text"] == "second"


def test_an_empty_argument_clears_that_one_thing() -> None:
    live.show_position(START)
    live.annotate(arrows=["e2e4"], squares=["e4"], text="something")
    state = live.annotate(arrows=[], text="")
    assert state["arrows"] == []
    assert state["squares"] == [{"square": "e4", "color": "yellow"}]
    assert state["text"] is None


def test_a_move_wipes_the_marks_but_keeps_the_comment() -> None:
    live.show_position(START)
    live.annotate(arrows=["e2e4"], squares=["e4"], text="watch this")
    state = live.make_move("e2e4")
    assert state["arrows"] == []
    assert state["squares"] == []
    assert state["text"] == "watch this"


def test_a_square_that_is_not_on_the_board_is_refused() -> None:
    live.show_position(START)
    with pytest.raises(live.LiveRequestError):
        live.annotate(squares=["j9"])
    with pytest.raises(live.LiveRequestError):
        live.annotate(arrows=["e2"])
    with pytest.raises(live.LiveRequestError):
        live.annotate(arrows=["e2e4:puce"])


def test_annotate_needs_something_to_do() -> None:
    live.show_position(START)
    with pytest.raises(live.LiveRequestError):
        live.annotate()


def test_a_comment_has_a_ceiling() -> None:
    live.show_position(START)
    with pytest.raises(live.LiveRequestError):
        live.annotate(text="x" * (live.MAX_TEXT + 1))


# --- the event stream ------------------------------------------------------


def test_every_mutation_publishes_the_whole_new_state(
    session: Session, game: Game, published: list[dict[str, Any]]
) -> None:
    live.show_game(session, game.id, ply=2)
    live.make_move(game.moves_uci[2])
    live.annotate(text="here")
    live.clear()

    assert [event["event"] for event in published] == [live.EVENT_LIVE_UPDATED] * 4
    assert published[0]["game_id"] == game.id and published[0]["ply"] == 2
    assert published[1]["ply"] == 3
    assert published[2]["text"] == "here"
    assert published[3]["active"] is False
    # Whole state, not a diff: the last event alone rebuilds the board.
    assert set(published[0]) >= set(live.get_state())


def test_a_read_publishes_nothing(published: list[dict[str, Any]]) -> None:
    live.get_state()
    assert published == []


def test_a_refused_mutation_publishes_nothing(published: list[dict[str, Any]]) -> None:
    with pytest.raises(live.LiveFenError):
        live.show_position("nonsense")
    with pytest.raises(live.IllegalMoveError):
        live.make_move("e2e5")
    with pytest.raises(live.LiveSetupError):
        live.set_up("hello world")
    assert published == []


def test_a_subscriber_that_raises_cannot_break_the_board() -> None:
    seen: list[str] = []

    def angry(_event: dict[str, Any]) -> None:
        raise RuntimeError("no")

    events_service.subscribe(angry)
    events_service.subscribe(lambda event: seen.append(event["event"]))
    live.show_position(START)
    assert seen == [live.EVENT_LIVE_UPDATED]
    assert live.get_state()["active"] is True


# --- who is watching -------------------------------------------------------


def test_the_viewer_count_follows_the_sockets() -> None:
    assert live.get_state()["viewer_count"] == 0
    live.viewer_joined()
    live.viewer_joined()
    assert live.viewer_count() == 2
    assert live.get_state()["viewer_count"] == 2
    live.viewer_left()
    assert live.get_state()["viewer_count"] == 1
    live.viewer_left()
    live.viewer_left()
    assert live.viewer_count() == 0, "a stray disconnect must not take it negative"


def test_clearing_the_board_does_not_disconnect_anybody() -> None:
    live.viewer_joined()
    try:
        assert live.clear()["viewer_count"] == 1
    finally:
        live.viewer_left()


def test_batch_navigation_preserves_annotations_and_rejects_partial_batch(session: Session) -> None:
    state = live.show_positions(session, [{"fen": START, "text": "First"}, {"fen": FRENCH}])
    assert state["position_count"] == 2
    live.annotate(arrows=["e2e4"])
    assert live.select_position(1)["fen"] == FRENCH
    assert live.select_position(0)["arrows"][0]["from"] == "e2"
    before = live.get_state()
    with pytest.raises(live.LiveFenError):
        live.show_positions(session, [{"fen": FRENCH}, {"fen": "invalid"}])
    assert live.get_state() == before
    with pytest.raises(live.LiveRequestError):
        live.select_position(2)
    assert live.clear()["position_count"] == 0


def test_batch_game_reference_contains_replay(session: Session, game: Game) -> None:
    state = live.show_positions(session, [{"game_id": game.id, "ply": 2}])
    assert state["game_positions"][2]["fen"] == state["fen"]
    assert len(state["game_positions"]) == len(game.moves_uci) + 1
    assert state["game_positions"][1]["san"]


# --- the line: taking back and stepping forward ----------------------------


def test_the_line_lists_every_move_in_san_with_the_cursor() -> None:
    live.make_move("e2e4")
    state = live.make_move("e7e6")
    assert state["line_moves"] == [{"uci": "e2e4", "san": "e4"}, {"uci": "e7e6", "san": "e6"}]
    assert state["line_cursor"] == 2
    assert state["fen"] == FRENCH


def test_an_empty_board_has_no_line() -> None:
    state = live.get_state()
    assert state["root_fen"] is None
    assert state["line_moves"] == []
    assert state["line_cursor"] == 0


def test_taking_back_keeps_the_move_ahead_and_forward_replays_it() -> None:
    live.make_move("e2e4")
    live.make_move("e7e6")

    back = live.go_to(1)
    assert back["line_cursor"] == 1
    assert back["moves"] == ["e2e4"]
    assert back["last_move"] == "e2e4"
    assert back["turn"] == "black"
    assert [move["san"] for move in back["line_moves"]] == ["e4", "e6"], "e6 is still ahead"

    forward = live.go_to(2)
    assert forward["fen"] == FRENCH
    assert forward["line_cursor"] == 2


def test_playing_the_move_ahead_keeps_the_rest_of_the_line() -> None:
    for uci in ("e2e4", "e7e6", "d2d4"):
        live.make_move(uci)
    live.go_to(0)
    state = live.make_move("e2e4")
    assert [move["san"] for move in state["line_moves"]] == ["e4", "e6", "d4"]
    assert state["line_cursor"] == 1


def test_playing_something_else_leads_the_line_another_way() -> None:
    live.make_move("e2e4")
    live.make_move("e7e6")
    live.go_to(1)
    state = live.make_move("c7c5")
    assert [move["san"] for move in state["line_moves"]] == ["e4", "c5"]
    assert state["line_cursor"] == 2


def test_back_to_the_start_of_an_ad_hoc_position() -> None:
    live.show_position(FRENCH)
    live.make_move("d2d4")
    state = live.go_to(0)
    assert state["fen"] == FRENCH
    assert state["last_move"] is None
    assert state["root_fen"] == FRENCH


def test_stepping_wipes_the_marks_but_keeps_the_comment() -> None:
    live.make_move("e2e4")
    live.annotate(arrows=["e7e5"], text="the centre")
    state = live.go_to(0)
    assert state["arrows"] == []
    assert state["text"] == "the centre"


def test_a_cursor_off_the_line_is_refused_and_changes_nothing() -> None:
    live.make_move("e2e4")
    before = live.get_state()
    with pytest.raises(live.LiveRequestError):
        live.go_to(2)
    with pytest.raises(live.LiveRequestError):
        live.go_to(-1)
    assert live.get_state() == before


def test_stepping_an_empty_board_says_so() -> None:
    with pytest.raises(live.NoLivePositionError):
        live.go_to(0)


def test_staying_put_publishes_nothing(published: list[dict[str, Any]]) -> None:
    live.make_move("e2e4")
    published.clear()
    live.go_to(1)
    assert published == []


def test_a_game_can_be_stepped_back_before_the_ply_it_was_shown_at(
    session: Session, game: Game
) -> None:
    live.show_game(session, game.id, ply=4)
    state = live.go_to(2)
    assert state["ply"] == 2
    assert state["moves"] == []
    assert state["last_move"] == game.moves_uci[1]
    # Forward follows the game itself, all the way to its end.
    assert len(state["line_moves"]) == len(game.moves_uci)
    assert live.go_to(len(game.moves_uci))["ply"] == len(game.moves_uci)


def test_a_departure_taken_back_returns_to_the_game(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    played = "a2a3" if game.moves_uci[2] != "a2a3" else "h2h3"
    live.make_move(played)
    back = live.go_to(2)
    assert back["moves"] == []
    assert back["ply"] == 2
    # Ahead is the departure, not the game: that is what was taken back.
    assert back["line_moves"][2]["uci"] == played
    assert len(back["line_moves"]) == 3
    assert live.go_to(3)["moves"] == [played]


# --- setting up from a paste -------------------------------------------------


def test_set_up_reads_a_fen() -> None:
    state = live.set_up(f"  {FRENCH}\n")
    assert state["active"] is True
    assert state["fen"] == FRENCH
    assert state["ply"] is None
    assert state["line_moves"] == []


def test_set_up_reads_a_pgn_and_lands_on_the_end_of_its_main_line() -> None:
    pgn = '[Event "Casual"]\n\n1. e4 {a comment} e6 (1... c5 2. Nf3) 2. d4 d5 *'
    state = live.set_up(pgn)
    assert state["active"] is True
    assert state["game_id"] is None
    assert state["ply"] == 4
    assert state["moves"] == []
    assert state["last_move"] == "d7d5"
    assert state["root_fen"] == START
    assert [move["san"] for move in state["line_moves"]] == ["e4", "e6", "d4", "d5"]
    assert state["line_cursor"] == 4


def test_a_pasted_pgn_is_a_line_to_follow() -> None:
    live.set_up("1. e4 e6 2. d4 d5")
    back = live.go_to(1)
    assert back["ply"] == 1
    assert back["moves"] == []
    # Its own next move keeps the board on it; anything else leaves it.
    assert live.make_move("e7e6")["moves"] == []
    left = live.make_move("g1f3")
    assert left["moves"] == ["g1f3"]
    assert [move["san"] for move in left["line_moves"]] == ["e4", "e6", "Nf3"]


def test_set_up_reads_bare_movetext() -> None:
    state = live.set_up("e4 e6 d4")
    assert state["ply"] == 3
    assert state["turn"] == "black"


def test_set_up_honours_a_pgn_fen_header() -> None:
    pgn = f'[SetUp "1"]\n[FEN "{FRENCH}"]\n\n2. d4 *'
    state = live.set_up(pgn)
    assert state["root_fen"] == FRENCH
    assert state["ply"] == 1
    assert state["last_move"] == "d2d4"


@pytest.mark.parametrize(
    ("text", "said"),
    [
        ("", "paste a FEN or a PGN"),
        ("   ", "paste a FEN or a PGN"),
        ("hello world", "neither a FEN nor a PGN"),
        ("1. e4 e5 2. Qxf7", "does not play"),
        ('[Variant "Atomic"]\n\n1. e4 *', "not a variant"),
        ("x" * (live.MAX_SETUP + 1), "import it instead"),
    ],
    ids=["empty", "blank", "prose", "illegal move", "variant", "too long"],
)
def test_set_up_refuses_what_it_cannot_play_and_changes_nothing(text: str, said: str) -> None:
    live.show_position(FRENCH)
    before = live.get_state()
    with pytest.raises(live.LiveSetupError, match=said):
        live.set_up(text)
    assert live.get_state() == before


# --- who is driving ------------------------------------------------------------


def test_the_board_says_who_moved_it_last(session: Session, game: Game) -> None:
    assert live.get_state()["driver"] is None
    assert live.show_game(session, game.id)["driver"] == live.ASSISTANT
    assert live.make_move(game.moves_uci[0], by=live.OWNER)["driver"] == live.OWNER
    assert live.annotate(text="look")["driver"] == live.ASSISTANT
    assert live.go_to(0)["driver"] == live.OWNER
    assert live.make_move(game.moves_uci[0])["driver"] == live.ASSISTANT
    assert live.set_up(FRENCH)["driver"] == live.OWNER
    assert live.clear()["driver"] is None


# --- a game that is deleted while the board shows it -------------------------------


def test_the_board_lets_go_of_a_deleted_game_and_keeps_its_moves(
    session: Session, game: Game, published: list[dict[str, Any]]
) -> None:
    """Still following it, the board would refuse a note about its position, and take the next
    imported game for this one: SQLite hands the highest id out again."""
    newest = session.scalars(select(Game).order_by(Game.id.desc())).first()
    assert newest is not None
    newest_id = newest.id
    live.show_positions(
        session,
        [{"game_id": newest_id, "ply": 2}, {"game_id": newest_id}, {"game_id": game.id}],
    )
    live.make_move("a2a4", by=live.OWNER)
    before = live.get_state()
    published.clear()

    games_service.delete_games(session, [newest_id])

    state = live.get_state()
    assert state["game_id"] is None
    kept = ("fen", "ply", "moves", "tree", "driver")
    assert [state[key] for key in kept] == [before[key] for key in kept]
    assert [event["game_id"] for event in published if event["event"] == "live.updated"] == [None]

    fresh = Game(
        source=Source.PGN,
        dedup_hash="new",
        pgn="",
        white_name="a",
        black_name="b",
        result=Result.UNKNOWN,
    )
    session.add(fresh)
    session.commit()
    assert fresh.id == newest_id
    note = notes_service.save_note(session, "still worth a word", from_live=True)
    assert (note.game_id, note.line_id) == (None, None)
    assert note.position_id is not None

    # The board queued behind it let go as well, and the one of a game that stayed did not.
    assert live.select_position(1)["game_id"] is None
    assert live.select_position(2)["game_id"] == game.id


def test_deleting_another_game_leaves_the_board_alone(
    session: Session, game: Game, published: list[dict[str, Any]]
) -> None:
    other = session.scalars(select(Game.id).where(Game.id != game.id)).first()
    live.show_game(session, game.id, ply=2)
    before = live.get_state()
    published.clear()

    games_service.delete_games(session, [other])

    assert live.get_state() == before
    assert [event for event in published if event["event"] == "live.updated"] == []
