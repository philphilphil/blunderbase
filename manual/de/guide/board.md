# Brett

## Was ist das Brett? { #what-is-the-board }

Ein Brett zum Ausprobieren, ganz ohne Partie. Du ziehst für beide Seiten, auf Wunsch rechnet eine Engine mit.
Deine gespeicherten Partien ändern sich dabei nicht.

Es gibt nur ein Brett, und in jedem Browser siehst du dasselbe. Gespeichert wird es nicht: Startet der Server
neu, ist es leer. Was du behalten willst, [speicherst du als Notiz](#save-as-a-note) oder
[kopierst es](#the-moves-panel).

## Eine Stellung aufstellen { #set-up-a-position }

![Das Feld für eine FEN oder ein PGN, mit einem Pfeil auf die Schaltfläche, die es öffnet](../assets/shots/board-setup.webp){ width=421 }

**Aufstellen …** nimmt eine FEN oder ein PGN. Aus einem PGN kommen Hauptvariante und Nebenvarianten aufs Brett,
die Kommentare nicht. **Zurücksetzen** räumt das Brett ab.

## Als Notiz speichern { #save-as-a-note }

**Als Notiz speichern …** schreibt eine [Notiz](notes.md) zur Stellung. Du siehst sie dann in jeder Partie, die
diese Stellung erreicht. Deine Züge stehen schon im Textfeld. Liegt eine deiner Partien auf dem Brett, werden
sie stattdessen bei der Partie gespeichert.

## Das Feld „Züge“ { #the-moves-panel }

Mit `←` und `→` gehst du durch deine Züge. Gehst du zurück und spielst etwas anderes, wird daraus eine
Nebenvariante unter dem Zug, den sie ersetzt. Ein Klick auf einen Zug bringt dich dorthin. Um eine Variante zu
entfernen, klick mit der rechten Maustaste auf einen ihrer Züge; auf dem Handy hältst du ihn gedrückt.

**PGN kopieren** (`C`), das Symbol oben, kopiert alles samt Nebenvarianten.

## Die Engine { #the-engine }

Du schaltest sie mit `E` ein. Sie funktioniert wie die
[Live-Engine in einer Partie](game.md#run-the-live-engine) und nutzt dieselben Engines, eingerichtet unter
[Einstellungen › Engines](../operate/engines.md#adding-an-engine). Die `Leertaste` spielt ihren besten Zug, und
ein Klick auf einen Zug in einer ihrer Varianten spielt die Variante bis dorthin.

## Was du hier schon weißt { #what-you-know-here }

Alles, was du zu dieser Stellung schon hast, egal über welche Zugfolge: deine Notizen, deine Partien mit
Ergebnis und nächstem Zug und deine vorbereiteten Züge, wenn das [Repertoire](repertoire.md) eingeschaltet ist.

## Mit dem KI-Assistenten { #with-the-ai-assistant }

Hast du [deinen Assistenten verbunden](coach.md), teilt ihr euch dieses Brett. Er sieht, was du spielst, und
kann selbst eine Partie oder Stellung auflegen, ziehen und Pfeile zeichnen. Solange er das tut, steht dort
**läuft**.

Was er dir schreibt, erscheint unter **Trainer**. Das ist immer dein eigener Assistent, Blunderbase selbst
schreibt dort nichts. Legt er eine deiner Partien auf, kannst du sie unter **Partie nachspielen** durchgehen,
ohne das Brett zu verändern.
