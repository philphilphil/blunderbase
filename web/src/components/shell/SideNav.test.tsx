
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SERVER_CAPABILITIES, type StoredFilter } from '@/lib/api/types'
import type { ConnectionStatus } from '@/lib/events/EventsProvider'
import { pinnedCollectionHref } from '@/lib/libraryPlace'
import { RuntimeCapabilitiesProvider } from '@/lib/runtime/RuntimeCapabilitiesProvider'
import { ThemeProvider } from '@/lib/ui/theme'
import { paramsFromFilters } from '@/routes/games/filters'
import { SHIPPED_FILTERS, storedFilter } from '@/routes/games/savedFilters.fixtures'

import { PageChromeProvider, SetPageChrome } from './PageChrome'
import { NavSheet, SideNav } from './SideNav'

const {
  useCollections,
  useEngines,
  useGames,
  useLiveState,
  useAppSettings,
  useCorrespondenceGames,
  useCorrespondenceStatus,
  useStoredFilters,
  forget,
} = vi.hoisted(() => ({
  useCollections: vi.fn(),
  useEngines: vi.fn(),
  useGames: vi.fn(),
  useLiveState: vi.fn(),
  useAppSettings: vi.fn(),
  useCorrespondenceGames: vi.fn(),
  useCorrespondenceStatus: vi.fn(),
  useStoredFilters: vi.fn(),
  forget: vi.fn(),
}))
vi.mock('@/lib/api/queries', () => ({
  useCollections,
  useEngines,
  useGames,
  useLiveState,
  useAppSettings,
  useCorrespondenceGames,
  useCorrespondenceStatus,
  useStoredFilters,
  useForgetFilter: () => ({ mutate: forget, isPending: false }),
}))

const { useEvents } = vi.hoisted(() => ({ useEvents: vi.fn() }))
vi.mock('@/lib/events/EventsProvider', () => ({ useEvents }))

// The Help menu wants a session and a query client of its own and has tests of its own;
// here it is only one of the things the foot is made of.
vi.mock('./HelpMenu', () => ({
  HelpMenu: () => <button type="button" data-testid="help" aria-label="Help" />,
}))

const pending = { data: undefined, isPending: true }

/** What the rail stands in: a theme, and the page chrome the footer's manual link reads. */
function Shell({
  children,
  manual,
  demo = false,
  desktop = false,
}: {
  children: ReactNode
  manual?: string
  demo?: boolean
  /** The desktop app: no password, so no Account page. */
  desktop?: boolean
}) {
  const capabilities = demo
    ? { ...SERVER_CAPABILITIES, read_only: true, password_auth: false, mcp: false }
    : desktop
      ? { ...SERVER_CAPABILITIES, password_auth: false }
      : SERVER_CAPABILITIES
  return (
    <ThemeProvider>
      <RuntimeCapabilitiesProvider capabilities={capabilities}>
        <PageChromeProvider>
          {manual ? <SetPageChrome manual={manual} /> : null}
          {children}
        </PageChromeProvider>
      </RuntimeCapabilitiesProvider>
    </ThemeProvider>
  )
}

const COLLECTIONS = [
  { id: 7, name: 'League 2026', color: 'good', game_count: 14, pinned: true },
  { id: 9, name: 'Club OTB', color: 'otb', game_count: 32, pinned: true },
  { id: 11, name: 'Blitz arena', color: 'info', game_count: 3, pinned: false },
]

/** Everything the rail asks the API for, answered with "still loading". */
function stub(status: ConnectionStatus, reconnects: number) {
  useCollections.mockReturnValue(pending)
  useStoredFilters.mockReturnValue({ data: { filters: SHIPPED_FILTERS }, isPending: false })
  useEngines.mockReturnValue(pending)
  useGames.mockReturnValue(pending)
  useLiveState.mockReturnValue(pending)
  // Correspondence mode off, which is the default and what every test but its own wants.
  useAppSettings.mockReturnValue(pending)
  useCorrespondenceGames.mockReturnValue(pending)
  useCorrespondenceStatus.mockReturnValue(pending)
  useEvents.mockReturnValue({ status, reconnects })
}

function draw({
  status = 'open' as ConnectionStatus,
  reconnects = 0,
  path = '/',
  manual,
  demo,
  desktop,
  collections,
  filters,
  settings,
}: {
  status?: ConnectionStatus
  reconnects?: number
  path?: string
  manual?: string
  demo?: boolean
  desktop?: boolean
  collections?: typeof COLLECTIONS
  /** The saved filters; the two a library starts with unless a test is about others. */
  filters?: StoredFilter[]
  /** The deployment's settings, for a test about what Settings › General › Features switches on. */
  settings?: Record<string, number | null>
} = {}) {
  stub(status, reconnects)
  if (collections) {
    useCollections.mockReturnValue({ data: { collections }, isPending: false })
  }
  if (filters) {
    useStoredFilters.mockReturnValue({ data: { filters }, isPending: false })
  }
  if (settings) {
    useAppSettings.mockReturnValue({ data: settings, isPending: false })
  }
  return render(
    <Shell manual={manual} demo={demo} desktop={desktop}>
      <MemoryRouter initialEntries={[path]}>
        <SideNav />
      </MemoryRouter>
    </Shell>,
  )
}

/** The rail's current row: the one `aria-current="page"` link, which is the only lit one. */
function lit() {
  return screen
    .getByRole('navigation', { name: 'Sections' })
    .querySelectorAll('[aria-current="page"]')
}

afterEach(() => {
  // The fold is remembered; a test that ends folded must not fold the next one's rail.
  try {
    window.localStorage.removeItem('blunderbase.navCollapsed')
  } catch {
    // No storage in this jsdom: nothing was remembered either.
  }
})

