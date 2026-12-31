import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { SERVER_CAPABILITIES } from '@/lib/api/types'
import { RuntimeCapabilitiesProvider } from '@/lib/runtime/RuntimeCapabilitiesProvider'
import { ThemeProvider } from '@/lib/ui/theme'
import { SHIPPED_FILTERS } from '@/routes/games/savedFilters.fixtures'

import { CommandPaletteProvider } from './CommandPalette'
import { PageChromeProvider } from './PageChrome'
import { TopBar } from './TopBar'

const {
  useSearch,
  useProfile,
  useLogout,
  useChangePassword,
  useQueueStatus,
  useCollections,
  useStoredFilters,
  useAppSettings,
} = vi.hoisted(() => ({
  useSearch: vi.fn(),
  useProfile: vi.fn(),
  useLogout: vi.fn(),
  useChangePassword: vi.fn(),
  useQueueStatus: vi.fn(),
  useCollections: vi.fn(),
  useStoredFilters: vi.fn(),
  useAppSettings: vi.fn(),
}))
vi.mock('@/lib/api/queries', () => ({
  useSearch,
  useProfile,
  useLogout,
  useChangePassword,
  useQueueStatus,
  useCollections,
  useStoredFilters,
  // What the owner has switched on under Settings › General › Features, which the palette follows.
  useAppSettings,
  // The titlebar's latest game; `LatestGame.test.tsx` is where it is exercised.
  useGames: () => ({ data: undefined }),
}))

// The Help menu is the rail's, not the palette's, and it wants the tour provider
// the shell mounts around the whole app. `HelpMenu.test.tsx` is where it is exercised.
vi.mock('./HelpMenu', () => ({
  HelpMenu: () => <div data-testid="help" />,
}))

/** Prints where the router is, so "Enter navigates" is an assertion and not a guess. */
function Where() {
  const location = useLocation()
  return <span data-testid="where">{`${location.pathname}${location.search}`}</span>
}

interface Answer {
  games: unknown[]
  opponents: unknown[]
  openings: unknown[]
  notes: unknown[]
}

const EMPTY: Answer = { games: [], opponents: [], openings: [], notes: [] }

