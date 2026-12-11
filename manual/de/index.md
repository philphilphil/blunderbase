# Blunderbase

Blunderbase ist eine Schachdatenbank für deine eigenen Partien. Sie importiert deine Partien von Lichess,
Chess.com, FICS und aus PGN-Dateien, lässt Stockfish über jede neue Partie laufen und fragt
auf Wunsch Maia, was ein Mensch deiner Spielstärke stattdessen gezogen hätte. Alles liegt
in einer einzigen SQLite-Datei, die dir gehört: Partien, Analysen, Notizen, gespeicherte
Varianten und Statistiken.

Auf dieselbe Bibliothek gibt es drei Zugänge. Die Web-App mit Brett, Partienliste, Explorer
und Statistiken. Der MCP-Server: Blunderbase enthält keine eigene KI, aber der Assistent,
den du ohnehin in deinem Editor oder Chat-Client benutzt, kann über MCP dieselben Daten lesen
und aus deinen Partien antworten statt aus Allgemeinplätzen. Und die Kommandozeile. Das
Ganze ist ein Prozess auf einem Port, deshalb ist eine Installation ein einzelner Container,
eine Desktop-Anwendung oder ein einzelner Befehl.

## Anleitung { #guide }

Für den täglichen Gebrauch. Ein Kapitel je Eintrag in der Seitenleiste der App, in derselben
Reihenfolge.

- [Erste Schritte](guide/getting-started.md) – die erste Stunde: anmelden, Engines
  einrichten, Partien importieren.
- [Übersicht](guide/dashboard.md) – Wertungsverläufe, die schlimmsten Momente, neueste
  Partien, die Analyse-Warteschlange, Trends.
- [Partien](guide/games.md) – filtern, suchen, Filter speichern, sortieren und blättern,
  mehrere Partien auf einmal bearbeiten, löschen.
- [Eine Partie analysieren](guide/game.md) – Brett, Bewertungsverlauf, Engine-Varianten, eigene
  Varianten, Zugbewertungen.
- [Sammlungen](guide/collections.md) – deine Gruppen von Partien, ihre Bilanz und ihre
  Regeln, Partien hineinlegen und herausnehmen.
- [Explorer](guide/explorer.md) – dein eigener Eröffnungsbaum, die Lichess-Datenbanken,
  Musterpartien.
- [Repertoire](guide/repertoire.md) – die Eröffnungen, die du spielen willst, ein Baum je
  Farbe, mit einem Kommentar zu jedem Zug. Aus, bis du es einschaltest.
- [Statistiken](guide/stats.md) – welche Berichte es gibt, welche Partien zählen, Zeitraum
  und Filter.
- [Notizen](guide/notes.md) – woran eine Notiz hängt, wo sie auftaucht, die Notizseite.
- [Brett](guide/board.md) – ein Analysebrett zum Spielen und für eingefügte FEN oder PGN,
  geteilt mit deinem KI-Assistenten.
- [Fernschach](guide/correspondence.md) – die Partien, die du gerade spielst: Fristen, der
  Baum der Kandidatenzüge, das Abschließen. Aus, bis du es einschaltest.
- [Bibliothek](guide/library.md) – Import von Lichess, Chess.com, FICS und PGN, automatische
  Synchronisierung, Export, Sicherung, Zurücksetzen.
- [Analyse](guide/analysis.md) – Importanalyse und eigene Analysen, Maia, Abdeckung, Budgets,
  was als grober Patzer gilt.
- [Einstellungen](guide/settings.md) – Sprache, Datumsformat und Erscheinungsbild; die
  Schalter für Fernschach, den KI-Assistenten und das Repertoire; die Engines und die Maschinen,
  auf denen sie laufen, ausführlich unter Betrieb beschrieben; die Engine-Durchläufe und
  Maia-Stufen; der Fernschachmodus; die Schlüssel des Assistenten; das Passwort; dazu der
  Schalter Engine ausblenden, Bretteinstellungen, das Hilfemenü, die Tour und die
  Tastenkürzel.
- [Dein KI-Assistent](guide/coach.md) – einen MCP-Client verbinden und was er kann. Seine
  Seite ist Einstellungen › KI / MCP; es gibt sie, sobald der Assistent eingeschaltet ist.

## Betrieb { #operate }

Für alle, die die Installation betreiben.

- [Installieren](operate/install.md) – Docker, die Desktop-Anwendungen, der erste Start,
  Anmeldung.
- [Hinter einem Proxy](operate/deploy.md) – Reverse Proxy und TLS, die öffentliche URL, der
  schreibgeschützte Modus.
- [Engines](operate/engines.md) – Stockfish und Maia, die zwei Rollen, was ein Prozess kostet.
- [Maschinen](operate/runners.md) – wie viel gleichzeitig läuft, und Engines auf einem anderen Rechner.
- [Konfiguration](operate/configuration.md) – alle Umgebungsvariablen.
- [Kommandozeile](operate/cli.md) – alle Befehle und Optionen.
- [Sichern und wiederherstellen](operate/backup.md) – PGN-Export, Datenbanksicherung,
  Wiederherstellung.

Blunderbase ist freie Software unter der AGPL-3.0-or-later. Quelltext, Beispiel-Compose-Dateien
und Issue-Tracker liegen auf
[github.com/philphilphil/blunderbase](https://github.com/philphilphil/blunderbase).
