/**
 * TanStack Query bindings over `endpoints.ts`.
 *
 * Nothing here polls: freshness comes from the `/events` socket, which invalidates these
 * keys (see `src/lib/events/invalidation.ts`). The one exception is the queue widget,
 * which keeps a slow poll as a floor for when the socket is down.
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseQueryOptions,
} from '@tanstack/react-query'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'

import { ownWrite } from '@/lib/events/ownWrites'
import { readLocalColumns, writeLocalColumns } from '@/lib/games/demoColumns'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { toast } from '@/lib/toast'

import { featureOn } from './appSettings'
import { ApiError, type Download } from './client'
import * as api from './endpoints'
import { queryKeys } from './keys'
import { READ_ONLY } from './readOnly'
import { DEFAULT_MAIA_TARGET_ELO, SERVER_CAPABILITIES } from './types'
import type {
  AnalysisRequest,
  AppSettings,
  AppSettingsUpdate,
  AuthStatus,
  BatchAnalysisRequest,
  Collection,
  CollectionCreate,
  CollectionGamesAdded,
  CollectionGamesRemoved,
  CollectionUpdate,
  Color,
  CorrespondenceExpand,
  CorrespondenceFinishRequest,
  CorrespondenceGameCreate,
  CorrespondenceGameUpdate,
  CorrespondenceNodeCreate,
  CorrespondenceNodeUpdate,
  CorrespondencePgnImport,
  CorrespondenceRefresh,
  CorrespondenceSearchCreate,
  CorrespondenceState,
  EngineCreate,
  EngineDeleteResult,
  EngineRolesUpdate,
  EngineUpdate,
  GameColumns,
  GameColumnsUpdate,
  GameFilters,
  GameSummary,
  DeletionsForgotten,
  GamesRemoved,
  ImportRequest,
  SyncedGamesReset,
  SyncSchedule,
  LineCreate,
  LineResponse,
  MaiaModel,
  MaiaModelSpeed,
  MaiaPredictions,
  MaiaPredictionsDeleted,
  MaiaSize,
  McpKeyCreate,
  NoteCreate,
  NoteExportFormat,
  NoteResponse,
  NoteSymbols,
  NoteUpdate,
  ReferenceSource,
  RepertoireLineCreate,
  RepertoireMoveUpdate,
  RunnerCreate,
  RunnerUpdate,
  StoredFilter,
  StoredFilterCreate,
  SampleRequest,
  Source,
  TourState,
} from './types'

type Options<T> = Omit<UseQueryOptions<T, Error, T>, 'queryKey' | 'queryFn'>

// --- auth -----------------------------------------------------------------

/**
 * The gate's single source of truth (`lib/auth/AuthProvider.tsx` derives the screen from
 * it). Every mutation below writes its answer straight into this key rather than
 * invalidating it: the routes all answer with the same `AuthStatus`, so a round trip to
 * ask what we were just told would only add a frame of the wrong screen.
 */
export function useAuthStatus(options?: Options<Awaited<ReturnType<typeof api.authStatus>>>) {
  return useQuery({ queryKey: queryKeys.auth(), queryFn: api.authStatus, ...options })
}

/**
 * Every level this deployment asks Maia at, off the bootstrap payload every screen already
 * has — lowest first, and never empty once it has landed.
 *
 * `useAuthStatus` here subscribes to the query `AuthProvider` mounted rather than issuing a
 * second one. `null` is the payload not having arrived yet, never a deployment without
 * levels: there are always levels. A deployment that predates the list (or a status this
 * client made up for itself, signed out) is read as the single level it does name.
 */
export function useMaiaElos(): number[] | null {
  const { data } = useAuthStatus()
  if (!data) return null
  const elos = data.maia_elos
  if (Array.isArray(elos) && elos.length > 0) return elos
  return typeof data.maia_target_elo === 'number' ? [data.maia_target_elo] : null
}

/**
 * The first of `useMaiaElos` — kept for the screens that show a single level, and for the
 * one place a level has to be named without a choice.
 */
export function useMaiaTargetElo(): number | null {
  return useMaiaElos()?.[0] ?? null
}

function useAuthMutation<Variables>(
  mutationFn: (variables: Variables) => Promise<AuthStatus>,
  options?: UseMutationOptions<AuthStatus, Error, Variables>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    ...options,
    onSuccess: (...args) => {
      client.setQueryData(queryKeys.auth(), args[0])
      options?.onSuccess?.(...args)
    },
    onError: (...args) => {
      // The two 409s — logging in to a deployment with no password yet, setting one on a
      // deployment that already has one — both mean the screen we are on is out of date
      // about the *deployment*, not about the password. Asking again is the whole fix.
      if (args[0] instanceof ApiError && args[0].status === 409) {
        void client.invalidateQueries({ queryKey: queryKeys.auth() })
      }
      options?.onError?.(...args)
    },
  })
}

export function useLogin(options?: UseMutationOptions<AuthStatus, Error, string>) {
  return useAuthMutation((password: string) => api.login(password), options)
}

export function useSetupPassword(options?: UseMutationOptions<AuthStatus, Error, string>) {
  return useAuthMutation((password: string) => api.setupPassword(password), options)
}

/** The cookie is re-issued, so this browser stays signed in while every other one does not. */
export function useChangePassword(
  options?: UseMutationOptions<AuthStatus, Error, { current: string; next: string }>,
) {
  return useAuthMutation(
    ({ current, next }: { current: string; next: string }) => api.changePassword(current, next),
    options,
  )
}

/**
 * Signing out cannot fail: a 204 and a lost cookie are the same outcome as a network error
 * on the way to one, so both land on the login screen. Clearing what the session cached is
 * `AuthProvider`'s job, once the app has come off the screen.
 */
export function useLogout(options?: UseMutationOptions<void, Error, void>) {
  const client = useQueryClient()
  // The level survives the sign-out: it is the deployment's, not the session's, and the
  // login screen has no way to ask for it again.
  const signedOut = () =>
    client.setQueryData<AuthStatus>(queryKeys.auth(), (previous) => ({
      setup_required: false,
      authenticated: false,
      capabilities: previous?.capabilities ?? SERVER_CAPABILITIES,
      maia_target_elo: previous?.maia_target_elo ?? DEFAULT_MAIA_TARGET_ELO,
    }))
  return useMutation({
    mutationFn: api.logout,
    ...options,
    onSuccess: (...args) => {
      signedOut()
      options?.onSuccess?.(...args)
    },
    onError: (...args) => {
      signedOut()
      options?.onError?.(...args)
    },
  })
}

// --- settings --------------------------------------------------------------

/** What the analysis configuration pages render from. */
export function useAppSettings(options?: Options<Awaited<ReturnType<typeof api.getAppSettings>>>) {
  return useQuery({ queryKey: queryKeys.settings(), queryFn: api.getAppSettings, ...options })
}

/**
 * Save the settings, and make every screen that was rendered against the old ones catch up.
 *
 * The Maia levels are not only this page's: they ride on the bootstrap payload
 * (`useMaiaElos`) and they are the levels the analysis board asks its live questions at.
 * So the write invalidates `auth` and `maia` as well as its own key — and `analysis` whole,
 * because the coverage answer's Maia block is a reading *of* the levels that were just
 * changed: which of them the library carries, how many games are missing one, and what a
 * fill would therefore cost. The game page and the Analysis page both catch up without a
 * reload.
 *
 * `correspondence` goes too, for the same reason one step further out: the search picker
 * and its default are `GET /correspondence/status` read through the engine list this form
 * writes, so a save that left that key cached would leave the picker offering the order
 * that was just replaced.
 *
 * And the notes, when either switch of note sharing moved: a note carries its signed address
 * (`share_url`) only while both are on. Only then, because a save from any other form
 * leaves the two alone and has no reason to ask for the notes again.
 */
