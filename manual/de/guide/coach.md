# Dein KI-Assistent

## Was ist die Seite „KI / MCP“? { #what-is-the-assistant-page }

Blunderbase hat keine eigene KI. Unter **Einstellungen › KI / MCP** verbindest du den Assistenten, den du schon
benutzt, sofern er MCP spricht. Dann kann er dir Fragen zu deinen eigenen Partien beantworten.

Die Seite erscheint, sobald du **KI-Assistent** unter
[Einstellungen › Allgemein › Funktionen](settings.md#features) einschaltest. Schaltest du ihn wieder aus, kommt
kein Assistent mehr hinein, deine Schlüssel bleiben aber erhalten.

## Einen Schlüssel erzeugen { #mint-a-key }

![Die Liste der Schlüssel, darunter das Feld für einen neuen](../assets/shots/assistant-keys.webp)

1. Ein Name. Nimm für jeden Assistenten einen eigenen Schlüssel, dann kannst du sie einzeln widerrufen.
2. **Erstellen** zeigt den Schlüssel. Kopier ihn sofort, er wird nur einmal angezeigt.
3. **Widerrufen …** sperrt diesen Assistenten aus.

Behandle einen Schlüssel wie ein Passwort: Wer ihn hat und dein Blunderbase erreicht, kann deine Partien und
Notizen lesen und [manches ändern](#what-can-the-coach-do).

## Einen Client verbinden { #connect-a-client }

Auf der Seite stehen fertige Befehle für Claude Code und Codex und eine Konfiguration für andere Clients.
Kopierst du sie, bevor du **Fertig** drückst, ist dein neuer Schlüssel schon eingesetzt.

Ein Assistent, der im Web läuft, etwa claude.ai oder ChatGPT im Browser, kann sich nur mit einem Server
verbinden, den er [über das Internet erreicht](../operate/deploy.md).

## In der Desktop-App { #in-the-desktop-app }

Dein Assistent kommt nur an Blunderbase heran, solange es geöffnet ist, und nur vom selben Computer aus. Claude
Code und Codex funktionieren mit den Befehlen auf der Seite, Assistenten im Web nicht. Klappt die Verbindung
eines Tages nicht mehr, sieh nach, ob sich die Adresse auf der Seite geändert hat.

Die Claude-Desktop-App braucht ein kleines Hilfsprogramm, das [Node.js](https://nodejs.org/) voraussetzt. Öffne
in Claude **Settings → Developer → Edit Config** und trag das hier ein, mit dem Port von der Seite **KI / MCP**
und deinem Schlüssel:

```json
{
  "mcpServers": {
    "blunderbase-mcp": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://127.0.0.1:<port>/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <your bearer key>" }
    }
  }
}
```

Beende Claude danach und starte es neu.

## Was kann der Assistent? { #what-can-the-coach-do }

Frag ihn nach deinen Partien, Eröffnungen, Statistiken und Notizen, zum Beispiel:

- „Was waren diesen Monat meine schlimmsten Patzer?“
- „Wie läuft meine Ligasaison?“, wenn du dafür eine [Sammlung](collections.md) hast
- „Geh alle Züge durch, die ich mit `??` markiert habe.“

Er kann außerdem Notizen schreiben, Varianten speichern, Musterpartien importieren, Analysen einreihen oder die
Warteschlange leeren und Partien in Sammlungen legen oder herausnehmen. Ist das [Repertoire](repertoire.md)
eingeschaltet, kann er dort Varianten und Kommentare ergänzen. Und er kann dir Stellungen auf dem
[Brett](board.md#with-the-ai-assistant) zeigen.

## Was er nicht kann { #what-it-cannot-do }

Er kann keine Partien oder Notizen löschen und weder Engines noch Schlüssel oder Einstellungen ändern.
