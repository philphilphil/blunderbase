# Fernschach

Für Partien, die noch laufen und bei denen du für jeden Zug Tage Zeit hast. Die Züge trägst du selbst
ein, und die Varianten, über die du nachdenkst, sammelst du in einem Baum, an dem deine Engines
mitarbeiten. Einschalten kannst du es unter
[Einstellungen › Allgemein › Funktionen](settings.md#features).

Nimm es nur für Partien, in denen Engines erlaubt sind, etwa bei der ICCF. Lichess und Chess.com verbieten
Engine-Hilfe, solange eine Partie läuft.

## Deine Partien { #your-games }

### Die Liste { #the-list }

![Die Liste: In zwei Partien bist du am Zug, in einer der Gegner](../assets/shots/correspondence.webp)

1. Eine Partie hereinholen, die [schon läuft](#start-a-game).
2. Eine neue anlegen.
3. Wie viele [Plätze für Engines](#search-a-position) belegt sind und wie viel Speicher pausierte Engines
   halten.

Unter **Du bist am Zug** stehen die Partien, die auf dich warten, die nächste Frist zuerst. Ist eine
Partie offen, kommst du mit `[` und `]` zur vorigen und nächsten.

### Eine Partie anlegen { #start-a-game }

**Neue Partie …** braucht beide Namen und welcher davon du bist. Bei **PGN importieren …** fügst du ein,
was der Server exportiert, dann sind die Züge gleich dabei.

### Die Züge eintragen { #enter-the-moves }

Blunderbase ist nicht mit dem Server verbunden, auf dem du spielst:

- Kommt ein Zug an, trag ihn mit **Gegner zog …** ein und oben im Datumsfeld, bis wann du antworten
  musst. Das weiß nur der Server.
- Hast du dich entschieden, wähl deinen Zug im Baum aus und drück **Diesen Zug ziehen**. Damit ist er
  hier eingetragen und die Frist gelöscht, abschicken musst du ihn aber noch auf dem Server.

Der gebogene Pfeil nimmt den letzten Zug zurück. Was du dahinter analysiert hast, bleibt im Baum.

### Eine Partie abschließen { #finish-a-game }

**Beenden …** hält das Ergebnis fest; danach wird die Partie analysiert und zählt wie jede andere. Ihren
Baum kannst du nicht mehr ändern; du findest ihn auf der Seite der Partie unter
[**⋯ › Fernschachbaum**](game.md#the-correspondence-tree). Die Suchen in dieser Partie musst du selbst
stoppen, sonst laufen sie weiter.

## An einer Stellung arbeiten { #work-on-a-position }

### Der Baum { #the-tree }

![Der Baum einer Partie mit drei Kandidatenzügen und ihren Bewertungen](../assets/shots/correspondence-tree.webp)

1. **Eigen** ist, was eine Engine zur Stellung selbst sagt.
2. **Baumwert** ist, worauf die Varianten darunter hinauslaufen, wenn beide Seiten den besten Zug
   aus deinem Baum spielen. Es steht nur da, wenn es abweicht: orange, wenn der Zug schlechter ist, als
   er aussah, grün, wenn er besser ist.
3. **⟳** heißt, dass die Zahl veraltet ist: nicht tief genug gerechnet oder von einer Version der
   Engine, die du nicht mehr hast. **Teilbaum auffrischen …** lässt diesen Ast neu ansehen, bis zu
   50 Stellungen auf einmal. Was als tief genug gilt, steht unter
   [Einstellungen › Fernschach](settings.md#correspondence).
4. [**Erweitern …**](#tasks-and-expansion) lässt die Engine Züge für dich ergänzen.

Spiel einen Zug auf dem Brett, und er steht im Baum; mit den Pfeiltasten gehst du hindurch. Was du mit
einem Zug alles machen kannst, zeigt ein Rechtsklick darauf. Bewertungen gelten wie überall aus der Sicht
von Weiß; **≠** heißt, dass zwei Engines mehr als einen halben Bauern auseinanderliegen.

Mit **Zeichen** gibst du einem Zug dein eigenes Urteil, von `!` bis `✕` für ausgeschlossen. Danach
richtet sich auch, [womit sich die Engines beschäftigen](#tasks-and-expansion).

**Schwache kürzen …** löscht nach einer Rückfrage alle Züge, die anderthalb Bauern oder mehr hinter der
besten Alternative liegen. Das Download-Symbol exportiert den ganzen Baum als PGN, mit
Kommentaren, Zeichen und Bewertungen.

### Notizen und das Buch { #notes-and-the-book }

Unter dem Brett:

- **Diese Stellung**: Der Kommentar gehört zum Zug und kommt mit ins PGN, eine [Notiz](notes.md) gehört
  zur Stellung und taucht in jeder Partie auf, die sie erreicht.
- **Diese Partie**: dein Plan oder was du über den Gegner weißt.
- **Buch**: was die Meister oder du hier gespielt haben; ein Klick legt den Zug in den Baum. Für
  die Meister musst du [mit Lichess verbunden](explorer.md#connect-lichess) sein.

## Engines rechnen lassen { #put-engines-to-work }

Dafür gibt es zwei Wege: Eine **Suche** setzt eine Engine auf eine Stellung, so lange du willst. Eine
**Aufgabe** ist ein Blick von ein, zwei Minuten, dafür auf viele Stellungen.

### Eine Stellung rechnen lassen { #search-a-position }

![Das Engine-Feld mit drei Varianten, die Stockfish gefunden hat](../assets/shots/correspondence-search.webp){ width=557 }

1. **Suchen mit …** setzt eine Engine auf die ausgewählte Stellung, für eine Stunde, wenn du nichts
   anderes wählst.
2. Haben mehrere Engines eine Stellung angesehen, zeigt der Baum das tiefste Ergebnis. Mit **Anheften**
   nimmt er die Engine, der du glaubst.

Was eine Suche findet, landet laufend im Baum, den Browser kannst du also schließen.

Eine Suche belegt einen der Plätze, die dein Rechner für Engines hat, und solange alle belegt sind,
warten importierte Partien. Wie viele es sind, stellst du mit
[**Gleichzeitig laufend**](../operate/runners.md#how-much-at-once) ein. Engines fügst du unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine) hinzu; für lange Suchen lohnt sich
[eine eigene](../operate/engines.md#an-engine-for-correspondence) oder
[ein anderer Rechner](../operate/runners.md#remote-runners).

Mit **Nur die markierten Züge** vergleicht die Engine nur die Züge, die du im Dialog auswählst; mit den
Zeichen im Baum hat das nichts zu tun. Dieses Ergebnis wird nicht gespeichert: Lies es ab, solange die
Suche läuft.

### Aufgaben und Erweitern { #tasks-and-expansion }

**Aufgabe einreihen …** lässt eine Engine eine Stellung ansehen. **Erweitern …** legt die besten Züge
als neue Äste an und reiht für jeden eine Aufgabe ein; mit mehr **Stufen** geht es von dort von selbst
weiter, auch bei geschlossenem Browser. Das summiert sich: Drei Züge breit und drei Stufen tief sind
bis zu 39 Stellungen.

Deine Zeichen steuern das Erweitern:

- `✕` ausgeschlossen: wird übersprungen, samt allem danach.
- `?` schlecht: höchstens eine Stufe.
- `!` gut und `!?` interessant: eine Stufe mehr und ein Zug mehr.

Aufgaben warten in derselben Warteschlange wie deine importierten Partien, kommen aber vor ihnen dran,
die Partie mit der nächsten Frist zuerst. **Warteschlange leeren** unter
[Analyse](analysis.md#what-is-left-to-analyse) entfernt auch sie. Wie tief eine Aufgabe schaut,
legst du unter [Einstellungen › Fernschach](settings.md#correspondence) fest.

### Pausieren, stoppen und was überlebt { #pause-stop-and-what-survives }

Die Ergebnisse im Baum bleiben in jedem Fall. Der Unterschied ist, wie schnell eine Engine wieder in Gang
kommt:

- **Pausieren** gibt den Platz frei, die Engine bleibt aber im Speicher. **Fortsetzen** macht nach
  Sekunden weiter.
- **Stoppen** beendet die Suche und gibt auch den Speicher frei. Eine neue Suche fängt von vorn an.
- Nach einem Neustart von Blunderbase starten laufende Suchen von selbst wieder, müssen sich aber
  erst auf die alte Tiefe zurückarbeiten.

### Läuft gerade { #running-now }

Alle Suchen und Aufgaben in allen Partien, auf der Seite mit der Liste. Anders als im Baum gelten
Bewertungen hier aus der Sicht der Seite am Zug.

### Alle pausieren { #pause-all }

**Alle pausieren** steht über der Liste neben den Engine-Plätzen und hält jede Suche in jeder Partie an,
**Alle fortsetzen** startet sie wieder. Aufgaben laufen weiter; um sie anzuhalten, pausierst du die
Analyse-Warteschlange in der oberen Leiste.
