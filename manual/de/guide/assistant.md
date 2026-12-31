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
Notizen lesen und [manches ändern](#what-can-the-assistant-do).

## Einen Client verbinden { #connect-a-client }

Auf der Seite stehen fertige Befehle für Claude Code und Codex und eine Konfiguration für andere Clients.
Kopierst du sie, bevor du **Fertig** drückst, ist dein neuer Schlüssel schon eingesetzt.

Ein Assistent, der im Web läuft, etwa claude.ai oder ChatGPT im Browser, kann sich nur mit einem Server
verbinden, den er [über das Internet erreicht](../operate/deploy.md).

### Die Claude-App { #the-claude-app }

Was die Seite anbietet, hängt davon ab, unter welcher Adresse du sie geöffnet hast.

- **Erweiterung herunterladen**, in der Desktop-App und im Heimnetz: Öffne die Datei, klick in Claude auf
  **Installieren** und füg deinen Schlüssel ein. Tut sich nichts, zieh die Datei in den Claude-Einstellungen
  auf die Seite **Erweiterungen**.
- **Eine Adresse zum Kopieren**, auf einem Server mit [https-Adresse](../operate/deploy.md): Füg sie in Claude
  als [eigenen Connector](https://claude.ai/customize/connectors) hinzu. Wähl als Anmeldung **API key**,
  gesendet als **Authorization: Bearer**, und füg deinen Schlüssel ein. Das geht auch mit Claude im Web und
  auf dem Handy.

Mit der Erweiterung startest du Blunderbase vor Claude. Ändert sich die Adresse, trag die neue in Claude in
den Einstellungen der Erweiterung ein.

## In der Desktop-App { #in-the-desktop-app }

Dein Assistent kommt nur an Blunderbase heran, solange es geöffnet ist, und nur vom selben Computer aus. Die
Claude-App, Claude Code und Codex funktionieren, Assistenten im Web nicht. Klappt die Verbindung eines Tages
nicht mehr, sieh nach, ob sich die Adresse auf der Seite geändert hat.

## Was kann der Assistent? { #what-can-the-assistant-do }

Frag ihn nach deinen Partien, Eröffnungen, Statistiken und Notizen, zum Beispiel:

- „Was waren diesen Monat meine schlimmsten Patzer?“
- „Wie läuft meine Ligasaison?“, wenn du dafür eine [Sammlung](collections.md) hast
- „Zeig mir meine Partien mit 1. e4 c5. Welche Eröffnungen kosten mich die meisten Punkte?“
- „Wo verlassen meine Partien mein [Repertoire](repertoire.md)?“, wenn du es eingeschaltet hast
- „Geh alle Züge durch, die ich mit `??` markiert habe.“

Er kann außerdem Notizen schreiben und ändern, Varianten speichern, Musterpartien importieren, Analysen
einreihen oder die Warteschlange leeren, Sammlungen anlegen und Partien hineinlegen oder herausnehmen.
Ist das [Repertoire](repertoire.md) eingeschaltet, kann er dort Varianten und Kommentare ergänzen, den Hauptzug
festlegen und Züge samt allem dahinter löschen. Und er kann dir Stellungen auf dem [Brett](board.md#with-the-ai-assistant) zeigen.

## Was er nicht kann { #what-it-cannot-do }

Er kann keine Partien oder Notizen löschen und weder Engines noch Schlüssel oder Einstellungen ändern.
