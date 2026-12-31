"""The moves on the Board: one main line, the side lines beside it, and where the board stands.

`services.live` keeps one of these for whatever is on the shared board. It is a structure of
its own because everything about it is chess and nothing about it is the session: no lock, no
event, no database.

**A move that differs from the one already there is a side line.** The first move played from
a position leads the line on; every other one played from it later stands beside it, and
playing a move that is there already goes back into it rather than drawing it twice. Which
one leads on can be changed afterwards (`MoveTree.promote`).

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
from collections.abc import Iterable, Iterator, Mapping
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

    def given(self) -> list[str]:
        """The moves the board was set up with, which are one line, in order."""
        return [move.uci for move in self.moves.values() if move.given and move.id != ROOT]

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

    def onto(self, game: chess.pgn.GameNode) -> chess.pgn.GameNode:
        """Put every move on a PGN that starts from the same position, and return the node the
        board stands at. Moves the PGN has already are the ones it has."""
        import chess

        nodes = {ROOT: game}
        for move in self.moves.values():
            if move.parent is not None:
                before, played = nodes[move.parent], chess.Move.from_uci(move.uci)
                there = before.variation(played) if before.has_variation(played) else None
                nodes[move.id] = there or before.add_variation(played)
        return nodes[self.at]

    def pgn(self, headers: Mapping[str, str]) -> str:
        """All of it as a PGN, side lines included."""
        import chess.pgn

        game = chess.pgn.Game()
        game.headers.update(headers)
        game.setup(self.start)
        self.onto(game)
        exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=False)
        return f"{game.accept(exporter)}\n"

    def positions(self) -> Iterator[tuple[TreeMove, int, str]]:
        """Every move with how deep it is and the position after it, the start first.

        In the order they are read: a move, the side lines beside it, each whole, and then what
        follows the move.
        """
        board = self.start.copy(stack=False)
        yield self.moves[ROOT], 0, board.epd()
        # What is still to be read, and whether the move itself has been.
        waiting = [(ROOT, board, 0, True)]
        while waiting:
            key, board, depth, told = waiting.pop()
            if not told:
                yield self.moves[key], depth, board.epd()
            after = []
            for child in self.moves[key].children:
                played = board.copy(stack=False)
                played.push_uci(self.moves[child].uci)
                after.append((child, played, depth + 1, not after))
            if after:
                child, played, _depth, _told = after[0]
                yield self.moves[child], depth + 1, played.epd()
            # The last in is read next: the side lines in their order, the main one after them.
            waiting += [after[0], *reversed(after[1:])] if after else []

    def find(self, epd: str) -> int | None:
        """The move after which the board has this position, or None where no line reaches it.
        The one the board stands at comes first: a position can be reached more than once."""
        if self.board.epd() == epd:
            return self.at
        return next((move.id for move, _depth, here in self.positions() if here == epd), None)

    # --- keeping ---------------------------------------------------------------

    def lines(self) -> tuple[tuple[int, str], ...]:
        """Every move with how deep it is, each line whole before the next one: equal for two
        trees with the same lines in the same order, wherever either board stands."""
        found: list[tuple[int, str]] = []
        waiting = [(1, key) for key in reversed(self.moves[ROOT].children)]
        while waiting:
            depth, key = waiting.pop()
            move = self.moves[key]
            found.append((depth, move.uci))
            waiting.extend((depth + 1, child) for child in reversed(move.children))
        return tuple(found)

    def dump(self, at: int) -> dict[str, Any]:
        """All of it as plain data, for a note to keep, standing after `at`.

        Each move names the one it follows by its place in the list, counted from 1, with 0
        the start: ids are this process's own. Which way forward went is not kept.
        """
        places = {key: place for place, key in enumerate(self.moves)}
        return {
            "start": self.start.fen(),
            "chess960": self.start.chess960,
            "moves": [
                [places[move.parent or ROOT], move.uci, int(move.given)]
                for move in self.moves.values()
                if move.id != ROOT
            ],
            "at": places[at],
        }

    @classmethod
    def load(cls, kept: Mapping[str, Any]) -> MoveTree:
        """What `dump` kept, standing where it stood. A move that is not legal is a ValueError."""
        import chess

        tree = cls(chess.Board(kept["start"], chess960=bool(kept.get("chess960"))))
        keys = [ROOT]
        for parent, uci, given in kept["moves"]:
            move = TreeMove(next(_ids), keys[parent], uci, "", given=bool(given))
            tree.moves[move.id] = move
            tree.moves[move.parent or ROOT].children.append(move.id)
            keys.append(move.id)
        # One board that plays and takes back, as in `add_variations`.
        board = tree.start.copy()
        waiting = [iter(tree.moves[ROOT].children)]
        while waiting:
            key = next(waiting[-1], None)
            if key is None:
                waiting.pop()
                if waiting:
                    board.pop()
                continue
            move = tree.moves[key]
            played = board.parse_uci(move.uci)
            move.san = board.san(played)
            board.push(played)
            waiting.append(iter(move.children))
        tree.go(keys[kept["at"]])
        return tree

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

    def add_line(self, key: int, ucis: Iterable[str]) -> int:
        """Play a line from after `key` and stand at its end, or before its first move that is
        not legal there. What was played there already is gone along with."""
        self.go(key)
        for uci in ucis:
            try:
                move = self.board.parse_uci(uci)
            except ValueError:
                break
            self.play(move)
        return self.at

    def head_on(self) -> None:
        """Forward follows the main line everywhere, as on a board nobody has walked yet."""
        for move in self.moves.values():
            move.ahead = None

    def promote(self, key: int) -> None:
        """Make the line `key` is in the main one, all the way from the start.

        One step and not a level at a time: a side line of a side line leads on at every fork
        before it. What led on there stands beside it now, with everything it had. The board
        stays where it is, and so does the way back into the line it is in; from there on, and
        in every other line, forward goes along the new main line.
        """
        path = self._path_to(key)
        behind = {ROOT, *self._path_to(self.at)} - {self.at}
        before = ROOT
        for step in path:
            parent = self.moves[before]
            parent.children.remove(step)
            parent.children.insert(0, step)
            if before not in behind:
                parent.ahead = step
            before = step
        # Chosen is as good as walked: the rest of an engine line must not go with the next
        # move once it is the main line.
        line: int | None = path[0]
        while line is not None:
            self.moves[line].seen = True
            line = next(iter(self.moves[line].children), None)
        # `payload` and `pgn` read the order of the moves off the dict.
        ordered: dict[int, TreeMove] = {}
        waiting = [ROOT]
        while waiting:
            move = self.moves[waiting.pop()]
            ordered[move.id] = move
            waiting.extend(reversed(move.children))
        self.moves = ordered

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
