import { lazy } from 'react'

export const AnalysisPage = lazy(() =>
  import('@/routes/analysis').then((route) => ({ default: route.AnalysisPage })),
)
export const GeneralSettingsPage = lazy(() =>
  import('@/routes/settings').then((route) => ({ default: route.GeneralSettingsPage })),
)
export const FeaturesSettingsPage = lazy(() =>
  import('@/routes/settings').then((route) => ({ default: route.FeaturesSettingsPage })),
)
export const AnalysisSettingsPage = lazy(() =>
  import('@/routes/settings').then((route) => ({ default: route.AnalysisSettingsPage })),
)
export const CorrespondenceSettingsPage = lazy(() =>
  import('@/routes/settings').then((route) => ({ default: route.CorrespondenceSettingsPage })),
)
export const AccountSettingsPage = lazy(() =>
  import('@/routes/settings').then((route) => ({ default: route.AccountSettingsPage })),
)
export const BoardPage = lazy(() =>
  import('@/routes/board').then((route) => ({ default: route.BoardPage })),
)
export const CollectionsPage = lazy(() =>
  import('@/routes/collections').then((route) => ({ default: route.CollectionsPage })),
)
export const CorrespondencePage = lazy(() =>
  import('@/routes/correspondence').then((route) => ({ default: route.CorrespondencePage })),
)
export const CorrespondenceGamePage = lazy(() =>
  import('@/routes/correspondence').then((route) => ({ default: route.CorrespondenceGamePage })),
)
export const DashboardPage = lazy(() =>
  import('@/routes/dashboard').then((route) => ({ default: route.DashboardPage })),
)
export const EnginesPage = lazy(() =>
  import('@/routes/engines').then((route) => ({ default: route.EnginesPage })),
)
export const ExplorerPage = lazy(() =>
  import('@/routes/explorer').then((route) => ({ default: route.ExplorerPage })),
)
export const GamePage = lazy(() =>
  import('@/routes/game').then((route) => ({ default: route.GamePage })),
)
export const GamesPage = lazy(() =>
  import('@/routes/games').then((route) => ({ default: route.GamesPage })),
)
export const ImportPage = lazy(() =>
  import('@/routes/import').then((route) => ({ default: route.ImportPage })),
)
export const LibraryManagePage = lazy(() =>
  import('@/routes/import').then((route) => ({ default: route.LibraryManagePage })),
)
export const McpPage = lazy(() =>
  import('@/routes/mcp').then((route) => ({ default: route.McpPage })),
)
export const ReferenceGamePage = lazy(() =>
  import('@/routes/reference').then((route) => ({ default: route.ReferenceGamePage })),
)
export const RepertoirePage = lazy(() =>
  import('@/routes/repertoire').then((route) => ({ default: route.RepertoirePage })),
)
export const NotesPage = lazy(() =>
  import('@/routes/notes').then((route) => ({ default: route.NotesPage })),
)
export const StatsPage = lazy(() =>
  import('@/routes/stats').then((route) => ({ default: route.StatsPage })),
)

/**
 * The chunk a destination needs, by the first segment of its path — the same `import()`
 * specifiers as above, which is what makes Vite hand back the same chunk rather than a
 * second copy of it.
 *
 * A screen split into its own chunk is fetched the first time it is opened, and the reader
 * sees the shell's "Loading…" in the meantime. Pointing at a rail entry is a second or so
 * of warning that a screen is about to be asked for, which is longer than the fetch takes;
 * `preloadRoute` spends it, so the screen is already here by the time it is clicked.
 */
const CHUNKS: Record<string, () => Promise<unknown>> = {
  '': () => import('@/routes/dashboard'),
  games: () => import('@/routes/games'),
  collections: () => import('@/routes/collections'),
  explorer: () => import('@/routes/explorer'),
  repertoire: () => import('@/routes/repertoire'),
  reference: () => import('@/routes/reference'),
  notes: () => import('@/routes/notes'),
  stats: () => import('@/routes/stats'),
  library: () => import('@/routes/import'),
  import: () => import('@/routes/import'),
  analysis: () => import('@/routes/analysis'),
  settings: () => import('@/routes/settings'),
  board: () => import('@/routes/board'),
  live: () => import('@/routes/board'),
  correspondence: () => import('@/routes/correspondence'),
}

/** Fetch the chunk behind `path` now, so opening it later costs nothing. Safe to repeat. */
export function preloadRoute(path: string): void {
  const [first, second] = path.replace(/^\//, '').split(/[/?#]/)
  // `/games` is the library and `/games/7` is a game — two screens, two chunks. Settings'
  // Engines page is its own chunk too (`routes/engines`), apart from the pages that are
  // forms; the old Machines address redirects there, so it warms the same chunk. AI / MCP
  // is a third (`routes/mcp`).
  const load =
    first === 'games' && second
      ? () => import('@/routes/game')
      : first === 'settings' && (second === 'engines' || second === 'machines')
        ? () => import('@/routes/engines')
        : first === 'settings' && second === 'ai'
          ? () => import('@/routes/mcp')
          : CHUNKS[first ?? '']
  // A chunk that fails to fetch fails again, and says so, when the route is actually opened.
  load?.().catch(() => {})
}
