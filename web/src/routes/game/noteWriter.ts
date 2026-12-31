/**
 * What is being written on the moves of this game, between the reader's hands and the server.
 *
 * A note used to be saved from one place, the text box, when focus left it. Now a symbol is a
 * press, an arrow is a drag on the board and the text is still a blur, and any of them may be
 * the first thing on a move or follow the last by a fraction of a second. Each is a write to
 * the *same* note, so they cannot each go out on their own: two that both find no note yet
 * would create two.
 *
 * So every place written on has one entry here, and an entry has at most one request on its
 * way. What is changed meanwhile waits in it and goes out as one more write when the first has
 * been answered, by which time the note has an id. Until the game's own payload has caught up,
 * the entry is what the screen reads (`view`), which is why a press shows at once.
 *
 * A note with nothing left on it is deleted rather than stored empty. Tags are something: a
 * reader who empties the text to write it anew keeps them, and the note. One that failed to save
 * keeps what was written and says so; the next write on it sends everything again.
 *
 * Kept free of React and of the query client, so the order of things is testable with plain
 * promises (`./noteWriter.test`).
 */
import { ApiError } from '@/lib/api/client'
import type { NoteCreate, NoteShape, NoteUpdate } from '@/lib/api/types'

import type { GameNote } from './gameModel'
import { targetPlace, type NoteTarget } from './notesModel'

export interface NoteContent {
  text: string
  tags: string[]
  symbols: string[]
  shapes: NoteShape[]
}

export interface NoteView extends NoteContent {
  /** The note this is, or null while nothing is stored here. */
  id: number | null
  pending: boolean
  error: Error | null
}

export type NotePatch = Partial<NoteContent> | ((current: NoteView) => Partial<NoteContent>)

/** The requests, as promises, so one can be waited for before the next. */
export interface NoteApi {
  save: (body: NoteCreate) => Promise<SavedNote>
  update: (id: number, body: NoteUpdate) => Promise<SavedNote>
  remove: (id: number) => Promise<unknown>
  /**
   * A write was refused. The entry keeps the error for the box to show, but the box shows the
   * place it is on now, and a save that goes out as the reader steps on fails behind their back.
   */
  failed?: (target: NoteTarget, error: Error) => void
}

type SavedNote = Pick<GameNote, 'id' | 'text' | 'tags' | 'symbols' | 'shapes' | 'updated_at'>

interface Entry {
  place: string
  target: NoteTarget
  id: number | null
  /** Whether the note's move is gone (`GameNote.stray`), when tags alone do not keep it. */
  stray: boolean
  /** The note this place had until it was deleted; the payload may still carry it. */
  gone: number | null
  /** What the server holds, as last heard. */
  base: NoteContent
  /** What has been changed since. Never empty of a failed write. */
  wanted: Partial<NoteContent>
  savedAt: number
  busy: boolean
  error: Error | null
  created?: (note: SavedNote) => void
}

const EMPTY: NoteContent = { text: '', tags: [], symbols: [], shapes: [] }

const contentOf = (note: SavedNote | GameNote | null): NoteContent =>
  note
    ? {
        text: note.text,
        tags: note.tags ?? [],
        symbols: note.symbols ?? [],
        shapes: note.shapes ?? [],
      }
    : EMPTY

/** Tags alone say nothing about a move, so they do not start a note. They do keep one. */
export const isBlank = (content: NoteContent): boolean =>
  !content.text.trim() && content.symbols.length === 0 && content.shapes.length === 0

const isMissing = (error: unknown): boolean => error instanceof ApiError && error.status === 404

/**
 * Whether a stored note at the place of an unsaved entry is the one its changes are now for:
 * somebody else wrote here first, or a save whose answer was lost had arrived after all.
 */
const adopts = (entry: Entry, note: GameNote): boolean =>
  entry.id === null && !entry.busy && entry.gone !== note.id

const sameValue = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

export class NoteWriter {
  private entries: Entry[] = []
  private listeners = new Set<() => void>()
  private version = 0
  private api: NoteApi | null = null

