# Live

## Was ist das Live-Brett? { #what-is-the-live-board }

Ein Brett, das die App selbst nicht bewegt. **Live** zeigt, was ein MCP-Client darauf gelegt
hat, damit du und der Assistent, der deine Bibliothek liest, über dieselbe Stellung
sprecht. Solange nichts darauf liegt, ist es leer; läuft eine Sitzung, steht in der
Seitenleiste **läuft**, und ebenso mit grünem Punkt in der Zeile über dem Brett. **Drehen**
dreht es nur für dich.

Das Live-Brett gehört zum **KI-Assistenten**, denn nur ein Assistent kann etwas darauf
legen: Schalte den Assistenten unter **Einstellungen › Funktionen** ein (siehe
[Funktionen](settings.md#features)), dann erscheint **Live** in der Seitenleiste unter
**Notizen**. Ist er aus, wie auf einer neuen Installation, gibt es den Eintrag nicht, und
die Seite schickt dich zu den Funktionen.

Die Titelleiste sagt, ob diese Seite das Brett gerade hört: **live** mit grünem Punkt,
**verbindet** in Orange oder **offline – neuer Versuch** in Rot. **Zurücksetzen** räumt das
Brett ab. Hat dein Assistent mehrere Stellungen aufgelegt, blätterst du mit **Zurück** und
**Weiter** zwischen ihnen.

## Etwas aufs Brett legen { #put-something-on-it }

Bitte deinen Assistenten darum. `show_game` legt eine gespeicherte Partie aufs Brett,
`show_position` eine FEN. Er kann dabei Pfeile zeichnen, Felder einfärben und die Partie
Zug für Zug weiterschalten. Wie du überhaupt einen Client verbindest, steht unter
[Dein KI-Assistent](coach.md).

## Das Feld „Trainer“ { #the-coach-panel }

Das Feld mit der Überschrift **Trainer** zeigt, was dein Assistent mit `annotate` schreibt,
während er es schreibt. Sonst schreibt dort niemand.

## Den Moment festhalten { #save-the-moment }

**Diesen Moment speichern …** legt eine Notiz zur Stellung auf dem Brett an. Die Stellung
wird auf dem Server abgegriffen, zusammen mit der verfolgten Partie und einer eventuellen
Abweichung davon. Die Notiz hängt also an dem, was wirklich auf dem Brett lag, nicht an dem,
was dieser Tab zuletzt empfangen hat. Schreib auf, was du behalten willst, und drücke
**Notiz speichern**. Danach ist es eine gewöhnliche Notiz, siehe [Notizen](notes.md).

## Das Feld „Sitzung“ { #the-session-panel }

**Sitzung** nennt die verfolgte Partie oder die freie Stellung, ihre Quelle, Halbzug und
Zugrecht, den letzten Zug, wie viele Pfeile und Felder gezeichnet sind und ob das Brett die
Partie verlassen hat, mit der es begonnen hat.
