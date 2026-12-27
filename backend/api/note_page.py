"""The page behind a public note link, as the one HTML document this process writes itself.

It is not the web app because of who opens it. A chat app reads the Open Graph tags out of
the raw HTML and runs no script, and the person who was sent the link has no session, so the
app would show them a login form. What they get is the board, the move and the note, in one
small document that loads nothing but its own picture.

**Every value on it goes through `escape`.** The note is whatever the owner, or their
assistant, typed. The content policy is the second lock: no script at all, one stylesheet
known by its hash, pictures from this origin.

The few fixed words are here rather than in the web app's catalogs, which only the browser
bundle carries, and follow `Accept-Language` because a stranger has chosen no language here.
"""

from __future__ import annotations

import base64
import hashlib
from html import escape

from backend.services import board_image
from backend.services.note_links import SharedNote, excerpt

DEFAULT_LANGUAGE = "en"
WORDS: dict[str, dict[str, str]] = {
    "en": {
        "title": "Chess note",
        "title_move": "Note on {move}",
        "board": "The position the note is about",
        "open": "Open in Blunderbase",
    },
    "de": {
        "title": "Schachnotiz",
        "title_move": "Notiz zu {move}",
        "board": "Die Stellung, um die es in der Notiz geht",
        "open": "In Blunderbase öffnen",
    },
}

# The dark theme's colours (`web/src/index.css`), written out because this page loads no
# stylesheet. `pre-wrap` is what keeps the note's own line breaks.
STYLE = """
:root { color-scheme: dark; }
body { margin: 0; background: #1d1e1f; color: #eeeeea;
  font: 1rem/1.6 ui-sans-serif, system-ui, "Helvetica Neue", Helvetica, Arial, sans-serif; }
main { max-width: 30rem; margin: 0 auto; padding: 1.5rem 1rem; }
img { display: block; width: 100%; height: auto; border-radius: 0.375rem; }
h1 { margin: 1.25rem 0 0.5rem; font-size: 1.125rem; font-weight: 600; }
p { margin: 0 0 1.5rem; white-space: pre-wrap; overflow-wrap: anywhere; }
a { color: #a8d0ef; }
"""

CONTENT_POLICY = "; ".join(
    (
        "default-src 'none'",
        "img-src 'self'",
        f"style-src 'sha256-{base64.b64encode(hashlib.sha256(STYLE.encode()).digest()).decode()}'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    )
)


def language(accepted: str | None) -> str:
    """The language of ours an `Accept-Language` likes best, English where it names none."""
    best, best_weight = DEFAULT_LANGUAGE, 0.0
    for entry in (accepted or "").split(","):
        tag, _, parameters = entry.partition(";")
        name = tag.strip().lower().partition("-")[0]
        weight = _weight(parameters)
        if name in WORDS and weight > best_weight:
            best, best_weight = name, weight
    return best


def render(shared: SharedNote, *, server: str, path: str, app_path: str, lang: str) -> str:
    """The document.

    `path` is the link's own address without `/game`, which the pictures hang off; `server`
    is this deployment's origin, because a preview card wants absolute addresses.
    """
    words = WORDS[lang]
    title = (
        words["title_move"].format(move=shared.move) if shared.move is not None else words["title"]
    )
    # A note may be only a symbol, which the title already shows: then there is no paragraph,
    # and a preview card, which wants some description, repeats the title.
    said = shared.text or shared.gist
    body = f"<p>{escape(said)}</p>\n" if said else ""
    meta = [
        ("property", "og:type", "article"),
        ("property", "og:site_name", "Blunderbase"),
        ("property", "og:title", title),
        ("property", "og:description", excerpt(said or title)),
        ("name", "twitter:card", "summary_large_image" if shared.placement else "summary"),
    ]
    board = ""
    if shared.placement:
        width, height = board_image.CARD_SIZE
        meta += [
            ("property", "og:image", f"{server}{path}/card.png"),
            ("property", "og:image:type", "image/png"),
            ("property", "og:image:width", str(width)),
            ("property", "og:image:height", str(height)),
            ("property", "og:image:alt", words["board"]),
        ]
        size = board_image.BOARD_SIZE
        board = (
            f'<img src="{escape(path)}/board.png" width="{size}" height="{size}" '
            f'alt="{escape(words["board"])}">\n'
        )
    tags = "\n".join(
        f'<meta {kind}="{name}" content="{escape(value)}">' for kind, name, value in meta
    )
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>{escape(title)}</title>
{tags}
<style>{STYLE}</style>
</head>
<body>
<main>
{board}<h1>{escape(title)}</h1>
{body}<a href="{escape(app_path)}">{escape(words["open"])}</a>
</main>
</body>
</html>
"""


def _weight(parameters: str) -> float:
    """The `q` of one `Accept-Language` entry: 1 where it says none, 0 where it is no number."""
    name, _, value = parameters.strip().partition("=")
    if name.strip().lower() != "q":
        return 1.0
    try:
        return float(value)
    except ValueError:
        return 0.0
