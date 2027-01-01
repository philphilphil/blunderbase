# Blunderbase — project instructions

A personal chess database: games are imported, Stockfish (and Maia) run
over every one as it arrives, and a web app and an MCP server read the same store. One
owner, one password, one container. `README.md` is the front page, `manual/` is the manual
for everyone using or running Blunderbase, and the docs under `docs/` are how the code is
built (see "Where things are").

## Stack

- **Backend** `backend/` — Python 3.15, FastAPI, SQLAlchemy 2 (sync), Alembic, SQLite in
  WAL mode. Package manager is **uv**; `pyproject.toml` + `uv.lock` are the manifests.
- **Frontend** `web/` — React 19 + TypeScript, Vite, Tailwind CSS 4, shadcn/Radix,
  chessground + chessops. Package manager is **pnpm** (10.33.0, pinned in `Dockerfile`
  and CI). Lint is oxlint, tests are vitest + testing-library.
- **MCP** is built into the backend (`backend/mcp/`), streamable HTTP at `/mcp` inside
  the serve process, opened by keys minted on the Assistant page.
- **Ship** — `docker/` holds the Dockerfile, both compose files and the entrypoint. The
  image is built from the repository root (`docker build -f docker/Dockerfile .`). A GitHub
  release builds and pushes `ghcr.io/philphilphil/blunderbase`; the server is updated by hand.

## Commands

```bash
make install          # uv sync + pnpm install
make run              # migrate, backend on :8765 (API + /events + /mcp), Vite on :5273
make engines          # this machine's Stockfish/Maia as local engine rows, holding the roles
make test             # uv run pytest + pnpm test
make docs             # build the manual (mkdocs.yml, manual/) into manual-site/, --strict
make docs-serve       # the manual with live reload on :8000
make manual-shots     # retake the manual's screenshots, en + de (only=<name> for one)
uv run ruff check backend tests           # what CI lints
cd web && pnpm lint && pnpm typecheck     # what CI checks on the frontend
uv run pytest -m engine                   # tests that want a real Stockfish/Maia binary (not in CI)
uv run pytest -m slow                     # the seven clock-waiting runner tests (CI runs these)
uv run alembic revision --autogenerate -m "..."   # new migration; alembic.ini at the root is for this
```

Run the relevant suite before calling a change done. Frontend tests live beside the file
they test (`Foo.test.tsx` next to `Foo.tsx`); backend tests live in `tests/`.

## Architecture rules (the ones that bite)

Full reasoning in `docs/ARCHITECTURE.md`. The short version:

- **`backend/services/` is the only place business logic lives.** A "blunder", a "recent
  game", a stat — defined once, there. `api/` and `mcp/` are thin wrappers over services
  and never import `backend.db.models`, write a query or open their own Session. That is
  what keeps the browser and an MCP client from disagreeing.
- Nothing in `services/` imports FastAPI or the MCP SDK; every service function takes an
  explicit `Session` as its first argument.
- `backend/adapters/` (Lichess, chess.com, PGN, UCI engines, Maia) knows nothing about the
  database — it fetches, parses or drives a subprocess and hands back plain data.
- The database layer is **sync** SQLAlchemy. Workers are asyncio tasks that do DB work in a
  thread (`asyncio.to_thread`), never through an async Session.
- Migrations use `render_as_batch=True` (SQLite). A run's budget is copied onto the run
  row when it is queued, not looked up when it executes.
- Analysis is one pass: the import pass at `analysis_nodes` / `analysis_multipv`, and runs a
  person asks for (Analyse dialog, MCP, CLI) with their own engine and one limit — nodes,
  depth or seconds — at `REQUESTED_PRIORITY`. Which run answers is `games.run_rank`
  (`priority > 0`, then id). Every non-fill run adds a Maia pass when `maia_on_analysis` is
  on and a Maia engine is enabled. A `maia_only` run is a fill pass that adds levels to an
  already-evaluated game. The `tier` column is legacy, read only.

## Frontend conventions

