# Bibliothek

## Importieren { #import }

### Ein Konto verbinden { #connect-an-account }

![Die Konten bei Lichess, Chess.com und FICS, darunter die automatische Synchronisierung](../assets/shots/import-accounts.webp)

1. Ohne Haken bleibt ein Konto außen vor: bei **Alle synchronisieren**, beim automatischen
   Synchronisieren und beim Live-Import.
2. Dein Benutzername dort.
3. **Verbinden** holt deine Partien. Später bringt **Synchronisieren** die neuen; doppelt gespeichert wird
   keine.
4. [Live importieren](#import-lichess-games-live) von Lichess.
5. [Automatisch synchronisieren](#sync-automatically).

Bei **Stoppen** bleibt, was schon da ist.

Eine Lichess-Partie, die noch läuft, kommt erst, wenn sie zu Ende ist. Willst du sie schon während des Spiels
analysieren, trag sie unter [Fernschach](correspondence.md) ein.

### Optionen für die Synchronisierung { #sync-options }

**Seit**, **Max. Partien** und **Von Anfang an** legen für alle Konten fest, welche Partien geholt werden.
**Bewertung überspringen** speichert sie ohne Analyse, praktisch bei einem großen Archiv. Die Analyse kannst
du [später nachholen](analysis.md#what-is-left-to-analyse).

### Automatisch synchronisieren { #sync-automatically }

Synchronisiert deine Konten alle paar Minuten, eins nach dem anderen.

### Lichess-Partien live importieren { #import-lichess-games-live }

Mit **Mit Lichess verbinden** ist eine Partie wenige Sekunden nach ihrem Ende hier. Das geht nur für das Konto,
mit dem du dich bei Lichess anmeldest, und erst, wenn du es einmal synchronisiert hast. Dieselbe Verbindung
öffnet auch die [Referenzdatenbanken von Lichess](explorer.md#connect-lichess).

Chess.com und FICS bieten das nicht an. Nimm für sie **Automatisch synchronisieren**.

### Eine PGN-Datei importieren { #import-a-pgn-file }

Wähl eine Datei oder zieh sie irgendwo ins Fenster. Gib an, ob es **Meine** oder **Nicht meine** Partien sind:
Fremde Partien werden auch analysiert, zählen aber nicht in deinen Statistiken.

### Der Synchronisierungsverlauf { #read-the-sync-history }

Er listet jeden Import auf. Sind Partien fehlgeschlagen, zeigt der Pfeil vor der Zeile, welche und warum.

## Verwalten { #manage }

### Als PGN exportieren { #export-a-portable-pgn }

**PGN exportieren** speichert alle Partien mit deinen Notizen und Varianten für ein anderes Schachprogramm.
Die Analysen der Engines sind nicht dabei.

### Eine Datenbanksicherung herunterladen { #download-a-database-backup }

**Sicherung herunterladen** speichert alles, auch Analysen und Einstellungen. Gib die Datei nicht weiter.
Wiederherstellen kannst du sie nur [auf der Kommandozeile](../operate/backup.md#restore).

### Die importierte Bibliothek zurücksetzen { #reset-the-imported-library }

Das löscht **alle** Partien, auch die Fernpartien, die du gerade spielst, samt Analysen und allen Notizen, die
du in einer Partie geschrieben hast. Rückgängig machen lässt es sich nicht, lade also vorher eine Sicherung
herunter. Konten, Engines, Sammlungen und Notizen, die zu keiner Partie gehören, bleiben. Die nächste
Synchronisierung holt deine Partien neu.

### Gelöschte Partien { #deleted-games }

Eine Partie, die du [gelöscht](games.md#delete-games) hast, kommt bei der nächsten Synchronisierung nicht
wieder. Willst du sie zurück, drück in der Liste neben ihr auf **Vergessen** und synchronisiere **Von Anfang
an**. Ihre alten Notizen und Analysen sind weg.
