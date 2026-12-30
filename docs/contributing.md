# Contributing

How this repository is built and shipped: the manual, translations, the vendored opening
names, cutting a release, running the tests. Nothing here says how Blunderbase is *used* or
*operated* — that is the manual's, and only the manual's. The system design is in
[ARCHITECTURE.md](ARCHITECTURE.md), the decisions behind it in [adr/](adr).

## Working on it

Prerequisites: Python 3.12+, uv, Node 22+, pnpm.

```bash
make install          # uv sync + pnpm install
make run              # migrations, API + /events + /mcp on :8765, Vite on :5273
make engines          # register this machine's Stockfish (and Maia) as local engines
make test             # uv run pytest + pnpm test
```

## The manual

`manual/` is the user and operator manual, and it is the truth for anything a person sees
or operates: a screen, a setting, a keyboard shortcut, a CLI flag, a yaml key, an
environment variable. It is MkDocs Material, configured by `mkdocs.yml` at the repository
root.

```bash
make docs         # build into manual-site/, --strict
make docs-serve   # the same with a live-reloading server on :8000
```

The Guide mirrors the app's rail: one chapter per rail entry, under a few headings in the
sidebar (`nav` in `mkdocs.yml`; a page's address does not depend on them). Inside a chapter the
headings follow that screen's sections in the order they appear on it, and a long chapter
groups them under a few H2s by what a person wants to do. Nothing from another screen is
described there, only linked.

`manual/en` and `manual/de` are the two language trees, and every page exists in both. The
German is written as German, not translated sentence by sentence — the first attempt at
that read like nonsense and was thrown out. A German page keeps the same headings in the
same order, and each is pinned to the English heading's slug with attr_list
(`## Verwalten { #manage }`), so a link to an anchor — from the manual or from the app's
Manual link — lands on the same section in either language. The build validates anchors, so a
missing one fails `make docs`. Should a German page ever be missing, the i18n plugin falls
back to the English one.

The build lands in `manual-site/`, which is what the backend serves at `/manual/` without a
login and what `scripts/site.sh` puts under blunderbase.org/manual/. Both come from this one
source, so the manual in a running container is the manual for that version.

`tests/test_manual_content.py` derives every `Settings` field and every argparse subcommand
from the code and fails when one of them is not written down in `manual/en/operate/`. A new
setting or command is not finished until it is in the manual.

### Its screenshots

The pictures in the manual are taken by a script, in English and German and in the dark
theme only, so a changed screen is one command away from a new picture:

```bash
make manual-shots                  # every shot, both languages
make manual-shots only=dashboard   # one shot
```

It builds the web app, copies `data/demo.db` to a temporary database, furnishes it and serves
it as a normal install, then deletes it. Your own library is not opened, no engine starts, and
a run in which something tried to reach the network fails. The files are
`manual/<language>/assets/shots/<name>.webp`.

Three files, of which the first is the one people edit:

- `scripts/manual_shots.py` — the table, `SHOTS`, and the program;
- `scripts/manual_library.py` — what the library holds beyond the demo: collections, notes,
  a repertoire, correspondence games, engines;
- `scripts/manual_camera.py` — the classes the table is written in, and the taking.

**Adding a shot.** An entry in `SHOTS` names the page, what to press first, the elements to
crop to, and the annotations. There are three, `Marker` (a number beside something), `Box`
(an outline around it) and `Arrow` (to it, with or without a number), and each names what it
points at rather than where that is:

- `Named("button", "Sync all")` for a role and its English label, which is looked up in the
  German catalog for the German picture. Never write the German into the script. A label that
  has a `context` in the code needs it here too;
- a CSS selector of attributes or ids (`[data-testid="board-column"]`); a `data-shot="…"`
  attribute in the component where it has none. No classes, no `:first-child`;
- `Nth(target, 2)` for one of a list, counted from 0.

A target that is missing, there twice or outside the picture fails the run and says which
shot, language and target it was. A picture has no text of its own, only numbers: put it on
the page in both languages with an ordered list under it that says what the numbers are.

Crop tightly: the manual shows a picture about 750 pixels wide. One that is narrower than
that is shown at its own size and needs its width on the page, half of the file's:
`![…](../assets/shots/rail.webp){ width=240 }`.

**The library** is written through `backend/services/` only. One library serves both
languages, so its texts are names, openings and pawn moves that read the same in either. The
clock stands still an hour after the demo's newest game, for the server and for the page, so
a retake of an unchanged app is the same picture and the demo does not grow old.

Look at every picture before committing it: nothing should be cut off or sit under a number,
in either language.

`tests/test_manual_shots.py` needs no browser and runs in CI. It fails when

- a label in the table is no longer a string of the app in both languages, or a `data-shot`,
  `data-testid` or id is no longer in its code. So whoever renames a button hears that a
  picture points at it, and which;
- the library can no longer be furnished, because a service changed;
- a page shows a picture that does not exist, a picture is on no page or in one language
  only, a narrow one has no width, or the table and the files differ;
- a Manual link in the app names a page or heading the manual does not have.

It cannot tell that a picture is out of date: retake the shots a UI change shows up in, in
the same change.

## Languages

The web app speaks English and German; what that means for a reader is in the manual. This
is how it is built.

[Lingui](https://lingui.dev). The English text in a component *is* the source string —
`<Trans>Nothing to analyse yet</Trans>`, `` t`Save note` `` — and its message id is derived
from it, so there is no key file to keep in step with the code. Four forms, and which one
depends only on where the string sits:

| Where | Use |
|---|---|
| Text in JSX | `<Trans>…</Trans>` from `@lingui/react/macro`; the whole sentence in one, links and `<strong>` inside it |
| A string in a component or hook (`title`, `aria-label`, a toast) | `const { t } = useLingui()` from `@lingui/react/macro`, then `` t`…` `` |
| A label in a module-level table | `` msg`…` `` from `@lingui/core/macro`, typed `MessageDescriptor`, resolved with `i18n._()` where it is rendered |
| A helper with no React in it | the global `t` from `@lingui/core/macro` |

Plurals are `<Plural>` / `plural()`; the same English word with two meanings gets a
`context`. Never build a sentence from translated fragments.

The catalogs are `web/src/locales/{en,de}/messages.po`, checked in. `pnpm i18n` (from
`web/`) re-extracts them from the source after a string is added or changed; the English one
is only a listing, the German one is where translations go, with `msgstr ""` marking what is
still missing. CI runs the extraction and fails when the checked-in catalogs differ from
what the code says, so a new string cannot ship unnoticed. The `.po` files are compiled at
build time by the Vite plugin; nothing generated is committed. Tests activate English with an
empty catalog, so what they read is the source text and no test has to know a language
exists.

Only the web app is translated. The MCP tools, the backend's error text and the CLI stay
English: an assistant reads those, not a person, and a coach that is handed a German tool
description answers worse. The landing page has a German copy at `/de/`
(`site/de/index.html`), written by hand rather than generated.

**Adding a language.** Add its tag to `locales` in `web/lingui.config.ts` and to `LOCALES`
and `LOCALE_NAMES` in `web/src/lib/i18n/locale.ts` (the name is in the language itself),
run `pnpm i18n`, translate `web/src/locales/<tag>/messages.po`, and add the tag to
`isLocale`. Number and date formatting follows the browser, not the chosen language, so
nothing else changes. A language the manual is also written in needs its locale adding to
the `i18n` plugin in `mkdocs.yml` and a tree under `manual/<tag>`.

## Opening names

The explorer names a position from a vendored copy of
[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) — 3,810
openings, **CC0-1.0**, taken at commit `4b86227` (2026-08-04). It lives as
`backend/data/openings.tsv` (`epd`, `eco`, `name`) with the licence text beside it as
`backend/data/openings.COPYING.txt`, and it is read by `backend/adapters/openings.py`.

Upstream ships no EPDs — its `dist/` build is a CI artifact — so the keys are derived here
by replaying each opening's PGN. `uv run python scripts/build_openings.py` regenerates the
table from the pinned commit (`--ref master` for what is current, `--source <dir>` for a
local checkout); bump `UPSTREAM_REF` in the script and the commit above together.

The book is shallow — most openings are named three to five plies in and none past
seventeen — so `/explorer` takes the line it was reached by (`?line=e2e4,e7e5`) and names
the deepest ancestor the book knows, reporting which ply that was. Where the book knows
nothing, the web app falls back to the ECO tags on the owner's own games.

## Screenshots

`docs/screenshots/` holds the pictures the README and blunderbase.org show, one file per
theme (`game-dark.png`, `game-light.png`); `scripts/site.sh` copies them into the site, so
they live in one place. The desktop ones are taken by `make screenshots`:

```bash
make screenshots                # every scene, both themes, into docs/screenshots/
make screenshots only=notes     # one scene
```

It builds the web app first (`pnpm build`), then serves it and `data/demo.db` (built by
`make data/demo.db` if missing) from the API process on
a free port, so a running `make run` is not disturbed, and drives a headless Chromium at
1920×1080 and a device scale of 2 — 3840×2160, the size the pages declare. The scenes are
the table at the top of `scripts/screenshots.py`. The game screen, the hidden-engine game
screen and the game screen with Annotate on always open on the same demo game at the same ply (`GAME_MOVES`, `GAME_PLY` in the
script). The game is found by its first moves, since a rebuilt demo numbers its games
afresh; a demo that does not have it makes the script stop and say so rather than shoot
some other game. The explorer opens on the six-ply
line the most demo games share. The notes page shows what `backend/services/demo.py` writes
(`NOTE_TEXTS`, `_notes`); rebuild the demo (`rm data/demo.db`) after changing it.

Look at every picture before committing it: the script waits for the network and a
moment for the board to settle, but it cannot tell a good position from a dull one. The
phone screenshots are taken by hand in the iOS simulator (`make ios-run`, then
`make ios-shot out=docs/screenshots/ios-game-dark.png`), at 1206×2622.

## Cutting a release

```bash
make release v=0.2.0        # bump, commit, tag
make release v=0.2.0 DRY=1  # print what that would do, change nothing
```

The version lives in `pyproject.toml`, `web/package.json`, the desktop manifests and
`site/version`, and the target moves them all plus the lockfiles in one
`chore: release vX.Y.Z` commit, then adds an annotated `vX.Y.Z` tag. Everything else reads
one of those: `blunderbase --version` via
`importlib.metadata`, the sidebar footer via Vite's `define`.

It refuses to run on a dirty tree, off `main`, on a version that is not `X.Y.Z`
(optionally `X.Y.Z-rc.1`), or when the tag already exists. Nothing is pushed until you
publish it:

```bash
make publish
```

Publishing pushes main and the tag, waits for that commit's main CI, then creates the
GitHub release and uploads the desktop installers `make desktop` left under `desktop/dist`
as `Blunderbase-<version>-macOS-arm64.dmg` and `Blunderbase-<version>-Windows-x64-setup.exe`.
The version is in the name so a downloaded file still says which Blunderbase it is, and does
not collide with the last one somebody kept. blunderbase.org's two download buttons link
those names directly: `scripts/site.sh` writes the version from `site/version` into the
page (the `__BB_VERSION__` placeholder in `site/index.html` and `site/de/index.html`, in the
download buttons and in the JSON-LD block the two pages keep in step), and
the push of the release commit is what rebuilds the site, so the buttons move with every
release without anyone editing the page. Cloudflare builds it only for a push that touches
`site/`, `scripts/site.sh`, the screenshots or the brand assets, which is why the version
has a file of its own there. They point at nothing for the few minutes between
that push and the upload at the end of `make publish`. `/changelog` on the site is a
redirect to `CHANGELOG.md` on GitHub, declared in `site/_redirects`.
Publishing refuses to run without both installers for the version being released unless
`BB_SKIP_DESKTOP=1` is set, so the sequence is `make desktop`, then `make publish`. The macOS
build is signed and notarized when the Apple credentials from `desktop/README.md`
("Signing") are set, and ad-hoc signed otherwise. With the updater key set for both builds
(`desktop/README.md`, "Updates"), publishing also uploads the macOS update archive, both
update signatures and `latest.json`, which is what installed desktop apps check; a platform
built without the key is left out of `latest.json` with a warning, and `DRY=1` prints the
manifest. The release builds the image once and publishes
`ghcr.io/philphilphil/blunderbase:0.2.0`, `:0.2`, `latest`, and `sha-<short>`.
If that build fails, dispatch `release.yml` with the existing tag to rebuild it.
Nothing is deployed from here: once the image is up, update both stacks that run it by hand —
`blunderbase` and the public demo beside it, `blunderbase-demo`.

## Testing

```bash
make test                                       # uv run pytest + pnpm test
uv run pytest -m slow                           # the seven that wait on a real clock
uv run pytest -m engine                         # the suite that wants a real binary
uv run pytest -n0                               # back on one process, for a breakpoint
```

Two markers are deselected from the default run, so that the run you type between edits
answers in seconds. **`engine`** wants a real Stockfish or Maia; the adapters are otherwise
covered by scripted fake UCI processes, so the default run needs no binary at all.
**`slow`** is seven tests that wait on a wall clock rather than on an event — a reconnect
window running out, a shutdown grace period — and were forty of the suite's hundred-odd
seconds. Worth running by hand after touching `backend/runners/`.

The default run also goes across your cores (`-n auto`, in `pyproject.toml`): the tests
share nothing but a temporary SQLite file apiece. Together with the markers that takes the
backend suite from about 140 seconds to under 20. Use `-n0` when you want a breakpoint.

CI runs both: the default suite and `-m slow`. `make publish` waits for both before opening
the release, so the tag that ships is a tag both passed on. `engine` runs nowhere but your
machine.

The `dependency audit` workflow checks every push to main, pull request, Monday, and
manual dispatch against current advisory databases. It scans all Python lockfile groups
and platforms (including documentation and desktop build tools), both pnpm lockfiles,
and the desktop Cargo lockfile. Vulnerabilities fail the job; Rust maintenance notices
remain warnings. The two vulnerability exceptions are in Linux-only packages that our
macOS/Windows desktop releases do not use: `RUSTSEC-2024-0429` in GTK3 `glib`, and
`RUSTSEC-2026-0724` in the D-Bus library `zbus`, which goes once Tauri's plugins take a
fixed version. Remove both before adding Linux desktop support. These checks cover package
advisories, not Docker OS packages or bundled engine binaries.

The audit only reports; `.github/dependabot.yml` opens the fix. App dependencies (Python,
both pnpm trees, the Tauri Cargo tree) get security updates only, so a routine React or
FastAPI minor never arrives as a PR; those are bumped by hand in a batch. GitHub Actions
and the Dockerfile base images, which the audit does not cover, get one grouped version
update PR per ecosystem each month. Security updates also need "Dependabot security
updates" switched on in the repository settings; the yaml alone does not enable them.

Both desktop build scripts use the locked `desktop-build` group, including the exact
PyInstaller version in `pyproject.toml`. To update it, change that pin and regenerate
`uv.lock`; no separate platform-specific PyInstaller versions are needed.
