import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider, useTheme } from '@/lib/ui/theme'

import { useShellTheme } from './theme'

const { hasNativeBridge, reportNativeTheme } = vi.hoisted(() => ({
  hasNativeBridge: vi.fn(() => true),
  reportNativeTheme: vi.fn(() => Promise.resolve()),
}))
vi.mock('./nativeBridge', () => ({ hasNativeBridge, reportNativeTheme }))

const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>

afterEach(() => {
  vi.clearAllMocks()
  try {
    window.localStorage.removeItem('blunderbase.theme')
  } catch {
    // No storage in this jsdom: nothing was remembered either.
  }
})

describe('useShellTheme', () => {
  it('tells the shell the preference on mount and on every change', () => {
    const { result } = renderHook(
      () => {
        useShellTheme()
        return useTheme()
      },
      { wrapper },
    )
    expect(reportNativeTheme).toHaveBeenLastCalledWith('dark')

    act(() => result.current.setPreference('light'))
    expect(reportNativeTheme).toHaveBeenLastCalledWith('light')

    // `system` is passed on as itself: the shell resolves it against the OS at launch.
    act(() => result.current.setPreference('system'))
    expect(reportNativeTheme).toHaveBeenLastCalledWith('system')
  })

  it('says nothing in a browser tab', () => {
    hasNativeBridge.mockReturnValue(false)
    renderHook(() => useShellTheme(), { wrapper })
    expect(reportNativeTheme).not.toHaveBeenCalled()
  })
})
