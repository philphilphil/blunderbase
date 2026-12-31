"""The owner's two opening repertoires: what they mean to play, one tree per colour.

Everywhere else in Blunderbase describes games that were played. This describes games that
have not been: a repertoire is a plan, so it is stored on its own and joins to nothing in
the library — putting intentions into `positions` would make the explorer's counts lie
about what the owner has actually done.

The rules worth knowing before reading the code:

* There are exactly two trees, keyed by the colour the *owner* plays. A node's `parent_id`
  is the move it answers, and a NULL parent is a first move from the standard start
  position — there is no root row, because the start position is not a choice.
* The moves answering one position are ordered by `rank`, and rank 0 is the main line.
  Promoting a move renumbers the others rather than setting a flag, so "the main move" is a
  property of the order and cannot be true of two moves at once. Deleting one renumbers what
  is left for the same reason: a set with a hole where rank 0 was would be a position whose
  repertoire has no main move, and a new move added to it would land in the middle of the
  list.
* A line is added by replaying it from `chess.Board()`. That is what validates it — an
  illegal move is a `RepertoireError`, never a row — and it is also where the SAN comes
  from, so a stored SAN can never disagree with the position it was written in.
* Every node stores the normalised EPD *after* its move, through the explorer's own
  `normalize_fen`. That is what makes a lookup from a board transposition-aware:
  `subtrees_at` answers "what does my repertoire say here" for a position reached any way
  at all, without walking a path.
* **The tree is how it is stored; the position is what it is about.** Two move orders into
  one position are two nodes, and what is prepared there is what either of them holds
  (`_moves_from`). So a line that transposes into a prepared one ends on the move that gets
  there and stores nothing twice, the ranks count across both nodes, and a deleted move is
  deleted from both. What followed the position stays for as long as another move order
  still reaches it (`_keep_reachable`): dropping 1.e4 must not take the French away from
  somebody who also gets there by 1.d4 e6 2.e4.
* Adding a line is idempotent: a move already stored for the position is reused, so
  re-adding a line that is already in the tree creates nothing and changes no ranks.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any

from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from backend.db.enums import Color
from backend.db.models import RepertoireMove
from backend.db.types import utcnow
from backend.services import events as events_service
from backend.services.explorer import START_EPD, normalize_fen

EVENT_CHANGED = "repertoire.changed"

# What "the caller said nothing about the comment" looks like. `None` cannot be it: the
# contract gives `None` the meaning "clear it", and the two have to stay tellable apart.
UNCHANGED: Any = object()


# The most moves an imported PGN may hold. A repertoire is hundreds of moves, a big one a
# few thousand; past this the file is somebody's game database picked by mistake, and
# importing it would replace the repertoire with it.
MAX_IMPORT_MOVES = 20_000

# `[%eval 0.3]`, `[%clk 0:05:00]`, `[%csl Gd4]`: what other programs write into comments. A
# command holds no `[`, and saying so keeps a comment full of unclosed ones from being read to
# its end again from each of them.
_COMMENT_COMMAND = re.compile(r"\[%[^\[\]]*\]")

# The one command `export_pgn` writes itself: a move's place among the moves of its position,
# where the order of the variations around it does not already say it.
_RANK_COMMAND = re.compile(r"\[%rank\s+(\d{1,5})\s*\]")


class RepertoireError(ValueError):
    """A line that could not be played, or one with no moves in it."""


def tree(session: Session, color: Color) -> dict[str, Any]:
    """One colour's whole repertoire, as nested nodes.

    One SELECT and an assembly in Python rather than a walk per level: a repertoire is
    hundreds of rows at most, and a recursive query would be one round trip per ply for a
    payload the caller wants whole anyway.
    """
    rows = _rows(session, color)
    _nodes, roots = _assemble(rows)
    return {"color": str(color), "moves": roots}


def add_line(session: Session, color: Color, ucis: Sequence[str]) -> dict[str, Any]:
    """Store a line from the start position, creating only the moves that are missing.

    The whole line is replayed before any of it is written, which is what makes a bad line
    change nothing at all: the tenth move being illegal must not leave the first nine
    behind. A move counts as stored when the repertoire holds it in that position by any
    move order, so a line that transposes into a prepared one goes on there. Returns how
    many nodes were created and the tip the line ends on.
    """
    wanted = [str(uci).strip() for uci in ucis or () if str(uci).strip()]
    if not wanted:
        raise RepertoireError("a repertoire line needs at least one move in UCI")
    steps = _replay(wanted)

    at = START_EPD
    parent_id: int | None = None
    node: RepertoireMove | None = None
    created = 0
    for uci, san, epd in steps:
        moves = _moves_from(session, color, at)
        copies = [move for move in moves if move.move_uci == uci]
        # The copy in the branch being walked first, so a line stays in its own branch for
        # as long as that branch holds it.
        node = next((copy for copy in copies if copy.parent_id == parent_id), None) or next(
            iter(copies), None
        )
        if node is None:
            node = RepertoireMove(
                color=color,
                parent_id=parent_id,
                move_uci=uci,
                move_san=san,
                epd=epd,
                comment="",
                rank=_next_rank(moves),
            )
            session.add(node)
            session.flush()
            created += 1
        parent_id = node.id
        at = epd

    session.commit()
    if created:
        _notify()
    # The loop ran at least once, because `wanted` is not empty.
    assert node is not None
    return {"created": created, "tip": move_payload(node)}


def update_move(
    session: Session,
    move_id: int,
    *,
    comment: str | None = UNCHANGED,
    promote: bool = False,
) -> dict[str, Any]:
    """Rewrite a move's comment, promote it to the main line, or both.

    `comment=None` clears the comment; leaving the argument out leaves it alone. Promoting
    is a renumbering of every move from the position — the promoted move takes rank 0 and
    the others keep their order below it — which is what stops two moves both claiming to
    be the main line.
    """
    row = _get(session, move_id)
    if comment is not UNCHANGED:
        row.comment = str(comment).strip() if comment is not None else ""
    if promote:
        _promote(session, row)
    row.updated_at = utcnow()
    session.commit()
    _notify()
    return move_payload(row)


def delete_move(session: Session, move_id: int) -> dict[str, Any]:
    """Forget a move and everything the repertoire said after it.

    The move goes from the *position*: a second branch that reaches the position and holds
    the same move loses it too, or the move would still be there. What came after it stays
    where another move order still leads to it (`_keep_reachable`).

    The descendants are collected in Python and deleted by id rather than left to a
    cascade: SQLite enforces foreign keys only where the pragma is on for the connection,
    and a repertoire is small enough to be read whole.

    There is no undo, so the answer is what one needs: the `move` as it was, whether it was
    the main one, the `lines` that went, each whole from the start as `add_line` takes it,
    and the `comments` that stood on them. Added in the order they are given, the lines rank
    every move below the deleted one as it was (`_restoring_order`). What stayed because
    another move order leads to it is in neither.
    """
    row = _get(session, move_id)
    color, position = row.color, _position_before(session, row)
    removed = [
        move for move in _moves_from(session, color, position) if move.move_uci == row.move_uci
    ]
    rows = _rows(session, color)
    by_id = {each.id: each for each in rows}
    # Read before anything moves: what survives is hung onto another branch below.
    paths = {each.id: [step["uci"] for step in _path(each, by_id)] for each in rows}
    parents = {each.id: each.parent_id for each in rows}
    epds = {each.id: each.epd for each in rows}
    comments = {each.id: each.comment for each in rows if each.comment}
    answer: dict[str, Any] = {
        "color": str(color),
        "move": move_payload(row),
        "was_main": row.rank == 0,
    }
    doomed, regrown = _keep_reachable(rows, removed)
    going = set(doomed)
    order = _restoring_order([each for each in rows if each.id in going], parents, epds)
    answer["removed"] = len(doomed)
    # A move the next one goes on from is on that one's line already.
    answer["lines"] = [
        paths[each]
        for each, following in zip(order, [*order[1:], None], strict=True)
        if following is None or parents[following] != each
    ]
    answer["comments"] = [
        {"line": paths[each], "comment": comments[each]} for each in order if each in comments
    ]
    session.flush()
    session.execute(delete(RepertoireMove).where(RepertoireMove.id.in_(doomed)))
    session.flush()
    # The survivors close ranks. Leaving the gap would leave a position with no rank 0
    # in it, and "rank 0 is the main line" is the only thing that says which move is the
    # main line — a reader that believes the contract would find the position had none.
    for epd in {position, *regrown}:
        _apply_ranks(_moves_from(session, color, epd))
    session.commit()
    _notify()
    return answer


def subtrees_at(session: Session, color: Color, fen: str) -> list[dict[str, Any]]:
    """What the repertoire says in a position, however it was reached.

    Matched on the stored EPD rather than on a path, so a transposition finds the same
    preparation as the move order it was entered under. Each hit carries the path from the
    start position that reaches it and the subtree that continues from it. Read-only.
    """
    epd, _zobrist, _side = normalize_fen(fen)
    rows = _rows(session, color)
    nodes, _roots = _assemble(rows)
    by_id = {row.id: row for row in rows}
    return [
        {"path": _path(row, by_id), "node": nodes[row.id]}
        for row in rows
        if row.epd == epd
    ]


def moves_by_position(session: Session, color: Color) -> dict[str, list[dict[str, str]]]:
    """Everything one repertoire holds, keyed by position: what is prepared in each.

    Every position of the tree is a key, the ones a line ends on with an empty list, so
    "is this position prepared" and "what is prepared here" are both one lookup. Each move
    is there once, main move first, whichever branches hold it. Empty for an empty
    repertoire: the start position is in every tree that has a move, and in no other.
    """
    rows = _rows(session, color)
    epds = {row.id: row.epd for row in rows}
    found: dict[str, dict[str, dict[str, str]]] = {epd: {} for epd in epds.values()}
    for row in rows:
        before = START_EPD if row.parent_id is None else epds[row.parent_id]
        moves = found.setdefault(before, {})
        moves.setdefault(row.move_uci, {"uci": row.move_uci, "san": row.move_san})
    return {epd: list(moves.values()) for epd, moves in found.items()}


def export_pgn(session: Session, color: Color) -> str:
    """One colour's repertoire as a single PGN game with variations.

    One game rather than one per line: a repertoire is a tree, and a PGN game with nested
    variations is the same tree, so nothing has to be cut up and stitched back. The main
    move is the mainline and its alternatives follow in rank order, which is also the order
    `import_pgn` reads them back in. Comments travel as PGN comments. An empty repertoire
    is a game with no moves, which is still a file a board program opens.

    Where two branches share out the moves of one position, neither can show which of them
    all is the main one. Such a move carries its rank as a `[%rank …]` command in its
    comment, the PGN way of saying something to the program that wrote it.
    """
    import chess
    import chess.pgn

    game = chess.pgn.Game()
    game.headers["Event"] = f"{str(color).capitalize()} repertoire"
    game.headers["Site"] = "Blunderbase"
    game.headers["Date"] = utcnow().strftime("%Y.%m.%d")
    game.headers["White"] = "Repertoire" if color == Color.WHITE else "?"
    game.headers["Black"] = "Repertoire" if color == Color.BLACK else "?"
    game.headers["Result"] = "*"

    rows = _rows(session, color)
    _nodes, roots = _assemble(rows)
    epds = {row.id: row.epd for row in rows}
    ranks: dict[str, dict[str, int]] = {}
    for row in rows:
        moves = ranks.setdefault(START_EPD if row.parent_id is None else epds[row.parent_id], {})
        moves.setdefault(row.move_uci, len(moves))
    # Iterative: a line can be longer than Python likes to recurse.
    stack: list[tuple[Any, str, list[dict[str, Any]]]] = [(game, START_EPD, roots)]
    while stack:
        parent, position, children = stack.pop()
        for index, child in enumerate(children):
            rank = ranks[position][child["uci"]]
            comment = child["comment"]
            if rank != index:
                comment = f"{comment} [%rank {rank}]".strip()
            node = parent.add_variation(chess.Move.from_uci(child["uci"]), comment=comment)
            stack.append((node, child["epd"], child["children"]))

    exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
    return game.accept(exporter) + "\n"


def import_pgn(session: Session, color: Color, pgn: str) -> dict[str, Any]:
    """Replace one colour's repertoire with what a PGN holds.

    Replace, not merge: what was there is deleted, comments included, and the caller is
    expected to have said so to the owner first. The file is read to the end and checked
    before anything is deleted — a move that cannot be played, a game that does not start
    from the standard position, a file with no moves or with more than `MAX_IMPORT_MOVES`
    is a `RepertoireError` and the repertoire stays as it was.

    Every game in the file is read and they are merged into one tree, so a file of one
    game per line works as well as one game with variations. Order is kept: the first move
    seen at a position is its main move, by whichever move order the file gets there, unless
    an export of ours says otherwise (`_imported_ranks`). Comments are kept without the
    `[%eval …]` / `[%clk …]` commands other programs write into them; of two comments on the
    same move the first one wins. Returns how many moves were stored and how many were
    replaced.
    """
    import io

    import chess
    import chess.pgn

    # A tree of plain dicts first, keyed by UCI, so the same move in two games is one node.
    roots: dict[str, dict[str, Any]] = {}
    count = 0
    stream = io.StringIO(pgn.lstrip("﻿"))
    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            break
        if game.errors:
            raise RepertoireError(f"the PGN could not be read: {game.errors[0]}")
        if not game.variations:
            continue
        # A variant's game can start from the standard position too, and its moves need not
        # be legal chess: stored, they would break every replay on a standard board.
        if game.board().uci_variant != "chess":
            raise RepertoireError(
                f"{game.headers.get('Variant', 'this variant')} is not chess; "
                "a repertoire holds standard chess only"
            )
        if game.board().fen() != chess.STARTING_FEN:
            raise RepertoireError(
                "a repertoire starts from the standard position; "
                "this PGN has a game that starts somewhere else"
            )
        stack: list[tuple[Any, dict[str, dict[str, Any]]]] = [(game, roots)]
        while stack:
            parent, siblings = stack.pop()
            board = parent.board()
            for variation in parent.variations:
                move = variation.move
                if not move:
                    raise RepertoireError("the PGN has a null move, which is not a move")
                uci = move.uci()
                entry = siblings.get(uci)
                if entry is None:
                    after = variation.board()
                    epd, _zobrist, _side = normalize_fen(after.fen())
                    entry = {
                        "uci": uci,
                        "san": board.san(move),
                        "epd": epd,
                        "comment": "",
                        "rank": None,
                        "children": {},
                    }
                    siblings[uci] = entry
                    count += 1
                    if count > MAX_IMPORT_MOVES:
                        raise RepertoireError(
                            f"this PGN holds more than {MAX_IMPORT_MOVES} moves, "
                            "which is a game collection rather than a repertoire"
                        )
                if not entry["comment"]:
                    entry["comment"] = _plain_comment(variation.comment)
                said = _RANK_COMMAND.search(variation.comment)
                if said and entry["rank"] is None:
                    entry["rank"] = int(said[1])
                stack.append((variation, entry["children"]))
    if count == 0:
        raise RepertoireError("the PGN holds no moves")

    replaced = len(_rows(session, color))
    session.execute(delete(RepertoireMove).where(RepertoireMove.color == color))
    ranks = _imported_ranks(roots)
    pending: list[tuple[int | None, str, dict[str, dict[str, Any]]]] = [(None, START_EPD, roots)]
    while pending:
        parent_id, position, siblings = pending.pop()
        below: list[tuple[int | None, str, dict[str, dict[str, Any]]]] = []
        for entry in siblings.values():
            row = RepertoireMove(
                color=color,
                parent_id=parent_id,
                move_uci=entry["uci"],
                move_san=entry["san"],
                epd=entry["epd"],
                comment=entry["comment"],
                rank=ranks[position][entry["uci"]],
            )
            session.add(row)
            session.flush()
            below.append((row.id, entry["epd"], entry["children"]))
        # The main line's moves first: of two branches into one position the older row leads.
        pending.extend(reversed(below))
    session.commit()
    _notify()
    return {"color": str(color), "moves": count, "replaced": replaced}


def move_payload(
    row: RepertoireMove, children: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    """One node as every surface reads it. `children` is left out where it is not asked for."""
    payload: dict[str, Any] = {
        "id": row.id,
        "uci": row.move_uci,
        "san": row.move_san,
        # Never null in a payload: "no comment" and "the comment is empty" are the same
        # thing here, and a client that renders one should not have to check for both.
        "comment": row.comment or "",
        "rank": row.rank,
        "epd": row.epd,
    }
    if children is not None:
        payload["children"] = children
    return payload


# --- internals -------------------------------------------------------------


def _notify() -> None:
    """Tell every open tab a repertoire moved. The assistant writes here too, and a page that
    did not hear of it would go on offering moves that are gone."""
    events_service.emit({"event": EVENT_CHANGED})


def _restoring_order(
    doomed: Sequence[RepertoireMove], parents: dict[int, int | None], epds: dict[int, str]
) -> list[int]:
    """The ids of deleted moves in an order that ranks them as they were when added again.

    `add_line` ranks a move below the ones its position already has. So a move comes after
    the one it answers and after every better-ranked move of its position, and that one may
    stand in another branch. Otherwise it is depth-first, main line first. `doomed` is in
    sibling order; `parents` and `epds` are the tree before anything was moved.
    """
    gone = {row.id for row in doomed}
    below: dict[int | None, list[int]] = {}
    at_position: dict[str, list[RepertoireMove]] = {}
    needs: dict[int, list[int]] = {}
    for row in doomed:
        parent = parents[row.id]
        within = parent if parent in gone else None
        below.setdefault(within, []).append(row.id)
        rivals = at_position.setdefault(START_EPD if parent is None else epds[parent], [])
        needs[row.id] = [
            *(rival.id for rival in rivals if rival.rank < row.rank),
            *([within] if within is not None else []),
        ]
        rivals.append(row)

    order: list[int] = []
    placed: set[int] = set()
    entered: set[int] = set()
    walk = list(reversed(below.get(None, [])))
    while walk:
        each = walk.pop()
        walk.extend(reversed(below.get(each, [])))
        # What a move waits for is on top of it, the move it answers first.
        waiting = [each]
        while waiting:
            top = waiting[-1]
            if top in placed:
                waiting.pop()
            elif top in entered:
                waiting.pop()
                placed.add(top)
                order.append(top)
            else:
                entered.add(top)
                waiting.extend(need for need in needs[top] if need not in entered)
    return order


def _replay(ucis: Sequence[str]) -> list[tuple[str, str, str]]:
    """A line from the start position as `(uci, san, epd)` per move, or a `RepertoireError`.

    Nothing here touches the database: this is the whole of the validation, and it runs to
    the end of the line before the first row is written.
    """
    import chess

    board = chess.Board()
    steps: list[tuple[str, str, str]] = []
    for uci in ucis:
        try:
            move = board.parse_uci(uci)
        except ValueError as exc:
            raise RepertoireError(f"{uci!r} cannot be played here: {exc}") from None
        # `parse_uci` promises a move that is "either legal or a null move" — the null move
        # `0000` is returned before the legality check runs at all. It is not something a
        # repertoire can hold: it would store a node with SAN `--` whose EPD is the parent
        # position with the side to move flipped, which would then match transpositions in
        # `subtrees_at` and could only be got rid of by hand.
        if not move:
            raise RepertoireError(f"{uci!r} is not a move")
        san = board.san(move)
        board.push(move)
        epd, _zobrist, _side = normalize_fen(board.fen())
        steps.append((uci, san, epd))
    return steps


def _plain_comment(comment: str) -> str:
    """A PGN comment as the owner's words: no embedded commands, whitespace collapsed."""
    return " ".join(_COMMENT_COMMAND.sub(" ", comment or "").split())


