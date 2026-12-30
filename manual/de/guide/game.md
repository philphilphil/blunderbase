# Eine Partie analysieren

## Durch die Partie gehen { #move-through-the-game }

![Eine Partie auf dem Brett, darüber die Titelleiste und die Zeile zur Partie, rund ums Brett die Schaltflächen](../assets/shots/game-controls.webp)

1. Zurück zu deiner Liste.
2. Zur Partie. **↗** öffnet sie auf Lichess oder Chess.com, **‹ ›** blättern durch deine Liste.
3. Brett drehen, Hinweise an oder aus, Zug tippen,
   [Bretteinstellungen](settings.md#set-up-the-board).
4. Wo du stehst, in Halbzügen, und die Bewertung.
5. [Kommentieren](#write-a-note), [Fehler verbessern](#retry-your-mistakes),
   [üben](#practise-from-a-position). Alles Weitere steckt hinter **⋯**.
6. Zug für Zug durch die Partie: `←` `→`.
7. Zum vorigen oder nächsten Fehler: `↑` `↓`.

Die `Leertaste` spielt den besten Zug der Engine, `↵` bringt dich zurück in die Partie.
[Alle Tastenkürzel](settings.md#every-keyboard-shortcut)

## Was die Markierungen bedeuten { #what-the-badges-mean }

`??` ist ein grober Patzer, `?` ein Fehler, `?!` eine Ungenauigkeit. Wann ein Zug was bekommt, steht
unter [Analyse](analysis.md#what-did-a-move-cost). Ein [Symbol](#symbols), das du selbst setzt,
ersetzt die Markierung.

**PGN kopieren** (`C`) über den Zügen kopiert die Partie samt Notizen, Symbolen und angehefteten
Varianten. Ohne sie geht es mit **⋯ › PGN ohne Notizen kopieren**.

## Der Bewertungsverlauf { #read-the-evaluation-graph }

Ein Klick auf die Kurve springt zu diesem Zug. **nur meine** blendet die Fehler deines Gegners aus.

## Die Bedenkzeit je Zug { #see-how-long-each-move-took }

**Bedenkzeit** (`T`) zeigt, wie lange ihr jeweils überlegt habt, wenn die Partie mit Uhr gespielt
wurde. Die feine Linie ist das Inkrement: Eine Säule darunter hat Zeit gewonnen.

## Engine-Varianten und die Vorschau { #engine-lines-and-the-preview }

Zeig auf eine Variante, um sie auf dem Brett zu sehen. Wie sie dort aussieht, stellst du beim
Auge ein. Die Varianten stammen aus der gespeicherten Analyse; wie viele sie behält, steht unter
[Einstellungen › Analyse](settings.md#how-much-work-does-a-pass-do).

## Genauer hinsehen lassen { #ask-for-a-deeper-look }

**Analysieren …** (`A`) schickt eine Engine noch einmal über die Partie, so tief du willst: über
einen Zug, den Rest oder alles. Das neue Ergebnis ersetzt für diese Züge das alte, und deine Analyse
kommt vor wartenden Importen dran.

Zur Wahl steht jede Suchengine, die unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine) eingerichtet ist. Vorgeschlagen wird
die mit der [Rolle Analyse](../operate/engines.md#the-two-roles).

## Einen eigenen Zug ausprobieren { #try-a-move-of-your-own }

Spiel ihn einfach auf dem Brett oder tipp ihn nach `M` ein; `Esc` führt zurück zur Partie. **Diese Variante anheften**
speichert sie mit der Partie. Mit einem Rechtsklick auf einen ihrer Züge kürzt oder entfernst
du sie.

## Die eigenen Fehler verbessern { #retry-your-mistakes }

**Fehler verbessern** (`R`) bringt dich zu jedem deiner Fehler zurück, und du suchst etwas
Besseres. Jeder gute Zug zählt, nicht nur der Lieblingszug der Engine: Er darf nur weniger
verschenken als eine Ungenauigkeit.

- **Grobe Patzer** oben lässt die kleineren Fehler weg.
- **Tipp** kreist die Figur ein, die ziehen soll, **Lösung zeigen** verrät den Zug.
- Mit **Notizen** hältst du nebenbei fest, warum es schiefging.

Das Ergebnis wird nicht gespeichert.

## Von einer Stellung aus üben { #practise-from-a-position }

Mit **Üben …** (`P`) spielst du die Stellung gegen eine Engine aus oder gegen
[Maia](../operate/engines.md#maia), die menschliche Fehler macht. Die Spielstärke wählst du. Solange du
spielst, ist die Bewertung verborgen; `H` zeigt sie. Willst du die Züge behalten, hefte die Variante an.

## Die Engine live rechnen lassen { #run-the-live-engine }

**Live** (`E`) lässt eine Engine die Stellung vor dir rechnen, bis du noch einmal `E` drückst.
Gespeichert wird nichts.

Es rechnet die Engine mit der [Rolle Analyse](../operate/engines.md#the-two-roles), bis du mit einem
Klick auf ihren Namen eine andere wählst. Eingerichtet werden Engines unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine). Hast du noch keine, kann Stockfish
auch [in deinem Browser](../operate/engines.md#the-engine-in-your-browser) laufen.

## Was ein Mensch ziehen würde { #what-a-human-would-play }

Maia zeigt, welche Züge Spieler einer bestimmten Wertung hier wählen würden, und wie oft. Die Wertung
wechselst du im Titel des Felds; welche es gibt, legst du unter
[Einstellungen › Analyse](settings.md#what-is-maia-asked) fest. Maia muss dafür
[installiert](../operate/engines.md#maia) sein.

## Eine Partie ohne Engine lesen { #read-a-game-without-the-engine }

**Engine ausblenden** (`⇧E`) versteckt alle Bewertungen, damit du dir erst selbst ein Bild machst.
Neue Partien können auch [gleich so ankommen](settings.md#hide-the-engine-on-new-games).

## Eine Notiz schreiben { #write-a-note }

**Kommentieren** (`N`) öffnet ein Textfeld für den Zug auf dem Brett. Die Notiz siehst du in jeder
Partie wieder, die diese Stellung erreicht, und alle zusammen unter [Notizen](notes.md). Wie du eine
weitergibst, steht unter [Eine Notiz teilen](notes.md#share-a-note).

### Symbole { #symbols }

Anklicken oder `1` bis `6` drücken. Unter **+** gibt es mehr, auch eigene. Anders als der Text gehört
ein Symbol nur zu dieser Partie.

### Pfeile und Kreise { #arrows-and-circles }

Ziehen mit der rechten Maustaste zeichnet einen Pfeil, ein Rechtsklick einen Kreis. Auf dem Handy
schaltest du vorher **Zeichnen** ein.

### Eine Notiz zur ganzen Partie { #a-note-about-the-whole-game }

Nimm die erste Zeile im Reiter **Notizen**, oder `⇧N`.

## Das Buch { #the-book }

**Buch** (`B`) zeigt, wie Partien von hier aus weitergingen: deine eigenen, die der Meister oder
die auf Lichess. Für die letzten beiden musst du [mit Lichess verbunden](explorer.md#connect-lichess)
sein.

## Sammlungen { #collections }

**⋯ › Sammlungen …** legt die Partie in eine [Sammlung](collections.md) oder nimmt sie heraus.
Was du herausnimmst, bleibt draußen, auch wenn die Regel der Sammlung es hinzufügen würde.

## Der Fernschachbaum { #the-correspondence-tree }

Bei einer beendeten [Fernpartie](correspondence.md) zeigt **⋯ › Fernschachbaum** die Analyse, die
du während der Partie gemacht hast.
