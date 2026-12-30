"""The lines on the Board: what is kept when another move is played, going back into a side
line, taking one away, and taking all of them along as a PGN or in a note."""

from __future__ import annotations

import io
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import chess
import chess.pgn
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db.enums import NoteSource, Platform, Source
from backend.db.models import Account, Game
from backend.services import events as events_service
from backend.services import live, notes
from backend.services.import_service import run_import

FRENCH = "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
# A game's castling as chess960 writes it: the king takes its own rook.
CHESS960 = "bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w KQkq - 0 1"


@pytest.fixture(autouse=True)
def empty_board() -> Iterator[None]:
    events_service.clear_subscribers()
    live.clear()
    yield
    live.clear()
    events_service.clear_subscribers()


@pytest.fixture()
def game(session: Session, fixtures_dir: Path) -> Game:
    session.add(Account(platform=Platform.LICHESS, username="blunderbase", is_owner=True))
    session.commit()
    run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    stored = session.scalars(select(Game).order_by(Game.id)).first()
    assert stored is not None
    return stored


def play(*ucis: str) -> dict[str, Any]:
    for uci in ucis:
        live.make_move(uci, by=live.OWNER)
    return live.get_state()


def drawn(state: dict[str, Any] | None = None) -> dict[str, str | None]:
    """The tree as each move's SAN and the SAN of the move it follows, in payload order."""
    moves = (state or live.get_state())["tree"]
    named = {move["id"]: move["san"] for move in moves}
    return {move["san"]: named.get(move["parent"]) for move in moves}


def named(san: str) -> int:
    """The id of the one move on the board with this SAN."""
    [found] = [move["id"] for move in live.get_state()["tree"] if move["san"] == san]
    return found


def line() -> list[str]:
    return [move["san"] for move in live.get_state()["line_moves"]]


# --- side lines ------------------------------------------------------------


def test_another_move_keeps_the_line_it_leaves() -> None:
    play("e2e4", "e7e6", "d2d4")
    live.go_to(1)
    state = play("c7c5")
    assert drawn(state) == {"e4": None, "e6": "e4", "d4": "e6", "c5": "e4"}
    # The line the board is in is the new one, as an assistant reads it.
    assert line() == ["e4", "c5"]
    assert state["line_cursor"] == 2
    assert state["moves"] == ["e2e4", "c7c5"]
    assert state["at"] == named("c5")


def test_going_back_into_a_line_makes_it_the_one_the_board_steps_through() -> None:
    play("e2e4", "e7e6", "d2d4")
    live.go_to(1)
    play("c7c5", "g1f3")
    state = live.go_to_move(named("e6"))
    assert line() == ["e4", "e6", "d4"]
    assert state["line_cursor"] == 2
    assert state["fen"] == FRENCH
    assert state["driver"] == live.OWNER
    assert live.go_to(3)["last_move"] == "d2d4"


def test_a_move_that_is_there_already_is_not_drawn_twice() -> None:
    play("e2e4", "e7e6")
    live.go_to(1)
    play("c7c5")
    live.go_to(1)
    before = live.get_state()["tree"]
    assert play("e7e6")["tree"] == before
    live.go_to(0)
    live.play_line(["e2e4", "c7c5"])
    assert live.get_state()["tree"] == before


def test_a_line_that_was_taken_back_is_the_line_ahead_even_beside_the_main_one() -> None:
    play("e2e4", "e7e6")
    live.go_to(1)
    play("c7c5", "g1f3")
    live.go_to(0)
    assert line() == ["e4", "c5", "Nf3"]
    assert live.go_to(3)["last_move"] == "g1f3"