export function useSaveAppSettings(
  options?: UseMutationOptions<AppSettings, Error, AppSettingsUpdate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: AppSettingsUpdate) => api.saveAppSettings(body),
    ...options,
    onSuccess: (...args) => {
      const before = client.getQueryData<AppSettings>(queryKeys.settings())
      client.setQueryData(queryKeys.settings(), args[0])
      if (
        featureOn(before, 'note_sharing_enabled') !== featureOn(args[0], 'note_sharing_enabled') ||
        featureOn(before, 'note_previews_enabled') !== featureOn(args[0], 'note_previews_enabled')
      ) {
        void client.invalidateQueries({ queryKey: queryKeys.notes() })
      }
      // Maia's switch decides what a game carries, who has a role and what a practice game
      // can be against, so whatever was read under the other position is read again.
      if (featureOn(before, 'maia_enabled') !== featureOn(args[0], 'maia_enabled')) {
        void client.invalidateQueries({ queryKey: queryKeys.gameDetails() })
        void client.invalidateQueries({ queryKey: queryKeys.engines() })
        void client.invalidateQueries({ queryKey: queryKeys.queue() })
      }
      void client.invalidateQueries({ queryKey: queryKeys.auth() })
      void client.invalidateQueries({ queryKey: queryKeys.maia() })
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      void client.invalidateQueries({ queryKey: queryKeys.correspondence() })
      // The queue's cap is applied to the running workers on save, and `/runners/status`
      // is where the Engines page's local machine reads the cap in force — so it is asked again.
      void client.invalidateQueries({ queryKey: queryKeys.runners() })
      // `/runners/status` reports the queue's cap and whether the row has moved past it,
      // so the Engines page says "saved N, running on M" the moment the save lands.
      void client.invalidateQueries({ queryKey: queryKeys.runnersStatus() })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Whether the owner has been through the orientation tour.
 *
 * Not on the bootstrap payload, and deliberately a second call: the tour has to wait for a
 * screen to point at anyway, so nothing is gained by knowing a frame earlier — and
 * `AuthStatus` is the payload every unauthenticated caller gets back too.
 */
export function useTourState(options?: Options<Awaited<ReturnType<typeof api.getTourState>>>) {
  return useQuery({ queryKey: queryKeys.tour(), queryFn: api.getTourState, ...options })
}

/** Record the tour as done, or put it back — "Show the tour again" writes `false`. */
export function useSetTourSeen(options?: UseMutationOptions<TourState, Error, boolean>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (seen: boolean) => api.setTourSeen(seen),
    ...options,
    onSuccess: (...args) => {
      client.setQueryData(queryKeys.tour(), args[0])
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Column saves sent and not yet settled, per client. `useSaveGameColumns` keeps it rather
 * than asking `isMutating`, because how a scoped mutation still waiting its turn is counted
 * there is not something to lean on — and the whole point of the count is the saves that
 * are waiting. Per client so that two test clients cannot see each other's saves.
 */
const columnSaves = new WeakMap<QueryClient, number>()

function pendingColumnSaves(client: QueryClient): number {
  return columnSaves.get(client) ?? 0
}

/**
 * Bumped when a column save is sent and again when it settles, per client. A read compares
 * it from when it was asked to when it is answered: a read asked before a save settled may
 * have been served the row from before that save, even though no save is pending by the
 * time its answer lands — the pending count alone, looked at on arrival, would take it.
 */
const columnSaveRounds = new WeakMap<QueryClient, number>()

function columnSaveRound(client: QueryClient): number {
  return columnSaveRounds.get(client) ?? 0
}

function nextColumnSaveRound(client: QueryClient): void {
  columnSaveRounds.set(client, columnSaveRound(client) + 1)
}

/**
 * How the owner arranged the games list's columns (`routes/games/useGameColumns.ts` turns
 * it into the list's columns).
 *
 * Until the server answers, the list is drawn from this browser's copy of the last answer
 * (`lib/games/demoColumns.ts`), so a reload shows the owner's columns rather than flashing
 * the default first; every answer rewrites that copy, so a change made on another machine
 * is where the next visit here starts. On the read-only demo there is no server copy to ask
 * for — the visitor's choice cannot be written there — so the query is off and the browser's
 * copy is the answer. `enabled` is set only there, so a caller's (or a test client's)
 * default stands everywhere else.
 *
 * An answer that lands while a save is still on its way, or that was asked for before a save
 * settled, may be older than what is on screen, so it is not taken — not into the cache and
 * not into this browser's copy: the save's own answer settles it (`useSaveGameColumns`).
 * The read is cancellable, so the one a click cancels really stops rather than landing late.
 */
export function useGameColumnsPref(options?: Options<GameColumns>) {
  const client = useQueryClient()
  const { read_only: demo } = useRuntimeCapabilities()
  return useQuery({
    queryKey: queryKeys.gameColumns(),
    queryFn: async ({ signal }) => {
      const asked = columnSaveRound(client)
      const answer = await api.getGameColumns(signal)
      if (pendingColumnSaves(client) > 0 || columnSaveRound(client) !== asked) {
        return client.getQueryData<GameColumns>(queryKeys.gameColumns()) ?? answer
      }
      writeLocalColumns(answer)
      return answer
    },
    placeholderData: () => readLocalColumns() ?? undefined,
    ...(demo ? { enabled: false, initialData: () => readLocalColumns() ?? undefined } : {}),
    ...options,
  })
}

/**
 * Save an arrangement of the games list's columns — the app's first optimistic write.
 *
 * A column choice is a click whose answer the owner is already looking at: the list is
 * redrawn the moment a box is ticked, not a round trip later, and fifteen quick moves in the
 * column menu must not wait on fifteen. So `save` writes the cache and this browser's copy
 * itself, at click time — not in `onMutate`, which for a scoped mutation waits its turn —
 * and only then sends the PUT.
 *
 * The PUTs go out one at a time, in click order (`scope`): sent side by side they could land
 * in any order and leave the server with an older arrangement than the screen. Every PUT
 * carries the whole arrangement, so there is nothing to roll back to: the newest save to
 * settle is complete. Its answer is taken only when no newer save is still waiting behind
 * it — an earlier answer would put back a state the owner has already clicked past. A
 * failure says so in a toast (the column menu is a popover, with no panel to put a red line
 * in), and when it was the newest save, the list is asked for again, so the screen and this
 * browser's copy come back to what the server actually holds.
 *
 * On the read-only demo nothing is sent: the browser's copy is the visitor's only one, and
 * a PUT would only be refused with a "read-only" toast on every click.
 */
export function useSaveGameColumns() {
  const client = useQueryClient()
  const { read_only: demo } = useRuntimeCapabilities()
  const { t } = useLingui()
  const { mutate } = useMutation({
    mutationKey: queryKeys.gameColumns(),
    scope: { id: 'gameColumns' },
    mutationFn: (body: GameColumnsUpdate) => api.saveGameColumns(body),
    // On the options, not on `mutate`: these run for every save, not only the latest.
    onSuccess: (answer) => {
      if (pendingColumnSaves(client) !== 1) return
      client.setQueryData(queryKeys.gameColumns(), answer)
      writeLocalColumns(answer)
    },
    onError: () => {
      toast.error(t`Could not save the columns`)
    },
    onSettled: (_answer, error) => {
      const left = Math.max(0, pendingColumnSaves(client) - 1)
      columnSaves.set(client, left)
      // Before the read below is asked, so that read counts as asked after this save.
      nextColumnSaveRound(client)
      // Asked again only once this save no longer counts, or the read would see it still
      // pending and keep the failed state on screen instead of the server's.
      if (error && left === 0) void client.invalidateQueries({ queryKey: queryKeys.gameColumns() })
    },
  })
  const save = useCallback(
    (body: GameColumnsUpdate) => {
      const shown: GameColumns =
        body.order === null ? { order: [], hidden: [] } : { order: body.order, hidden: body.hidden }
      // A read in flight was asked before this click, and would land over it.
      void client.cancelQueries({ queryKey: queryKeys.gameColumns() })
      client.setQueryData(queryKeys.gameColumns(), shown)
      writeLocalColumns(shown)
      if (demo) return
      columnSaves.set(client, pendingColumnSaves(client) + 1)
      nextColumnSaveRound(client)
      mutate(body)
    },
    [client, demo, mutate],
  )
  return { save }
}

// --- games ----------------------------------------------------------------

export function useGames(query: api.GameQuery = {}, options?: Options<Awaited<ReturnType<typeof api.listGames>>>) {
  return useQuery({
    queryKey: queryKeys.gameList(query),
    queryFn: () => api.listGames(query),
    ...options,
  })
}

export function useGameCards(
  query: api.GameQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.listGameCards>>>,
) {
  return useQuery({
    queryKey: queryKeys.gameCards(query),
    queryFn: () => api.listGameCards(query),
    ...options,
  })
}

export function useGame(
  id: number,
  query: api.GameDetailQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.getGame>>>,
) {
  return useQuery({
    queryKey: queryKeys.gameDetail(id, query),
    queryFn: () => api.getGame(id, query),
    ...options,
  })
}

/**
 * Show the engine on one game, or hold it back again (`GameSummary.engine_hidden`).
 *
 * Every games query goes: the detail this button sits on, the list rows and the dashboard
 * cards all carry the flag and all hide the verdict by it. Stats and the explorer do not
 * move — nothing about the analysis changed, only whether this game's screens show it.
 */
export function useSetGameEngineHidden(
  options?: UseMutationOptions<GameSummary, Error, { gameId: number; hidden: boolean }>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ gameId, hidden }) => api.setGameEngineHidden(gameId, hidden),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.games() })
      options?.onSuccess?.(...args)
    },
  })
}

/** `useSetGameEngineHidden` over a selection — the games page's footer. */
export function useSetGamesEngineHidden(
  options?: UseMutationOptions<{ games: number }, Error, { gameIds: number[]; hidden: boolean }>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ gameIds, hidden }) => api.setGamesEngineHidden(gameIds, hidden),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.games() })
      options?.onSuccess?.(...args)
    },
  })
}

/** The complete portable game library as a single PGN document. */
export function useExportLibrary(options?: UseMutationOptions<Download, Error, void>) {
  return useMutation({ mutationFn: () => api.exportLibrary(), ...options })
}

/** Cheap estimate for setting expectations before the native browser download begins. */
export function useBackupEstimate() {
  return useQuery({ queryKey: queryKeys.backupEstimate(), queryFn: api.getBackupEstimate })
}

/** Prepare the verified file; its receipt is then handed to a native browser download. */
export function usePrepareBackup(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.prepareBackup>>, Error, void>,
) {
  return useMutation({ mutationFn: () => api.prepareBackup(), ...options })
}

/**
 * What holds something about a game, so has to be read again once games are gone. Whole
 * prefixes rather than the keys a page happens to hold: any screen the app has rendered may
 * have been rendered against a game that no longer exists.
 */
const TOUCHED_BY_A_DELETE = [
  queryKeys.games(),
  queryKeys.stats(),
  queryKeys.analysis(),
  queryKeys.explorer(),
  queryKeys.notes(),
  queryKeys.lines(),
  // The games leave every collection they were in, whose counts are on the Collections
  // screen's cards and in the Collection filter.
  queryKeys.collections(),
  // A correspondence game can be among them, and the rail counts those.
  queryKeys.correspondence(),
]

/** How many games the reset would take: the number on its card and in its confirmation. */
export function useSyncedGames() {
  return useQuery({ queryKey: queryKeys.syncedGames(), queryFn: api.getSyncedGames })
}