def _imported_ranks(roots: dict[str, dict[str, Any]]) -> dict[str, dict[str, int]]:
    """The rank of every move a PGN holds, by position and UCI.

    Counted over all the branches that reach a position, in reading order: main line before
    alternatives. A position where `export_pgn` wrote a rank is ordered by the ranks instead;
    a move without one there stands where its rank puts it already.
    """
    places: dict[str, dict[str, int]] = {}
    told: set[str] = set()
    stack = [(START_EPD, roots)]
    while stack:
        position, siblings = stack.pop()
        moves = places.setdefault(position, {})
        for index, entry in enumerate(siblings.values()):
            if entry["rank"] is not None:
                told.add(position)
            moves.setdefault(entry["uci"], index if entry["rank"] is None else entry["rank"])
        stack.extend((entry["epd"], entry["children"]) for entry in reversed(siblings.values()))
    return {
        position: {
            uci: rank
            for rank, uci in enumerate(
                sorted(moves, key=moves.__getitem__) if position in told else moves
            )
        }
        for position, moves in places.items()
    }


def _rows(session: Session, color: Color) -> list[RepertoireMove]:
    """Every node of one tree, siblings already in the order they are shown in."""
    return list(
        session.scalars(
            select(RepertoireMove)
            .where(RepertoireMove.color == color)
            .order_by(RepertoireMove.rank, RepertoireMove.id)
        )
    )


