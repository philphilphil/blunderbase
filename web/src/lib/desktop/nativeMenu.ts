import type * as React from 'react'
import { useCallback, useEffect, useRef } from 'react'

import { keepsWebviewMenu } from './contextMenu'
import { askNatively, hasNativeBridge } from './nativeBridge'

/**
 * A menu as the shell reads it (`context_menu.rs`): items with an id and a label already
 * translated, separators, and submenus one level deep. `checked` makes an item one with a
 * tick, on or off; left out, the item has none.
 */
export type NativeMenuItem =
  | { type: 'item'; id: string; label: string; enabled?: boolean; checked?: boolean }
  | { type: 'separator' }
  | { type: 'submenu'; label: string; enabled?: boolean; items: NativeMenuItem[] }

/** Items, separators and submenus together, nested ones counted: the shell's own cap. */
export const MAX_MENU_ENTRIES = 64

function countEntries(items: readonly NativeMenuItem[]): number {
  return items.reduce(
    (sum, item) => sum + 1 + (item.type === 'submenu' ? countEntries(item.items) : 0),
    0,
  )
}

/**
 * Pops a native menu up at the pointer and resolves with the id of the item chosen, or null
 * when it was dismissed — or when there is no shell to ask, or the shell could not show it.
 * The shell holds the request open while the menu is up (see `context_menu.rs` for why), so
 * this resolves when the menu closes and never stays pending past that.
 */
export async function showNativeContextMenu(items: readonly NativeMenuItem[]): Promise<string | null> {
  if (items.length === 0 || countEntries(items) > MAX_MENU_ENTRIES) return null
  const answer = await askNatively('context-menu', { items })
  if (typeof answer !== 'object' || answer === null || !('chosen' in answer)) return null
  return typeof answer.chosen === 'string' ? answer.chosen : null
}

/** A command in a row's menu: its words, and what choosing it does. */
export interface MenuCommand {
  label: string
  run: () => void
  enabled?: boolean
  /** A tick beside it, on or off; left out, none. */
  checked?: boolean
}

export interface MenuSubmenu {
  label: string
  items: MenuEntry[]
  enabled?: boolean
}

/**
 * One line of a row's menu. `false` and `null` are lines that do not apply to this row —
 * so a menu can be written as one list with its conditions inline — and are dropped, along
 * with the separators that would be left doubled or hanging at either end.
 */
export type MenuEntry = MenuCommand | MenuSubmenu | 'separator' | false | null | undefined

function isSubmenu(entry: MenuCommand | MenuSubmenu): entry is MenuSubmenu {
  return 'items' in entry
}

/**
 * The page's menu as the shell's, with the commands kept here by the ids handed out: the
 * shell only ever sees words and ids, and what runs is decided on this side.
 */
function toNative(entries: readonly MenuEntry[], commands: Map<string, () => void>): NativeMenuItem[] {
  const items: NativeMenuItem[] = []
  for (const entry of entries) {
    if (!entry) continue
    if (entry === 'separator') {
      if (items.length > 0 && items.at(-1)!.type !== 'separator') items.push({ type: 'separator' })
      continue
    }
    if (isSubmenu(entry)) {
      const children = toNative(entry.items, commands)
      if (children.length === 0) continue
      items.push({ type: 'submenu', label: entry.label, enabled: entry.enabled ?? true, items: children })
      continue
    }
    const id = String(commands.size)
    commands.set(id, entry.run)
    items.push({
      type: 'item',
      id,
      label: entry.label,
      enabled: entry.enabled ?? true,
      ...(entry.checked === undefined ? {} : { checked: entry.checked }),
    })
  }
  if (items.at(-1)?.type === 'separator') items.pop()
  return items
}

/** Shows a row's menu and runs the command chosen, if one was. */
export async function runContextMenu(entries: readonly MenuEntry[]): Promise<void> {
  const commands = new Map<string, () => void>()
  const chosen = await showNativeContextMenu(toNative(entries, commands))
  if (chosen !== null) commands.get(chosen)?.()
}

/**
 * A right-click menu for the rows of a list, in the desktop app.
 *
 * In the shell a right-click on a row is what it is on a Finder or Explorer row: a native
 * menu of what can be done with that row, at the pointer. `build` says what, for the row
 * right-clicked; it runs at the moment of the click, so it may also move the selection
 * (the games list selects a row right-clicked outside the selection, the platform rule)
 * and its commands close over the state it saw. It reuses the list's own handlers — the
 * menu is a second way to the same commands, never a command of its own.
 *
 * Returns undefined with no native bridge, and a row then binds nothing: in a browser the
 * browser's own menu is untouched. Inside the shell it stands down where the webview's
 * menu is the useful one — in a field, over a text selection (`keepsWebviewMenu`) — and
 * everywhere else cancels it, as `installDesktopContextMenu` would have, before asking the
 * shell. The handler is stable, so a memoised row is not re-rendered by it.
 */
export function useRowContextMenu<T>(
  build: (row: T) => readonly MenuEntry[],
): ((row: T, event: React.MouseEvent) => void) | undefined {
  const latest = useRef(build)
  useEffect(() => {
    latest.current = build
  })
  const open = useCallback((row: T, event: React.MouseEvent) => {
    if (event.defaultPrevented || keepsWebviewMenu(event.nativeEvent)) return
    event.preventDefault()
    void runContextMenu(latest.current(row))
  }, [])
  return hasNativeBridge() ? open : undefined
}
