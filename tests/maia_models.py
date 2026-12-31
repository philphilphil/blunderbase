"""Maia-3 files small enough for a test, written the way PyTorch writes them."""

from __future__ import annotations

import io
import pickle
import sys
import types
import zipfile
from collections import OrderedDict
from pathlib import Path
from typing import Any

import numpy as np

from backend.adapters.maia3 import Shape, blank_network

TINY = Shape(width=16, heads=2, per_square=4, bias_width=8, layers=2)


class _Tensor:
    def __init__(self, key: str, array: np.ndarray, **changed: Any) -> None:
        self.key, self.array, self.changed = key, array, changed

    def __reduce__(self) -> Any:
        strides = tuple(step // 4 for step in self.array.strides)
        size = self.changed.get("size", self.array.shape)
        offset = self.changed.get("offset", 0)
        return _torch_utils._rebuild_tensor_v2, (
            _Storage(self.key, self.array.size),
            offset,
            size,
            self.changed.get("stride", strides),
            False,
            OrderedDict(),
        )


class _Storage:
    def __init__(self, key: str, count: int) -> None:
        self.key, self.count = key, count


class _Pickler(pickle.Pickler):
    def persistent_id(self, item: Any) -> Any:
        if isinstance(item, _Storage):
            return ("storage", _torch.FloatStorage, item.key, "cpu", item.count)
        return None


def _rebuild_tensor_v2(*_: Any) -> None:  # pragma: no cover - only its name is written
    raise AssertionError


_torch = types.ModuleType("torch")
_torch_utils = types.ModuleType("torch._utils")
_rebuild_tensor_v2.__module__ = "torch._utils"
_torch_utils._rebuild_tensor_v2 = _rebuild_tensor_v2  # type: ignore[attr-defined]
_torch.FloatStorage = type("FloatStorage", (), {"__module__": "torch"})  # type: ignore[attr-defined]


def write_model(
    path: Path,
    *,
    extra: Any = None,
    damage: dict[str, Any] | None = None,
    compression: int = zipfile.ZIP_STORED,
) -> Path:
    """A model of `TINY`'s shape. `extra` joins the pickle; `damage` misdescribes one array."""
    weights = blank_network(TINY).weights
    state = OrderedDict(
        (name, _Tensor(str(index), array, **(damage or {} if index == 0 else {})))
        for index, (name, array) in enumerate(weights.items())
    )
    buffer = io.BytesIO()
    known = {"torch": _torch, "torch._utils": _torch_utils}
    before = {name: sys.modules.get(name) for name in known}
    sys.modules.update(known)
    try:
        _Pickler(buffer, protocol=2).dump({"model_state_dict": state, "extra": extra})
    finally:
        for name, module in before.items():
            if module is None:
                del sys.modules[name]
            else:
                sys.modules[name] = module
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression) as archive:
        archive.writestr("model/data.pkl", buffer.getvalue())
        for index, array in enumerate(weights.values()):
            archive.writestr(f"model/data/{index}", array.astype("<f4").tobytes())
    return path