/** Reset the synced games, after the confirmation appropriate to this runtime. */
export function useResetSyncedGames(
  options?: UseMutationOptions<SyncedGamesReset, Error, string | undefined>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (password: string | undefined) => api.resetSyncedGames(password),
    ...options,
    onSuccess: (...args) => {
      // The sync history went with the games.
      for (const queryKey of [...TOUCHED_BY_A_DELETE, queryKeys.imports()]) {
        void client.invalidateQueries({ queryKey })
      }
      options?.onSuccess?.(...args)
    },
  })
}

/** The games an import is refusing to store again, for the Manage screen's list. */
export function useDeletedGames(query: { limit?: number; offset?: number } = {}) {
  return useQuery({
    queryKey: queryKeys.deletedGames(query),
    queryFn: () => api.listDeletedGames(query),
  })
}

/**
 * Forget some deletions, or all of them when called with nothing: "Allow again" on the page.
 *
 * Only the list itself is invalidated: forgetting brings no game back, so no games query,
 * no stat and no explorer row moved. What changed is what the *next* import will do.
 */
export function useForgetDeletions(
  options?: UseMutationOptions<DeletionsForgotten, Error, number[] | undefined>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (ids?: number[]) => api.forgetDeletions(ids),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.library() })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Delete one game or a selection of them. Unlike after a reset, `['import']` is left alone:
 * the sync history survives a delete, so no job row moved.
 */
export function useDeleteGames(
  options?: UseMutationOptions<GamesRemoved, Error, number[]>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (gameIds: number[]) => api.deleteGames(gameIds),
    ...options,
    onSuccess: (...args) => {
      // Every deleted game is written into the record the Manage screen lists.
      for (const queryKey of [...TOUCHED_BY_A_DELETE, queryKeys.library()]) {
        void client.invalidateQueries({ queryKey })
      }
      options?.onSuccess?.(...args)
    },
  })
}

// --- saved filters --------------------------------------------------------

/** The saved filters as the server stores them; screens read `useSavedFilters` instead. */
export function useStoredFilters(options?: Options<Awaited<ReturnType<typeof api.listSavedFilters>>>) {
  return useQuery({
    queryKey: queryKeys.savedFilters(),
    queryFn: api.listSavedFilters,
    ...options,
  })
}

/**
 * Save a cut, and forget one. The tab that wrote refetches the list itself rather than
 * waiting for the socket, which may be down; the echo asks once more, for a handful of rows.
 */
export function useSaveFilter(options?: UseMutationOptions<StoredFilter, Error, StoredFilterCreate>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: StoredFilterCreate) => api.saveFilter(body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.savedFilters() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useForgetFilter() {
  const client = useQueryClient()
  const { t } = useLingui()
  return useMutation({
    mutationFn: (id: number) => api.forgetFilter(id),
    onError: (error) => {
      // Already gone, forgotten in another tab: the refetch below takes the row away. And
      // the shell says why the demo refuses (`lib/api/readOnly.ts`).
      if (error instanceof ApiError && (error.status === 404 || error.error === READ_ONLY)) return
      // The rail has no place for a red line, so this one is a toast.
      toast.error(t`Could not forget the filter`)
    },
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.savedFilters() }),
  })
}

// --- collections ----------------------------------------------------------

/**
 * Every collection, by name. The Collection filter chip, the chips on every row and game
 * header, the checklists and the command palette all read this one query, so a chip is
 * drawn from an id without a request of its own. The Collections screen's cards read
 * `useCollectionOverview` instead.
 */
export function useCollections(options?: Options<Awaited<ReturnType<typeof api.listCollections>>>) {
  return useQuery({
    queryKey: queryKeys.collectionList(),
    queryFn: api.listCollections,
    ...options,
  })
}

/**
 * Every collection with its score line, for the Collections screen's cards. Its own query
 * under the collections root rather than a flag on `useCollections`: the plain list is read
 * by every chip and name lookup and stays cheap, and this one asks the server to fold every
 * collection's games — `collections.changed` still refreshes it, being under the same root.
 */
export function useCollectionOverview(
  options?: Options<Awaited<ReturnType<typeof api.getCollectionOverview>>>,
) {
  return useQuery({
    queryKey: queryKeys.collectionOverview(),
    queryFn: api.getCollectionOverview,
    ...options,
  })
}

/**
 * What a change to which games are in a collection makes stale: the collections (counts,
 * score lines), every games query (each row carries its memberships, and a page filtered to
 * the collection lists different games), and Stats and the explorer, which can be scoped
 * to one. The same four roots the socket's `collections.changed` names for a membership
 * change, so a frame about another write that lands meanwhile is read by this refresh too.
 */
const MEMBERSHIP_MOVED: QueryKey[] = [
  queryKeys.collections(),
  queryKeys.games(),
  queryKeys.stats(),
  queryKeys.explorer(),
]

/** A change to the collection alone — its name, colour, description or rule. */
const COLLECTION_ONLY: QueryKey[] = [queryKeys.collections()]

/**
 * One collection write from this tab: sent, then refreshed here once, with the socket's
 * echo of it taken out (`lib/events/ownWrites.ts`) so it cannot cancel these refetches and
 * send them again. `moved` reads the answer for which collection it was, whether games
 * moved and whether the server announced the write at all — it announces a membership
 * change only when one happened. The collection and the membership flag are what the echo
 * will carry, which is how it is told from another write's frame. `guessed` says `games`
 * is a guess the answer could not settle, so the echo may say either.
 */
function collectionsWrite<T>(
  client: QueryClient,
  write: () => Promise<T>,
  moved: (result: T) => { id: number; games: boolean; announced: boolean; guessed?: boolean },
): Promise<T> {
  return ownWrite(client, 'collections.changed', write, (result) => {
    const { id, games, announced, guessed } = moved(result)
    return {
      keys: games ? MEMBERSHIP_MOVED : COLLECTION_ONLY,
      announced,
      subject: { id, membership: guessed ? null : games },
    }
  })
}

/** Make one, with its first games — by hand (`game_ids`) or by its rule (`apply_to_existing`). */
export function useCreateCollection(
  options?: UseMutationOptions<Collection, Error, CollectionCreate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: CollectionCreate) =>
      collectionsWrite(
        client,
        () => api.createCollection(body),
        (made) => ({ id: made.id, games: made.game_count > 0, announced: true }),
      ),
    ...options,
  })
}

/**
 * Rename, recolour, redescribe or re-rule one. No game moves — a new rule only looks at
 * games still to come — so only the collections go back to the server.
 */
export function useUpdateCollection(
  options?: UseMutationOptions<Collection, Error, { id: number; body: CollectionUpdate }>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: CollectionUpdate }) =>
      collectionsWrite(
        client,
        () => api.updateCollection(id, body),
        () => ({ id, games: false, announced: true }),
      ),
    ...options,
  })
}

/**
 * The games stay; every row that carried its chip, and every scope that named it, moves —
 * unless it held no games, which the list already in hand says (and when it is not in hand,
 * the answer is taken to be "it held some", which refreshes more rather than less).
 */
export function useDeleteCollection(options?: UseMutationOptions<void, Error, number>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => {
      const listed = client
        .getQueryData<Awaited<ReturnType<typeof api.listCollections>>>(queryKeys.collectionList())
        ?.collections.find((row) => row.id === id)
      return collectionsWrite(
        client,
        () => api.deleteCollection(id),
        () => ({
          id,
          games: listed === undefined || listed.game_count > 0,
          announced: true,
          guessed: listed === undefined,
        }),
      )
    },
    ...options,
  })
}

export function useAddToCollection(
  options?: UseMutationOptions<
    CollectionGamesAdded,
    Error,
    { collectionId: number; gameIds: number[] }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ collectionId, gameIds }: { collectionId: number; gameIds: number[] }) =>
      collectionsWrite(
        client,
        () => api.addToCollection(collectionId, gameIds),
        ({ added }) => ({ id: collectionId, games: added > 0, announced: added > 0 }),
      ),
    ...options,
  })
}

export function useRemoveFromCollection(
  options?: UseMutationOptions<
    CollectionGamesRemoved,
    Error,
    { collectionId: number; gameIds: number[] }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ collectionId, gameIds }: { collectionId: number; gameIds: number[] }) =>
      collectionsWrite(
        client,
        () => api.removeFromCollection(collectionId, gameIds),
        ({ removed }) => ({ id: collectionId, games: removed > 0, announced: removed > 0 }),
      ),
    ...options,
  })
}

/** Run a collection's rule over the library once — the only way a rule reaches old games. */
export function useApplyCollectionRule(
  options?: UseMutationOptions<CollectionGamesAdded, Error, number>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) =>
      collectionsWrite(
        client,
        () => api.applyCollectionRule(id),
        ({ added }) => ({ id, games: added > 0, announced: added > 0 }),
      ),
    ...options,
  })
}

// --- analysis -------------------------------------------------------------

export function useQueueStatus(options?: Options<Awaited<ReturnType<typeof api.getQueue>>>) {
  return useQuery({
    queryKey: queryKeys.queue(),
    queryFn: api.getQueue,
    refetchInterval: 15_000,
    ...options,
  })
}

export function useRuns(gameId: number, options?: Options<Awaited<ReturnType<typeof api.listRuns>>>) {
  return useQuery({
    queryKey: queryKeys.runs(gameId),
    queryFn: () => api.listRuns(gameId),
    ...options,
  })
}

/**
 * The whole library's analysis state — the Analysis page's single read.
 *
 * Under `['analysis']`, so the existing socket invalidation carries it: a run finishing
 * moves the coverage split, the backlog counts and the estimates at once, and this is one
 * request rather than the six the page would otherwise assemble a contradiction from.
 */
