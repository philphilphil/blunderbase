import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { invalidationsFor } from '@/lib/events/invalidation'
import { resetOwnWrites, screenFrame } from '@/lib/events/ownWrites'
import { GAME_COLUMNS_KEY, readLocalColumns, writeLocalColumns } from '@/lib/games/demoColumns'
import { RuntimeCapabilitiesContext } from '@/lib/runtime/capabilities'
import { toast } from '@/lib/toast'

import { queryKeys } from './keys'
import {
  useAddEngine,
  useAddToCollection,
  useCollectionOverview,
  useDeleteEngine,
  useDeleteGames,
  useDeleteNote,
  useGameColumnsPref,
  usePositionKnowledge,
  useResetSyncedGames,
  useSaveAppSettings,
  useSaveGameColumns,
  useSetEngineRoles,
  useUpdateCollection,
  useUpdateEngine,
  useUpdateRepertoireMove,
} from './queries'
import {
  SERVER_CAPABILITIES,
  type AppSettings,
  type AppSettingsUpdate,
  type GameColumns,
} from './types'

const fake = vi.hoisted(() => ({
  addEngine: vi.fn(),
  addToCollection: vi.fn(),
  deleteEngine: vi.fn(),
  setEngineRoles: vi.fn(),
  updateEngine: vi.fn(),
  deleteGames: vi.fn(),
  deleteNote: vi.fn(),
  resetSyncedGames: vi.fn(),
  updateCollection: vi.fn(),
  getCollectionOverview: vi.fn(),
  getGameColumns: vi.fn(),
  saveGameColumns: vi.fn(),
  getPositionKnowledge: vi.fn(),
  updateRepertoireMove: vi.fn(),
  saveAppSettings: vi.fn(),
}))
vi.mock('./endpoints', () => fake)
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

const MOVED = invalidationsFor({ event: 'collections.changed', collection_id: 3, membership: true })
const MOVED_ABOUT = { id: 3, membership: true }

function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 }, mutations: { retry: false } },
  })
  const games = vi.fn(async () => 'rows')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return { client, games, wrapper }
}

beforeEach(() => resetOwnWrites())
afterEach(() => {
  vi.clearAllMocks()
  resetOwnWrites()
})

describe('collection writes', () => {
  it('refetch the games once for a membership change, and expect the socket to echo it', async () => {
    const { games, wrapper } = harness()
    fake.addToCollection.mockResolvedValue({ added: 2, collection: { id: 3 } })
    const { result } = renderHook(
      () => ({
        rows: useQuery({ queryKey: queryKeys.gameCards({}), queryFn: games }),
        add: useAddToCollection(),
      }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.rows.data).toBe('rows'))

    await act(() => result.current.add.mutateAsync({ collectionId: 3, gameIds: [1, 2] }))

    await waitFor(() => expect(games).toHaveBeenCalledTimes(2))
    // The frame the server sent for this write has nothing left to refresh.
    expect(screenFrame('collections.changed', MOVED, MOVED_ABOUT)).toEqual([])
  })

  it('leave the games alone, and expect no echo, when nothing moved', async () => {
    const { games, wrapper } = harness()
    fake.addToCollection.mockResolvedValue({ added: 0, collection: { id: 3 } })
    const { result } = renderHook(
      () => ({
        rows: useQuery({ queryKey: queryKeys.gameCards({}), queryFn: games }),
        add: useAddToCollection(),
      }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.rows.data).toBe('rows'))

    await act(() => result.current.add.mutateAsync({ collectionId: 3, gameIds: [1] }))

    expect(games).toHaveBeenCalledTimes(1)
    expect(screenFrame('collections.changed', MOVED, MOVED_ABOUT)).toEqual(MOVED)
  })

  it('refresh only the collections for a rename', async () => {
    const { games, wrapper } = harness()
    const lists = vi.fn(async () => ({ collections: [] }))
    fake.updateCollection.mockResolvedValue({ id: 3, name: 'Liga' })
    const { result } = renderHook(
      () => ({
        rows: useQuery({ queryKey: queryKeys.gameCards({}), queryFn: games }),
        list: useQuery({ queryKey: queryKeys.collectionList(), queryFn: lists }),
        update: useUpdateCollection(),
      }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.list.data).toBeDefined())

    await act(() => result.current.update.mutateAsync({ id: 3, body: { name: 'Liga' } }))

    await waitFor(() => expect(lists).toHaveBeenCalledTimes(2))
    expect(games).toHaveBeenCalledTimes(1)
  })
})

