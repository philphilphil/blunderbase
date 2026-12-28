import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/client'
import { queryKeys } from '@/lib/api/keys'
import { SERVER_CAPABILITIES, type StoredFilterCreate } from '@/lib/api/types'
import { RuntimeCapabilitiesProvider } from '@/lib/runtime/RuntimeCapabilitiesProvider'

import {
  handOverSavedFilters,
  SAVED_FILTERS_KEY,
  useSavedFilterHandover,
} from './savedFilterHandover'

const saveFilter = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/endpoints', () => ({ saveFilter }))

/** jsdom in this setup exposes no `localStorage`, so the tests bring their own. */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}

const OLD = [
  { id: 'rapid-losses', label: 'Rapid losses', filters: { speed: 'rapid', outcome: 'loss' } },
  { id: 'wins', label: 'Wins', filters: { outcome: 'win' } },
]

let storage: Storage
const keep = (entries: unknown) => storage.setItem(SAVED_FILTERS_KEY, JSON.stringify(entries))

beforeEach(() => {
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  saveFilter.mockReset().mockResolvedValue({})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('handOverSavedFilters', () => {
  it('posts the browser’s list in its order, then forgets it', async () => {
    keep(OLD)
    expect(await handOverSavedFilters()).toBe(true)
    expect(saveFilter.mock.calls.map(([body]) => body as StoredFilterCreate)).toEqual([
      { name: 'Rapid losses', filters: { speed: 'rapid', outcome: 'loss' } },
      { name: 'Wins', filters: { outcome: 'win' } },
    ])
    expect(storage.getItem(SAVED_FILTERS_KEY)).toBeNull()

    expect(await handOverSavedFilters()).toBe(false)
    expect(saveFilter).toHaveBeenCalledTimes(2)
  })

  it('keeps the list for the next load when the server does not take it', async () => {
    keep(OLD)
    saveFilter.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline'))
    expect(await handOverSavedFilters()).toBe(false)
    expect(JSON.parse(storage.getItem(SAVED_FILTERS_KEY)!)).toEqual(OLD)

    expect(await handOverSavedFilters()).toBe(true)
    expect(storage.getItem(SAVED_FILTERS_KEY)).toBeNull()
  })

  it('does not let an entry the server refuses hold back the others', async () => {
    keep(OLD)
    saveFilter.mockRejectedValueOnce(new ApiError(422, { error: 'invalid_saved_filter', detail: 'no' }))
    expect(await handOverSavedFilters()).toBe(true)
    expect(saveFilter).toHaveBeenCalledTimes(2)
    expect(storage.getItem(SAVED_FILTERS_KEY)).toBeNull()
  })

  it('moves an old cut as what it can still mean and leaves out what is none', async () => {
    keep([
      { label: 'Black, no deep', filters: { color: 'black', deep_analyzed: false } },
      { label: 'No deep pass', filters: { deep_analyzed: false } },
      { label: '  ', filters: { color: 'white' } },
      { filters: { color: 'white' } },
      'nonsense',
    ])
    await handOverSavedFilters()
    expect(saveFilter.mock.calls).toEqual([[{ name: 'Black, no deep', filters: { color: 'black' } }]])
  })

  it('forgets a list nothing can be read from', async () => {
    storage.setItem(SAVED_FILTERS_KEY, 'not json')
    expect(await handOverSavedFilters()).toBe(true)
    expect(saveFilter).not.toHaveBeenCalled()
    expect(storage.getItem(SAVED_FILTERS_KEY)).toBeNull()
  })
})

describe('useSavedFilterHandover', () => {
  function mount(demo: boolean) {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    renderHook(() => useSavedFilterHandover(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(
          QueryClientProvider,
          { client },
          createElement(RuntimeCapabilitiesProvider, {
            capabilities: { ...SERVER_CAPABILITIES, read_only: demo },
            children,
          }),
        ),
    })
    return invalidate
  }

  it('refreshes the list once the move is done', async () => {
    keep(OLD)
    const invalidate = mount(false)
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.savedFilters() }),
    )
    expect(storage.getItem(SAVED_FILTERS_KEY)).toBeNull()
  })

  it('leaves the demo’s visitor alone', async () => {
    keep(OLD)
    mount(true)
    await Promise.resolve()
    expect(saveFilter).not.toHaveBeenCalled()
    expect(storage.getItem(SAVED_FILTERS_KEY)).not.toBeNull()
  })
})