export function useCoverage(options?: Options<Awaited<ReturnType<typeof api.getCoverage>>>) {
  return useQuery({ queryKey: queryKeys.coverage(), queryFn: api.getCoverage, ...options })
}

/**
 * The failed runs, newest first — the listing that did not exist, so a failure was
 * invisible once the socket frames announcing it had passed.
 */
export function useFailedRuns(
  limit = FAILED_RUN_LIMIT,
  options?: Options<Awaited<ReturnType<typeof api.listRuns>>>,
) {
  return useQuery({
    queryKey: queryKeys.failedRuns(limit),
    queryFn: () => api.listRuns(undefined, { status: 'failed', limit }),
    ...options,
  })
}

/** A screenful of failures. The count beside them comes from `/analysis/coverage`. */
export const FAILED_RUN_LIMIT = 50

/**
 * Pick the failures back up. Invalidates `['analysis']` whole: the retry queues runs, so
 * the queue, the coverage split and the failed listing all moved at once.
 *
 * A 409 `engine_unavailable` is the expected refusal, not a bug — the engine behind the
 * failures still cannot run — and the caller is the one that can say so in words.
 */
export function useRetryFailed(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.retryFailedRuns>>,
    Error,
    number[] | undefined
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (runIds: number[] | undefined) => api.retryFailedRuns(runIds),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useRunEvals(
  runId: number,
  window: { ply_start?: number; ply_end?: number } = {},
  options?: Options<Awaited<ReturnType<typeof api.getRunEvals>>>,
) {
  return useQuery({
    queryKey: queryKeys.runEvals(runId, window),
    queryFn: () => api.getRunEvals(runId, window),
    ...options,
  })
}

export function useRequestAnalysis(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.requestAnalysis>>, Error, AnalysisRequest>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: AnalysisRequest) => api.requestAnalysis(body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

/** One run stopped, queued or mid-search. */
export function useCancelRun(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.cancelRun>>, Error, number>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (runId: number) => api.cancelRun(runId),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * A selection's worth of games, queued in one call. Partly refused is still a success.
 *
 * The games table is refreshed here, once, and awaited before the call counts as answered:
 * the socket's per-run `analysis.queued` frames leave the table alone on purpose
 * (`lib/events/invalidation`), and a row reads "In queue" from its card. Awaiting it is what
 * keeps the row from showing Analyse again between the answer and the refetch.
 */
export function useRequestAnalysisBatch(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.requestAnalysisBatch>>,
    Error,
    BatchAnalysisRequest
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: BatchAnalysisRequest) => api.requestAnalysisBatch(body),
    ...options,
    onSuccess: async (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
      if (args[0].queued.length > 0) {
        await client.invalidateQueries({ queryKey: queryKeys.games() })
      }
    },
  })
}

/**
 * How many games a whole-library pass would take on — the number the Analysis page's
 * Backfill button is labelled with.
 *
 * The key lives under `['analysis']`, so every analysis event marks it stale, which is
 * what keeps those labels honest as games trickle in. That includes the pass the buttons
 * themselves started: the page stays mounted while a backfill drains, so the count comes
 * back down and the buttons relabel themselves as it goes, which is the point. The
 * `['analysis']` cooldown is what keeps that cheap under the burst.
 */
export function useBackfillPreview(options?: Options<Awaited<ReturnType<typeof api.getBackfill>>>) {
  return useQuery({ queryKey: queryKeys.backfill(), queryFn: api.getBackfill, ...options })
}

/**
 * The whole library, queued in one call. The answer is counts rather than runs — the
 * backend deliberately sends one `analysis.backfill` frame instead of one per game — so
 * the queue is what the caller watches from here.
 */
export function useStartBackfill(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.startBackfill>>, Error, void>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.startBackfill(),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * The undo for a queue built up by mistake: requested or imported, windowed or full-game,
 * fill or not. What an engine already has claimed is left to finish — see `api.clearQueue`.
 */
export function useClearQueue(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.clearQueue>>, Error, void>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.clearQueue(),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * The queue's stop and start. One mutation for both directions, because the button is one
 * switch: what it posts is decided by the state it is in, not by which hook was called.
 */
export function useSetQueuePaused(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.pauseQueue>>, Error, boolean>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (paused: boolean) => (paused ? api.pauseQueue() : api.resumeQueue()),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

// --- import ---------------------------------------------------------------

export function useImportJobs(
  query: { source?: Source; limit?: number; offset?: number } = {},
  options?: Options<Awaited<ReturnType<typeof api.listImportJobs>>>,
) {
  return useQuery({
    queryKey: queryKeys.importJobs(query),
    queryFn: () => api.listImportJobs(query),
    ...options,
  })
}

export function useStartImport(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.startImport>>,
    Error,
    { source: Source; body?: ImportRequest }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ source, body }: { source: Source; body?: ImportRequest }) =>
      api.startImport(source, body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.imports() })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Stop a running import. The row is only marked when the run notices, so nothing is
 * written into the cache here — the `import.finished` frame is what settles the screen.
 */
export function useCancelImport(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.cancelImportJob>>, Error, number>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (jobId: number) => api.cancelImportJob(jobId),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.imports() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useSyncSchedule(
  options?: Options<Awaited<ReturnType<typeof api.getSyncSchedule>>>,
) {
  return useQuery({
    queryKey: queryKeys.syncSchedule(),
    queryFn: api.getSyncSchedule,
    ...options,
  })
}

/**
 * The answer is written straight into the cache: it is what is in force, floored by the
 * backend, and the box should show that rather than what was typed.
 */
export function useUpdateSyncSchedule(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.putSyncSchedule>>, Error, SyncSchedule>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: SyncSchedule) => api.putSyncSchedule(body),
    ...options,
    onSuccess: (...args) => {
      client.setQueryData(queryKeys.syncSchedule(), args[0])
      options?.onSuccess?.(...args)
    },
  })
}

export function useUploadPgn(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.uploadPgn>>,
    Error,
    { pgn: string; wait?: boolean; max_games?: number; analyze?: boolean; mine?: boolean }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      pgn,
      ...query
    }: {
      pgn: string
      wait?: boolean
      max_games?: number
      analyze?: boolean
      mine?: boolean
    }) => api.uploadPgn(pgn, query),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.imports() })
      void client.invalidateQueries({ queryKey: queryKeys.games() })
      options?.onSuccess?.(...args)
    },
  })
}

// --- explorer -------------------------------------------------------------

export function useExplorer(
  query: api.ExplorerQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.explore>>>,
) {
  return useQuery({
    queryKey: queryKeys.explorerTree(query),
    queryFn: () => api.explore(query),
    ...options,
  })
}

/**
 * The book for a position the shipped payload does not carry — see `api.getPositionBook`.
 *
 * `enabled` is the caller's, and the caller only turns it on once the board has left the
 * game line: on the game's own plies the answer is already in hand, and asking per ply as
 * somebody holds an arrow key down is the shape that took the server down once before.
 */
export function usePositionBook(
  fen: string | null,
  options?: Options<Awaited<ReturnType<typeof api.getPositionBook>>>,
) {
  return useQuery({
    queryKey: queryKeys.explorerBook(fen ?? ''),
    queryFn: () => api.getPositionBook(fen!),
    enabled: fen !== null,
    // A position's history does not change while the page is open.
    staleTime: Infinity,
    ...options,
  })
}

export function usePositionOccurrences(
  fen: string,
  query: api.PositionsQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.findPositions>>>,
) {
  return useQuery({
    queryKey: queryKeys.explorerPositions(fen, query),
    queryFn: () => api.findPositions(fen, query),
    ...options,
  })
}

/**
 * What the owner already knows about the position on a board — see
 * `api.getPositionKnowledge`. Asked once per square and cached by it, so stepping back over
 * a move costs nothing.
 *
 * The previous square's answer stays on screen while the next one is in flight
 * (`placeholderData`): the panel is read beside a board somebody is moving on, and blanking
 * it to a skeleton on every move would flash the whole column. `isPlaceholderData` says
 * when what is shown belongs to the square before. Notes, analyses and repertoire edits
 * invalidate it by key (`keys.positionKnowledge`).
 */
export function usePositionKnowledge(
  fen: string,
  options?: Options<Awaited<ReturnType<typeof api.getPositionKnowledge>>>,
) {
  return useQuery({
    queryKey: queryKeys.positionKnowledge(fen),
    queryFn: () => api.getPositionKnowledge(fen),
    enabled: fen !== '',
    placeholderData: (previous) => previous,
    ...options,
  })
}

// --- reference explorer ---------------------------------------------------

/**
 * A position in one of the outside books.
 *
 * `staleTime: Infinity` because the answer genuinely cannot change while the page is open:
 * it is a summary of games played by other people, and the backend is a proxy in front of
 * Lichess. Walking a line back and forth therefore costs one request per position visited
 * and never a second — which also keeps the app well inside Lichess's rate limit, the one
 * budget on this page that is not ours to spend.
 *
 * `enabled` is the caller's: `/explorer` turns this on only when the source control is off
 * `mine`, so the owner's own tree costs nothing extra and no request leaves the machine
 * until they ask an outside database a question.
 */
export function useReferenceExplorer(
  query: api.ReferenceExplorerQuery,
  options?: Options<Awaited<ReturnType<typeof api.referenceExplorer>>>,
) {
  return useQuery({
    queryKey: queryKeys.referenceExplorer(query),
    queryFn: () => api.referenceExplorer(query),
    staleTime: Infinity,
    ...options,
  })
}

/** One model game, whole. Immutable upstream, so it is fetched once and kept. */
export function useReferenceGame(
  source: ReferenceSource,
  gameId: string,
  options?: Options<Awaited<ReturnType<typeof api.getReferenceGame>>>,
) {
  return useQuery({
    queryKey: queryKeys.referenceGame(source, gameId),
    queryFn: () => api.getReferenceGame(source, gameId),
    staleTime: Infinity,
    ...options,
  })
}

