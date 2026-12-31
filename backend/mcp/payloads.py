from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any

from mcp.types import TextContent

# Everything a coach tool sends is read by a model, so a payload pays for every byte of
# itself: no indentation, no key that carries `None`, and floats rounded to the precision
# the number actually has.
SEPARATORS = (",", ":")
DIGITS = 3

# Timestamps go out to the minute. A game was played at a time of day (the stats layer
# aggregates by hour), but nothing here is answered by its seconds.
STAMP_FORMAT = "%Y-%m-%dT%H:%MZ"

# The fields of a game summary a card keeps. The rest of what `games.game_summary` builds
# — source id, dedup material, the raw ratings of both sides — is for the UI.
GAME_FIELDS = (
    "id",
    "source",
    "played_at",
    "color",
    "outcome",
    "result",
    "opponent",
    "opponent_rating",
    "rating",
    "speed",
    "time_control",
    "variant",
    "eco",
    "opening",
    "termination",
    "ply_count",
)

# A move's own quality is only worth a key when it went wrong; "good" on 40 plies is 400
# bytes saying nothing.
NOTABLE = frozenset({"inaccuracy", "mistake", "blunder"})

# What only some notes have, left out of a row where it is empty or false.
NOTE_MARKS = frozenset({"symbols", "shapes", "stray", "has_board"})

# Keys whose value is a moment in time, wherever they turn up. Shortening them here means
# a payload passed straight through from a service still goes out to the minute.
STAMP_KEYS = frozenset(
    {
        "at",
        "created_at",
        "finished_at",
        "first_game",
        "last_game",
        "last_played",
        "played_at",
        "since",
        "started_at",
        "until",
        "updated_at",
    }
)


def result(payload: Mapping[str, Any]) -> TextContent:
    """One tool payload as the single compact JSON block the model receives."""
    text = json.dumps(compact(payload), separators=SEPARATORS, ensure_ascii=False, default=str)
    return TextContent(type="text", text=text)


def compact(value: Any, digits: int = DIGITS) -> Any:
    """Drop every null, round every float and shorten every timestamp, all the way down."""
    if isinstance(value, Mapping):
        return {
            key: stamp(item) if key in STAMP_KEYS else compact(item, digits)
            for key, item in value.items()
            if item is not None
        }
    if isinstance(value, str | bytes):
        return value
    if isinstance(value, Sequence):
        return [compact(item, digits) for item in value if item is not None]
    if isinstance(value, bool | int):
        return value
    if isinstance(value, float):
        return round(value, digits)
    return value


def stamp(value: Any) -> str | None:
    """An ISO timestamp shortened to the minute, in UTC."""
    if value is None:
        return None
    moment = value
    if isinstance(value, str):
        try:
            moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return value
    if not isinstance(moment, datetime):
        return str(value)
    if moment.tzinfo is not None:
        moment = moment.astimezone(UTC)
    return moment.strftime(STAMP_FORMAT)


def game_row(summary: Mapping[str, Any]) -> dict[str, Any]:
    """A game as one line of a list: who, when, what happened, which opening."""
    row = {field: summary.get(field) for field in GAME_FIELDS}
    row["played_at"] = stamp(summary.get("played_at"))
    if summary.get("color") is None:
        # Nobody's account played in this one, so "opponent" means nothing and the two
        # names are the only way to say who did.
        row["white"] = summary.get("white")
        row["black"] = summary.get("black")
    # The ids of the collections the game is in, which list_collections names. Only when
    # there are some: an empty list on every row of a library without collections is bytes
    # saying nothing.
    if summary.get("collections"):
        row["collections"] = list(summary["collections"])
    # Where a set-up or chess960 game starts, so its plies can be read as moves; only on
    # such a game, for the same reason.
    if summary.get("start_fen"):
        row["start_fen"] = summary["start_fen"]
    return row


def game_card(card: Mapping[str, Any], *, curve_points: int) -> dict[str, Any]:
    """A game the way "check my last two games" wants it: the row plus what went wrong."""
    row = game_row(card)
    row["analyzed"] = bool(card.get("analyzed"))
    # `deep` is what a card folded before the single analysis pass calls the same thing.
    if card.get("requested", card.get("deep")):
        row["requested"] = True
    # Said only when true, like `requested`: an unanalysed game on its way through the queue
    # is "wait a moment", not "never looked at".
    if card.get("queued"):
        row["queued"] = True
    points = eval_curve(card.get("eval_curve") or (), curve_points)
    if points:
        row["eval_curve"] = points
    moments = [moment_row(entry) for entry in card.get("worst_moments") or ()]
    if moments:
        row["worst_moments"] = moments
    return row


