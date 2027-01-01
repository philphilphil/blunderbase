/**
 * Which panes on the desktop Game page the reader has folded away (`engine`, `moves`, `notes`,
 * `evalGraph`).
 *
 * The moves and the notes stand side by side and have each other's room, so one of the two is
 * always open: folding one unfolds the other.
 *
 * A per-browser reading preference like `evalGraphPrefs.ts` and stored the same way — a
 * localStorage blob behind `useSyncExternalStore`, sanitised field by field so a stale or
 * hand-edited entry degrades to the default (every pane open) rather than throwing.
 */
import { useSyncExternalStore } from 'react'

export type GamePane = 'engine' | 'moves' | 'notes' | 'evalGraph'

export type CollapsedPanes = Record<GamePane, boolean>

export const COLLAPSED_PANES_DEFAULTS: CollapsedPanes = {
  engine: false,
  moves: false,
  notes: false,
  evalGraph: false,
}

export const COLLAPSED_PANES_KEY = 'blunderbase.collapsedPanes'

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitize(raw: unknown): CollapsedPanes {
  const record = isRecord(raw) ? raw : {}
  return {
    engine: record.engine === true,
    moves: record.moves === true && record.notes !== true,
    notes: record.notes === true,
    evalGraph: record.evalGraph === true,
  }
}

function readPrefs(): CollapsedPanes {
  const store = storage()
  if (!store) return COLLAPSED_PANES_DEFAULTS
  try {
    const raw = store.getItem(COLLAPSED_PANES_KEY)
    if (!raw) return COLLAPSED_PANES_DEFAULTS
    return sanitize(JSON.parse(raw) as unknown)
  } catch {
    return COLLAPSED_PANES_DEFAULTS
  }
}

let cache: CollapsedPanes | null = null
const listeners = new Set<() => void>()

function snapshot(): CollapsedPanes {
  if (cache === null) cache = readPrefs()
  return cache
}

function write(next: CollapsedPanes): void {
  cache = sanitize(next)
  const store = storage()
  try {
    store?.setItem(COLLAPSED_PANES_KEY, JSON.stringify(cache))
  } catch {
    // Quota or a private window: the change still holds for this session.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== COLLAPSED_PANES_KEY) return
    cache = readPrefs()
    for (const each of listeners) each()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setPaneCollapsed(pane: GamePane, collapsed: boolean): void {
  const now = snapshot()
  if (now[pane] === collapsed) return
  const beside = pane === 'moves' ? 'notes' : pane === 'notes' ? 'moves' : null
  write({ ...now, ...(collapsed && beside ? { [beside]: false } : {}), [pane]: collapsed })
}

/** Test seam: forget what was read, so the next read hits storage again. */
export function resetCollapsedPanes(): void {
  cache = null
  for (const listener of listeners) listener()
}

export function useCollapsedPanes(): CollapsedPanes {
  return useSyncExternalStore(subscribe, snapshot, () => COLLAPSED_PANES_DEFAULTS)
}
