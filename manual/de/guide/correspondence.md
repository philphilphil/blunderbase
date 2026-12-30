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
beenden, sonst laufen sie weiter.

## An einer Stellung arbeiten { #work-on-a-position }

### Der Baum { #the-tree }

![Der Baum einer Partie mit drei Kandidatenzügen und ihren Bewertungen](../assets/shots/correspondence-tree.webp)

1. **Bewertung** ist, was eine Engine zu dem Zug sagt, wie überall aus der Sicht von Weiß.
2. Die Zahl hinter **↳** ist, worauf die Varianten darunter hinauslaufen, wenn beide Seiten den besten
   Zug aus deinem Baum spielen. Sie steht da, wenn sie abweicht: orange, wenn der Zug schlechter ist,
   als er aussah, grün, wenn er besser ist. Allein steht sie, wenn den Zug selbst noch keine Engine
   angesehen hat.
3. [**Erweitern …**](#quick-looks-and-expansion) lässt die Engine Züge für dich ergänzen.

Spiel einen Zug auf dem Brett, und er steht im Baum; mit den Pfeiltasten gehst du hindurch. Unter
**⋯** an einem Zug steht alles, was du mit ihm machen kannst. **≠** heißt, dass zwei Engines mehr als einen
halben Bauern auseinanderliegen; zeig darauf, und du siehst, was jede sagt. Eine gelbe Tiefe stammt von
einer älteren Version der Engine.

Mit **Zeichen** gibst du einem Zug dein eigenes Urteil, von `!` bis `✕` für ausgeschlossen. Danach
richtet sich auch, [womit sich die Engines beschäftigen](#quick-looks-and-expansion).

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
**Kurzanalyse** endet nach ein, zwei Minuten von selbst und ist für viele Stellungen auf einmal gedacht.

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
[Einstellungen › Engines](../operate/engines.md#adding-an-engine) hinzu; für lange Suchen lohnen sich
[mehr Threads und Hash](../operate/engines.md#an-engine-for-correspondence) oder
[ein anderer Rechner](../operate/runners.md#remote-runners).

Mit **Nur diese Züge** vergleicht die Engine nur die Züge, die du auswählst. Dieses Ergebnis wird nicht
gespeichert: Lies es ab, solange die Suche läuft.

### Kurzanalysen und Erweitern { #quick-looks-and-expansion }

**⋯ › Kurzanalyse …** an einem Zug lässt eine Engine seine Stellung ansehen. **Erweitern …** legt die
besten Züge als neue Äste an und startet für jeden eine Kurzanalyse; mit mehr **Ebenen** geht es von dort
von selbst weiter, auch bei geschlossenem Browser. Das summiert sich: Drei Züge pro Stellung und drei Ebenen sind
39 Stellungen.

Deine Zeichen steuern das Erweitern:

- `✕` ausgeschlossen: wird übersprungen, samt allem danach.
- `?` schlecht: höchstens eine Ebene.
- `!` gut und `!?` interessant: eine Ebene mehr und ein Zug mehr.

**⋯ › Teilbaum auffrischen …** an einem Zug lässt von dort abwärts alles neu rechnen, was noch nicht tief
genug ist. Du sagst, was tief genug ist und wie lange jede Stellung dauern darf; auf einmal gehen bis zu
50 Stellungen.

Kurzanalysen warten in derselben Warteschlange wie deine importierten Partien, kommen aber vor ihnen dran,
die Partie mit der nächsten Frist zuerst. **Warteschlange leeren** unter
[Analyse](analysis.md#what-is-left-to-analyse) entfernt auch sie. Wie tief sie rechnen,
legst du unter [Einstellungen › Fernschach](settings.md#correspondence) fest.

### Pausieren, beenden und was überlebt { #pause-end-and-what-survives }

Die Ergebnisse im Baum bleiben in jedem Fall. Der Unterschied ist, wie schnell eine Engine wieder in Gang
kommt:

- **Pausieren** gibt den Platz frei, die Engine bleibt aber im Speicher; wie viel sie dort belegt, steht
  in ihrem Feld. **Fortsetzen** macht nach Sekunden weiter.
- **Suche beenden** ist endgültig: Eine neue Suche fängt von vorn an. War die Suche schon einmal pausiert,
  verlässt die Engine den Speicher sofort, sonst nach zehn Minuten ohne Arbeit.
- Nach einem Neustart von Blunderbase starten laufende Suchen von selbst wieder, müssen sich aber
  erst auf die alte Tiefe zurückarbeiten.

### Läuft gerade { #running-now }

Alle Suchen und Kurzanalysen in allen Partien, auf der Seite mit der Liste, jeweils mit dem Zug, der
zu ihrer Stellung geführt hat.

### Suchen pausieren { #pause-searches }

**Suchen pausieren** steht über der Liste neben den Engine-Plätzen und hält jede Suche in jeder Partie an,
**Suchen fortsetzen** startet sie wieder. Kurzanalysen laufen weiter; um sie anzuhalten, pausierst du die
Analyse-Warteschlange in der oberen Leiste.