describe('the rail’s frame', () => {
  it('starts with the brand, then search, and has no Workspace or Engines heading', () => {
    draw()
    const nav = screen.getByRole('navigation', { name: 'Sections' })
    expect(within(nav).getByRole('link', { name: 'Blunderbase' })).toHaveAttribute('href', '/')
    expect(within(nav).getByRole('button', { name: 'Search everything' })).toHaveTextContent(
      /Search everything⌘K/,
    )
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument()
    expect(screen.queryByText('Engines')).not.toBeInTheDocument()
    // One heading, over the second group, in sentence case.
    expect(screen.getByText('Data & compute')).toHaveClass('text-label', 'font-semibold')
  })

  it('names each numbered page’s shortcut in its row', () => {
    draw({ settings: { assistant_enabled: 1 } })
    expect(screen.getByRole('link', { name: 'Games' })).toHaveAttribute('title', 'Games ⌘2')
    expect(screen.getByRole('link', { name: 'Collections' })).toHaveAttribute(
      'title',
      'Collections ⌘6',
    )
    expect(screen.getByRole('link', { name: 'Board' })).not.toHaveAttribute('title')
  })

  it('says it is the demo, flat, pointing home, with read-only in its title', () => {
    draw({ demo: true })
    const tint = screen.getByRole('link', { name: /demo/i })
    expect(tint).toHaveAttribute('href', 'https://blunderbase.org')
    expect(tint).toHaveAttribute('title', expect.stringMatching(/read-only/))
    expect(tint).not.toHaveClass('border')
  })

  it('carries no demo tint on an installation of one’s own', () => {
    draw()
    expect(screen.queryByRole('link', { name: /demo/i })).not.toBeInTheDocument()
  })
})

