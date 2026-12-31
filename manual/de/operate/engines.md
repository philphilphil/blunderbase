# Engines

Zum Analysieren braucht Blunderbase eine Engine. **Stockfish** ist im Docker-Image dabei, jede andere
UCI-Engine geht auch. **Maia**, das menschliche Züge vorhersagt, lädst du extra herunter.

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
Blunderbase liefert es nicht mit.

1. Installier einen Maia-Build samt Gewichten auf der Maschine, auf der er laufen soll. Bei Docker
   hängst du ihn ein, zum Beispiel mit `./engines:/engines:ro` unter `volumes:`.
2. Schalte **Maia** unter [Einstellungen › Allgemein › Funktionen](../guide/settings.md#features) ein.
   Solange sie aus ist, siehst du auf dieser Seite nichts von ihr.
3. [Füg ihn](#adding-an-engine) als **Menschliche Züge (Maia)** hinzu. Der Pfad ist der ganze Befehl samt
   Ordner mit den Gewichten, damit nichts aus dem Internet geladen wird:

    ```
    /engines/maia3/bin/maia3-5m --use-uci-history --cache-dir /engines/maia3/models --local-files-only
    ```

4. Sieh nach, ob er die Rolle **Menschliche Züge** hat.

Nach welchen Wertungen Maia gefragt wird, stellst du unter
[Einstellungen › Analyse](../guide/settings.md#what-is-maia-asked) ein.

## Von der Kommandozeile { #from-the-command-line }

```console
$ blunderbase engines add sf-local stockfish --option Threads=4 --role analysis
engine 'sf-local' Stockfish 18 registered: uci at stockfish
serves the analysis role
$ blunderbase engines list
$ blunderbase engines remove sf-local
```

Die Befehle nehmen die ID der Engine. `--replace` ändert eine vorhandene Engine, etwa wenn sie jetzt
woanders liegt. Alle Optionen: [Kommandozeile](cli.md#engines).

## Engines auf einer anderen Maschine { #engines-on-another-machine }

Ein Rechner mit freien Kernen kann für diese Installation mitrechnen: siehe
[Externe Runner](runners.md#remote-runners).
