# Eine Partie analysieren

## Durch die Partie gehen { #move-through-the-game }

![Eine Partie auf dem Brett, darüber die Titelleiste und die Zeile zur Partie, darunter die Leiste mit den Schaltflächen](../assets/shots/game-controls.webp)

1. Zurück zu deiner Liste.
2. Zur Partie. **↗** öffnet sie auf Lichess oder Chess.com, **‹ ›** blättern durch deine Liste.
3. Brett drehen, Hinweise an oder aus, Zug tippen,
   [Bretteinstellungen](settings.md#set-up-the-board).
4. Wo du stehst, in Halbzügen, und die Bewertung.
5. [Kommentieren](#write-a-note), [Fehler verbessern](#retry-your-mistakes),
   [üben](#practise-from-a-position). Alles Weitere steckt hinter **⋯**, auf dem Handy
   auch **Üben …** und das aus Punkt 3.
6. Zug für Zug durch die Partie: `←` `→`, oder auf einem Touchscreen nach links und rechts wischen.
7. Zum vorigen oder nächsten Fehler: `↑` `↓`. Auf dem Handy stehen sie im Tab **Bewertung**.

An der Linie neben dem Brett ziehst du dir den Platz zurecht, ein Doppelklick setzt sie zurück. Wird die
rechte Seite schmal, wechseln sich die Felder dort in Tabs ab. Platz schaffst du auch, indem du links das
Menü einklappst. Der kleine Pfeil am Ende eines Felds klappt dieses Feld ein, ein Klick auf den Rest holt es
zurück.

Die `Leertaste` spielt den besten Zug der Engine, `Enter` bringt dich zurück in die Partie.
[Alle Tastenkürzel](settings.md#every-keyboard-shortcut)

## Die Partie lesen { #read-the-game }

![Die rechte Hälfte der Partieansicht: oben Maia und die Engine, darunter die Züge neben den Notizen, unten das Diagramm](../assets/shots/game-panels.webp){ width=666 }

1. [Was ein Mensch ziehen würde](#what-a-human-would-play).
2. [Die Varianten der Engine](#engine-lines-and-the-preview), gespeichert oder live.
3. Die Züge. Ein Klick springt dorthin.
4. Deine [Notizen](#write-a-note) und das [Buch](#the-book).
5. Der [Bewertungsverlauf](#read-the-evaluation-graph) und die
   [Bedenkzeit je Zug](#see-how-long-each-move-took).

### Was die Markierungen bedeuten { #what-the-badges-mean }

![Die Zugliste mit einer angehefteten Variante unter Zug 11 und der besseren Variante der Engine unter dem groben Patzer in Zug 19](../assets/shots/game-moves.webp){ width=353 }

1. **Zeit** oder **Eval** neben jedem Zug. **PGN kopieren** (`C`), das Symbol daneben, kopiert die Partie
   samt Notizen, Symbolen und angehefteten Varianten. Ohne sie geht es mit
   **⋯ › PGN ohne Notizen kopieren**.
2. Eine Variante, die du [angeheftet](#try-a-move-of-your-own) hast.
3. Was die Engine gespielt hätte, unter dem Fehler, den du gerade ansiehst.

`??` ist ein grober Patzer, `?` ein Fehler, `?!` eine Ungenauigkeit. Wann ein Zug was bekommt, steht
unter [Analyse](analysis.md#what-did-a-move-cost). Ein [Symbol](#symbols), das du selbst setzt,
ersetzt die Markierung.

### Der Bewertungsverlauf { #read-the-evaluation-graph }

![Der Bewertungsverlauf, mit einem Pfeil auf den Haken bei „nur meine“](../assets/shots/game-graph.webp){ width=666 }

Ein Klick auf die Kurve springt zu diesem Zug. **nur meine** blendet die Fehler deines Gegners aus.

### Die Bedenkzeit je Zug { #see-how-long-each-move-took }

![Eine Säule für jeden Zug, die von Weiß nach oben, die von Schwarz nach unten](../assets/shots/game-move-time.webp){ width=666 }

**Bedenkzeit** (`T`) zeigt, wie lange ihr jeweils überlegt habt, wenn die Partie mit Uhr gespielt
wurde. Die feine Linie ist das Inkrement: Eine Säule darunter hat Zeit gewonnen.

### Das Buch { #the-book }

![Der Reiter Buch mit den Zügen, die von hier aus gespielt wurden, und einem Pfeil auf die Auswahl der Partien](../assets/shots/game-book.webp){ width=608 }

**Buch** (`B`) zeigt, wie Partien von hier aus weitergingen. Beim Pfeil wählst du, welche: deine eigenen,
die der Meister oder die auf Lichess. Für die letzten beiden musst du
[mit Lichess verbunden](explorer.md#connect-lichess) sein.

## Die Engine fragen { #ask-the-engine }

### Engine-Varianten und die Vorschau { #engine-lines-and-the-preview }

![Die Varianten der Engine, daneben die Züge von Maia](../assets/shots/game-engine.webp){ width=666 }

1. Darunter stehen die Varianten aus der gespeicherten Analyse; wie viele sie behält, steht unter
   [Einstellungen › Analyse](settings.md#how-much-work-does-a-pass-do). Schalt **Live** ein, und eine
   Engine [rechnet jetzt gleich](#run-the-live-engine).
2. Zeig auf eine Variante, um sie auf dem Brett zu sehen. Wie sie dort aussieht, stellst du hier ein.
3. [Genauer hinsehen lassen](#ask-for-a-deeper-look).

### Genauer hinsehen lassen { #ask-for-a-deeper-look }

![Der Dialog „Partie analysieren“ mit Engine, Zahl der Varianten, Tiefe und den Zügen, um die es geht](../assets/shots/game-analyse.webp){ width=652 }

**Partie analysieren …** (`A`) schickt eine Engine noch einmal über die Partie, so tief du willst: über
einen Zug, den Rest oder alles. Das neue Ergebnis ersetzt für diese Züge das alte, und deine Analyse
kommt vor wartenden Importen dran.

Zur Wahl steht jede Suchengine, die unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine) eingerichtet ist. Vorgeschlagen wird
die mit der [Rolle Analyse](../operate/engines.md#the-two-roles).

### Die Engine live rechnen lassen { #run-the-live-engine }

**Live** (`E`) lässt eine Engine an der Stellung vor dir rechnen, bis du es wieder ausschaltest. Ihre
Varianten stehen solange an der Stelle der gespeicherten; gespeichert wird davon nichts.

Es rechnet die Engine mit der [Rolle Analyse](../operate/engines.md#the-two-roles), bis du währenddessen
mit einem Klick auf ihren Namen eine andere wählst. Eingerichtet werden Engines unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine). Hast du noch keine, kann Stockfish
auch [in deinem Browser](../operate/engines.md#the-engine-in-your-browser) laufen.

### Was ein Mensch ziehen würde { #what-a-human-would-play }

Maia zeigt, welche Züge Spieler einer bestimmten Wertung hier wählen würden, und wie oft. Die Wertung
wechselst du im Titel des Felds; welche es gibt, legst du unter
[Einstellungen › Analyse](settings.md#what-is-maia-asked) fest. Zu sehen ist das erst, wenn Maia
[eingerichtet und eingeschaltet](../operate/engines.md#maia) ist.

### Eine Partie ohne Engine lesen { #read-a-game-without-the-engine }

**Engine ausblenden** (`Umschalt+E`) versteckt alle Bewertungen, damit du dir erst selbst ein Bild machst.
Neue Partien können auch [gleich so ankommen](settings.md#hide-the-engine-on-new-games).

## Ausprobieren und üben { #try-and-practise }

### Einen eigenen Zug ausprobieren { #try-a-move-of-your-own }

Spiel ihn einfach auf dem Brett oder tipp ihn nach `M` ein; `Esc` führt zurück zur Partie. **Diese Variante anheften**
speichert sie mit der Partie. Mit einem Rechtsklick auf einen ihrer Züge kürzt oder entfernst
du sie.

Soll eine Variante eigene Nebenvarianten bekommen, wähl **⋯ › Auf dem Brett öffnen**: Die Partie und deine
Varianten kommen dann auf das [Brett](board.md).

### Die eigenen Fehler verbessern { #retry-your-mistakes }

![Eine Runde „Fehler verbessern“, die nach einem guten Zug statt 19.Sd5 fragt](../assets/shots/game-retry.webp){ width=666 }

1. **Grobe Patzer** lässt die kleineren Fehler weg.
2. Mit **Notizen** hältst du nebenbei fest, warum es schiefging.
3. **Tipp** kreist die Figur ein, die ziehen soll, **Lösung zeigen** verrät den Zug.

**Fehler verbessern** (`R`) bringt dich zu jedem deiner Fehler zurück, und du suchst einen guten Zug.
Jeder gute Zug zählt, nicht nur der Lieblingszug der Engine. Das Ergebnis wird nicht gespeichert.

### Von einer Stellung aus üben { #practise-from-a-position }

![Der Dialog zum Üben mit deiner Farbe, dem Gegner und seiner Stufe](../assets/shots/game-practise.webp){ width=652 }

Mit **Üben …** (`P`) spielst du die Stellung gegen eine Engine aus oder gegen
[Maia](../operate/engines.md#maia), die menschliche Fehler macht. Die Spielstärke wählst du. Solange du
spielst, ist die Bewertung verborgen; `H` zeigt sie. Willst du die Züge behalten, hefte die Variante an.

## Eine Notiz schreiben { #write-a-note }

![Das Notizfeld unter den Zügen, daneben der Reiter Notizen](../assets/shots/game-note.webp)

1. [Symbole](#symbols) für den Zug.
2. Der Text. Du siehst ihn in jeder Partie wieder, die diese Stellung erreicht, und unter
   [Notizen](notes.md).
3. Tags, über die du die Notiz später findest.
4. Alle Notizen in dieser Partie.

**Kommentieren** (`N`) öffnet das Feld für den Zug auf dem Brett. Auf dem Handy heißt die Schaltfläche
**Notiz**, und das Feld steht über dem Brett. Wie du eine Notiz weitergibst, steht unter
[Eine Notiz teilen](notes.md#share-a-note).

### Symbole { #symbols }

Anklicken oder `1` bis `6` drücken. Das **+** daneben zeigt alle, auch eigene. Anders als der Text gehört
ein Symbol nur zu dieser Partie.

### Pfeile und Kreise { #arrows-and-circles }

Ziehen mit der rechten Maustaste zeichnet einen Pfeil, ein Rechtsklick einen Kreis. Auf einem
Touchscreen schaltest du vorher **Zeichnen** ein.

### Eine Notiz zur ganzen Partie { #a-note-about-the-whole-game }

Nimm die erste Zeile im Reiter **Notizen**, oder `Umschalt+N`.

## Wohin die Partie gehört { #where-the-game-belongs }

### Sammlungen { #collections }

**⋯ › Sammlungen …** legt die Partie in eine [Sammlung](collections.md) oder nimmt sie heraus.
Was du herausnimmst, bleibt draußen, auch wenn die Regel der Sammlung es hinzufügen würde.

### Der Fernschachbaum { #the-correspondence-tree }

Bei einer beendeten [Fernpartie](correspondence.md) zeigt **⋯ › Fernschachbaum** die Analyse, die
du während der Partie gemacht hast.