describe('useCollectionOverview', () => {
  it('lives under the collections root, so every collections frame refreshes it', async () => {
    const { client, wrapper } = harness()
    fake.getCollectionOverview.mockResolvedValue({ collections: [] })
    const { result } = renderHook(() => useCollectionOverview(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual({ collections: [] }))

    const [root] = queryKeys.collections()
    expect(queryKeys.collectionOverview()[0]).toBe(root)
    await act(() => client.invalidateQueries({ queryKey: queryKeys.collections() }))
    expect(fake.getCollectionOverview).toHaveBeenCalledTimes(2)
  })
})

describe('usePositionKnowledge', () => {
  const FIRST = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
  const SECOND = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'

  beforeEach(() => fake.getPositionKnowledge.mockReset())

  it('keeps the last square’s answer up while the next one loads', async () => {
    const { wrapper } = harness()
    let answerSecond!: (value: unknown) => void
    fake.getPositionKnowledge
      .mockResolvedValueOnce({ fen: 'first' })
      .mockReturnValueOnce(new Promise((resolve) => (answerSecond = resolve)))
    const { result, rerender } = renderHook(({ fen }) => usePositionKnowledge(fen), {
      wrapper,
      initialProps: { fen: FIRST },
    })
    await waitFor(() => expect(result.current.data).toEqual({ fen: 'first' }))

    rerender({ fen: SECOND })

    await waitFor(() => expect(fake.getPositionKnowledge).toHaveBeenLastCalledWith(SECOND))
    expect(result.current.data).toEqual({ fen: 'first' })
    expect(result.current.isPlaceholderData).toBe(true)
    await act(async () => answerSecond({ fen: 'second' }))
    await waitFor(() => expect(result.current.data).toEqual({ fen: 'second' }))
    expect(result.current.isPlaceholderData).toBe(false)
  })

  it('is refreshed by every note frame, which names the explorer root', () => {
    const key = queryKeys.positionKnowledge(FIRST)
    for (const event of ['note.created', 'note.updated', 'note.deleted'] as const) {
      const keys = invalidationsFor({ event, note_id: 1 } as never)
      expect(keys.some((prefix) => prefix.every((part, index) => part === key[index]))).toBe(true)
    }
  })

  it('is refreshed by a repertoire write, which the explorer ignores', async () => {
    const { wrapper } = harness()
    fake.getPositionKnowledge.mockResolvedValue({ fen: 'first' })
    fake.updateRepertoireMove.mockResolvedValue({ id: 5 })
    const { result } = renderHook(
      () => ({ knowledge: usePositionKnowledge(FIRST), update: useUpdateRepertoireMove() }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.knowledge.data).toBeDefined())

    await act(() => result.current.update.mutateAsync({ id: 5, body: { comment: 'x' } }))

    await waitFor(() => expect(fake.getPositionKnowledge).toHaveBeenCalledTimes(2))
  })
})

describe('deleting a note', () => {
  it('forgets the note itself, whose id the next one may be given', async () => {
    const { client, wrapper } = harness()
    client.setQueryData(queryKeys.note(12), { id: 12, share_url: '/s/12-old' })
    client.setQueryData(queryKeys.note(11), { id: 11, share_url: '/s/11-kept' })
    fake.deleteNote.mockResolvedValue(undefined)
    const { result } = renderHook(() => useDeleteNote(), { wrapper })

    await act(() => result.current.mutateAsync(12))

    expect(client.getQueryData(queryKeys.note(12))).toBeUndefined()
    expect(client.getQueryData(queryKeys.note(11))).toBeDefined()
  })
})

describe('engine writes', () => {
  it.each([
    ['adding', fake.addEngine, useAddEngine],
    ['changing', fake.updateEngine, useUpdateEngine],
    ['deleting', fake.deleteEngine, useDeleteEngine],
    ['giving roles to', fake.setEngineRoles, useSetEngineRoles],
  ])('ask for the built-in Maia again after %s an engine', async (_, endpoint, useWrite) => {
    endpoint.mockResolvedValue({})
    const { client, wrapper } = harness()
    client.setQueryData(queryKeys.maiaModel(), { installed: 'small' })
    const { result } = renderHook(() => useWrite() as { mutateAsync: (body: unknown) => unknown }, {
      wrapper,
    })
    await act(async () => {
      await result.current.mutateAsync({})
    })
    expect(client.getQueryState(queryKeys.maiaModel())?.isInvalidated).toBe(true)
  })
})

describe('saving the settings', () => {
  const STORED = { maia_target_elo: 1500, analysis_nodes: 500_000 } as AppSettings

  /** How often the notes were asked for once `next` was saved over `before`. */
  async function notesAfter(before: Partial<AppSettings>, next: Partial<AppSettings>) {
    const { client, wrapper } = harness()
    client.setQueryData(queryKeys.settings(), { ...STORED, ...before })
    fake.saveAppSettings.mockResolvedValue({ ...STORED, ...before, ...next })
    const notes = vi.fn(async () => [])
    const { result } = renderHook(
      () => ({
        notes: useQuery({ queryKey: queryKeys.noteList({}), queryFn: notes }),
        save: useSaveAppSettings(),
      }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.notes.isSuccess).toBe(true))
    await act(() => result.current.save.mutateAsync({ ...STORED, ...next } as AppSettingsUpdate))
    await waitFor(() => expect(result.current.notes.isFetching).toBe(false))
    return notes.mock.calls.length
  }

  it('asks for the notes again when either switch of note sharing moves', async () => {
    // A note carries its signed address only while both are on.
    expect(await notesAfter({}, { note_sharing_enabled: 1 })).toBe(2)
    expect(
      await notesAfter({ note_sharing_enabled: 1 }, { note_previews_enabled: 1 }),
    ).toBe(2)
    expect(
      await notesAfter(
        { note_sharing_enabled: 1, note_previews_enabled: 1 },
        { note_previews_enabled: 0 },
      ),
    ).toBe(2)
  })

  it('leaves the notes alone when another setting is saved', async () => {
    expect(await notesAfter({ note_sharing_enabled: 1 }, { analysis_nodes: 100_000 })).toBe(1)
  })
})

describe('the games list’s column choice', () => {
  const A: GameColumns = { order: ['white', 'date'], hidden: [] }
  const B: GameColumns = { order: ['white', 'date'], hidden: ['date'] }
  const C: GameColumns = { order: ['date', 'white'], hidden: ['white'] }

  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((done, fail) => {
      resolve = done
      reject = fail
    })
    return { promise, resolve, reject }
  }

  /** The pref and its save, read once the first answer (`answer`) is in. */
  async function columns(answer: GameColumns = { order: [], hidden: [] }) {
    const { client, wrapper } = harness()
    fake.getGameColumns.mockResolvedValue(answer)
    const view = renderHook(() => ({ pref: useGameColumnsPref(), save: useSaveGameColumns().save }), {
      wrapper,
    })
    await waitFor(() => expect(view.result.current.pref.isSuccess).toBe(true))
    const cached = () => client.getQueryData(queryKeys.gameColumns())
    return { client, result: view.result, cached }
  }

  beforeEach(() => {
    fake.getGameColumns.mockReset()
    fake.saveGameColumns.mockReset()
  })
  afterEach(() => localStorage.removeItem(GAME_COLUMNS_KEY))

  it('shows a save before the server has answered it', async () => {
    const { result, cached } = await columns()
    const answer = deferred<GameColumns>()
    fake.saveGameColumns.mockReturnValueOnce(answer.promise)

    act(() => result.current.save(B))

    expect(cached()).toEqual(B)
    expect(readLocalColumns()).toEqual(B)
    await act(async () => answer.resolve(B))
    expect(fake.saveGameColumns).toHaveBeenCalledWith(B)
  })

  it('sends quick saves one at a time, in click order, and takes only the newest answer', async () => {
    const { result, cached } = await columns()
    const first = deferred<GameColumns>()
    const second = deferred<GameColumns>()
    fake.saveGameColumns.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    act(() => {
      result.current.save(A)
      result.current.save(B)
    })
    // The second waits its turn behind the first (`scope`).
    await waitFor(() => expect(fake.saveGameColumns).toHaveBeenCalledTimes(1))
    expect(cached()).toEqual(B)

    // The first answer lands while the second is still waiting: it is older than the
    // screen, so it is not taken.
    await act(async () => first.resolve(A))
    await waitFor(() => expect(fake.saveGameColumns).toHaveBeenCalledTimes(2))
    expect(fake.saveGameColumns.mock.calls.map(([body]) => body)).toEqual([A, B])
    expect(cached()).toEqual(B)

    // The newest answer is, and it is what the server kept.
    await act(async () => second.resolve(C))
    await waitFor(() => expect(cached()).toEqual(C))
    expect(readLocalColumns()).toEqual(C)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says so and asks the server again when the newest save fails', async () => {
    const { result, cached } = await columns(A)
    fake.saveGameColumns.mockRejectedValueOnce(new Error('offline'))
    fake.getGameColumns.mockResolvedValue(C)

    act(() => result.current.save(B))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save the columns'))
    await waitFor(() => expect(fake.getGameColumns).toHaveBeenCalledTimes(2))
    // What the server actually holds, on screen and in this browser's copy.
    await waitFor(() => expect(cached()).toEqual(C))
    expect(readLocalColumns()).toEqual(C)
  })

  it('keeps a later success over an earlier failure', async () => {
    const { result, cached } = await columns(A)
    const first = deferred<GameColumns>()
    fake.saveGameColumns.mockReturnValueOnce(first.promise).mockResolvedValueOnce(C)

    act(() => {
      result.current.save(B)
      result.current.save(C)
    })
    await act(async () => first.reject(new Error('offline')))

    await waitFor(() => expect(fake.saveGameColumns).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(cached()).toEqual(C))
    expect(toast.error).toHaveBeenCalledOnce()
    // A newer save was waiting, so the failure did not refetch over it.
    expect(fake.getGameColumns).toHaveBeenCalledOnce()
  })

  it('drops a read asked while a save was on its way, even when it lands after the save', async () => {
    const { client, result, cached } = await columns(A)
    const put = deferred<GameColumns>()
    const read = deferred<GameColumns>()
    fake.saveGameColumns.mockReturnValueOnce(put.promise)
    fake.getGameColumns.mockReturnValueOnce(read.promise)

    act(() => result.current.save(B))
    // A read asked now (a reconnect's blanket refetch) may be served the row before the save.
    act(() => void client.refetchQueries({ queryKey: queryKeys.gameColumns() }))
    await waitFor(() => expect(fake.getGameColumns).toHaveBeenCalledTimes(2))
    await act(async () => put.resolve(B))
    await act(async () => read.resolve(A))

    expect(cached()).toEqual(B)
    expect(readLocalColumns()).toEqual(B)
  })

  it('passes the read its signal, and a read a save cancelled does not write this browser’s copy', async () => {
    const { client, result } = await columns(A)
    expect(fake.getGameColumns.mock.calls[0]![0]).toBeInstanceOf(AbortSignal)
    const read = deferred<GameColumns>()
    fake.getGameColumns.mockReturnValueOnce(read.promise)
    fake.saveGameColumns.mockResolvedValueOnce(B)

    act(() => void client.refetchQueries({ queryKey: queryKeys.gameColumns() }))
    await waitFor(() => expect(fake.getGameColumns).toHaveBeenCalledTimes(2))
    const signal = fake.getGameColumns.mock.calls[1]![0] as AbortSignal
    act(() => result.current.save(B))
    expect(signal.aborted).toBe(true)
    await waitFor(() => expect(fake.saveGameColumns).toHaveBeenCalledOnce())
    // The fake ignores the abort and answers late with the state from before the click.
    await act(async () => read.resolve(A))

    expect(readLocalColumns()).toEqual(B)
  })

  it('rewrites this browser’s copy from every answer the server gives', async () => {
    writeLocalColumns(A)
    await columns(C)
    expect(readLocalColumns()).toEqual(C)
  })

  it('draws from this browser’s copy until the server answers', async () => {
    writeLocalColumns(B)
    const { wrapper } = harness()
    fake.getGameColumns.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useGameColumnsPref(), { wrapper })
    expect(result.current.data).toEqual(B)
    expect(result.current.isPlaceholderData).toBe(true)
  })

  it('keeps the demo’s choice in the browser and sends nothing', async () => {
    writeLocalColumns(A)
    const { client } = harness()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <RuntimeCapabilitiesContext.Provider value={{ ...SERVER_CAPABILITIES, read_only: true }}>
          {children}
        </RuntimeCapabilitiesContext.Provider>
      </QueryClientProvider>
    )
    const { result } = renderHook(
      () => ({ pref: useGameColumnsPref(), save: useSaveGameColumns().save }),
      { wrapper },
    )
    expect(result.current.pref.data).toEqual(A)

    act(() => result.current.save(B))

    await waitFor(() => expect(result.current.pref.data).toEqual(B))
    expect(readLocalColumns()).toEqual(B)
    expect(fake.getGameColumns).not.toHaveBeenCalled()
    expect(fake.saveGameColumns).not.toHaveBeenCalled()
  })
})