export function useReferenceToken(
  options?: Options<Awaited<ReturnType<typeof api.getReferenceToken>>>,
) {
  return useQuery({
    queryKey: queryKeys.referenceToken(),
    queryFn: () => api.getReferenceToken(),
    ...options,
  })
}

export function useLichessConnection(
  options?: Options<Awaited<ReturnType<typeof api.getLichessConnection>>>,
) {
  return useQuery({
    queryKey: queryKeys.lichessConnection(),
    queryFn: () => api.getLichessConnection(),
    ...options,
  })
}

/** Start a sign-in. What to do with the URL is the caller's: see `ConnectLichessButton`. */
export function useConnectLichess() {
  return useMutation({
    mutationFn: (body: Parameters<typeof api.connectLichess>[0]) => api.connectLichess(body),
  })
}

/**
 * Disconnect Lichess. It invalidates the `['reference']` root as well as the connection,
 * because every explorer answer cached with the token is one the page can no longer get.
 */
export function useDisconnectLichess() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.disconnectLichess(),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.lichess() })
      void client.invalidateQueries({ queryKey: queryKeys.reference() })
    },
  })
}

/**
 * Add a reference game to the library. The import's own events will refresh the games
 * list and the queue over `/events`; invalidating here as well is for the page that goes
 * straight to the new game, which must not read a list cached from before it existed.
 */
export function useImportReferenceGame(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.importReferenceGame>>,
    Error,
    { source: ReferenceSource; gameId: string }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ source, gameId }) => api.importReferenceGame(source, gameId),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.games() })
      options?.onSuccess?.(...args)
    },
  })
}

// --- repertoire -----------------------------------------------------------

/**
 * After any repertoire write: the trees, and every position-knowledge answer, which says
 * what the repertoire holds at its square. The explorer's own invalidations cover that
 * answer for everything else, but a repertoire write is no explorer event.
 */
function repertoireWritten(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: queryKeys.repertoire() })
  void client.invalidateQueries({ queryKey: queryKeys.positionKnowledgeAll() })
}

/**
 * One colour's whole tree, in one request.
 *
 * The whole tree rather than a strip per position: a repertoire is small — hundreds of
 * nodes at most — the page draws all of it at once as movetext, and walking it must not
 * cost a request per ply. Every write below invalidates the root, so the tree the board
 * is standing in and the tree in the right-hand pane can never disagree.
 */
export function useRepertoire(
  color: Color,
  options?: Options<Awaited<ReturnType<typeof api.getRepertoire>>>,
) {
  return useQuery({
    queryKey: queryKeys.repertoireTree(color),
    queryFn: () => api.getRepertoire(color),
    ...options,
  })
}

/**
 * Read one colour's tree as the last write left it: the cached one, or the refetch that
 * write set off. For a decision that must not be made on the tree still on the screen.
 */
export function useReadRepertoire() {
  const client = useQueryClient()
  return useCallback(
    (color: Color) =>
      client.fetchQuery({
        queryKey: queryKeys.repertoireTree(color),
        queryFn: () => api.getRepertoire(color),
        // An invalidated tree is read again whatever this says.
        staleTime: Infinity,
      }),
    [client],
  )
}

export function useAddRepertoireLine(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.addRepertoireLine>>,
    Error,
    { color: Color; body: RepertoireLineCreate }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ color, body }: { color: Color; body: RepertoireLineCreate }) =>
      api.addRepertoireLine(color, body),
    ...options,
    onSuccess: (...args) => {
      repertoireWritten(client)
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Comment a move or promote it. Invalidates the root rather than patching the node into
 * the cached tree: a promotion renumbers every sibling, which is a change to a list this
 * answer does not carry.
 */
export function useUpdateRepertoireMove(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.updateRepertoireMove>>,
    Error,
    { id: number; body: RepertoireMoveUpdate }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: RepertoireMoveUpdate }) =>
      api.updateRepertoireMove(id, body),
    ...options,
    onSuccess: (...args) => {
      repertoireWritten(client)
      options?.onSuccess?.(...args)
    },
  })
}

/** Delete a move and its whole subtree. The answer is a 204, so the tree is refetched. */
export function useDeleteRepertoireMove(options?: UseMutationOptions<void, Error, number>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.deleteRepertoireMove(id),
    ...options,
    onSuccess: (...args) => {
      repertoireWritten(client)
      options?.onSuccess?.(...args)
    },
  })
}

/** Fetch one colour's repertoire as PGN; the caller saves it (`saveDownload`). */
export function useExportRepertoire(options?: UseMutationOptions<Download, Error, Color>) {
  return useMutation({
    mutationFn: (color: Color) => api.exportRepertoirePgn(color),
    ...options,
  })
}

/** Replace one colour's repertoire with a PGN. Everything shown from it is refetched. */
export function useImportRepertoire(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.importRepertoirePgn>>,
    Error,
    { color: Color; pgn: string }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ color, pgn }: { color: Color; pgn: string }) =>
      api.importRepertoirePgn(color, pgn),
    ...options,
    onSuccess: (...args) => {
      repertoireWritten(client)
      options?.onSuccess?.(...args)
    },
  })
}

// --- stats ----------------------------------------------------------------

export function useDimensions(options?: Options<Awaited<ReturnType<typeof api.listDimensions>>>) {
  return useQuery({ queryKey: queryKeys.statsDimensions(), queryFn: api.listDimensions, ...options })
}

export function useProfile(options?: Options<Awaited<ReturnType<typeof api.getProfile>>>) {
  return useQuery({ queryKey: queryKeys.statsProfile(), queryFn: api.getProfile, ...options })
}

export function useStatsDashboard(
  query: api.StatsDashboardQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.getStatsDashboard>>>,
) {
  return useQuery({
    queryKey: queryKeys.statsDashboard(query),
    queryFn: () => api.getStatsDashboard(query),
    ...options,
  })
}

export function useStats(
  dimension: string,
  filters: GameFilters = {},
  options?: Options<Awaited<ReturnType<typeof api.getStats>>>,
) {
  return useQuery({
    queryKey: queryKeys.statsDimension(dimension, filters),
    queryFn: () => api.getStats(dimension, filters),
    ...options,
  })
}

export function useWorstMoments(
  query: api.WorstMomentsQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.getWorstMoments>>>,
) {
  return useQuery({
    queryKey: queryKeys.worstMoments(query),
    queryFn: () => api.getWorstMoments(query),
    ...options,
  })
}

export function useBlunders(
  query: api.BlundersQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.listBlunders>>>,
) {
  return useQuery({
    queryKey: queryKeys.blunders(query),
    queryFn: () => api.listBlunders(query),
    ...options,
  })
}

// --- engines --------------------------------------------------------------

export function useEngines(
  enabledOnly = false,
  options?: Options<Awaited<ReturnType<typeof api.listEngines>>>,
) {
  return useQuery({
    queryKey: queryKeys.engineList(enabledOnly),
    queryFn: () => api.listEngines(enabledOnly),
    ...options,
  })
}

/**
 * The engines the game's Analyse dialog offers, the analysis role's marked `default`. Its
 * own read rather than the correspondence status, which carries the same rows but only
 * exists for an owner with the mode switched on — and asks the pool about slots besides.
 */
export function useAnalysisEngines(
  options?: Options<Awaited<ReturnType<typeof api.listAnalysisEngines>>>,
) {
  return useQuery({
    queryKey: queryKeys.analysisEngines(),
    queryFn: api.listAnalysisEngines,
    ...options,
  })
}

/**
 * What runs what: the engine assigned to each role, and whether it can run. `['engines']` is
 * a prefix of this key, so a runner connecting — which flips `enabled` on its rows and with
 * it whether an assigned engine is available — already invalidates it.
 */
export function useEngineRoles(options?: Options<Awaited<ReturnType<typeof api.listEngineRoles>>>) {
  return useQuery({ queryKey: queryKeys.engineRoles(), queryFn: api.listEngineRoles, ...options })
}

/**
 * Assign engines to roles. Only the keys sent are written; `null` empties a role.
 *
 * The PUT answers with the whole assignment, so it is written into the roles cache directly
 * rather than only invalidated: the select the owner just changed would otherwise snap back
 * to the stored value until the refetch landed, which reads as a save that did not take. The
 * `['engines']` invalidation on top of that is for everything else that names a role — the
 * roster's badges and the detail card.
 *
 * The built-in Maia is an engine row in a role, so this and the three writes below also ask for
 * its card again.
 */
