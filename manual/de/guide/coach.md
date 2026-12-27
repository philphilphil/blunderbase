# Dein KI-Assistent

## Was ist die Seite „KI / MCP“? { #what-is-the-assistant-page }

Blunderbase enthält keine eigene KI. Unter **Einstellungen › KI / MCP** verbindest du die,
die du ohnehin benutzt: jeden Client, der MCP spricht. Blunderbase stellt unter `/mcp`
streamable HTTP bereit, unter derselben Adresse wie die Web-App. Der Assistent liest also
dieselbe Datenbank wie die App: deine Partien, keine Allgemeinplätze. **KI / MCP** steht in
der Seitenleiste unter **Einstellungen** und in der Befehlspalette, sobald der Assistent
eingeschaltet ist.

Auf einer neuen Installation ist der Assistent aus. Solange er aus ist, weist `/mcp` jeden
Client ab, es lässt sich kein Schlüssel erzeugen, und die Seite **KI / MCP** gibt es nicht.
Schalte **KI-Assistent** unter **Einstellungen › Allgemein › Funktionen** ein, siehe
[Funktionen](settings.md#features), und die Seite erscheint unter Einstellungen. Der
Schalter wirkt sofort, ohne Neustart. Schaltest du ihn wieder aus, bleiben deine Schlüssel erhalten und
gelten wieder, sobald er an ist.

## Einen Schlüssel erzeugen { #mint-a-key }

Gib unter **Bearer-Schlüssel** einen Namen ein und drück **Erstellen**. Das Geheimnis wird
nur einmal angezeigt, kopiere es also mit **Schlüssel kopieren**, bevor du **Fertig**
drückst. Erzeuge einen Schlüssel pro Client. **Widerrufen …** an einem Schlüssel fragt
erst nach, und **Widerrufen** an seiner Stelle zieht genau diesen zurück. Dein
Browser-Passwort wird für MCP nicht akzeptiert.

## Einen Client verbinden { #connect-a-client }

Die Seite zeigt fertige Schnipsel mit dem gerade erzeugten Schlüssel: einen Einzeiler für
Claude Code, zwei Zeilen für Codex und JSON für jeden anderen Client. Die Schaltfläche
daneben (**Befehl kopieren**, **Befehle kopieren**, **Konfiguration kopieren**) kopiert genau
diesen Block.

## In der Desktop-App { #in-the-desktop-app }

Die Desktop-Anwendung hat dieselbe Seite **KI / MCP**, und ihre Schnipsel tragen die
Adresse, unter der die App läuft: `http://127.0.0.1:<port>/mcp`. Zwei Dinge sind anders als
bei einer Server-Installation, und die Seite sagt beide:

- **Sie antwortet nur, solange die App geöffnet ist.** Beendest du Blunderbase, verliert
  dein Assistent die Verbindung, bis du es wieder startest.
- **Nur dieser Computer erreicht sie.** `127.0.0.1` ist die eigene Adresse des Computers;
  aus deinem Netzwerk oder dem Internet kommt niemand daran.

Die App behält ihren Port von einem Start zum nächsten, ein einmal eingerichteter Client
funktioniert also weiter. Hat ein anderes Programm diesen Port belegt, wenn Blunderbase
startet, nimmt die App einen neuen. **KI / MCP** zeigt dann die neue Adresse, und jeder
Client braucht sie anstelle der alten; der Schlüssel bleibt gültig.

Welche Clients sie nutzen können:

- **Claude Code und Codex** laufen auf deinem Computer und sprechen streamable HTTP. Sie
  verbinden sich direkt mit der Adresse, die Schnipsel auf der Seite funktionieren so, wie
  sie sind.
- **Ein Assistent, der im Web läuft** – ein Connector auf claude.ai, ChatGPT im Browser –
  verbindet sich von den Servern seines Anbieters aus, nie von deinem Computer. Eine
  `127.0.0.1`-Adresse erreicht er deshalb überhaupt nicht. Für ihn brauchst du eine Server-
  oder Docker-Installation, die er über das Internet erreicht; siehe
  [Installieren](../operate/install.md) und
  [Hinter einem Reverse Proxy betreiben](../operate/deploy.md).
- **Die Claude-Desktop-App** nimmt die Adresse auch nicht als Connector: Claudes eigene
  Connectors werden von Anthropics Servern aus angesprochen, auch in der Desktop-App. Auf
  deinem Computer laufen die Server aus ihrer Konfigurationsdatei
  `claude_desktop_config.json`, und das sind Programme, die Claude selbst startet, keine
  URLs – das JSON von der Seite gehört also nicht dorthin. Eine kleine Brücke namens
  `mcp-remote` ist so ein Programm: Claude startet sie, und sie reicht alles an Blunderbase
  weiter. Sie braucht [Node.js](https://nodejs.org/). Öffne die Datei in Claude über
  **Settings → Developer → Edit Config** und trag ein:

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

  Setz den Port von **KI / MCP** und einen dort erzeugten Schlüssel ein, dann beende
  Claude und starte es neu. Der Schlüssel steht unter `env` statt in den Argumenten, weil
  Claude unter Windows Leerzeichen innerhalb eines Arguments nicht unversehrt weitergibt.

## Was kann der Assistent? { #what-can-the-coach-do }

Er durchsucht deine Partien, öffnet eine, findet Stellungen, liest den Eröffnungs-Explorer
und die Lichess-Referenzdatenbanken, liefert Statistiken, schreibt und durchsucht Notizen,
reiht Analysen ein und berichtet über die Warteschlange. Er kann außerdem eine Partie oder
eine Stellung auf das [Brett](board.md) legen, damit ihr beide dasselbe seht, und liest
zurück, was du dort selbst gespielt hast. Fragst du nach deinen schlimmsten Momenten der
letzten Zeit, kann er sich auf eine [Art von Patzer](stats.md#what-kind-of-blunder)
beschränken, etwa auf eingestellte Figuren. Er kann auch alle groben Patzer hinter einer Zahl
der [Statistiken](stats.md#open-the-blunders-behind-a-row) durchgehen, zum Beispiel alle mit
dem Springer im Endspiel (`find_blunders`).

Angeboten bekommt dein Assistent nur die Werkzeuge der Funktionen, die du unter
[Einstellungen › Allgemein › Funktionen](settings.md#features) eingeschaltet hast. Solange eine
Funktion aus ist, fehlen ihre Werkzeuge in der Liste, die dein Assistent liest, die
Anleitung, die er beim Verbinden bekommt, lässt die Funktion weg, und fragt ein Client
trotzdem nach einem davon, weil er die Liste von früher kennt, erfährt er, welcher
Schalter es zurückbringt. Ein umgelegter Schalter gilt ab der nächsten Anfrage deines
Assistenten, ohne Neustart; womöglich muss er sich neu verbinden, bevor er die neue Liste
liest.

| Schalter | Werkzeuge, die es nur gibt, solange er an ist |
|---|---|
| **Repertoire** | `get_repertoire`, `add_repertoire_line`, `set_repertoire_comment`: deine beiden Repertoires lesen, einem davon eine Variante hinzufügen und den Kommentar zu einem Zug schreiben |

Alle übrigen Werkzeuge gibt es immer, auch die des Bretts. **Fernschach** hat keine
eigenen Werkzeuge: Eine Fernschachpartie liest dein Assistent wie jede andere Partie.

Eine Notiz, die er mit `save_note` schreibt, kann wie deine [Symbole](game.md#symbols) und
[Pfeile](game.md#arrows-and-circles) tragen, und `search_notes` findet Notizen nach Symbol. „Geh
alle Züge durch, die ich diesen Monat mit `??` markiert habe“ funktioniert also.

Auch deine [Sammlungen](collections.md) kennt er. `list_collections` nennt sie mit
Partienzahl und Regel, `add_to_collection` und `remove_from_collection` legen Partien hinein
und nehmen sie heraus, über den Namen der Sammlung oder ihre Nummer. `search_games`,
`get_last_games`, `get_stats`, `find_blunders` und `opening_explorer` nehmen ebenfalls eine `collection`; die
Frage „Wie läuft meine Ligasaison?“ beantwortet er dann nur aus den Partien dieser Sammlung.
Wie die Liste, die die Karte der Sammlung öffnet, zeigt `search_games` jede Partie darin,
auch eine fremde, die du
von Hand hineingelegt hast; die übrigen bleiben bei deinen eigenen Partien darin, wie die
Statistiken. `search_games`, `get_last_games`, `get_stats` und `find_blunders` nehmen außerdem `rated`, für
nur gewertete oder nur ungewertete Partien. Eine Sammlung anlegen, umbenennen oder löschen kannst nur du, in der App.

## Was er nicht kann { #what-it-cannot-do }

Alles, was Geheimnisse oder die Installation selbst betrifft. `runners_status` sagt ihm,
welche Engine-Rechner verbunden sind und worauf der Rückstau wartet; einen Runner anmelden
oder widerrufen kannst nur du. Engines, Schlüssel und Einstellungen ändert er nie.

## Die schreibgeschützte Demo { #the-read-only-demo }

Eine Installation, die als öffentliche Demo läuft, beantwortet jede Leseanfrage und lehnt
jede Schreibanfrage ab. Ein Assistent, der darauf zeigt, kann also nachsehen, aber nicht
importieren, notieren oder analysieren.
