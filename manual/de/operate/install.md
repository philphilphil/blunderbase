# Installieren

Nimm [Docker](#docker), wenn du Blunderbase von mehreren Geräten aus erreichen willst, oder die
[Desktop-Anwendung](#the-desktop-application), wenn dir ein Rechner reicht.

## Docker { #docker }

```bash
curl -O https://blunderbase.org/docker-compose.yml
docker compose up -d
```

Oder ohne Compose:

```bash
docker run -d --name blunderbase -p 8765:8765 \
  -v blunderbase-data:/data \
  ghcr.io/philphilphil/blunderbase:latest
```

Dann öffne `http://localhost:8765`. Stockfish ist dabei und
[schon eingerichtet](engines.md#stockfish-on-first-start). Deine Daten liegen im Volume
`blunderbase-data`, die Datenbank unter `/data/blunderbase.db`.

Können andere den Rechner erreichen, veröffentliche den Port als `"127.0.0.1:8765:8765"` und setz
[einen Proxy mit HTTPS](deploy.md) davor. Was du alles einstellen kannst, steht unter
[Konfiguration](configuration.md).

## Die Desktop-Anwendung { #the-desktop-application }

Lade den Installer vom
[neuesten Release](https://github.com/philphilphil/blunderbase/releases/latest):

- **macOS**, nur Apple Silicon: `Blunderbase-<version>-macOS-arm64.dmg`
- **Windows**, x64: `Blunderbase-<version>-Windows-x64-setup.exe`. Der Installer ist nicht signiert,
  deshalb zeigt Windows eine SmartScreen-Warnung.

Sie braucht kein Passwort und keinen Server. Stockfish ist nicht dabei: Installier es, etwa mit
Homebrew, dann [findet die App es beim nächsten Start](engines.md#stockfish-on-first-start), oder
[füg es selbst hinzu](engines.md#adding-an-engine).

Deine Bibliothek liegt in dieser Datei. Startet die App nicht, sieh in `desktop.log` daneben nach.

| | |
|---|---|
| macOS | `~/Library/Application Support/app.blunderbase.desktop/blunderbase.db` |
| Windows | `%APPDATA%\app.blunderbase.desktop\blunderbase.db` |

Ein KI-Assistent erreicht sie [nur von demselben Computer aus](../guide/assistant.md#in-the-desktop-app) und
nur, solange die App offen ist.

### Aktualisierungen { #updates }

Beim Start sieht die App nach, ob es eine neue Version gibt, und fragt vor dem Herunterladen und vor dem
Neustart. Sofort geht es im Blunderbase-Menü mit **Check for Updates…**; dieses Menü und seine Dialoge
sind englisch. Laufende Analysen kommen zurück in die Warteschlange.

## Der erste Start { #first-run }

**Wer eine neue Installation als Erster öffnet, legt das Passwort fest.** Mach das also gleich nach dem
Installieren. Es braucht mindestens acht Zeichen. Es gibt einen Besitzer und ein Passwort, keine weiteren
Konten.

Von da bis zu deinen ersten Partien führt dich [Erste Schritte](../guide/getting-started.md). Fernschach
und der KI-Assistent sind anfangs aus; einschalten kannst du sie unter
[**Einstellungen › Allgemein › Funktionen**](../guide/settings.md#features).

Hast du das Passwort vergessen, setz auf dem Server ein neues:

```bash
docker exec -it blunderbase blunderbase set-password
```

Ohne Docker reicht `blunderbase set-password`.

## Anmelden und Sitzungen { #signing-in-and-sessions }

Nach deinem letzten Besuch bleibst du noch 30 Tage angemeldet.

Fragt die Seite gleich nach dem Anmelden wieder nach dem Passwort, benutzt du einfaches HTTP. Setz
[HTTPS](deploy.md) davor. Für ein Heimnetz, Tailscale oder WireGuard kannst du stattdessen
[`BLUNDERBASE_COOKIE_SECURE=false`](configuration.md#runtime-and-access) setzen. Passwort und Sitzung
gehen dann unverschlüsselt durchs Netz, **also nie bei einer Adresse, die aus dem Internet erreichbar
ist**.

Nach fünf falschen Passwörtern ist die Anmeldung von dieser Adresse aus fünf Sekunden gesperrt, danach
immer länger, bis zu fünf Minuten. Hinter einem Proxy setz
[`FORWARDED_ALLOW_IPS`](deploy.md#settings-worth-knowing), sonst teilen sich alle Besucher diese Sperre;
was du setzen musst, steht im Log des Servers.

## Das Passwort ändern { #changing-the-password }

**Einstellungen › Allgemein › Konto › Passwort ändern**. Alle anderen Browser werden abgemeldet,
MCP-Schlüssel gelten weiter.

## Wie sich ein MCP-Client authentifiziert { #how-an-mcp-client-authenticates }

Mit einem Schlüssel, den du unter **Einstellungen › KI / MCP** erzeugst, für jeden Client einen eigenen.
Dein Passwort gilt dort nicht. **Ein Schlüssel wird nur einmal angezeigt**; Blunderbase speichert nur
einen Hash davon. Widerrufst du einen, betrifft das nur diesen Client; schaltest du den KI-Assistenten
aus, sind alle gesperrt.

Wie du einen Client verbindest, steht unter [Dein KI-Assistent](../guide/assistant.md).

## Aktualisieren { #upgrading }

Lies die [Release-Notes](https://github.com/philphilphil/blunderbase/releases) und mach eine
[Sicherung](backup.md). Dann mit Docker:

```bash
docker compose pull
docker compose up -d
```

Die Datenbank wird beim Start auf den neuen Stand gebracht. Die Desktop-App
[aktualisiert sich selbst](#updates); du kannst eine neuere Version auch über die alte installieren,
deine Bibliothek bleibt.
