import { render, screen } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { SERVER_CAPABILITIES } from '@/lib/api/types'
import { RuntimeCapabilitiesProvider } from '@/lib/runtime/RuntimeCapabilitiesProvider'

import { routes } from './router'

/** The shell is the screens' frame and has tests of its own; here it only says where it is. */
vi.mock('@/components/shell/AppShell', () => ({
  AppShell: () => {
    const location = useLocation()
    return (
      <>
        <span data-testid="where">
          {location.pathname}
          {location.hash}
        </span>
        <Outlet />
      </>
    )
  },
}))

/** What the owner has switched on under Settings › General › Features; the routes follow it. */
const { useAppSettings } = vi.hoisted(() => ({ useAppSettings: vi.fn() }))
vi.mock('@/lib/api/queries', () => ({ useAppSettings }))

/** Every screen as its own name, so a test can tell which one a path ended on. */
vi.mock('./lazyRoutes', () => {
  const page = (name: string) => () => <h1>{name}</h1>
  return {
    AnalysisPage: page('AnalysisPage'),
    BoardPage: page('BoardPage'),
    AnalysisSettingsPage: page('AnalysisSettingsPage'),
    CollectionsPage: page('CollectionsPage'),
    CorrespondenceGamePage: page('CorrespondenceGamePage'),
    CorrespondencePage: page('CorrespondencePage'),
    CorrespondenceSettingsPage: page('CorrespondenceSettingsPage'),
    DashboardPage: page('DashboardPage'),
    EnginesPage: page('EnginesPage'),
    ExplorerPage: page('ExplorerPage'),
    GamePage: page('GamePage'),
    GamesPage: page('GamesPage'),
    GeneralSettingsPage: page('GeneralSettingsPage'),
    ImportPage: page('ImportPage'),
    LibraryManagePage: page('LibraryManagePage'),
    McpPage: page('McpPage'),
    NotesPage: page('NotesPage'),
    ReferenceGamePage: page('ReferenceGamePage'),
    RepertoirePage: page('RepertoirePage'),
    StatsPage: page('StatsPage'),
    BlundersPage: page('BlundersPage'),
  }
})

/** Every optional feature on unless a test says otherwise: most of these are about paths. */
const ALL_ON = { correspondence_enabled: 1, assistant_enabled: 1, repertoire_enabled: 1 }

function go(
  path: string,
  capabilities = SERVER_CAPABILITIES,
  /** Null is "not landed yet". */
  settings: Record<string, number | null> | null = ALL_ON,
) {
  useAppSettings.mockReturnValue({ data: settings ?? undefined, isPending: settings === null })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <RuntimeCapabilitiesProvider capabilities={capabilities}>
      <RouterProvider router={router} />
    </RuntimeCapabilitiesProvider>,
  )
}

describe('the settings routes', () => {
  it.each([
    ['/settings', '/settings/general', 'GeneralSettingsPage'],
    ['/settings/general', '/settings/general', 'GeneralSettingsPage'],
    ['/settings/analysis', '/settings/analysis', 'AnalysisSettingsPage'],
    ['/settings/correspondence', '/settings/correspondence', 'CorrespondenceSettingsPage'],
    ['/settings/engines', '/settings/engines', 'EnginesPage'],
    // Features and Account were pages of their own; each is a section of General now.
    ['/settings/features', '/settings/general#features', 'GeneralSettingsPage'],
    ['/settings/account', '/settings/general#account', 'GeneralSettingsPage'],
  ])('%s opens %s', (from, to, page) => {
    go(from)
    expect(screen.getByTestId('where')).toHaveTextContent(new RegExp(`^${to}$`))
    expect(screen.getByRole('heading', { name: page })).toBeInTheDocument()
  })

  // Engines and Machines were Compute's, and then Machines folded into Engines; the old
  // addresses, and the `/engines` before them, are in bookmarks, the manual's old links and
  // log lines, so each lands on the page that now holds what it meant.
  it.each([
    ['/compute', '/settings/engines', 'EnginesPage'],
    ['/compute/engines', '/settings/engines', 'EnginesPage'],
    ['/compute/machines', '/settings/engines', 'EnginesPage'],
    ['/settings/machines', '/settings/engines', 'EnginesPage'],
    ['/engines', '/settings/engines', 'EnginesPage'],
  ])('redirects the old %s to %s', (from, to, page) => {
    go(from)
    expect(screen.getByTestId('where')).toHaveTextContent(new RegExp(`^${to}$`))
    expect(screen.getByRole('heading', { name: page })).toBeInTheDocument()
  })
})

