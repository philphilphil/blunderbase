# Your AI assistant

## What is the AI / MCP page? { #what-is-the-assistant-page }

Blunderbase has no AI of its own. Under **Settings › AI / MCP** you connect the assistant you already use, as
long as it speaks MCP. It can then answer from your own games.

The page appears once you switch on **AI assistant** under
[Settings › General › Features](settings.md#features). If you switch it off again, no assistant gets in, but
your keys are kept.

## Mint a key

![The list of keys, with the field for a new one below it](../assets/shots/assistant-keys.webp)

1. A name. Use one key for each assistant, so you can revoke them separately.
2. **Create** shows the key. Copy it right away, it is shown only once.
3. **Revoke…** locks that assistant out.

Treat a key like a password: with it, anyone who can reach your Blunderbase can read your games and notes and
[change some things](#what-can-the-coach-do).

## Connect a client

The page has ready-made commands for Claude Code and Codex, and a configuration for other clients. Copy
them before you press **Done** and your new key is already in them.

An assistant that runs on the web, such as claude.ai or ChatGPT in the browser, can only connect to a server
it can [reach over the internet](../operate/deploy.md).

## In the desktop app

Your assistant can only connect while Blunderbase is open, and only from the same computer. Claude Code and
Codex work with the commands on the page; assistants on the web do not work. If the connection fails one day,
check whether the address on the page has changed.

The Claude desktop app needs a small helper, which requires [Node.js](https://nodejs.org/). In Claude, open
**Settings → Developer → Edit Config** and add this, with the port from the **AI / MCP** page and your key:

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

Then quit Claude and start it again.

## What can the assistant do? { #what-can-the-coach-do }

Ask it about your games, openings, statistics and notes, for example:

- "What were my worst blunders this month?"
- "How is my league season going?", if you have a [collection](collections.md) for it
- "Go through every move I marked `??`."

It can also write notes, save lines, import model games, queue analyses or clear the queue, and add games to
collections or take them out. With the [repertoire](repertoire.md) switched on, it can add lines and comments
there. And it can show you positions on the [Board](board.md#with-the-ai-assistant).

## What it cannot do

It cannot delete games or notes, and it cannot change engines, keys or settings.
