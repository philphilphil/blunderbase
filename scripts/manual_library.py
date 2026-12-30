"""The library the manual's screenshots are taken of: the demo, furnished like a home.

`build` copies `data/demo.db`, turns the copy into a normal install and adds what the demo has
not got. Everything goes in through `backend/services/`, never through SQL or the models: a
service that changes its signature or refuses what is written here stops the run, and
`tests/test_manual_shots.py` furnishes an empty library, so CI says so first.

People, games, notes and engines are invented. The one library is photographed in both
languages, so whatever a person would have typed reads the same in English and in German: a
name, an opening, a plan in pawn moves, since the pieces have other letters in German.

Time stands still (`offline_server.stop_clock`): it is always a little after the demo's newest
game. That is why a retake shows the same "last 30 days", the same days left on a move and
the same dates, and why the demo does not grow old.
"""

from __future__ import annotations

import os
import secrets
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING

from offline_server import stop_clock
from screenshots import DEMO, DIST, Hero, pick_hero

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


PAGE_SIZE = 25


@dataclass(frozen=True)
class Library:
    """The throwaway install: the moment it lives in, what the shots open, and a session."""

    now: datetime
    hero: Hero
    # Where Games lists the hero game, at `PAGE_SIZE` a page: the page, and the row counted
    # from 0.
    page: int
    row: int
    # The correspondence game with the tree.
    correspondence: int
    token: str


def environment(folder: Path) -> dict[str, str]:
    """This environment with every Blunderbase setting replaced by one of our own.

    The settings are read from the environment, and one left out falls back to the checkout's
    own `data/`, so every path is named and anything the shell had set is dropped.
    """
    kept = {key: value for key, value in os.environ.items() if not key.startswith("BLUNDERBASE_")}
    return {
        **kept,
        "PATH": os.pathsep.join([str(folder / "bin"), kept.get("PATH", "")]),
        "BLUNDERBASE_DATA_DIR": str(folder / "data"),
        "BLUNDERBASE_DB_PATH": str(folder / "library.db"),
        "BLUNDERBASE_WEB_DIST": str(DIST),
        "BLUNDERBASE_MANUAL_DIR": str(folder / "no-manual"),
        "BLUNDERBASE_RUNTIME_MODE": "server",
    }


def install_dummies(folder: Path, log: Path) -> None:
    """Put a `stockfish` and a `maia3` on the server's PATH that no engine is behind.

    The app asks whether an engine's binary is there and says so where it is not. Nothing in
    a picture should start one; what does is written to `log`, which fails the run.
    """
    (folder / "bin").mkdir()
    for name in (STOCKFISH_PATH, MAIA_PATH):
        binary = folder / "bin" / name
        binary.write_text(f"#!/bin/sh\necho 'started the engine {name}' >> '{log}'\nexit 1\n")
        binary.chmod(0o755)


def copy_demo(target: Path) -> None:
    """Copy the demo through SQLite, which takes what is still in its write-ahead log along."""
    source = sqlite3.connect(f"file:{DEMO}?mode=ro", uri=True)
    copy = sqlite3.connect(target)
    try:
        source.backup(copy)
    finally:
        copy.close()
        source.close()


def build(database: Path) -> Library:
    """The copied demo as the install the pictures show."""
    # Not at the top: the settings are read from the environment, which `main` replaces first.
    from backend.config import get_settings
    from backend.db.migrate import upgrade_to_head
    from backend.db.session import session_scope
    from backend.services import auth, games

    settings = get_settings()
    if settings.database_path != database.resolve():
        raise RuntimeError(f"about to write to {settings.database_path} instead of {database}")
    upgrade_to_head(settings)
    hero = pick_hero(database)
    with session_scope(settings) as session:
        mine = games.GameFilters()
        newest = games.search_games(session, mine, limit=1)[0]
        now = newest.played_at + timedelta(hours=1)
        stop_clock(now)
        settle_in(session)
        correspondence = furnish(session, hero.game_id, hero.ply, now)
        listed = games.search_games(session, mine, limit=games.count_games(session, mine))
        rank = [game.id for game in listed].index(hero.game_id)
        return Library(
            now=now,
            hero=hero,
            page=rank // PAGE_SIZE + 1,
            row=rank % PAGE_SIZE,
            correspondence=correspondence,
            token=auth.create_session(session),
        )


def settle_in(session: Session) -> None:
    """A demo's copy as an install somebody uses: with a password, the tour behind them and
    every account synced once."""
    from backend.services import accounts, app_settings, auth, import_service

    app_settings.set_tour_seen(session, True)
    # Otherwise the server registers whatever Stockfish this machine has.
    app_settings.set_engine_discovery_done(session)
    auth.set_password(session, secrets.token_urlsafe())
    for account in accounts.list_accounts(session):
        import_service.register_source(account["platform"], "offline_server:nothing_new")
        import_service.run_import(session, account["platform"], username=account["username"])


