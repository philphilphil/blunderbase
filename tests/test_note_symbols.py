"""Symbols and drawings on notes: what may be written, where it shows, and what leaves.

The rule most of this is about is that a symbol judges one move of one game. Text and
drawings are about a position and surface wherever it does; a symbol on any other move
would be the owner saying something they never said.
"""

from __future__ import annotations

import io
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import chess
import chess.pgn
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db.enums import Platform, Source
from backend.db.models import Account, AppSetting, Game, Line, Note
from backend.services import app_settings, correspondence, explorer, note_symbols, notes
from backend.services import games as games_service
from backend.services import live as live_service
from backend.services.import_service import run_import
from backend.services.position_knowledge import position_knowledge

OWNER = "blunderbase"
AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
ENDGAME_FEN = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 4 30"
ARROW = {"orig": "e2", "dest": "e4", "brush": "green"}
CIRCLE = {"orig": "d5", "dest": None, "brush": "red"}

# An annotated game from another program: a verdict, an observation, arrows and words.
ANNOTATED_PGN = """[Event "Annotated"]
[Site "https://lichess.org/an000001"]
[Date "2026.03.01"]
[White "blunderbase"]
[Black "somebody"]
[Result "1-0"]

1. e4 $1 $14 { [%cal Gd2d4,Rg1f3] a good start [%clk 0:05:00] } 1... e5 $2 2. Nf3 $7 1-0
"""


@pytest.fixture()
def games(session: Session, fixtures_dir: Path) -> dict[str, Game]:
    """The six fixture games. qg000001 opens 1. e4 e5 2. Nf3 Nc6 3. Bb5."""
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    job = run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"))
    assert job.games_imported == 6, job.errors
    return {game.source_id: game for game in session.scalars(select(Game))}


@pytest.fixture()
def game(games: dict[str, Game]) -> Game:
    return games["qg000001"]


def shown(session: Session, note: Note) -> list[str]:
    return notes.note_payload(session, note)["symbols"]


def exported(session: Session, *, fmt: str = "pgn") -> str:
    return notes.export_notes(session, notes.search_notes(session), fmt=fmt)


def parse(document: str) -> list[chess.pgn.Game]:
    stream = io.StringIO(document)
    found = []
    while (entry := chess.pgn.read_game(stream)) is not None:
        assert not entry.errors
        found.append(entry)
    return found


def arrows(node: chess.pgn.GameNode) -> set[str]:
    return {arrow.pgn() for arrow in node.arrows()}


# --- the vocabulary ------------------------------------------------------------


@pytest.mark.parametrize(
    ("given", "stored"),
    [
        (["!"], ["!"]),
        # A move is one thing: the last verdict given is the one that stands.
        (["!", "?"], ["?"]),
        (["?", "!", "□"], ["□"]),
        (["=", "±"], ["±"]),
        # Observations add up, repeats fold, and the order is the vocabulary's.
        (["⊕", "→", "→", "±", "!?"], ["!?", "±", "→", "⊕"]),
        ([" ! ", ""], ["!"]),
        # What a keyboard writes for the two signs with a real minus in them.
        (["+-"], ["+\u2212"]),
        (["-+"], ["\u2212+"]),
        (["+-", "+\u2212"], ["+\u2212"]),
        ([], []),
    ],
)
def test_symbols_are_stored_one_way(session: Session, given: list[str], stored: list[str]) -> None:
    assert note_symbols.clean_symbols(session, given) == stored


def test_own_symbols_follow_the_shared_ones_in_the_order_given(session: Session) -> None:
    note_symbols.set_own_symbols(
        session, [{"sign": "★", "meaning": "Pretty"}, {"sign": "♨", "meaning": "Hot"}]
    )
    assert note_symbols.clean_symbols(session, ["♨", "N", "★", "!", "♨"]) == ["!", "N", "♨", "★"]


def test_a_symbol_nobody_defined_is_refused(session: Session) -> None:
    with pytest.raises(ValueError, match="unknown symbol '★'"):
        note_symbols.clean_symbols(session, ["★"])
    assert note_symbols.clean_symbols(session, ["★"], carried=["★"]) == ["★"]


def test_a_note_takes_twelve_symbols(session: Session) -> None:
    own = [{"sign": f"x{index}", "meaning": "One of many"} for index in range(13)]
    note_symbols.set_own_symbols(session, own)
    signs = [entry["sign"] for entry in own]
    assert len(note_symbols.clean_symbols(session, signs[:12])) == 12
    with pytest.raises(ValueError, match="at most 12 symbols"):
        note_symbols.clean_symbols(session, signs)


