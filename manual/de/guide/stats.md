# Statistiken

**Statistiken** ist eine einzige Seite: oben fünf Zahlen mit einem Diagramm, darunter sechs
kleine Karten dazu, woher deine groben Patzer kommen.

## Welche Partien zählen? { #which-games-are-counted }

Nur deine eigenen; als fremd markierte Partien zählen nirgends. In **Bilanz**, **Wertung** und
**Partien** gehen sie alle ein. Alles, was mit Patzern zu tun hat, rechnet nur mit den
analysierten Partien; wie viele das sind, steht unter **Partien**. Wirkt die Seite dünn, sieh
unter **Analyse** nach.

## Den Zeitraum eingrenzen { #narrow-the-window }

Die Zeile ganz oben legt fest, was jede Zahl auf der Seite zählt. **Zeitraum** (alles, ein
Jahr, 90 Tage oder 30 Tage) und **Farbe** (beide, Weiß oder Schwarz) sind je eine Wahl
aus wenigen. Die Auswahl **Bedenkzeit** zeigt **Bedenkzeit: Alle**, solange du nichts
eingrenzt; ein Klick öffnet je Bedenkzeit ein Kästchen, und danach nennt sie, was noch an ist
(**Bedenkzeit: Blitz, Schnellschach**). Die letzte lässt sich nicht abwählen, und das **×**
neben einer eingegrenzten Auswahl schaltet alle wieder ein. Eine Partie ohne Datum, etwa aus
einer PGN mit `Date "????.??.??"`, zählt nur bei „alles“.

Diese Filter stehen in der Adresse der Seite. Ein Lesezeichen oder die Zurück-Taste des
Browsers bringt sie also so wieder, wie du sie eingestellt hattest.

Am Ende der Zeile steht der Schalter **vs. Zeitraum davor**. Er zeigt bei den fünf Zahlen und
in den Zeilen der ersten vier Karten, was sich gegenüber dem gleich langen Zeitraum davor
geändert hat: Grün ist besser, Rot schlechter, Grau weder noch. Vor „alles“ liegt nichts,
deshalb ist der Schalter dort aus und ausgegraut.

