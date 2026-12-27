# Notizen

## Woran hängt eine Notiz? { #what-does-a-note-stick-to }

An einer Stellung, nicht an einer Zugnummer. Schreib sie mit `N` auf dem Partie-Bildschirm,
und sie erscheint in jeder deiner Partien, die diese Stellung erreicht, egal in welcher
Zugfolge. Eine Notiz kann Schlagwörter tragen. Auch eine Notiz, die du in einer Musterpartie
oder einer Referenzvariante schreibst, gehört dir und bleibt erhalten.

Eine Notiz besteht aus Text, einem [Symbol](game.md#symbols) am Zug,
[Pfeilen](game.md#arrows-and-circles) auf dem Brett oder allem zusammen. Text und Pfeile kommen
mit der Stellung wieder. Ein Symbol bewertet einen Zug in einer Partie und bleibt dort.

Oder an einer ganzen Partie, ohne Stellung: über die Zeile *Partie* ganz oben im Reiter
**Notizen** des Partie-Bildschirms (`⇧N`) oder über **Diese Partie** in einer
Fernschachpartie.
Solche Notizen erscheinen nur bei dieser einen Partie – siehe
[Eine Partie analysieren](game.md#write-a-note).

Wo immer eine Notiz geschrieben wird – Partie-Bildschirm, Explorer, Brett,
Fernschachpartie, Notizseite –, speichert **Enter** sie, und **Shift+Enter** beginnt eine
neue Zeile. Ein Feld, das beim Wegklicken speichert, tut das weiterhin.

## Wo tauchen sie auf? { #where-do-they-show-up }

Unter dem Brett jeder Partie, die die Stellung erreicht, im Explorer unter **Deine Notizen
zu dieser Stellung** und auf dem [Brett](board.md). Die Zugspalte markiert Züge, zu deren Stellung
eine Notiz existiert. Eine Partie, über die du schon einmal nachgedacht hast, sagt es dir
also. Zeigst du auf einen markierten Zug, liest du die Notiz; ein Zug ohne Notiz zeigt
keinen Tooltip.

## Die Notizseite { #the-notes-page }

**Notizen** sammelt alles, was du und dein Assistent geschrieben habt, die neueste zuerst,
gegliedert durch eine Linie je Zeitabschnitt (*Früher in diesem Monat*, *August 2026*).

Die Zeile über der Liste beginnt mit dem Umschalter für die Ansicht. **Liste** zeigt jede
Notiz in voller Länge, zwei nebeneinander; **Tafel** ein Raster aus Stellungen mit
gekürztem Text; **Tabelle** eine Zeile pro Notiz mit den Tags, die hineinpassen, und ihrer Herkunft: Zug,
Gegner samt Wertung, Ergebnis und, wo Platz ist, wann die Partie gespielt wurde. In einem
schmalen Fenster belegt jede Notiz zwei Zeilen. Die gewählte Ansicht merkt sich die Seite.

Danach folgen die Filter, jeder ein Knopf, der ein kleines Feld aufklappt: **Tags**,
**Symbole** (Notizen, die alle gewählten Zeichen tragen),
**Betrifft** (woran die Notiz hängt), **Gegner** und **Ergebnis** der Partie, zu der sie
entstand, **Partie**, **Geschrieben** (wann) und **Geschrieben von** (du in der App, dein
Assistent über MCP oder das Brett). Ein gesetzter Filter wird blau und nennt seinen
Wert, etwa *Tags: Endspiel*; sein **×** hebt ihn auf, **zurücksetzen** hebt alle auf. Das
Suchfeld **Notizen filtern…** am Ende der Zeile durchsucht den Text der Notizen selbst.

Auf einer Notiz sagen die kleinen grauen Wörter oben (*Partie*, *lose*, *über MCP*,
*vor 28 T.*) nur, was sie ist. Die Tags unter dem Text (*#Endspiel*) sind dagegen Knöpfe:
Ein Klick zeigt nur noch Notizen mit diesem Tag. Der Stift schreibt die Notiz um, der
Papierkorb löscht sie nach einer Rückfrage. Unten öffnet **Geschrieben bei …** die Partie
bei diesem Zug und **In 3 deiner Partien** die Stellung im Explorer. In der Tabelle
klappt ein Klick auf eine Zeile die ganze Notiz an Ort und Stelle auf; ein Klick auf den
Namen des Gegners zeigt nur noch Notizen zu Partien gegen ihn. Stift und Papierkorb stehen
am Ende jeder Zeile; der Pfeil daneben öffnet, wo die Notiz geschrieben wurde.

In der Desktop-App bietet ein Rechtsklick dasselbe als Menü an. Auf einer Notiz: **Diese
Notiz neu schreiben**, **Diese Notiz vergessen** (mit derselben Rückfrage wie der
Papierkorb) und die beiden Verweise von ihrem unteren Rand. Auf einer Zeile der Tabelle:
**Notiz öffnen** an Ort und Stelle, **Diese Notiz neu schreiben**, **Diese Notiz
vergessen**, **Öffnen, wo diese Notiz geschrieben wurde** und
**Nur Notizen zu Partien gegen … zeigen** mit dem Namen des Gegners. Über markiertem Text und in einer Notiz, die du
gerade umschreibst, behält der Rechtsklick sein gewohntes **Kopieren** und **Einsetzen**.

## Eine Notiz teilen { #share-a-note }

Ist **Notizen teilen** unter [Funktionen](settings.md#features) eingeschaltet, hat eine
Notiz neben dem Stift ein Link-Symbol: **Link zu dieser Notiz kopieren**. Danach meldet das
Symbol **Link kopiert**, und du fügst den Link ein, wo du ihn haben willst. In der Tabelle
klappst du die Notiz vorher auf. Eine Notiz auf dem Partie-Bildschirm hat dasselbe Symbol,
siehe [Eine Partie analysieren](game.md#write-a-note). Im Explorer, auf dem Brett und in
Fernschachpartien gibt es keines, in der Desktop-App auch nicht.

Der Link öffnet die Notiz dort, wo du ihn kopiert hast: auf der Notizseite kopiert die
Notizseite mit dieser Notiz, in einer Partie kopiert diese Partie beim Zug oder bei der
Variante der Notiz. Zum Öffnen braucht man dein Passwort, wie für den Rest von
Blunderbase.

### Linkvorschau { #link-previews }

Schaltest du zusätzlich **Linkvorschau** ein, kopiert dasselbe Symbol einen anderen Link.
Chat-Apps zeigen ihn als Karte mit dem Brett, dem Zug und dem Anfang der Notiz; eine Notiz
zur ganzen Partie hat kein Brett. Öffnest du den Link angemeldet, landest du wie bisher bei
der Notiz oder der Partie. Alle anderen bekommen eine kleine Seite zum Lesen mit dieser
Notiz, ihrem Zug und ihrer Stellung. Sie nennt keine Spielernamen und führt nirgendwo
weiter.

Dabei gilt:

- Wer den Link hat, kann die Notiz lesen, und zwar in ihrem jetzigen Stand, spätere
  Änderungen eingeschlossen.
- Einen einzelnen Link kannst du nicht zurückziehen, außer du löschst die Notiz. Schaltest
  du **Linkvorschau** aus, gilt das für alle.
- Eine Chat-App behält eine Karte, die sie schon geholt hat, unter Umständen auch danach.
- Die Vorschau funktioniert nur, wenn dein Server aus dem Internet erreichbar ist. Bei
  einer Installation hinter einem Proxy setzt du
  [`BLUNDERBASE_PUBLIC_URL`](../operate/deploy.md#settings-worth-knowing):
  Kopierte Links beginnen dann mit dieser Adresse, auch wenn du sie im Heimnetz kopierst.

## Notizen exportieren { #export-notes }

**Exportieren** oben rechts gibt alles aus, was die aktuellen Filter zeigen. Wähle
**Markdown** für eine Datei zum Lesen oder **PGN** für eine Datei, die ein Schachprogramm
öffnet; darin werden Notizen zu Kommentaren und gespeicherte Varianten zu Varianten.
Symbole und Pfeile stehen in beiden. Im PGN sind sie so geschrieben, wie andere
Schachprogramme sie lesen; nur deine eigenen Symbole stehen ausgeschrieben im Kommentar.
Solange keine Notiz passt, ist der Knopf ausgegraut.