def test_shapes_are_checked_and_fold(session: Session) -> None:
    again = {**ARROW, "brush": "blue"}
    home = {"orig": "d5", "dest": "d5", "brush": "red"}
    assert note_symbols.clean_shapes([ARROW, CIRCLE, again, home]) == [again, CIRCLE]

    for wrong in (
        {**ARROW, "orig": "e9"},
        {**ARROW, "dest": "z1"},
        {**ARROW, "brush": "purple"},
        {"dest": "e4", "brush": "green"},
    ):
        with pytest.raises(ValueError):
            note_symbols.clean_shapes([wrong])

    squares = [chess.square_name(square) for square in chess.SQUARES]
    many = [{"orig": square, "dest": None, "brush": "green"} for square in squares]
    assert len(note_symbols.clean_shapes(many)) == 64
    with pytest.raises(ValueError, match="at most 64"):
        note_symbols.clean_shapes([*many, ARROW])


# --- the owner's own ------------------------------------------------------------


def test_own_symbols_are_kept_replaced_and_cleared(session: Session) -> None:
    assert note_symbols.own_symbols(session) == []
    star = {"sign": "★", "meaning": "Pretty"}
    kept = note_symbols.set_own_symbols(session, [{"sign": " ★ ", "meaning": "  Pretty "}])
    assert kept == note_symbols.own_symbols(session) == [star]

    other = {"sign": "TT", "meaning": "Trap"}
    assert note_symbols.set_own_symbols(session, [other, star]) == [other, star]
    assert note_symbols.set_own_symbols(session, []) == []
    assert session.scalar(select(AppSetting).where(AppSetting.key == "note_symbols")) is None


@pytest.mark.parametrize(
    "entries",
    [
        [{"sign": "", "meaning": "Nothing"}],
        [{"sign": "four", "meaning": "Too long"}],
        [{"sign": "a b", "meaning": "A space"}],
        [{"sign": "★", "meaning": " "}],
        [{"sign": "★", "meaning": "x" * 41}],
        # One of the shared ones, spelled either way.
        [{"sign": "!", "meaning": "Loud"}],
        [{"sign": "+-", "meaning": "Winning"}],
        [{"sign": "★", "meaning": "One"}, {"sign": "★", "meaning": "Two"}],
        [{"sign": f"x{index}", "meaning": "Many"} for index in range(25)],
    ],
)
def test_an_own_symbol_that_cannot_be_one_changes_nothing(
    session: Session, entries: list[dict[str, str]]
) -> None:
    before = note_symbols.set_own_symbols(session, [{"sign": "☂", "meaning": "Rain"}])
    with pytest.raises(ValueError):
        note_symbols.set_own_symbols(session, entries)
    assert note_symbols.own_symbols(session) == before


def test_a_row_edited_by_hand_is_read_for_what_is_usable(session: Session) -> None:
    good = {"sign": "★", "meaning": "Pretty"}
    session.add(AppSetting(key=app_settings.NOTE_SYMBOLS, value=[good, "junk", {"sign": "!"}]))
    session.commit()
    assert note_symbols.own_symbols(session) == [good]


def test_pins_start_with_a_few_and_are_the_owners_from_then_on(session: Session) -> None:
    assert note_symbols.pinned_symbols(session) == list(note_symbols.DEFAULT_PINS)
    assert note_symbols.set_pinned_symbols(session, ["+-", "□", "+−"]) == ["+−", "□"]
    # None pinned is a choice, and does not bring the first few back.
    assert note_symbols.set_pinned_symbols(session, []) == []
    assert note_symbols.pinned_symbols(session) == []


def test_a_pin_goes_with_the_own_symbol_it_is_for(session: Session) -> None:
    note_symbols.set_own_symbols(session, [{"sign": "★", "meaning": "Pretty"}])
    assert note_symbols.set_pinned_symbols(session, ["★", "="]) == ["★", "="]
    note_symbols.set_own_symbols(session, [])
    assert note_symbols.pinned_symbols(session) == ["="]


@pytest.mark.parametrize("signs", [["☂"], ["!"], [f"x{index}" for index in range(13)]])
def test_a_pin_that_cannot_be_one_changes_nothing(session: Session, signs: list[str]) -> None:
    note_symbols.set_pinned_symbols(session, ["="])
    with pytest.raises(ValueError):
        note_symbols.set_pinned_symbols(session, signs)
    assert note_symbols.pinned_symbols(session) == ["="]