/** The palette as it is really mounted: around the titlebar that raises it. */
function draw(
  data: Answer = EMPTY,
  collections: unknown[] = [],
  path = '/games',
  capabilities = SERVER_CAPABILITIES,
  settings: Record<string, number> = {},
) {
  useAppSettings.mockReturnValue({ data: settings, isPending: false })
  useSearch.mockReturnValue({ data, isFetching: false })
  useCollections.mockReturnValue({ data: { collections }, isPending: false })
  useStoredFilters.mockReturnValue({ data: { filters: SHIPPED_FILTERS }, isPending: false })
  useProfile.mockReturnValue({ data: undefined, isPending: true })
  useQueueStatus.mockReturnValue({ data: undefined, isPending: true })
  useLogout.mockReturnValue({ mutate: vi.fn(), isPending: false })
  useChangePassword.mockReturnValue({ mutate: vi.fn(), isPending: false })
  return render(
    <TooltipProvider>
      <ThemeProvider>
        <RuntimeCapabilitiesProvider capabilities={capabilities}>
        <MemoryRouter initialEntries={[path]}>
        <PageChromeProvider>
          <CommandPaletteProvider>
            <Where />
            <TopBar onOpenNav={vi.fn()} />
          </CommandPaletteProvider>
        </PageChromeProvider>
        </MemoryRouter>
        </RuntimeCapabilitiesProvider>
      </ThemeProvider>
    </TooltipProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the ⌘K palette', () => {
  it('opens on the shortcut and rests on the workspace routes', async () => {
    const user = userEvent.setup()
    draw()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.keyboard('{Meta>}k{/Meta}')

    expect(screen.getByRole('dialog', { name: 'Search everything' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Dashboard/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Games/ })).toBeInTheDocument()
    // Nothing typed: the pages are the whole list, and no saved cut is on it.
    expect(screen.queryByRole('option', { name: /^Blunders/ })).not.toBeInTheDocument()
  })

  it('names the pages as the rail does, never Games as "library", with their ⌘ numbers', async () => {
    const user = userEvent.setup()
    draw(EMPTY, [], '/games', SERVER_CAPABILITIES, { assistant_enabled: 1 })
    await user.keyboard('{Meta>}k{/Meta}')

    const games = screen.getByRole('option', { name: /^Games/ })
    expect(games).toHaveTextContent('⌘2')
    expect(games.textContent).not.toMatch(/library/i)
    expect(screen.getByRole('option', { name: /^Dashboard/ })).toHaveTextContent('⌘1')
    expect(screen.getByRole('option', { name: /^Collections/ })).toHaveTextContent('⌘6')
    // A page without a number carries none.
    expect(screen.getByRole('option', { name: /^Board/ }).textContent).not.toMatch(/⌘/)
    expect(screen.getByRole('dialog').textContent).not.toMatch(/search the library/)
  })

  it('opens from the phone bar’s search too, and closes on escape', async () => {
    const user = userEvent.setup()
    draw()

    await user.click(screen.getByRole('button', { name: 'Search everything' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('narrows the pages to what was typed, saved filters included', async () => {
    const user = userEvent.setup()
    draw()

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('blunder')

    // The saved cut and the Stats page, by its hint, both answer to the word. There is
    // no separate page entry for the cut: the saved filter *is* how the palette offers it.
    expect(screen.getByRole('option', { name: /^Blunders/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^Stats/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Dashboard/ })).not.toBeInTheDocument()
  })

  it('moves the highlight over every group and opens the row on enter', async () => {
    const user = userEvent.setup()
    draw({
      ...EMPTY,
      games: [
        {
          id: 42,
          source: 'lichess' as const,
          white: 'kn1ghtmare',
          black: 'Dr_Nykterstein',
          result: '0-1',
          outcome: 'loss',
          played_at: '2026-02-03T10:00:00',
          opening: 'Sicilian Defence',
          eco: 'B90',
        },
      ],
    })

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('nykter')

    // No page answers to the opponent's name, so the game is the whole list — and the
    // highlight starts on it rather than on a group header it cannot open.
    expect(screen.getByRole('option', { name: /Dr_Nykterstein/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    await user.keyboard('{Enter}')

    expect(screen.getByTestId('where')).toHaveTextContent('/games/42')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('finds a collection by name, and every one of them by the word', async () => {
    const user = userEvent.setup()
    draw(EMPTY, [
      { id: 3, name: '45-45 League', color: 'good', game_count: 8, created_at: '' },
      { id: 7, name: 'Tough losses', color: 'blunder', game_count: 23, created_at: '' },
    ])

    await user.keyboard('{Meta>}k{/Meta}')
    // Nothing typed: collections wait to be asked for, like the saved cuts.
    expect(screen.queryByRole('option', { name: /League/ })).not.toBeInTheDocument()

    await user.keyboard('league')
    expect(screen.getByRole('option', { name: /45-45 League/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Tough losses/ })).not.toBeInTheDocument()

    await user.clear(screen.getByRole('textbox', { name: 'Search everything' }))
    await user.keyboard('collection')
    expect(screen.getByRole('option', { name: /Tough losses/ })).toBeInTheDocument()
    // And the screen that shows them all, first, as the rail lists it.
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveAccessibleName(/^Collections/)

    await user.clear(screen.getByRole('textbox', { name: 'Search everything' }))
    await user.keyboard('tough{Enter}')
    expect(screen.getByTestId('where')).toHaveTextContent('/games?collection=7&whose=all')
  })

  it('navigates to the page the highlight rests on', async () => {
    const user = userEvent.setup()
    draw()

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('engines')
    await user.keyboard('{Enter}')

    expect(screen.getByTestId('where')).toHaveTextContent('/settings/engines')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('lists Engines among the settings pages, in the rail’s order', async () => {
    const user = userEvent.setup()
    draw(EMPTY, [], '/games', SERVER_CAPABILITIES, { correspondence_enabled: 1 })
    await user.keyboard('{Meta>}k{/Meta}')

    // Compute's pages are Settings' now, and Machines folded into Engines: after Features,
    // with the analysis and correspondence settings behind it, as the rail unfolds them.
    const names = screen.getAllByRole('option').map((option) => option.textContent ?? '')
    const at = (label: string) => names.findIndex((name) => name.startsWith(label))
    expect(at('Engines')).toBe(at('Features') + 1)
    expect(at('Analysis settings')).toBe(at('Engines') + 1)
    expect(at('Correspondence settings')).toBe(at('Analysis settings') + 1)
    expect(at('Account')).toBe(at('Correspondence settings') + 1)
    expect(names.some((name) => name.startsWith('Machines'))).toBe(false)
    expect(names.some((name) => name.startsWith('Compute'))).toBe(false)
  })

  it('finds the settings pages, by the names the old Analysis pages had too', async () => {
    const user = userEvent.setup()
    draw(EMPTY, [], '/games', SERVER_CAPABILITIES, { maia_enabled: 1 })

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('maia')
    // Its switch is the first answer, and what it is asked the second.
    await user.click(screen.getByRole('option', { name: /^Analysis settings/ }))

    expect(screen.getByTestId('where')).toHaveTextContent('/settings/analysis')
  })

  it('names Maia on its switch alone while it is off', async () => {
    const user = userEvent.setup()
    draw()

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('maia')
    expect(screen.getByRole('option', { name: /^Features/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /^Analysis settings/ })).not.toBeInTheDocument()
  })

  it('offers Account only where there is a password', async () => {
    const user = userEvent.setup()
    const server = draw()
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('sign out')
    expect(screen.getByRole('option', { name: /^Account/ })).toBeInTheDocument()
    server.unmount()

    // The desktop app: no password, so nothing to change and no session to end.
    draw(EMPTY, [], '/games', { ...SERVER_CAPABILITIES, password_auth: false })
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('sign out')
    expect(screen.queryByRole('option', { name: /^Account/ })).not.toBeInTheDocument()
  })

  it('offers the correspondence settings only once switched on, and Board always', async () => {
    const user = userEvent.setup()
    const fresh = draw()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('option', { name: /^Board/ })).toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: /^Correspondence settings/ }),
    ).not.toBeInTheDocument()
    // Features is always there: it is where they are switched on.
    expect(screen.getByRole('option', { name: /^Features/ })).toBeInTheDocument()
    fresh.unmount()

    draw(EMPTY, [], '/games', SERVER_CAPABILITIES, { assistant_enabled: 1, correspondence_enabled: 1 })
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('option', { name: /^Board/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^Correspondence settings/ })).toBeInTheDocument()
  })

  it('offers the repertoire only once switched on, right after Explorer', async () => {
    const user = userEvent.setup()
    const fresh = draw()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('option', { name: /^Explorer/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /^Repertoire/ })).not.toBeInTheDocument()
    fresh.unmount()

    draw(EMPTY, [], '/games', SERVER_CAPABILITIES, { repertoire_enabled: 1 })
    await user.keyboard('{Meta>}k{/Meta}')
    const options = screen.getAllByRole('option')
    const repertoire = screen.getByRole('option', { name: /^Repertoire/ })
    expect(options.indexOf(repertoire)).toBe(
      options.indexOf(screen.getByRole('option', { name: /^Explorer/ })) + 1,
    )
  })

  it('offers AI / MCP only while the assistant is on, where there is MCP at all', async () => {
    const user = userEvent.setup()
    const off = draw()
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('mcp')
    expect(screen.queryByRole('option', { name: /^AI \/ MCP/ })).not.toBeInTheDocument()
    off.unmount()

    const on = draw(EMPTY, [], '/games', SERVER_CAPABILITIES, { assistant_enabled: 1 })
    await user.keyboard('{Meta>}k{/Meta}')
    // What the page was called still finds it.
    await user.keyboard('assistant')
    expect(screen.getByRole('option', { name: /^AI \/ MCP/ })).toBeInTheDocument()
    on.unmount()

    draw(EMPTY, [], '/games', { ...SERVER_CAPABILITIES, mcp: false }, { assistant_enabled: 1 })
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('mcp')
    expect(screen.queryByRole('option', { name: /^AI \/ MCP/ })).not.toBeInTheDocument()
  })

  it('keeps the library’s sort when it opens a saved filter from the library', async () => {
    const user = userEvent.setup()
    draw(EMPTY, [], '/games?order=black&direction=desc&page=4')

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('losses as')
    await user.keyboard('{Enter}')

    const where = new URL(screen.getByTestId('where').textContent!, 'http://localhost')
    expect(where.pathname).toBe('/games')
    expect(where.searchParams.get('outcome')).toBe('loss')
    expect(where.searchParams.get('order')).toBe('black')
    expect(where.searchParams.get('direction')).toBe('desc')
    // A new cut starts at its first page.
    expect(where.searchParams.has('page')).toBe(false)
  })
})
