# Installieren

Blunderbase ist ein Prozess auf einem Port. Alles – die Seite, die API, das Event-Socket
und der MCP-Endpunkt – kommt aus derselben Origin. Eine Installation ist deshalb ein
einzelner Container oder eine einzelne Anwendung.

Nimm eines von dreien:

| Du willst | Nimm |
|---|---|
| Einen Server, den du und deine anderen Geräte über das Netzwerk erreichen | [Docker](#docker) |
| Einen Rechner, ohne Terminal, ohne Container | [Die Desktop-Anwendung](#the-desktop-application) |
| Dasselbe auf einem Rechner, auf dem du entwickelst | [Docker](#docker), oder ein Start aus einem Quellcode-Checkout |

## Docker { #docker }

Das Image ist `ghcr.io/philphilphil/blunderbase:latest`. Stockfish ist enthalten und wird
beim ersten Start selbst als Analyse-Engine eingetragen; eine frische Installation analysiert
also, ohne dass sonst etwas installiert oder eingerichtet wird
([Stockfish beim ersten Start](engines.md#stockfish-on-first-start)).

```bash
# Eine Beispiel-Compose-Datei: ein Service, ein Volume.
curl -O https://blunderbase.org/docker-compose.yml
docker compose up -d
```

Ohne Compose:

```bash
docker run -d --name blunderbase -p 8765:8765 \
  -v blunderbase-data:/data \
  ghcr.io/philphilphil/blunderbase:latest
```

| Ding | Wert |
|---|---|
| Port | `8765` im Container |
| Volume | `/data` – die Datenbank, hochgeladene PGN-Dateien und jede aus der App heruntergeladene Engine |
| Datenbank | `/data/blunderbase.db` |
| Start | Der Container migriert die Datenbank und bedient dann `0.0.0.0:8765` |

Auf einem Rechner, den andere Leute erreichen können, veröffentliche den Port nur auf
Loopback (`"127.0.0.1:8765:8765"`) und setz TLS davor. Siehe
[Hinter einem Proxy](deploy.md).

Die Compose-Datei oben ist ein Beispiel. Jede Einstellung, die sie tragen kann, steht unter
[Konfiguration](configuration.md).

## Die Desktop-Anwendung { #the-desktop-application }

Die Installer für macOS und Windows liegen auf der
[Seite des letzten Release](https://github.com/philphilphil/blunderbase/releases/latest).
Jede Datei trägt ihre Version im Namen: `Blunderbase-<version>-macOS-arm64.dmg` und
`Blunderbase-<version>-Windows-x64-setup.exe`.

Die Anwendung bringt die Web-App und das Backend mit. Sie braucht kein Python, keinen
Container und kein Terminal und läuft vollständig auf diesem Rechner. **Handbuch zu dieser Seite**
im Hilfemenü öffnet dieses Handbuch in einem zweiten Fenster; Links auf andere Seiten –
lichess, chess.com, GitHub – öffnen sich in deinem Browser.

| Plattform | Hinweise |
|---|---|
| macOS | Apple Silicon. Der Build ist nicht signiert, erlaub ihn also beim ersten Start in den Systemeinstellungen |
| Windows | x64, ein NSIS-Installer. Nicht signiert, Windows zeigt also einen SmartScreen-Hinweis |

Wo die Bibliothek liegt:

| Plattform | Pfad |
|---|---|
| macOS | `~/Library/Application Support/app.blunderbase.desktop/blunderbase.db` |
| Windows | `%APPDATA%\app.blunderbase.desktop\blunderbase.db` |

Das Fenster geht sofort auf, zuerst mit einer Startseite in den Farben der App – hell oder
dunkel, wie du sie zuletzt verlassen hast. Sobald das mitgelieferte Backend bereit ist,
meist nach wenigen Sekunden, erscheint an ihrer Stelle die App. Kommt sie nicht, sagt die
Startseite das. `desktop.log` liegt neben der Datenbank und ist dann die erste Stelle zum
Nachsehen.

Die Desktop-Anwendung bringt keine Engine-Binärdatei mit. Ein Stockfish, das schon auf dem
Rechner installiert ist – im `PATH` oder über Homebrew –, trägt sie beim ersten Start selbst
ein ([Stockfish beim ersten Start](engines.md#stockfish-on-first-start)). Fehlt es, trag eine
Engine von Hand ein, nutz den WebAssembly-Build des Browsers oder häng einen
[Remote Runner](runners.md) an. Siehe [Engines](engines.md).

MCP stellt sie ebenfalls bereit, unter `http://127.0.0.1:<port>/mcp`, sobald der
KI-Assistent unter **Einstellungen › Allgemein › Funktionen** eingeschaltet ist: nur solange die App
geöffnet ist, und nur für Clients auf demselben Computer. Der Port bleibt normalerweise von
einem Start zum nächsten gleich und ändert sich nur, wenn ein anderes Programm ihn belegt
hat. Welche Assistenten sie erreichen und was zu tun ist, wenn sich der Port ändert, steht
unter [Dein KI-Assistent](../guide/coach.md#in-the-desktop-app); ein Assistent, der im Web
läuft, braucht eine Server- oder Docker-Installation.

### Aktualisierungen { #updates }

Ein paar Sekunden nach dem Start sieht die Anwendung nach, ob es ein neues Release gibt,
und noch einmal, wann immer du im Blunderbase-Menü **Check for Updates…** wählst (unter
Windows im Blunderbase-Menü in der Menüleiste des Fensters; die Menüs und Dialoge der
Desktop-Anwendung sind englisch). Heruntergeladen wird erst, wenn du zustimmst:

1. Gibt es eine neuere Version, nennt ein Dialog sie und die, die du hast. **Download and
   Install** lädt sie; mit **Later** bleibt alles, wie es ist, und die Anwendung fragt erst
   beim nächsten Start wieder.
2. Wie weit der Download ist, zeigt das Dock-Symbol bzw. die Schaltfläche in der Taskleiste.
   Bevor etwas installiert wird, prüft die Anwendung die Signatur.
3. **Restart Now** beendet Blunderbase – zuerst das Backend, damit laufende Analysen zurück
   in die Warteschlange gehen –, installiert das Update und öffnet die neue Version. Unter
   Windows zeigt der Installer währenddessen ein kleines Fortschrittsfenster. **Later**
   verwirft den Download; beim nächsten Start kommt das Angebot wieder.

Findet die Prüfung beim Start nichts oder erreicht sie GitHub nicht, bleibt sie stumm und
schreibt nur eine Zeile in `desktop.log`. **Check for Updates…** antwortet immer: mit
„You're up to date“ oder dem Grund, warum die Prüfung nicht geklappt hat. Vorabversionen
werden nie angeboten.

Updates gibt es ab der ersten Version, die den Updater mitbringt. Eine ältere Installation
ersetzt du einmal von Hand: den neueren Installer laden und über den alten installieren.

## Der erste Start { #first-run }

Öffne die Adresse, unter der die Installation läuft – bei einer voreingestellten
Docker-Installation `http://localhost:8765`; die Desktop-Anwendung öffnet ihr eigenes
Fenster.

**Wer eine frische Installation als Erster öffnet, wählt das Passwort.** Bis eines gewählt
ist, zeigt die App den Einrichtungsbildschirm statt der Anmeldung, und jeder API-Aufruf
antwortet `401 setup_required`. Es gibt keine Registrierung und kein zweites Konto: ein
Besitzer, ein Passwort.

Das Passwort muss mindestens acht Zeichen haben. Für MCP schaltest du unter **Einstellungen
› Funktionen** den KI-Assistenten ein und erzeugst einen eigenen Schlüssel unter
**Einstellungen › KI / MCP**.

Eine frische Installation startet mit Fernschach und KI-Assistent ausgeschaltet; beides ist
je ein Schalter unter **Einstellungen › Allgemein › Funktionen**
([Funktionen](../guide/settings.md#features)). Aktualisierst du eine Installation, die
schon Partien, Konten oder MCP-Schlüssel hat, wird der Assistent für sie eingeschaltet,
damit nichts verschwindet, was sie schon hatte.

Arbeite dann [Erste Schritte](../guide/getting-started.md) durch: nachsehen, ob Stockfish
eingetragen wurde, ein Konto verbinden, importieren.

Eine frische Installation zeigt beim ersten Öffnen eine kurze geführte Tour.
**Tour erneut anzeigen** im Hilfemenü holt sie zurück.

Das Passwort ohne Browser setzen oder zurücksetzen:

```bash
blunderbase set-password
```

Der Befehl fragt zweimal und zeigt die Eingabe nie an. Unter Docker stell
`docker exec -it blunderbase` davor.

## Anmelden und Sitzungen { #signing-in-and-sessions }

Beim Anmelden wird ein HTTP-only-Cookie `blunderbase_session` gesetzt, das über 30 Tage
gleitet: jede Anfrage schiebt den Ablauf wieder nach hinten. Das Cookie trägt `Secure` auf
jedem Host, der nicht Loopback ist. Eine Installation, die über einfaches HTTP unter einem
Namen erreicht wird, hält dich deshalb nicht angemeldet – setz TLS davor.

Zu erkennen ist das an einer Anmeldung, die klappt, und einer Seite, die gleich wieder nach
dem Passwort fragt: Der Browser verwirft ein `Secure`-Cookie, das er über `http://`
bekommen hat. Ist das einfache HTTP Absicht – ein Heimserver, den du über seine LAN-Adresse
oder über Tailscale oder WireGuard erreichst –, setz
[`BLUNDERBASE_COOKIE_SECURE=false`](configuration.md#runtime-and-access), dann kommt das
Cookie ohne das Flag. Passwort und Sitzung laufen dann unverschlüsselt durch dieses Netz:
Das ist etwas für ein Netz, dem du vertraust, und nie für eine Adresse, die aus dem
Internet erreichbar ist.

Fünf falsche Passwörter hintereinander pausieren Passwortprüfungen von dieser
Client-Adresse für fünf Sekunden. Jeder weitere Fehlversuch verdoppelt die Pause bis auf
fünf Minuten. Von anderen Adressen aus bleibt die Anmeldung möglich. Geräte mit derselben
öffentlichen Adresse teilen das Limit; nach fünf Minuten ohne zugelassenen Versuch wird
der Zähler zurückgesetzt. Hinter einem Reverse Proxy muss die
[Weiterleitung vertrauenswürdiger Proxys](deploy.md#settings-worth-knowing)
eingerichtet sein, damit die tatsächlichen Client-Adressen ankommen.

Gespeichert werden nur Hashes, vom Passwort wie von den Sitzungs-Token. Eine Kopie der
Datenbank ist also kein Weg hinein.

Die Desktop-Anwendung authentifiziert ihr eigenes Fenster mit einem Token je Start und
fragt nie nach einem Passwort.

## Das Passwort ändern { #changing-the-password }

Einstellungen › Allgemein › Konto › **Passwort ändern**. Gefragt wird nach dem aktuellen und zweimal nach dem
neuen.

Eine Passwortänderung meldet jeden anderen Browser ab. MCP-Schlüssel funktionieren weiter.

## Wie sich ein MCP-Client authentifiziert { #how-an-mcp-client-authenticates }

`/mcp`, das `serve` neben der Web-App ausliefert, ist der einzige Weg hinein, und es nimmt
genau eines an: einen Schlüssel, den du unter **Einstellungen › KI / MCP** erzeugt hast. Einen
Schlüssel aus der Umgebung gibt es nicht, einen eigenen MCP-Prozess auch nicht.

Das Passwort des Besitzers wird nicht akzeptiert. Erzeuge unter **KI / MCP** je Client
einen Schlüssel; er funktioniert sofort, ohne Neustart. Schlüssel sehen aus wie `bb_mcp_…`, werden als SHA-256-Hash gespeichert, genau
einmal angezeigt und einzeln widerrufen – einen zu löschen meldet diesen Client ab und
sonst nichts. Die Liste zeigt, wann jeder Schlüssel zuletzt benutzt wurde.

MCP prüft ausschließlich Schlüssel. Fehlgeschlagene MCP-Anmeldungen verbrauchen keine
Anmeldeversuche im Browser.

Ein Schlüssel gilt nur, solange der KI-Assistent unter **Einstellungen › Allgemein › Funktionen**
eingeschaltet ist. Ist er aus, bekommt ein richtiger Schlüssel `403 assistant_disabled` und
ein falscher das übliche `401`, und die Seite **KI / MCP**, auf der Schlüssel entstehen, ist weg. Der
Schalter wird bei jeder Anfrage gelesen, ein Neustart ist also nicht nötig.

Einen Client anzuschließen steht unter [Dein KI-Assistent](../guide/coach.md).

## Aktualisieren { #upgrading }

Docker:

```bash
docker compose pull
docker compose up -d
```

Der Container wendet beim Start ausstehende Migrationen an, und ein Schemafehler ist der
Exit-Code des Containers statt ein Stacktrace in einem laufenden Prozess. Mach vorher eine
[Sicherung](backup.md), wenn die Release-Notes eine erwähnen.

Desktop: Die Anwendung bietet jedes neue Release selbst an und installiert es, wenn du
zustimmst; siehe [Aktualisierungen](#updates). Eine Installation von vor dem Updater, oder
eine, die du lieber von Hand aktualisierst, bekommt den neueren Installer von der
Release-Seite, über den alten installiert. So oder so bleibt die Bibliothek, wo sie ist.

Releases und ihre Notizen stehen unter
[github.com/philphilphil/blunderbase/releases](https://github.com/philphilphil/blunderbase/releases).
