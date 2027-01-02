import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MOBILE_QUERY } from '@/lib/ui/media'

import { ToolBar, ToolDockProvider } from './tool-bar'

function onPhone(phone: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: phone && query === MOBILE_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

/** A page in a shell, as far as the bar is concerned. */
function Shell({ dock = true }: { dock?: boolean }) {
  const [foot, setFoot] = useState<HTMLElement | null>(null)
  return (
    <>
      <ToolDockProvider value={foot}>
        <main>
          <ToolBar dock={dock} data-testid="bar" />
        </main>
      </ToolDockProvider>
      <div ref={setFoot} data-testid="foot" />
    </>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('a docked bar', () => {
  it('stands at the foot of a phone’s window, once', () => {
    onPhone(true)
    render(<Shell />)
    expect(screen.getByTestId('foot')).toContainElement(screen.getByTestId('bar'))
  })

  it('stays under its board anywhere else', () => {
    onPhone(false)
    render(<Shell />)
    expect(screen.getByRole('main')).toContainElement(screen.getByTestId('bar'))
  })

  it('moves no bar that did not ask for it, as a note’s', () => {
    onPhone(true)
    render(<Shell dock={false} />)
    expect(screen.getByRole('main')).toContainElement(screen.getByTestId('bar'))
  })
})
