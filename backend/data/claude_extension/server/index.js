// The bridge inside the Claude app's extension: the app speaks MCP to a local process over
// stdin and stdout, Blunderbase speaks it over HTTP, and this hands each message across.
// No dependencies: Claude brings its own Node.js, and that has `fetch`.
//
// Blunderbase's transport is stateless, so every message is a POST of its own and a slow
// tool holds up nothing behind it. The one thing carried from call to call is the protocol
// version `initialize` settled on. A client that asks for the newer protocol without that
// handshake (`server/discover`) is told there is no such method and falls back to it.

const url = `${process.env.BLUNDERBASE_ADDRESS.trim().replace(/\/+$/, '').replace(/\/mcp$/, '')}/mcp`
const key = process.env.BLUNDERBASE_KEY.trim()
let protocolVersion = null

const write = (line) => process.stdout.write(`${line}\n`)

/** The lines of a text stream. Not `readline`: that also breaks at U+2028, which JSON may hold. */
async function* lines(chunks) {
  let rest = ''
  for await (const chunk of chunks) {
    const parts = (rest + chunk).split('\n')
    rest = parts.pop()
    yield* parts
  }
  yield rest
}

/** Why a response is no answer, in words the person reads in Claude. */
async function refusal(response) {
  if (response.status === 401) {
    return 'Blunderbase refused the key. Create a new one in Blunderbase under Settings › AI / MCP and enter it in the settings of this extension.'
  }
  // Blunderbase's own refusals carry a sentence, such as that the assistant is switched off.
  const { message } = await response.json().catch(() => ({}))
  if (message) return `Blunderbase refused: ${message}.`
  return `${url} answered with HTTP ${response.status}. Check the address in the settings of this extension.`
}

async function forward(line) {
  const { id } = JSON.parse(line)
  let answered = id === undefined // a notification gets no answer
  const fail = (message) => {
    if (!answered) write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } }))
  }
  const hand = (text) => {
    const message = JSON.parse(text)
    if (message.id === id) answered = true
    if (message.result?.protocolVersion) protocolVersion = message.result.protocolVersion
    write(text)
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      body: line,
      // A redirected POST would arrive as a GET, or without its key.
      redirect: 'manual',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(protocolVersion ? { 'mcp-protocol-version': protocolVersion } : {}),
      },
    })
    if (!response.ok) return fail(await refusal(response))
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      for await (const field of lines(response.body.pipeThrough(new TextDecoderStream()))) {
        const data = field.startsWith('data:') ? field.slice(5).trim() : ''
        if (data) hand(data)
      }
    } else {
      const text = (await response.text()).trim()
      if (text) hand(text)
    }
    fail(`${url} did not finish its answer.`)
  } catch (error) {
    const reason = error.cause?.code ?? error.message
    fail(`Blunderbase cannot be reached at ${url} (${reason}). Is it running?`)
  }
}

async function main() {
  process.stdin.setEncoding('utf8')
  for await (const line of lines(process.stdin)) {
    if (line.trim()) void forward(line.trim())
  }
}

void main()