# --- what is in it -----------------------------------------------------------

STOCKFISH_PATH = "stockfish"
MAIA_PATH = "maia3"

REPERTOIRE = {
    "white": (
        "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1",
        "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O",
        "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4",
        "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3",
        "e4 c5 Nf3 Nc6 Bb5",
        "e4 e6 d4 d5 Nc3",
        "e4 c6 d4 d5 e5 Bf5 Nf3",
        # Not answered yet.
        "e4 d5",
    ),
    "black": (
        "e4 e5 Nf3 Nc6 Bc4 Bc5",
        "d4 d5 c4 e6 Nc3 Nf6",
    ),
}
# On the move the line ends with.
REPERTOIRE_COMMENTS = {
    "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O": "Plan: c3, d4",
    "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3": "Plan: f3, g4, h4",
    "e4 c6": "Plan: d4, e5, h4",
}


# On the opening a line leads to.
NOTES = (
    ("Plan: f3, g4, h4", ["plan"], "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3"),
    ("Plan: e6, c5", ["caro-kann"], "e4 c6 d4 d5 e5"),
)
# After the hero game's `GAME_PLY` moves.
KEPT_LINE = ("g8f6", "e4e5", "d6e5", "d4e5", "f6d5")


def moves(line: str) -> list[str]:
    """A line in SAN from the start position, as the UCI the services take."""
    import chess

    board = chess.Board()
    return [board.push_san(san).uci() for san in line.split()]


def position(line: str) -> str:
    """The FEN that a line in SAN leads to."""
    import chess

    board = chess.Board()
    for san in line.split():
        board.push_san(san)
    return board.fen()


def furnish(session: Session, game_id: int, ply: int, now: datetime) -> int:
    """Everything the demo has not got. The id of the correspondence game with the tree."""
    from backend.services import app_settings, mcp_keys

    for switch in ("correspondence_enabled", "repertoire_enabled", "assistant_enabled"):
        app_settings.set_value(session, switch, 1)
    stockfish = add_engines(session)
    add_collections(session, game_id)
    add_filters(session)
    write_notes(session, game_id, ply, now)
    add_repertoire(session)
    stop_clock(now - timedelta(weeks=3))
    mcp_keys.create_key(session, "Claude")
    stop_clock(now)
    return play_correspondence(session, stockfish, now)


def add_engines(session: Session) -> int:
    """A Stockfish and a Maia on this machine, which fill the two roles.

    Registered with what the real ones answer when asked, since there is nobody to ask.
    """
    from backend.adapters.stockfish import EngineProbe, UciOption
    from backend.db.enums import EngineKind
    from backend.services import app_settings, engines

    def answers(name: str, *options: UciOption):
        return lambda path, timeout: EngineProbe(name=name, options=options)

    # Left alone it is worked out from the cores of the machine this runs on.
    app_settings.set_value(session, "analysis_concurrency", 2)
    stockfish = engines.add_engine(
        session,
        "Stockfish 18",
        STOCKFISH_PATH,
        options={"Threads": 4, "Hash": 1024},
        probe=answers(
            "Stockfish 18",
            UciOption("Threads", "spin", default=1, min=1, max=1024),
            UciOption("Hash", "spin", default=16, min=1, max=33554432),
        ),
    )
    engines.add_engine(session, "Maia 3", MAIA_PATH, kind=EngineKind.MAIA, probe=answers("Maia 3"))
    return stockfish.id


def add_collections(session: Session, game_id: int) -> None:
    from backend.services import collections

    collections.create_collection(session, name="Training", game_ids=[game_id])
    collections.create_collection(
        session,
        name="Caro-Kann",
        color="good",
        pinned=True,
        rule={"eco": "B1"},
        apply_to_existing=True,
    )


def add_filters(session: Session) -> None:
    from backend.services import saved_filters

    for saved in saved_filters.list_filters(session):
        saved_filters.delete_filter(session, saved.id)
    saved_filters.add_filter(session, name="Rapid 10+5", filters={"time_control": "600+5"})


