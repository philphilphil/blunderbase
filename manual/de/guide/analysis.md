# Analyse

## Warum zwei Engines? { #why-are-there-two-engines }

**Stockfish** rechnet und nennt dir den besten Zug. **Maia** rechnet nicht: Sie sagt, was Spieler einer
bestimmten Wertung hier ziehen würden, und wie oft. Im Vergleich siehst du, welche Fehler naheliegend
waren.

Stockfish ist meist schon eingerichtet. Maia ist aus, bis du sie
[einschaltest und herunterlädst](../operate/engines.md#maia).

## Welche Analyse bekommt eine Partie? { #which-pass-does-a-game-get }

Jede importierte Partie analysiert die Engine mit der
[Rolle Analyse](../operate/engines.md#the-two-roles), so tief, wie es unter
[Einstellungen › Analyse](settings.md#how-much-work-does-a-pass-do) steht. Willst du mehr, öffne die
Partie und drück [**Partie analysieren …**](game.md#ask-for-a-deeper-look).

Eine Analyse, die du angefordert hast, zählt mehr als die vom Import, egal welche neuer ist; von zwei
angeforderten zählt die neuere. Ging sie nur über einen Teil der Züge, behalten die anderen ihre alte
Bewertung, und deine Statistiken ändern sich nicht.

## Was hat ein Zug gekostet? { #what-did-a-move-cost }

Blunderbase vergleicht deine Gewinnchance vor und nach dem Zug, in Prozentpunkten:

| Verlust | Markierung |
|---|---|
| ab 5 | `?!` Ungenauigkeit |
| ab 10 | `?` Fehler |
| ab 15 | `??` grober Patzer |

Ändern kannst du das unter [Einstellungen › Analyse](settings.md#how-much-work-does-a-pass-do). Woran
deine Fehler lagen, schlüsseln die [Statistiken](stats.md#what-kind-of-blunder) auf.

## Was ist noch zu analysieren? { #what-is-left-to-analyse }

![Die Seite Analyse mit ihren Karten](../assets/shots/analysis.webp)

1. **Abdeckung** zeigt, wie viele deiner Partien schon analysiert sind.
2. **Nachtragen** analysiert die Partien, die noch fehlen. Sobald ein
   paar Durchläufe fertig sind, schätzt die Karte, wie lange das dauert.
3. **Fehlende Stufen nachtragen** legt Maia Partien noch einmal vor, denen eine Wertung aus
   [Einstellungen › Analyse](settings.md#what-is-maia-asked) fehlt. Das geht schnell und lässt die
   Bewertungen, wie sie sind. Die Karte ist nur da, solange Maia eingeschaltet ist.
4. **Warteschlange leeren** verwirft alles, was noch wartet, auch was du selbst angefordert hast. Schon
   Analysiertes geht nicht verloren.
5. **Alle erneut versuchen** startet fehlgeschlagene Durchläufe noch einmal.