  connect(api: NoteApi): void {
    this.api = api
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Changes with every change here: what a component watches. */
  snapshot = (): number => this.version

  /** The note at `target` as the reader has it: the stored one with their changes over it. */
  view(target: NoteTarget, note: GameNote | null): NoteView {
    const entry = this.find(target, note)
    if (!entry) return { ...contentOf(note), id: note?.id ?? null, pending: false, error: null }
    if (note && adopts(entry, note)) {
      return { ...contentOf(note), ...entry.wanted, id: note.id, pending: false, error: entry.error }
    }
    // Nothing of the reader's is waiting, and the payload is at least as new as the last save.
    const settled = !entry.busy && !entry.error && Object.keys(entry.wanted).length === 0
    if (settled && note && note.id === entry.id && Date.parse(note.updated_at) >= entry.savedAt) {
      return { ...contentOf(note), id: note.id, pending: false, error: null }
    }
    return {
      ...entry.base,
      ...entry.wanted,
      id: entry.id,
      pending: entry.busy,
      error: entry.error,
    }
  }

  /** Resolves once nothing is on its way, for whoever is about to ask the server what it holds. */
  idle(): Promise<void> {
    const resting = () => !this.entries.some((entry) => entry.busy)
    if (resting()) return Promise.resolve()
    return new Promise((resolve) => {
      const stop = this.subscribe(() => {
        // Looked at a moment later: an answered entry may have one more write to send.
        queueMicrotask(() => {
          if (!resting()) return
          stop()
          resolve()
        })
      })
    })
  }

  /** Whether something written here is still between the reader and the payload. */
  holds(target: NoteTarget): boolean {
    const place = targetPlace(target)
    return this.entries.some((entry) => entry.place === place)
  }

  write(
    target: NoteTarget,
    note: GameNote | null,
    patch: NotePatch,
    created?: (note: SavedNote) => void,
  ): void {
    const current = this.view(target, note)
    const next = typeof patch === 'function' ? patch(current) : patch
    const changed = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) => !sameValue(value, current[key as keyof NoteContent]),
      ),
    ) as Partial<NoteContent>
    let entry = this.find(target, note)
    // A failed write is sent again by saving again, whether or not anything was changed.
    if (Object.keys(changed).length === 0 && !entry?.error) return
    if (!entry) {
      entry = {
        place: targetPlace(target),
        target,
        id: note?.id ?? null,
        stray: false,
        gone: null,
        base: contentOf(note),
        wanted: {},
        savedAt: 0,
        busy: false,
        error: null,
      }
      this.entries.push(entry)
    } else if (note && adopts(entry, note)) {
      entry.id = note.id
      entry.gone = null
      entry.base = contentOf(note)
    } else if (!entry.busy && Object.keys(entry.wanted).length === 0) {
      // Whatever the payload has brought since the last write is what this one is made on.
      const { id: _id, pending: _pending, error: _error, ...base } = current
      entry.base = base
    }
    entry.target = target
    entry.stray = note?.stray ?? false
    entry.wanted = { ...entry.wanted, ...changed }
    entry.created = created
    this.changed()
    void this.send(entry)
  }

  /** Take the note off this place, whatever is on it. */
  clear(target: NoteTarget, note: GameNote | null): void {
    this.write(target, note, { ...EMPTY })
  }

  /**
   * The payload has just been read again, so it knows everything that was answered before it
   * was. Forgetting those here is what lets a note deleted or rewritten elsewhere show as that.
   * `place` says that only what is there has been read (`targetPlace`).
   */
  caughtUp(place?: string): void {
    const left = this.entries.filter(
      (entry) =>
        (place !== undefined && entry.place !== place) ||
        entry.busy || entry.error || Object.keys(entry.wanted).length > 0,
    )
    if (left.length === this.entries.length) return
    this.entries = left
    this.changed()
  }

  /** The entry for this note, or for this place while the note has no id yet. */
  private find(target: NoteTarget, note: GameNote | null): Entry | undefined {
    const place = targetPlace(target)
    return this.entries.find((entry) =>
      note && entry.id !== null ? entry.id === note.id : entry.place === place,
    )
  }

  private async send(entry: Entry): Promise<void> {
    if (entry.busy || !this.api || Object.keys(entry.wanted).length === 0) return
    const sent = entry.wanted
    const full: NoteContent = { ...entry.base, ...sent }
    const { id, target } = entry
    // Nothing worth a note: a tag typed before the first word waits for the word, and a first
    // write that failed and has since been taken back is not a failure any more.
    if (isBlank(full) && id === null) {
      entry.wanted = full.tags.length > 0 ? { tags: full.tags } : {}
      entry.error = null
      this.changed()
      return
    }
    entry.busy = true
    entry.error = null
    this.changed()
    try {
      if (isBlank(full) && (full.tags.length === 0 || entry.stray)) {
        await this.api.remove(id!).catch((error: unknown) => {
          // Deleted somewhere else already, which is what was asked for.
          if (!isMissing(error)) throw error
        })
        entry.gone = id
        entry.id = null
        entry.base = EMPTY
      } else {
        const saved =
          id === null
            ? await this.api.save({
                ...full,
                game_id: target.gameId ?? undefined,
                // Both absent on a note about the game entire: that is what makes it one.
                fen: target.fen ?? undefined,
                ply: target.ply ?? undefined,
                line: target.line,
                source: 'web',
                keep_board: target.keepsBoard,
              })
            : await this.api.update(id, sent)
        entry.id = saved.id
        entry.gone = null
        entry.base = contentOf(saved)
        entry.savedAt = Date.parse(saved.updated_at)
        if (id === null) entry.created?.(saved)
      }
      // Only what was sent has been answered; anything changed since is still to go.
      entry.wanted = Object.fromEntries(
        Object.entries(entry.wanted).filter(
          ([key, value]) => value !== sent[key as keyof NoteContent],
        ),
      ) as Partial<NoteContent>
      entry.busy = false
      this.changed()
      void this.send(entry)
    } catch (error) {
      entry.busy = false
      if (id !== null && isMissing(error)) {
        // Deleted somewhere else while it was being written on. The words are the reader's, so
        // they become a new note, and never go to the old id again: SQLite hands those out
        // a second time, and it may be another note by then.
        entry.gone = id
        entry.id = null
        entry.wanted = { ...entry.base, ...entry.wanted }
        entry.base = EMPTY
        void this.send(entry)
        return
      }
      entry.error = error instanceof Error ? error : new Error(String(error))
      this.changed()
      this.api.failed?.(target, entry.error)
    }
  }

  private changed(): void {
    this.version += 1
    for (const listener of this.listeners) listener()
  }
}
