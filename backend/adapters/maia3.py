"""Maia-3 inside this process, read straight from the Maia team's own `.pt` file.

A UCI Maia is somebody's build of lc0 with its weights and its libraries around it, which is
more than most people will install. The network itself is small enough to compute with NumPy,
so an engine whose path is a `.pt` file is not started: it is loaded here and answers the
same questions as `MaiaAdapter`, for the server, the desktop app and a runner alike.

- **Nothing in the file is run.** A `.pt` is a zip around a pickle, and a pickle can call
  anything it can name. `_Weights` lets it name the three things a file of weights needs and
  refuses the rest, and every array is checked against the storage it claims to lie in.
- **The moves before the position count.** The network looks at the last eight positions, and
  guesses about two moves in a hundred more with them than without. They are read off the
  board's own move stack; a board set up from a FEN has none, and its one position stands in
  for all eight, as in training.
- **Questions are asked together.** All levels of all plies go through in batches, spread over
  one small set of threads that every game in the process shares. Several games at once then
  queue for those threads instead of each bringing its own.
- **One copy per file.** The weights are read-only, so every worker shares them.
"""

from __future__ import annotations

import io
import math
import os
import pickle
import threading
import time
import weakref
import zipfile
from collections import OrderedDict
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import chess

# The threads below are the parallelism, so OpenBLAS must not start a set of its own under each
# of them. It reads this once, while NumPy is loaded, and it is taken back straight after: an
# engine started from this process inherits the environment and may well use OpenBLAS too.
_THREADS_VARIABLE = "OPENBLAS_NUM_THREADS"
_had = os.environ.get(_THREADS_VARIABLE)
os.environ[_THREADS_VARIABLE] = "1"
import numpy as np  # noqa: E402

if _had is None:
    del os.environ[_THREADS_VARIABLE]
else:
    os.environ[_THREADS_VARIABLE] = _had

from backend.adapters.maia import (  # noqa: E402
    DEFAULT_MULTIPV,
    OPPO_ELO,
    SELF_ELO,
    HumanModelUnavailableError,
    PolicyMove,
)
from backend.adapters.stockfish import EngineProbe, UciOption  # noqa: E402
from backend.config import MAIA_MAX_RATING, MAIA_MIN_RATING  # noqa: E402

HISTORY = 8
PLANES = 12