describe('the board', () => {
  it.each([
    [{ assistant_enabled: 0 }],
    [{ assistant_enabled: null }],
    [{ assistant_enabled: 1 }],
  ])('opens /board whatever the assistant is (%o)', (settings) => {
    go('/board', SERVER_CAPABILITIES, settings)
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/board$/)
    expect(screen.getByRole('heading', { name: 'BoardPage' })).toBeInTheDocument()
  })

  it('sends the old /live to /board', () => {
    go('/live', SERVER_CAPABILITIES, { assistant_enabled: 0 })
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/board$/)
    expect(screen.getByRole('heading', { name: 'BoardPage' })).toBeInTheDocument()
  })
})

describe('the routes behind Settings › General › Features', () => {
  it.each([
    ['/correspondence', 'CorrespondencePage'],
    ['/correspondence/7', 'CorrespondenceGamePage'],
    ['/settings/correspondence', 'CorrespondenceSettingsPage'],
    ['/repertoire', 'RepertoirePage'],
  ])('opens %s while its feature is on', (path, page) => {
    go(path)
    expect(screen.getByTestId('where')).toHaveTextContent(path)
    expect(screen.getByRole('heading', { name: page })).toBeInTheDocument()
  })

  it.each([
    ['/correspondence', { correspondence_enabled: 0 }],
    ['/correspondence/7', {}],
    ['/settings/correspondence', { correspondence_enabled: 0 }],
    ['/analysis/correspondence', { correspondence_enabled: 0 }],
    ['/repertoire', { repertoire_enabled: 0 }],
    ['/repertoire', {}],
  ])('sends %s to Features while it is off', (path, settings) => {
    go(path, SERVER_CAPABILITIES, settings)
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/general#features')
    expect(screen.getByRole('heading', { name: 'GeneralSettingsPage' })).toBeInTheDocument()
  })

  it('waits for the settings rather than bouncing a bookmark on a guess', () => {
    go('/correspondence', SERVER_CAPABILITIES, null)
    expect(screen.getByTestId('where')).toHaveTextContent('/correspondence')
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  // The page was `/assistant`, reached from the Help menu, before it was a settings page.
  it.each(['/settings/ai', '/assistant'])('opens AI / MCP at %s while the assistant is on', (path) => {
    go(path)
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/ai')
    expect(screen.getByRole('heading', { name: 'McpPage' })).toBeInTheDocument()
  })

  it.each(['/settings/ai', '/assistant'])('sends %s to Features while the assistant is off', (path) => {
    go(path, SERVER_CAPABILITIES, {})
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/general#features')
    expect(screen.getByRole('heading', { name: 'GeneralSettingsPage' })).toBeInTheDocument()
  })

  it('has no AI / MCP page where the installation serves no MCP', () => {
    go('/settings/ai', { ...SERVER_CAPABILITIES, mcp: false })
    expect(screen.queryByRole('heading', { name: 'McpPage' })).not.toBeInTheDocument()
  })
})

describe('the analysis routes', () => {
  it('opens the one Analysis page at /analysis', () => {
    go('/analysis')
    expect(screen.getByTestId('where')).toHaveTextContent('/analysis')
    expect(screen.getByRole('heading', { name: 'AnalysisPage' })).toBeInTheDocument()
  })

  // Bookmarks and links from before the settings moved keep landing somewhere true.
  it.each([
    ['/analysis/coverage', '/analysis', 'AnalysisPage'],
    ['/analysis/engine', '/settings/analysis', 'AnalysisSettingsPage'],
    ['/analysis/maia', '/settings/analysis', 'AnalysisSettingsPage'],
    ['/analysis/correspondence', '/settings/correspondence', 'CorrespondenceSettingsPage'],
  ])('redirects the old %s to %s', (from, to, page) => {
    go(from)
    expect(screen.getByTestId('where')).toHaveTextContent(to)
    expect(screen.getByRole('heading', { name: page })).toBeInTheDocument()
  })
})
