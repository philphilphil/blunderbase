# Erste Schritte

Läuft noch nichts? Dann fang mit [Installieren](../operate/install.md) an.

## Zum ersten Mal anmelden { #sign-in-for-the-first-time }

Leg das Passwort gleich nach dem Installieren fest: Wer eine neue Installation als Erster öffnet, bestimmt
es. Benutzernamen gibt es nicht, nur dieses eine Passwort. Hast du es vergessen, setzt du auf der
Kommandozeile [ein neues](../operate/cli.md#set-password). Die Desktop-App braucht kein Passwort.

## Dich zurechtfinden { #find-your-way-around }

![Die Seitenleiste mit allen Seiten, von der Übersicht bis zu den Einstellungen](../assets/shots/rail.webp){ width=240 }

1. `Strg+K` (`⌘K` unter macOS) sucht Partien, Gegner, Eröffnungen und Notizen.
2. [Filter](games.md#save-a-filter), die du gespeichert hast.
3. [Sammlungen](collections.md), darunter die, die du in die Seitenleiste gelegt hast.
4. [Einstellungen](settings.md). Manche Seiten sind erst da, wenn du
   [sie einschaltest](#switch-on-what-else-you-need).
5. [Hilfe](#where-to-find-help).

Auf dem Handy liegen die wichtigsten Seiten in einer Leiste am unteren Rand, die übrigen unter **Mehr**. Wo
ein Brett zu sehen ist, stehen dort stattdessen seine Schaltflächen und die Pfeile für die Züge; zurück geht
es mit dem Pfeil oben links. Partien importieren und exportieren kannst du über das Menü ⋯ oben rechts.

Oben auf jeder Seite öffnet die Uhr die Partie, die du zuletzt gespielt hast. Daneben siehst du, wie viele
Analysen noch warten, und kannst sie anhalten oder verwerfen.

## Als App installieren { #install-it-as-an-app }

Blunderbase kann sich wie jede andere App in einem eigenen Fenster öffnen. Die Verbindung zu deinem Server
braucht es weiterhin.

- **iPhone und iPad** (Safari): **Teilen › Zum Home-Bildschirm**. Dort meldest du dich noch einmal an.
- **Android** (Chrome): **⋮ › Zum Startbildschirm hinzufügen › Installieren**.
- **Computer** (Chrome oder Edge): das Installieren-Symbol in der Adressleiste.

Chrome und Edge bieten das nur über [HTTPS](../operate/deploy.md) an oder auf dem Rechner, auf dem
Blunderbase läuft. Etwas anderes ist die
[Desktop-Anwendung](../operate/install.md#the-desktop-application): Sie bringt ihren eigenen Server mit.

## Engines einrichten { #register-your-engines }

1. Öffne **Einstellungen › Engines**. Steht dort `stockfish`, bist du startklar. Mit Docker ist es von Anfang
   an da.
2. Wenn nicht, installiere Stockfish und starte Blunderbase neu, oder
   [füg selbst eine Engine hinzu](../operate/engines.md#adding-an-engine). Ohne Engine wird nichts analysiert.
3. Willst du sehen, was ein Mensch ziehen würde, richte auch [Maia](../operate/engines.md#maia) ein.

## Partien importieren { #import-games }

1. Öffne **Bibliothek › Importieren**.
2. Gib deinen Benutzernamen bei Lichess, Chess.com oder FICS ein und drück **Verbinden**.
3. Oder zieh eine PGN-Datei irgendwo ins Fenster.

Jede neue Partie wird dann von selbst analysiert; wie weit das ist, zeigt die [Übersicht](dashboard.md). Mehr
dazu unter [Bibliothek](library.md#import).

## Einschalten, was du sonst brauchst { #switch-on-what-else-you-need }

[Fernschach](correspondence.md), der [KI-Assistent](assistant.md) und das [Repertoire](repertoire.md) sind anfangs
aus. Du schaltest sie unter [Einstellungen › Allgemein › Funktionen](settings.md#features) ein. Schaltest du
etwas davon wieder aus, geht nichts verloren.

## Wo du Hilfe findest { #where-to-find-help }

Das `?` unten in der Seitenleiste öffnet das Hilfemenü mit **Handbuch zu dieser Seite**, **Tastenkürzel** und
**Tour erneut anzeigen**.