export function useSetEngineRoles(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.setEngineRoles>>,
    Error,
    EngineRolesUpdate
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: EngineRolesUpdate) => api.setEngineRoles(body),
    ...options,
    onSuccess: (...args) => {
      client.setQueryData(queryKeys.engineRoles(), args[0])
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
      void client.invalidateQueries({ queryKey: queryKeys.maiaModel() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useAddEngine(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.addEngine>>, Error, EngineCreate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: EngineCreate) => api.addEngine(body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
      void client.invalidateQueries({ queryKey: queryKeys.maiaModel() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useUpdateEngine(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.updateEngine>>,
    Error,
    { id: number; body: EngineUpdate }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: EngineUpdate }) => api.updateEngine(id, body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
      void client.invalidateQueries({ queryKey: queryKeys.maiaModel() })
      options?.onSuccess?.(...args)
    },
  })
}

/** Deleting an engine unqueues any of its queued analysis runs, so both rosters move. */
export function useDeleteEngine(
  options?: UseMutationOptions<EngineDeleteResult, Error, number>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.deleteEngine(id),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
      void client.invalidateQueries({ queryKey: queryKeys.maiaModel() })
      void client.invalidateQueries({ queryKey: queryKeys.runners() })
      void client.invalidateQueries({ queryKey: queryKeys.queue() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useTestRunEngine(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.testRunEngine>>,
    Error,
    { id: number; body?: SampleRequest }
  >,
) {
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body?: SampleRequest }) => api.testRunEngine(id, body),
    ...options,
  })
}

// --- runners --------------------------------------------------------------

export function useRunners(options?: Options<Awaited<ReturnType<typeof api.listRunners>>>) {
  return useQuery({ queryKey: queryKeys.runnerList(), queryFn: api.listRunners, ...options })
}

/**
 * The join every runner-aware surface reads: `GET /engines` carries no `runner_id`, so
 * where an engine lives is only knowable from here (see `lib/engines/hosts.ts`).
 */
export function useRunnersStatus(
  options?: Options<Awaited<ReturnType<typeof api.getRunnersStatus>>>,
) {
  return useQuery({
    queryKey: queryKeys.runnersStatus(),
    queryFn: api.getRunnersStatus,
    ...options,
  })
}

/**
 * Registering a runner mints its token. The answer is deliberately *not* written into the
 * cache: the token exists in that one response and nowhere else, so it lives in the
 * component's own state and dies with the panel that shows it.
 */
export function useCreateRunner(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.createRunner>>, Error, RunnerCreate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: RunnerCreate) => api.createRunner(body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.runners() })
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
      void client.invalidateQueries({ queryKey: queryKeys.queue() })
      options?.onSuccess?.(...args)
    },
  })
}

/** A rename or a resize touches nothing but the runner rows. */
export function useUpdateRunner(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.updateRunner>>,
    Error,
    { id: number; body: RunnerUpdate }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: RunnerUpdate }) => api.updateRunner(id, body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.runners() })
      options?.onSuccess?.(...args)
    },
  })
}

/** A revoke takes the runner's engine rows with it, and hands its work back to the queue. */
export function useDeleteRunner(options?: UseMutationOptions<void, Error, number>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.deleteRunner(id),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.runners() })
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
      void client.invalidateQueries({ queryKey: queryKeys.queue() })
      options?.onSuccess?.(...args)
    },
  })
}

// --- mcp keys -------------------------------------------------------------

export function useMcpKeys(options?: Options<Awaited<ReturnType<typeof api.listMcpKeys>>>) {
  return useQuery({ queryKey: queryKeys.mcpKeys(), queryFn: api.listMcpKeys, ...options })
}

/**
 * Minting a key returns its token once. As with runners the answer is *not* written into
 * the cache: the token lives in the component's own state and dies with the panel.
 */
export function useCreateMcpKey(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.createMcpKey>>, Error, McpKeyCreate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: McpKeyCreate) => api.createMcpKey(body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.mcpKeys() })
      options?.onSuccess?.(...args)
    },
  })
}

/** A revoke stops the token dead; a client still holding it is refused from the next call. */
export function useDeleteMcpKey(options?: UseMutationOptions<void, Error, number>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.deleteMcpKey(id),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.mcpKeys() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useDownloadClaudeExtension(options?: UseMutationOptions<Download, Error, void>) {
  return useMutation({ mutationFn: () => api.downloadClaudeExtension(), ...options })
}

// --- search ---------------------------------------------------------------

/** Under this the backend answers four empty groups, so there is nothing to ask for. */
const SEARCH_MIN = 2
/** Long enough that a fast typist makes one request per word, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 150

/** `q` as it was a beat ago — one render behind the keystroke, so the key settles. */
function useDebounced(value: string, delay = SEARCH_DEBOUNCE_MS): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return settled
}

/**
 * The command palette's four groups, debounced.
 *
 * The debounce lives here rather than at the call site because it is part of what the
 * query *is*: the box is typed into, and every intermediate spelling is a key nobody
 * wants cached. A query too short to answer is never sent — `enabled` holds it — and the
 * previous answer stays on screen while the next one is in flight, so the list does not
 * blank between keystrokes.
 */
export function useSearch(
  q: string,
  limit = 5,
  options?: Options<Awaited<ReturnType<typeof api.search>>>,
) {
  const settled = useDebounced(q).trim()
  return useQuery({
    queryKey: queryKeys.search(settled, limit),
    queryFn: () => api.search(settled, limit),
    enabled: settled.length >= SEARCH_MIN,
    placeholderData: (previous) => previous,
    staleTime: 30_000,
    ...options,
  })
}

// --- notes ----------------------------------------------------------------

export function useNotes(
  query: api.NoteQuery = {},
  options?: Options<Awaited<ReturnType<typeof api.searchNotes>>>,
) {
  return useQuery({
    queryKey: queryKeys.noteList(query),
    queryFn: () => api.searchNotes(query),
    ...options,
  })
}

/** One note by id — what `/notes?note=12` from the command palette lands on. */
export function useNote(id: number, options?: Options<Awaited<ReturnType<typeof api.getNote>>>) {
  return useQuery({
    queryKey: queryKeys.note(id),
    queryFn: () => api.getNote(id),
    ...options,
  })
}

export function useNoteTags(options?: Options<Awaited<ReturnType<typeof api.listTags>>>) {
  return useQuery({ queryKey: queryKeys.noteTags(), queryFn: api.listTags, ...options })
}

/** The owner's own symbols and the ones in use. Every note write refreshes it with the notes. */
export function useNoteSymbols(
  options?: Options<Awaited<ReturnType<typeof api.getNoteSymbols>>>,
) {
  return useQuery({
    queryKey: queryKeys.noteSymbols(),
    queryFn: api.getNoteSymbols,
    ...options,
  })
}

/**
 * Save the owner's own symbols or the pinned ones. It shows at once: pins are pressed one after
 * another, and each press sends the whole list, which has to include the one before it.
 */
export function useSaveNoteSymbols() {
  const client = useQueryClient()
  const mutationKey = ['save-note-symbols']
  return useMutation({
    mutationKey,
    // One after another, so that the last press is also the last to be stored.
    scope: { id: 'note-symbols' },
    mutationFn: api.saveNoteSymbols,
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: queryKeys.noteSymbols() })
      // Pins only. A sign of the owner's own is there once the server has taken it.
      if (change.pinned && !change.own) {
        client.setQueryData<NoteSymbols>(
          queryKeys.noteSymbols(),
          (held) => held && { ...held, pinned: change.pinned! },
        )
      }
    },
    onSuccess: (saved) => {
      // An answer from before a later press would take that press back for a moment.
      if (client.isMutating({ mutationKey }) === 1) {
        client.setQueryData(queryKeys.noteSymbols(), saved)
      }
    },
    onError: () => client.invalidateQueries({ queryKey: queryKeys.noteSymbols() }),
  })
}

/**
 * Write a note. What it touches depends on what it landed on, which the answer names: a
 * note on a game rides in that game's detail payload, and a note that pinned a variation
 * has just created a line the game page renders.
 */
export function useSaveNote(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.saveNote>>, Error, NoteCreate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: NoteCreate) => api.saveNote(body),
    ...options,
    onSuccess: (...args) => {
      noteWritten(client, args[0])
      options?.onSuccess?.(...args)
    },
  })
}

export function useUpdateNote(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.updateNote>>,
    Error,
    { id: number; body: NoteUpdate }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: NoteUpdate }) => api.updateNote(id, body),
    ...options,
    onSuccess: (...args) => {
      noteWritten(client, args[0])
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Forget a note. The answer is a 204, so nothing here knows what the note hung on: every
 * game detail, every line list and the explorer's trees go back to the server rather than
 * the one that held it.
 *
 * The note's own entry is removed rather than marked stale: SQLite gives the highest id out
 * again, and the next note written would be shown this one's link until its own arrived.
 */
export function useDeleteNote(options?: UseMutationOptions<void, Error, number>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.deleteNote(id),
    ...options,
    onSuccess: (...args) => {
      client.removeQueries({ queryKey: queryKeys.note(args[1]) })
      for (const queryKey of [
        queryKeys.notes(),
        queryKeys.lines(),
        queryKeys.gameDetails(),
        queryKeys.explorer(),
      ]) {
        void client.invalidateQueries({ queryKey })
      }
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * The filtered notes as a document — Markdown or PGN. A mutation rather than a query
 * because it is an action with no cached answer; hand the result to `saveDownload`.
 */
export function useExportNotes(
  options?: UseMutationOptions<
    Download,
    Error,
    { format?: NoteExportFormat; query?: api.NoteExportQuery }
  >,
) {
  return useMutation({
    mutationFn: ({
      format = 'md',
      query = {},
    }: {
      format?: NoteExportFormat
      query?: api.NoteExportQuery
    }) => api.exportNotes(format, query),
    ...options,
  })
}

/**
 * What one note write makes stale: the notes, the explorer, its game's detail, and any line
 * it pinned.
 *
 * The explorer always, and whatever the note landed on: its move rows carry the newest note
 * on the position each move leads to, so a note written anywhere can have changed one of
 * them, and the tree would otherwise keep showing the note it was fetched with.
 */
function noteWritten(client: ReturnType<typeof useQueryClient>, note: NoteResponse): void {
  const keys = [queryKeys.notes(), queryKeys.explorer()]
  if (typeof note.line_id === 'number') keys.push(queryKeys.lines())
  if (typeof note.game_id === 'number') keys.push(queryKeys.gameDetail(note.game_id))
  for (const queryKey of keys) void client.invalidateQueries({ queryKey })
}

// --- lines ----------------------------------------------------------------

/** The variations kept on a game, each with its notes. */
export function useGameLines(
  gameId: number,
  options?: Options<Awaited<ReturnType<typeof api.listLines>>>,
) {
  return useQuery({
    queryKey: queryKeys.gameLines(gameId),
    queryFn: () => api.listLines(gameId),
    ...options,
  })
}

/**
 * Pin a variation. The answer is the row that now holds it, which may be one that was
 * already there (a prefix) or one just extended — so the caller reads the id off the
 * answer rather than assuming a new line.
 */
export function useSaveLine(
  options?: UseMutationOptions<Awaited<ReturnType<typeof api.saveLine>>, Error, LineCreate>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: LineCreate) => api.saveLine(body),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.lines() })
      void client.invalidateQueries({ queryKey: queryKeys.gameDetail(args[0].game_id) })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Shorten a pinned variation. The answer goes into the game's lines at once rather than only
 * marking them stale: the move list would otherwise go on drawing the moves that were just cut
 * off until the lines had been read again. The row asked for is gone where another one that
 * starts with the same moves has taken it over. Notes on the cut moves leave the line, so the
 * notes and the game are read again as on unpinning.
 */
export function useShortenLine(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.shortenLine>>,
    Error,
    { id: number; length: number }
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, length }: { id: number; length: number }) => api.shortenLine(id, length),
    ...options,
    onSuccess: (...args) => {
      const [line, { id }] = args
      client.setQueryData<LineResponse[]>(queryKeys.gameLines(line.game_id), (rows) =>
        rows
          ?.filter((row) => row.id !== id || row.id === line.id)
          .map((row) => (row.id === line.id ? { ...row, ...line } : row)),
      )
      void client.invalidateQueries({ queryKey: queryKeys.lines() })
      void client.invalidateQueries({ queryKey: queryKeys.notes() })
      void client.invalidateQueries({ queryKey: queryKeys.gameDetail(line.game_id) })
      options?.onSuccess?.(...args)
    },
  })
}

