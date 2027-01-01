# Einstellungen

## Allgemein { #general }

Alles hier gilt sofort. Sprache, Datumsformat und Erscheinungsbild gehören zum Browser, dein Handy kann
also eigene haben.

### Sprache wechseln { #change-the-language }

Deutsch oder Englisch. Die Seite lädt dabei neu, speichere eine offene Notiz also vorher.

### Datumsformat wählen { #choose-the-date-format }

**Automatisch** richtet sich nach der Sprache deines Browsers, nicht nach der deines Rechners: Ein
Browser auf amerikanischem Englisch stellt den Monat nach vorn, auch auf einem deutschen Rechner. Passt
dir das nicht, wähl ein Format aus der Liste.

### Erscheinungsbild wechseln { #switch-the-theme }

**Dunkel**, **Hell** oder **System**, das deinem Rechner folgt.

### Funktionen { #features }

![Die fünf Funktionen, jede mit ihrem Schalter](../assets/shots/settings-features.webp)

1. **Fernschach**: für [Partien, die noch laufen](correspondence.md), mit Tagen für jeden Zug.
2. **KI-Assistent**: Ein [Assistent, den du schon benutzt](assistant.md), etwa Claude, kann deine Partien
   lesen und dir etwas auf dem [Brett](board.md#with-the-ai-assistant) zeigen.
3. **Repertoire**: [die Eröffnungen, die du spielen willst](repertoire.md), mit Weiß und mit Schwarz.
4. **Maia**: zeigt in deinen Partien, [was ein Mensch ziehen würde](game.md#what-a-human-would-play). Ist
   sie an, [lädst du sie](../operate/engines.md#maia) direkt darunter herunter. **Ältere Partien ergänzen**
   holt danach die Partien nach, die du schon hast.
5. **Notizen teilen**: gibt [deinen Notizen](notes.md#share-a-note) ein Link-Symbol. Zum Öffnen des Links
   braucht man dein Passwort.

Ausschalten blendet eine Funktion nur aus und löscht nichts. Auch Maias bisherige Vorhersagen bleiben
gespeichert; brauchst du den Platz, drück unter dem ausgeschalteten Schalter **Löschen …**. Deine
Bewertungen bleiben.

**Linkvorschau** erscheint, sobald **Notizen teilen** an ist. Damit sieht jeder, der einen kopierten Link
hat, diese Notiz und ihre Stellung **ohne dein Passwort**. Schaltest du eins von beiden aus, zeigen die
schon verschickten Links nichts mehr. In der Desktop-App lassen sich Notizen nicht teilen.

### Konto { #account }

Wenn du das Passwort änderst, wird jeder andere Browser abgemeldet. Die Desktop-App hat kein Passwort,
dort fehlt dieser Abschnitt.

## Engines { #engines }

Hier fügst du Engines hinzu und legst fest, welche was macht. Analysiert wird erst, wenn eine Engine die
Rolle **Analyse** hat. Erklärt wird die Seite unter [Engines](../operate/engines.md); wie viele
gleichzeitig laufen und wie du andere Rechner einbindest, unter [Maschinen](../operate/runners.md).

## Analyse { #analysis }

### Wie viel rechnet ein Durchlauf? { #how-much-work-does-a-pass-do }

Den **Analysedurchlauf** bekommt jede importierte Partie: 500.000 Knoten pro Zug und zwei Varianten,
wenn du nichts änderst. Mehr ist genauer und dauert länger. Unter **Zugklassifizierung** legst du fest,
wie viel ein Zug [verschenken](analysis.md#what-did-a-move-cost) muss, um als Ungenauigkeit, Fehler oder
grober Patzer zu gelten.

Beides gilt für Partien, die ab jetzt analysiert werden. Geht es dir um eine einzelne Partie, lass dort
[genauer hinsehen](game.md#ask-for-a-deeper-look).

### Die Engine bei neuen Partien ausblenden { #hide-the-engine-on-new-games }

Neue Partien kommen dann ohne Bewertungen an, damit du die Fehler erst selbst suchen kannst. Analysiert
werden sie trotzdem: Drück in der Partie **Engine zeigen**, wenn du fertig bist.

Du wählst, ab welcher Bedenkzeit das gilt, zum Beispiel nur bei klassischen Partien. Eine Partie ohne
Uhr zählt als klassisch. Partien, die du schon hast, bleiben, wie sie sind.

### Was wird Maia gefragt? { #what-is-maia-asked }

Nur da, solange **Maia** unter [Funktionen](#features) eingeschaltet ist. Du wählst bis zu fünf Wertungen,
deren Züge sie voraussagt, und mit **Nach beiden Seiten fragen**, ob sie auch die Züge deines Gegners
ansieht.

Eine neue Wertung gilt für Partien, die ab jetzt analysiert werden; **Fehlende Stufen nachtragen** unter
[Analyse](analysis.md#what-is-left-to-analyse) ergänzt sie bei den vorhandenen.

## Fernschach { #correspondence }

Nur da, solange [Fernschach](correspondence.md) unter [Funktionen](#features) eingeschaltet ist.

- **Varianten pro Suche**: wie viele eine [Suche](correspondence.md#search-a-position) behält, wenn du beim
  Start nichts anderes sagst.
- **Knoten pro Kurzanalyse**: wie lange eine [Kurzanalyse](correspondence.md#quick-looks-and-expansion)
  dauert. Die voreingestellten 40 Millionen sind für Stockfish ein bis zwei Minuten, für Leela weit mehr.
- **Varianten pro Kurzanalyse**: zugleich, wie viele Züge **Erweitern …** einer Stellung hinzufügt, wenn
  du dort keine andere Zahl eingibst.

Die Engine wählst du nicht hier, sondern jedes Mal, wenn du eine Suche oder Kurzanalyse startest.

## KI / MCP { #ai-mcp }

Die Schlüssel und Befehle, mit denen du deinen Assistenten verbindest. Die Seite ist da, solange
**KI-Assistent** unter [Funktionen](#features) eingeschaltet ist; [Dein KI-Assistent](assistant.md) führt
dich hindurch.

## Einstellen, wo du es brauchst { #set-where-you-use-it }

### Die Engine ausblenden { #hide-the-engine }

**Engine ausblenden** oben rechts (in einem schmalen Fenster nur ein Schalter mit einem Auge) oder `Umschalt+E`
versteckt alle Bewertungen in all deinen Partien, bis du sie wieder einschaltest, und zwar in diesem
Browser. Eine Analyse anfordern kannst du trotzdem. Sollen nur neue Partien stumm ankommen, geht das unter
[Die Engine bei neuen Partien ausblenden](#hide-the-engine-on-new-games).

### Das Brett einstellen { #set-up-the-board }

![Die Bretteinstellungen, geöffnet bei Brett](../assets/shots/board-settings.webp)

Die Schaltfläche mit den zwei Schiebereglern am Brett oder `S`. Die Einstellungen gelten für diesen Browser.

1. **Brett**: Figuren als Buchstaben oder Figurinen, und zwar überall in der App; welche Pfeile
   gezeichnet werden; Ton.
2. **Bewertungsverlauf**: Kurve oder Balken, und wie Fehler darauf markiert sind.
3. **Variantenvorschau**: was du siehst, wenn du auf eine Engine-Variante zeigst, etwa Pfeile, die Züge
   auf dem Brett abgespielt oder ein kleines Brett daneben.

## Dich zurechtfinden { #find-your-way-around }

### Das Hilfemenü { #the-help-menu }

Das `?` unten in der Seitenleiste. **Handbuch zu dieser Seite** öffnet das Kapitel über den Bildschirm,
auf dem du gerade bist.

### Die Tour wiederholen { #replay-the-tour }

**Tour erneut anzeigen** im Hilfemenü.

### Die Befehlspalette { #the-command-palette }

`Strg+K` (`⌘K` unter macOS) findet Seiten, Partien, Gegner, Eröffnungen, Notizen, gespeicherte Filter und Sammlungen. Zwei
Buchstaben genügen.

## Alle Tastenkürzel { #every-keyboard-shortcut }

`?` zeigt die, die auf dem aktuellen Bildschirm gelten.

Alle `Strg`-Kürzel unten nutzen unter macOS `⌘`. Unter Linux und Windows reservieren Browser
`Strg+1`–`Strg+6` für den Tab-Wechsel und `Strg+Umschalt+I` für die Entwicklerwerkzeuge; `Strg+K` und die
Seitenleiste funktionieren immer.

### Überall { #anywhere }

| Taste | Wirkung |
|---|---|
| `Strg+K` / `⌘K` | Partien, Gegner, Eröffnungen und Notizen suchen |
| `Umschalt+E` | Jedes Engine-Urteil ausblenden – die Partie ohne Hilfe lesen |
| `?` | Diese Liste |
| `Strg+1` … `Strg+6` / `⌘1` … `⌘6` | Übersicht, Partien, Explorer, Notizen, Statistiken, Sammlungen |
| `Strg+Umschalt+I` / `⌘⇧I` | Importieren |
| `Esc` | Schließen, was gerade offen ist |

### Eine Partie analysieren: Navigation { #analysing-a-game-moving-about-it }

| Taste | Wirkung |
|---|---|
| `←` `→` | Ein Zug zurück, ein Zug vor |
| `Enter` | Der nächste Zug der Partie, auch aus einer Variante heraus |
| `↑` `,` | Der vorige markierte Zug |
| `↓` `.` | Der nächste markierte Zug |
| `Umschalt+←` `Umschalt+→` | Fünf Züge zurück, fünf Züge vor |
| `Pos1` `Ende` | Die Ausgangsstellung, der letzte Zug |
| `[` `]` | Vorige und nächste Partie deiner Liste, oder voriger und nächster grober Patzer, wenn du aus einer Liste grober Patzer kommst |

### Eine Partie analysieren: das Brett { #analysing-a-game-the-board }

| Taste | Wirkung |
|---|---|
| `F` | Brett drehen |
| `H` | Hinweise: die Pfeile auf dem Brett und die Engine-Spalten |
| `E` | Die Engine auf dieser Stellung rechnen lassen |
| `L` | Maia – alle Spielstärken nebeneinander, oder zurück zu einer |
| `V` | Der Bewertungsverlauf, noch einmal klappt ihn ein |
| `T` | Die Bedenkzeit je Zug, noch einmal klappt sie ein |
| `B` | Dein Buch zu dieser Stellung, noch einmal klappt es ein |
| `Leertaste` | Den Zug der Engine aufs Brett spielen |
| `M` | Einen Zug tippen – `Sf3`, `exd5`, `O-O` – statt ihn zu ziehen |
| `S` | Bretteinstellungen |
| `Esc` | Zurück zur Partie |

### Eine Partie analysieren: die Partie selbst { #analysing-a-game-the-game-itself }

| Taste | Wirkung |
|---|---|
| `N` | Eine Notiz zu dieser Stellung schreiben |
| `Umschalt+N` | Eine Notiz zur ganzen Partie schreiben |
| `1` – `6` | Den Zug mit `!`, `!!`, `!?`, `?!`, `?` oder `??` bewerten oder die Bewertung wegnehmen |
| `A` | Partie analysieren: genauer hinsehen lassen |
| `P` | Diese Stellung gegen den Computer ausspielen, oder aufhören |
| `R` | Deine Fehler in dieser Partie verbessern, oder aufhören |
| `C` | PGN kopieren |

### Die Partientabelle { #the-library-table }

| Taste | Wirkung |
|---|---|
| `↑` `↓` | Durch die Zeilen gehen |
| `Pos1` `Ende` | Erste und letzte Zeile |
| `Enter` | Die Partie unter dem Cursor öffnen |
| `/` | In der Liste suchen |
| `Esc` | Das Suchfeld verlassen; der Suchtext bleibt stehen |

### Das Brett { #the-board }

Das [Brett](board.md) übernimmt die Tasten des Partie-Bildschirms, soweit sie ohne eine
gespeicherte Partie dahinter Sinn ergeben.

| Taste | Wirkung |
|---|---|
| `←` `→` | Ein Zug zurück, ein Zug vor |
| `Umschalt+←` `Umschalt+→` | Fünf Züge zurück, fünf Züge vor |
| `Pos1` `Ende` | Die Ausgangsstellung, der letzte Zug |
| `F` | Brett drehen |
| `E` | Die Engine auf dieser Stellung rechnen lassen |
| `Leertaste` | Den Zug der Engine aufs Brett spielen |
| `S` | Bretteinstellungen |
| `C` | PGN kopieren |

### Im Explorer und im Repertoire eine Variante entlanggehen { #walking-a-line-in-the-explorer-and-the-repertoire }

| Taste | Wirkung |
|---|---|
| `←` | Einen Zug zurück |
| `→` | Vor, entlang der Variante, die du gerade verlassen hast |
