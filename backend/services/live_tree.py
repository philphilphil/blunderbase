"""The moves on the Board: one main line, the side lines beside it, and where the board stands.

`services.live` keeps one of these for whatever is on the shared board. It is a structure of
its own because everything about it is chess and nothing about it is the session: no lock, no
event, no database.

**A move that differs from the one already there is a side line.** The first move played from
a position leads the line on; every other one played from it later stands beside it, and
playing a move that is there already goes back into it rather than drawing it twice.

**Forward follows the line that was left.** Each move remembers which of its continuations was
walked last, so a line that was taken back is the line ahead, and where nothing has been
walked yet the line ahead is the main one.

The moves are held by id in one flat dict and not as nested objects: a long game is hundreds
of moves deep, which is more than `deepcopy` or a JSON encoder will recurse into. The ids are
counted over the whole process, so a click on a move of a board that has been replaced in the
meantime finds nothing rather than a move of the new one.
"""

from __future__ import annotations

import itertools
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:  # pragma: no cover - typing only
    import chess
    import chess.pgn

# The position the moves start from. Every tree has it, so it is no move anybody can name.
ROOT = 0

_ids = itertools.count(ROOT + 1)


@dataclass
class TreeMove:
    """One move, and what has been played after it."""

    id: int
    parent: int | None
    uci: str
    san: str
    # A move of the game or of the main line the board was set up with. Those are what the
    # board follows (`LiveState.follows`), and they cannot be removed.
    given: bool = False
    # Whether the board has ever stood after it. False only for the rest of an engine line
    # that was clicked further up.
    seen: bool = True
    children: list[int] = field(default_factory=list)
    # The continuation walked last, which is where forward goes.
    ahead: int | None = None


class MoveTree:
    def __init__(self, start: chess.Board) -> None:
        self.start = start.copy(stack=False)
        self.moves = {ROOT: TreeMove(ROOT, None, "", "", given=True)}
        self.at = ROOT
        # The position after `at`, with the moves that lead to it on its stack.
        self.board = self.start.copy()

    # --- reading ---------------------------------------------------------------

    def path(self) -> list[TreeMove]:
        """The moves that lead to where the board stands, in order."""
        return [self.moves[key] for key in self._path_to(self.at)]

    def line(self) -> list[TreeMove]:
        """The whole line the board is in: `path`, and then what forward replays."""
        line = self.path()
        key = self._ahead_of(self.at)
        while key is not None:
            line.append(self.moves[key])
            key = self._ahead_of(key)
        return line

    def payload(self) -> list[dict[str, Any]]:
        """Every move as the page draws it from: a move comes after the one it follows, and
        the first of several with the same `parent` is the one that leads on."""
        return [
            {
                "id": move.id,
                "parent": move.parent or None,
                "uci": move.uci,
                "san": move.san,
                "given": move.given,
            }
            for move in self.moves.values()
            if move.id != ROOT
        ]

    def movetext(self) -> str:
        """The moves that lead to where the board stands, as a person writes them down."""
        words: list[str] = []
        number, white = self.start.fullmove_number, bool(self.start.turn)
        for index, move in enumerate(self.path()):
            if white:
                words.append(f"{number}.")
            elif index == 0:
                words.append(f"{number}...")
            words.append(move.san)
            number += 0 if white else 1
            white = not white
        return " ".join(words)

    def pgn(self, headers: Mapping[str, str]) -> str:
        """All of it as a PGN, side lines included."""
        import chess
        import chess.pgn

        game = chess.pgn.Game()
        game.headers.update(headers)
        game.setup(self.start)
        nodes: dict[int, chess.pgn.GameNode] = {ROOT: game}
        for move in self.moves.values():
            if move.parent is not None:
                played = chess.Move.from_uci(move.uci)
                nodes[move.id] = nodes[move.parent].add_variation(played)
        exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=False)
        return f"{game.accept(exporter)}\n"

    # --- moving ----------------------------------------------------------------

    def play(self, move: chess.Move, *, given: bool = False, seen: bool = True) -> int:
        """Play a legal move from where the board stands, and stand after it."""
        key = self._add(self.at, move, self.board, given=given, seen=seen)
        self.moves[self.at].ahead = key
        self.board.push(move)
        self.at = key
        self._forget_unseen()
        return key

    def go(self, key: int) -> None:
        """Stand after `key`, from anywhere in the tree. The line it is in is the line ahead."""
        import chess

        path = self._path_to(key)
        board = self.start.copy()
        before = self.moves[ROOT]
        for step in path:
            move = self.moves[step]
            move.seen = True
            before.ahead = step
            board.push(chess.Move.from_uci(move.uci))
            before = move
        self.board, self.at = board, key

    def remove(self, key: int) -> None:
        """Take a move away with everything after it. A board that stood there steps back to
        the position before it."""
        parent = self.moves[key].parent
        if parent is None:
            raise ValueError("the start is not a move")
        if key in self._path_to(self.at):
            self.go(parent)
        self._forget(key)

    def add_variations(self, game: chess.pgn.Game) -> None:
        """Every move of a parsed PGN, its main line as the given one.

        Walked with one board that plays and takes back, since a tree of analysis is far too
        many moves to replay from the start for each of them.
        """
        board = self.start.copy()
        # Whether a node is on the main line goes along with the walk. The move it became does
        # not say so: a side line may open with the main line's own moves, and is then one with
        # them for as long as it does.
        waiting = [(ROOT, True, iter(game.variations))]
        while waiting:
            parent, on_main, rest = waiting[-1]
            node = next(rest, None)
            if node is None:
                waiting.pop()
                if waiting:
                    board.pop()
                continue
            main = on_main and node is node.parent.variations[0]
            key = self._add(parent, node.move, board, given=main, seen=True)
            board.push(node.move)
            waiting.append((key, main, iter(node.variations)))

    # --- internals -------------------------------------------------------------

    def _add(
        self, parent: int, move: chess.Move, board: chess.Board, *, given: bool, seen: bool
    ) -> int:
        """`move` played from `parent`, whose position `board` is: the one there, or a new one."""
        uci = move.uci()
        siblings = self.moves[parent].children
        for key in siblings:
            if self.moves[key].uci == uci:
                self.moves[key].seen = self.moves[key].seen or seen
                return key
        added = TreeMove(next(_ids), parent, uci, board.san(move), given=given, seen=seen)
        self.moves[added.id] = added
        siblings.append(added.id)
        return added.id

    def _forget_unseen(self) -> None:
        """Drop the rest of every engine line the board has left.

        Nobody has walked those moves, and trying the engine's move and then another one would
        leave a side line of fifteen of them behind each time, wherever the other one was
        played from. What is still ahead of the board stays: that is the line it is in.
        """
        unseen = [move.id for move in self.moves.values() if not move.seen]
        if not unseen:
            return
        kept = {move.id for move in self.line()}
        for key in unseen:
            # The one before it may have taken it along.
            if key not in kept and key in self.moves:
                self._forget(key)

    def _forget(self, key: int) -> None:
        parent = self.moves[self.moves[key].parent or ROOT]
        parent.children.remove(key)
        if parent.ahead == key:
            parent.ahead = None
        going = [key]
        while going:
            going.extend(self.moves.pop(going.pop()).children)

    def _path_to(self, key: int) -> list[int]:
        path: list[int] = []
        while key != ROOT:
            path.append(key)
            key = self.moves[key].parent or ROOT
        path.reverse()
        return path

    def _ahead_of(self, key: int) -> int | None:
        move = self.moves[key]
        if move.ahead is not None:
            return move.ahead
        return move.children[0] if move.children else None
