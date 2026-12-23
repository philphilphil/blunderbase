# Analyse

## Warum zwei Engines? { #why-are-there-two-engines }

|  | Stockfish | Maia |
|---|---|---|
| fragt | was der beste Zug ist | was ein Mensch auf den gewählten Spielstärken ziehen würde |
| rechnet | beim Import das Knotenbudget, das du festlegst (voreingestellt 500k); bei einer Analyse, die du anforderst, die Sekunden, die Tiefe oder die Knoten, die du wählst | ein Blick, keine Suche |
| liefert | so viele Varianten, wie der Durchlauf behält (voreingestellt 2, höchstens 5) | fünf Züge je Spielstärke, jeder mit Wahrscheinlichkeit |
| Varianten? | ja | nie |

Jede Zahl in dieser Tabelle ist eine Einstellung, unter
[Einstellungen › Analyse](settings.md#analysis): Budget und Variantenzahl bei
**Engine-Durchläufe**, die Spielstärken bei **Maia**. **Analyse** selbst, in der linken
Leiste, zeigt nur den Stand: was über die Bibliothek gelaufen ist und was noch fehlt.

## Welche Analyse bekommt eine Partie? { #which-pass-does-a-game-get }

Jede Partie, die ankommt, bekommt die Importanalyse: die Engine mit der Rolle **Analyse**,
Knotenbudget und Variantenzahl aus **Einstellungen › Analyse**, in der Reihenfolge der
Warteschlange. Ausgewählte Zeilen unter **Partien** bekommen dasselbe über **Analyse
einreihen**.

Reicht dir das nicht, öffne die Partie und drück **Analysieren …** (oder `A`). Du wählst die
Engine, die Zahl der Varianten, wann jeder Zug endet – nach so vielen Sekunden, bei einer
Tiefe oder nach so vielen Knoten – und ob ein Zug, alles ab einem Zug oder die ganze Partie
angesehen wird; den Dialog beschreibt [Eine Partie analysieren](game.md#ask-for-a-deeper-look).
Was du anforderst, zieht an jeder Importanalyse vorbei, die noch wartet.

Woraus eine Partie gelesen wird:

- Eine angeforderte Analyse schlägt die Importanalyse, egal welche später fertig wurde.
  Zwischen zwei Analysen derselben Art gewinnt die neuere.
- Eine Analyse über die ganze Partie gilt für die ganze Partie, Statistiken
  eingeschlossen. Eine Analyse über einen Teil gilt nur für diese Züge; den Rest liefert
  die Analyse darunter.
- Die Markierung in der Leiste über der Partie sagt, was gelaufen ist: `d24 · 2 Varianten`,
  `10s · 2 Varianten`, `500k · 2 Varianten`. Eine angeforderte Analyse ist farbig, die
  Importanalyse schlicht. Die Zeile der Partie unter **Partien** sagt nur
  **Analysiert** – farbig, sobald eine angeforderte Analyse darunter ist.

Eine Grenze in Sekunden hängt vom Rechner ab: Zehn Sekunden auf einem schnellen Server und
zehn Sekunden in einem Browser-Tab sind nicht dieselbe Suche. Tiefe und Knoten bedeuten
überall dasselbe.

## Was hat ein Zug gekostet? { #what-did-a-move-cost }

Gewinnprozent vor dem Zug minus Gewinnprozent danach. Die voreingestellten Schwellen:

| Verlust | Markierung |
|---|---|
| 5 | `?!` Ungenauigkeit |
| 10 | `?` Fehler |
| 15 | `??` grober Patzer |

Die Schwellen stellst du unter **Einstellungen › Analyse › Zugklassifizierung** ein, siehe
[Wie viel rechnet ein Durchlauf?](settings.md#how-much-work-does-a-pass-do)

Die Statistiken sortieren deine Fehler und groben Patzer außerdem danach, was schiefgegangen
ist, siehe [Welche Art Patzer?](stats.md#what-kind-of-blunder)

## Was ist noch zu analysieren? { #what-is-left-to-analyse }

**Analyse** zeigt, wie viel der Bibliothek eine Engine schon gesehen hat und was
der Rest kosten würde. Darunter folgen drei Karten; jede endet in einer Zeile mit der Zahl
der Partien, die sie einreihen würde, der geschätzten Zeit und rechts ihrer Schaltfläche.
Gibt es nichts zu tun, ist die Schaltfläche ausgegraut und nennt beim Darüberfahren den
Grund. **Nachtragen** reiht die Importanalyse für jede Partie ein, die noch keine Analyse
hat; Partien, die schon eine haben, werden übersprungen. Bei einer großen Bibliothek auf
einem langsamen Server dauert das lange – dafür steht die Schätzung neben der Schaltfläche.
**Fehlende Stufen nachtragen** tut dasselbe für Maia. Antwortet Maia dabei nicht, wird es
einmal wiederholt und landet dann unter **Fehlgeschlagene Durchläufe**; die Stufen gelten
weiter als fehlend, und das nächste Nachtragen fragt sie erneut an. **Warteschlange
leeren** leert sie, und **Fehlgeschlagene Durchläufe** listet auf, was du mit **Alle erneut
versuchen** wiederholen kannst; eine Wiederholung läuft mit derselben Engine, Grenze,
Zugauswahl und Variantenzahl wie der fehlgeschlagene Versuch.

**Maia-Stufen** listet jede gefragte Stufe in einer eigenen Zeile auf, mit der Zahl der
Partien, die sie tragen. Stufen, die die Bibliothek noch aus einer älteren Einstellung hat,
fasst eine Zeile darunter zusammen; ein Druck darauf zeigt sie einzeln. Ein *Nachtrag*
ergänzt fehlende Spielstärken bei einer Partie, die schon eine Bewertung hat; welche
Stufen gefragt werden, stellst du unter
[Einstellungen › Analyse](settings.md#what-is-maia-asked) ein.
