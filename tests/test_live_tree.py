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
from backend.services import games as games_service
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
    for attempt in (live.go_to_move, live.remove_moves, live.promote_line):
        for move_id in (gone, 0):
            with pytest.raises(live.LiveRequestError, match="not on the board any more"):
                attempt(move_id)
    assert live.get_state() == before
    live.clear()
    with pytest.raises(live.NoLivePositionError):
        live.go_to_move(gone)


# --- another main line -----------------------------------------------------


def test_a_promoted_side_line_is_the_main_line_and_the_old_one_stands_beside_it() -> None:
    play("e2e4", "e7e6", "d2d4")
    live.go_to(1)
    play("c7c5", "g1f3")
    live.annotate(arrows=["d7d6"])
    state = live.promote_line(named("Nf3"))
    assert list(drawn(state).items()) == [
        ("e4", None), ("c5", "e4"), ("Nf3", "c5"), ("e6", "e4"), ("d4", "e6"),
    ]
    # The board has not moved, so what is drawn on it still belongs there.
    assert state["last_move"] == "g1f3"
    assert state["arrows"] != []
    assert "1. e4 c5 ( 1... e6 2. d4 ) 2. Nf3 *" in live.pgn()


def test_a_side_line_of_a_side_line_goes_all_the_way_up() -> None:
    live.set_up("1. e4 e6 (1... c5 2. Nf3 (2. c3 d5) d6) 2. d4 *")
    live.promote_line(named("d5"))
    assert "1. e4 c5 ( 1... e6 2. d4 ) 2. c3 ( 2. Nf3 d6 ) 2... d5 *" in live.pgn()


def test_forward_takes_the_new_main_line_but_not_out_of_the_line_the_board_is_in() -> None:
    play("e2e4", "e7e6", "d2d4")
    live.go_to(1)
    play("c7c5")
    live.go_to_move(named("d4"))
    live.promote_line(named("c5"))
    assert line() == ["e4", "e6", "d4"]
    # Taken back, the line that was left is still the one ahead.
    live.go_to(1)
    assert line() == ["e4", "e6", "d4"]
    # Standing at the fork, the line that is promoted is.
    live.promote_line(named("c5"))
    assert line() == ["e4", "c5"]


def test_the_rest_of_an_engine_line_stays_once_it_is_the_main_line() -> None:
    play("e2e4", "e7e6")
    live.go_to(1)
    live.play_line(["c7c5", "g1f3", "d7d6"], stand=1, by=live.OWNER)
    live.promote_line(named("c5"))
    live.go_to(1)
    play("e7e5")
    assert drawn()["d6"] == "Nf3"


def test_a_game_can_stand_aside_and_come_back(session: Session, game: Game) -> None:
    shown = live.show_game(session, game.id, ply=1)
    other = "a7a6" if shown["tree"][1]["uci"] != "a7a6" else "h7h6"
    mine = live.make_move(other, by=live.OWNER)["at"]
    aside = live.promote_line(mine)
    assert aside["tree"][1]["id"] == mine
    assert (aside["game_id"], aside["ply"], aside["moves"]) == (game.id, 1, [other])
    # The game's own moves still cannot be removed, and still lead back to it.
    given = shown["tree"][1]["id"]
    with pytest.raises(live.LiveRequestError, match="cannot be removed"):
        live.remove_moves(given)
    assert live.go_to_move(given)["ply"] == 2
    back = live.promote_line(given)["tree"]
    assert [move["id"] for move in back if move["given"]] == [m["id"] for m in shown["tree"]]
    assert back[1]["id"] == given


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


# --- on and off the board --------------------------------------------------

BUSHY = "1. e4 e6 (1... c5 2. Nf3 (2. c3 d5) d6) 2. d4 d5 *"


def test_a_note_opens_the_whole_board_it_was_saved_from(session: Session) -> None:
    live.set_up(f'[White "Anna"]\n\n{BUSHY}')
    live.go_to_move(named("c3"))
    live.annotate(arrows=["d2d4:red"])
    before, written = live.get_state(), live.pgn()
    note = notes.save_note(session, "both ways", from_live=True)
    assert notes.note_payload(session, note)["has_board"] is True
    live.show_position(FRENCH)

    after = live.open_board(session, note_id=note.id)
    assert drawn(after) == drawn(before)
    assert live.pgn() == written
    for kept in ("fen", "root_fen", "ply", "moves", "line_cursor", "arrows", "movetext"):
        assert after[kept] == before[kept], kept
    assert after["driver"] == live.OWNER