def eval_curve(points: Sequence[Mapping[str, Any]], limit: int) -> list[list[float]]:
    """The eval curve as `[[ply, win%], ...]`, thinned to at most `limit` points.

    Pairs rather than objects, and thinned rather than whole: the shape of the game is
    what a coach reads off a curve, and it survives both.
    """
    usable = [point for point in points if point.get("win") is not None]
    if not usable:
        return []
    if limit > 0 and len(usable) > limit:
        step = len(usable) / limit
        kept = [usable[int(index * step)] for index in range(limit - 1)]
        kept.append(usable[-1])
        usable = kept
    return [[int(point["ply"]), round(float(point["win"]), 1)] for point in usable]


def moment_row(entry: Mapping[str, Any]) -> dict[str, Any]:
    """One move that cost something, with the move that would not have."""
    return {
        "ply": entry.get("ply"),
        "move_number": entry.get("move_number"),
        "san": entry.get("san"),
        "classification": entry.get("classification"),
        "win_loss": _round(entry.get("win_loss"), 1),
        "best_move_uci": entry.get("best_move_uci"),
    }


def worst_moment(entry: Mapping[str, Any]) -> dict[str, Any]:
    """A moment from `stats.get_worst_recent_moments`, which carries its own game."""
    row = moment_row(entry)
    row["kind"] = entry.get("kind")
    row["best_move_san"] = entry.get("best_move_san")
    row["phase"] = entry.get("phase")
    row["piece"] = entry.get("piece")
    row["fen"] = entry.get("fen")
    game = entry.get("game")
    if isinstance(game, Mapping):
        row["game"] = game_row(game)
    return row


def blunder(entry: Mapping[str, Any]) -> dict[str, Any]:
    """One of `stats.list_blunders`: a moment, and the clock the owner was playing on."""
    return {**worst_moment(entry), "clock_left": _round(entry.get("clock_left"), 1)}


def deviation_game(entry: Mapping[str, Any]) -> dict[str, Any]:
    """A game where it left the repertoire, its evaluation rounded like a move's."""
    return {
        **entry,
        "game": game_row(entry["game"]),
        "win_after": _round(entry.get("win_after"), 1),
        "win_loss": _round(entry.get("win_loss"), 1),
    }


def knowledge(answer: Mapping[str, Any]) -> dict[str, Any]:
    """`position_knowledge`, its games and notes as every other tool writes them."""
    games = answer["games"]
    return {
        **answer,
        "notes": [note_row(note) for note in answer["notes"]],
        "games": {
            **games,
            "recent": [{**row, "game": game_row(row["game"])} for row in games["recent"]],
        },
    }


def most_played(payload: Mapping[str, Any], limit: int) -> dict[str, Any]:
    """A stats answer cut to its `limit` most played buckets, saying how many it left out.

    For the one dimension with a bucket per opening, of which a library has hundreds, most
    of them one game. The total still covers every game. A comparison of two windows keeps
    the same openings in both and in the delta, or a cut in one would read as a change.
    """
    windows = [payload[key] for key in ("then", "now") if key in payload] or [payload]
    games: dict[str, int] = {}
    for window in windows:
        for bucket in window["buckets"]:
            games[bucket["key"]] = games.get(bucket["key"], 0) + bucket["games"]
    kept = set(sorted(games, key=lambda key: -games[key])[:limit])
    if len(kept) == len(games):
        return dict(payload)

    def cut(part: Mapping[str, Any]) -> dict[str, Any]:
        return {**part, "buckets": [row for row in part["buckets"] if row["key"] in kept]}

    left_out = {"buckets_left_out": len(games) - len(kept)}
    if "then" not in payload:
        return {**cut(payload), **left_out}
    return {**payload, **{key: cut(payload[key]) for key in ("then", "now", "delta")}, **left_out}


