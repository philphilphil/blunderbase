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

Eine Lichess-Partie, die noch läuft, kommt erst, wenn sie zu Ende ist.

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

Chess.com und FICS bieten das nicht an. Nimm für sie **Automatisch synchronisieren**. Chess.com gibt beendete
Partien außerdem erst mit Verzögerung heraus; eine eben gespielte kommt also vielleicht erst bei einer
späteren Synchronisierung.

### Eine PGN-Datei importieren { #import-a-pgn-file }

Wähl eine Datei oder zieh sie irgendwo ins Fenster. Gib an, ob es **Meine** oder **Nicht meine** Partien sind:
Fremde Partien werden auch analysiert, zählen aber nicht in deinen Statistiken.

### Der Synchronisierungsverlauf { #read-the-sync-history }

Er listet jeden Import auf. Sind Partien fehlgeschlagen, zeigt der Pfeil vor der Zeile, welche und warum.
Begrenzt eine Seite gerade die Anfragen, wartet die Synchronisierung und versucht es noch einmal. Gibt sie auf,
synchronisiere ein paar Minuten später erneut.

## Verwalten { #manage }

### Als PGN exportieren { #export-a-portable-pgn }

**PGN exportieren** speichert alle Partien mit deinen Notizen und Varianten für ein anderes Schachprogramm.
Die Analysen der Engines sind nicht dabei.

### Eine Datenbanksicherung herunterladen { #download-a-database-backup }

**Sicherung herunterladen** speichert alles, auch Analysen und Einstellungen. Gib die Datei nicht weiter.
Wiederherstellen kannst du sie nur [auf der Kommandozeile](../operate/backup.md#restore).

### Synchronisierte Partien zurücksetzen { #reset-synced-games }

Das [löscht](games.md#delete-games) deine Partien von Lichess, Chess.com und FICS. Die nächste
Synchronisierung holt sie alle neu und analysiert sie noch einmal. PGN-Importe, Fernpartien,
Musterpartien und Notizen zu Stellungen bleiben. In eine [Sammlung](collections.md) kommen nur die Partien
zurück, auf die ihre Regel passt, auch solche, die du herausgenommen hattest. Rückgängig machen lässt es
sich nicht, lade also vorher eine Sicherung herunter. Solange eine Synchronisierung läuft, geht es nicht.

### Gelöschte Partien { #deleted-games }

Eine Partie, die du [gelöscht](games.md#delete-games) hast, kommt bei der nächsten Synchronisierung nicht
wieder. Willst du sie zurück, drück in der Liste neben ihr auf **Wieder zulassen** und synchronisiere dann
[**Von Anfang an**](#sync-options) oder importiere ihre PGN-Datei.