def test_a_promoted_line_and_a_chess960_board_come_back_too(session: Session) -> None:
    live.set_up(f'[Variant "Chess960"]\n[SetUp "1"]\n[FEN "{CHESS960}"]\n\n1. g3 g6 *')
    play("f1g1")
    live.go_to(0)
    play("a2a3")
    live.promote_line(named("a3"))
    before, written = live.get_state(), live.pgn()
    note = notes.save_note(session, "x", from_live=True)
    live.clear()
    after = live.open_board(session, note_id=note.id)
    assert (after["fen"], live.pgn()) == (before["fen"], written)
    assert live.go_to_move(named("O-O"))["fen"]


def test_a_note_on_a_game_follows_it_again_until_the_game_is_gone(
    session: Session, game: Game
) -> None:
    live.show_game(session, game.id, ply=2)
    play("a2a3")
    note = notes.save_note(session, "a quiet one", from_live=True)
    live.clear()
    state = live.open_board(session, note_id=note.id)
    assert (state["game_id"], state["ply"], state["moves"]) == (game.id, 2, ["a2a3"])
    assert len(state["game_positions"]) == game.ply_count + 1

    # Its id can be handed out again, so a note must not go by it.
    games_service.delete_games(session, [game.id])
    session.expire_all()
    state = live.open_board(session, note_id=note.id)
    assert (state["game_id"], state["ply"], state["moves"]) == (None, 2, ["a2a3"])


def test_a_note_about_another_position_does_not_take_the_board_along(session: Session) -> None:
    play("e2e4", "c7c5")
    note = notes.save_note(session, "elsewhere", fen=FRENCH, from_live=True)
    assert note.board is None and note.has_board is False
    assert live.open_board(session, note_id=note.id)["fen"] == FRENCH.replace("0 2", "0 1")


def test_a_note_from_the_boards_note_box_keeps_the_board_where_it_was_written(
    session: Session,
) -> None:
    """It is saved when the box is left, and by then the board may stand somewhere else."""
    live.set_up(BUSHY)
    about = live.go_to_move(named("c3"))["fen"]
    before = drawn()
    live.go_to_move(named("e6"))
    first = notes.save_note(session, "the Alapin", fen=about, keep_board=True)
    assert (first.source, first.game_id, first.text) == (NoteSource.WEB, None, "the Alapin")
    # A remark on one position: the board is not that note's to update.
    assert first.has_board and live.get_state()["note_id"] is None

    live.clear()
    after = live.open_board(session, note_id=first.id)
    assert (after["fen"], drawn(after)) == (about, before)


def test_the_note_box_of_a_board_that_has_been_replaced_saves_the_words(session: Session) -> None:
    live.set_up(BUSHY)
    about = live.get_state()["fen"]
    live.clear()
    assert not notes.save_note(session, "gone", fen=about, keep_board=True).has_board
    play("a2a3")
    assert not notes.save_note(session, "gone", fen=about, keep_board=True).has_board
    assert live.get_state()["note_id"] is None


def test_a_note_on_a_line_of_the_boards_game_keeps_both(session: Session, game: Game) -> None:
    live.show_game(session, game.id, ply=2)
    fen = play("a2a3")["fen"]
    live.go_to(0)
    line = {"game_id": game.id, "base_ply": 2, "moves": ["a2a3"]}
    note = notes.save_note(
        session, "", symbols=["?"], game_id=game.id, line=line, ply=3, fen=fen, keep_board=True
    )
    assert (note.ply, note.line.moves, note.symbols) == (3, ["a2a3"], ["?"])
    live.clear()
    state = live.open_board(session, note_id=note.id)
    assert (state["game_id"], state["ply"], state["moves"]) == (game.id, 2, ["a2a3"])


def test_a_note_from_a_game_opens_the_game_at_its_move(session: Session, game: Game) -> None:
    on_move = notes.save_note(session, "here", game_id=game.id, ply=3)
    state = live.open_board(session, note_id=on_move.id)
    assert (state["game_id"], state["ply"], state["moves"]) == (game.id, 3, [])
    line = {"game_id": game.id, "base_ply": 2, "moves": ["a2a3", "a7a6"]}
    in_line = notes.save_note(session, "there", line=line, ply=3)
    state = live.open_board(session, note_id=in_line.id)
    assert (state["ply"], state["moves"], state["line_cursor"]) == (2, ["a2a3"], 3)
    assert line_ucis(state)[-1] == "a7a6"


def line_ucis(state: dict[str, Any]) -> list[str]:
    return [move["uci"] for move in state["line_moves"]]


