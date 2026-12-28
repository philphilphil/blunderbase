# Erste Schritte

## Zum ersten Mal anmelden { #sign-in-for-the-first-time }

Eine frische Installation fragt zuerst nach einem Passwort. Es gibt genau einen Besitzer und
ein Passwort. Danach verlangt die Anmeldeseite nur noch dieses Passwort, und die Sitzung
bleibt im Browser erhalten, bis du dich abmeldest. Läuft noch nichts, fang bei
[Install](../operate/install.md) an.

## Dich zurechtfinden { #find-your-way-around }

Die Leiste am linken Rand ist die App selbst. Ganz oben stehen der Name – in der
öffentlichen Demo dazu ein Hinweis **Demo**, der zu blunderbase.org führt – und **Alles
durchsuchen**. Das öffnet die Befehlspalette, genau wie `⌘K` von überall. Darunter folgen die
Seiten und unter Sammlungen die Sammlungen, die du [angeheftet](collections.md) hast. Die eine Zeile mit der
hellgrauen Hinterlegung und blauer Schrift zeigt, wo du bist. Liegt die Seite in einem
Eintrag, etwa **Importieren** unter Bibliothek, bleibt der Eintrag darüber schlicht. Zeigst
du mit der Maus auf eine Zeile, wird nur ihre Schrift heller. `⌘1` bis `⌘6` öffnen die
ersten Seiten, und der Tooltip einer Zeile nennt ihre Taste. Der Knopf am Ende der Zeile
mit dem Namen klappt die Leiste zu Symbolen ein; eingeklappt wird das Logo unter der Maus
zu dem Knopf, der sie wieder aufklappt.

In der Desktop-App auf dem Mac hat das Fenster keine eigene Titelleiste. Seine drei Knöpfe
sitzen oben links in der Leiste, deshalb zeigt die Zeile mit dem Namen dort nur das Logo,
und in der eingeklappten Leiste rückt das Logo unter sie. Gezogen wird das Fenster an der
Leiste oben im Fenster und an der obersten Zeile der linken Leiste; ein Doppelklick auf
eine der beiden zoomt es.

Der letzte Eintrag der Liste ist **Einstellungen**: Er öffnet die
[Einstellungsseiten](settings.md) und listet sie unter sich auf, darunter eine
Seite für die Engines und die Maschinen, auf denen sie laufen. Ist das Fenster niedriger als Full HD, rollt die Liste, solange
sie offen sind. Unten in der Leiste stehen deine eingeschalteten Engines, eine pro Zeile,
jede mit einem grünen Punkt – orange, wenn ihr Programm oder Modell nicht mehr unter ihrem
Pfad liegt. Ausgeschaltete Engines fehlen hier; sind alle ausgeschaltet,
steht dort in einer grauen Zeile **Keine Engine eingeschaltet**. Jede dieser Zeilen führt
zu **Einstellungen › Engines**. Ist [Fernschach](correspondence.md) eingeschaltet und läuft
eine Suche, zeigt eine Zeile **Fernschach** darunter die belegten Plätze (`1/2`), und
fährst du darüber, steht dort der Rest. Rechts daneben, in der unteren Ecke, sitzen das `?`, das
das Hilfemenü nach oben öffnet, und der Verbindungspunkt: grün, solange die App live ist,
orange beim Verbinden, rot ohne Verbindung.

