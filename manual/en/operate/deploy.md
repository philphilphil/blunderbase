# Deploy behind a reverse proxy

Blunderbase serves everything on one port, `8765`, without encryption. If you want to reach it from
elsewhere, put a proxy with HTTPS in front of it, and publish the port only on `127.0.0.1`. Without
HTTPS the browser does not keep you signed in; for a private network there is
[an exception](install.md#signing-in-and-sessions).

If your proxy asks for a password of its own, let `/s/` through without one, or
[shared notes](../guide/notes.md#share-a-note) get no link preview.

## Three rules

The two examples below follow them already; any other proxy has to as well.

1. **Pass `Authorization` through untouched.** AI assistants sign in at `/mcp` with it.
2. **Do not buffer `/mcp`, and let WebSockets through** on `/events` and `/runner/ws`.
3. **Do not redirect `/mcp`**, not even to `/mcp/`.

## Caddy

```caddyfile
blunderbase.example.com {
	@stream path /mcp /events
	reverse_proxy @stream 127.0.0.1:8765 {
		flush_interval -1
	}

	reverse_proxy 127.0.0.1:8765
}
```

Caddy gets the certificate itself. If it runs as a container next to Blunderbase, write
`blunderbase:8765` instead of `127.0.0.1:8765`. If you add `encode`, leave out `/mcp` and `/events`.

## nginx

`/etc/nginx/snippets/blunderbase-proxy.conf`:

```nginx
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
# Replace, never append: the login limit is counted per address, and an appended
# header still carries whatever the client wrote into it.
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

	# Room for a large PGN file.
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

	# The WebSockets: the app itself, and runners.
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

If nginx is itself behind a CDN or another proxy, set up its `real_ip` module, so that `$remote_addr` is
the visitor and not that proxy.

## Check it

Sign in and reload the page. If you stay signed in, HTTPS works. For `/mcp`, switch on the assistant under
**Settings › General › Features**, create a key under **Settings › AI / MCP** and run:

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

| Instead you see | Cause |
|---|---|
| `301` or `307` | The proxy redirects `/mcp` (rule 3) |
| HTML | The proxy does not pass `/mcp` on under that path |
| `401` | The key is wrong or revoked, or the proxy drops the header (rule 1) |
| `403` with `assistant_disabled` | The assistant is switched off |
| `421` | `BLUNDERBASE_PUBLIC_URL` is missing; the server's log says what to set |
| Nothing, it hangs | The proxy buffers the answer (rule 2) |
| `502` or `504` after a minute | The proxy's read timeout is too short |

[Your AI assistant](../guide/assistant.md) shows how to connect one.

## Settings worth knowing

All settings are under [Configuration](configuration.md). Behind a proxy, three matter.

**`BLUNDERBASE_PUBLIC_URL`** is the address from outside, such as `https://blunderbase.example.com`. It
goes into [link previews](../guide/notes.md#share-a-note), into the `runner.yaml` for
[runners](runners.md) and into the [extension for Claude](../guide/assistant.md). Without Docker, `/mcp`
also needs it.

**`FORWARDED_ALLOW_IPS`** is the address of your proxy as Blunderbase sees it. Without it every visitor
looks like the proxy, and a stranger guessing passwords locks you out too. Sign in through the proxy and
look at the server's log (`docker logs blunderbase`): if the setting is missing, a line there says what
to set. **Never use `*` or the whole range of a Docker network:** then a stranger can fake their address
and guess without limit.

In Docker that address can change, so give the network a fixed range:

- **Proxy on the host, Blunderbase in Docker:** trust the gateway of the network. This is safe only with
  the port on `127.0.0.1`; otherwise strangers can come from that address too.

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

    With `docker run`, create the network first
    (`docker network create --subnet 10.87.65.0/24 --gateway 10.87.65.1 blunderbase`) and add
    `--network blunderbase -e FORWARDED_ALLOW_IPS=10.87.65.1`.

- **Proxy in another container:** give the proxy a fixed address, trust only that one, and remove
  `ports:` from Blunderbase. The `networks:` block at the end is the same as above.

    ```yaml
    services:
      proxy:
        networks:
          default:
            ipv4_address: 10.87.65.10
      blunderbase:
        # no ports: — only the proxy talks to it
        environment:
          FORWARDED_ALLOW_IPS: 10.87.65.10
    ```

Restart Blunderbase and sign in again. The log shows the address of every request; if it is yours and not
the proxy's, the setting is right.

**`BLUNDERBASE_CROSS_ORIGIN_ISOLATION`** is on by default and sends `Cross-Origin-Opener-Policy` and
`Cross-Origin-Embedder-Policy`. Pass both headers through untouched, or
[Stockfish in the browser](engines.md#the-engine-in-your-browser) becomes slow or does not start.

## A read-only public demo

You can show a made-up library to everyone, without a password, like `demo.blunderbase.org`. **Use only
a database that `blunderbase demo create` built, never your real one:** in demo mode anyone can read
everything. Changes, downloads of the whole library and `/mcp` are blocked.

1. Build it where your real library is. Names and other identifying details are invented; credentials and
   notes are not copied. The result is `demo.db` in the data folder.

    ```bash
    blunderbase demo create --games 3000
    ```

2. Get
   [`docker-compose.demo.yml`](https://github.com/philphilphil/blunderbase/blob/main/docker/docker-compose.demo.yml).
   It expects Traefik on a network called `gateway`; change the hostname and, for another proxy, the
   labels and network. Then start it and copy the database in:

    ```bash
    docker compose -f docker-compose.demo.yml up -d
    docker cp demo.db blunderbase-demo:/data/demo.db
    docker restart blunderbase-demo
    ```

3. The proxy rules above apply here too, above all the two `Cross-Origin` headers: visitors analyse with
   Stockfish in their own browser.

To refresh the demo, build a new database with `--force` and repeat the last two commands.
[All options](cli.md#demo) of `demo create` include one for your own runners.