def write_notes(session: Session, game_id: int, ply: int, now: datetime) -> None:
    """Notes in place of the demo's, which are English sentences: on the hero game, one of
    its moves and a variation kept from it, and on openings in general."""
    from backend.services import notes

    for note in notes.search_notes(session, limit=200):
        notes.delete_note(session, note.id)
    for weeks, (text, tags, line) in enumerate(NOTES, 1):
        stop_clock(now - timedelta(weeks=weeks))
        notes.save_note(session, text, tags, fen=position(line))
    stop_clock(now - timedelta(days=1))
    notes.save_line(session, game_id, ply, KEPT_LINE)
    notes.save_note(session, "Pirc: e5!", ["pirc"], game_id=game_id)
    notes.save_note(
        session,
        "Plan: e5, h3, f4",
        ["plan", "pirc"],
        game_id=game_id,
        ply=ply,
        symbols=["!", "±"],
        shapes=[{"orig": "e4", "dest": "e5", "brush": "green"}],
    )
    stop_clock(now)


def add_repertoire(session: Session) -> None:
    from backend.db.enums import Color
    from backend.services import repertoire

    for color, lines in REPERTOIRE.items():
        for line in lines:
            repertoire.add_line(session, Color(color), moves(line))
    for line, comment in REPERTOIRE_COMMENTS.items():
        tip = repertoire.add_line(session, Color.WHITE, moves(line))["tip"]
        repertoire.update_move(session, tip["id"], comment=comment)


def play_correspondence(session: Session, engine_id: int, now: datetime) -> int:
    """Three games being played, the first with a tree. Started weeks ago, one a week, so the
    Dashboard's recent games stay the ones that were played on a site."""
    from backend.services import correspondence

    played = "d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7 Bf4 O-O e3 Nbd7"
    first = 0
    for weeks, (white, black, line, days) in enumerate(
        (
            ("Alex Knight", "Lina Rossi", played, 4),
            ("Jonas Reed", "Alex Knight", "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O", 9),
            ("Alex Knight", "Theo Fischer", "e4 c5 Nf3", None),
        ),
        start=9,
    ):
        stop_clock(now - timedelta(weeks=weeks))
        game = correspondence.create_game(
            session,
            white=white,
            black=black,
            owner_color="white" if white == "Alex Knight" else "black",
            event="Open 2026",
        )["game"]["game_id"]
        for uci in moves(line):
            correspondence.play_move(session, game, uci)
        if days is not None:
            correspondence.update_game(session, game, reply_due=now + timedelta(days=days))
        first = first or game
    stop_clock(now)
    grow_tree(session, first, engine_id, played)
    return first


def grow_tree(session: Session, game_id: int, engine_id: int, played: str) -> None:
    from backend.services import correspondence

    node = correspondence.get_game(session, game_id)["tree"]
    while node["children"]:
        node = node["children"][0]
    before = len(moves(played))

    def add(line: str) -> int:
        """Put a line under the last move played; the id of its last move."""
        ucis = moves(f"{played} {line}")[before:]
        return correspondence.add_node(session, parent_id=node["id"], ucis=ucis)["tip"]["id"]

    def judge(node_id: int, cp: int, depth: int, *lines: tuple[int, str]) -> None:
        """What an engine that has finished with this position leaves behind."""
        search = correspondence.start_search(session, node_id=node_id, engine_id=engine_id)["id"]
        correspondence.mark_running(session, search)
        pictures = [
            {"multipv": rank, "cp": value, "pv": pv.split()}
            for rank, (value, pv) in enumerate(lines, 1)
        ]
        for reached in range(depth - 6, depth + 1):
            correspondence.checkpoint(
                session,
                search,
                {
                    "depth": reached,
                    "nodes": 1_000_000 * 2 ** (reached - 20),
                    "cp": cp,
                    "lines": pictures,
                },
                time_delta_ms=600_000,
            )
        correspondence.mark_finished(session, search)

    main = add("c5 Nh5 Bd3")
    correspondence.update_node(session, add("c5"), mark="good", comment="Plan: b4, a4, b5")
    add("c5 c6 Bd3 b6 b4")
    add("Qc2 c5 dxc5 Nxc5")
    add("a3")
    judge(
        node["id"],
        38,
        34,
        (38, "c4c5 f6h5 f1d3 h5f4 e3f4 b7b6 b2b4 a7a5 a2a3"),
        (24, "d1c2 c7c5 d4c5 d7c5 f1e2 d5c4 e2c4"),
        (17, "a2a3 c7c5 c4d5 f6d5 c3d5 e6d5"),
    )
    judge(main, -41, 30, (-41, "h5f4 e3f4 b7b6 b2b4 a7a5"))
    judge(add("Qc2"), -24, 29, (-24, "c7c5 d4c5 d7c5"))
    judge(add("a3"), -17, 28, (-17, "c7c5 c4d5 f6d5"))
    # Further down the line the queen's move is worth less than it looked.
    judge(add("Qc2 c5 dxc5 Nxc5"), 9, 31, (9, "f1e2 d5c4 e2c4"))