Die Leiste oben gehört der Seite. Sie zeigt den Titel der Seite, davor die übergeordneten
Orte als Links (`Bibliothek › Importieren`). Rechts folgen die Knöpfe der Seite, dann
ein Uhrsymbol für deine neueste Partie, dann die
Analyse-Warteschlange (`Leerlauf 0/0`, oder ein Kreisel und ein Balken, solange sie
arbeitet, mit **Pause** und **Leeren** daneben, solange es etwas anzuhalten oder zu leeren
gibt) und zuletzt der Schalter **Engine ausblenden**
([Die Engine ausblenden](settings.md#hide-the-engine)).

Die neueste Partie ist die, die du zuletzt gespielt hast – von jeder Seite aus bist du nach
einer Partie also einen Klick von ihrer Analyse entfernt. Es zählt, wann gespielt wurde,
nicht wann importiert: Holst du alte Partien nach, bleibt der Knopf bei der letzten. Zeigst
du mit der Maus darauf, siehst du Gegner und wie lange die Partie her ist. Ein blauer Punkt
daran heißt, dass dieser Browser die Partie noch nicht geöffnet hat.

Auf dem Handy liegt die linke Leiste hinter dem ☰ und schiebt sich mit demselben Inhalt
herein. Eine Seite, die du aus einer Liste geöffnet hast, etwa eine Partie, zeigt statt
des ☰ ein `‹ Partien`, das dich zurückbringt. Die Knöpfe der Seite stehen dort in einer
eigenen Zeile unter der Leiste.

## Als App installieren { #install-it-as-an-app }

Du kannst Blunderbase auf den Startbildschirm oder ins Dock legen. Es öffnet sich dann in
einem eigenen Fenster ohne die Leisten des Browsers. Es bleibt dieselbe App auf demselben
Server und braucht deshalb weiterhin die Verbindung dorthin.

- **iPhone und iPad** (Safari): **Teilen › Zum Home-Bildschirm**.
- **Android** (Chrome): **⋮ › Zum Startbildschirm hinzufügen › Installieren**.
- **Computer** (Chrome oder Edge): das Installieren-Symbol am rechten Ende der Adressleiste.

Chrome und Edge bieten das nur über HTTPS an oder auf dem Rechner, auf dem Blunderbase läuft
([Hinter einem Reverse Proxy betreiben](../operate/deploy.md)). Auf iPhone und iPad übernimmt
die installierte App die Anmeldung aus Safari nicht, dort meldest du dich also noch einmal
an. Eine App, die ihren eigenen Server mitbringt, ist die
[Desktop-App](../operate/install.md#the-desktop-application).

## Engines einrichten { #register-your-engines }

Beim ersten Start sucht Blunderbase auf diesem Rechner nach Stockfish und trägt es, wenn es
eines findet, selbst als Analyse-Engine ein. Im Docker-Image ist Stockfish immer dabei; auf
einem Desktop wird es gefunden, sobald es installiert ist. Ein Blick auf **Einstellungen ›
Engines** genügt: Steht dort eine Zeile `stockfish`, läuft die Analyse schon.

Von Hand trägst du dort Maia ein, wenn du wissen willst, was ein Mensch gezogen hätte, eine
andere Engine, oder Stockfish selbst, falls keines gefunden wurde. Die erste Engine jeder
Art übernimmt ihre Aufgabe von allein; solange die Analyse keine hat, wird nichts analysiert.
Woher die Programme kommen, steht unter [Engines](../operate/engines.md).

## Partien importieren { #import-games }

Öffne **Bibliothek › Importieren**, gib deinen Benutzernamen bei Lichess, Chess.com oder
FICS ein und drücke **Verbinden**. Oder zieh eine PGN-Datei irgendwo ins Fenster. Beides ist
in [Bibliothek](library.md#import) beschrieben.

## Was automatisch passiert { #what-happens-automatically }

Jede neue Partie landet in der Warteschlange für eine Analyse mit Stockfish. Die
Bewertungen füllen sich also nach einer Synchronisierung von selbst. Die
[Übersicht](dashboard.md) zeigt, was wartet und was gerade läuft.

## Einschalten, was du sonst brauchst { #switch-on-what-else-you-need }

Eine neue Installation zeigt, was alle benutzen, und lässt drei Teile aus:
[Fernschach](correspondence.md), den [KI-Assistenten](coach.md), der seine Felder auf
das [Brett](board.md) bringt – das Analysebrett selbst ist immer da –, und das
[Repertoire](repertoire.md), einen Ort für die Eröffnungen, die du spielen willst. Jeder ist ein Schalter unter **Einstellungen › Allgemein › Funktionen**, mit
einem Satz dazu, was er dir bringt; siehe [Funktionen](settings.md#features). Sie wirken
sofort, und wer einen wieder ausschaltet, verliert nichts.

## Wo du Hilfe findest { #where-to-find-help }

Beim ersten Öffnen läuft eine Tour in fünf Schritten; **Tour erneut anzeigen** im
Hilfemenü, dem `?` am Fuß der Leiste, startet sie noch einmal. **Handbuch zu dieser
Seite** im selben Menü öffnet dieses Handbuch beim Kapitel zum aktuellen Bildschirm. Die
Taste `?` oder **Tastenkürzel** im Hilfemenü zeigt, welche Tasten dort gelten. Ganz unten im Menü
stehen die Version, ein Link zu dem, was sich darin geändert hat, und der Quelltext auf
GitHub.