def _assemble(
    rows: Sequence[RepertoireMove],
) -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]]]:
    """The rows as payloads hung off each other, plus the first moves.

    The rows arrive in sibling order, so appending each node to its parent as it comes is
    what puts the children in order — no sort per level.
    """
    nodes = {row.id: move_payload(row, children=[]) for row in rows}
    roots: list[dict[str, Any]] = []
    for row in rows:
        if row.parent_id is None:
            roots.append(nodes[row.id])
            continue
        parent = nodes.get(row.parent_id)
        if parent is not None:
            parent["children"].append(nodes[row.id])
    return nodes, roots


def _path(row: RepertoireMove, by_id: dict[int, RepertoireMove]) -> list[dict[str, Any]]:
    """The moves from the start position up to and including this one."""
    walked: list[RepertoireMove] = []
    current: RepertoireMove | None = row
    while current is not None:
        walked.append(current)
        current = by_id.get(current.parent_id) if current.parent_id is not None else None
    return [move_payload(step) for step in reversed(walked)]


def _get(session: Session, move_id: int) -> RepertoireMove:
    row = session.get(RepertoireMove, int(move_id))
    if row is None:
        raise LookupError(f"no repertoire move with id {move_id}")
    return row


def _position_before(session: Session, row: RepertoireMove) -> str:
    """The position a move is played from, as an EPD."""
    return START_EPD if row.parent_id is None else _get(session, row.parent_id).epd


