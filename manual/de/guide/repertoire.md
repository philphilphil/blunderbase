# Repertoire

Der [Explorer](explorer.md) zeigt, was du gespielt hast. Im Repertoire hältst du fest, was du spielen
willst, und zu jedem Zug, warum. Am Anfang ist es aus: Schalte es unter
[Einstellungen › Allgemein › Funktionen](settings.md#features) ein.

## Die Farbe wählen { #pick-a-colour }

Du hast ein Repertoire für Weiß und eins für Schwarz. Über dem Brett wechselst du zwischen ihnen.

## Eine Variante aufnehmen { #add-a-line }

Spiel die Züge einfach auf dem Brett. Jeder neue Zug ist sofort gespeichert. War einer ein Versehen,
[lösch ihn wieder](#shape-the-tree). Eine vorbereitete Stellung wird auch bei anderer Zugfolge erkannt; wie
es dort weitergeht, gibst du also nur einmal ein.

## Einen Zug kommentieren { #comment-on-a-move }

Schreib unter dem Brett auf, warum du den Zug spielst. Gespeichert wird, sobald du woandershin klickst. Der
Kommentar gehört nur zum Repertoire. Deine [Notizen](notes.md) zur selben Stellung stehen darunter.

## Den Baum formen { #shape-the-tree }

![Der Kommentar zum Zug 1…c6, darunter die beiden Schaltflächen](../assets/shots/repertoire-comment.webp){ width=608 }

1. Stellt den gewählten Zug an die erste Stelle, wenn du in einer Stellung mehrere kennst.
2. Entfernt ihn mit allem, was danach kommt und über keine andere Zugfolge erreicht wird; rückgängig machen
   lässt sich das nicht.

## Ab hier { #from-here }

![Die vorbereiteten Antworten auf 1.e4, darunter die nicht vorbereiteten](../assets/shots/repertoire-from-here.webp){ width=620 }

1. Springt zur nächsten Stellung, in der es eine Wahl gibt.
2. Grenzt nur die untere Liste ein.

Oben stehen die Züge, die du in der Stellung auf dem Brett vorbereitet hast, und daneben deine Ergebnisse
aus echten Partien. **Noch ohne Antwort** steht bei einem gegnerischen Zug, auf den dir noch ein eigener
fehlt.

Darunter stehen die Züge aus deinen Partien, die im Repertoire fehlen. Unter **Gegen dich gespielt, nicht
vorbereitet** findest du deine Lücken. Ein Klick auf so einen Zug nimmt ihn auf.

## Alle Varianten { #all-lines }

![Das ganze Repertoire für Weiß als Baum](../assets/shots/repertoire-lines.webp){ width=620 }

1. Such nach einem Zug (`Nf3`) oder einem Wort aus einem Kommentar.
2. Zeigt alle Varianten, in denen dir noch ein eigener Zug fehlt.

**Zugumstellung** am Ende einer Variante heißt: Sie geht in einer anderen weiter, die dieselbe Stellung
erreicht. Auch im exportierten PGN hört sie dort auf.

## Exportieren und importieren { #export-and-import }

Beides steckt oben im Menü **PGN** und betrifft die Farbe, die du gerade siehst. **Als PGN exportieren**
speichert eine Datei, die auch andere Schachprogramme öffnen.

**Aus PGN importieren …** ersetzt das Repertoire dieser Farbe samt Kommentaren und lässt sich nicht rückgängig
machen. Exportier vorher das alte, der Dialog bietet es dir an. Die Datei darf mehrere Partien enthalten;
sie werden zu einem Baum zusammengeführt, müssen aber alle in der normalen Grundstellung beginnen.