describe('the rail footer', () => {
  it('asks nothing of the games endpoint for a coverage bar it no longer draws', () => {
    stub('open', 0)
    useGames.mockImplementation((query) => ({
      data: { total: query.analyzed ? 2 : 9_553 },
      isPending: false,
    }))

    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )

    // The footer's "engine coverage" bar is gone: `/analysis` answers the same
    // question properly, and the bar cost a second `useGames` on every screen in the app to
    // say it badly. The Games row's own count is the one query that remains.
    expect(useGames).not.toHaveBeenCalledWith({ analyzed: true, limit: 1 })
    expect(screen.queryByText(/engine analyzed/)).not.toBeInTheDocument()
    expect(screen.queryByText('Engine coverage')).not.toBeInTheDocument()
  })

  it('folds the rail to icons and back, and remembers which', async () => {
    const user = userEvent.setup()
    draw()

    expect(screen.getByRole('link', { name: 'Games' })).toHaveTextContent('Games')

    await user.click(screen.getByRole('button', { name: 'Collapse the navigation' }))

    // Folded, a destination is its icon and its accessible name — never nothing.
    const games = screen.getByRole('link', { name: 'Games' })
    expect(games).toHaveTextContent('')
    expect(games).toHaveAttribute('title', 'Games ⌘2')
    // The heading and the words go; Settings keeps its row, and the engine line and Help
    // stay in the foot, as icons.
    expect(screen.queryByText('Data & compute')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Settings › Engines/ })).toHaveTextContent('')
    expect(screen.getByTestId('help')).toBeInTheDocument()
    const settings = screen.getByRole('link', { name: 'Settings' })
    expect(settings).toHaveTextContent('')
    expect(settings).toHaveAttribute('title', 'Settings')

    // The way back out is the brand row's, where the fold control was.
    const expand = screen.getByRole('button', { name: 'Expand the navigation' })
    expect(expand.closest('.border-edge-strong')).not.toBeNull()
    await user.click(expand)

    expect(screen.getByRole('link', { name: 'Games' })).toHaveTextContent('Games')
    expect(screen.getByText('Data & compute')).toBeInTheDocument()
  })

  it('keeps the fold control at the end of the brand row, not in the foot', () => {
    draw()
    const fold = screen.getByRole('button', { name: 'Collapse the navigation' })
    const brand = screen.getByRole('link', { name: 'Blunderbase' })
    expect(fold.parentElement).toBe(brand.parentElement)
  })

  it('is one block: the engine lines, with Help and the connection dot in its corner', () => {
    stub('connecting', 0)
    useEngines.mockReturnValue({
      data: [{ id: 1, name: 'Stockfish 17', label: 'Stockfish 17', enabled: true }],
      isPending: false,
    })
    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )

    // The theme went to the Help menu; the rail carries no theme control of its own.
    expect(screen.queryByRole('group', { name: 'Theme' })).not.toBeInTheDocument()
    // The queue is the titlebar's again: the foot had no room for it.
    expect(screen.queryByText(/^Idle/)).not.toBeInTheDocument()
    // Settings is an entry in the list now, and the one thing in the rail called Settings:
    // the foot has no row of its own for it.
    const foot = screen.getByTestId('rail-middle').nextElementSibling as HTMLElement
    const settings = screen.getByRole('link', { name: 'Settings' })
    expect(screen.getByTestId('rail-middle')).toContainElement(settings)
    expect(foot).not.toContainElement(settings)
    expect(screen.getAllByText('Settings')).toHaveLength(1)
    // The engine line first, then Help and the live signal, which is always there, all on
    // the one row — Help's menu hangs from the left of the row its square sits in.
    const engine = within(foot).getByRole('link', { name: 'Stockfish 17' })
    const help = within(foot).getByTestId('help')
    const dot = within(foot).getByLabelText('connecting to /events')
    expect(dot).toHaveClass('bg-mistake')
    expect(help.parentElement).toBe(foot)
    expect(foot).toHaveClass('items-end')
    expect(foot).toContainElement(engine)
    expect(engine.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(help.compareDocumentPosition(dot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The manual, the source and the version went into the menu.
    expect(screen.queryByRole('link', { name: /github/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /manual/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/^v\d/)).not.toBeInTheDocument()
  })

  it('draws a live connection green, never in the accent', () => {
    draw({ status: 'open' })
    expect(screen.getByLabelText('live')).toHaveClass('bg-good')
  })
})

describe('the engines line', () => {
  it('names the enabled engines and leads to Settings › Engines, never lit', () => {
    stub('open', 0)
    useEngines.mockReturnValue({
      data: [
        { id: 1, name: 'Stockfish 17', label: 'Stockfish 17', enabled: true },
        { id: 2, name: 'maia3', label: 'Maia', enabled: true },
        { id: 3, name: 'Old', label: 'Old', enabled: false },
      ],
      isPending: false,
    })
    render(
      <Shell>
        <MemoryRouter initialEntries={['/settings/engines']}>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )

    // One line per enabled engine, each the way in to that engine's editor; a disabled one
    // has none. Each is read by its label — the owner's display name — never by the
    // identity under it.
    const lines = ['Stockfish 17', 'Maia'].map((name) => screen.getByRole('link', { name }))
    expect(screen.queryByText('Old')).not.toBeInTheDocument()
    expect(screen.queryByText('maia3')).not.toBeInTheDocument()
    expect(lines[0]).toHaveAttribute('href', '/settings/engines?engine=1')
    expect(lines[1]).toHaveAttribute('href', '/settings/engines?engine=2')
    for (const line of lines) expect(line).not.toHaveAttribute('aria-current')
    expect(lines[0]).toHaveTextContent(/^Stockfish 17$/)
    expect(lines[0]).toHaveAttribute('title', 'Stockfish 17, enabled — Settings › Engines')
    expect(lines[0]!.compareDocumentPosition(lines[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // On the Engines page it is the Engines row under Settings that is lit, not the line.
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('Engines')
  })

  it('marks an enabled engine whose binary is gone in orange, not green', () => {
    stub('open', 0)
    useEngines.mockReturnValue({
      data: [
        { id: 1, name: 'Stockfish 17', label: 'Stockfish 17', enabled: true },
        {
          id: 2,
          name: 'maia3',
          label: 'Maia',
          enabled: true,
          problem: "the model for 'Maia' is no longer at /opt/maia3",
        },
      ],
      isPending: false,
    })
    render(
      <Shell>
        <MemoryRouter initialEntries={['/']}>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )

    const fine = screen.getByRole('link', { name: 'Stockfish 17' })
    const gone = screen.getByRole('link', { name: 'Maia' })
    expect(fine.querySelector('span')).toHaveClass('bg-good')
    expect(gone.querySelector('span')).not.toHaveClass('bg-good')
    expect(gone).toHaveAttribute('title', 'Maia, not found — Settings › Engines')
    expect(gone).toHaveAttribute('href', '/settings/engines?engine=2')
  })

  it('keeps one line, and the way in, when every engine is disabled', () => {
    stub('open', 0)
    useEngines.mockReturnValue({
      data: [{ id: 3, name: 'Old', label: 'Old', enabled: false }],
      isPending: false,
    })
    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
    const line = screen.getByRole('link', { name: 'No engine enabled' })
    expect(line).toHaveAttribute('href', '/settings/engines')
    expect(line).toHaveAttribute('title', 'Settings › Engines: enable one')
    expect(screen.queryByText('Old')).not.toBeInTheDocument()
  })

  it('says so when there are none, and where to set one up', () => {
    stub('open', 0)
    useEngines.mockReturnValue({ data: [], isPending: false })
    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
    expect(screen.getByRole('link', { name: /No engines/ })).toHaveAttribute(
      'title',
      'Settings › Engines: set one up',
    )
  })
})

describe('one lit row', () => {
  it('lights the leaf and leaves its parent plain', () => {
    draw({ path: '/library/import' })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('Import')
    expect(lit()[0]).toHaveClass('bg-nav-current', 'text-accent-teal')
    const library = screen.getByRole('link', { name: 'Library' })
    expect(library).toHaveClass('text-ink')
    expect(library).not.toHaveClass('bg-nav-current')
  })

  it('lights a top-level page itself, and never with the selection blue', () => {
    draw({ path: '/notes' })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('Notes')
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    // (A bare class: a button's `aria-pressed:bg-selected` variant is its own pressed state.)
    expect(rail.innerHTML).not.toMatch(/[\s"]bg-selected[\s"]/)
    // Hover changes the text alone: a hover fill was a second lit row.
    expect(screen.getByRole('link', { name: 'Stats' }).className).not.toMatch(/hover:bg-/)
  })

  it('lights Stats itself, one page with nothing under it, open and folded', async () => {
    const user = userEvent.setup()
    // A link from when the page was four reports still opens it.
    draw({ path: '/stats?report=clock' })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('Stats')
    expect(screen.queryByRole('link', { name: 'Clock behaviour' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Collapse the navigation' }))
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveAccessibleName('Stats')
  })
})

describe('the analysis entry', () => {
  it('is one page, lit itself, with nothing folded under it', () => {
    draw({ path: '/analysis' })

    const analysis = screen.getByRole('link', { name: 'Analysis' })
    expect(analysis).toHaveAttribute('href', '/analysis')
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toBe(analysis)
    for (const gone of ['Coverage', 'Engine passes', 'Maia']) {
      expect(screen.queryByRole('link', { name: gone })).not.toBeInTheDocument()
    }
  })
})

describe('the settings navigation', () => {
  it('folds its pages away everywhere else', () => {
    draw({ path: '/games' })

    expect(screen.queryByRole('link', { name: 'General' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Account' })).not.toBeInTheDocument()
  })

  it('is an entry in the list where Compute was, after Library and Analysis', () => {
    draw()

    const settings = screen.getByRole('link', { name: 'Settings' })
    expect(settings).toHaveAttribute('href', '/settings')
    expect(screen.getByTestId('rail-middle')).toContainElement(settings)
    expect(screen.queryByRole('link', { name: 'Compute' })).not.toBeInTheDocument()
    const rows = within(screen.getByTestId('rail-middle'))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
    expect(rows.slice(-3)).toEqual(['/library', '/analysis', '/settings'])
  })

  it('unfolds a row per page under it on one of its pages, the page lit, Settings plain', () => {
    draw({ path: '/settings/analysis' })

    const rows = ['General', 'Engines', 'Analysis'].map(
      (name) =>
        // "Analysis" is also the list's entry; the settings row is the later link of the two.
        screen.getAllByRole('link', { name }).at(-1),
    )
    const settings = screen.getByRole('link', { name: 'Settings' })
    for (const row of rows) {
      expect(settings.compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(rows.map((row) => row?.getAttribute('href'))).toEqual([
      '/settings/general',
      '/settings/engines',
      '/settings/analysis',
    ])
    // Features and Account are sections of General, not rows of their own.
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    expect(within(rail).queryByRole('link', { name: 'Features' })).not.toBeInTheDocument()
    expect(within(rail).queryByRole('link', { name: 'Account' })).not.toBeInTheDocument()
    // In that order down the rail, Engines before the Analysis it runs.
    for (let i = 1; i < rows.length; i++) {
      expect(
        rows[i - 1]!.compareDocumentPosition(rows[i]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toBe(rows[2])
    expect(settings).not.toHaveAttribute('aria-current')
    expect(settings).toHaveClass('text-ink')
  })

  it('lights Engines under Settings, with no Machines row and no old Compute address', () => {
    draw({ path: '/settings/engines' })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('Engines')
    expect(lit()[0]).toHaveAttribute('href', '/settings/engines')
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveClass('text-ink')
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    expect(rail.querySelector('a[href^="/compute"]')).toBeNull()
    expect(rail.querySelector('a[href^="/settings/machines"]')).toBeNull()
  })

  it('lights Settings itself once the rail is folded to icons', async () => {
    const user = userEvent.setup()
    draw({ path: '/settings/general' })
    await user.click(screen.getByRole('button', { name: 'Collapse the navigation' }))
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveAccessibleName('Settings')
  })

  it('lists Correspondence only while the mode is on, after Engines and Analysis', () => {
    // Off — the settings are still loading, which reads as off — so there is no
    // Correspondence link at all: the switch is on Features, not on its page.
    draw({ path: '/settings/general' })
    expect(screen.queryByRole('link', { name: 'Correspondence' })).not.toBeInTheDocument()
    cleanup()

    draw({ path: '/settings/general', settings: { correspondence_enabled: 1 } })
    const rows = within(screen.getByRole('navigation', { name: 'Sections' }))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.startsWith('/settings/'))
    expect(rows).toEqual([
      '/settings/general',
      '/settings/engines',
      '/settings/analysis',
      '/settings/correspondence',
    ])
  })

  it('lists AI / MCP only while the assistant is on, last', () => {
    draw({ path: '/settings/general' })
    expect(screen.queryByRole('link', { name: 'AI / MCP' })).not.toBeInTheDocument()
    cleanup()

    draw({ path: '/settings/ai', settings: { assistant_enabled: 1 } })
    const rows = within(screen.getByRole('navigation', { name: 'Sections' }))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.startsWith('/settings/'))
    expect(rows).toEqual([
      '/settings/general',
      '/settings/engines',
      '/settings/analysis',
      '/settings/ai',
    ])
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('AI / MCP')
  })

  it('has no AI / MCP row where the installation serves no MCP', () => {
    // The public demo: no MCP server, whatever its settings say.
    draw({ path: '/settings/general', demo: true, settings: { assistant_enabled: 1 } })
    expect(screen.queryByRole('link', { name: 'AI / MCP' })).not.toBeInTheDocument()
  })

})

describe('the board entry', () => {
  function withAssistant(enabled: number | null, live?: { active: boolean; driver?: string }) {
    stub('open', 0)
    useAppSettings.mockReturnValue({ data: { assistant_enabled: enabled }, isPending: false })
    if (live) useLiveState.mockReturnValue({ data: live, isPending: false })
    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
  }

  it('is always in the rail, right after Notes, the assistant on or off', () => {
    for (const enabled of [0, null, 1]) {
      withAssistant(enabled)
      const entry = screen.getByRole('link', { name: /Board/ })
      expect(entry).toHaveAttribute('href', '/board')
      const rows = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link')
      expect(rows.indexOf(entry)).toBe(rows.findIndex((row) => row.textContent === 'Notes') + 1)
      cleanup()
    }
  })

  it('asks the server nothing about the board while the assistant is off', () => {
    useLiveState.mockClear()
    draw({ settings: { assistant_enabled: 0 } })
    expect(useLiveState).toHaveBeenCalledWith({ enabled: false })
    expect(useLiveState).not.toHaveBeenCalledWith({ enabled: true })
  })

  it('is on air while the assistant is driving the board', () => {
    withAssistant(1, { active: true, driver: 'assistant' })
    expect(screen.getByRole('link', { name: /Board/ })).toHaveTextContent('on air')
    expect(useLiveState).toHaveBeenCalledWith({ enabled: true })
  })

  it('is not on air for the owner’s own moves', () => {
    withAssistant(1, { active: true, driver: 'owner' })
    expect(screen.getByRole('link', { name: /Board/ })).not.toHaveTextContent('on air')
  })
})

describe('the repertoire entry', () => {
  function withRepertoire(enabled: number | null, path = '/') {
    stub('open', 0)
    useAppSettings.mockReturnValue({ data: { repertoire_enabled: enabled }, isPending: false })
    render(
      <Shell>
        <MemoryRouter initialEntries={[path]}>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
  }

  it('is not in the rail while the repertoire is off or was never switched on', () => {
    for (const enabled of [0, null]) {
      withRepertoire(enabled)
      expect(screen.queryByRole('link', { name: /Repertoire/ })).not.toBeInTheDocument()
      cleanup()
    }
  })

  it('appears straight after Explorer once it is on', () => {
    withRepertoire(1)
    const entry = screen.getByRole('link', { name: /Repertoire/ })
    expect(entry).toHaveAttribute('href', '/repertoire')
    const rows = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link')
    expect(rows.indexOf(entry)).toBe(rows.findIndex((row) => row.textContent === 'Explorer') + 1)
  })

  it('lights on its own page', () => {
    withRepertoire(1, '/repertoire')
    expect(screen.getByRole('link', { name: /Repertoire/ })).toHaveAttribute('aria-current', 'page')
  })
})

describe('the correspondence entry', () => {
  /** The mode as the settings report it, with the games the list would answer with. */
  function withMode(enabled: number | null, yourMove = 0, live: number | null = null) {
    stub('open', 0)
    useAppSettings.mockReturnValue({
      data: { correspondence_enabled: enabled, assistant_enabled: live },
      isPending: false,
    })
    useCorrespondenceGames.mockReturnValue({
      data: { games: [], counts: { ongoing: 3, finished: 1, your_move: yourMove } },
      isPending: false,
    })
    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
  }

  it('is not in the rail at all while the mode is off', () => {
    withMode(0)
    expect(screen.queryByRole('link', { name: /Correspondence/ })).not.toBeInTheDocument()
  })

  it('is not there for a deployment that has never set the switch', () => {
    // Null is "nobody has set this", and the default is off — the rail must read that as
    // off rather than as "unknown, show it anyway".
    withMode(null)
    expect(screen.queryByRole('link', { name: /Correspondence/ })).not.toBeInTheDocument()
  })

  it('appears after Board once the mode is on, the assistant on or off', () => {
    for (const assistant of [1, null]) {
      withMode(1, 0, assistant)
      const entry = screen.getByRole('link', { name: /Correspondence/ })
      expect(entry).toHaveAttribute('href', '/correspondence')
      const rows = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link')
      expect(rows.indexOf(entry)).toBe(rows.findIndex((row) => row.textContent === 'Board') + 1)
      cleanup()
    }
  })

  it('carries the count of games waiting on you, and nothing when none are', () => {
    withMode(1, 2)
    expect(screen.getByRole('link', { name: /Correspondence/ })).toHaveTextContent('2')
    cleanup()
    withMode(1, 0)
    expect(screen.getByRole('link', { name: /Correspondence/ })).toHaveTextContent(
      /^Correspondence$/,
    )
  })

  it('asks for no correspondence games while the mode is off', () => {
    withMode(0)
    expect(useCorrespondenceGames).toHaveBeenCalledWith(undefined, { enabled: false })
  })

  /** The mode on, with what `GET /correspondence/status` is answering right now. */
  function withStatus(data: Record<string, unknown>) {
    stub('open', 0)
    useAppSettings.mockReturnValue({ data: { correspondence_enabled: 1 }, isPending: false })
    useCorrespondenceGames.mockReturnValue({
      data: { games: [], counts: { ongoing: 1, finished: 0, your_move: 0 } },
      isPending: false,
    })
    useCorrespondenceStatus.mockReturnValue({ data, isPending: false })
    render(
      <Shell>
        <MemoryRouter>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
  }

  it('adds one line for the searches in use under the engines, the rest in its tooltip', () => {
    const base = { slots: 2, in_use: 1, queued: 0, paused: 3, hosts: [], engines: [] }
    withStatus({
      ...base,
      parked: [],
      hosts: [{ host: 'Firefox on macOS', runner_id: 4, in_use: 0, slots: 1 }],
    })
    const line = screen.getByText('1/2').parentElement!
    expect(line).toHaveTextContent('Correspondence1/2')
    // One line, not a strip naming the hosts again: they are in its tooltip.
    expect(screen.queryByText('Firefox on macOS')).not.toBeInTheDocument()
    expect(line).toHaveAttribute('title', expect.stringContaining('Firefox on macOS: 0 / 1'))
  })

  it('counts the warm processes, and not the cold paused rows', () => {
    // A restart leaves every paused search cold: the rows are still paused and no process
    // exists, so `still in memory` — a claim about this machine's memory — has to read the
    // parked list rather than the count of paused rows.
    const base = { slots: 2, in_use: 1, queued: 0, paused: 3, hosts: [], engines: [] }
    withStatus({ ...base, parked: [] })
    expect(screen.getByText('1/2').parentElement).not.toHaveAttribute('title', expect.stringContaining('in memory'))
    cleanup()

    withStatus({
      ...base,
      parked: [{ search_id: 8, node_id: 4, engine_id: 1, engine_name: 'SF', hash_mb: 4096 }],
    })
    expect(screen.getByText('1/2').parentElement).toHaveAttribute(
      'title',
      expect.stringContaining('paused, still in memory: 1'),
    )
  })
})

describe('the library navigation', () => {
  it('keeps import and management folded away outside the Library', () => {
    draw({ path: '/games' })

    expect(screen.queryByRole('link', { name: 'Import' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Manage' })).not.toBeInTheDocument()
  })

  it('opens import and management as Library subpages', () => {
    draw({ path: '/library/import' })

    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/library')
    expect(screen.getByRole('link', { name: 'Import' })).toHaveAttribute(
      'href',
      '/library/import',
    )
    expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'href',
      '/library/manage',
    )
  })
})

describe('collections', () => {
  it('is a rail entry of its own, directly after Games', () => {
    // Off the library, so the saved filters are folded away and the entries are adjacent.
    draw({ path: '/' })

    const nav = screen.getByRole('navigation', { name: 'Sections' })
    const names = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent?.trim())
    expect(names.indexOf('Collections')).toBe(names.findIndex((name) => name?.startsWith('Games')) + 1)
    expect(within(nav).getByRole('link', { name: 'Collections' })).toHaveAttribute(
      'href',
      '/collections',
    )
  })

  it('folds nothing under Games but the saved filters', () => {
    draw({ path: '/games?collection=7' })

    expect(screen.getByText('Filters')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New collection' })).not.toBeInTheDocument()
  })

  it('keeps a saved filter lit however the library is sorted or paged', () => {
    const cut = paramsFromFilters({ has_blunders: true }).toString()
    draw({ path: `/games?${cut}&order=black&direction=desc&page=3` })

    // Sort and page are how the cut is being read, not which games it is.
    const link = screen.getByRole('link', { name: /Blunders/ })
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(link).toHaveClass('bg-nav-current')
    // The cut is the leaf; Games is its plain parent.
    expect(lit()).toHaveLength(1)
    expect(screen.getByRole('link', { name: /^Games/ })).toHaveClass('text-ink')
    // And following another cut keeps that order rather than falling back to newest first;
    // the page does not come along, as a new cut starts at its first.
    const other = screen.getByRole('link', { name: /Losses/ })
    const href = new URL(other.getAttribute('href')!, 'http://localhost')
    expect(href.searchParams.get('order')).toBe('black')
    expect(href.searchParams.get('direction')).toBe('desc')
    expect(href.searchParams.has('page')).toBe(false)
    expect(other).not.toHaveAttribute('aria-current')
  })

  it('keeps a fold to four rows, More (n) to Games among them, never hiding the lit one', () => {
    const filters = [
      ...SHIPPED_FILTERS,
      storedFilter(3, 'Wins', { outcome: 'win' }),
      storedFilter(4, 'Draws', { outcome: 'draw' }),
      storedFilter(5, 'As white', { color: 'white' }),
    ]
    draw({ path: '/games', filters })
    const fold = screen.getByText('Filters').parentElement!
    const rows = within(fold).getAllByRole('link')
    expect(rows).toHaveLength(4)
    expect(rows[3]).toHaveTextContent('More (2)')
    expect(rows[3]).toHaveAttribute('href', '/games')
    expect(within(fold).queryByRole('link', { name: /As white/ })).not.toBeInTheDocument()
    cleanup()

    // The fifth lit: it takes the last place before More, and the fold does not grow.
    draw({ path: `/games?${paramsFromFilters({ color: 'white' }).toString()}`, filters })
    const lit = screen.getByText('Filters').parentElement!
    expect(within(lit).getAllByRole('link')).toHaveLength(4)
    expect(screen.getByRole('link', { name: /As white/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /More \(2\)/ })).toBeInTheDocument()
  })

  it('lets every saved filter be forgotten, the two a library starts with included', async () => {
    const user = userEvent.setup()
    forget.mockClear()
    draw({ path: '/games' })
    const buttons = screen.getAllByRole('button', { name: /^Forget the saved filter/ })
    expect(buttons).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Forget the saved filter “Blunders”' }))

    // Asked first, by name, and nothing is gone until the answer.
    const dialog = screen.getByRole('dialog', { name: 'Forget the saved filter “Blunders”?' })
    expect(forget).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Forget' }))
    expect(forget).toHaveBeenCalledExactlyOnceWith(2)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the filter when the question is cancelled or escaped', async () => {
    const user = userEvent.setup()
    forget.mockClear()
    draw({ path: '/games' })
    const cross = screen.getByRole('button', { name: 'Forget the saved filter “Blunders”' })

    await user.click(cross)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(cross)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(forget).not.toHaveBeenCalled()
  })

  it('says there are none only once the server has said so', () => {
    draw({ path: '/games', filters: [] })
    expect(screen.getByText('No saved filters yet')).toBeInTheDocument()
    cleanup()

    stub('open', 0)
    useStoredFilters.mockReturnValue(pending)
    render(
      <Shell>
        <MemoryRouter initialEntries={['/games']}>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
    expect(screen.queryByText('No saved filters yet')).not.toBeInTheDocument()
  })
})

describe('pinned collections', () => {
  it('pins the ones marked for the rail under Collections, as swatches with their counts', () => {
    draw({ collections: COLLECTIONS })
    const pinned = screen.getByRole('group', { name: 'Pinned collections' })
    const rows = within(pinned).getAllByRole('link')
    expect(rows.map((row) => row.textContent)).toEqual(['League 202614', 'Club OTB32'])
    expect(rows[0]).toHaveAttribute('href', pinnedCollectionHref(7))
    expect(rows[0]!.querySelector('.rounded-\\[0\\.125rem\\]')).toHaveClass('bg-good')
    // Always there, so no fold rule down its side.
    expect(pinned).toHaveClass('border-transparent')
  })

  it('pins nothing without collections, or with none marked', () => {
    draw({ collections: [] })
    expect(screen.queryByRole('group', { name: 'Pinned collections' })).not.toBeInTheDocument()
    cleanup()

    draw({ collections: COLLECTIONS.map((collection) => ({ ...collection, pinned: false })) })
    expect(screen.queryByRole('group', { name: 'Pinned collections' })).not.toBeInTheDocument()
  })

  it('pins as many as are marked, whatever their place in the list', () => {
    draw({ collections: COLLECTIONS.map((collection) => ({ ...collection, pinned: true })) })
    const rows = within(screen.getByRole('group', { name: 'Pinned collections' })).getAllByRole(
      'link',
    )
    expect(rows).toHaveLength(3)
    cleanup()

    draw({
      collections: COLLECTIONS.map((collection) => ({ ...collection, pinned: collection.id === 11 })),
    })
    expect(
      within(screen.getByRole('group', { name: 'Pinned collections' }))
        .getAllByRole('link')
        .map((row) => row.textContent),
    ).toEqual(['Blitz arena3'])
  })

  it('lights the pinned row while Games shows that collection, not Games', () => {
    draw({ path: '/games?collection=9&whose=all&order=white', collections: COLLECTIONS })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent('Club OTB')
    expect(screen.getByRole('link', { name: /^Collections/ })).toHaveClass('text-ink')
    const games = screen.getByRole('link', { name: /^Games/ })
    expect(games).toHaveClass('text-soft')
    // Games' Filters fold stays shut: the collection is where you are.
    expect(screen.queryByText('Filters')).not.toBeInTheDocument()
  })

  it('lights Collections itself for a collection that is not pinned', () => {
    draw({ path: '/games?collection=11&whose=all', collections: COLLECTIONS })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveAccessibleName('Collections')
  })

  it('leaves Games lit for a collection narrowed any further', () => {
    draw({ path: '/games?collection=9&whose=all&outcome=loss', collections: COLLECTIONS })
    expect(lit()).toHaveLength(1)
    expect(lit()[0]).toHaveTextContent(/^Games/)
    expect(screen.getByText('Filters')).toBeInTheDocument()
  })
})

describe('the fit at 1920×1080', () => {
  /**
   * The rail's parts at their rendered heights at the 120 % root (design px × 1.2, from the
   * prototype's measurements): a row 42, a fold row 33, a fold label 22, the heading 34,
   * search 44, brand 50. The foot is its rule and padding (15) and the taller of the Help
   * square (34) and its lines (26.4 each, and 3.6 under the last to sit level with the
   * square). jsdom lays nothing out, so the sum is taken over the rows the rail actually
   * renders.
   */
  function railHeight(nav: HTMLElement): number {
    const middle = within(nav).getByTestId('rail-middle')
    const foot = middle.nextElementSibling as HTMLElement
    let height = 50 + 44
    for (const link of within(middle).getAllByRole('link')) {
      height += link.closest('.ml-3') ? 33 : 42
    }
    height += middle.querySelectorAll('.text-meta.text-dim-2').length * 22
    height += 34
    const lines = foot.querySelectorAll('.py-\\[0\\.1875rem\\]').length
    height += 15 + Math.max(34, lines * 26.4 + 3.6)
    return Math.round(height)
  }

  /**
   * The worst case since Settings became a list entry: Settings open on one of its pages
   * with all five rows (correspondence and the assistant on), Board, Repertoire and
   * Correspondence in the list, the two pinned collections, the saved filters the old worst
   * case had, and a foot of two engines and a busy correspondence line. It is the longest
   * fold the rail has: the Explorer's (a label and four lines) and the capped ones are
   * shorter.
   *
   * Measured: 983px. Settings was seven rows at its longest (1049px); Features and Account
   * became sections of General, which took two of them away. Full HD fits it, with 97px
   * to spare; a 900px window scrolls the middle by 83px, about two rows.
   */
  it('fits the worst case, Settings open with all five pages, without scrolling', () => {
    stub('open', 0)
    useStoredFilters.mockReturnValue({
      data: {
        filters: [
          ...SHIPPED_FILTERS,
          storedFilter(3, 'Wins', { outcome: 'win' }),
          storedFilter(4, 'Draws', { outcome: 'draw' }),
          storedFilter(5, 'Losses', { outcome: 'loss' }),
        ],
      },
      isPending: false,
    })
    useCollections.mockReturnValue({ data: { collections: COLLECTIONS }, isPending: false })
    useGames.mockReturnValue({ data: { total: 3000, games: [] }, isPending: false })
    useAppSettings.mockReturnValue({
      data: { correspondence_enabled: 1, assistant_enabled: 1, repertoire_enabled: 1 },
      isPending: false,
    })
    useCorrespondenceGames.mockReturnValue({
      data: { games: [], counts: { ongoing: 3, finished: 0, your_move: 2 } },
      isPending: false,
    })
    useCorrespondenceStatus.mockReturnValue({
      data: { slots: 2, in_use: 1, queued: 0, paused: 0, parked: [], hosts: [], engines: [] },
      isPending: false,
    })
    useEngines.mockReturnValue({
      data: [
        { id: 1, name: 'Stockfish 17', label: 'Stockfish 17', enabled: true },
        { id: 2, name: 'maia3', label: 'Maia', enabled: true },
      ],
      isPending: false,
    })
    render(
      <Shell>
        <MemoryRouter initialEntries={['/settings/engines']}>
          <SideNav />
        </MemoryRouter>
      </Shell>,
    )
    const nav = screen.getByRole('navigation', { name: 'Sections' })
    const pages = within(nav)
      .getAllByRole('link')
      .filter((link) => link.closest('.ml-3') && link.getAttribute('href')?.startsWith('/settings/'))
    expect(pages).toHaveLength(5)
    expect(within(nav).getAllByRole('link', { name: /League|Club/ })).toHaveLength(2)
    expect(screen.getByText('1/2')).toBeInTheDocument()
    const height = railHeight(nav)
    expect(height).toBeLessThanOrEqual(1080)
    // What the comment above reports, so the two cannot drift apart unnoticed.
    expect(height).toBe(983)
  })

  it('lets only the middle scroll, between a fixed brand row and foot', () => {
    draw()
    const middle = screen.getByTestId('rail-middle')
    expect(middle).toHaveClass('overflow-y-auto', 'flex-1', 'min-h-0')
    expect(middle.previousElementSibling).toHaveClass('flex-none')
    expect(middle.nextElementSibling).toHaveClass('flex-none')
  })
})

describe('under the Mac’s overlay title bar', () => {
  /** What `installDesktopShell` and the shell's `mark_fullscreen` write on `<html>`. */
  function asMacShell({ fullscreen = false }: { fullscreen?: boolean } = {}) {
    document.documentElement.dataset.shell = 'desktop'
    document.documentElement.dataset.platform = 'macos'
    document.documentElement.toggleAttribute('data-fullscreen', fullscreen)
  }

  afterEach(() => {
    delete document.documentElement.dataset.shell
    delete document.documentElement.dataset.platform
    document.documentElement.removeAttribute('data-fullscreen')
  })

  it('starts the brand row past the traffic lights, drags by it, and keeps the mark', () => {
    asMacShell()
    draw()
    const brand = screen.getByRole('link', { name: 'Blunderbase' })
    const row = brand.parentElement!
    expect(row).toHaveClass('pl-[4.5rem]')
    expect(row).toHaveAttribute('data-tauri-drag-region', 'deep')
    // 200px less the lights has no room for the name beside the fold control; the mark
    // stays the way home and keeps the name as its label.
    expect(brand).toHaveTextContent('')
    expect(screen.getByRole('button', { name: 'Collapse the navigation' }).parentElement).toBe(row)
  })

  it('folds to the lights’ width, leaves their band to them, and unfolds from the list', async () => {
    const user = userEvent.setup()
    asMacShell()
    draw()
    await user.click(screen.getByRole('button', { name: 'Collapse the navigation' }))

    expect(screen.getByRole('navigation', { name: 'Sections' })).toHaveClass('w-[4.5rem]')
    const expand = screen.getByRole('button', { name: 'Expand the navigation' })
    expect(screen.getByTestId('rail-middle')).toContainElement(expand)
    const band = screen.getByTestId('rail-middle').previousElementSibling!
    expect(band).toHaveAttribute('data-tauri-drag-region', 'deep')
    expect(band).toBeEmptyDOMElement()

    await user.click(expand)
    expect(screen.getByRole('link', { name: 'Games' })).toHaveTextContent('Games')
  })

  it('gives the room back in full screen, where macOS hides the lights', () => {
    asMacShell({ fullscreen: true })
    draw()
    const brand = screen.getByRole('link', { name: 'Blunderbase' })
    expect(brand).toHaveTextContent('Blunderbase')
    expect(brand.parentElement).not.toHaveClass('pl-[4.5rem]')
    expect(brand.parentElement).not.toHaveAttribute('data-tauri-drag-region')
  })

  it('is nothing in a browser tab or on the other platforms', () => {
    document.documentElement.dataset.shell = 'desktop'
    document.documentElement.dataset.platform = 'windows'
    draw()
    const nav = screen.getByRole('navigation', { name: 'Sections' })
    expect(nav.querySelector('[data-tauri-drag-region]')).toBeNull()
    expect(screen.getByRole('link', { name: 'Blunderbase' })).toHaveTextContent('Blunderbase')
  })
})

/** What More opens below `md`, and the `onClose` it is handed. */
function drawSheet({
  open = true,
  path = '/',
  demo = false,
  settings,
}: {
  open?: boolean
  path?: string
  demo?: boolean
  settings?: Record<string, number | null>
} = {}) {
  stub('open', 0)
  useCollections.mockReturnValue({ data: { collections: COLLECTIONS }, isPending: false })
  if (settings) useAppSettings.mockReturnValue({ data: settings, isPending: false })
  const onClose = vi.fn()
  render(
    <Shell demo={demo}>
      <MemoryRouter initialEntries={[path]}>
        <NavSheet open={open} onClose={onClose} />
      </MemoryRouter>
    </Shell>,
  )
  return onClose
}

describe('the phone’s sheet', () => {
  it('is not in the tree at all while it is closed', () => {
    drawSheet({ open: false })

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Stats' })).not.toBeInTheDocument()
  })

  it('holds the rail’s entries that are not tabs, in its order, then Help', () => {
    drawSheet({ settings: { repertoire_enabled: 1, correspondence_enabled: 1 } })

    const nav = screen.getByRole('navigation', { name: 'Sections' })
    const names = ['Collections', 'Explorer', 'Repertoire', 'Stats', 'Correspondence', 'Library', 'Analysis', 'Settings']
    const rows = names.map((name) => within(nav).getByRole('link', { name }))
    const inOrder = [...rows, within(nav).getByTestId('help')]
    for (const [index, node] of inOrder.slice(1).entries()) {
      expect(
        inOrder[index]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    for (const tab of ['Dashboard', 'Games', 'Board', 'Notes']) {
      expect(within(nav).queryByRole('link', { name: tab })).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /Collapse the navigation/ })).not.toBeInTheDocument()
  })

  it('keeps the pinned collections', () => {
    drawSheet()

    expect(screen.getByRole('link', { name: /League 2026/ })).toHaveAttribute(
      'href',
      pinnedCollectionHref(7),
    )
  })

  it('has the saved filters on Games, and only there', () => {
    drawSheet({ path: '/games' })
    expect(screen.getByRole('link', { name: 'Blunders' })).toBeInTheDocument()

    cleanup()
    drawSheet({ path: '/notes' })
    expect(screen.queryByRole('link', { name: 'Blunders' })).not.toBeInTheDocument()
  })

  it('says on the demo that it is one', () => {
    drawSheet({ demo: true })

    expect(screen.getByRole('link', { name: 'Demo' })).toBeInTheDocument()
  })

  it('unfolds the section it is opened in, the way the rail does', () => {
    drawSheet({ path: '/settings/general' })

    expect(screen.getByRole('link', { name: 'General' })).toBeInTheDocument()
  })

  it('closes on the backdrop', async () => {
    const onClose = drawSheet()

    await userEvent.click(screen.getByTestId('nav-backdrop'))

    expect(onClose).toHaveBeenCalled()
  })

  it('closes on its own button', async () => {
    const onClose = drawSheet()

    await userEvent.click(screen.getByRole('button', { name: 'Close the navigation' }))

    expect(onClose).toHaveBeenCalled()
  })

  it('closes on Escape', async () => {
    const onClose = drawSheet()

    await userEvent.keyboard('{Escape}')

    expect(onClose).toHaveBeenCalled()
  })

  it('leaves Escape to a question asked from it, and stays open', async () => {
    const onClose = drawSheet({ path: '/games' })

    await userEvent.click(
      screen.getByRole('button', { name: 'Forget the saved filter “Blunders”' }),
    )
    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes when a link in it is followed', async () => {
    const onClose = drawSheet()

    await userEvent.click(screen.getByRole('link', { name: 'Stats' }))

    expect(onClose).toHaveBeenCalled()
  })
})
