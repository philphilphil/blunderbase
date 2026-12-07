interface NativeBridgeConfig {
  port: number
  token: string
}

const STORAGE_KEY = 'blunderbase.native-bridge'
const HASH_PREFIX = '#bb-native='

function readConfig(): NativeBridgeConfig | null {
  const fromHash = window.location.hash.startsWith(HASH_PREFIX)
    ? window.location.hash.slice(HASH_PREFIX.length)
    : null
  const raw = fromHash ?? window.sessionStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  const [portText, token] = raw.split(':')
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65_535 || !/^[a-f0-9]{64}$/.test(token ?? '')) {
    return null
  }
  if (fromHash) {
    window.sessionStorage.setItem(STORAGE_KEY, raw)
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }
  return { port, token: token! }
}

const config = typeof window === 'undefined' ? null : readConfig()

async function send(path: string, payload: unknown): Promise<void> {
  if (!config) return
  try {
    await fetch(`http://127.0.0.1:${config.port}/native/${path}?token=${config.token}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  } catch {
    // Native feedback must never turn a completed import or analysis into a UI error.
  }
}

/**
 * A route the shell answers with JSON, such as the right-click menu (`nativeMenu.ts`), whose
 * answer is the item chosen. Null with no bridge, and on any failure: like `send`, nothing
 * the shell does or fails to do becomes a UI error.
 */
export async function askNatively(path: string, payload: unknown): Promise<unknown> {
  if (!config) return null
  try {
    const response = await fetch(`http://127.0.0.1:${config.port}/native/${path}?token=${config.token}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

export function hasNativeBridge(): boolean {
  return config !== null
}

/** The one request that turns the launch secret into an HTTP-only backend cookie. */
export function desktopBootstrapHeaders(): Record<string, string> {
  return config ? { 'x-blunderbase-desktop-token': config.token } : {}
}

/**
 * A link that leaves the page. The shell opens the manual in a second window of the app
 * and anything else in the person's browser — see `links.ts` for why the page asks.
 */
export function openNatively(url: string): Promise<void> {
  return send('open', { url })
}

export function sendNativeNotification(title: string, body: string): Promise<void> {
  return send('notify', { title, body })
}

/**
 * The theme preference, for the shell to paint the next launch's window and splash in —
 * see `useShellTheme` in `theme.ts` for why the page has to say.
 */
export function reportNativeTheme(theme: 'dark' | 'light' | 'system'): Promise<void> {
  return send('theme', { theme })
}

export function setNativeProgress(
  status: 'none' | 'normal' | 'indeterminate' | 'paused' | 'error',
  progress?: number,
): Promise<void> {
  return send('progress', { status, progress })
}
