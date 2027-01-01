import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
  COLLAPSED_PANES_DEFAULTS,
  COLLAPSED_PANES_KEY,
  resetCollapsedPanes,
  setPaneCollapsed,
  useCollapsedPanes,
} from './paneCollapsePrefs'

afterEach(() => {
  window.localStorage.removeItem(COLLAPSED_PANES_KEY)
  resetCollapsedPanes()
})

describe('useCollapsedPanes', () => {
  it('defaults to every pane open and persists what is folded', () => {
    const { result } = renderHook(() => useCollapsedPanes())
    expect(result.current).toEqual(COLLAPSED_PANES_DEFAULTS)

    act(() => setPaneCollapsed('notes', true))
    expect(result.current).toEqual({ ...COLLAPSED_PANES_DEFAULTS, notes: true })
    expect(JSON.parse(window.localStorage.getItem(COLLAPSED_PANES_KEY) ?? '{}')).toEqual({
      ...COLLAPSED_PANES_DEFAULTS,
      notes: true,
    })

    act(() => setPaneCollapsed('engine', true))
    expect(result.current.engine).toBe(true)

    act(() => setPaneCollapsed('notes', false))
    expect(result.current.notes).toBe(false)
  })

  it('degrades corrupt or partial storage entries to defaults', () => {
    window.localStorage.setItem(COLLAPSED_PANES_KEY, '{not json')
    resetCollapsedPanes()
    const { result } = renderHook(() => useCollapsedPanes())
    expect(result.current).toEqual(COLLAPSED_PANES_DEFAULTS)

    window.localStorage.setItem(COLLAPSED_PANES_KEY, JSON.stringify({ evalGraph: true, extra: 1 }))
    act(() => resetCollapsedPanes())
    expect(result.current).toEqual({ ...COLLAPSED_PANES_DEFAULTS, evalGraph: true })
  })

  it('keeps one of the moves and the notes open', () => {
    const { result } = renderHook(() => useCollapsedPanes())
    act(() => setPaneCollapsed('notes', true))
    act(() => setPaneCollapsed('moves', true))
    expect(result.current).toMatchObject({ moves: true, notes: false })
    act(() => setPaneCollapsed('notes', true))
    expect(result.current).toMatchObject({ moves: false, notes: true })

    window.localStorage.setItem(COLLAPSED_PANES_KEY, JSON.stringify({ moves: true, notes: true }))
    act(() => resetCollapsedPanes())
    expect(result.current).toMatchObject({ moves: false, notes: true })
  })
})