/**
 * Unpin a variation. Its notes survive with their `line_id` cleared, so the notes move
 * too — a note that was a line note is a game note afterwards.
 */
export function useDeleteLine(
  options?: UseMutationOptions<void, Error, { id: number; gameId?: number }>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id }: { id: number; gameId?: number }) => api.deleteLine(id),
    ...options,
    onSuccess: (...args) => {
      const gameId = args[1].gameId
      void client.invalidateQueries({ queryKey: queryKeys.lines() })
      void client.invalidateQueries({ queryKey: queryKeys.notes() })
      void client.invalidateQueries({
        queryKey: typeof gameId === 'number' ? queryKeys.gameDetail(gameId) : queryKeys.gameDetails(),
      })
      options?.onSuccess?.(...args)
    },
  })
}

// --- practice ---------------------------------------------------------------

/**
 * Who a practice game can be against. Asked when the dialog opens rather than cached for
 * long: whether a runner's engine can answer is a fact about this minute.
 */
export function usePracticeOpponents(
  options?: Options<Awaited<ReturnType<typeof api.practiceOpponents>>>,
) {
  return useQuery({
    queryKey: queryKeys.practiceOpponents(),
    queryFn: api.practiceOpponents,
    staleTime: 0,
    retry: false,
    ...options,
  })
}

// --- maia -----------------------------------------------------------------

export interface MaiaPolicyQuery {
  /** Null keeps the query shut — nothing is asked about "no position". */
  fen: string | null
  /** One level. The single-level spelling of `elos`, kept because callers still use it. */
  elo?: number | null
  /** Every level wanted, in one call. Null or empty asks the deployment's configured ones. */
  elos?: number[] | null
  moves?: number
  rolloutPlies?: number
}

/**
 * The human model on the position the analysis board is standing on — every level asked
 * for in one request.
 *
 * A position never changes its answer, so the result is cached forever under its FEN and
 * levels: stepping back into a line the reader has already walked costs no round trip.
 * Several levels are one query rather than one per level because they are one call on the
 * backend — a single warm process under a single lock — and because a comparison whose
 * columns arrive one at a time reads as five loading panels.
 *
 * Nothing is retried: a `409` (no local Maia) is a standing fact about the deployment, not
 * a blip, and the panel hides itself on it.
 */
export function useMaiaPolicy(
  { fen, elo = null, elos = null, moves, rolloutPlies = 0 }: MaiaPolicyQuery,
  options?: Options<Awaited<ReturnType<typeof api.maiaPolicy>>>,
) {
  // Sorted and deduped here rather than at the call site, so that two callers asking for
  // the same levels in a different order share one cache entry and one request.
  const wanted = levelsAsked(elos, elo)
  // One level goes on the wire as `elo` rather than as a list of one: it is the request
  // this endpoint has always answered, and it keeps a single-level board's traffic
  // byte-for-byte what it was.
  const single = wanted?.length === 1 ? wanted[0] : undefined
  return useQuery({
    queryKey: queryKeys.maiaPolicy(fen ?? '', wanted, rolloutPlies),
    queryFn: () =>
      api.maiaPolicy({
        fen: fen ?? '',
        elo: single,
        elos: single === undefined ? (wanted ?? undefined) : undefined,
        moves,
        rollout_plies: rolloutPlies || undefined,
      }),
    enabled: fen !== null,
    retry: false,
    staleTime: Infinity,
    ...options,
  })
}

/** The levels a query is about: `elos` if it named any, else `elo`, else the configured ones. */
function levelsAsked(elos: number[] | null | undefined, elo: number | null): number[] | null {
  if (elos && elos.length > 0) return [...new Set(elos)].sort((left, right) => left - right)
  return elo === null ? null : [elo]
}

/**
 * How many analysed games are missing one of the configured levels — the number the fill
 * button labels itself with.
 *
 * Under `['analysis']`, so it catches up on its own as the fill's runs come back.
 */
export function useMaiaFillStatus(
  options?: Options<Awaited<ReturnType<typeof api.getMaiaFillStatus>>>,
) {
  return useQuery({
    queryKey: queryKeys.maiaFill(),
    queryFn: api.getMaiaFillStatus,
    ...options,
  })
}

/**
 * Queue the missing Maia levels over the library (or over the games named).
 *
 * The answer is counts rather than runs, so the queue is what the caller watches from
 * here — and pressing twice queues the work once, because a fill already in flight counts
 * as complete.
 */
export function useMaiaFill(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.maiaFill>>,
    Error,
    number[] | undefined
  >,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (gameIds?: number[]) => api.maiaFill(gameIds),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      options?.onSuccess?.(...args)
    },
  })
}

/** What Maia's stored predictions take, for the Delete button under its switch. */
export function useMaiaPredictions(options?: Options<MaiaPredictions>) {
  return useQuery({
    queryKey: queryKeys.maiaPredictions(),
    queryFn: api.getMaiaPredictions,
    ...options,
  })
}

/** Delete them. The coverage and every game that showed one are read again afterwards. */
export function useDeleteMaiaPredictions(
  options?: UseMutationOptions<MaiaPredictionsDeleted, Error, void>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.deleteMaiaPredictions(),
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.maia() })
      void client.invalidateQueries({ queryKey: queryKeys.analysis() })
      void client.invalidateQueries({ queryKey: queryKeys.gameDetails() })
      options?.onSuccess?.(...args)
    },
  })
}

/** The built-in Maia, asked twice a second while its download runs. */
export function useMaiaModel(options?: Options<MaiaModel>) {
  return useQuery({
    queryKey: queryKeys.maiaModel(),
    queryFn: api.getMaiaModel,
    refetchInterval: (query) => (query.state.data?.download ? 500 : false),
    ...options,
  })
}

/** The server measures itself for this, so it is asked only where the answer is shown. */
export function useMaiaModelSpeed(options?: Options<MaiaModelSpeed>) {
  return useQuery({
    queryKey: queryKeys.maiaSpeed(),
    queryFn: api.getMaiaModelSpeed,
    staleTime: 5 * 60_000,
    retry: false,
    ...options,
  })
}

/** Start the download. The rest is `useMaiaModel`'s, and `maia.updated` when it is done. */
export function useSetUpMaia() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (size: MaiaSize) => api.setUpMaia(size),
    onSuccess: (model) => client.setQueryData(queryKeys.maiaModel(), model),
  })
}

export function useCancelMaiaDownload() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.cancelMaiaDownload(),
    onSuccess: (model) => client.setQueryData(queryKeys.maiaModel(), model),
  })
}

// --- live -----------------------------------------------------------------

/**
 * The live session as the server holds it. The socket writes `live.updated` payloads
 * straight into this key, so the fetch happens once on load and once per reconnect.
 */
export function useLiveState(options?: Options<Awaited<ReturnType<typeof api.getLiveState>>>) {
  return useQuery({ queryKey: queryKeys.live(), queryFn: api.getLiveState, ...options })
}

/** The notes on the Board's moves; the last answer stays up while a move is added. */
export function useLiveNotes(
  board: string,
  options?: Options<Awaited<ReturnType<typeof api.getLiveNotes>>>,
) {
  return useQuery({
    queryKey: queryKeys.boardNotes(board),
    queryFn: api.getLiveNotes,
    placeholderData: (previous) => previous,
    ...options,
  })
}

// --- correspondence -------------------------------------------------------

/**
 * The correspondence games and the tree behind one of them.
 *
 * Nothing here polls and nothing here patches a mutation's answer into the cache: every
 * write emits `correspondence.updated`, and the tree, the move list and the deadlines are
 * one document (`lib/events/invalidation.ts` refetches it whole). A PATCH that answers with
 * the detail still lands through the socket a moment later, which is what keeps a second
 * tab and an MCP client showing what this one shows.
 */
