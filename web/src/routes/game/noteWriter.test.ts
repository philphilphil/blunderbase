/**
 * One place, one note: whatever order a sign, an arrow and a sentence arrive in, and however
 * slowly the server answers.
 */
import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/client'
import type { NoteCreate, NoteUpdate } from '@/lib/api/types'
import { toggleSymbol } from '@/lib/chess/noteSymbols'

import type { GameNote } from './gameModel'
import type { NoteTarget } from './notesModel'
import { NoteWriter } from './noteWriter'

const TARGET: NoteTarget = {
  kind: 'mainline',
  gameId: 10,
  ply: 8,
  fen: 'fen',
  line: null,
  label: '4…Bc5',
}
const ARROW = { orig: 'e2', dest: 'e4', brush: 'green' as const }

function note(over: Partial<GameNote> = {}): GameNote {
  return {
    id: 77,
    text: '',
    tags: [],
    symbols: [],
    shapes: [],
    ply: 8,
    created_at: '2026-12-27T10:00:00Z',
    updated_at: '2026-12-27T10:00:00Z',
    ...over,
  }
}

/** A server whose answers are given by hand, holding one note. */
function server() {
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = []
  let held = note()
  let clock = 0
  const answer = <T,>(value: () => T) =>
    new Promise<T>((resolve, reject) => {
      waiting.push({ resolve: () => resolve(value()), reject })
    })
  const stamp = () => new Date(Date.UTC(2026, 11, 27, 11, 0, (clock += 1))).toISOString()
  const api = {
    save: vi.fn((body: NoteCreate) =>
      answer(() => (held = note({ ...(body as Partial<GameNote>), id: 77, updated_at: stamp() }))),
    ),
    update: vi.fn((_id: number, body: NoteUpdate) =>
      answer(() => (held = { ...held, ...(body as Partial<GameNote>), updated_at: stamp() })),
    ),
    remove: vi.fn((_id: number) => answer(() => undefined)),
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    api,
    held: () => held,
    answer: async () => {
      waiting.shift()!.resolve()
      await flush()
    },
    refuse: async (error: string | Error) => {
      waiting.shift()!.reject(typeof error === 'string' ? new Error(error) : error)
      await flush()
    },
  }
}

function writerOn(api: ReturnType<typeof server>['api']) {
  const writer = new NoteWriter()
  writer.connect(api)
  return writer
}

