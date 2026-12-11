# Brett

## Was ist das Brett? { #what-is-the-board }

Ein Analysebrett, das immer da ist. **Brett** in der Seitenleiste, unter **Notizen**, öffnet
es in der Ausgangsstellung, und du kannst gleich losspielen: Zieh eine Figur, und der Zug
ist gemacht, mit der Engine daneben. Hinter dem Brett steht keine Partie, und nichts, was du
darauf tust, verändert eine gespeicherte Partie.

Es ist zugleich das eine Brett, das du dir mit deinem KI-Assistenten teilst, falls du einen
nutzt. Das Brett liegt auf dem Server und nicht in diesem Tab: Was du spielst, liest der
Assistent, und was er auflegt, erscheint hier, sobald er es tut – siehe
[Mit dem KI-Assistenten](#with-the-ai-assistant). Ist der Assistent nicht eingeschaltet,
ist die Seite ein schlichtes Analysebrett, und nichts darauf erwähnt ihn.

Die Zeile über dem Brett sagt, was darauf liegt: **Ausgangsstellung**, eine Partie mit
ihrem Halbzug, ein eingefügtes PGN oder eine freie Stellung, und wie viele Züge darüber
hinaus gespielt sind. **Drehen** dreht das Brett nur für dich um.

## Eine Stellung aufstellen { #set-up-a-position }

**Aufstellen …** öffnet ein Feld für eine FEN oder ein PGN. Füg eins von beiden ein, und
**Aufstellen** (oder `⌘↵`) legt es aufs Brett. Eine FEN ist die Stellung selbst. Ein PGN
wird bis zu seinem letzten Zug durchgespielt, und seine Hauptvariante wird zur Linie des
Bretts, durch die du zurückgehen kannst – Kommentare und Nebenvarianten fallen weg, weil
das Brett nur eine Linie hält. Was weder das eine noch das andere ist, ein PGN mit einem
unmöglichen Zug oder eine andere Schachvariante als Chess960 wird abgelehnt, und unter dem
Text steht, warum, damit du es gleich dort berichtigen kannst.

**Zurücksetzen** räumt das Brett ab und kehrt zur Ausgangsstellung zurück.

## Den Moment festhalten { #save-the-moment }

**Diesen Moment speichern …** legt eine Notiz zur Stellung auf dem Brett an. Die Stellung
wird auf dem Server abgegriffen, zusammen mit der verfolgten Partie und einer eventuellen
Abweichung davon. Die Notiz hängt also an dem, was wirklich auf dem Brett lag, nicht an dem,
was dieser Tab zuletzt empfangen hat. Schreib auf, was du behalten willst, und drücke
**Notiz speichern**. Danach ist es eine gewöhnliche Notiz, siehe [Notizen](notes.md). In der
unberührten Ausgangsstellung gibt es noch nichts festzuhalten: Zieh erst oder stell etwas
auf.

## Darauf spielen { #play-on-it }

Zieh eine Figur, um sie zu bewegen; angenommen werden nur regelgerechte Züge. Erreicht ein
Bauer die letzte Reihe, fragt das Brett, was aus ihm wird – Dame, Turm, Läufer oder
Springer –, und **Esc** oder **Abbrechen** stellt ihn zurück. Mit der rechten Maustaste
zeichnest du eigene Pfeile und Kreise, wie auf dem Partie-Bildschirm.

## Das Feld „Züge“ { #the-moves-panel }

**Züge** listet die Linie des Bretts auf, nummeriert ab der Stellung, mit der sie beginnt.
Der aktuelle Zug ist hervorgehoben, die Züge danach sind blasser. Ein Klick auf einen Zug
springt dorthin.

Die vier Knöpfe im Kopf des Felds gehen zum Anfang, einen Zug zurück, einen Zug vor und
zum Ende; `Pos1`, `←`, `→` und `Ende` tun dasselbe, und `⇧←` / `⇧→` gehen fünf Züge auf
einmal. Die Tasten sind die des Partie-Bildschirms: `F` dreht das Brett, `E` startet und
stoppt die Engine, die `Leertaste` spielt den Zug der Engine, und `S` öffnet die
Bretteinstellungen ([die ganze Liste](settings.md#the-board)). Ein zurückgenommener Zug bleibt
in der Liste stehen, und **Vor** spielt ihn wieder. Spielst du von dort einen anderen Zug,
beginnt eine neue Linie, und die alte Fortsetzung fällt weg – das Brett hält eine Linie,
keinen Baum aus Varianten.

## Die Engine { #the-engine }

Unter **Züge** liegt das Engine-Feld: Schalte es ein, und eine Engine rechnet auf dem, was
gerade auf dem Brett steht, und folgt jedem Zug. Es ist dieselbe Live-Analyse wie auf dem
Partie-Bildschirm – zur Wahl der Engine und der Zahl der Varianten siehe
[Die Engine live rechnen lassen](game.md#run-the-live-engine).

Zeig auf eine Variante, und sie wird auf dem Brett gezeichnet; gehst du mit der Maus weg,
steht wieder die Stellung da. Die Auswahl mit dem Auge im Titel des Felds legt die Form fest
(**Pfeile**, **Überlagerung**, **Abspielen**, **Vorschaubrett** oder **Aus**), und das
Zahnrad am Ende der Zeile über dem Brett, oder `S`, öffnet die Bretteinstellungen mit dem
Rest unter **Variantenvorschau**. Beides sind dieselben Einstellungen wie
[auf dem Partie-Bildschirm](game.md#engine-lines-and-the-preview). Ein Klick auf einen Zug einer
Variante spielt die Variante bis zu diesem Zug aufs Brett. Der Rest bleibt unter **Züge**
als kommende Züge stehen, der Vorwärtspfeil geht also weiter hindurch. Eine Vorschau siehst
nur du: Erst der Klick bewegt das Brett, das der Assistent liest.

## Was du hier schon weißt { #what-you-know-here }

Unter der Engine zeigt **Was du hier schon weißt**, was deine Bibliothek zur Stellung auf
dem Brett bereits enthält, und folgt jedem Zug. Eine Stellung gilt als dieselbe, egal wie
sie entstanden ist – eine andere Zugfolge findet also dieselben Notizen und Partien.

| Abschnitt | Was er zeigt |
|---|---|
| **Notizen** | Jede [Notiz](notes.md), die du zu dieser Stellung geschrieben hast, die neueste zuerst, jeweils mit Link zur Notiz |
| **Deine Partien** | Wie viele deiner Partien sie erreicht haben und wie du von dort gepunktet hast, die jüngsten mit dem Zug, der folgte, und ein Link zur Stellung im [Explorer](explorer.md). Importierte Musterpartien stehen in einer eigenen Zeile |
| **Repertoire** | Ob die Stellung in deinem Weiß- oder Schwarz-[Repertoire](repertoire.md) steht, und wenn ja, die Züge, die du von hier vorbereitet hast, und dein Kommentar zu dem Zug, der hierher führte |

Ein Abschnitt ohne Inhalt sagt das in einer Zeile. Den Abschnitt **Repertoire** gibt es
nur, solange das Repertoire unter **Einstellungen › Allgemein › Funktionen** eingeschaltet ist (siehe
[Funktionen](settings.md#features)).

## Mit dem KI-Assistenten { #with-the-ai-assistant }

Ist der **KI-Assistent** unter **Einstellungen › Allgemein › Funktionen** eingeschaltet (siehe
[Funktionen](settings.md#features)), zeigt das Brett auch, was dein Assistent darauf tut.
Wie du überhaupt einen Client verbindest, steht unter [Dein KI-Assistent](coach.md).

Dein Assistent kann eine gespeicherte Partie oder eine FEN aufs Brett legen, Züge spielen,
Pfeile zeichnen und Felder einfärben. Solange er derjenige ist, der das Brett bewegt, steht
in der Seitenleiste und in der Zeile über dem Brett **läuft** mit grünem Punkt; dein eigener
Zug beendet das. Die Titelleiste sagt, ob diese Seite das Brett gerade hört: **live** mit
grünem Punkt, **verbindet** in Orange oder **offline – neuer Versuch** in Rot. Hat dein
Assistent mehrere Stellungen aufgelegt, blätterst du mit **Zurück** und **Weiter** zwischen
ihnen.

### Das Feld „Trainer“ { #the-coach-panel }

Das Feld mit der Überschrift **Trainer** zeigt, was dein Assistent mit `annotate` schreibt,
während er es schreibt. Sonst schreibt dort niemand. Solange ein Kommentar darin steht,
liegt es ganz oben in der Spalte, über **Züge**; leer wartet es ganz unten.

### Partie nachspielen { #game-replay }

Legt dein Assistent eine gespeicherte Partie aufs Brett, zeigt **Partie nachspielen** diese
Partie auf einem kleinen eigenen Brett, durch das du gehen kannst, ohne das große zu bewegen.

### Das Feld „Sitzung“ { #the-session-panel }

**Sitzung** nennt die verfolgte Partie, ein eingefügtes PGN oder die freie Stellung, ihre
Quelle, Halbzug und Zugrecht, den letzten Zug, wie viele Pfeile und Felder gezeichnet sind
und ob das Brett die Partie verlassen hat, mit der es begonnen hat.
