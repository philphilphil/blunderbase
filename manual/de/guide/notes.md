# Notizen

## Woran hängt eine Notiz? { #what-does-a-note-stick-to }

An einer Stellung. Schreib in einer Partie mit `N` eine Notiz, und du siehst sie in jeder Partie wieder, die
dieselbe Stellung erreicht, egal über welche Zugfolge. Nur ein [Symbol](game.md#symbols) und eine
[Notiz zur ganzen Partie](game.md#a-note-about-the-whole-game) bleiben bei dieser einen Partie.

Löschst du eine Partie, sind auch die Notizen weg, die du in ihr geschrieben hast, selbst wenn andere Partien
sie anzeigen.

## Wo tauchen sie auf? { #where-do-they-show-up }

In deinen Partien, im [Explorer](explorer.md) und auf dem [Brett](board.md), immer wenn die Stellung
vorkommt. In einer Partie sind die Züge mit Notiz markiert.

## Die Notizseite { #the-notes-page }

![Vier Notizen mit Brett, Tags und Links](../assets/shots/notes.webp)

1. Drei Arten, sie anzuzeigen.
2. Durchsuch die Notizen. Zu sehen sind nur die neuesten 120; an ältere kommst du hier und mit den
   Filtern.
3. Text und Tags ändern.
4. Öffnet die Partie, in der die Notiz entstand.
5. Zeigt die Stellung im [Explorer](explorer.md).

Auch die Notizen deines Assistenten stehen hier. Klick auf ein Tag, um nur Notizen mit diesem Tag zu sehen.

## Eine Notiz teilen { #share-a-note }

Schalte **Notizen teilen** unter [Einstellungen › Allgemein › Funktionen](settings.md#features) ein, dann
bekommen Notizen auf dieser Seite und in einer Partie ein Link-Symbol. Wer den Link öffnen will, braucht dein
Passwort. In der Desktop-App gibt es keine Links.

### Linkvorschau { #link-previews }

Schaltest du zusätzlich **Linkvorschau** ein, kann jeder mit dem Link die Notiz lesen, ohne Passwort.
Chat-Apps zeigen sie mit dem Brett an. Zu sehen sind die Notiz, ihr Zug und die Stellung, aber nicht, wer
gespielt hat, und auch sonst nichts aus deiner Bibliothek.

- Zu sehen ist immer der aktuelle Text, also auch, was du später änderst.
- Einen einzelnen Link kannst du nur zurückziehen, indem du die Notiz löschst. Schaltest du **Linkvorschau**
  aus, sind alle Links gesperrt, bis du sie wieder einschaltest.
- Eine Chat-App behält eine schon geladene Vorschau unter Umständen.
- Dein Server muss aus dem Internet erreichbar sein. Hinter einem Proxy setzt du
  [`BLUNDERBASE_PUBLIC_URL`](../operate/deploy.md#settings-worth-knowing).

## Notizen exportieren { #export-notes }

**Exportieren** speichert alle Notizen, die zu deinen Filtern passen: als **Markdown** zum Lesen oder als
**PGN** für ein anderes Schachprogramm.