Die Auswahl **Sammlung** erscheint, sobald du eine [Sammlung](collections.md) angelegt
hast. Sie zeigt **Sammlung: Alle Partien**, bis du eine wählst. Dann rechnet die ganze Seite
nur mit deinen Partien in dieser Sammlung – so bekommt eine Ligasaison ihre eigenen
Statistiken. Eine fremde Partie, die du von Hand hineingelegt hast, zählt hier so wenig wie
sonst in den Statistiken. Der Link **Statistiken** auf der Karte einer Sammlung
([Sammlungen](collections.md#open-a-collections-games)) öffnet die Seite mit ihr schon
gewählt. Ist keine Sammlung gewählt, zählen ihre
Partien hier wie jede andere: Eine Sammlung grenzt die Statistiken ein, sie nimmt nie Partien
aus ihnen heraus.

## Fünf Zahlen und ihr Diagramm { #five-numbers-and-their-chart }

Klick auf eine Zahl, und das Diagramm zeigt ihren Verlauf.

| Zahl | Was sie sagt | Im Diagramm |
|---|---|---|
| **Grobe Patzer pro 100 Züge** | grobe Patzer (`??`) auf hundert deiner Züge | gestrichelt: dein Schnitt im Zeitraum |
| **Eingestellte Figuren pro Partie** | eingestellte Figuren je analysierter Partie, Fehler (`?`) mitgezählt | gestrichelt: dein Schnitt im Zeitraum |
| **Bilanz** | dein Anteil an den Punkten, ein Remis zählt halb | gestrichelt: 50 % |
| **Wertung** | deine letzte Wertung in der Bedenkzeit, die du am meisten spielst | eine Linie je Bedenkzeit, für die Seite, auf der du am meisten spielst |
| **Partien** | die Partien im Zeitraum | eine Säule je Woche, Monat oder Jahr |

Das Diagramm hat einen Punkt je Woche, solange deine Partien höchstens ein halbes Jahr
umspannen, bis zu drei Jahren einen je Monat und darüber einen je Jahr. Wo nichts analysiert
ist, reißt die Linie ab. Fahr mit der Maus über das Diagramm, um die Zahl zu einem Datum zu
sehen und wie viele Partien dahinterstehen.

Die Wertung einer Partie ist die, die du nach ihrem Ende hattest. Lichess und chess.com
liefern beide, was eine Partie an der Wertung geändert hat, und eine PGN mit
`WhiteRatingDiff`-Tags ebenso; jeder Punkt einer Wertungslinie enthält also schon alle
Ergebnisse bis dahin. Eine ungewertete Partie oder eine PGN ohne diese Tags behält die
Wertung, mit der du in sie gegangen bist. Gewertete Partien, die zu keinem deiner Konten
gehören, etwa ICCF-Partien oder eine importierte PGN, bekommen eigene Linien unter ICCF, PGN
oder OTB.

## Woher die groben Patzer kommen { #where-the-blunders-come-from }

| Karte | Zeigt |
|---|---|
| **Nach Art** | was schiefgegangen ist, als Anteil an allen groben Patzern ([siehe unten](#what-kind-of-blunder)) |
| **Nach Phase** | Eröffnung (Züge 1–12), Mittelspiel, Endspiel |
| **Nach Restzeit** | wie viel Zeit du beim Zug noch auf der Uhr hattest |
| **Nach gezogener Figur** | mit welcher Figur du gepatzt hast |
| **Nach Bedenkzeit** | Partien, Ergebnisse, Punkte und Patzer pro Partie je Bedenkzeit |
| **Nach Tageszeit** | Patzer pro Partie nach der Stunde, in der gespielt wurde, in UTC |

Phase, Restzeit und Figur stehen in groben Patzern pro 100 Züge. So sieht eine Figur nicht
schon deshalb schlecht aus, weil du sie oft ziehst. Der Strich durch die Balken ist dein
Schnitt, und die graue Zahl am Ende einer Zeile sagt, wie viele grobe Patzer dahinterstehen.

Rot ist die schlechteste Zeile oder Stunde, und auch das nur, wenn sie mehr als ein Zehntel
über deinem Schnitt liegt. Hinter blassen Zeilen stehen weniger als 200 Züge, hinter blassen
Stunden weniger als 10 analysierte Partien. Das reicht für keine klare Aussage, deshalb werden
sie nie rot.

## Die groben Patzer hinter einer Zeile öffnen { #open-the-blunders-behind-a-row }

Klick auf eine Zeile der ersten vier Karten, und die groben Patzer, die sie zählt, öffnen
sich als Liste: Steht bei **Figur eingestellt** eine 66, bekommst du genau diese 66, mit den
Filtern, die du gesetzt hattest. Auch Partien, deren Engine noch ausgeblendet ist, sind
dabei, denn die Zeile hat sie mitgezählt.

Jede Zeile der Liste ist ein grober Patzer: dein Zug, die verschenkten Gewinnprozente, der
bessere Zug, der Gegner und das Datum. Das Brett daneben zeigt den ausgewählten; dein Zug ist
rot umrandet, der bessere ein blauer Pfeil. Auswählen kannst du mit einem Klick oder mit `↑`
und `↓`. **Partie öffnen**, `Enter` oder ein Doppelklick öffnet die Partie an diesem Zug.
Dort führen `[` und `]` zum vorigen und nächsten groben Patzer der Liste, und **Figur
eingestellt** in der Titelleiste führt zu ihr zurück.

**Schlimmste** stellt den teuersten groben Patzer nach oben, **Neueste** die neueste Partie.
Eine lange Liste hat Seiten zu je 50. Solange die Engine ausgeblendet ist (`⇧E`), bleibt die
Liste leer.

Eine Zeile unter **Nach Bedenkzeit** öffnet stattdessen die [Partien](games.md) mit dieser
Bedenkzeit, mit demselben Zeitraum, derselben Farbe und derselben Sammlung. Diese Liste
rechnet in ganzen Tagen und kann deshalb ein paar Partien mehr enthalten, als die Zeile
zählt. **Nach Tageszeit** lässt sich nicht anklicken.

## Welche Art Patzer? { #what-kind-of-blunder }

**Nach Art** sortiert deine Fehler (`?`) und groben Patzer (`??`) danach, was schiefgegangen
ist. Die Balken und die Zahlen daneben zählen nur grobe Patzer; fahr mit der Maus über eine
Zeile, um ihre Fehler zu sehen und was so ein Zug im Schnitt gekostet hat.

| Art | Was dazu zählt |
|---|---|
| **Figur eingestellt** | das Material ist sofort weg, mit dem ersten oder zweiten Zug der Antwort, oder du hast ein Matt in eins zugelassen |
| **In eine Taktik gelaufen** | du verlierst das Material ein paar Züge später, oder du hast ein längeres erzwungenes Matt zugelassen |
| **Chance verpasst** | du hast einen Materialgewinn oder ein erzwungenes Matt ausgelassen oder einen klaren Vorteil größtenteils hergegeben, ohne schlechter zu stehen |
| **Positionell** | nichts davon: Die Stellung ist einfach schlechter geworden |

Das Material zählt wie üblich: Bauer 1, Springer und Läufer 3, Turm 5, Dame 9. Eine
eingestellte Figur oder eine Taktik heißt, dass du mindestens drei Punkte verlierst, und
mindestens zwei mehr als mit dem Zug der Engine. Auch eine Figur, die du nicht
zurückschlägst, zählt. Ein verlorener Bauer oder eine verlorene Qualität reicht nicht und
kann deshalb als positionell erscheinen. Passen zwei Arten, gilt die, die in der Tabelle
weiter oben steht.

Die Arten werden aus den Engine-Varianten gelesen, die schon bei deinen Partien gespeichert
sind; eine zusätzliche Analyse braucht es nicht. Das hat Grenzen:

- Nur Fehler und grobe Patzer bekommen eine Art. Eine Figur, die du in ohnehin verlorener
  Stellung stehen lässt oder nach der du immer noch klar auf Gewinn stehst, ändert die
  Gewinnprozente kaum und zählt nicht.
- Ein Zug ohne gespeicherte Antwort, meist der letzte einer Partie, hat keine Art; die
  Anteile ergeben dann zusammen weniger als 100 %. Fahr mit der Maus über **Anteil der
  Patzer**, um zu sehen, wie viele fehlen.
- Die Varianten sind nur begrenzt lang. Endet eine, bevor das Material fällt, erscheint eine
  Taktik als positionell.

Die [Übersicht](dashboard.md#worst-moments) kann dir die schlimmsten Momente einer einzigen
Art zeigen.

## Als CSV exportieren { #export-as-csv }

**CSV exportieren** in der Titelleiste lädt alle Zahlen der Seite herunter, mit genau den
Filtern, die du gesetzt hast, und mit allen Wertungslinien, nicht nur denen im Diagramm.
