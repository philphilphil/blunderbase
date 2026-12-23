import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom'

import { AppShell } from '@/components/shell/AppShell'
import { TextLink } from '@/components/ui/text-link'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { useFeatures } from '@/lib/features'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import {
  AnalysisPage,
  AnalysisSettingsPage,
  BlundersPage,
  BoardPage,
  CollectionsPage,
  CorrespondenceGamePage,
  CorrespondencePage,
  CorrespondenceSettingsPage,
  DashboardPage,
  EnginesPage,
  ExplorerPage,
  GamePage,
  GamesPage,
  GeneralSettingsPage,
  ImportPage,
  LibraryManagePage,
  McpPage,
  NotesPage,
  ReferenceGamePage,
  RepertoirePage,
  StatsPage,
} from './lazyRoutes'

function NotFound() {
  const { t } = useLingui()
  return (
    <PageBody>
      <SetPageChrome breadcrumb={[{ label: t`Not found` }]} />
      <p className="text-data text-body">
        <Trans>That route does not exist.</Trans>
      </p>
      <TextLink to="/" className="text-data">
        <Trans>Back to the dashboard</Trans>
      </TextLink>
    </PageBody>
  )
}

function McpRoute({ children }: { children: ReactNode }) {
  return useRuntimeCapabilities().mcp ? <>{children}</> : <Navigate to="/" replace />
}

/**
 * Where an optional feature is switched on: the Features section of Settings › General.
 * It was a page of its own, and its old address lands here too.
 */
const FEATURES = '/settings/general#features'

/**
 * An optional feature's screens exist only while the owner has it switched on under
 * Features, on Settings › General — the same shape as `McpRoute` above, with the deployment's own
 * setting in place of a runtime capability. Correspondence (its screens and its settings
 * page) is behind one, and so are the repertoire's page and the assistant's keys and
 * client setup (Settings › AI / MCP); the Board is not, because it is an analysis board
 * first and only shows the assistant's panels while it is on.
 *
 * Off lands on Features rather than on the dashboard: whoever followed a bookmark to
 * `/correspondence` was after the mode, and Features is where it is switched on.
 *
 * The redirect waits for the settings to land rather than bouncing on a `undefined`:
 * arriving at `/correspondence/7` from a bookmark would otherwise be a trip to Features
 * for everyone, mode on or off. The API itself is not gated — a deployment that has
 * switched the mode off must still be able to read the games it holds.
 */
function FeatureRoute({
  feature,
  children,
}: {
  feature: 'correspondence' | 'repertoire' | 'assistant'
  children: ReactNode
}) {
  const features = useFeatures()
  if (!features.loaded) return null
  return features[feature] ? <>{children}</> : <Navigate to={FEATURES} replace />
}

/**
 * Every route in one place. Screens live in their own directory under `src/routes/` and
 * are re-exported from an `index.ts`, so a page can be rebuilt without this file or the
 * shell changing.
 *
 * The table is exported apart from the browser router built from it so a test can mount
 * the same routes in memory and follow a redirect (`router.test.tsx`).
 */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'games', element: <GamesPage /> },
      { path: 'games/:id', element: <GamePage /> },
      { path: 'collections', element: <CollectionsPage /> },
      { path: 'explorer', element: <ExplorerPage /> },
      {
        path: 'repertoire',
        element: (
          <FeatureRoute feature="repertoire">
            <RepertoirePage />
          </FeatureRoute>
        ),
      },
      // A leaf, not a destination: it is reached from the explorer's model-game list, so
      // it is deliberately absent from the rail and the command palette.
      { path: 'reference/:source/:gameId', element: <ReferenceGamePage /> },
      { path: 'notes', element: <NotesPage /> },
      { path: 'stats', element: <StatsPage /> },
      // A leaf: every blunder behind one row of Stats, opened by pressing the row.
      { path: 'stats/blunders', element: <BlundersPage /> },
      { path: 'library', element: <Navigate to="/library/import" replace /> },
      { path: 'library/import', element: <ImportPage /> },
      { path: 'library/manage', element: <LibraryManagePage /> },
      { path: 'import', element: <Navigate to="/library/import" replace /> },
      // Analysis is status only — what has been run over the library and what is left — so
      // it is one page and the entry is that page. Its configuration moved to Settings; the
      // old addresses keep working as redirects, for bookmarks and the manual's old links.
      { path: 'analysis', element: <AnalysisPage /> },
      { path: 'analysis/coverage', element: <Navigate to="/analysis" replace /> },
      { path: 'analysis/engine', element: <Navigate to="/settings/analysis" replace /> },
      { path: 'analysis/maia', element: <Navigate to="/settings/analysis" replace /> },
      {
        path: 'analysis/correspondence',
        element: <Navigate to="/settings/correspondence" replace />,
      },
      // Settings is a heading like Library: every setting the owner can change in the app,
      // a page per kind. General holds the app's own — display, the switches of the optional
      // parts, the account; Correspondence
      // holds only that mode's numbers, so it exists while the mode does. Engines is what is
      // installed, where it runs and how much runs at once — it took in Machines, which was a
      // page of its own, and before that both were a heading of their own, Compute. Every
      // old address, and the older `/engines`, lands on it.
      { path: 'compute', element: <Navigate to="/settings/engines" replace /> },
      { path: 'compute/engines', element: <Navigate to="/settings/engines" replace /> },
      { path: 'compute/machines', element: <Navigate to="/settings/engines" replace /> },
      { path: 'engines', element: <Navigate to="/settings/engines" replace /> },
      { path: 'settings', element: <Navigate to="/settings/general" replace /> },
      { path: 'settings/general', element: <GeneralSettingsPage /> },
      // Features and Account were pages; they are sections of General now, and the old
      // addresses land on them. Where there is no password there is no Account section,
      // and the address is simply the top of the page.
      { path: 'settings/features', element: <Navigate to={FEATURES} replace /> },
      { path: 'settings/account', element: <Navigate to="/settings/general#account" replace /> },
      { path: 'settings/analysis', element: <AnalysisSettingsPage /> },
      {
        path: 'settings/correspondence',
        element: (
          <FeatureRoute feature="correspondence">
            <CorrespondenceSettingsPage />
          </FeatureRoute>
        ),
      },
      { path: 'settings/engines', element: <EnginesPage /> },
      { path: 'settings/machines', element: <Navigate to="/settings/engines" replace /> },
      // `/mcp` is the server itself, so the human-facing setup page is Settings › AI / MCP.
      // It was `/assistant` while the Help menu held it; bookmarks and the manual's old
      // links keep landing on it.
      {
        path: 'settings/ai',
        element: (
          <McpRoute>
            <FeatureRoute feature="assistant">
              <McpPage />
            </FeatureRoute>
          </McpRoute>
        ),
      },
      { path: 'assistant', element: <Navigate to="/settings/ai" replace /> },
      // The shared analysis board. It was `/live` while it was only the assistant's; the
      // old address keeps working for bookmarks and the manual's old links.
      { path: 'board', element: <BoardPage /> },
      { path: 'live', element: <Navigate to="/board" replace /> },
      {
        path: 'correspondence',
        element: (
          <FeatureRoute feature="correspondence">
            <CorrespondencePage />
          </FeatureRoute>
        ),
      },
      {
        path: 'correspondence/:id',
        element: (
          <FeatureRoute feature="correspondence">
            <CorrespondenceGamePage />
          </FeatureRoute>
        ),
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]

export const router = createBrowserRouter(routes)
