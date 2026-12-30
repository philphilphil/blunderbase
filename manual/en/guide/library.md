# Library

## Import

### Connect an account

![The accounts on Lichess, Chess.com and FICS, and automatic sync below them](../assets/shots/import-accounts.webp)

1. Untick an account to leave it out of **Sync all**, automatic sync and live import.
2. Your username there.
3. **Connect** fetches your games. Later, **Sync** gets the new ones; no game is stored twice.
4. [Import live](#import-lichess-games-live) from Lichess.
5. [Sync automatically](#sync-automatically).

**Stop** keeps what has already arrived.

A Lichess game that is still running arrives once it is over. If you want to analyse it while you play, enter it
under [Correspondence](correspondence.md).

### Sync options

**Since**, **Max games** and **From the beginning** say which games to fetch, for all accounts.
**Skip evaluation** stores them without analysis, which helps with a large archive. You can
[start the analysis later](analysis.md#what-is-left-to-analyse).

### Sync automatically

This syncs your accounts every few minutes, one after the other.

### Import Lichess games live

With **Connect Lichess**, a game shows up here seconds after it ends. This only works for the account you sign
in with at Lichess, and only after you have synced it once. The same connection opens the
[Lichess reference databases](explorer.md#connect-lichess).

Chess.com and FICS do not offer this. Use **Sync automatically** for them.

### Import a PGN file

Choose a file or drop it anywhere in the window. Say whether the games are **Mine** or **Not mine**: other
people's games are analysed too, but do not count in your statistics.

### Read the sync history

It lists every import. If games failed, the arrow in front of the row shows which ones and why.

## Manage

### Export a portable PGN

**Export PGN** saves all games with your notes and lines for another chess program. Engine analysis is not
included.

### Download a database backup

**Download backup** saves everything, including analysis and settings. Keep the file private. You can only
restore it [from the command line](../operate/backup.md#restore).

### Reset the imported library

This deletes **all** games, including the correspondence games you are still playing, with their analysis and
every note you wrote in a game. There is no undo, so download a backup first. Your accounts, engines,
collections and the notes that belong to no game stay. The next sync fetches your games again.

### Deleted games

A game you [deleted](games.md#delete-games) does not come back with the next sync. If you want it back, press
**Forget** next to it in the list and sync **From the beginning**. Its old notes and analysis are gone.
