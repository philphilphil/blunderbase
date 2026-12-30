#!/bin/sh
# Migrations first, then the server. The API lifespan also brings the database to head,
# but doing it here means a schema failure is the container's exit code rather than a
# stack trace inside a process that has already opened its port.
#
# With arguments it is one command instead: `docker compose run --rm blunderbase db restore …`.
# Nothing is migrated first, because a restore is also for a library that cannot be opened.
set -eu

if [ "$#" -gt 0 ]; then
  exec blunderbase "$@"
fi

blunderbase db upgrade

exec blunderbase serve --host "${BLUNDERBASE_HOST:-0.0.0.0}" --port "${BLUNDERBASE_PORT:-8765}"
