"""Fetching a Maia-3 model from the Maia team's Hugging Face page, when somebody asks for it.

Blunderbase ships no model. Each size is pinned to one revision and one checksum, so what
arrives is the file this version was tested with or nothing: a file that changed on the way,
or on their page, is thrown away.
"""

from __future__ import annotations

import errno
import hashlib
import shutil
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import httpx

HOST = "https://huggingface.co"
TIMEOUT = httpx.Timeout(connect=10.0, read=30.0, write=30.0, pool=30.0)
CHUNK = 256 * 1024
# Left free on the disk after a download: the library it shares the disk with keeps growing.
SPARE_BYTES = 100 * 1024 * 1024
PARTIAL_SUFFIX = ".part"


class DownloadError(RuntimeError):
    """The model did not arrive. `reason` is a name the web app has a sentence for."""

    def __init__(self, reason: str, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason


class DownloadCancelled(Exception):
    """Somebody pressed Cancel."""


@dataclass(frozen=True, slots=True)
class ModelFile:
    """One official file, down to the byte."""

    repository: str
    revision: str
    name: str
    bytes: int
    sha256: str

    @property
    def page(self) -> str:
        """Where a person reads about this model."""
        return f"{HOST}/{self.repository}"

    @property
    def url(self) -> str:
        return f"{HOST}/{self.repository}/resolve/{self.revision}/{self.name}"


def is_complete(file: ModelFile, path: Path) -> bool:
    """Whether the file at `path` is this one, byte for byte."""
    if not path.is_file() or path.stat().st_size != file.bytes:
        return False
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest() == file.sha256


def download(
    file: ModelFile,
    folder: Path,
    *,
    progress: Callable[[int], None] = lambda received: None,
    cancelled: Callable[[], bool] = lambda: False,
    client: httpx.Client | None = None,
) -> Path:
    """Fetch the file into `folder` and return where it is. Nothing half-done is left behind.

    It is written beside its final name and moved there only once its checksum is right, so a
    file under that name is always a whole one.
    """
    target = folder / file.name
    partial = folder / f"{file.name}{PARTIAL_SUFFIX}"
    http = client or httpx.Client(timeout=TIMEOUT, follow_redirects=True)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(folder).free < file.bytes + SPARE_BYTES:
            raise DownloadError("disk_full", f"no room for {file.name} in {folder}")
        digest, received = hashlib.sha256(), 0
        with http.stream("GET", file.url) as response, partial.open("wb") as handle:
            response.raise_for_status()
            for chunk in response.iter_bytes(CHUNK):
                if cancelled():
                    raise DownloadCancelled
                received += len(chunk)
                if received > file.bytes:
                    break
                digest.update(chunk)
                handle.write(chunk)
                progress(received)
        if received != file.bytes or digest.hexdigest() != file.sha256:
            raise DownloadError("damaged", f"{file.url} is not the file this version expects")
        partial.replace(target)
    except httpx.HTTPError as exc:
        raise DownloadError("network", f"{file.url}: {exc}") from exc
    except OSError as exc:
        reason = "disk_full" if exc.errno == errno.ENOSPC else "disk"
        raise DownloadError(reason, f"{file.name} could not be saved in {folder}: {exc}") from exc
    finally:
        partial.unlink(missing_ok=True)
        if client is None:
            http.close()
    return target