def test_a_game_stays_the_main_line_under_a_departure(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    other = "a2a3" if game.moves_uci[2] != "a2a3" else "h2h3"
    state = live.make_move(other)
    given = [move["uci"] for move in state["tree"] if move["given"]]
    assert given == list(game.moves_uci)
    assert state["ply"] == 2 and state["moves"] == [other]

    # Back on the game further down than where it was left: that is the game again.
    seventh = [move["id"] for move in state["tree"] if move["given"]][6]
    back = live.go_to_move(seventh)
    assert back["ply"] == 7 and back["moves"] == []
    assert len(back["line_moves"]) == len(game.moves_uci)


def test_the_rest_of_a_clicked_engine_line_goes_when_another_move_is_played() -> None:
    """Pressing Space down an engine's line would otherwise leave a side line at every move."""
    live.play_line(["e2e4", "e7e5", "g1f3", "b8c6"], stand=1)
    assert line() == ["e4", "e5", "Nf3", "Nc6"]
    live.play_line(["c7c5", "g1f3"], stand=1)
    assert drawn() == {"e4": None, "c5": "e4", "Nf3": "c5"}


def test_the_rest_of_an_engine_line_goes_after_a_step_back_too() -> None:
    """The engine's move, back, another one: nobody ever saw the moves behind the first."""
    live.play_line(["e2e4", "e7e5", "g1f3", "b8c6"], stand=1)
    live.go_to(0)
    # Trying the same move again is still being in that line.
    assert drawn(play("e2e4")) == {"e4": None, "e5": "e4", "Nf3": "e5", "Nc6": "Nf3"}
    live.go_to(0)
    assert drawn(play("d2d4")) == {"e4": None, "d4": None}
    # Beside a line that was walked, too, however far up the other move is played.
    play("d7d5")
    live.play_line(["c2c4", "e7e6", "b1c3"], stand=2)
    live.go_to(1)
    assert drawn(play("g8f6")) == {
        "e4": None, "d4": None, "d5": "d4", "c4": "d5", "e6": "c4", "Nf6": "d4",
    }


def test_an_engine_line_stays_as_far_as_it_was_walked() -> None:
    live.play_line(["e2e4", "e7e5", "g1f3", "b8c6"], stand=1)
    live.go_to(3)
    live.go_to(1)
    play("c7c5")
    assert drawn() == {"e4": None, "e5": "e4", "Nf3": "e5", "c5": "e4"}


def test_a_queued_position_keeps_its_side_lines(session: Session) -> None:
    live.show_positions(session, [{"fen": FRENCH}, {"fen": chess.STARTING_FEN}])
    play("d2d4")
    live.go_to(0)
    play("g1f3")
    live.select_position(1)
    assert live.get_state()["tree"] == []
    live.select_position(0)
    assert drawn() == {"d4": None, "Nf3": None}
    assert live.go_to_move(named("d4"))["last_move"] == "d2d4"


# --- taking lines away -----------------------------------------------------


def test_removing_the_line_the_board_is_in_steps_back_to_where_it_left() -> None:
    play("e2e4", "e7e6")
    live.go_to(1)
    play("c7c5", "g1f3")
    live.annotate(arrows=["d7d6"])
    state = live.remove_moves(named("c5"))
    assert drawn(state) == {"e4": None, "e6": "e4"}
    assert state["last_move"] == "e2e4"
    assert state["arrows"] == []
    assert line() == ["e4", "e6"]


def test_removing_another_line_leaves_the_board_where_it_is() -> None:
    play("e2e4", "e7e6")
    live.go_to(1)
    play("c7c5")
    live.annotate(arrows=["g1f3"])
    state = live.remove_moves(named("e6"))
    # The side line leads on now.
    assert drawn(state) == {"e4": None, "c5": "e4"}
    assert state["last_move"] == "c7c5"
    assert state["arrows"] != []


def test_removing_what_follows_a_move_keeps_the_move() -> None:
    play("e2e4", "e7e6", "d2d4")
    live.go_to(2)
    play("g1f3", "d7d5")
    state = live.remove_moves(named("e6"), after=True)
    assert drawn(state) == {"e4": None, "e6": "e4"}
    assert state["fen"] == FRENCH
    assert state["line_cursor"] == 2


def test_the_moves_of_the_game_on_the_board_stay(session: Session, game: Game) -> None:
    state = live.show_game(session, game.id, ply=3)
    for after in (False, True):
        with pytest.raises(live.LiveRequestError, match="cannot be removed"):
            live.remove_moves(state["tree"][1]["id"], after=after)
    assert live.get_state() == state


def test_a_move_of_a_board_that_was_replaced_is_refused() -> None:
    play("e2e4")
    gone = named("e4")
    live.show_position(FRENCH)
    play("d2d4")
    before = live.get_state()
    for attempt in (live.go_to_move, live.remove_moves):
        for move_id in (gone, 0):
            with pytest.raises(live.LiveRequestError, match="not on the board any more"):
                attempt(move_id)
    assert live.get_state() == before
    live.clear()
    with pytest.raises(live.NoLivePositionError):
        live.go_to_move(gone)


# --- in and out as PGN -----------------------------------------------------


def test_a_pasted_pgn_keeps_its_side_lines() -> None:
    state = live.set_up("1. e4 {best} e6 (1... c5 2. Nf3 (2. c3 a6) d6) 2. d4 d5 *")
    assert drawn(state) == {
        "e4": None, "e6": "e4", "d4": "e6", "d5": "d4",
        "c5": "e4", "Nf3": "c5", "d6": "Nf3", "c3": "c5", "a6": "c3",
    }
    assert state["line_cursor"] == 4 and state["ply"] == 4
    assert [move["san"] for move in state["tree"] if move["given"]] == ["e4", "e6", "d4", "d5"]
    assert live.go_to_move(named("Nf3"))["moves"] == ["c7c5", "g1f3"]


def test_a_side_line_that_opens_with_the_main_move_is_a_side_line() -> None:
    state = live.set_up("1. e4 ( 1. e4 c5 2. Nf3 ) 1... e5 2. d4 *")
    assert drawn(state) == {"e4": None, "e5": "e4", "d4": "e5", "c5": "e4", "Nf3": "c5"}
    assert [move["san"] for move in state["tree"] if move["given"]] == ["e4", "e5", "d4"]
    beside = live.go_to_move(named("c5"))
    assert beside["ply"] == 1 and beside["moves"] == ["c7c5"]
    assert drawn(live.remove_moves(named("c5"))) == {"e4": None, "e5": "e4", "d4": "e5"}


def test_the_pgn_that_comes_out_goes_back_in() -> None:
    pasted = (
        '[Event "Casual"]\n[White "Anna"]\n[Black "Ben"]\n[Result "1-0"]\n\n'
        "1. e4 e6 ( 1... c5 2. Nf3 ( 2. c3 ) 2... d6 ) 2. d4 d5 1-0"
    )
    first = drawn(live.set_up(pasted))
    written = live.pgn()
    assert '[White "Anna"]' in written
    assert "1. e4 e6 ( 1... c5 2. Nf3 ( 2. c3 ) 2... d6 ) 2. d4 d5 1-0" in written
    assert drawn(live.set_up(written)) == first


def test_the_pgn_of_a_set_up_position_starts_from_it() -> None:
    live.show_position(FRENCH)
    play("d2d4")
    live.go_to(0)
    play("g1f3")
    read = chess.pgn.read_game(io.StringIO(live.pgn()))
    assert read is not None
    assert read.headers["FEN"] == FRENCH
    assert [node.move.uci() for node in read.variations] == ["d2d4", "g1f3"]


def test_the_pgn_of_a_game_names_its_players(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    live.make_move("a2a3")
    read = chess.pgn.read_game(io.StringIO(live.pgn()))
    assert read is not None
    assert read.headers["White"] == game.white_name
    assert read.headers["Result"] == str(game.result)
    assert [move.uci() for move in read.mainline_moves()] == list(game.moves_uci)
    assert len(read.next().next().variations) == 2


def test_an_empty_board_has_no_pgn() -> None:
    with pytest.raises(live.NoLivePositionError):
        live.pgn()


def test_a_null_move_in_a_pasted_variation_is_a_move_like_any_other() -> None:
    """ChessBase writes one where an analysis asks what a side threatens."""
    live.set_up("1. e4 e5 ( 1... -- 2. d4 ) 2. Nf3 *")
    state = live.go_to_move(named("d4"))
    assert state["movetext"] == "1. e4 -- 2. d4"
    assert "( 1... -- 2. d4 )" in live.pgn()


def test_a_chess960_castling_survives_stepping_and_the_copy() -> None:
    live.set_up(f'[Variant "Chess960"]\n[SetUp "1"]\n[FEN "{CHESS960}"]\n\n1. g3 g6 *')
    state = play("f1g1")
    assert state["line_moves"][-1] == {"uci": "f1g1", "san": "O-O"}
    live.go_to(0)
    assert live.go_to(3)["fen"] == state["fen"]
    assert '[Variant "Chess960"]' in live.pgn()
    assert "2. O-O" in live.pgn()


def test_a_deep_and_bushy_paste_is_set_up_whole() -> None:
    """Hundreds of moves deep, a branch at every one: nothing here may recurse."""
    root = chess.pgn.Game()
    node: chess.pgn.GameNode = root
    for ply in range(400):
        moves = ("g1f3", "g8f6", "f3g1", "f6g8")
        others = ("b1c3", "b8c6", "b1c3", "b8c6")
        after = node.add_variation(chess.Move.from_uci(moves[ply % 4]))
        node.add_variation(chess.Move.from_uci(others[ply % 4]))
        node = after
    state = live.set_up(str(root))
    assert len(state["tree"]) == 800
    assert state["line_cursor"] == 400


# --- in a note -------------------------------------------------------------


def test_the_moves_are_written_down_as_far_as_the_board() -> None:
    play("e2e4", "e7e6", "d2d4", "d7d5")
    assert live.go_to(3)["movetext"] == "1. e4 e6 2. d4"
    assert live.show_position(FRENCH)["movetext"] == ""
    assert play("d2d4", "d7d5")["movetext"] == "2. d4 d5"
    live.show_position(FRENCH.replace(" w ", " b "))
    assert play("d7d5", "d2d4")["movetext"] == "2... d5 3. d4"


def test_a_note_without_a_game_keeps_the_moves_in_its_words(session: Session) -> None:
    play("e2e4", "e7e6", "d2d4")
    note = notes.save_note(session, "aim for this", from_live=True, live_moves=True)
    assert note.text == "aim for this\n\n1. e4 e6 2. d4"
    assert note.game_id is None and note.line is None
    assert note.source is NoteSource.LIVE
    # The moves alone are something to write down; a position nobody has moved on is not.
    assert notes.save_note(session, "", from_live=True, live_moves=True).text == "1. e4 e6 2. d4"
    live.show_position(FRENCH)
    assert notes.save_note(session, "here", from_live=True, live_moves=True).text == "here"
    with pytest.raises(ValueError, match="needs text"):
        notes.save_note(session, "", from_live=True, live_moves=True)


def test_the_boards_own_form_says_the_moves_itself(session: Session) -> None:
    play("e2e4")
    assert notes.save_note(session, "no moves, please", from_live=True).text == "no moves, please"


def test_a_note_on_a_game_keeps_the_moves_as_a_line_of_it(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    live.make_move("a2a3")
    note = notes.save_note(session, "slow", from_live=True, live_moves=True)
    assert note.text == "slow"
    assert note.line is not None and note.line.moves == ["a2a3"]


def test_the_boards_moves_are_not_put_on_another_game(session: Session, game: Game) -> None:
    live.set_up("1. e4 e6 2. d4")
    play("d7d5")
    note = notes.save_note(session, "compare", from_live=True, live_moves=True, game_id=game.id)
    assert note.game_id == game.id
    assert note.line is None and note.ply is None
    # No line of that game can hold them, and they are not dropped either.
    assert note.text == "compare\n\n1. e4 e6 2. d4 d5"


def test_naming_the_boards_own_position_is_still_the_board(session: Session, game: Game) -> None:
    """An assistant that has just read the board hands its FEN back with the note."""
    fen = play("e2e4", "e7e6")["fen"]
    note = notes.save_note(session, "T", from_live=True, live_moves=True, fen=fen)
    assert note.text == "T\n\n1. e4 e6"
    assert note.position is not None

    live.show_game(session, game.id, ply=2)
    fen = live.make_move("a2a3")["fen"]
    note = notes.save_note(session, "slow", from_live=True, live_moves=True, fen=fen)
    assert note.text == "slow"
    assert note.game_id == game.id and note.ply == 3
    assert note.line is not None and note.line.moves == ["a2a3"]


def test_the_moves_are_written_under_a_note_on_another_position(session: Session) -> None:
    play("e2e4", "e7e6")
    elsewhere = chess.STARTING_FEN
    note = notes.save_note(session, "T", from_live=True, live_moves=True, fen=elsewhere)
    assert note.text == "T\n\n1. e4 e6"
    assert note.position is not None
    assert note.position.fen == chess.Board(elsewhere).epd()


def test_a_line_given_with_the_board_is_one_of_its_game(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    live.make_move("a2a3")
    # The board's own moves, as `moves` and `ply` say them: nothing is left to write down.
    own = {"game_id": None, "base_ply": 2, "moves": ["a2a3"]}
    note = notes.save_note(session, "slow", from_live=True, live_moves=True, line=own)
    assert note.text == "slow"
    assert note.game_id == game.id and note.ply == 3
    # Another line: the note is on that one, so its position is too, and it says the board's.
    other = {"game_id": None, "base_ply": 2, "moves": ["h2h3"]}
    note = notes.save_note(session, "or this", from_live=True, live_moves=True, line=other)
    assert note.line is not None and note.line.moves == ["h2h3"]
    assert note.position is not None and note.position.fen != live.get_state()["fen"]
    assert note.text.startswith("or this\n\n1. ") and note.text.endswith("2. a3")


def test_a_line_given_with_a_board_without_a_game_is_refused(session: Session) -> None:
    play("e2e4")
    line = {"game_id": None, "base_ply": 1, "moves": ["e7e6"]}
    with pytest.raises(ValueError, match="needs the game_id"):
        notes.save_note(session, "T", from_live=True, live_moves=True, line=line)
