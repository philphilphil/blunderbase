# Hinter einem Reverse Proxy betreiben

Blunderbase liefert alles über einen Port aus, `8765`, und zwar unverschlüsselt. Willst du es von
unterwegs erreichen, setz einen Proxy mit HTTPS davor und veröffentliche den Port nur auf `127.0.0.1`.
Ohne HTTPS hält dich der Browser nicht angemeldet; für ein privates Netz gibt es
[eine Ausnahme](install.md#signing-in-and-sessions).

Verlangt dein Proxy selbst ein Passwort, lass `/s/` ohne durch, sonst bekommen
[geteilte Notizen](../guide/notes.md#share-a-note) keine Linkvorschau.

## Drei Regeln { #three-rules }

Die beiden Beispiele unten halten sie schon ein; jeder andere Proxy muss es auch.

1. **Reich `Authorization` unverändert durch.** Damit melden sich KI-Assistenten bei `/mcp` an.
2. **Puffere `/mcp` nicht, und lass WebSockets durch**, auf `/events` und `/runner/ws`.
3. **Leite `/mcp` nicht um**, auch nicht auf `/mcp/`.

## Caddy { #caddy }

```caddyfile
blunderbase.example.com {
	@stream path /mcp /events
	reverse_proxy @stream 127.0.0.1:8765 {
		flush_interval -1
	}

	reverse_proxy 127.0.0.1:8765
}
```

Das Zertifikat holt sich Caddy selbst. Läuft es als Container neben Blunderbase, schreib
`blunderbase:8765` statt `127.0.0.1:8765`. Ergänzt du `encode`, nimm `/mcp` und `/events` davon aus.

## nginx { #nginx }

`/etc/nginx/snippets/blunderbase-proxy.conf`:

```nginx
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
# Ersetzen, nie anhängen: Das Anmeldelimit zählt je Adresse, und in einem angehängten
# Header steht weiter, was der Client hineingeschrieben hat.
proxy_set_header X-Forwarded-For   $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header Authorization     $http_authorization;
```

`/etc/nginx/sites-available/blunderbase`:

```nginx
map $http_upgrade $connection_upgrade {
	default upgrade;
	''      close;
}

upstream blunderbase {
	server 127.0.0.1:8765;
	keepalive 16;
}

server {
	listen 443 ssl;
	http2 on;
	server_name blunderbase.example.com;

	ssl_certificate     /etc/letsencrypt/live/blunderbase.example.com/fullchain.pem;
	ssl_certificate_key /etc/letsencrypt/live/blunderbase.example.com/privkey.pem;

	# Platz für eine große PGN-Datei.
	client_max_body_size 64m;

	location = /mcp {
		include snippets/blunderbase-proxy.conf;
		proxy_pass http://blunderbase;
		proxy_buffering off;
		proxy_request_buffering off;
		proxy_cache off;
		proxy_set_header Connection '';
		proxy_read_timeout 1h;
		proxy_send_timeout 1h;
	}

	# Die WebSockets: die App selbst und die Runner.
	location ~ ^/(events|runner/ws)$ {
		include snippets/blunderbase-proxy.conf;
		proxy_pass http://blunderbase;
		proxy_set_header Upgrade    $http_upgrade;
		proxy_set_header Connection $connection_upgrade;
		proxy_buffering off;
		proxy_read_timeout 1h;
	}

	location / {
		include snippets/blunderbase-proxy.conf;
		proxy_pass http://blunderbase;
	}
}
```

Steht nginx selbst hinter einem CDN oder einem weiteren Proxy, richte sein Modul `real_ip` ein, damit
`$remote_addr` der Besucher ist und nicht dieser Proxy.

## Nachprüfen { #check-it }

Melde dich an und lade die Seite neu. Bleibst du angemeldet, stimmt HTTPS. Für `/mcp` schaltest du unter
**Einstellungen › Allgemein › Funktionen** den Assistenten ein, erzeugst unter
**Einstellungen › KI / MCP** einen Schlüssel und führst das hier aus:

```console
$ curl -sS -N https://blunderbase.example.com/mcp \
    -H "Authorization: Bearer $BLUNDERBASE_KEY" \
    -H 'content-type: application/json' \
    -H 'accept: application/json, text/event-stream' \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":
         {"protocolVersion":"2026-07-28","capabilities":{},
          "clientInfo":{"name":"curl","version":"1"}}}'
event: message
data: {"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"blunderbase",…
```

| Stattdessen siehst du | Ursache |
|---|---|
| `301` oder `307` | Der Proxy leitet `/mcp` um (Regel 3) |
| HTML | Der Proxy reicht `/mcp` nicht unter diesem Pfad weiter |
| `401` | Der Schlüssel ist falsch oder widerrufen, oder der Proxy lässt den Header weg (Regel 1) |
| `403` mit `assistant_disabled` | Der Assistent ist ausgeschaltet |
| `421` | `BLUNDERBASE_PUBLIC_URL` fehlt; im Log des Servers steht, was du setzen musst |
| Nichts, es hängt | Der Proxy puffert die Antwort (Regel 2) |
| `502` oder `504` nach einer Minute | Der Read-Timeout des Proxys ist zu kurz |

Wie du einen Assistenten verbindest, steht unter [Dein KI-Assistent](../guide/assistant.md).

## Einstellungen, die hier zählen { #settings-worth-knowing }

Alle Einstellungen stehen unter [Konfiguration](configuration.md). Hinter einem Proxy zählen drei.

**`BLUNDERBASE_PUBLIC_URL`** ist die Adresse von außen, etwa `https://blunderbase.example.com`. Sie kommt
in die [Linkvorschau](../guide/notes.md#share-a-note), in die `runner.yaml` für [Runner](runners.md) und in
die [Erweiterung für Claude](../guide/assistant.md). Ohne Docker braucht auch `/mcp` sie.

**`FORWARDED_ALLOW_IPS`** ist die Adresse deines Proxys, so wie Blunderbase sie sieht. Fehlt sie, sieht
jeder Besucher wie der Proxy aus, und ein Fremder, der Passwörter rät, sperrt dich mit aus. Melde dich
über den Proxy an und schau ins Log des Servers (`docker logs blunderbase`): Fehlt die Einstellung, steht
dort, was du setzen musst. **Nimm nie `*` oder den ganzen Bereich eines Docker-Netzes:** Dann kann ein
Fremder seine Adresse fälschen und unbegrenzt raten.

In Docker kann sich diese Adresse ändern, also gib dem Netz einen festen Bereich:

- **Proxy auf dem Host, Blunderbase in Docker:** Vertrau dem Gateway des Netzes. Sicher ist das nur, wenn
  der Port auf `127.0.0.1` liegt; sonst können auch Fremde von dieser Adresse kommen.

    ```yaml
    services:
      blunderbase:
        ports:
          - "127.0.0.1:8765:8765"
        environment:
          FORWARDED_ALLOW_IPS: 10.87.65.1
    networks:
      default:
        ipam:
          config:
            - subnet: 10.87.65.0/24
              gateway: 10.87.65.1
    ```

    Mit `docker run` legst du erst das Netz an
    (`docker network create --subnet 10.87.65.0/24 --gateway 10.87.65.1 blunderbase`) und ergänzt dann
    `--network blunderbase -e FORWARDED_ALLOW_IPS=10.87.65.1`.

- **Proxy in einem anderen Container:** Gib dem Proxy eine feste Adresse, vertrau nur dieser, und nimm
  `ports:` bei Blunderbase weg. Der Block `networks:` am Ende ist derselbe wie oben.

    ```yaml
    services:
      proxy:
        networks:
          default:
            ipv4_address: 10.87.65.10
      blunderbase:
        # kein ports: – nur der Proxy spricht mit ihm
        environment:
          FORWARDED_ALLOW_IPS: 10.87.65.10
    ```

Starte Blunderbase neu und melde dich noch einmal an. Im Log steht zu jeder Anfrage die Adresse. Ist es
deine und nicht die des Proxys, stimmt die Einstellung.

**`BLUNDERBASE_CROSS_ORIGIN_ISOLATION`** ist von Haus aus an und schickt `Cross-Origin-Opener-Policy` und
`Cross-Origin-Embedder-Policy` mit. Reich beide Header unverändert durch, sonst wird
[Stockfish im Browser](engines.md#the-engine-in-your-browser) langsam oder startet gar nicht.

## Eine öffentliche Demo, schreibgeschützt { #a-read-only-public-demo }

Du kannst allen eine erfundene Bibliothek zeigen, ohne Passwort, so wie `demo.blunderbase.org`. **Nimm
dafür nur eine Datenbank, die `blunderbase demo create` gebaut hat, nie deine echte:** Im Demo-Modus kann
jeder alles lesen. Änderungen, Downloads der ganzen Bibliothek und `/mcp` sind gesperrt.

1. Bau sie dort, wo deine echte Bibliothek liegt. Namen und andere Angaben, die jemanden verraten,
   werden erfunden; Zugangsdaten und Notizen werden nicht kopiert. Heraus kommt `demo.db` im
   Datenordner.

    ```bash
    blunderbase demo create --games 3000
    ```

2. Hol dir
   [`docker-compose.demo.yml`](https://github.com/philphilphil/blunderbase/blob/main/docker/docker-compose.demo.yml).
   Die Datei rechnet mit Traefik in einem Netz namens `gateway`; ändere den Hostnamen und bei einem
   anderen Proxy auch Labels und Netz. Dann starte sie und kopier die Datenbank hinein:

    ```bash
    docker compose -f docker-compose.demo.yml up -d
    docker cp demo.db blunderbase-demo:/data/demo.db
    docker restart blunderbase-demo
    ```

3. Die Regeln für den Proxy gelten auch hier, vor allem die beiden `Cross-Origin`-Header: Besucher
   analysieren mit Stockfish in ihrem eigenen Browser.

Zum Auffrischen baust du die Datenbank mit `--force` neu und wiederholst die letzten beiden Befehle.
Unter [allen Optionen](cli.md#demo) von `demo create` ist auch eine für deine eigenen Runner.
