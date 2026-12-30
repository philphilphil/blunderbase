"""What becomes of the notes when the game they were written in is deleted.

A note sticks to a position, so one with words or a drawing on a position stays when its
game goes: in the notes list, in the explorer, in other games, in an export and behind its
shared link. What was only about that one game goes with it.
"""

from __future__ import annotations

import io
from datetime import UTC, datetime
from pathlib import Path

import chess.pgn
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db.enums import Platform, Source
from backend.db.models import Account, Game, Line, Note
from backend.services import app_settings, explorer, note_links, notes
from backend.services import games as games_service
from backend.services.import_service import run_import

OWNER = "blunderbase"
ARROW = {"orig": "f1", "dest": "b5", "brush": "green"}
AFTER_NC6 = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -"


@pytest.fixture()
def games(session: Session, fixtures_dir: Path) -> dict[str, Game]:
    """Six games. qg000001 and qg000002 both open 1. e4 e5 2. Nf3 Nc6 3. Bb5."""
    session.add(Account(platform=Platform.LICHESS, username=OWNER, is_owner=True))
    session.commit()
    bring_in(session, fixtures_dir)
    return {game.source_id: game for game in session.scalars(select(Game))}


def bring_in(session: Session, fixtures_dir: Path) -> None:
    run_import(session, Source.PGN, path=str(fixtures_dir / "query_games.pgn"), analyze=False)


def left(session: Session) -> dict[int, Note]:
    return {note.id: note for note in session.scalars(select(Note))}


def test_words_and_drawings_on_a_position_stay_without_the_game(
    session: Session, games: dict[str, Game]
) -> None:
    game_id = games["qg000001"].id
    worded = notes.save_note(session, "develop", ["plan"], game_id=game_id, ply=4, symbols=["!"])
    drawn = notes.save_note(session, "", game_id=game_id, ply=4, symbols=["!"], shapes=[ARROW])
    start = notes.save_note(session, "always e4", game_id=game_id, ply=0)
    line = {"game_id": game_id, "base_ply": 0, "moves": ["a2a3", "a7a6"]}
    on_line = notes.save_note(session, "a waste of a move", line=line, symbols=["?!"])
    named = notes.save_note(session, "no move named", game_id=game_id, fen=AFTER_NC6)
    staying = [worded, drawn, start, on_line, named]
    before = {note.id: (note.text, note.position_id, note.tags, note.shapes) for note in staying}

    deleted = games_service.delete_games(session, [game_id])

    assert (deleted.games, deleted.notes, deleted.lines) == (1, 0, 1)
    after = left(session)
    assert {
        note.id: (note.text, note.position_id, note.tags, note.shapes) for note in after.values()
    } == before
    # Nothing on them still reads against the game: not the variation, not the count into
    # it, and not a verdict on a move that is stored nowhere any more.
    for note in after.values():
        assert (note.game_id, note.line_id, note.ply, note.symbols) == (None, None, None, [])
    assert session.scalars(select(Line)).all() == []


def test_what_was_only_about_the_game_goes_with_it(
    session: Session, games: dict[str, Game]
) -> None:
    game_id = games["qg000001"].id
    notes.save_note(session, "a nervous game", game_id=game_id)
    notes.save_note(session, "", game_id=game_id, ply=3, symbols=["?"])
    # Its text was emptied and the tags kept it (`update_note`): nothing to read elsewhere.
    tagged = notes.save_note(session, "later", ["todo"], game_id=game_id, ply=5)
    notes.update_note(session, tagged.id, text="")
    other = notes.save_note(session, "about the other", game_id=games["qg000002"].id)
    mark = notes.save_note(session, "", game_id=games["qg000002"].id, ply=3, symbols=["!"])

    deleted = games_service.delete_games(session, [game_id])

    assert deleted.notes == 3
    after = left(session)
    assert set(after) == {other.id, mark.id}
    assert after[mark.id].symbols == ["!"]