def _moves_from(session: Session, color: Color, epd: str) -> list[RepertoireMove]:
    """Every move the tree holds in a position, by whichever move order it stands there.

    Main move first. A move entered under two orders is in the list twice, once per branch.
    """
    standing = select(RepertoireMove.id).where(
        RepertoireMove.color == color, RepertoireMove.epd == epd
    )
    after = RepertoireMove.parent_id.in_(standing)
    if epd == START_EPD:
        after = or_(after, RepertoireMove.parent_id.is_(None))
    return list(
        session.scalars(
            select(RepertoireMove)
            .where(RepertoireMove.color == color, after)
            .order_by(RepertoireMove.rank, RepertoireMove.id)
        )
    )


def _next_rank(moves: Sequence[RepertoireMove]) -> int:
    """Where a new move goes: below every move of its position, or 0 when it is the first.

    One past the highest rank in the set rather than a count of it. A count is the same
    number only while the ranks are 0..n-1, and it collides with an existing move the
    moment they are not — which would put a move added later in the *middle* of the list,
    the one place "a new move is an alternative below the others" does not allow.
    """
    return max((move.rank for move in moves), default=-1) + 1


def _promote(session: Session, row: RepertoireMove) -> None:
    """Make a move the main line, keeping the order of the ones it steps in front of."""
    moves = _moves_from(session, row.color, _position_before(session, row))
    # Stable, so everything but the promoted move stays in the order it was read in.
    _apply_ranks(sorted(moves, key=lambda move: move.move_uci != row.move_uci))