def test_removing_an_own_symbol_leaves_the_notes_that_carry_it(
    session: Session, game: Game
) -> None:
    note_symbols.set_own_symbols(session, [{"sign": "★", "meaning": "Pretty"}])
    note = notes.save_note(session, "look", game_id=game.id, ply=5, symbols=["★"])
    note_symbols.set_own_symbols(session, [])

    assert shown(session, note) == ["★"]
    # An edit that sends it back is an edit, not a new use of an unknown sign.
    assert notes.update_note(session, note.id, symbols=["★", "!"]).symbols == ["!", "★"]
    assert notes.list_symbols(session) == [
        {"symbol": "!", "notes": 1},
        {"symbol": "★", "notes": 1},
    ]
    with pytest.raises(ValueError, match="unknown symbol"):
        notes.save_note(session, "another", game_id=game.id, ply=5, symbols=["★"])


# --- writing --------------------------------------------------------------------


def test_a_symbol_or_a_drawing_is_a_note_without_text(session: Session, game: Game) -> None:
    marked = notes.save_note(session, "", game_id=game.id, ply=5, symbols=["!?"])
    drawn = notes.save_note(session, "  ", game_id=game.id, ply=5, shapes=[ARROW, CIRCLE])

    payload = notes.note_payload(session, marked)
    assert (payload["text"], payload["symbols"], payload["shapes"]) == ("", ["!?"], [])
    assert payload["move"]["label"] == "3. Bb5"
    assert payload["fen"] is not None
    payload = notes.note_payload(session, drawn)
    assert (payload["symbols"], payload["shapes"]) == ([], [ARROW, CIRCLE])


def test_a_note_of_words_alone_is_written_as_it_always_was(session: Session, game: Game) -> None:
    note = notes.save_note(session, "  castle first ", ["plan"], game_id=game.id, ply=5)
    assert (note.text, note.symbols, note.shapes) == ("castle first", [], [])
    # On a line folded into a longer one, a sentence still lands on the tip of what is kept.
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6", "d2d4"]}
    kept = notes.save_note(session, "the plan", line=line)
    folded = notes.save_note(session, "again", line={**line, "moves": ["d7d6"]})
    assert (folded.line_id, folded.ply) == (kept.line_id, 5)


def test_tags_alone_are_not_a_note(session: Session) -> None:
    with pytest.raises(ValueError, match="a note needs text"):
        notes.save_note(session, " ", ["plan"])


def test_symbols_need_a_move(session: Session, game: Game) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    anchors: list[dict[str, Any]] = [
        {},
        {"fen": AFTER_E4},
        {"game_id": game.id},
        {"game_id": game.id, "ply": 0},
        {"line": line, "ply": 3},
    ]
    for anchor in anchors:
        with pytest.raises(ValueError, match="symbols belong to a move"):
            notes.save_note(session, "words", symbols=["!"], **anchor)
    # Refused before anything was kept, the line included.
    assert session.scalars(select(Line)).all() == []
    assert session.scalars(select(Note)).all() == []


def test_shapes_need_a_position(session: Session, game: Game) -> None:
    for anchor in ({}, {"game_id": game.id}):
        with pytest.raises(ValueError, match="need a position"):
            notes.save_note(session, "words", shapes=[ARROW], **anchor)
    assert notes.save_note(session, "", fen=AFTER_E4, shapes=[ARROW]).position_id is not None
    assert notes.save_note(session, "", game_id=game.id, ply=0, shapes=[ARROW]).shapes == [ARROW]


