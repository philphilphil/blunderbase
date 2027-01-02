# Maschinen

Eine Maschine ist ein Rechner, auf dem Engines für dich laufen: der, auf dem Blunderbase läuft, dein
Browser oder ein externer Runner. Alle stehen unter **Einstellungen › Engines**, jede mit ihren
[Engines](engines.md).

## Die Bereiche der Maschinen { #the-machine-panes }

Klick in der Liste auf eine Maschine, um zu sehen, wie ausgelastet sie ist und welche Engines sie hat.

- **Dieser Server oder PC** ist die Maschine, auf der Blunderbase läuft. Hier stellst du ein,
  [wie viel gleichzeitig läuft](#how-much-at-once).
- Unter **Dieser Browser** installierst, startest, stoppst und entfernst du die
  [Browser-Engine](engines.md#the-engine-in-your-browser).
- Bei einem **externen Runner** änderst du mit **Bearbeiten** den Namen und wie viel gleichzeitig läuft,
  und mit **Widerrufen …** [entfernst](#revoking) du ihn.

In der Desktop-App gibt es nur **Dieser Computer**, keine externen Runner und keine Browser-Engine.

## Wie viel gleichzeitig { #how-much-at-once }

![Der Bereich einer Maschine mit 8 Kernen und zwei Engines](../assets/shots/engines-machine.webp){ width=595 }

1. **Gleichzeitig laufend** sagt, wie viele Engine-Prozesse auf dieser Maschine zugleich laufen dürfen:
   Analysen, Live-Engines und [Fernschachsuchen](../guide/correspondence.md) zusammen. Leer heißt: Kerne
   minus zwei.
2. Diese Zahl mal die `Threads` deiner größten Engine. Warnt das Feld, dass es mehr Threads als Kerne sind,
   senk die Zahl oder die `Threads` dieser Engine.

Eine neue Zahl gilt, sobald du speicherst; was schon läuft, läuft zu Ende.

Lässt sich das Feld nicht ändern, ist es [von außen festgelegt](configuration.md#analysis), mit
`BLUNDERBASE_ANALYSIS_CONCURRENCY`.

## Externe Runner { #remote-runners }

Ein **Runner** ist ein kleines Programm auf einem anderen Rechner, das für dein Blunderbase rechnet. Er
meldet sich selbst bei deinem Server, der andere Rechner braucht also keinen offenen Port. Setz vorher
[HTTPS](deploy.md) vor den Server, denn der Runner schickt bei jeder Verbindung sein Token mit.

## 1. Den Runner auf dem Server registrieren { #1-register-the-runner-on-the-server }

![Das Formular für einen neuen externen Runner](../assets/shots/engines-runner.webp){ width=583 }

1. Ein beliebiger Name.
2. Wie viele Engine-Aufträge und Analysebretter auf dem Runner zugleich laufen dürfen, 1 bis 64. Das kannst
   du später in der App ändern, ohne den Runner neu zu starten.

Drück unter der Liste der Maschinen auf **Externer Runner**, oder führ auf dem Server das hier aus:

```console
$ blunderbase runners create gpu-box --slots 8
```

In beiden Fällen bekommst du eine fertige `runner.yaml` mit dem Token darin. **Das Token wird nur einmal
angezeigt.** Verlierst du es, [widerruf](#revoking) den Runner und registrier einen neuen.

In der Datei steht die Adresse aus deinem Browser, oder
[`BLUNDERBASE_PUBLIC_URL`](deploy.md#settings-worth-knowing), wenn du das gesetzt hast. Die Kommandozeile
kennt keinen Browser und braucht diese Einstellung oder `--server`.

## 2. `runner.yaml` auf der anderen Maschine schreiben { #2-write-runneryaml-on-the-other-machine }

Speicher die Datei dort so, dass nur der Runner sie lesen kann, und trag die Engines dieses Rechners ein.
Pflicht sind nur `server`, `token` und `name`, dazu `name` und `path` je Engine. Die übrigen Werte sind
die Voreinstellungen, wenn der Kommentar nichts anderes sagt.

```yaml
server: https://blunderbase.example.com
token: bb_rnr_…
name: gpu-box                    # nur zur Anzeige

slots: 4                         # nie mehr zugleich, egal was in der App steht; sonst keine Grenze
verify_tls: true                 # Zertifikat des Servers prüfen
log_level: info                  # debug, info, warning oder error
poll_seconds: 5.0                # wie oft beim Polling nach Arbeit gefragt wird

reconnect:
  initial_seconds: 1.0           # Pause vor dem ersten neuen Versuch, dann immer länger
  max_seconds: 60.0              # längste Pause
  websocket_failures: 3          # gescheiterte Verbindungen, bis er auf Polling umschaltet
  retry_websocket_seconds: 60.0  # wie oft er beim Polling den Socket wieder versucht

engines:
  - name: sf-remote              # so darf in deinem Blunderbase keine andere Engine heißen
    path: /usr/games/stockfish   # auf diesem Rechner: eine Datei oder ein ganzer Befehl
    kind: uci                    # uci oder maia
    options:                     # UCI-Optionen, sonst keine
      Threads: 8
      Hash: 4096
    streams: true                # darf live rechnen; eine Maia tut das nie
    instances: 2                 # höchstens so viele Prozesse; sonst einer je Auftrag

  - name: maia3
    path: /engines/maia3-5m.pt   # das heruntergeladene Modell
    kind: maia
```

Nimm `instances: 1` für eine Engine, die eine Grafikkarte benutzt, sonst startet jeder Auftrag eine eigene
Kopie. Kennt der Runner einen Schlüssel nicht, startet er nicht und nennt ihn in der Fehlermeldung.

Server, Token, Name und `slots` können auch aus
[Umgebungsvariablen](configuration.md#read-by-the-runner-process) kommen; die haben Vorrang vor der
Datei.

## 3. Starten { #3-start-it }

```console
$ blunderbase-runner --config runner.yaml --check
$ blunderbase-runner --config runner.yaml
```

`--check` startet jede Engine einmal, verbindet sich und zeigt, welche der Server angenommen hat. Lass
das nicht regelmäßig laufen: Ein laufender Runner mit demselben Token verliert dabei seine Verbindung und
bleibt eine Minute weg.

Gib den neuen Engines danach in der App ihre [Rollen](engines.md#the-two-roles).

## Als Container { #as-a-container }

Der Runner steckt im selben Image wie der Server. Leg
[`docker-compose.runner.yml`](https://github.com/philphilphil/blunderbase/blob/main/docker/docker-compose.runner.yml)
und deine `runner.yaml` in einen Ordner und starte ihn:

```console
$ BLUNDERBASE_RUNNER_TOKEN=bb_rnr_… docker compose -f docker-compose.runner.yml up -d
```

Stockfish ist unter `/usr/games/stockfish` dabei. Für Maia legst du
[das Modell](engines.md#maia-on-another-machine) in `./engines` und nimmst bei diesem Volume das
Kommentarzeichen weg; die Dateien liegen dann unter `/opt/engines`.

## Bei der Arbeit zusehen { #watching-it-work }

**Einstellungen › Engines** zeigt, ob ein Runner verbunden ist und was er gerade tut. Auf dem Server
zeigt `blunderbase runners list` dasselbe, dazu die Arbeit, die auf jeden Runner wartet.

## Wenn er sich nicht verbindet { #when-it-does-not-connect }

Der Grund steht im Log. Ist der Runner beendet, hilft auch sein Exit-Code: `1` heißt, dass
Konfiguration, Engine-Pfad oder Token falsch sind, `2`, dass seine Version nicht zum Server passt.

| Im Log | Was du tust |
|---|---|
| „… is required“ | Den fehlenden Wert in der `runner.yaml` oder der Umgebung ergänzen |
| „engine … cannot be started“ | Ihren `path` auf diesem Rechner korrigieren |
| `unauthorized` oder `4401` | Das Token ist falsch; registrier einen neuen Runner |
| `revoked` oder `4403` | Der Runner wurde widerrufen; registrier einen neuen |
| „… redirects to …“ | Die genannte Adresse als `server` in die `runner.yaml` eintragen |
| `4409` | Du hast `--check` laufen lassen, oder ein zweiter Runner benutzt dasselbe Token. Registrier für jede Maschine einen eigenen |
| `proto_mismatch` oder `4426` | Den Runner auf die Version des Servers bringen |
| `rate_limited` oder `4429` | Zu viele Versuche mit falschem Token. Korrigier es und warte eine Minute |
| „falling back to polling“ | Er arbeitet weiter, aber ohne Live-Engines. Bleibt es dabei, prüf, ob dein [Proxy](deploy.md) WebSockets durchlässt |

Aktualisier Runner immer zusammen mit dem Server. Bei einem alten bleiben manche Aufträge liegen.

## Widerrufen { #revoking }

**Widerrufen …** im Bereich des Runners, oder auf dem Server:

```console
$ blunderbase runners revoke gpu-box
```

Das Token gilt dann nicht mehr, und die Engines des Runners verschwinden aus Blunderbase. Was nicht
fertig wurde, kommt zurück in die Warteschlange.

## Ein Durchlauf, eine Maschine { #one-run-one-machine }

Eine Analyse mit menschlichen Zügen braucht die Suchengine und [Maia](engines.md#maia) auf derselben
Maschine. Liegen sie auf verschiedenen, werden neue Partien ohne menschliche Züge analysiert, und
**Analysieren** wird abgelehnt, wenn sie dazugehören. [Leg Maia neben die Engine](engines.md#maia-on-another-machine)
und gib ihr die Rolle **Menschliche Züge**, oder lass diese Rolle leer.