def _apply_ranks(order: Sequence[RepertoireMove]) -> None:
    """Number a position's moves from the top. Only the rows that move are touched.

    One number per *move*, so the copies two branches hold of it share a rank, and rank 0
    is one move however many branches reach the position.
    """
    ranks: dict[str, int] = {}
    for move in order:
        rank = ranks.setdefault(move.move_uci, len(ranks))
        if move.rank != rank:
            move.rank = rank
            move.updated_at = utcnow()


def _keep_reachable(
    rows: Sequence[RepertoireMove], removed: Sequence[RepertoireMove]
) -> tuple[list[int], set[str]]:
    """What really goes when `removed` goes, after saving what is still reached without it.

    A position under a removed move may also be the end of a line somewhere else in the
    tree, and what is prepared there is then stored only here. Those moves are hung onto
    the branch that survives, with their subtrees, and so is a comment on the position if
    the survivor has none. Repeated until nothing more can be saved, because every subtree
    that is kept can be what another line ran into.

    Returns the ids to delete and the positions that were given moves.
    """
    below: dict[int | None, list[RepertoireMove]] = {}
    for row in rows:
        below.setdefault(row.parent_id, []).append(row)
    epds = {row.id: row.epd for row in rows}
    gone = {row.id for row in removed}

    def subtree(top: Sequence[RepertoireMove]) -> list[RepertoireMove]:
        collected: list[RepertoireMove] = []
        frontier = list(top)
        while frontier:
            collected.extend(frontier)
            frontier = [
                child for row in frontier for child in below.get(row.id, []) if child.id not in gone
            ]
        return collected

    def before(row: RepertoireMove) -> str:
        return START_EPD if row.parent_id is None else epds[row.parent_id]

    doomed = {row.id: row for row in subtree(removed)}
    kept = [row for row in rows if row.id not in doomed]
    # Where a position still stands (None is the start, which always does), and which moves
    # it still has.
    homes: dict[str, RepertoireMove | None] = {START_EPD: None}
    for row in kept:
        homes.setdefault(row.epd, row)
    held = {(before(row), row.move_uci) for row in kept}

    regrown: set[str] = set()
    saved = True
    while saved:
        saved = False
        for row in list(doomed.values()):
            position = before(row)
            if (
                row.id not in doomed
                or row.id in gone
                or position not in homes
                or (position, row.move_uci) in held
            ):
                continue
            home = homes[position]
            row.parent_id = home.id if home is not None else None
            regrown.add(position)
            for survivor in subtree([row]):
                # A move further down may have found its own way out already.
                if doomed.pop(survivor.id, None) is None:
                    continue
                homes.setdefault(survivor.epd, survivor)
                held.add((before(survivor), survivor.move_uci))
            saved = True

    commented = {row.epd for row in rows if row.comment and row.id not in doomed}
    for row in doomed.values():
        home = homes.get(row.epd)
        if row.comment and home is not None and row.epd not in commented:
            home.comment = row.comment
            home.updated_at = utcnow()
            commented.add(row.epd)
    return list(doomed), regrown
