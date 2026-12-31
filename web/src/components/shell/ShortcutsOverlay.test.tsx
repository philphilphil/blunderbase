import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { queryKeys } from '@/lib/api/keys'

import { ShortcutsOverlayProvider, useShortcutsOverlay } from './ShortcutsOverlay'

/** Anything that raises the list the way the account menu's row does. */
function Opener() {
  const shortcuts = useShortcutsOverlay()
  return (
    <button type="button" onClick={shortcuts.open}>
      Keyboard shortcuts
    </button>
  )
}

function mount(at = '/stats', maiaEnabled = 1) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(queryKeys.settings(), { maia_enabled: maiaEnabled })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <ShortcutsOverlayProvider>
          <Opener />
          <input aria-label="Somewhere to type" />
        </ShortcutsOverlayProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('the shortcuts overlay', () => {
  it('comes up on ? and goes away on escape', async () => {
    const user = userEvent.setup()
    mount()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.keyboard('?')
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('comes up from the account menu’s row (anything holding the overlay’s open)', async () => {
    const user = userEvent.setup()
    mount()

    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }))
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
  })

  it('leaves the question mark to a field being typed in', async () => {
    const user = userEvent.setup()
    mount()

    const box = screen.getByLabelText('Somewhere to type')
    await user.click(box)
    await user.keyboard('?')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(box).toHaveValue('?')
  })

  it('leaves Maia’s key out while Maia is switched off', async () => {
    const user = userEvent.setup()
    const { unmount } = mount('/games/7')
    await user.keyboard('?')
    expect(screen.getByText(/^Maia —/)).toBeInTheDocument()
    unmount()

    mount('/games/7', 0)
    await user.keyboard('?')
    expect(screen.getByText('The next flagged move')).toBeInTheDocument()
    expect(screen.queryByText(/^Maia —/)).not.toBeInTheDocument()
  })

  it('prints the board keys on a game and not on another screen', async () => {
    const user = userEvent.setup()
    const { unmount } = mount('/games/7')
    await user.keyboard('?')
    expect(screen.getByText('Moving about the game')).toBeInTheDocument()
    expect(screen.getByText('The next flagged move')).toBeInTheDocument()
    // The global half is true here too, so it stays.
    expect(screen.getByText('Anywhere')).toBeInTheDocument()
    unmount()

    mount('/stats')
    await user.keyboard('?')
    expect(screen.queryByText('Moving about the game')).not.toBeInTheDocument()
  })
})
