# Your AI assistant

## What is the AI / MCP page? { #what-is-the-assistant-page }

Blunderbase includes no AI of its own. **Settings › AI / MCP** is where you connect the
one you already use: any client that speaks MCP. Blunderbase serves streamable HTTP at
`/mcp` on the same address your browser is on, so the assistant reads the database the app
reads — your games, not generalities. **AI / MCP** is listed under **Settings** in the
sidebar, and in the command palette, once the assistant is switched on.

The assistant is off on a new installation. While it is off, `/mcp` turns every client
away, no key can be minted, and there is no **AI / MCP** page. Switch **AI assistant** on
under **Settings › General › Features**, see [Features](settings.md#features), and the page appears
under Settings. It takes effect at once, without a restart. Switching it
off again keeps the keys you minted; they work again once it is back on.

## Mint a key

Under **Bearer keys**, give a key a name and press **Create**. The secret is shown once, so
copy it with **Copy key** before pressing **Done**. Mint one per client. **Revoke…** on a
key asks first, and **Revoke** in its place takes that one key back.
Your browser password is not accepted for MCP.

## Connect a client

The page prints ready-made snippets carrying the key you just minted: a one-line command
for Claude Code, two lines for Codex, and JSON for any other client. The **Copy** button
beside each (**Copy command**, **Copy commands**, **Copy config**) copies exactly that
block.

## In the desktop app

The desktop application has the same **AI / MCP** page, and its snippets carry the
address the app runs on, `http://127.0.0.1:<port>/mcp`. Two things are different from a
server installation, and the page says both:

- **It answers only while the app is open.** Quit Blunderbase and your assistant loses
  the connection until you start it again.
- **Only this computer can reach it.** `127.0.0.1` is the computer's own address; nothing
  on your network or the internet gets through to it.

The app keeps its port from one launch to the next, so a client you set up once keeps
working. If another program has taken that port by the time Blunderbase starts, the app
picks a new one. **AI / MCP** then shows the new address, and every client needs it in
place of the old one; the key stays valid.

Which clients can use it:

- **Claude Code and Codex** run on your computer and speak streamable HTTP, so they connect
  to the address directly: the snippets on the page work as they are.
- **An assistant that runs on the web** — a connector on claude.ai, ChatGPT in the
  browser — connects from its provider's servers, never from your computer, so it cannot
  reach a `127.0.0.1` address at all. For one of those you need a server or Docker
  installation it can reach over the internet; see [Install](../operate/install.md) and
  [Deploy behind a reverse proxy](../operate/deploy.md).
- **The Claude desktop app** cannot take the address as a connector either: Claude's
  custom connectors are reached from Anthropic's servers, including in the desktop app.
  What runs on your computer are the servers in its config file,
  `claude_desktop_config.json`, and those are programs Claude starts itself, not URLs, so
  the JSON the page prints does not go there. A small bridge called `mcp-remote` is such a
  program: Claude starts it, and it passes everything on to Blunderbase. It needs
  [Node.js](https://nodejs.org/). Open the file from Claude's **Settings → Developer → Edit
  Config** and add:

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

  Put in the port from **AI / MCP** and a key you minted there, then quit and restart
  Claude. The key sits in `env` rather than in the arguments because Claude on Windows
  does not pass spaces inside an argument through intact.

## What can the assistant do? { #what-can-the-coach-do }

It searches your games, opens one, finds positions, reads the opening explorer and the
Lichess reference databases, reports statistics, writes and searches notes, queues
analysis and reports on the queue. It can also put a game or a position on the
[Board](board.md) so you both look at the same thing, and it reads back what you played
there yourself. Asked for your worst recent moments, it can keep to one
[kind of blunder](stats.md#what-kind-of-blunder), such as hung pieces. It can also go through
every blunder behind a number on [Stats](stats.md#open-the-blunders-behind-a-row), for example
all your knight blunders in endgames (`find_blunders`).

Your assistant is only offered the tools of the features you have switched on under
[Settings › General › Features](settings.md#features). While a feature is off, its tools are not on
the list your assistant reads, the instructions it gets on connecting leave that feature
out, and a client that still asks for one of them, from a list it read earlier, is told
which switch brings it back. Throwing a switch takes effect on your assistant's next
request, with no restart; it may need to reconnect before it reads the new list.

| Switch | Tools offered only while it is on |
|---|---|
| **Repertoire** | `get_repertoire`, `add_repertoire_line`, `set_repertoire_comment`: reading your two repertoires, adding a line to one and writing the comment on a move |

Every other tool is always offered, including the Board's. **Correspondence** has no
tools of its own: your assistant reads a correspondence game like any other game.

A note it writes with `save_note` can carry [symbols](game.md#symbols) and
[arrows](game.md#arrows-and-circles) like yours, and `search_notes` finds notes by symbol, so
"go through every move I marked `??` this month" works.

It knows your [collections](collections.md). `list_collections` names them with their
counts and rules, and `add_to_collection` and `remove_from_collection` put games in and take
them out, by the collection's name or its number. `search_games`, `get_last_games`,
`get_stats`, `find_blunders` and `opening_explorer` each take a `collection` too, so "how is my league season
going?" is answered from that collection's games alone. Like the list a collection's card
opens,
`search_games` lists every game in it, a reference game you put in by hand too; the others
keep to your own games in it, as Stats does. `search_games`, `get_last_games`,
`get_stats` and `find_blunders` also take `rated`, for rated or casual games only. Making, renaming or deleting a collection is yours, in the app.

## What it cannot do

Anything that means handling a secret or reshaping the installation. `runners_status`
tells it which engine hosts are connected and what the backlog is waiting on, but
registering or revoking a runner is yours. It never changes engines, keys or settings.

## The read-only demo

An installation running as the public demo answers every read and refuses every write, so
an assistant pointed at it can look but not import, note or analyse.
