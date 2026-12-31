# Sichern und wiederherstellen

Unter **Bibliothek › Verwalten** gibt es zwei Downloads, und nur einer davon ist eine Sicherung.

| | PGN-Export | Datenbanksicherung |
|---|---|---|
| Wofür | Andere Schachprogramme | Blunderbase wiederherstellen |
| Enthält | Partien, Notizen und gespeicherte Varianten | Die ganze Datenbank: auch Analysen, Konten, Einstellungen und Zugangsdaten |

## PGN exportieren { #export-pgn }

**PGN exportieren** speichert alle Partien in einer Datei, `blunderbase-library.pgn`.

## Eine Sicherung herunterladen { #download-a-backup }

**Sicherung herunterladen** speichert eine geprüfte Kopie der ganzen Datenbank, auch während Blunderbase
läuft. In der Shell geht das so:

```bash
blunderbase db backup /safe/place/blunderbase-2026-09-01.db
```

`--force` überschreibt eine vorhandene Datei.

**Bewahr sie auf wie ein Passwort.** Dein Passwort, die MCP-Schlüssel und die Tokens der Runner stehen
nur als Hash darin, das Token deiner Lichess-Verbindung aber im Klartext.

## Wiederherstellen { #restore }

Das geht nur auf der Kommandozeile. Stopp zuerst Blunderbase, dann:

```bash
blunderbase db restore /safe/place/blunderbase-2026-09-01.db --force
```

**`--force` ersetzt die jetzige Bibliothek.** Die Sicherung wird geprüft und auf den aktuellen Stand
gebracht, bevor etwas ersetzt wird. Deine bisherige Bibliothek bleibt als `blunderbase-before-restore.db`
daneben liegen. Das nächste Wiederherstellen ersetzt diese Datei erst ganz am Ende, der Platz muss dann
also für alle drei reichen. Du kannst sie vorher löschen.

Beim Sichern und beim Wiederherstellen wird je ein SHA-256 ausgegeben, und beide müssen gleich sein.
Starte Blunderbase und prüf, ob die Zahl der Partien in der Bibliothek stimmt.

## Mit Docker { #with-docker }

Sichern und die Datei aus dem Volume holen:

```bash
docker exec blunderbase blunderbase db backup /data/backup.db --force
docker cp blunderbase:/data/backup.db ./backup.db
```

Wiederherstellen, im Ordner mit deiner `docker-compose.yml`:

```bash
docker compose stop blunderbase
docker compose run --rm -T blunderbase db restore - --force < backup.db
docker compose up -d blunderbase
```

PowerShell kennt kein `<`: Setz den zweiten Befehl dort in `cmd /c "…"`.

Deine bisherige Bibliothek bleibt im Volume. Um zu ihr zurückzukehren, schreib im zweiten Befehl
`/data/blunderbase-before-restore.db` statt `-` und lass `< backup.db` weg.

## Was in beidem nicht steckt { #what-is-not-in-either }

Die Engine-Programme, das Maia-Modell (die Einstellungen bieten den Download wieder an) und die
`runner.yaml` auf anderen Rechnern.
[Runner](runners.md) verbinden sich mit der wiederhergestellten Datenbank über ihr altes Token.
