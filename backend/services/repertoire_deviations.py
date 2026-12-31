"""Where the owner's games leave their repertoire.

`services.repertoire` holds the plan and `services.explorer` the games, and neither knows
the other. This module puts one against the other, for a whole library at a time.

The rules:

* **A game leaves at its last prepared position, not at its first unprepared one.** What is
  compared are positions, so a game that steps out of the move order and transposes back has
  not left yet. That is also what makes this one query rather than a replay per game: the
  highest ply of each game whose position the repertoire holds.
* **What happened there is one of four things.** Another move than the prepared ones was
  played (`left`), the repertoire has nothing prepared from there (`line_ended`), the game
  itself was over (`game_ended`), or its moves stop there without a result (`unfinished`): a
  correspondence game still being played, which may yet leave. The first is a slip or a
  surprise, the second is a line worth extending, and counting them as one thing would hide
  both.
* `by` is whose move it was, the owner's or the opponent's. It is said for `line_ended` too:
  a line that ends on the owner's own move is waiting for the next surprise, one that ends on
  the opponent's leaves the owner to think.
* A game that never stood in a prepared position was set up from somewhere else. It is
  counted as `outside` and listed nowhere, because it cannot leave what it was never in.
* An empty repertoire has nothing to leave. It answers `repertoire_empty` rather than that
  every game left it on move 1.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from backend.db.enums import Color, Result, RunStatus
from backend.db.models import (
    AnalysisRun,
    Game,
    GamePosition,
    MoveEval,
    Position,
    RepertoireMove,
)
from backend.services import repertoire as repertoire_service
from backend.services.explorer import START_EPD, GameScope
from backend.services.games import (
    DRAW,
    LOSS,
    WIN,
    game_summary,
    outcome_from,
    score_from,
)

LEFT = "left"
LINE_ENDED = "line_ended"
GAME_ENDED = "game_ended"
UNFINISHED = "unfinished"
REASONS = (LEFT, LINE_ENDED, GAME_ENDED, UNFINISHED)

OWNER = "owner"
OPPONENT = "opponent"
MOVERS = (OWNER, OPPONENT)

EVERY_GAME = GameScope()


@dataclass(slots=True)
class _Exit:
    """One game at the last prepared position it stood in."""

    game_id: int
    ply: int
    epd: str
    move_uci: str | None
    move_san: str | None
    outcome: str | None
    reason: str
    by: str | None


def deviations(
    session: Session,
    color: Color,
    *,
    scope: GameScope = EVERY_GAME,
    by: str | None = None,
    reason: str | None = None,
    limit: int = 20,
    offset: int = 0,
    departures: int = 20,
) -> dict[str, Any]:
    """Every game the owner had `color` in, at the point where it left that repertoire.

    `games` is one page of them, newest first. `departures` is all of them, grouped by
    position and move and most frequent first, which is where to look for what to prepare
    next; a game whose moves end inside the repertoire made no such move and is in no group. `by`
    and `reason` narrow both, and `total` and `departures_total` are how many there are.
    `counts` is over every game of the scope whatever was narrowed, so that a caller asking
    only for the owner's own slips still sees how many there were beside them.
    """
    prepared = repertoire_service.moves_by_position(session, color)
    if not prepared:
        return {
            "color": str(color),
            "repertoire_empty": True,
            "games": [],
            "total": 0,
            "departures": [],
            "departures_total": 0,
        }

    exits = _exits(session, color, scope, prepared)
    played = session.scalar(
        select(func.count()).select_from(Game).where(Game.owner_color == color, *scope.conditions())
    )
    counts = {
        "games": played or 0,
        "left_by_owner": sum(1 for one in exits if one.reason == LEFT and one.by == OWNER),
        "left_by_opponent": sum(1 for one in exits if one.reason == LEFT and one.by == OPPONENT),
        LINE_ENDED: sum(1 for one in exits if one.reason == LINE_ENDED),
        GAME_ENDED: sum(1 for one in exits if one.reason == GAME_ENDED),
        UNFINISHED: sum(1 for one in exits if one.reason == UNFINISHED),
        "outside": (played or 0) - len(exits),
    }

    wanted = [
        one
        for one in exits
        if (by is None or one.by == by) and (reason is None or one.reason == reason)
    ]
    page = wanted[max(offset, 0) :][: max(limit, 0)]
    groups = _grouped(wanted)
    shown = groups[: max(departures, 0)]

    # The games a group is read off are its newest, so one lookup serves both lists.
    ids = {one.game_id for one in page} | {group[0].game_id for group in shown}
    games = {game.id: game for game in session.scalars(select(Game).where(Game.id.in_(ids)))}
    evals = _evals_at(session, page)
    return {
        "color": str(color),
        "counts": counts,
        "games": [
            {
                "game": game_summary(games[one.game_id]),
                **_where(one, games[one.game_id], prepared),
                **evals.get(one.game_id, {}),
            }
            for one in page
        ],
        "total": len(wanted),
        "departures": [
            _departure_row(group, games[group[0].game_id], prepared) for group in shown
        ],
        "departures_total": len(groups),
    }


def _exits(
    session: Session,
    color: Color,
    scope: GameScope,
    prepared: dict[str, list[dict[str, str]]],
) -> list[_Exit]:
    """Each game's last prepared position and what was played there, newest game first."""
    held = select(RepertoireMove.epd).where(RepertoireMove.color == color)
    positions = select(Position.id).where(or_(Position.fen == START_EPD, Position.fen.in_(held)))
    last = (
        select(GamePosition.game_id.label("game_id"), func.max(GamePosition.ply).label("ply"))
        .join(Game, GamePosition.game_id == Game.id)
        .where(
            GamePosition.position_id.in_(positions),
            Game.owner_color == color,
            *scope.conditions(),
        )
        .group_by(GamePosition.game_id)
        .subquery()
    )
    statement = (
        select(
            GamePosition.game_id,
            GamePosition.ply,
            GamePosition.move_uci,
            GamePosition.move_san,
            Position.fen,
            Position.side_to_move,
            Game.result,
        )
        .join(
            last,
            and_(GamePosition.game_id == last.c.game_id, GamePosition.ply == last.c.ply),
        )
        .join(Position, GamePosition.position_id == Position.id)
        .join(Game, GamePosition.game_id == Game.id)
        .order_by(Game.played_at.desc().nulls_last(), Game.id)
    )
    return [_exit(color, prepared, *row) for row in session.execute(statement)]