def test_a_game_opens_with_its_lines_at_the_move_it_was_left_at(
    session: Session, game: Game
) -> None:
    lines = [
        {"base_ply": 2, "moves": ["a2a3", "a7a6", "b2b3"]},
        # Older than its game: as far as it plays, which here is one move.
        {"base_ply": 4, "moves": ["h2h3", "h2h3"]},
    ]
    state = live.open_board(
        session, game_id=game.id, ply=2, moves=["a2a3", "a7a6"], lines=lines
    )
    assert (state["game_id"], state["ply"], state["moves"]) == (game.id, 2, ["a2a3", "a7a6"])
    assert line_ucis(state)[-1] == "b2b3"
    assert sum(not move["given"] for move in state["tree"]) == 4
    # On the game itself, forward goes on along the game and not into a line.
    state = live.open_board(session, game_id=game.id, ply=2, lines=lines)
    assert line_ucis(state) == list(game.moves_uci)
    assert state["driver"] == live.OWNER


def test_a_position_opens_with_the_moves_that_led_to_it(session: Session) -> None:
    state = live.open_board(session, moves=["e2e4", "e7e6"])
    assert state["fen"] == FRENCH
    # They are the owner's own moves here, so they can be taken away again.
    assert not any(move["given"] for move in state["tree"])
    assert live.open_board(session, fen=FRENCH, moves=["d2d4"])["root_fen"] == FRENCH
    model = live.open_board(session, pgn="1. e4 e6 2. d4 *", ply=1)
    assert (model["ply"], model["last_move"]) == (1, "e2e4")


def test_what_cannot_be_opened_leaves_the_board_alone(session: Session, game: Game) -> None:
    before = play("e2e4")
    loose = notes.save_note(session, "about nothing")
    for wanted, error in (
        ({"note_id": loose.id}, live.LiveRequestError),
        ({"note_id": 999}, live.UnknownLiveNoteError),
        ({"game_id": 999}, live.UnknownLiveGameError),
        ({"game_id": game.id, "ply": 999}, live.LiveRequestError),
        ({"fen": "nonsense"}, live.LiveRequestError),
    ):
        with pytest.raises(error):
            live.open_board(session, **wanted)
    assert live.get_state() == before


def test_the_export_carries_the_lines_of_a_notes_board(session: Session, game: Game) -> None:
    live.set_up(BUSHY)
    live.go_to_move(named("c3"))
    free = notes.save_note(session, "mine", from_live=True)
    text = " ".join(notes.export_pgn(session, [free]).split())
    assert "1. e4 e6 ( 1... c5 2. Nf3 ( 2. c3 { mine } 2... d5 ) 2... d6 ) 2. d4 d5" in text

    live.show_game(session, game.id, ply=2)
    play("a2a3")
    live.go_to(2)
    play("h2h3")
    on_game = notes.save_note(session, "or this", from_live=True)
    read = chess.pgn.read_game(io.StringIO(notes.export_pgn(session, [on_game])))
    assert read is not None
    played = read.next().next()
    assert {node.move.uci() for node in played.variations[1:]} == {"a2a3", "h2h3"}
    assert played.variation(chess.Move.from_uci("h2h3")).comment == "or this"


# --- the note a board belongs to ------------------------------------------


def saved(state: dict[str, Any]) -> tuple[int | None, bool]:
    return state["note_id"], state["note_saved"]


def test_a_board_knows_whether_its_note_has_all_of_it(session: Session) -> None:
    assert saved(live.set_up(BUSHY)) == (None, False)
    live.go_to_move(named("c3"))
    note = notes.save_note(session, "mine", from_live=True)
    assert saved(live.get_state()) == (note.id, True)

    # Stepping about changes nothing, nor does playing what is there already.
    live.go_to(0)
    assert saved(play("e2e4")) == (note.id, True)
    assert saved(play("g8f6")) == (note.id, False)
    assert saved(live.remove_moves(named("Nf6"))) == (note.id, True)
    assert saved(live.promote_line(named("c5"))) == (note.id, False)
    # Something else on the board is not that note's any more.
    assert saved(live.show_position(FRENCH)) == (None, False)
    assert saved(live.open_board(session, note_id=note.id)) == (note.id, True)
    assert saved(live.clear()) == (None, False)