- **Colours come from `web/src/index.css` only.** Every colour is a `--bb-*` token with a
  semantic alias (`bg-elevated`, `text-dim`, `border-edge-strong`, …); no component names a
  hex. Dark is the default theme, `:root.light` overrides. Design source: `docs/design/`.
- **The control and type standard** (full rules: `docs/design/README.md`, "Polish pass" and
  "Clarity pass"). Read it before adding UI; the parts that get missed:
  - Buttons are `components/ui/button.tsx`, never a hand-built `<button>` with classes.
    `secondary` is the tool button (a raised face), `sm` the size for toolbars, control
    rows and footers (a card's footer too); `xs` only in pane-title strips; one filled
    `default` per region, last in its group; `ghost` only where a face would be noise (icon
    actions inside rows and strips, and the `size="tool"` buttons of the `ToolBar` under a
    board); `destructive-outline` for a red toolbar command,
    filled `destructive` only in a confirm dialog. `outline` is retired.
  - A face means pressable, a sunk field (`Input`, `Textarea`, `NativeSelect`) means type
    here, a border alone is a chip, nothing is data (`Badge`/`Readout` have no border).
    Every control kind has its primitive in `components/ui/`: `Segmented` (one of N),
    `ButtonGroup` (do one of these), `PickerButton`/`PickerSelect` (a value from a list),
    `ActionMenu`, `Switch`, `Checkbox`, `FilterChip`, `TextLink` (every link), `Pager`,
    `SortableHead`; pane tabs are `PaneTabList`/`PaneTab`; Speed is `SpeedPicker`.
    `lib/ui/grammar.test.ts` fails on a hand-built radio or tab, a copied link class,
    `variant="outline"`, `hover:bg-selected`, a focus fill or a per-site focus ring.
  - Text sizes are the named scale — `text-meta` / `label` / `data` / `lead` / `heading` /
    `value` — never `text-[…rem]` and never Tailwind's `text-xs`/`text-sm`; `scale.test.ts`
    fails on both. UI labels are sans; mono is for numbers, moves and IDs.
  - Each state has one channel: location is accent text on `bg-nav-current` (the rail
    only); a chosen value is `Segmented`'s raised thumb; on and selection is `bg-selected
    text-ink` (a `Button` gets it from `aria-pressed`; a selected row adds `shadow-row-bar`);
    hover is `hover:bg-raised` (`control-hover` on a face); focus is the global solid ring;
    primary is the filled accent. Radii are `rounded-md` for controls and `rounded-sm` for
    inline badges.
  - A screen that switches how a list is drawn uses `components/ui/view-toggle.tsx` and
    `lib/ui/viewPreference.ts`, the way Notes and Collections do.
- Components carry a doc comment saying *why* they are shaped the way they are; keep that
  habit — the reasoning is the part that is not obvious from the JSX.
- Native `select`/`textarea` (`NativeSelect`, `PickerSelect`, `Textarea`) is the norm over
  heavy widgets.
- **Every string a person reads goes through Lingui.** `<Trans>` for JSX text, `useLingui()`'s
  `t` for props and toasts, `msg` for labels in module-level tables, the global `t` only in
  helpers with no React. English is the source text; `pnpm i18n` refreshes the catalogs under
  `web/src/locales/` and CI fails when they are stale. Details in `docs/contributing.md`.
- `web/src/lib/api/` is the typed client; `web/src/lib/events/` handles the `/events`
  WebSocket and query invalidation.
- `web/src/lib/board/linePreview.ts` is the only place engine-line-preview shapes are
  computed; components pass it prefs and a hover state and hand what comes back to chessground.

## Where things are

| Need | Look in |
|------|---------|
| Using the app — importing, analysis, the explorer, notes, stats, the AI assistant, settings | `manual/en/guide/` (and `manual/de/guide/`) |
| Operating it — install, reverse proxy / TLS, engines, remote runners, every setting, every command, backup | `manual/en/operate/` |
| The manual's build, i18n, opening names, releases, testing | `docs/contributing.md` |
| Code shape, invariants, why sync SQLAlchemy | `docs/ARCHITECTURE.md` |
| Design tokens, layout decisions, brand assets | `docs/design/README.md` |
| Image, compose files, entrypoint (the public demo is `docker-compose.demo.yml`) | `docker/` |
| CI and the release pipeline | `.github/workflows/` |
| The landing page at blunderbase.org (static, Cloudflare Workers Builds, `make site` to assemble) | `site/`, `scripts/site.sh` |

## Working here

- Small, whole changes. Do not leave TODOs for the next agent; either do the thing or say
  in the reply what was left out and why.
- **Anything a person can see or configure updates the manual in the same change.** A
  screen, a setting, a keyboard shortcut, a CLI flag, a yaml key, an environment variable:
  if the change alters what someone sees or how they run it, `manual/` moves with it.
  The Guide mirrors the app's rail: one chapter per rail entry, under the sidebar headings in
  `mkdocs.yml`. A chapter's headings follow that screen's sections in the order they appear on
  it; a long chapter groups them under a few H2s by what a person wants to do.
  Every page is written in both languages, as German rather than as translated English,
  with the same headings in the same order and every German heading pinned to the English
  slug (`{ #slug }`) so anchors work in both. `docs/` says how the code is built and never
  how the app is used.
  Keep it short: one or two sentences per section, and longer only for what a click does not
  tell you or what has to be set up first, with a link to where that is done. If a control
  needs a paragraph, say so in the reply: the control may be the problem.
  `tests/test_manual_content.py` fails when a setting or a command is undocumented, and
  `make docs` (`--strict`) fails on a broken link. A page also carries a `manual` on its
  `SetPageChrome`, which the rail's Manual link opens — a new screen names its chapter.
- **A UI change that shows in one of the manual's screenshots retakes it in the same change**
  (`make manual-shots only=<name>`; the table is `SHOTS` in `scripts/manual_shots.py`). No
  test notices an outdated picture. Look at the result in both languages.
- Edit files with the Edit tool; never rewrite an existing file with a script. Development
  is mostly on macOS and sometimes on a Windows checkout with `core.autocrlf=true`, where a
  whole-file rewrite flips line endings and shows up as a bogus diff. `*.sh` is forced to
  LF by `.gitattributes` because `docker/entrypoint.sh` and `scripts/*.sh` run under `sh`.
- Do not commit unless asked. When asked, plain imperative subjects in the style of the
  log (`fix(web): …`, `chore: …`).
- **Releases are always triggered by the owner.** Never write the changelog, run
  `make release` or `make publish` on your own initiative — only when told to, and then
  follow the steps below.
- Do not touch `CHANGELOG.md` per commit — see below.

## Changelog

`CHANGELOG.md` keeps one short line per change, newest first, under `## Unreleased`.

- Release-notes style. Every line starts with Added / Fixed / Changed / Removed and names the feature in a few words, under ten: "Added a clear button for the analysis queue", "Fixed the queue widget refreshing several times a second". No scopes, no file names, no sub-bullets, no explaining how it works. An upgrade step the owner must run may follow in parentheses.
- Fold related commits into one line; leave out refactors and chores nobody would notice.
- Write the changelog only when the owner asks for a release, and by hand — no script touches it. Collect what shipped since the last tag into short lines, put them under a `## vX.Y.Z — YYYY-MM-DD` heading (keep an empty `## Unreleased` above), commit that, then run `make release vX.Y.Z` (or `v=X.Y.Z`) to move the version and tag. Then `make desktop` builds both installers, and `make publish` pushes the tag, opens the GitHub release and uploads them named after the version (blunderbase.org links the release page, not a file) — that release, not the tag, is what builds and pushes the image, so nothing ships until you run it. Updating the server to the new image is done by hand, by the owner. The release body is CHANGELOG.md's `## vX.Y.Z` section verbatim, which is why the notes are written before the version moves and why `make publish` refuses a version that has none. Do not add entries commit-by-commit.