def _exit(
    color: Color,
    prepared: dict[str, list[dict[str, str]]],
    game_id: int,
    ply: int,
    move_uci: str | None,
    move_san: str | None,
    epd: str,
    side: Color,
    result: Result,
) -> _Exit:
    if move_uci is None:
        reason, by = UNFINISHED if result == Result.UNKNOWN else GAME_ENDED, None
    else:
        reason = LEFT if prepared[epd] else LINE_ENDED
        by = OWNER if side == color else OPPONENT
    return _Exit(
        game_id=game_id,
        ply=ply,
        epd=epd,
        move_uci=move_uci,
        move_san=move_san,
        outcome=outcome_from(color, result),
        reason=reason,
        by=by,
    )


def _grouped(exits: Sequence[_Exit]) -> list[list[_Exit]]:
    """The same move out of the same position, most games first and the newest among equals."""
    groups: dict[tuple[str, str], list[_Exit]] = {}
    for one in exits:
        if one.move_uci is not None:
            groups.setdefault((one.epd, one.move_uci), []).append(one)
    # Stable, and the exits came newest first, so equals stay in that order.
    return sorted(groups.values(), key=lambda group: -len(group))


def _where(
    one: _Exit, game: Game, prepared: dict[str, list[dict[str, str]]]
) -> dict[str, Any]:
    """The last prepared position, how this game got there, and what was played instead."""
    return {
        "reason": one.reason,
        "by": one.by,
        "ply": one.ply,
        "move_number": (one.ply + game.ply_offset) // 2 + 1,
        "fen": one.epd,
        "line": " ".join(game.moves_san[: one.ply]),
        "move_uci": one.move_uci,
        "move_san": one.move_san,
        "prepared": [move["san"] for move in prepared[one.epd]],
    }


def _departure_row(
    group: Sequence[_Exit], newest: Game, prepared: dict[str, list[dict[str, str]]]
) -> dict[str, Any]:
    """One group with its count and score, its line and move number read off its newest game."""
    outcomes = [one.outcome for one in group]
    scores = [score for score in map(score_from, outcomes) if score is not None]
    return {
        **_where(group[0], newest, prepared),
        "games": len(group),
        "wins": outcomes.count(WIN),
        "draws": outcomes.count(DRAW),
        "losses": outcomes.count(LOSS),
        "score": round(sum(scores) / len(scores), 4) if scores else None,
        "last_played": newest.played_at,
        "last_game_id": newest.id,
    }


def _evals_at(session: Session, exits: Sequence[_Exit]) -> dict[int, dict[str, Any]]:
    """What the move out of the repertoire was worth, for the games an engine has been over.

    From the side of whoever played it, like every other stored evaluation. The run that
    answers is the one `games.run_rank` puts last among those that evaluated the move: a run
    somebody asked for over an import pass, then the newer.
    """
    moved = [one for one in exits if one.move_uci is not None]
    if not moved:
        return {}
    statement = (
        select(
            AnalysisRun.game_id,
            MoveEval.win_after,
            MoveEval.win_loss,
            MoveEval.classification,
        )
        .join(AnalysisRun, MoveEval.run_id == AnalysisRun.id)
        .where(
            AnalysisRun.status == RunStatus.DONE,
            MoveEval.win_after.is_not(None),
            or_(
                *(
                    and_(AnalysisRun.game_id == one.game_id, MoveEval.ply == one.ply)
                    for one in moved
                )
            ),
        )
        .order_by(AnalysisRun.priority > 0, AnalysisRun.id)
    )
    # In rank order, so the last one written for a game is the one that answers.
    return {
        game_id: {
            "win_after": win_after,
            "win_loss": win_loss,
            "classification": str(classification) if classification else None,
        }
        for game_id, win_after, win_loss, classification in session.execute(statement)
    }
