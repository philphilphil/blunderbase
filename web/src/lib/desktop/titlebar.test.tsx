import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { dragRegion, hasOverlayTitlebar, useOverlayTitlebar } from './titlebar'

const root = document.documentElement

function shell(platform: string) {
  root.dataset.shell = 'desktop'
  root.dataset.platform = platform
}

afterEach(() => {
  delete root.dataset.shell
  delete root.dataset.platform
  root.removeAttribute('data-fullscreen')
})

describe('hasOverlayTitlebar', () => {
  it('is the Mac shell only', () => {
    expect(hasOverlayTitlebar()).toBe(false)
    shell('windows')
    expect(hasOverlayTitlebar()).toBe(false)
    shell('linux')
    expect(hasOverlayTitlebar()).toBe(false)
    shell('macos')
    expect(hasOverlayTitlebar()).toBe(true)
  })

  it('stands down in full screen, where macOS hides the traffic lights', () => {
    shell('macos')
    root.setAttribute('data-fullscreen', '')
    expect(hasOverlayTitlebar()).toBe(false)
  })

  it('never claims a browser tab on a Mac', () => {
    root.dataset.platform = 'macos'
    expect(hasOverlayTitlebar()).toBe(false)
  })
})

describe('dragRegion', () => {
  it('marks the strip for tauri’s drag script, subtree and all, and nothing else', () => {
    expect(dragRegion(true)).toEqual({ 'data-tauri-drag-region': 'deep' })
    expect(dragRegion(false)).toEqual({})
  })
})

describe('useOverlayTitlebar', () => {
  it('follows the window in and out of full screen', async () => {
    shell('macos')
    const { result } = renderHook(() => useOverlayTitlebar())
    expect(result.current).toBe(true)

    // The shell's `mark_fullscreen` toggles the attribute; the observer's record is a microtask.
    await act(async () => {
      root.toggleAttribute('data-fullscreen', true)
    })
    expect(result.current).toBe(false)

    await act(async () => {
      root.toggleAttribute('data-fullscreen', false)
    })
    expect(result.current).toBe(true)
  })
})