def _cores() -> int:
    """The processors this process may use. A container's limit is not in `os.cpu_count()`."""
    cores = getattr(os, "process_cpu_count", os.cpu_count)() or 2
    try:
        quota, period = Path("/sys/fs/cgroup/cpu.max").read_text().split()
        return min(cores, max(1, int(quota) // int(period)))
    except (OSError, ValueError, ZeroDivisionError):
        return cores  # no container, or one without a limit ("max")


# Half the machine, and no more than eight: past that the memory is the limit.
THREADS = max(1, min(8, _cores() // 2))
DEFAULT_RATING = 1500
# The rating is fed in as a point between two learned ends, 0 and this.
_ELO_SPAN = 5000
_ELO_WIDTH = 128
_SQUARES = 64
# The policy's first 64 x 64 entries are from-to; 8 x 8 x 4 promotions follow.
_MOVES = _SQUARES * _SQUARES
_PROMOTIONS = "qrbn"

F32 = np.float32
Array = np.ndarray


# --- reading the file --------------------------------------------------------


class _FloatStorage:
    """What the pickle calls `torch.FloatStorage`. Only ever a name, never made."""


class _Weights(pickle.Unpickler):
    """An unpickler that can build a dictionary of float arrays and nothing else."""

    def __init__(self, archive: zipfile.ZipFile, root: str) -> None:
        super().__init__(io.BytesIO(_member(archive, f"{root}/data.pkl")))
        self._archive = archive
        self._root = root
        self._storages: dict[str, Array] = {}

    def find_class(self, module: str, name: str) -> Any:
        if (module, name) == ("collections", "OrderedDict"):
            return OrderedDict
        if (module, name) == ("torch", "FloatStorage"):
            return _FloatStorage
        if (module, name) == ("torch._utils", "_rebuild_tensor_v2"):
            return _tensor
        raise pickle.UnpicklingError(f"it asks for {module}.{name}, which no weights file needs")

    def persistent_load(self, pid: Any) -> Array:
        kind, storage, key, _device, count = pid
        if kind != "storage" or storage is not _FloatStorage:
            raise pickle.UnpicklingError("it holds something other than 32-bit floats")
        if key not in self._storages:
            raw = _member(self._archive, f"{self._root}/data/{key}")
            self._storages[key] = np.frombuffer(raw, dtype="<f4", count=int(count))
        return self._storages[key]


def _member(archive: zipfile.ZipFile, name: str) -> bytes:
    # torch stores its members uncompressed, so none can unpack to more than the file holds.
    if archive.getinfo(name).compress_type != zipfile.ZIP_STORED:
        raise pickle.UnpicklingError(f"{name} is compressed, which torch never does")
    return archive.read(name)


def _tensor(
    storage: Array, offset: int, size: Sequence[int], stride: Sequence[int], *_: Any
) -> Array:
    """One array out of its storage. The strides come from the file, so they are checked."""
    if not isinstance(storage, np.ndarray) or len(size) != len(stride):
        raise pickle.UnpicklingError("it holds a damaged array")
    if offset < 0 or any(part < 1 for part in size) or any(step < 0 for step in stride):
        raise pickle.UnpicklingError("it holds a damaged array")
    last = offset + sum((part - 1) * step for part, step in zip(size, stride, strict=True))
    if last >= len(storage) or math.prod(size) > len(storage):
        raise pickle.UnpicklingError("it holds an array that is longer than its data")
    view = np.lib.stride_tricks.as_strided(
        storage[offset:],
        tuple(size),
        [step * storage.itemsize for step in stride],
        writeable=False,
    )
    # Not copied where it is in order already, or a model would take its size twice.
    return np.ascontiguousarray(view)


def read_weights(path: str | Path) -> dict[str, Array]:
    """The arrays in a Maia-3 `.pt`, by name."""
    try:
        with zipfile.ZipFile(Path(path).expanduser()) as archive:
            root = archive.namelist()[0].split("/")[0]
            loaded = _Weights(archive, root).load()
        weights = {
            name: array
            for name, array in loaded.get("model_state_dict", loaded).items()
            # Each layer lists the shared attention table again, and the ponder head is only
            # used in training.
            if not name.endswith("self_attn.smolgen_weight") and "ponder" not in name
        }
    except FileNotFoundError as exc:
        raise HumanModelUnavailableError(f"there is no model at {path}") from exc
    except Exception as exc:
        # Whatever a damaged or hostile file trips over, the answer is the same.
        raise HumanModelUnavailableError(f"{path} is not a Maia-3 model: {exc}") from exc
    return weights


# --- the network -------------------------------------------------------------


def _gelu(x: Array) -> Array:
    """GELU with erf by Abramowitz and Stegun 7.1.26, good to 1.5e-7: NumPy has no erf."""
    a = np.abs(x) * F32(1 / math.sqrt(2))
    t = 1 / (1 + F32(0.3275911) * a)
    poly = F32(1.061405429) * t - F32(1.453152027)
    poly = poly * t + F32(1.421413741)
    poly = poly * t - F32(0.284496736)
    poly = poly * t + F32(0.254829592)
    erf = 1 - poly * t * np.exp(-a * a)
    return x * F32(0.5) * (1 + np.copysign(erf, x))


def _softmax(x: Array) -> Array:
    x = np.exp(x - x.max(-1, keepdims=True))
    x /= x.sum(-1, keepdims=True)
    return x


def _layer_norm(x: Array, weight: Array, bias: Array) -> Array:
    centred = x - x.mean(-1, keepdims=True)
    variance = (centred * centred).mean(-1, keepdims=True)
    return centred / np.sqrt(variance + F32(1e-5)) * weight + bias


def _rms_norm(x: Array, weight: Array) -> Array:
    return x / np.sqrt((x * x).mean(-1, keepdims=True) + np.finfo(F32).eps) * weight


class Network:
    """The Maia-3 transformer: 64 squares in, a policy over moves and a result out."""

    def __init__(self, weights: Mapping[str, Array]) -> None:
        self.weights = dict(weights)
        try:
            layers = {
                int(name.split(".")[2])
                for name in self.weights
                if name.startswith("transformer.layers.")
            }
            self.layers = max(layers) + 1
            self.width = self.weights["token_projection.weight"].shape[0]
            # Positions asked at once: 16, 8 and 4 for the three sizes. Every thread holds the
            # arithmetic of one batch, which makes that 20 to 25 MB whatever the size. The
            # small ones need the larger batches to be quick on many cores, the large one not.
            self.batch = max(1, 4096 // self.width)
            shared = self.weights["smolgen_shared_weight"].shape[1]
            biases = self.weights["transformer.layers.0.self_attn.ln2.weight"].shape[0]
            self.heads = biases // shared
            # One small question, so that a file of the wrong shapes is refused when it is
            # loaded and not in the middle of a game.
            blank = np.zeros((1, _SQUARES, HISTORY * PLANES), F32)
            policy, result = self(blank, np.array([1500]), np.array([1500]))
        except (KeyError, ValueError, ZeroDivisionError, IndexError) as exc:
            raise HumanModelUnavailableError(f"not a Maia-3 model: {exc}") from exc
        if policy.shape != (1, _MOVES + 256) or result.shape != (1, 3):
            raise HumanModelUnavailableError("not a Maia-3 model: it answers in another shape")

    def _linear(self, x: Array, name: str) -> Array:
        y = x @ self.weights[f"{name}.weight"].T
        bias = self.weights.get(f"{name}.bias")
        return y if bias is None else y + bias

    def _rating(self, ratings: Array) -> Array:
        share = (np.clip(ratings, 0, _ELO_SPAN) / _ELO_SPAN).astype(F32)[:, None]
        low = self.weights["elo_embedding_low.weight"]
        high = self.weights["elo_embedding_high.weight"]
        mixed = share * low + (1 - share) * high
        return np.broadcast_to(mixed[:, None], (len(ratings), _SQUARES, _ELO_WIDTH))

    def __call__(self, tokens: Array, ratings: Array, opponents: Array) -> tuple[Array, Array]:
        """The raw policy and the raw loss/draw/win, for the side to move."""
        weights = self.weights
        x = np.concatenate([tokens, self._rating(ratings), self._rating(opponents)], -1)
        x = self._linear(x, "token_projection")
        for layer in range(self.layers):
            name = f"transformer.layers.{layer}."
            seen = self._attention(x, f"{name}self_attn.")
            x = _rms_norm(x + seen, weights[f"{name}norm1.weight"])
            inner = _gelu(self._linear(x, f"{name}linear1"))
            x = _rms_norm(x + self._linear(inner, f"{name}linear2"), weights[f"{name}norm2.weight"])
        x = _layer_norm(x, weights["transformer.norm.weight"], weights["transformer.norm.bias"])

        origin = self._linear(x, "proj_sq_from")
        target = self._linear(x, "proj_sq_to")
        scale = F32(math.sqrt(origin.shape[-1]))
        moves = origin @ target.transpose(0, 2, 1) / scale
        # A promotion starts from the seventh rank's from-to score and adds one per piece.
        piece = (target[:, 56:64] @ weights["promo_bias_proj.weight"].T * scale)[:, None]
        promotions = moves[:, 48:56, 56:64, None] + piece
        policy = np.concatenate([moves.reshape(len(x), -1), promotions.reshape(len(x), -1)], 1)

        pooled = _layer_norm(x.mean(1), weights["last_ln.weight"], weights["last_ln.bias"])
        hidden = np.maximum(self._linear(pooled, "fc_value_hid"), 0)
        return policy, self._linear(hidden, "fc_value")

    def _attention(self, x: Array, name: str) -> Array:
        weights, batch, heads = self.weights, len(x), self.heads
        size = self.width // heads
        # The position itself decides how strongly each square looks at each other one.
        if f"{name}sm1.weight" in weights:
            y = self._linear(x, f"{name}sm1").reshape(batch, -1)
        else:
            y = x.mean(1)
        y = _gelu(self._linear(y, f"{name}sm2"))
        y = _layer_norm(y, weights[f"{name}ln1.weight"], weights[f"{name}ln1.bias"])
        y = _gelu(self._linear(y, f"{name}sm3"))
        y = _layer_norm(y, weights[f"{name}ln2.weight"], weights[f"{name}ln2.bias"])
        bias = y.reshape(batch, heads, -1) @ weights["smolgen_shared_weight"].T
        bias = bias.reshape(batch, heads, _SQUARES, _SQUARES)

        query, key, value = (
            (x @ part.T).reshape(batch, _SQUARES, heads, size).transpose(0, 2, 1, 3)
            for part in np.split(weights[f"{name}mha.in_proj_weight"], 3)
        )
        attention = _softmax(query @ key.transpose(0, 1, 3, 2) / F32(math.sqrt(size)) + bias)
        mixed = (attention @ value).transpose(0, 2, 1, 3).reshape(batch, _SQUARES, self.width)
        return self._linear(mixed, f"{name}mha.out_proj")


@dataclass(frozen=True, slots=True)
class Shape:
    """What tells one Maia-3 size from another."""

    width: int
    heads: int
    # What each square contributes to the attention bias; 0 where the squares are averaged.
    per_square: int
    bias_width: int
    layers: int = 8


# The three sizes the Maia team publishes, by the name of the file.
SHAPES = {
    "maia3-5m.pt": Shape(width=256, heads=8, per_square=0, bias_width=64),
    "maia3-23m.pt": Shape(width=512, heads=16, per_square=32, bias_width=128),
    "maia3-79m.pt": Shape(width=1024, heads=32, per_square=32, bias_width=128),
}
_NAMES = {256: "Maia-3 5M", 512: "Maia-3 23M", 1024: "Maia-3 79M"}


def blank_network(shape: Shape) -> Network:
    """A network of this shape that has learned nothing, to time a computer with.

    The arithmetic costs the same whatever the numbers are, so this answers how long a model
    would take here before anyone has downloaded it. All layers are the same arrays: the
    largest model is 300 MB, which a small server may not have to spare for a look at a table.
    """
    generator = np.random.default_rng(0)

    def noise(*size: int) -> Array:
        return generator.standard_normal(size, dtype=F32) * F32(0.02)

    def linear(name: str, out: int, into: int, *, bias: bool = True) -> dict[str, Array]:
        weight = {f"{name}.weight": noise(out, into)}
        return weight | {f"{name}.bias": noise(out)} if bias else weight

    def norm(name: str, size: int) -> dict[str, Array]:
        return {f"{name}.weight": np.ones(size, F32), f"{name}.bias": np.zeros(size, F32)}

    width, inner = shape.width, shape.bias_width
    weights = {
        "smolgen_shared_weight": noise(_MOVES, inner),
        "elo_embedding_low.weight": noise(1, _ELO_WIDTH),
        "elo_embedding_high.weight": noise(1, _ELO_WIDTH),
        "promo_bias_proj.weight": noise(4, width),
        **linear("token_projection", width, HISTORY * PLANES + 2 * _ELO_WIDTH),
        **norm("transformer.norm", width),
        **norm("last_ln", width),
        **linear("fc_value_hid", width, width),
        **linear("fc_value", 3, width),
        **linear("proj_sq_from", width, width, bias=False),
        **linear("proj_sq_to", width, width, bias=False),
    }
    seen = shape.per_square * _SQUARES or width
    layer = {
        "self_attn.mha.in_proj_weight": noise(3 * width, width),
        **linear("self_attn.mha.out_proj", width, width, bias=False),
        **linear("self_attn.sm2", inner, seen),
        **norm("self_attn.ln1", inner),
        **linear("self_attn.sm3", shape.heads * inner, inner),
        **norm("self_attn.ln2", shape.heads * inner),
        **linear("linear1", 2 * width, width),
        **linear("linear2", width, 2 * width),
        "norm1.weight": np.ones(width, F32),
        "norm2.weight": np.ones(width, F32),
    }
    if shape.per_square:
        layer |= linear("self_attn.sm1", shape.per_square, width)
    for index in range(shape.layers):
        weights |= {f"transformer.layers.{index}.{name}": array for name, array in layer.items()}
    return Network(weights)


# --- a board as the network sees it ------------------------------------------


def _planes(board: chess.Board) -> Array:
    """One position, 64 squares by 12 pieces, from the side to move's end of the board."""
    planes = np.zeros((_SQUARES, PLANES), F32)
    flip = 0 if board.turn else 56
    for square, piece in board.piece_map().items():
        own = 0 if piece.color == board.turn else 6
        planes[square ^ flip, piece.piece_type - 1 + own] = 1
    return planes


def _history(board: chess.Board) -> list[Array]:
    """The last eight positions, oldest first, as far back as the board remembers."""
    past = board.copy(stack=HISTORY - 1)
    planes = [_planes(past)]
    while past.move_stack:
        past.pop()
        planes.append(_planes(past))
    return planes[::-1]


def _tokens(history: Sequence[Array]) -> Array:
    recent = list(history[-HISTORY:])
    return np.concatenate([recent[0]] * (HISTORY - len(recent)) + recent, 1)


def _move_index(board: chess.Board, move: chess.Move) -> int:
    """Where the policy keeps this move, seen from the side to move's end."""
    flip = 0 if board.turn else 56
    target = move.to_square
    if board.is_castling(move):
        # Chess960 writes castling as king takes rook; the network knows only where it lands.
        file = 6 if board.is_kingside_castling(move) else 2
        target = chess.square(file, chess.square_rank(move.from_square))
    origin, target = move.from_square ^ flip, target ^ flip
    if move.promotion is None:
        return origin * _SQUARES + target
    piece = _PROMOTIONS.index(chess.piece_symbol(move.promotion))
    return _MOVES + (origin - 48) * 32 + (target - 56) * 4 + piece


def _permille(raw: Array) -> tuple[int, int, int]:
    """Loss, draw and win in whole permille that add up to 1,000."""
    exact = [float(share) * 1000 for share in _softmax(raw.astype(np.float64))]
    whole = [int(share) for share in exact]
    short = 1000 - sum(whole)
    for index in sorted(range(3), key=lambda i: whole[i] - exact[i])[: max(0, short)]:
        whole[index] += 1
    return whole[0], whole[1], whole[2]


_threads = ThreadPoolExecutor(THREADS, thread_name_prefix="maia3")


def _run(network: Network, asked: Sequence[tuple[Array, tuple[int, int]]], head: int) -> Array:
    """One head's answers (0 the policy, 1 the result) for every question, in order."""

    def answer(start: int) -> Array:
        batch = asked[start : start + network.batch]
        tokens = np.stack([entry for entry, _pair in batch])
        ratings = np.array([pair for _entry, pair in batch])
        return network(tokens, ratings[:, 0], ratings[:, 1])[head]

    return np.concatenate(list(_threads.map(answer, range(0, len(asked), network.batch))))


# Once the rounds have taken this long together, no other is started.
SPEED_TEST_SECONDS = 1.0


def seconds_per_question(shape: Shape) -> float:
    """How long a model of this shape takes per position here, as a game's pass would run it.

    The best of three rounds, as long as they are quick: a round that shares the computer with
    something else says how busy it is, not how fast. A slow computer gets one, which is long
    enough to even that out.
    """
    network = blank_network(shape)
    board = _tokens([_planes(chess.Board())])
    asked = [(board, (DEFAULT_RATING, DEFAULT_RATING))] * (16 * THREADS)
    rounds: list[float] = []
    while len(rounds) < 3 and sum(rounds) < SPEED_TEST_SECONDS:
        started = time.perf_counter()
        _run(network, asked, 0)
        rounds.append(time.perf_counter() - started)
    return min(rounds) / len(asked)


# --- the adapter -------------------------------------------------------------

_loaded: weakref.WeakValueDictionary[tuple[str, int, int], Network] = weakref.WeakValueDictionary()
_loading = threading.Lock()


def load_network(path: str | Path) -> Network:
    """The network in this file, shared with everyone else in the process who holds it."""
    file = Path(path).expanduser()
    try:
        stat = file.stat()
    except OSError as exc:
        raise HumanModelUnavailableError(f"there is no model at {path}") from exc
    # A replaced file is another model, whatever its name.
    key = (str(file), stat.st_mtime_ns, stat.st_size)
    with _loading:
        network = _loaded.get(key)
        if network is None:
            network = Network(read_weights(file))
            _loaded[key] = network
        return network


def declared_options() -> tuple[UciOption, ...]:
    """The two ratings a UCI build of Maia-3 declares, so both are asked the same way."""
    return tuple(
        UciOption(
            name=name,
            type="spin",
            default=DEFAULT_RATING,
            min=MAIA_MIN_RATING,
            max=MAIA_MAX_RATING,
        )
        for name in (SELF_ELO, OPPO_ELO)
    )


def probe(path: str | Path) -> EngineProbe:
    """Load the file once and say what it is, as `stockfish.probe_engine` does for a binary."""
    return EngineProbe(name=_name(load_network(path)), options=declared_options())


def _name(network: Network) -> str:
    return _NAMES.get(network.width, "Maia-3")


class Maia3Adapter:
    """`MaiaAdapter`'s questions, answered without a process."""

    supports_rating = True

    def __init__(
        self,
        path: str | Path,
        *,
        options: Mapping[str, Any] | None = None,
        multipv: int = DEFAULT_MULTIPV,
        load: Callable[[str | Path], Network] = load_network,
    ) -> None:
        self.options = dict(options or {})
        self.multipv = max(1, int(multipv))
        self._network: Network | None = load(path)
        self.name = _name(self._network)

    def stderr_tail(self, limit: int = 0) -> str | None:
        return None

    def declared_options(self) -> tuple[UciOption, ...]:
        return declared_options()

    def policy(
        self,
        board: chess.Board,
        *,
        rating: int | None = None,
        opponent_rating: int | None = None,
        multipv: int | None = None,
    ) -> list[PolicyMove]:
        """The moves this model expects a human to play here, best first."""
        own = int(rating or self.options.get(SELF_ELO) or DEFAULT_RATING)
        other = int(opponent_rating or self.options.get(OPPO_ELO) or own)
        return self._ask([board], [(own, other)], multipv)[0][0]

    def policy_at(
        self,
        board: chess.Board,
        ratings: Sequence[int],
        *,
        opponent_rating: int | None = None,
        multipv: int | None = None,
    ) -> dict[str, list[PolicyMove]]:
        """One policy per rating level, keyed as `MoveEval.maia_policy` keys them."""
        return self.policies([board], ratings, opponent_rating=opponent_rating, multipv=multipv)[0]

    def policies(
        self,
        boards: Sequence[chess.Board],
        ratings: Sequence[int],
        *,
        opponent_rating: int | None = None,
        multipv: int | None = None,
    ) -> list[dict[str, list[PolicyMove]]]:
        """`policy_at` for many positions at once."""
        levels = [int(rating) for rating in ratings]
        if not levels:
            raise HumanModelUnavailableError("no rating level requested")
        pairs = [(level, int(opponent_rating or level)) for level in levels]
        return [
            {str(level): moves for level, moves in zip(levels, answers, strict=True)}
            for answers in self._ask(boards, pairs, multipv)
        ]

    def close(self) -> None:
        self._network = None

    def __enter__(self) -> Maia3Adapter:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _ask(
        self, boards: Sequence[chess.Board], pairs: Sequence[tuple[int, int]], multipv: int | None
    ) -> list[list[list[PolicyMove]]]:
        """Per board and pair of ratings, the likeliest moves and how each would end.

        Two passes. The first gives the policy; the second asks for the result after each
        move it kept, because the network rates a position and not a move. There the other
        side is to move, so the ratings swap and wins and losses with them.
        """
        network = self._network
        if network is None:
            raise HumanModelUnavailableError("this Maia has been closed")
        wanted = max(1, int(multipv or self.multipv))
        histories = [_history(board) for board in boards]
        asked = [(_tokens(history), pair) for history in histories for pair in pairs]
        policy = _run(network, asked, 0)

        after: list[tuple[Array, tuple[int, int]]] = []
        kept: list[list[tuple[chess.Move, float, tuple[int, int, int] | None]]] = []
        for index, board in enumerate(boards):
            legal = list(board.legal_moves)
            columns = [_move_index(board, move) for move in legal]
            next_tokens: dict[chess.Move, Array] = {}
            finished: dict[chess.Move, tuple[int, int, int]] = {}
            for level, (own, other) in enumerate(pairs):
                moves: list[tuple[chess.Move, float, tuple[int, int, int] | None]] = []
                if legal:
                    shares = _softmax(policy[index * len(pairs) + level][columns])
                    for place in np.argsort(-shares, kind="stable")[:wanted]:
                        move = legal[place]
                        if move not in next_tokens and move not in finished:
                            played = board.copy(stack=False)
                            played.push(move)
                            ended = _ended(played)
                            if ended is None:
                                next_tokens[move] = _tokens([*histories[index], _planes(played)])
                            else:
                                finished[move] = ended
                        moves.append((move, float(shares[place]), finished.get(move)))
                        if move in next_tokens:
                            after.append((next_tokens[move], (other, own)))
                kept.append(moves)
        results = iter(_run(network, after, 1)) if after else iter(())

        answers = [
            [
                _policy_move(
                    boards[number // len(pairs)],
                    rank,
                    move,
                    share,
                    # The raw result is the opponent's: their loss is this side's win.
                    _permille(next(results)) if ended is None else ended,
                )
                for rank, (move, share, ended) in enumerate(moves, 1)
            ]
            for number, moves in enumerate(kept)
        ]
        return [answers[at : at + len(pairs)] for at in range(0, len(answers), len(pairs))]


def _ended(played: chess.Board) -> tuple[int, int, int] | None:
    """Win, draw and loss for whoever just moved, or None while the game goes on.

    The network only ever saw positions somebody still had to move in. Asked about a finished
    one it guesses, and calls stalemate with a queen up a sure win.
    """
    outcome = played.outcome()
    if outcome is None:
        return None
    return (0, 1000, 0) if outcome.winner is None else (1000, 0, 0)


def _policy_move(
    board: chess.Board, rank: int, move: chess.Move, share: float, result: tuple[int, int, int]
) -> PolicyMove:
    win, draw, loss = result
    return PolicyMove(
        rank=rank,
        uci=board.uci(move),
        san=board.san(move),
        # Four places, which is what the library stores.
        probability=round(share, 4),
        win_permille=win,
        draw_permille=draw,
        loss_permille=loss,
        expected_score=round((win + draw / 2) / 1000, 4),
    )
