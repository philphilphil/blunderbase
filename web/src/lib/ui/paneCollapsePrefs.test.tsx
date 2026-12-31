import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
  COLLAPSED_PANES_DEFAULTS,
  COLLAPSED_PANES_KEY,
  resetCollapsedPanes,
  setPaneCollapsed,
  togglePaneCollapsed,
  useCollapsedPanes,
} from './paneCollapsePrefs'

afterEach(() => {
  window.localStorage.removeItem(COLLAPSED_PANES_KEY)
  resetCollapsedPanes()
})

describe('useCollapsedPanes', () => {
  it('defaults to every pane open and persists toggles', () => {
    const { result } = renderHook(() => useCollapsedPanes())
    expect(result.current).toEqual(COLLAPSED_PANES_DEFAULTS)

    act(() => togglePaneCollapsed('notes'))
    expect(result.current).toEqual({ engine: false, notes: true, evalGraph: false })
    expect(JSON.parse(window.localStorage.getItem(COLLAPSED_PANES_KEY) ?? '{}')).toEqual({
      engine: false,
      notes: true,
      evalGraph: false,
    })

    act(() => setPaneCollapsed('engine', true))
    expect(result.current.engine).toBe(true)

    act(() => togglePaneCollapsed('notes'))
    expect(result.current.notes).toBe(false)
  })

  it('degrades corrupt or partial storage entries to defaults', () => {
    window.localStorage.setItem(COLLAPSED_PANES_KEY, '{not json')
    resetCollapsedPanes()
    const { result } = renderHook(() => useCollapsedPanes())
    expect(result.current).toEqual(COLLAPSED_PANES_DEFAULTS)

    window.localStorage.setItem(COLLAPSED_PANES_KEY, JSON.stringify({ evalGraph: true, extra: 1 }))
    act(() => resetCollapsedPanes())
    expect(result.current).toEqual({ engine: false, notes: false, evalGraph: true })
  })
})
