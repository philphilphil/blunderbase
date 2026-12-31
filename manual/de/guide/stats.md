# Statistiken

Fünf Zahlen zeigen, wie es bei dir läuft, und sechs Karten, woher deine groben Patzer kommen.

## Welche Partien zählen? { #which-games-are-counted }

Nur deine eigenen. Alles rund um Patzer braucht [analysierte](analysis.md#what-is-left-to-analyse)
Partien; wie viele das sind, steht unter **Partien**.

## Den Zeitraum eingrenzen { #narrow-the-window }

![Oben die Filter, darunter die fünf Zahlen und das Diagramm der ersten](../assets/shots/stats.webp)

1. Die Seite beginnt mit den letzten 90 Tagen. Hier änderst du das oder grenzt nach Farbe, Bedenkzeit
   oder [Sammlung](collections.md) ein; alle Zahlen richten sich danach.
2. Vergleicht mit der gleich langen Zeit davor.
3. [Die fünf Zahlen](#five-numbers-and-their-chart).

## Fünf Zahlen und ihr Diagramm { #five-numbers-and-their-chart }

Klick auf eine Zahl, um ihren Verlauf zu sehen. **Eingestellte Figuren pro Partie** zählt auch Fehler mit,
nicht nur grobe Patzer. **Gewinnstellungen verwertet** nimmt die Partien, in denen du
irgendwann mindestens 75 % Gewinnchance hattest, und sagt, wie viele davon du gewonnen hast.

## Woher die groben Patzer kommen { #where-the-blunders-come-from }

![Sechs Karten: grobe Patzer nach Art, Phase, Restzeit, gezogener Figur, Bedenkzeit und Tageszeit](../assets/shots/stats-blunders.webp)

Grobe Patzer sind auf 100 Züge gerechnet. So steht die Dame nicht nur deshalb schlecht da, weil du sie oft
ziehst, und Bullet nicht nur deshalb gut, weil die Partien kurz sind. Die Arten ergeben zusammen deinen
Schnitt, den Strich durch die Balken bei Phase, Restzeit und Figur. Rot ist eine Zeile, die deutlich
schlechter ist; hinter blassen Zeilen stehen zu wenige Züge für eine klare Aussage. Die Tageszeiten sind in
UTC angegeben.

## Die groben Patzer hinter einer Zeile öffnen { #open-the-blunders-behind-a-row }

Klick auf eine Zeile der ersten vier Karten, und du gehst genau diese groben Patzer auf einem Brett durch.
**Partie öffnen** (`Enter`) bringt dich zum Zug in der Partie, und dort führen `[` und `]` zum vorigen und
nächsten groben Patzer der Liste. Eine Zeile unter **Nach Bedenkzeit** öffnet deine
[Partien](games.md) mit dieser Bedenkzeit.

## Welche Art Patzer? { #what-kind-of-blunder }

| Art | Was dazu zählt |
|---|---|
| **Figur eingestellt** | eine Figur ist sofort weg, oder du hast ein Matt in eins zugelassen |
| **In eine Taktik gelaufen** | du verlierst die Figur ein paar Züge später, oder du hast ein längeres erzwungenes Matt zugelassen |
| **Chance verpasst** | du hättest eine Figur gewinnen oder Matt erzwingen können, oder du hast einen klaren Vorteil hergegeben |
| **Positionell** | nichts davon: Die Stellung ist einfach schlechter geworden |

Hat ein Zug eine Figur gekostet und zugleich einen Gewinn verpasst, zählt der Verlust. Ein verlorener Bauer
oder eine verlorene Qualität gilt nicht als eingestellte Figur und landet meist unter **Positionell**. Die
Art wird aus den gespeicherten Engine-Varianten gelesen und kann falsch sein, wenn eine Variante zu früh
endet. Zu manchen Zügen, etwa dem letzten einer Partie, gibt es gar keine; dann ergeben die Arten zusammen
weniger als deinen Schnitt.

## Als CSV exportieren { #export-as-csv }

**CSV exportieren** lädt die Zahlen der Seite herunter, mit den Filtern, die du gesetzt hast.
