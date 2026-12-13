/**
 * Where the owner last stood on a screen that is walked, so going back to it goes back
 * *there*.
 *
 * The Explorer and the Repertoire keep the line, the colour and every filter in the URL,
 * which makes a position a link — and made the rail forget it, because the rail's link is
 * the bare path. Walking ten moves into a line, looking something up in Games and coming
 * back to the start position was the result. The Board never had the problem only because
 * its position lives on the server.
 *
 * So the query of the last visit is kept per path, and every way *to* such a screen that
 * names no position of its own — the rail, ⌘3, the palette — goes through `placeFor`. A
 * link that does name one (a game's "Open in explorer", a note's position) is left alone:
 * it says where it goes.
 *
 * Asking for the screen you are already on gets the bare path. That is the reset — the
 * rail entry pressed twice is the start position — and it is what keeps the memory from
 * being a trap.
 *
 * `sessionStorage`, so it is per tab and gone with it: two tabs are two walks, and a line
 * from last week turning up on a fresh start would be a surprise rather than a memory.
 */
const KEY = 'bb.lastPlace'

/** The screens that are walked. Everything else opens where it always opens. */
const PLACES: readonly string[] = ['/explorer', '/repertoire']

function read(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** Note where the owner stands. Called on every location change; a no-op off the list. */
export function rememberPlace(pathname: string, search: string): void {
  if (!PLACES.includes(pathname)) return
  try {
    const places = read()
    if (search && search !== '?') places[pathname] = search
    else delete places[pathname]
    sessionStorage.setItem(KEY, JSON.stringify(places))
  } catch {
    // Storage that refuses (private mode, a full quota) costs the memory and nothing else.
  }
}

/**
 * The address a bare link to `path` should open: the last visit's, or `path` itself when
 * there was none, when the screen is not one that is walked, or when `here` is already it.
 */
export function placeFor(path: string, here: string): string {
  if (path === here || !PLACES.includes(path)) return path
  const search = read()[path]
  return typeof search === 'string' && search.startsWith('?') ? `${path}${search}` : path
}
