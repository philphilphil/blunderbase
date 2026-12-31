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
[change some things](#what-can-the-assistant-do).

## Connect a client

The page has ready-made commands for Claude Code and Codex, and a configuration for other clients. Copy
them before you press **Done** and your new key is already in them.

An assistant that runs on the web, such as claude.ai or ChatGPT in the browser, can only connect to a server
it can [reach over the internet](../operate/deploy.md).

### The Claude app

What the page offers depends on the address you have open.

- **Download extension**, in the desktop app and on a home network: open the file, press **Install** in Claude
  and paste your key. If nothing opens, drag the file onto the **Extensions** page in Claude's settings.
- **An address to copy**, on a server with an [https address](../operate/deploy.md): add it in Claude as a
  [custom connector](https://claude.ai/customize/connectors). As the sign-in method choose **API key**, sent
  as **Authorization: Bearer**, and paste your key. This also works in Claude on the web and on your phone.

With the extension, start Blunderbase before Claude. If its address changes, enter the new one in the
extension's settings in Claude.

## In the desktop app

Your assistant can only connect while Blunderbase is open, and only from the same computer. The Claude app,
Claude Code and Codex work; assistants on the web do not. If the connection fails one day, check whether the
address on the page has changed.

## What can the assistant do? { #what-can-the-assistant-do }

Ask it about your games, openings, statistics and notes, for example:

- "What were my worst blunders this month?"
- "How is my league season going?", if you have a [collection](collections.md) for it
- "Show me my games with 1. e4 c5. Which openings cost me the most points?"
- "Where do my games leave my [repertoire](repertoire.md)?", if you have it switched on
- "Go through every move I marked `??`."

It can also write and edit notes, save lines, import model games, queue analyses or clear the queue, create
collections, and add games to them or take them out. With the [repertoire](repertoire.md)
switched on, it can add lines and comments there, choose the main move, and delete moves with everything after
them. And it can show you positions on the [Board](board.md#with-the-ai-assistant).

## What it cannot do

It cannot delete games or notes, and it cannot change engines, keys or settings.
