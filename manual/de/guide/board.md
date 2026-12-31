# Brett

## Was ist das Brett? { #what-is-the-board }

Ein Brett zum Ausprobieren, ganz ohne Partie. Du ziehst für beide Seiten, auf Wunsch rechnet eine Engine mit.
Deine gespeicherten Partien ändern sich dabei nicht.

Es gibt nur ein Brett, und in jedem Browser siehst du dasselbe. Gespeichert wird es nicht: Startet der Server
neu, ist es leer. Was du behalten willst, [speicherst du als Notiz](#save-as-a-note) oder
[kopierst es](#the-moves-panel).

## Eine Stellung aufstellen { #set-up-a-position }

![Das Feld für eine FEN oder ein PGN, mit einem Pfeil auf die Schaltfläche, die es öffnet](../assets/shots/board-setup.webp){ width=422 }

**Aufstellen …** nimmt eine FEN oder ein PGN. Aus einem PGN kommen Hauptvariante und Nebenvarianten aufs Brett,
die Kommentare nicht. **Zurücksetzen** räumt das Brett ab.

**Auf dem Brett öffnen** bringt eine [Partie](game.md#try-a-move-of-your-own), eine Variante aus dem
[Explorer](explorer.md) oder eine [Notiz](notes.md#the-notes-page) hierher. Liegt etwas auf dem Brett, das nicht
gespeichert ist, wirst du vorher gefragt und kannst es als Notiz speichern.

## Eine Stellung kommentieren { #annotate-a-position }

**Kommentieren** (`N`) öffnet unter den Zügen das Feld für die Stellung auf dem Brett, wie
[in einer Partie](game.md#write-a-note). Es speichert von selbst. Liegt eine deiner Partien auf dem Brett, hast du
dort auch die Symbole, und alles, was du notierst, steht auch in der Partie.

## Als Notiz speichern { #save-as-a-note }

**Als Notiz speichern …** legt das ganze Brett in einer [Notiz](notes.md) ab. Du siehst sie dann in jeder Partie, die
diese Stellung erreicht. Deine Züge stehen schon im Textfeld. Liegt eine deiner Partien auf dem Brett, werden
sie stattdessen bei der Partie gespeichert. Die Notiz behält das ganze Brett samt Nebenvarianten: Mit
**Gespeichertes Brett öffnen** an der Notiz holst du es zurück.

Änderst du danach die Varianten, speichert **Notiz aktualisieren** sie in derselben Notiz. Der Text bleibt, wie
er ist.

## Die Felder neben dem Brett { #the-panels-beside-the-board }

![Die Felder neben dem Brett, mit vier nummerierten Markierungen](../assets/shots/board-panels.webp){ width=750 }

1. Die [Engine](#the-engine)
2. Die [Züge](#the-moves-panel), die Hauptvariante als Tabelle
3. Eine Nebenvariante, unter dem Zug, den sie ersetzt. Ihre eigenen Nebenvarianten stehen eingerückt darunter.
4. Deine [Notizen, Partien und dein Repertoire](#what-you-know-here)

Ziehst du an der Linie neben dem Brett, wird das Brett größer oder kleiner, ein Doppelklick setzt es zurück. In
einem schmalen Fenster teilen sich die Felder einen Platz und haben je einen Tab.

## Das Feld „Züge“ { #the-moves-panel }

Mit `←` und `→` gehst du durch deine Züge. Gehst du zurück und spielst etwas anderes, wird daraus eine
Nebenvariante. Ein Klick auf einen Zug bringt dich dorthin. Mit einem Rechtsklick auf einen Zug, auf dem Handy
durch Gedrückthalten, machst du seine Variante zur Hauptvariante oder entfernst sie.

**PGN kopieren** (`C`), das Symbol oben, kopiert alles samt Nebenvarianten.

## Die Engine { #the-engine }

Du schaltest sie mit **Live** oder `E` ein. Sie funktioniert wie die
[Live-Engine in einer Partie](game.md#run-the-live-engine) und nutzt dieselben Engines, eingerichtet unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine). Die `Leertaste` spielt ihren besten Zug, und
ein Klick auf einen Zug in einer ihrer Varianten spielt die Variante bis dorthin.

## Notizen, Partien und Repertoire { #what-you-know-here }

**Notizen** zeigt, was du zu irgendeinem Zug auf dem Brett geschrieben hast; ein Klick springt dorthin. Die anderen
Reiter gelten für die aktuelle Stellung, egal über welche Zugfolge: deine Partien mit Ergebnis und nächstem Zug und
deine vorbereiteten Züge, wenn das [Repertoire](repertoire.md) eingeschaltet ist.

## Mit dem KI-Assistenten { #with-the-ai-assistant }

Hast du [deinen Assistenten verbunden](assistant.md), teilt ihr euch dieses Brett. Er sieht, was du spielst, und
kann selbst eine Partie oder Stellung auflegen, ziehen und Pfeile zeichnen. Solange er das tut, steht dort
**läuft**.

**Assistent** über dem Brett öffnet, was er dir schreibt, unterhalb der Züge. Neue Worte öffnen es von
selbst. Legt er mehrere Stellungen auf, wechselst du dort mit den Pfeilen zwischen ihnen.
