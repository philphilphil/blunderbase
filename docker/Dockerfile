# syntax=docker/dockerfile:1

# One image, one port, one process: the API, the `/events` socket, the built web app and
# the MCP transport at `/mcp` are all served by the same uvicorn.
#
# Built from the repository root, not from this folder — every COPY below is root-relative:
#   docker build -f docker/Dockerfile .
# The compose files beside this one set that context, and `Dockerfile.dockerignore` is the
# allowlist BuildKit applies to it.

FROM node:26-bookworm-slim AS web-build
ENV CI=1
WORKDIR /app/web
# Node stopped bundling corepack with 25, so pnpm comes from npm at the pinned version.
RUN npm install --global pnpm@10.33.0
# The manifests alone decide the dependency layer, so editing a component does not
# reinstall node_modules.
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web ./
# The browser engine's neural net is downloaded here, into the image, rather than by the
# page that uses it: an instance on a network with no way out — or simply one whose owner
# would rather not have a page reach fishtest — still gets a working engine, and the file is
# then served from the same origin as everything else. It is pinned by sha256 in
# `scripts/engine-assets.mjs`, so this layer cannot silently change under a rebuild; the
# build below runs the same command and finds the cache warm.
RUN node scripts/engine-assets.mjs fetch
# No VITE_API_BASE: the client's default `/api` is what the backend serves the routers
# under, so every request the browser makes is same-origin. Baking a host in here is what
# breaks a hosted instance — the page would call the visitor's own machine.
RUN pnpm build

# The manual, built into the image so `/manual/` is there on an instance with no way out to
# the internet and always matches the version that is running. pip rather than uv: nothing
# else in this stage needs a resolver, and `manual/requirements.txt` is pinned for exactly
# this — the Cloudflare build that publishes blunderbase.org/manual/ installs from the same
# file. Keep it in step with the `docs` dependency group in pyproject.toml.
FROM python:3.15-slim-bookworm AS manual-build
WORKDIR /app
# The pins alone decide the dependency layer, so editing a page does not reinstall MkDocs.
COPY manual/requirements.txt ./manual/requirements.txt
RUN pip install --no-cache-dir -r manual/requirements.txt
COPY mkdocs.yml ./
COPY manual ./manual
# `--strict`, so a dead cross-link fails the image build rather than shipping.
RUN mkdocs build --strict

FROM python:3.15-slim-bookworm AS python-deps
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON=/usr/local/bin/python3.15 \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /app
# Dependencies resolve from the manifests alone. README.md is deliberately not here even
# though pyproject declares it as the readme: `--no-install-project` does not build this
# package, so every documentation edit would otherwise invalidate this whole layer.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
# Building the project itself does need the readme.
COPY backend ./backend
COPY README.md ./
RUN uv sync --frozen --no-dev

FROM python:3.15-slim-bookworm AS runtime
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/app/.venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games \
    BLUNDERBASE_DATA_DIR=/data \
    BLUNDERBASE_DB_PATH=/data/blunderbase.db \
    BLUNDERBASE_WEB_DIST=/app/web/dist \
    BLUNDERBASE_MANUAL_DIR=/app/manual-site \
    BLUNDERBASE_HOST=0.0.0.0 \
    BLUNDERBASE_PORT=8765

# Stockfish ships (Debian's package puts it at /usr/games/stockfish; the symlink is what
# makes the bare name resolve for a `stockfish` engine row). Maia is an lc0 build with
# its own weights and stays out: register it against a mounted binary instead.
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl stockfish; \
    rm -rf /var/lib/apt/lists/*; \
    stockfish_bin="$(command -v stockfish || echo /usr/games/stockfish)"; \
    test -x "$stockfish_bin"; \
    ln -sf "$stockfish_bin" /usr/local/bin/stockfish; \
    groupadd --system --gid 10001 blunderbase; \
    useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/blunderbase \
        --shell /usr/sbin/nologin blunderbase

WORKDIR /app
COPY --from=python-deps /app/.venv ./.venv
COPY --from=web-build /app/web/dist ./web/dist
COPY --from=manual-build /app/manual-site ./manual-site
COPY backend ./backend
COPY docker ./docker
COPY alembic.ini pyproject.toml README.md ./

# The database lives on the volume, not here; `ensure_directories()` still has to be able
# to create whatever BLUNDERBASE_DATA_DIR points at without being root.
RUN chmod +x docker/entrypoint.sh && install -d -o blunderbase -g blunderbase /data

VOLUME ["/data"]
EXPOSE 8765
USER blunderbase

# Asks the port the entrypoint serves on. Without the brackets of the exec form a shell runs
# this in the container, so a port set when the container starts counts. The start period is
# long because the first start after an update can rewrite the library before it opens the port.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${BLUNDERBASE_PORT:-8765}/health" || exit 1

ENTRYPOINT ["/app/docker/entrypoint.sh"]
