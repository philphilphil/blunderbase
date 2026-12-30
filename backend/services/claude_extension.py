"""The extension that connects the Claude desktop app to this Blunderbase.

Claude's app reaches a server on the internet by itself, but one on this computer or in the
home network only through a local process, which it installs from an `.mcpb` file: a zip with
a manifest and, here, a small bridge from stdin/stdout to `/mcp`
(`backend/data/claude_extension/`; the format is at
https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md). It replaces a recipe
that had the owner install Node.js and edit a JSON file.

The file is put together per download because of the one thing a prepared one gets wrong: the
address this Blunderbase is reached at. The key is **not** in it. The file is the kind of
thing that stays in a downloads folder or is passed on; Claude asks for the key while
installing and keeps it in the system's own key store.
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from pathlib import Path

from backend import __version__

FILENAME = "blunderbase.mcpb"
TEMPLATE = Path(__file__).resolve().parents[1] / "data" / "claude_extension"
FILES = ("icon.png", "server/index.js")
SEMVER = re.compile(r"\d+\.\d+\.\d+")


def build(address: str) -> bytes:
    """The `.mcpb` file for the Blunderbase at `address`."""
    manifest = json.loads((TEMPLATE / "manifest.json").read_text(encoding="utf-8"))
    # Claude refuses a manifest without a semantic version, which a checkout that was never
    # installed has none of; it keeps the template's.
    if SEMVER.match(__version__):
        manifest["version"] = __version__
    manifest["user_config"]["address"]["default"] = address
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for name in FILES:
            bundle.writestr(name, (TEMPLATE / name).read_bytes())
    return archive.getvalue()