export function useCorrespondenceGames(
  state?: CorrespondenceState,
  options?: Options<Awaited<ReturnType<typeof api.listCorrespondenceGames>>>,
) {
  return useQuery({
    queryKey: queryKeys.correspondenceGames(state),
    queryFn: () => api.listCorrespondenceGames(state),
    ...options,
  })
}

/** Keyed by the library game id. `enabled: false` is how a page asks for nothing yet. */
export function useCorrespondenceGame(
  gameId: number | null,
  options?: Options<Awaited<ReturnType<typeof api.getCorrespondenceGame>>>,
) {
  return useQuery({
    queryKey: queryKeys.correspondenceGame(gameId ?? 0),
    queryFn: () => api.getCorrespondenceGame(gameId as number),
    enabled: gameId !== null,
    ...options,
  })
}

/** Every correspondence write invalidates the whole root: one document, one refetch. */
function useCorrespondenceWrite<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options?: UseMutationOptions<TData, Error, TVariables>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    ...options,
    onSuccess: (...args) => {
      void client.invalidateQueries({ queryKey: queryKeys.correspondence() })
      options?.onSuccess?.(...args)
    },
  })
}

export function useCreateCorrespondenceGame(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.createCorrespondenceGame>>,
    Error,
    CorrespondenceGameCreate
  >,
) {
  return useCorrespondenceWrite(api.createCorrespondenceGame, options)
}

export function useImportCorrespondenceGame(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.importCorrespondenceGame>>,
    Error,
    CorrespondencePgnImport
  >,
) {
  return useCorrespondenceWrite(api.importCorrespondenceGame, options)
}

export function useUpdateCorrespondenceGame(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.updateCorrespondenceGame>>,
    Error,
    { gameId: number; body: CorrespondenceGameUpdate }
  >,
) {
  return useCorrespondenceWrite(
    ({ gameId, body }: { gameId: number; body: CorrespondenceGameUpdate }) =>
      api.updateCorrespondenceGame(gameId, body),
    options,
  )
}

/** Either side's move. A 422 `illegal_move` writes nothing at all. */
export function usePlayCorrespondenceMove(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.playCorrespondenceMove>>,
    Error,
    { gameId: number; uci: string }
  >,
) {
  return useCorrespondenceWrite(
    ({ gameId, uci }: { gameId: number; uci: string }) => api.playCorrespondenceMove(gameId, uci),
    options,
  )
}

export function useUndoCorrespondenceMove(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.undoCorrespondenceMove>>,
    Error,
    number
  >,
) {
  return useCorrespondenceWrite(api.undoCorrespondenceMove, options)
}

/**
 * The game is over: the ordinary passes are queued and the tree freezes. The games library
 * is invalidated too — the row's result, its badges and the stats behind it all move.
 */
export function useFinishCorrespondenceGame(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.finishCorrespondenceGame>>,
    Error,
    { gameId: number; body: CorrespondenceFinishRequest }
  >,
) {
  const client = useQueryClient()
  return useCorrespondenceWrite(
    ({ gameId, body }: { gameId: number; body: CorrespondenceFinishRequest }) =>
      api.finishCorrespondenceGame(gameId, body),
    {
      ...options,
      onSuccess: (...args) => {
        void client.invalidateQueries({ queryKey: queryKeys.games() })
        void client.invalidateQueries({ queryKey: queryKeys.analysis() })
        options?.onSuccess?.(...args)
      },
    },
  )
}

/** A drag on the board, or a whole line sent to the tree. */
export function useAddCorrespondenceNode(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.addCorrespondenceNode>>,
    Error,
    CorrespondenceNodeCreate
  >,
) {
  return useCorrespondenceWrite(api.addCorrespondenceNode, options)
}

export function useUpdateCorrespondenceNode(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.updateCorrespondenceNode>>,
    Error,
    { id: number; body: CorrespondenceNodeUpdate }
  >,
) {
  return useCorrespondenceWrite(
    ({ id, body }: { id: number; body: CorrespondenceNodeUpdate }) =>
      api.updateCorrespondenceNode(id, body),
    options,
  )
}

/** The subtree. A 409 `correspondence_node_busy` means a search is running inside it. */
export function useDeleteCorrespondenceNode(
  options?: UseMutationOptions<void, Error, number>,
) {
  return useCorrespondenceWrite(api.deleteCorrespondenceNode, options)
}

/**
 * Expansion: the children and the tasks under them, in one call.
 *
 * The answer's counts are worth saying out loud — an expansion that made nothing because
 * every move was already there still queued the engines, and the two numbers are how the
 * owner tells that from a press that did nothing. The tree itself arrives through
 * `correspondence.updated` like every other write.
 */
export function useExpandCorrespondenceNode(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.expandCorrespondenceNode>>,
    Error,
    { id: number; body: CorrespondenceExpand }
  >,
) {
  return useCorrespondenceWrite(
    ({ id, body }: { id: number; body: CorrespondenceExpand }) =>
      api.expandCorrespondenceNode(id, body),
    options,
  )
}

/**
 * A task on every position under one node that is not deep enough. A 409
 * `correspondence_refresh_too_large` names how many were found and is a sentence to show
 * rather than an error to swallow.
 */
export function useRefreshCorrespondenceSubtree(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.refreshCorrespondenceSubtree>>,
    Error,
    { id: number; body?: CorrespondenceRefresh }
  >,
) {
  return useCorrespondenceWrite(
    ({ id, body }: { id: number; body?: CorrespondenceRefresh }) =>
      api.refreshCorrespondenceSubtree(id, body ?? {}),
    options,
  )
}

/**
 * A queued task back out of the queue. 409 `correspondence_task_running` means an engine
 * already has it and it will finish on its own — which is a thing to say, not to retry.
 */
export function useCancelCorrespondenceTask(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.cancelCorrespondenceTask>>,
    Error,
    number
  >,
) {
  return useCorrespondenceWrite(api.cancelCorrespondenceTask, options)
}

/**
 * Every search over every game — what "Running now" on the list page is made of.
 *
 * Nothing polls: `correspondence.search` invalidates the whole correspondence root on
 * every transition, and `correspondence.snapshot` is written straight into the cache
 * (`lib/events/correspondenceSnapshots.ts`) rather than refetching twice a second.
 */
export function useCorrespondenceSearches(
  active = true,
  options?: Options<Awaited<ReturnType<typeof api.listCorrespondenceSearches>>>,
) {
  return useQuery({
    queryKey: queryKeys.correspondenceSearches(active),
    queryFn: () => api.listCorrespondenceSearches({ active }),
    ...options,
  })
}

/** Slots, parked processes, hosts, and the engines the search picker offers. */
export function useCorrespondenceStatus(
  options?: Options<Awaited<ReturnType<typeof api.getCorrespondenceStatus>>>,
) {
  return useQuery({
    queryKey: queryKeys.correspondenceStatus(),
    queryFn: api.getCorrespondenceStatus,
    ...options,
  })
}

/**
 * What a search on this engine may set for itself; null for no engine asks nothing.
 *
 * Not retried: the server may have to start the binary to answer, and one that does not start
 * is the search's failure to report, not something to ask three times while a dialog waits.
 *
 * Nor kept once the dialog is gone: the engine may be edited before the next one opens, here or
 * in another window, and the search would then run on other numbers than the dialog showed.
 */
export function useCorrespondenceSearchOptions(engineId: number | null) {
  return useQuery({
    queryKey: queryKeys.correspondenceSearchOptions(engineId),
    queryFn: () => api.getCorrespondenceSearchOptions(engineId as number),
    enabled: engineId !== null,
    retry: false,
    gcTime: 0,
  })
}

/**
 * Put an engine on a position. 409 `correspondence_search_busy` means that engine is
 * already queued, running or parked here; 422 `correspondence_invalid` means the engine
 * cannot run a search at all.
 */
export function useStartCorrespondenceSearch(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.startCorrespondenceSearch>>,
    Error,
    CorrespondenceSearchCreate
  >,
) {
  return useCorrespondenceWrite(api.startCorrespondenceSearch, options)
}

export function usePauseCorrespondenceSearch(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.pauseCorrespondenceSearch>>,
    Error,
    number
  >,
) {
  return useCorrespondenceWrite(api.pauseCorrespondenceSearch, options)
}

export function useResumeCorrespondenceSearch(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.resumeCorrespondenceSearch>>,
    Error,
    number
  >,
) {
  return useCorrespondenceWrite(api.resumeCorrespondenceSearch, options)
}

export function useStopCorrespondenceSearch(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.stopCorrespondenceSearch>>,
    Error,
    number
  >,
) {
  return useCorrespondenceWrite(api.stopCorrespondenceSearch, options)
}

/** The laptop is closing, and the other way back. Both answer with the rows they moved. */
export function usePauseAllCorrespondenceSearches(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.pauseAllCorrespondenceSearches>>,
    Error,
    void
  >,
) {
  return useCorrespondenceWrite(api.pauseAllCorrespondenceSearches, options)
}

export function useResumeAllCorrespondenceSearches(
  options?: UseMutationOptions<
    Awaited<ReturnType<typeof api.resumeAllCorrespondenceSearches>>,
    Error,
    void
  >,
) {
  return useCorrespondenceWrite(api.resumeAllCorrespondenceSearches, options)
}

/** The tree as an annotated PGN. Hand the result to `saveDownload`. */
export function useExportCorrespondencePgn(
  options?: UseMutationOptions<Download, Error, number>,
) {
  return useMutation({ mutationFn: api.exportCorrespondencePgn, ...options })
}

// --- meta -----------------------------------------------------------------

export function useHealth(options?: Options<Awaited<ReturnType<typeof api.health>>>) {
  return useQuery({
    queryKey: queryKeys.health(),
    queryFn: api.health,
    refetchInterval: 30_000,
    retry: false,
    ...options,
  })
}
