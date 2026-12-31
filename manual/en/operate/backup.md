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
```

**`--force` replaces the current library.** The backup is checked and brought up to date before anything
is replaced. The library you had stays beside the new one as `blunderbase-before-restore.db`. The next
restore replaces that file only at the very end, so there must be room for all three. You can delete it
before that.

Backup and restore each print a SHA-256, and the two must match. Start Blunderbase and check the number
of games in the library.

## With Docker

Back up, and copy the file out of the volume:

```bash
docker exec blunderbase blunderbase db backup /data/backup.db --force
docker cp blunderbase:/data/backup.db ./backup.db
```

Restore, in the folder with your `docker-compose.yml`:

```bash
docker compose stop blunderbase
docker compose run --rm -T blunderbase db restore - --force < backup.db
docker compose up -d blunderbase
```

PowerShell has no `<`: there, put the second command in `cmd /c "…"`.

The library you had stays in the volume. To go back to it, write `/data/blunderbase-before-restore.db`
instead of `-` in the second command, and leave out `< backup.db`.

## What is not in either

Engine programs, the Maia model (Settings offers the download again) and the `runner.yaml` on other machines. [Runners](runners.md) reconnect
to a restored database with the token they already have.