describe('NoteWriter', () => {
  it('shows a change at once, and creates one note however many come before the answer', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { symbols: ['?'] })
    writer.write(TARGET, null, { shapes: [ARROW] })
    writer.write(TARGET, null, { text: 'Hung the knight.', tags: [] })
    expect(writer.view(TARGET, null)).toMatchObject({
      id: null,
      pending: true,
      symbols: ['?'],
      shapes: [ARROW],
      text: 'Hung the knight.',
    })
    expect(api.save).toHaveBeenCalledTimes(1)

    await answer()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.update).toHaveBeenCalledExactlyOnceWith(77, {
      shapes: [ARROW],
      text: 'Hung the knight.',
    })
    await answer()
    expect(writer.view(TARGET, null)).toMatchObject({ id: 77, pending: false, symbols: ['?'] })
  })

  it('does not lose a change made while the same thing was on its way', async () => {
    const { api, answer, held } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, (now) => ({ symbols: toggleSymbol(now.symbols, '!') }))
    writer.write(TARGET, null, (now) => ({ symbols: toggleSymbol(now.symbols, '→') }))
    await answer()
    await answer()
    expect(held().symbols).toEqual(['!', '→'])
  })

  it('recognises its own note when the payload brings it before the save has answered', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { text: 'one', tags: [] })
    // Over `/events`, ahead of the answer.
    writer.write(TARGET, note({ text: 'one' }), { symbols: ['!'] })
    await answer()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.update).toHaveBeenCalledExactlyOnceWith(77, { symbols: ['!'] })
  })

  it('keeps the new words over a payload that still has the old ones', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    const old = note({ text: 'old', updated_at: '2026-12-27T09:00:00Z' })
    writer.write(TARGET, old, { text: 'new' })
    await answer()
    expect(writer.view(TARGET, old).text).toBe('new')
    const later = note({ text: 'rewritten elsewhere', updated_at: '2026-12-28T09:00:00Z' })
    expect(writer.view(TARGET, later).text).toBe('rewritten elsewhere')
  })

  it('writes nothing for no change', () => {
    const { api } = server()
    const writer = writerOn(api)
    writer.write(TARGET, note({ text: 'same' }), { text: 'same', tags: [] })
    expect(api.update).not.toHaveBeenCalled()
  })

  it('deletes a note with nothing left on it, and starts a new one after that', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    const stored = note({ symbols: ['?'] })
    writer.write(TARGET, stored, { symbols: [] })
    expect(api.remove).toHaveBeenCalledExactlyOnceWith(77)
    await answer()
    // The payload still has it for a moment, and it does not come back.
    expect(writer.view(TARGET, stored)).toMatchObject({ id: null, symbols: [] })
    writer.write(TARGET, stored, { symbols: ['!'] })
    expect(api.save).toHaveBeenCalledTimes(1)
  })

  it('keeps a note and its tags when only the text is taken away', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    const stored = note({ text: 'Plan: b4-b5', tags: ['endgame'] })
    writer.write(TARGET, stored, { text: '', tags: ['endgame'] })
    expect(api.update).toHaveBeenCalledExactlyOnceWith(77, { text: '' })
    await answer()
    expect(api.remove).not.toHaveBeenCalled()
    // The bin takes the tags as well, and with them the note.
    writer.clear(TARGET, note({ tags: ['endgame'], updated_at: '2026-12-28T10:00:00Z' }))
    expect(api.remove).toHaveBeenCalledExactlyOnceWith(77)
  })

  it('deletes an emptied note whose move is gone, tags or not', () => {
    const { api } = server()
    const writer = writerOn(api)
    writer.write(TARGET, note({ text: 'solid', tags: ['plan'], stray: true }), { text: '' })
    expect(api.remove).toHaveBeenCalledExactlyOnceWith(77)
  })

  it('holds a tag back until there is something to tag', () => {
    const { api } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { text: '', tags: ['endgame'] })
    expect(api.save).not.toHaveBeenCalled()
    writer.write(TARGET, null, { symbols: ['?'] })
    expect(api.save).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['endgame'], symbols: ['?'], game_id: 10, ply: 8 }),
    )
  })

  it('keeps what a refused save was carrying, says so, and sends it with the next', async () => {
    const { api, answer, refuse, held } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { text: 'kept', tags: [] })
    await refuse('offline')
    expect(writer.view(TARGET, null)).toMatchObject({ text: 'kept', pending: false })
    expect(writer.view(TARGET, null).error?.message).toBe('offline')
    // The payload being read again is no reason to forget it.
    writer.caughtUp()
    writer.write(TARGET, null, { text: 'kept', tags: [] })
    await answer()
    expect(held().text).toBe('kept')
    expect(writer.view(TARGET, null).error).toBeNull()
  })

  it('says which place a refused save was for, since the box may be on another by then', async () => {
    const { api, refuse } = server()
    const failed = vi.fn()
    const writer = new NoteWriter()
    writer.connect({ ...api, failed })
    writer.write(TARGET, null, { text: 'kept' })
    await refuse('offline')
    expect(failed).toHaveBeenCalledExactlyOnceWith(
      TARGET,
      expect.objectContaining({ message: 'offline' }),
    )
  })

  it('is idle only when the last of several writes has been answered', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    await writer.idle()
    writer.write(TARGET, null, { text: 'one' })
    writer.write(TARGET, null, { text: 'two' })
    const idle = vi.fn()
    void writer.idle().then(idle)
    await answer()
    expect(idle).not.toHaveBeenCalled()
    await answer()
    expect(idle).toHaveBeenCalledTimes(1)
  })

  it('lets go once the payload has caught up, so a note deleted elsewhere is gone', async () => {
    const { api, answer } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { text: 'x', tags: [] })
    await answer()
    expect(writer.view(TARGET, null).id).toBe(77)
    writer.caughtUp()
    expect(writer.view(TARGET, null)).toMatchObject({ id: null, text: '' })
  })

  const missing = () => new ApiError(404, { error: 'not_found', detail: 'no such note' })

  it('forgets a failure when the change that failed is taken back', async () => {
    const { api, refuse } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { symbols: ['!'] })
    await refuse('offline')
    writer.write(TARGET, null, { symbols: [] })
    expect(writer.view(TARGET, null)).toMatchObject({ symbols: [], error: null })
    writer.caughtUp()
    expect(writer.holds(TARGET)).toBe(false)
  })

  it('writes a new note when the one being changed has been deleted elsewhere', async () => {
    const { api, answer, refuse } = server()
    const writer = writerOn(api)
    const old = note({ id: 5, text: 'mine', tags: ['pin'] })
    writer.write(TARGET, old, { symbols: ['?'] })
    await refuse(missing())
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: 'mine', tags: ['pin'], symbols: ['?'] }),
    )
    await answer()
    expect(api.update).toHaveBeenCalledTimes(1)
    expect(writer.view(TARGET, null)).toMatchObject({ id: 77, error: null })
  })

  it('takes a note that is already gone as deleted', async () => {
    const { api, refuse } = server()
    const writer = writerOn(api)
    writer.clear(TARGET, note({ text: 'x' }))
    await refuse(missing())
    expect(writer.view(TARGET, null)).toMatchObject({ id: null, text: '', error: null })
  })

  it('puts a waiting tag onto a note that somebody else writes here first', () => {
    const { api } = server()
    const writer = writerOn(api)
    writer.write(TARGET, null, { text: '', tags: ['endgame'] })
    const theirs = note({ id: 8, text: 'from the assistant' })
    expect(writer.view(TARGET, theirs)).toMatchObject({ id: 8, text: 'from the assistant' })
    writer.write(TARGET, theirs, { symbols: ['!'] })
    expect(api.save).not.toHaveBeenCalled()
    expect(api.update).toHaveBeenCalledExactlyOnceWith(8, { tags: ['endgame'], symbols: ['!'] })
  })

  it('keeps two moves of one line apart, and one move the same as the line grows', () => {
    const { api } = server()
    const writer = writerOn(api)
    const on = (ply: number, moves: string[]): NoteTarget => ({
      ...TARGET,
      kind: 'line',
      ply,
      line: { game_id: 10, base_ply: 7, moves },
    })
    writer.write(on(8, ['e2e4']), null, { symbols: ['!'] })
    expect(writer.view(on(8, ['e2e4', 'e7e5']), null).symbols).toEqual(['!'])
    expect(writer.view(on(9, ['e2e4', 'e7e5']), null).symbols).toEqual([])
    expect(writer.view(on(8, ['d2d4']), null).symbols).toEqual([])
  })
})
