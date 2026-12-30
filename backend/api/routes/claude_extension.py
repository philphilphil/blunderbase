"""`/claude-extension` — the file that connects the Claude desktop app to this server."""

from __future__ import annotations

from fastapi import APIRouter, Request, Response

from backend.api.deps import browser_url
from backend.services import claude_extension

router = APIRouter(prefix="/claude-extension", tags=["mcp-keys"])


@router.post("", response_class=Response, summary="Download the extension for the Claude app")
def download_extension(request: Request) -> Response:
    """An `.mcpb` file with this server's address filled in, and no key.

    A POST although it writes nothing: only there can the browser's `Origin` be trusted
    (`browser_url`), and the owner is about to paste a key next to that address.
    """
    return Response(
        claude_extension.build(browser_url(request)),
        # Not `application/zip`, which Safari unpacks as soon as it has it.
        media_type="application/octet-stream",
        headers={"content-disposition": f'attachment; filename="{claude_extension.FILENAME}"'},
    )
