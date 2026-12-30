# Backup and restore

**Library › Manage** has two downloads, and only one of them is a backup.

| | PGN export | Database backup |
|---|---|---|
| For | Other chess software | Restoring Blunderbase |
| Holds | Games, notes and saved lines | The whole database: also analysis, accounts, settings and credentials |

## Export PGN

**Export PGN** saves all games in one file, `blunderbase-library.pgn`.

## Download a backup

**Download backup** saves a checked copy of the whole database, also while Blunderbase is running. From
a shell:

```bash
blunderbase db backup /safe/place/blunderbase-2026-09-01.db
```

`--force` overwrites an existing file.

**Store it like a password.** Your password, MCP keys and runner tokens are only in it as hashes, but
the token of your Lichess connection is in plain text.

## Restore

This works only on the command line. Stop Blunderbase first, then:

```bash
blunderbase db restore /safe/place/blunderbase-2026-09-01.db --force
blunderbase db upgrade
```

**`--force` replaces the current database.** The backup is checked before anything is overwritten.
`db upgrade` brings an older backup up to date.

Backup and restore each print a SHA-256, and the two must match. Start Blunderbase and check the number
of games in the library.

## With Docker

Back up, and copy the file out of the volume:

```bash
docker exec blunderbase blunderbase db backup /data/blunderbase-backup.db
docker cp blunderbase:/data/blunderbase-backup.db ./blunderbase-backup.db
```

Restore, in the folder with your `docker-compose.yml`:

```bash
docker compose stop blunderbase
docker cp ./blunderbase-backup.db blunderbase:/data/restore.db
# The copy belongs to root; Blunderbase has to be able to read it.
docker compose run --rm --no-deps --user root \
  --entrypoint chown blunderbase blunderbase:blunderbase /data/restore.db
docker compose run --rm --no-deps \
  --entrypoint blunderbase blunderbase db restore /data/restore.db --force
docker compose up -d blunderbase
```

The container upgrades the database itself when it starts.

## What is not in either

Engine programs, Maia's weights and the `runner.yaml` on other machines. [Runners](runners.md) reconnect
to a restored database with the token they already have.