def test_updating_a_note_keeps_its_words_and_the_move_it_is_about(session: Session) -> None:
    live.set_up(BUSHY)
    about = live.go_to_move(named("c3"))["fen"]
    note = notes.save_note(session, "mine", from_live=True)
    position = note.position_id
    live.clear()
    live.open_board(session, note_id=note.id)
    live.go_to(0)
    play("c2c4", "e7e5")
    written = live.pgn()

    assert notes.update_board(session).id == note.id
    assert saved(live.get_state()) == (note.id, True)
    # The owner is left where they were.
    assert live.get_state()["last_move"] == "e7e5"
    live.clear()
    state = live.open_board(session, note_id=note.id)
    assert (state["fen"], live.pgn()) == (about, written)
    assert (note.text, note.position_id) == ("mine", position)
    assert len(notes.search_notes(session)) == 1


def test_a_note_whose_move_is_gone_from_its_board(session: Session) -> None:
    live.set_up("1. e4 *")
    play("c7c5", "g1f3")
    note = notes.save_note(session, "about Nf3", from_live=True)
    live.remove_moves(named("c5"))
    notes.update_board(session)
    # What it says is not written at another move.
    text = notes.export_pgn(session, [note])
    assert "{ about Nf3 }" in " ".join(text.split())
    assert "1. e4" not in text
    assert [move["san"] for move in live.open_board(session, note_id=note.id)["tree"]] == ["e4"]


def test_a_note_written_in_a_game_takes_the_board_when_it_is_updated(
    session: Session, game: Game
) -> None:
    note = notes.save_note(session, "here", game_id=game.id, ply=2)
    assert saved(live.open_board(session, note_id=note.id)) == (note.id, True)
    play("a2a3")
    notes.update_board(session)
    state = live.open_board(session, note_id=note.id)
    assert (state["game_id"], state["ply"], state["moves"]) == (game.id, 2, [])
    assert "a2a3" in [move["uci"] for move in state["tree"]]


def test_a_board_has_no_note_to_update(session: Session) -> None:
    play("e2e4")
    # The assistant's note keeps the board, but does not make it the owner's to update.
    kept = notes.save_note(session, "x", source=NoteSource.MCP, from_live=True)
    assert kept.has_board
    with pytest.raises(ValueError, match="does not belong"):
        notes.update_board(session)
    # One that is deleted lets go of the board.
    note = notes.save_note(session, "y", from_live=True)
    notes.delete_note(session, note.id)
    assert saved(live.get_state()) == (None, False)


# --- the notes on its moves -----------------------------------------------------


def listed(session: Session) -> list[tuple[str | None, str]]:
    """The Board's notes as the SAN each stands at and its words."""
    sans = {move["id"]: move["san"] for move in live.get_state()["tree"]}
    return [
        (sans.get(row["move_id"]), row["note"]["text"]) for row in notes.board_notes(session)
    ]


def test_the_notes_on_every_move_are_listed_as_the_moves_are_read(session: Session) -> None:
    assert notes.board_notes(session) == []
    live.set_up("1. e4 e5 (1... c5 2. Nf3 (2. c3)) (1... e6) 2. Bc4 *")
    for san in ("Bc4", "c3", "Nf3", "e6", "c5", "e5"):
        notes.save_note(session, san, fen=live.go_to_move(named(san))["fen"], keep_board=True)
    notes.save_note(session, "start", fen=chess.STARTING_FEN)
    notes.save_note(session, "elsewhere", fen=chess.Board("8/8/8/8/8/4k3/8/4K3 w - - 0 1").fen())

    in_order = ["e5", "c5", "Nf3", "c3", "e6", "Bc4"]
    assert listed(session) == [(None, "start"), *((san, san) for san in in_order)]
    # Wherever the board stands.
    live.go_to(0)
    assert [san for san, _ in listed(session)] == [None, *in_order]
    live.remove_moves(named("c5"))
    assert [san for san, _ in listed(session)] == [None, "e5", "e6", "Bc4"]
    # With nothing on it, the board shows the starting position.
    live.clear()
    assert listed(session) == [(None, "start")]


def test_the_games_own_notes_keep_their_symbols(session: Session, game: Game) -> None:
    mine = notes.save_note(session, "", symbols=["?"], game_id=game.id, ply=2)
    live.open_board(session, game_id=game.id, ply=2)
    fen = live.get_state()["fen"]
    free = notes.save_note(session, "about the position", fen=fen)
    rows = {row["note"]["id"]: row for row in notes.board_notes(session)}
    assert set(rows) == {mine.id, free.id}
    assert (rows[mine.id]["note"]["symbols"], rows[mine.id]["note"]["scope"]) == (["?"], "game")
    assert rows[free.id]["note"]["scope"] == "position"

    # Without the game, a mark says nothing and the words still do.
    live.show_position(fen)
    assert [row["note"]["id"] for row in notes.board_notes(session)] == [free.id]