def test_a_symbol_on_a_folded_line_stays_on_the_move_it_was_given_for(
    session: Session, game: Game
) -> None:
    notes.save_line(session, game.id, 3, ["d7d6", "d2d4", "e5d4"])
    note = notes.save_note(
        session,
        "",
        line={"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]},
        symbols=["?!"],
    )
    assert note.ply == 4
    assert notes.note_payload(session, note)["move"]["label"] == "2... d6"


def test_a_ply_past_the_end_of_the_line_leaves_no_line_behind(
    session: Session, game: Game
) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    for marks in ({"symbols": ["!"]}, {"shapes": [ARROW]}):
        for ply in (2, 5):
            with pytest.raises(ValueError, match="outside the line"):
                notes.save_note(session, "", line=line, ply=ply, **marks)
    assert session.scalars(select(Line)).all() == []


def test_a_symbol_ties_the_note_to_its_moves_position_whatever_the_fen_says(
    session: Session, game: Game
) -> None:
    note = notes.save_note(
        session, "", game_id=game.id, ply=5, fen=ENDGAME_FEN, symbols=["!"]
    )
    assert note.position is not None and note.position.fen != ENDGAME_FEN
    assert shown(session, note) == ["!"]


def test_a_drawing_is_on_the_board_of_the_ply_whatever_the_fen_says(
    session: Session, game: Game
) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    on_game = notes.save_note(
        session, "", game_id=game.id, ply=5, fen=ENDGAME_FEN, shapes=[ARROW]
    )
    on_line = notes.save_note(session, "", line=line, fen=ENDGAME_FEN, shapes=[ARROW])

    assert notes.strays(session, [on_game, on_line]) == set()
    boards = [note.position.fen for note in (on_game, on_line) if note.position is not None]
    assert len(boards) == 2
    assert chess.Board(boards[0]).piece_at(chess.B5) == chess.Piece.from_symbol("B")
    assert chess.Board(boards[1]).piece_at(chess.D6) == chess.Piece.from_symbol("p")
    # With no ply to go by, the position named is the one there is.
    free = notes.save_note(session, "", fen=ENDGAME_FEN, shapes=[ARROW])
    assert notes.note_payload(session, free)["fen"].startswith("6k1/5ppp")


def test_the_live_board_takes_symbols(session: Session, game: Game) -> None:
    try:
        live_service.show_game(session, game.id, 4)
        live_service.make_move("f1c4")
        note = notes.save_note(session, "", from_live=True, symbols=["!"], shapes=[ARROW])
    finally:
        live_service.clear()
    assert notes.note_payload(session, note)["move"]["label"] == "3. Bc4"


# --- rewriting ------------------------------------------------------------------


def test_a_rewrite_touches_only_what_it_names(session: Session, game: Game) -> None:
    note = notes.save_note(
        session, "why", ["plan"], game_id=game.id, ply=5, symbols=["!"], shapes=[ARROW]
    )
    notes.update_note(session, note.id, text="because")
    assert (note.text, note.symbols, note.shapes) == ("because", ["!"], [ARROW])
    notes.update_note(session, note.id, symbols=["?"], shapes=[])
    assert (note.text, note.symbols, note.shapes) == ("because", ["?"], [])
    notes.update_note(session, note.id, text="")
    assert (note.text, note.tags, note.symbols) == ("", ["plan"], ["?"])


def test_clearing_the_last_thing_a_note_says_is_refused(session: Session, game: Game) -> None:
    note = notes.save_note(session, "", game_id=game.id, ply=5, symbols=["!"])
    with pytest.raises(ValueError, match="a note needs text"):
        notes.update_note(session, note.id, symbols=[])
    session.expire_all()
    assert note.symbols == ["!"]
    # In one write, one thing may take the place of another.
    notes.update_note(session, note.id, symbols=[], text="good")
    with pytest.raises(ValueError, match="a note needs text"):
        notes.update_note(session, note.id, text=" ")


def test_a_note_whose_text_is_taken_away_keeps_its_tags(session: Session, game: Game) -> None:
    note = notes.save_note(session, "the plan", ["endgame"], game_id=game.id, ply=5)
    notes.update_note(session, note.id, text="")
    assert (note.text, note.tags) == ("", ["endgame"])

    # It is still there wherever its own game is read, and nowhere else.
    assert [row["id"] for row in games_service.game_notes(session, game.id)] == [note.id]
    assert games_service.note_counts(session, [game.id]) == {game.id: 1}
    assert notes.search_notes(session, tags=["endgame"]) == [note]
    assert notes.list_tags(session) == [{"tag": "endgame", "notes": 1}]
    assert notes.search_notes(session, fen=notes.note_payload(session, note)["fen"]) == []
    assert "#endgame" in exported(session, fmt="md")
    assert "[endgame]" in exported(session)

    with pytest.raises(ValueError, match="a note needs text"):
        notes.update_note(session, note.id, tags=[])


def test_a_note_of_tags_goes_with_its_line_and_cannot_be_made_of_a_stray(
    session: Session, game: Game
) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    bare = notes.save_note(session, "solid", ["plan"], line=line)
    words = notes.save_note(session, "solid", ["plan"], line=line)
    notes.update_note(session, bare.id, text="")
    bare_id = bare.id
    assert words.line_id is not None
    notes.delete_line(session, words.line_id)
    session.expire_all()

    assert notes.get_note(session, bare_id) is None
    with pytest.raises(ValueError, match="a note needs text"):
        notes.update_note(session, words.id, text="")


def test_a_note_without_a_move_or_a_position_cannot_be_given_what_needs_one(
    session: Session, game: Game
) -> None:
    whole = notes.save_note(session, "the whole game", game_id=game.id)
    with pytest.raises(ValueError, match="symbols belong to a move"):
        notes.update_note(session, whole.id, symbols=["!"])
    with pytest.raises(ValueError, match="need a position"):
        notes.update_note(session, whole.id, shapes=[ARROW])
    # Clearing what was never there is not an error: an editor sends every field.
    notes.update_note(session, whole.id, text="still", symbols=[], shapes=[])


# --- finding --------------------------------------------------------------------


def test_notes_are_found_by_every_symbol_asked_for(session: Session, game: Game) -> None:
    both = notes.save_note(session, "a", game_id=game.id, ply=5, symbols=["!", "+-"])
    one = notes.save_note(session, "b", game_id=game.id, ply=5, symbols=["!"])
    notes.save_note(session, "c", game_id=game.id, ply=5)

    def ids(symbols: Sequence[str]) -> list[int]:
        return [note.id for note in notes.search_notes(session, symbols=symbols)]

    assert ids(["!"]) == [one.id, both.id]
    assert ids(["!", "+-"]) == ids(["+\u2212"]) == [both.id]
    assert ids(["??"]) == []
    assert len(notes.search_notes(session, symbols=[])) == 3
    assert notes.list_symbols(session) == [
        {"symbol": "!", "notes": 2},
        {"symbol": "+\u2212", "notes": 1},
    ]


# --- where they show -------------------------------------------------------------


def test_another_game_never_sees_the_symbols(session: Session, games: dict[str, Game]) -> None:
    """Both games open 1. e4 e5, and only one of them had its e5 called a mistake."""
    written, other = games["qg000001"], games["qg000006"]
    assert written.moves_uci[:2] == other.moves_uci[:2]
    words = notes.save_note(
        session, "why e5", game_id=written.id, ply=2, symbols=["?"], shapes=[ARROW]
    )
    drawn = notes.save_note(
        session, "", game_id=written.id, ply=2, symbols=["?"], shapes=[CIRCLE]
    )
    bare = notes.save_note(session, "", game_id=written.id, ply=2, symbols=["?"])

    own = {row["id"]: row for row in games_service.game_notes(session, written.id)}
    assert {key: row["symbols"] for key, row in own.items()} == {
        words.id: ["?"],
        drawn.id: ["?"],
        bare.id: ["?"],
    }

    reached = {row["id"]: row for row in games_service.game_notes(session, other.id)}
    assert set(reached) == {words.id, drawn.id}
    assert [row["symbols"] for row in reached.values()] == [[], []]
    assert reached[words.id]["shapes"] == [ARROW]


def test_a_position_shows_words_and_drawings_and_no_symbols(session: Session, game: Game) -> None:
    words = notes.save_note(session, "the open game", game_id=game.id, ply=1, symbols=["!"])
    drawn = notes.save_note(session, "", fen=AFTER_E4, shapes=[ARROW])
    notes.save_note(session, "", game_id=game.id, ply=1, symbols=["!"])

    pane = position_knowledge(session, AFTER_E4)["notes"]
    assert [(row["id"], row["symbols"]) for row in pane] == [(drawn.id, []), (words.id, [])]
    found = notes.search_notes(session, fen=AFTER_E4)
    assert [note.id for note in found] == [drawn.id, words.id]
    # The mark in a correspondence tree counts what that pane lists.
    epd = explorer.normalize_fen(AFTER_E4)[0]
    assert correspondence._note_counts(session, {epd}) == {epd: 2}


def test_a_symbol_does_not_hide_an_older_note_in_the_move_table(
    session: Session, game: Game
) -> None:
    def cell() -> Any:
        moves = explorer.opening_explorer(session)["moves"]
        return next(move["note"] for move in moves if move["uci"] == "e2e4")

    notes.save_note(session, "", game_id=game.id, ply=1, symbols=["!"])
    assert cell() is None
    words = notes.save_note(session, "my move", fen=AFTER_E4)
    notes.save_note(session, "", game_id=game.id, ply=1, symbols=["!"])
    assert cell() == {"id": words.id, "text": "my move", "shapes": []}
    drawn = notes.save_note(session, "", game_id=game.id, ply=1, symbols=["!"], shapes=[ARROW])
    assert cell() == {"id": drawn.id, "text": "", "shapes": [ARROW]}


# --- when the move is gone --------------------------------------------------------


def test_unpinning_a_line_takes_its_symbols_with_it(session: Session, game: Game) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    words = notes.save_note(session, "solid", line=line, symbols=["!"])
    drawn = notes.save_note(session, "", line=line, symbols=["!"], shapes=[CIRCLE])
    bare = notes.save_note(session, "", line=line, symbols=["!"])
    bare_id = bare.id
    assert words.line_id is not None

    notes.delete_line(session, words.line_id)
    session.expire_all()

    # The game played 2... Nc6 at that ply, and nobody called that one good.
    assert (words.line_id, words.text, words.symbols) == (None, "solid", [])
    assert drawn.shapes == [CIRCLE]
    assert notes.get_note(session, bare_id) is None
    rows = games_service.game_notes(session, game.id)
    assert [(row["id"], row["symbols"], row["shapes"]) for row in rows] == [(words.id, [], [])]
    assert notes.list_symbols(session) == []

    # The drawing leaves on the board it was made on rather than on the game's.
    played, position = parse(exported(session))
    assert not any(node.arrows() for node in played.mainline())
    assert arrows(position) == {"Rd5"}
    assert position.headers["FEN"].startswith("r1bqkbnr") is False
    assert position.board().piece_at(chess.D6) == chess.Piece.from_symbol("p")


def test_unpinning_a_line_that_transposes_back_drops_its_symbols_too(session: Session) -> None:
    """The position is the game's own again, but the move that reached it is not."""
    pgn = '[White "a"]\n[Black "b"]\n[Result "*"]\n\n1. d4 d5 2. c4 *\n'
    run_import(session, Source.PGN, text=pgn, analyze=False)
    [played] = session.scalars(select(Game)).all()
    line = {"game_id": played.id, "base_ply": 0, "moves": ["c2c4", "d7d5", "d2d4"]}
    note = notes.save_note(session, "the other way", line=line, symbols=["!"])
    assert note.line_id is not None
    notes.delete_line(session, note.line_id)
    assert not notes.left_its_line(session, note)
    assert note.symbols == []


def test_unpinning_a_line_that_is_the_game_keeps_its_symbols(session: Session, game: Game) -> None:
    line = {"game_id": game.id, "base_ply": 1, "moves": ["e7e5"]}
    note = notes.save_note(session, "", line=line, symbols=["="])
    assert note.line_id is not None
    notes.delete_line(session, note.line_id)
    session.expire_all()
    assert shown(session, note) == ["="]


def test_a_move_taken_back_takes_its_symbols_off_the_next_one(session: Session) -> None:
    pgn = '[White "a"]\n[Black "b"]\n[Result "*"]\n\n1. e4 e5 *\n'
    run_import(session, Source.PGN, text=pgn, analyze=False)
    [played] = session.scalars(select(Game)).all()
    words = notes.save_note(session, "hm", game_id=played.id, ply=2, symbols=["?"])
    bare = notes.save_note(session, "", game_id=played.id, ply=2, symbols=["?"])

    games_service.pop_move(session, played)
    games_service.append_move(session, played, "c7c5")
    session.commit()

    assert shown(session, words) == shown(session, bare) == []
    assert [row["id"] for row in games_service.game_notes(session, played.id)] == [words.id]
    assert notes.search_notes(session, symbols=["?"]) == []
    [out] = parse(exported(session))
    assert all(not node.nags for node in out.mainline())
    assert exported(session, fmt="md").count("\n- ") == 1
    with pytest.raises(ValueError, match="no longer in its game"):
        notes.update_note(session, words.id, symbols=["!"])

    # And they are back with the move they were about.
    games_service.pop_move(session, played)
    games_service.append_move(session, played, "e7e5")
    session.commit()
    assert shown(session, bare) == ["?"]


def test_a_stray_of_words_alone_takes_no_symbols_or_shapes(session: Session, game: Game) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    note = notes.save_note(session, "solid", line=line)
    assert note.line_id is not None
    notes.delete_line(session, note.line_id)
    session.expire_all()
    # What is left points at the game's own 2... Nc6.
    assert (note.line_id, note.ply) == (None, 4)

    marks: list[dict[str, Any]] = [{"symbols": ["!"]}, {"shapes": [ARROW]}]
    for change in marks:
        for text in (None, "", "still"):
            with pytest.raises(ValueError, match="no longer in its game"):
                notes.update_note(session, note.id, text=text, **change)
    session.expire_all()
    assert (note.text, note.symbols, note.shapes) == ("solid", [], [])

    notes.update_note(session, note.id, text="very solid", symbols=[], shapes=[])
    assert note.text == "very solid"
    with pytest.raises(ValueError, match="a note needs text"):
        notes.update_note(session, note.id, text="")


def test_a_stray_keeps_or_loses_the_drawing_it_has(session: Session, game: Game) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    note = notes.save_note(session, "solid", line=line, shapes=[CIRCLE])
    assert note.line_id is not None
    notes.delete_line(session, note.line_id)

    assert notes.update_note(session, note.id, text="so", shapes=[CIRCLE]).shapes == [CIRCLE]
    with pytest.raises(ValueError, match="no longer in its game"):
        notes.update_note(session, note.id, shapes=[CIRCLE, ARROW])
    assert notes.update_note(session, note.id, shapes=[]).shapes == []


def test_a_row_says_whether_its_ply_is_another_move(session: Session, game: Game) -> None:
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6"]}
    gone = notes.save_note(session, "solid", line=line)
    assert gone.line_id is not None
    notes.delete_line(session, gone.line_id)
    placed = [
        notes.save_note(session, "the reply", game_id=game.id, ply=4),
        notes.save_note(session, "", game_id=game.id, ply=4, symbols=["!"]),
        notes.save_note(session, "pinned", line=line),
        notes.save_note(session, "the whole game", game_id=game.id),
        notes.save_note(session, "elsewhere", fen=AFTER_E4),
    ]
    expected = {gone.id: True, **{note.id: False for note in placed}}

    rows = games_service.game_notes(session, game.id)
    assert {row["id"]: row["stray"] for row in rows} == expected
    payloads = notes.note_payloads(session, notes.search_notes(session))
    assert {row["id"]: row["stray"] for row in payloads} == expected
    # Nor does it name the move the game has at that ply, which the note is not about.
    moves = {row["id"]: row["move"] for row in payloads}
    assert moves[gone.id] is None
    assert moves[placed[0].id]["label"] == "2... Nc6"


def test_a_note_with_nothing_left_to_show_is_not_listed_or_counted(session: Session) -> None:
    pgn = '[White "a"]\n[Black "b"]\n[Result "*"]\n\n1. e4 e5 *\n'
    run_import(session, Source.PGN, text=pgn, analyze=False)
    [played] = session.scalars(select(Game)).all()
    bare = notes.save_note(session, "", ["blunder"], game_id=played.id, ply=2, symbols=["?"])
    words = notes.save_note(session, "hm", game_id=played.id, ply=2, symbols=["?"])

    def listed() -> list[int]:
        return [note.id for note in notes.search_notes(session)]

    assert listed() == [words.id, bare.id]
    assert games_service.note_counts(session, [played.id]) == {played.id: 2}

    games_service.pop_move(session, played)
    session.commit()
    assert listed() == [words.id]
    assert notes.list_tags(session) == []
    assert games_service.note_counts(session, [played.id]) == {played.id: 1}
    assert len(games_service.game_notes(session, played.id)) == 1
    # Kept all the same: the move may come back.
    assert notes.get_note(session, bare.id) is not None


def test_games_sort_by_the_notes_they_show(session: Session) -> None:
    for site, moves in (("one", "1. e4 e5"), ("two", "1. d4 d5")):
        pgn = f'[Site "{site}"]\n[White "a"]\n[Black "b"]\n[Result "*"]\n\n{moves} *\n'
        run_import(session, Source.PGN, text=pgn, analyze=False)
    first, second = session.scalars(select(Game).order_by(Game.id)).all()
    for _ in range(2):
        notes.save_note(session, "", game_id=first.id, ply=2, symbols=["?"])
    notes.save_note(session, "hm", game_id=second.id, ply=2)

    def most() -> int:
        filters = games_service.GameFilters()
        found = games_service.search_games(session, filters, order="notes", direction="desc")
        return found[0].id

    assert most() == first.id
    games_service.pop_move(session, first)
    session.commit()
    assert most() == second.id


# --- export ----------------------------------------------------------------------


def test_symbols_leave_as_the_nags_of_the_side_that_moved(session: Session, game: Game) -> None:
    signs = [symbol.sign for symbol in note_symbols.SYMBOLS if symbol.group == note_symbols.ABOUT]
    for ply in (3, 4):
        notes.save_note(session, "", game_id=game.id, ply=ply, symbols=["!?", "+-", *signs])

    [out] = parse(exported(session))

    white, black = list(out.mainline())[2:4]
    assert white.nags == {5, 18, 36, 40, 132, 140, 44, 22, 138, 146}
    assert black.nags == {5, 18, 37, 41, 133, 140, 45, 23, 139, 146}
    assert white.comment == black.comment == ""


def test_every_part_of_a_note_survives_the_round_trip(session: Session, game: Game) -> None:
    note_symbols.set_own_symbols(session, [{"sign": "★", "meaning": "Pretty {really}"}])
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6", "d2d4"]}
    notes.save_note(
        session,
        "the tempo",
        ["plan"],
        game_id=game.id,
        ply=4,
        symbols=["??", "★"],
        shapes=[ARROW, CIRCLE],
    )
    notes.save_note(session, "", line=line, symbols=["★", "!"], shapes=[ARROW])
    notes.save_note(session, "", fen=ENDGAME_FEN, shapes=[CIRCLE])
    notes.save_note(session, "a free thought")

    document = exported(session)
    played, position, free = parse(document)

    reply = list(played.mainline())[3]
    assert reply.nags == {4}
    assert arrows(reply) == {"Ge2e4", "Rd5"}
    assert reply.comment == "[%csl Rd5][%cal Ge2e4] Pretty (really): the tempo [plan]"
    tip = list(played.mainline())[2].variations[1].variations[0]
    assert (tip.san(), tip.nags) == ("d4", {1})
    assert tip.comment == "[%cal Ge2e4] Pretty (really)"
    assert position.headers["FEN"].startswith("6k1/5ppp")
    assert position.comment == "[%csl Rd5]"
    assert free.comment == "a free thought"
    assert "{ }" not in document and "{  }" not in document


def test_a_removed_own_symbol_leaves_as_its_sign(session: Session, game: Game) -> None:
    note_symbols.set_own_symbols(session, [{"sign": "★", "meaning": "Pretty"}])
    notes.save_note(session, "", game_id=game.id, ply=1, symbols=["★"])
    note_symbols.set_own_symbols(session, [])
    [out] = parse(exported(session))
    assert next(iter(out.mainline())).comment == "★"


def test_an_imported_games_own_annotations_survive(session: Session) -> None:
    run_import(session, Source.PGN, text=ANNOTATED_PGN, analyze=False)
    [played] = session.scalars(select(Game)).all()
    before = list(parse(played.pgn)[0].mainline())
    assert (before[0].nags, arrows(before[0])) == ({1, 14}, {"Gd2d4", "Rg1f3"})

    red = {"orig": "d2", "dest": "d4", "brush": "red"}
    notes.save_note(
        session, "mine", game_id=played.id, ply=1, symbols=["?!", "→"], shapes=[red, CIRCLE]
    )
    notes.save_note(session, "", game_id=played.id, ply=3, symbols=["N"])

    [out] = parse(notes.export_library_pgn(session))
    first, second, third = out.mainline()

    # Two verdicts on one move contradict, so the owner's stands in for the document's.
    assert first.nags == {6, 14, 40}
    assert arrows(first) == {"Rd2d4", "Rg1f3", "Rd5"}
    assert "a good start" in first.comment and first.comment.endswith("mine")
    assert first.clock() == 300
    # Untouched where the owner said nothing, and added to where they did.
    assert second.nags == {2}
    assert third.nags == {7, 146}


def test_markdown_puts_symbols_on_the_move_and_counts_a_drawing(
    session: Session, game: Game
) -> None:
    note_symbols.set_own_symbols(session, [{"sign": "★", "meaning": "Pretty"}])
    notes.save_note(session, "bold", game_id=game.id, ply=3, symbols=["!?", "→", "★"])
    notes.save_note(session, "", game_id=game.id, ply=4, symbols=["?"])
    notes.save_note(session, "", game_id=game.id, ply=5, shapes=[ARROW])
    notes.save_note(session, "", fen=ENDGAME_FEN, shapes=[ARROW, CIRCLE, {**CIRCLE, "orig": "a1"}])

    document = exported(session, fmt="md")

    assert "- **2. Nf3!? → ★** — bold  _(" in document
    assert "- **2... Nc6?**  _(" in document
    assert "- **3. Bb5** — 1 arrow  _(" in document
    assert "- 1 arrow, 2 circles  _(" in document


def test_a_note_on_a_line_that_no_longer_replays_keeps_its_annotation(
    session: Session, game: Game
) -> None:
    note_symbols.set_own_symbols(session, [{"sign": "★", "meaning": "Pretty"}])
    line = {"game_id": game.id, "base_ply": 3, "moves": ["d7d6", "d2d4"]}
    bare = notes.save_note(session, "", line=line, symbols=["!", "★"])
    notes.save_note(session, "", line=line, symbols=["?"], shapes=[ARROW])
    assert bare.line is not None
    bare.line.moves = ["d7d6", "a1a8"]
    session.commit()

    for document in (exported(session), notes.export_library_pgn(session)):
        entries = parse(document)
        played = next(entry for entry in entries if entry.headers["White"] != "?")
        [position] = [entry for entry in entries if "FEN" in entry.headers]
        d6 = list(played.mainline())[2].variations[1]
        # Written out on the last move there is, and not as a verdict on that move.
        assert (d6.san(), d6.nags) == ("d6", set())
        assert d6.comment == "!, Pretty"
        assert arrows(position) == {"Ge2e4"}
        assert position.comment == "[%cal Ge2e4] ?"
        assert position.board().piece_at(chess.D4) == chess.Piece.from_symbol("P")


def test_a_line_past_the_end_of_its_game_keeps_its_notes(session: Session) -> None:
    pgn = '[White "a"]\n[Black "b"]\n[Result "*"]\n\n1. e4 e5 *\n'
    run_import(session, Source.PGN, text=pgn, analyze=False)
    [played] = session.scalars(select(Game)).all()
    line = {"game_id": played.id, "base_ply": 2, "moves": ["g1f3"]}
    notes.save_note(session, "develop", line=line, symbols=["!"])
    notes.save_note(session, "", line=line, shapes=[CIRCLE])
    games_service.pop_move(session, played)
    session.commit()

    out, position = parse(exported(session))
    assert out.comment == "!: develop"
    assert arrows(position) == {"Rd5"}
    assert position.board().piece_at(chess.F3) == chess.Piece.from_symbol("N")
