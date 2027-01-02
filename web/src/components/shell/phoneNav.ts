/**
 * Getting about on a phone: which screens have the tab bar, and the way back from the others.
 *
 * A screen with a board has no tabs. Its own tools stand at the foot of the window instead
 * (`ToolBar`'s `dock`), and the board is sized by the height that is left over, which a second
 * row would take from the one thing the screen is for. Two of those screens are
 * destinations of the app all the same (the Board is a tab itself, the Explorer is in the
 * sheet), so nothing on them says how to leave, and the titlebar gets a way back.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

/** The four places in the bar (owner, 2027-01-02). The rest of the rail is behind More. */
export const TABS: readonly string[] = ['/', '/games', '/board', '/notes']

/** Ending in a slash: the pages under it, and not the list they are opened from. */
const BOARDS = ['/board', '/explorer', '/repertoire', '/games/', '/correspondence/', '/reference/']

export function hasBoard(pathname: string): boolean {
  return BOARDS.some((board) =>
    board.endsWith('/') ? pathname.startsWith(board) && pathname !== board : pathname === board,
  )
}

/** A screen somebody was on, as far as it takes to go back to it. */
export interface Stop {
  pathname: string
  search: string
}

/**
 * The way here since the last screen with the bar, that one first.
 *
 * Not the browser's history: the Explorer and a game write every move into it, so a step back
 * there is a move taken back. And a screen that is already on the way is gone back to rather
 * than added again, or the Board and the Explorer would each lead back to the other for good.
 */
export function walk(trail: readonly Stop[], here: Stop): Stop[] {
  if (!hasBoard(here.pathname)) return [here]
  const at = trail.findIndex((stop) => stop.pathname === here.pathname)
  return [...(at < 0 ? trail : trail.slice(0, at)), here]
}

const NAMES: Record<string, MessageDescriptor> = {
  '': msg`Dashboard`,
  games: msg`Games`,
  collections: msg`Collections`,
  explorer: msg`Explorer`,
  repertoire: msg`Repertoire`,
  stats: msg`Stats`,
  notes: msg`Notes`,
  board: msg`Board`,
  correspondence: msg`Correspondence`,
  library: msg`Library`,
  analysis: msg`Analysis`,
  settings: msg`Settings`,
}
const ONE_GAME = msg`Game`

/** Where the way back leads from the end of this trail; null on a screen that has the bar. */
export function wayBack(trail: readonly Stop[]): { label: MessageDescriptor; to: string } | null {
  const here = trail.at(-1)
  if (!here || !hasBoard(here.pathname)) return null
  // Opened straight from a link or a reload, there is nothing behind it but the app's start.
  const stop = trail.at(-2) ?? { pathname: '/', search: '' }
  const [section = '', rest] = stop.pathname.split('/').slice(1)
  return {
    label: rest && /^(games|correspondence|reference)$/.test(section) ? ONE_GAME : (NAMES[section] ?? NAMES['']!),
    to: `${stop.pathname}${stop.search}`,
  }
}
