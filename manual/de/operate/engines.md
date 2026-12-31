# Engines

Zum Analysieren braucht Blunderbase eine Engine. **Stockfish** ist im Docker-Image dabei, jede andere
UCI-Engine geht auch. **Maia**, das menschliche Züge vorhersagt, ist
[einen Klick entfernt](#maia).

## Stockfish beim ersten Start { #stockfish-on-first-start }

Eine neue Installation sucht beim Start nach Stockfish und richtet es selbst ein: erst im `PATH`, dann unter
`/usr/games/stockfish`, `/opt/homebrew/bin/stockfish` und `/usr/local/bin/stockfish`. In Docker klappt
das immer.

Die Desktop-App bringt keins mit. Installier Stockfish, etwa mit Homebrew, und starte die App neu, oder
[füg es selbst hinzu](#adding-an-engine). Eine Engine, die du entfernst, kommt nicht von allein zurück.

## Die Engines-Seite { #the-engines-page }

![Die Engines-Seite: oben die beiden Rollen, darunter die Maschinen und die Einstellungen von einer](../assets/shots/engines.webp)

1. [Welche Engine was macht](#the-two-roles).
2. Jede [Maschine](runners.md) mit ihren Engines. Klick eine an, um sie rechts einzustellen.
3. Eine Engine [auf einem anderen Rechner](runners.md#remote-runners) dazunehmen.

Das stellst du an einer Engine ein:

- **Name** ist, wie die Engine in der App heißt. Die ID darunter bleibt immer gleich; nach ihr richten
  sich die Kommandozeile und die `runner.yaml`.
- **Threads** und **Hash** sind, was ein Prozess der Engine braucht, Hash in MB. Wie viele Prozesse
  gleichzeitig laufen, stellst du [an der Maschine](runners.md#how-much-at-once) ein.
- **Aktiviert** schaltet die Engine aus, ohne sie zu entfernen.

Kann eine Engine nicht laufen, steht der Grund in ihrem Bereich.

## Eine Engine hinzufügen { #adding-an-engine }

Drück oben auf der Seite **Engine hinzufügen**.

| Feld | Was hineingehört |
|---|---|
| Pfad | Eine Datei, ein Befehl mit Argumenten oder ein Name im `PATH`. Bei Docker ein Pfad im Container |
| Name | Ein Name, den es noch nicht gibt. Er wird auch zur ID |
| Art | **Normale Engine** oder, solange [Maia](#maia) eingeschaltet ist, **Menschliche Züge (Maia)** |

Die Engine läuft auf der Maschine, auf der Blunderbase läuft. Ist die passende Rolle noch frei, bekommt
sie sie. Engines auf anderen Rechnern kommen über einen [externen Runner](runners.md#remote-runners)
dazu.

## Die zwei Rollen { #the-two-roles }

| Rolle | Was sie macht |
|---|---|
| Analyse | Geht jede importierte Partie durch und wird überall vorgeschlagen, wo du eine Engine wählst |
| Menschliche Züge | [Maia](#maia): sagt, was ein Spieler deiner Stärke gezogen hätte |

Verteilt werden sie unter **Welche Engine was macht**. **Es springt keine andere Engine ein:** Ist die
gewählte ausgeschaltet, gelöscht oder ihre Maschine nicht verbunden, passiert nichts, bis du das änderst.
Ohne Maia fehlen dir nur die menschlichen Züge.

## Eine Engine testen { #testing-an-engine }

**Abfragen** neben dem Pfad startet die Engine und zeigt ihren Namen oder den Grund, warum sie nicht
startet. Geprüft wird, was im Feld steht, auch vor dem Speichern. Drück es nach einem Update der Engine
noch einmal, damit neue Optionen auftauchen.

Unter **Mehr Einstellungen** findest du alle **UCI-Optionen** und einen **Testlauf** mit einer Stellung
deiner Wahl.

## Eine Engine fürs Fernschach { #an-engine-for-correspondence }

Eine [Fernschachsuche](../guide/correspondence.md) kann tagelang laufen. Gib ihr bei
**Suchen mit …** mehr **Threads** und so viel **Hash**, wie du entbehren kannst. Für Importe gelten weiter
die Werte der Engine, und die nächste Suche mit ihr schlägt deine wieder vor.

- Jede Suche belegt einen der Plätze von [**Gleichzeitig laufend**](runners.md#how-much-at-once), solange
  sie läuft. Sind alle belegt, warten importierte Partien.
- Eine pausierte Suche behält ihren Speicher, bis du sie
  [beendest](../guide/correspondence.md#pause-end-and-what-survives). Nach einem Neustart von Blunderbase
  ist der Hash weg, der Baum aber nicht.
- Zwei Suchen auf einer Grafikkarte bremsen sich gegenseitig und passen vielleicht nicht in ihren
  Speicher. Eine CPU-Engine und eine GPU-Engine nebeneinander laufen gut.

Hast du einen zweiten Rechner, lass einen [externen Runner](runners.md#remote-runners) die Suchen und
[Kurzanalysen](../guide/correspondence.md#quick-looks-and-expansion) übernehmen. Threads und Hash stehen dann in
seiner `runner.yaml`.

## Die Engine im Browser { #the-engine-in-your-browser }

Gibt es noch keine Engine, bieten **Partie analysieren …** und **Live** an: **Browser-Engine einrichten**.
Stockfish läuft dann in diesem Browser, etwa 15 MB groß, und nur solange Blunderbase darin offen ist.
Installieren und entfernen kannst du es auch auf der Engines-Seite unter **Dieser Browser**. In der
Desktop-App gibt es das nicht: Dort bekommst du einen Link zum Stockfish-Download und das Formular, mit
dem du [die Engine hinzufügst](#adding-an-engine).

Nötig ist HTTPS oder `localhost`, und ein Proxy darf
[zwei Header](deploy.md#settings-worth-knowing) nicht anfassen.

## Maia { #maia }

Maia antwortet mit dem Zug, den ein Spieler einer bestimmten Wertung machen würde, nicht mit dem besten.
Schalte **Maia** unter [Einstellungen › Allgemein › Funktionen](../guide/settings.md#features) ein, wähl
eine Größe und lade sie herunter. Größere Modelle raten etwas besser und brauchen länger. Die Zeit pro
Partie wird auf dem Rechner gemessen, auf dem Blunderbase läuft. **Groß** braucht dort mindestens 1 GB
Arbeitsspeicher.

Blunderbase holt das Modell des [Maia-Teams](https://www.maiachess.com) von
[Hugging Face](https://huggingface.co/UofTCSSLab) und legt es im Datenordner unter `maia` ab. Über dich
oder deine Partien wird nichts gesendet. Die Größe änderst du später an derselben Stelle oder auf dieser
Seite bei **Menschliche Züge**, mit **Größe ändern…**.

Nach welchen Wertungen Maia gefragt wird, stellst du unter
[Einstellungen › Analyse](../guide/settings.md#what-is-maia-asked) ein.

### Maia auf einem anderen Rechner { #maia-on-another-machine }

Analysiert ein [Runner](runners.md) deine Partien, muss auch Maia dort laufen. Lade die `.pt`-Datei von der
Seite des Modells ([klein](https://huggingface.co/UofTCSSLab/Maia3-5M),
[mittel](https://huggingface.co/UofTCSSLab/Maia3-23M),
[groß](https://huggingface.co/UofTCSSLab/Maia3-79M)), behalte ihren Namen und trag sie in die
`runner.yaml` ein:

```yaml
  - name: maia3
    path: /engines/maia3-5m.pt
    kind: maia
```

Analysiert die Engine in deinem Browser deine Partien, kann Maia nicht laufen: Dafür braucht es ein
Stockfish auf einem Rechner.

### Eine eigene Maia-Engine { #your-own-maia-engine }

Jede Maia, die UCI spricht, geht auch, zum Beispiel eine auf der Grafikkarte.
[Füg sie](#adding-an-engine) als **Menschliche Züge (Maia)** mit ihrem ganzen Befehl hinzu und gib ihr
dann die Rolle **Menschliche Züge**.
