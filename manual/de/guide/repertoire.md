# Repertoire

Im Repertoire hältst du fest, was du spielen willst – gleich neben dem, was du tatsächlich
gespielt hast. Es besteht aus zwei Eröffnungsbäumen, einem für Weiß und einem für Schwarz.
Du baust sie auf, indem du die Züge auf einem Brett spielst, und schreibst zu jedem Zug,
warum du ihn spielst. Der [Explorer](explorer.md) zeigt die Partien, die du gespielt hast;
das Repertoire ist, was du vorhast, und beides bleibt getrennt. Abfragen oder Training gibt
es hier nicht: Das Repertoire ist eine Aufzeichnung, die du führst, kein Kurs, den du
durcharbeitest.

Das Repertoire ist aus, bis du es unter **Einstellungen › Allgemein › Funktionen** einschaltest, siehe
[Funktionen](settings.md#features). Ist es an, steht **Repertoire** in der Seitenleiste
direkt unter **Explorer**, die Befehlspalette bietet es an, und das Stellungsfeld auf dem
[Brett](board.md#what-you-know-here) bekommt einen Abschnitt **Repertoire**. Ist es aus,
gibt es keinen Eintrag, und die Seite schickt dich zu den Funktionen. Beim Ausschalten geht
nichts verloren.

## Die Farbe wählen { #pick-a-colour }

Die Überschrift nennt den Baum, den du gerade siehst – **Repertoire mit Weiß** oder
**Repertoire mit Schwarz** –, und der Umschalter **Weiß** / **Schwarz** daneben holt den
anderen. Nach dem Umschalten beginnt der neue Baum in der Grundstellung, denn eine Variante
aus dem einen Baum ist keine im anderen. Das Brett steht so, dass die Farbe des Baums unten
ist; **Drehen** dreht es um.

## Eine Variante aufnehmen { #add-a-line }

Spielst du einen Zug auf dem Brett, wird er sofort gespeichert – einen Bearbeitungsmodus
oder einen Speichern-Knopf gibt es nicht. Ein Zug, der schon im Baum steht, geht einfach
weiter. Die Züge, die der Baum von der Stellung auf dem Brett aus kennt, stehen als Pfeile
darauf: der Hauptzug kräftig, die übrigen blass.

**Variante** über dem Brett ist der Weg, auf dem du gerade bist; ein Klick auf einen Zug
darin bringt dich dorthin zurück. Die Pfeilknöpfe unter dem Brett oder `←` und `→` gehen
einen Zug zurück und vor, **Zurücksetzen** springt an den Anfang. Jede Stellung ist ein
Link, Adressleiste und Zurück-Taste verhalten sich also wie im Explorer. **Im Explorer
öffnen** unter der Variante zeigt dieselbe Stellung im [Explorer](explorer.md), für dieselbe
Farbe und dieselben Partien.

Verlässt du die Seite und kommst über die Seitenleiste zurück, öffnet sie mit der Farbe und
der Variante, bei denen du warst – solange der Tab offen bleibt. Ein Klick auf
**Repertoire** in der Seitenleiste, während du auf der Seite bist, führt zurück zum Anfang.

Bist du bei einer Variante gelandet, die der Baum nicht enthält – über einen Link oder weil
das Speichern fehlschlug –, sagt das ein Hinweis über dem Kommentarfeld und bietet
**Variante aufnehmen** an.

## Einen Zug kommentieren { #comment-on-a-move }

Das Feld unter dem Brett, **Repertoire-Kommentar zu** dem Zug, gehört zu dem Zug, der zur
Stellung geführt hat: Schreib hinein, warum du ihn spielst. Es ist Teil des Repertoires und
sonst nichts: keine deiner [Notizen](notes.md), die du zu Partien und Stellungen schreibst.
Es speichert, sobald du woandershin klickst, kurz erscheint
**gespeichert**, und `Esc` stellt wieder her, was vorher dastand. Leerst du das Feld, ist
der Kommentar weg. Der Kommentar steht danach unter [Ab hier](#from-here) neben dem Zug und
unter [Alle Varianten](#all-lines) als kleines Sprechblasen-Zeichen.

Notizen, die du zur Stellung auf dem Brett geschrieben hast – in einer Partie oder sonst
irgendwo –, stehen unter dem Feld als **Deine Notizen zu dieser Stellung**, jede mit einem
Link dorthin, wo sie entstanden ist. Eine Stellung gilt als dieselbe, egal wie sie
entstanden ist. Gibt es keine solche Notiz, steht dort nichts.

## Den Baum formen { #shape-the-tree }

**Zur Hauptvariante machen** macht den gewählten Zug zum Hauptzug unter seinen
Alternativen; der Hauptzug steht rechts zuoberst und ist auf dem Brett der kräftige Pfeil.
**Zweig löschen** entfernt den gewählten Zug und alle Züge danach, samt Kommentaren: Beim
ersten Klick wird daraus **Bestätigen – Zweig löschen**, der zweite löscht.

## Ab hier { #from-here }

Neben dem Brett steht das Repertoire der gewählten Farbe. Die Zahl neben der Überschrift sagt, wie
viele Züge es enthält, und der Schalter am Ende der Zeile wählt zwischen zwei Ansichten: **Ab
hier** und **Alle Varianten**. Deine Wahl merkt sich dieser Browser.

Mit **Ab hier** öffnet die Seite. Die Ansicht zeigt nur die Züge, die auf die Stellung auf
dem Brett folgen: **Dein Zug hier**, wenn du am Zug bist, und **Antworten, auf die du
vorbereitet bist**, wenn der Gegner zieht. Der Hauptzug steht zuoberst und ist fett. Jede
Zeile zeigt:

- **Kommentar**: den Kommentar zum Zug oder den ersten Kommentar danach, bevor sich die Variante
  wieder verzweigt.
- **Varianten**: wie viele Varianten des Repertoires durch den Zug führen.
- **Partien** und **Bilanz**: alle deine eigenen Partien mit dieser Farbe, die über den Zug
  gingen, und wie sie ausgegangen sind. Ein Strich heißt, dass du ihn noch nie gespielt hast.

Bei einer Antwort, auf die du vorbereitet bist, aber noch nichts erwiderst, steht in der
Zeile **Noch ohne Antwort**.

Ein Klick auf eine Zeile spielt den Zug. **Nächste Verzweigung** geht weiter, solange nur
ein Zug folgt; eine Folge erzwungener Züge kostet so einen Klick. Halt ist dort, wo sich das
Repertoire verzweigt oder die Variante endet.

Darunter steht, was in deinen Partien in dieser Stellung vorkam und im Repertoire fehlt:
**Gegen dich gespielt, nicht vorbereitet**, wenn der Gegner am Zug ist, und **Hier hast du
auch gespielt**, wenn du es bist – jeweils mit Partien und Bilanz. Ein Klick auf eine Zeile
spielt den Zug, und damit steht er im Repertoire, genau wie beim Ziehen auf dem Brett. Einen
versehentlich aufgenommenen Zug entfernst du mit [Zweig löschen](#shape-the-tree).

Die Auswahlfelder unter dieser Überschrift legen fest, welche Partien diese Liste zählt:
**Bedenkzeit**, **Datum** und, sobald du eine Sammlung hast, **Sammlung**. Es sind die
[Auswahlfelder des Explorers](explorer.md#your-own-openings), und sie arbeiten genauso – du
kannst dir also nur ansehen, was dieses Jahr in klassischen Partien gegen dich gespielt
wurde. Die vorbereiteten Züge darüber und ihre Zahlen bleiben davon unberührt. Die Auswahl
steht in der Adresse der Seite und geht mit, wenn du von hier aus den Explorer öffnest.

## Alle Varianten { #all-lines }

**Alle Varianten** zeigt das ganze Repertoire als Baum, zum Nachschlagen einer Variante.
Eine Zeile beginnt nur dort, wo sich das Repertoire verzweigt: Die Züge von einer
Verzweigung bis zur nächsten stehen in einer Zeile, die Alternativen an ihrem Ende
eingerückt darunter. Ein Klick auf einen Zug bringt dich dorthin; ein Zug mit Kommentar
trägt ein kleines Sprechblasen-Zeichen, und der Kommentar erscheint, wenn du mit der Maus
darüberfährst. Der Pfeil vor einer Zeile klappt zu, was von ihr abzweigt, und **Alle
zuklappen** / **Alle aufklappen** tut dasselbe für jede Verzweigung.

Die Filter über dem Baum behalten ganze Varianten und lassen sich kombinieren:

- Das Textfeld findet einen Zug (`Nf3`) oder ein Wort aus einem Kommentar.
- **Mit Kommentar** behält die Varianten, zu denen du einen Kommentar geschrieben hast.
- **Noch ohne Antwort** behält die Varianten, die mit einem Zug des Gegners enden: eine
  Antwort, die du eingetragen hast, ohne deinen eigenen Zug dagegen.
- **Ab dieser Stellung** behält die Varianten, die durch die Stellung auf dem Brett führen.

Die Zahl neben den Filtern sagt, wie viele Varianten übrig sind.

## Exportieren und importieren { #export-and-import }

Das Menü **PGN** in der oberen Leiste bringt das Repertoire der gewählten Farbe in
eine Datei und wieder zurück.

**Als PGN exportieren** lädt es als eine PGN-Partie herunter: Die Hauptzüge bilden die
Hauptvariante, die Alternativen sind Nebenvarianten, und deine Kommentare stehen als
PGN-Kommentare dabei. Jedes Schachprogramm, das Varianten liest, kann die Datei öffnen.

**Aus PGN importieren…** fragt nach einer Datei und **ersetzt** dann das Repertoire dieser
Farbe durch sie. Die Züge kommen nicht zu deinen hinzu: Jeder Zug und jeder Kommentar der
Farbe wird gelöscht, und rückgängig machen lässt sich das nicht. Bevor etwas passiert, nennt
ein Dialog die Datei, sagt, wie viele Züge gelöscht werden, und bietet **Erst das jetzige
exportieren** an; erst **Löschen und ersetzen** führt den Import aus. Die andere Farbe bleibt
unberührt.

Die Datei darf eine Partie mit Varianten enthalten oder viele Partien, die zu einem Baum
zusammengeführt werden; der erste Zug, der an einer Stellung gefunden wird, wird ihr
Hauptzug. Engine-Bewertungen und Bedenkzeiten, die andere Programme in Kommentare
schreiben, bleiben weg. Eine Datei, die sich nicht lesen lässt, einen unmöglichen Zug
enthält, nicht mit der Grundstellung beginnt oder keine Züge enthält, wird abgelehnt, und
das Repertoire bleibt, wie es war.