def test_a_kept_note_was_not_rewritten(session: Session, games: dict[str, Game]) -> None:
    note = notes.save_note(session, "develop", game_id=games["qg000001"].id, ply=4)
    long_ago = datetime(2026, 1, 6, tzinfo=UTC)
    note.created_at = note.updated_at = long_ago
    session.commit()
    note_id = note.id

    games_service.delete_games(session, [games["qg000001"].id])

    kept = session.get(Note, note_id)
    assert (kept.created_at, kept.updated_at) == (long_ago, long_ago)


def test_a_kept_note_shows_wherever_its_position_does(
    session: Session, games: dict[str, Game], fixtures_dir: Path
) -> None:
    game_id, other_id = games["qg000001"].id, games["qg000002"].id
    note_id = notes.save_note(session, "develop", ["plan"], game_id=game_id, ply=4).id

    games_service.delete_games(session, [game_id])

    # The Notes page, by its kind, by a word and by a tag.
    assert [note.id for note in notes.search_notes(session, scope="position")] == [note_id]
    assert [note.id for note in notes.search_notes(session, query="devel")] == [note_id]
    assert [note.id for note in notes.search_notes(session, tags=["plan"])] == [note_id]
    (payload,) = notes.note_payloads(session, notes.search_notes(session))
    assert (payload["fen"], payload["move"], payload["game"]) == (AFTER_NC6, None, None)
    # The explorer, and another game that reaches the position.
    assert [note.id for note in notes.search_notes(session, fen=AFTER_NC6)] == [note_id]
    before_it = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -"
    moves = {row["san"]: row for row in explorer.opening_explorer(session, fen=before_it)["moves"]}
    assert moves["Nc6"]["note"]["id"] == note_id
    (row,) = games_service.game_notes(session, other_id)
    assert (row["id"], row["scope"], row["ply"], row["fen"]) == (note_id, "position", 4, AFTER_NC6)

    # And the same game, once it is allowed back in.
    games_service.forget_deletions(session)
    bring_in(session, fixtures_dir)
    back = session.scalars(select(Game).where(Game.source_id == "qg000001")).one()
    assert [row["id"] for row in games_service.game_notes(session, back.id)] == [note_id]


def test_a_kept_note_is_exported_on_its_position(session: Session, games: dict[str, Game]) -> None:
    game_id = games["qg000001"].id
    notes.save_note(session, "develop", game_id=game_id, ply=4, symbols=["!"], shapes=[ARROW])

    games_service.delete_games(session, [game_id])

    found = notes.search_notes(session)
    markdown = notes.export_notes(session, found, fmt="md")
    assert "## Positions" in markdown
    assert "develop" in markdown and AFTER_NC6 in markdown
    entry = chess.pgn.read_game(io.StringIO(notes.export_notes(session, found, fmt="pgn")))
    assert entry.board().epd() == AFTER_NC6
    assert "develop" in entry.comment
    assert [arrow.pgn() for arrow in entry.arrows()] == ["Gf1b5"]
    assert "develop" in notes.export_library_pgn(session)


def test_a_shared_link_outlives_the_game_with_the_note(
    session: Session, games: dict[str, Game]
) -> None:
    game_id = games["qg000001"].id
    app_settings.replace(session, {"note_sharing_enabled": 1, "note_previews_enabled": 1})
    note = notes.save_note(session, "develop", game_id=game_id, ply=4, symbols=["!"])
    note_id = note.id
    (path,) = note_links.share_paths(session, [note])
    token = path.removeprefix(f"{note_links.PREFIX}/")
    assert note_links.shared_note(session, note).move == "2... Nc6!"

    games_service.delete_games(session, [game_id])

    opened = note_links.open_link(session, token)
    assert opened is not None and opened.id == note_id
    shared = note_links.shared_note(session, opened)
    assert (shared.text, shared.move) == ("develop", None)
    assert shared.placement == AFTER_NC6.split(" ")[0]
    # `/game` after the link still leads somewhere: to the note, now that there is no game.
    assert note_links.app_path(session, opened, in_game=True) == f"/notes?note={note_id}"