def move_row(
    move: Mapping[str, Any], *, include_lines: bool, include_maia: bool
) -> dict[str, Any]:
    """One ply of a game: what was played, what it was worth, what was better.

    Who moved and the move number come from the service row, which numbers from the game's
    own start: a game set up with Black to move has Black on ply 0, so a coach reading ply
    parity would hand every move to the wrong side.

    The numbers are the mover's: `cp`, `mate` and `win_after` after the move, `best_lines`
    in the position before it.
    """
    classification = move.get("classification")
    notable = classification in NOTABLE
    row: dict[str, Any] = {
        "ply": move.get("ply"),
        "move_number": move.get("move_number"),
        "color": move.get("color"),
        "san": move.get("san"),
        "cp": move.get("eval_after_cp"),
        "mate": move.get("eval_after_mate"),
        "win_after": _round(move.get("win_after"), 1),
        "clock": _round(move.get("clock"), 1),
    }
    if notable:
        row["classification"] = classification
        row["win_loss"] = _round(move.get("win_loss"), 1)
        row["best_move_uci"] = move.get("best_move_uci")
    if include_maia and move.get("maia"):
        row["maia"] = move["maia"]
    if include_lines and move.get("best_lines"):
        row["best_lines"] = mover_lines(move["best_lines"], black=move.get("color") == "black")
    return row


def position_eval(answer: Mapping[str, Any]) -> dict[str, Any]:
    """`analysis.analyze_position`, its lines turned to the side its own `cp` is read from."""
    black = str(answer["fen"]).split()[1] == "b"
    return {**answer, "lines": mover_lines(answer.get("lines") or (), black=black)}


def mover_lines(lines: Sequence[Mapping[str, Any]], *, black: bool) -> list[dict[str, Any]]:
    """Engine lines from the mover's side, like every other evaluation a tool answers with.

    They are stored, and sent to the web app, from White's side, and the game screen draws
    them so. A model reads the line's number beside the move's own, where two signs for one
    position name the wrong player as better, so they are turned here and only here.
    """
    if not black:
        return [dict(line) for line in lines]
    return [
        {
            **line,
            **{key: -line[key] for key in ("cp", "mate") if line.get(key) is not None},
        }
        for line in lines
    ]


def run_row(run: Mapping[str, Any]) -> dict[str, Any]:
    """One analysis pass over a game, as the coach needs to tell them apart.

    By what it did — the engine, the limit each move stopped at, how many lines — and
    whether somebody asked for it, which is also why it answers over an import pass.
    `maia_only` is always said: a Maia fill carries a node budget like any pass but searched
    nothing, and without the flag a coach reads it as the game analysed twice.
    """
    return {
        "id": run.get("id"),
        "status": run.get("status"),
        "requested": bool(run.get("requested")),
        "engine_id": run.get("engine_id"),
        "engine": run.get("engine"),
        "maia": run.get("maia"),
        "maia_only": bool(run.get("maia_only")),
        "nodes": run.get("nodes"),
        "depth": run.get("depth"),
        "seconds": run.get("seconds"),
        "multipv": run.get("multipv"),
        "ply_start": run.get("ply_start"),
        "ply_end": run.get("ply_end"),
        "finished_at": stamp(run.get("finished_at")),
    }


def note_row(note: Mapping[str, Any]) -> dict[str, Any]:
    row = dict(note)
    row["created_at"] = stamp(note.get("created_at"))
    updated = stamp(note.get("updated_at"))
    row["updated_at"] = updated if updated != row["created_at"] else None
    return _without_empty_marks(row)


def line_row(line: Mapping[str, Any]) -> dict[str, Any]:
    """A kept variation, its notes without the empty lists most of them would carry."""
    return {**line, "notes": [_without_empty_marks(note) for note in line.get("notes") or ()]}


def live_state(state: Mapping[str, Any]) -> dict[str, Any]:
    """The live board without what only a page can use: the ids a click on a move names, and
    the note its buttons update."""
    left_out = ("tree", "at", "note_id", "note_saved")
    return {key: value for key, value in state.items() if key not in left_out}


def _without_empty_marks(note: Mapping[str, Any]) -> dict[str, Any]:
    """`NOTE_MARKS` only where there are some: most notes are words alone, on their move."""
    return {key: value for key, value in note.items() if value or key not in NOTE_MARKS}


def _round(value: Any, digits: int) -> Any:
    return round(float(value), digits) if isinstance(value, int | float) else value