describe('games that go', () => {
  /** What the rail counts, and what each kind of delete has to have counted again. */
  const RAIL = [
    queryKeys.gameList(),
    queryKeys.noteList(),
    queryKeys.collectionList(),
    queryKeys.correspondenceGames('ongoing'),
  ]

  function seeded() {
    const { client, wrapper } = harness()
    const keys = [
      ...RAIL,
      queryKeys.syncedGames(),
      queryKeys.gameLines(7),
      queryKeys.importJobs(),
      queryKeys.deletedGames(),
      queryKeys.engineList(),
    ]
    for (const key of keys) client.setQueryData(key, 'held')
    const stale = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated
    return { wrapper, stale }
  }

  it('refreshes every count in the rail after a delete, and leaves the sync history', async () => {
    fake.deleteGames.mockResolvedValue({ games: 1, runs: 0, notes: 0, lines: 0, remembered: 1 })
    const { wrapper, stale } = seeded()
    const { result } = renderHook(() => useDeleteGames(), { wrapper })

    await act(() => result.current.mutateAsync([7]))

    for (const key of RAIL) expect(stale(key), String(key)).toBe(true)
    expect(stale(queryKeys.syncedGames())).toBe(true)
    expect(stale(queryKeys.gameLines(7))).toBe(true)
    expect(stale(queryKeys.deletedGames())).toBe(true)
    expect(stale(queryKeys.importJobs())).toBe(false)
    expect(stale(queryKeys.engineList())).toBe(false)
  })

  it('refreshes them after a reset too, with the sync history that went', async () => {
    fake.resetSyncedGames.mockResolvedValue({ games: 3, runs: 0, notes: 0, import_jobs: 1 })
    const { wrapper, stale } = seeded()
    const { result } = renderHook(() => useResetSyncedGames(), { wrapper })

    await act(() => result.current.mutateAsync('secret'))

    for (const key of RAIL) expect(stale(key), String(key)).toBe(true)
    expect(stale(queryKeys.syncedGames())).toBe(true)
    expect(stale(queryKeys.gameLines(7))).toBe(true)
    expect(stale(queryKeys.importJobs())).toBe(true)
    // A reset writes no deletion record.
    expect(stale(queryKeys.deletedGames())).toBe(false)
  })
})
