/**
 * The 200px rail, which carries the app (the clarity pass, decision D3-A), and the sheet that
 * holds on a phone what the tab bar has no room for.
 *
 * Top to bottom, full height: the brand row (42px, its rule continuing the bar's, with the
 * demo tint and the fold control), a search field, the destinations, and a foot: the engine
 * lines, with Help and the live dot in its corner. Only the middle, from search to the foot,
 * ever scrolls; the brand row and the foot stay put, and at full HD (1920×1080) with any
 * one fold open nothing scrolls at all. A shorter window scrolls the middle a little with
 * Settings open — the owner's call, once Settings became a list entry (spec §2.2, "Fit").
 *
 * "You are here" is one mark on one row: the leaf (the deepest place that is current) gets
 * the `nav-current` pill and accent text, its parent stays plain ink, and nothing lights on
 * hover. The old rail filled the parent and the leaf alike, and hover filled a third row,
 * so three rows could say "here" at once; blue fill is never location (spec §4).
 *
 * An entry with more inside it unfolds when you are in it, and only then — Filters under
 * Games, Your lines under Explorer, the pages under Library and Settings. They used to be one section at the bottom of the rail that swapped contents
 * with the screen, which meant the list of cuts of the library sat under a heading of its
 * own three entries away from Games, and nothing said whose they were. Pinned collections
 * are the exception: always shown under Collections, since they are places you return to
 * rather than the contents of the page you are on.
 *
 * The rail folds to an icon strip and back from a control at the end of its brand row; the
 * choice is remembered per browser. See `SideNav` and `BrandRow`.
 *
 * Below `md` there is no room for a rail beside the page. Four of its entries are the tabs at
 * the foot of the window (`TabBar`), and More there opens the others: see `NavSheet`. Both
 * draw `NavSections` rather than each keeping their own copy of the nav model: a second copy
 * is a second place to forget a route.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import {
  ArrowUpRight,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from 'lucide-react'
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { Link, useLocation } from 'react-router-dom'

import { preloadRoute } from '@/app/lazyRoutes'
import { StatusDot } from '@/components/badges/StatusDot'
import { Button } from '@/components/ui/button'
import {
  AnalysisIcon,
  BoardIcon,
  CollectionsIcon,
  ComputeIcon,
  CorrespondenceIcon,
  DashboardIcon,
  ExplorerIcon,
  GamesIcon,
  LibraryIcon,
  NotesIcon,
  RepertoireIcon,
  SettingsIcon,
  StatsIcon,
} from '@/components/icons/NavIcons'
import {
  useCollections,
  useCorrespondenceGames,
  useCorrespondenceStatus,
  useEngines,
  useForgetFilter,
  useGames,
  useLiveState,
} from '@/lib/api/queries'
import type { Collection, Color, RuntimeCapabilities } from '@/lib/api/types'
import { collectionColorClasses } from '@/lib/collections'
import { dragRegion, useOverlayTitlebar } from '@/lib/desktop/titlebar'
import { useEvents } from '@/lib/events/EventsProvider'
import { useFeatures, type Features } from '@/lib/features'
import { formatCount } from '@/lib/i18n/number'
import { pinnedCollectionHref, useLibraryPlace } from '@/lib/libraryPlace'
import { SITE_URL } from '@/lib/links'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { paramsFromFilters, toGameQuery } from '@/routes/games/filters'
import { placeFor } from '@/lib/ui/lastPlace'
import { ForgetFilterDialog } from '@/routes/games/components/ForgetFilterDialog'
import { carrySort, showsCut } from '@/routes/games/libraryLinks'
import { useSavedFilters, type SavedFilter } from '@/routes/games/savedFilters'
import { cn } from '@/lib/utils'

import { HelpMenu } from './HelpMenu'
import { useCommandPalette } from './CommandPalette'
import { LINE_SAMPLE, scoreTone, topLines } from './openingLines'
import { pageKeyHint } from './pageKeys'
import { TABS } from './phoneNav'

interface NavItem {
  to: string
  label: MessageDescriptor
  icon: ComponentType<{ className?: string }>
  end?: boolean
}

const WORKSPACE: NavItem[] = [
  { to: '/', label: msg`Dashboard`, icon: DashboardIcon, end: true },
  { to: '/games', label: msg`Games`, icon: GamesIcon },
  // Beside Games because it is the other way into the same games: Games is the whole
  // library, cut by any filter, and Collections the groups the owner keeps in it, seen
  // side by side. An entry of its own rather than a fold under Games, so the groups are
  // one click from anywhere and each can show its record, not just its name.
  { to: '/collections', label: msg`Collections`, icon: CollectionsIcon },
  { to: '/explorer', label: msg`Explorer`, icon: ExplorerIcon },
  // The repertoire, when it is switched on, is drawn here (`REPERTOIRE`).
  { to: '/stats', label: msg`Stats`, icon: StatsIcon },
  { to: '/notes', label: msg`Notes`, icon: NotesIcon },
  // Last of the workspace, where Live stood when it was the assistant's alone: the board is
  // where a thought from any of the screens above goes to be played out, and the one entry
  // that can be on air (the assistant driving it) is the one nearest the conditional rows.
  { to: '/board', label: msg`Board`, icon: BoardIcon },
]

/**
 * The entry that is only there once the owner has switched it on under Settings ›
 * Features: correspondence mode (`correspondence_enabled`), off on a fresh installation.
 * Kept out of `WORKSPACE` rather than filtered out of it, so that the list every reader of
 * this file sees is the list every install has, and the conditional entry says so by
 * standing apart. It follows Board when shown.
 */
const CORRESPONDENCE: NavItem = { to: '/correspondence', label: msg`Correspondence`, icon: CorrespondenceIcon }

/**
 * The repertoire (`repertoire_enabled`), off on a fresh installation and apart from
 * `WORKSPACE` for the reason Correspondence is. Unlike it, it is drawn straight after
 * Explorer rather than at the end: the explorer says what the owner *has* played and the
 * repertoire what they *mean* to play, so the two sit together — as a destination of its
 * own, not a fold under Explorer, because it is not a cut of the explorer's tree.
 */
const REPERTOIRE: NavItem = { to: '/repertoire', label: msg`Repertoire`, icon: RepertoireIcon }

/**
 * The data itself, what has been run over it, and how all of it is set up — in that order.
 * Settings holds the engines and the machines they run on as well (they were an entry of
 * their own, Compute): which engine does what and where it runs is configuration like the rest, and
 * one entry for every page that sets something up is one place to look instead of two.
 * It used to sit in the foot, because a fifth row here pushed the rail past a 900px
 * window; the fit is now measured at full HD, and the middle scrolls below that.
 */
const DATA: NavItem[] = [
  { to: '/library', label: msg`Library`, icon: LibraryIcon },
  { to: '/analysis', label: msg`Analysis`, icon: AnalysisIcon },
  { to: '/settings', label: msg`Settings`, icon: SettingsIcon },
]

interface SubPage {
  to: string
  label: MessageDescriptor
  /**
   * Whether this installation has the page at all — what it can do, and what the owner
   * has switched on; absent means every one does.
   */
  shown?: (capabilities: RuntimeCapabilities, features: Features) => boolean
}

/**
 * The pages that live under a rail entry, and only appear once that entry is open.
 *
 * A submenu pinned open is two more rows to read on every screen the owner is not
 * configuring anything on; one that unfolds on entering the section says "these belong to
 * Settings" by where it sits, and costs nothing everywhere else.
 *
 * Every page under an entry is listed, including the one the entry itself opens on:
 * `/library` and `/settings` redirect to their first subpage (`app/router.tsx`), so the
 * parent is a heading and each page has a row of its own. An entry that is both a heading
 * and a destination made a word mean two different things depending on whether you
 * clicked it or the row under it. Analysis has no rows: it is one page, so the entry is it.
 *
 * Settings is five rows at most, read top to bottom: General, the app itself — display,
 * the switches of the optional features, the account, which were three pages of two or
 * three cards each and are one page of three sections now; then what computes — Engines,
 * with the machines they run on, Analysis, and the correspondence mode's numbers; and last
 * AI / MCP, the keys that let an assistant in. Engines and Analysis are two halves of one
 * subject and had two optional pages standing between them; Engines is first of the two
 * because nothing is analysed until one is set up, and Correspondence follows because its
 * page is numbers for the same engines. Seven rows wanted grouping (prototype:
 * `docs/design/prototypes/settings-menu.html`); five in this order do not.
 *
 * Two rows depend on the installation. Correspondence: its page
 * holds only that mode's numbers, so it is listed while the mode is switched on — the
 * switch itself is under Features on General, the first page, because that is where a new
 * owner goes looking for what else the app can do. AI / MCP, the keys and client setup of the MCP server, the
 * same way: listed while the assistant is switched on, where the installation serves MCP
 * at all. It was a row of the Help menu, but minting a key is setting something up, not
 * help, and a row that is there while the feature is off pointed at a page with nothing
 * on it.
 */
const SUBPAGES: Record<string, SubPage[]> = {
  '/library': [
    { to: '/library/import', label: msg`Import` },
    { to: '/library/manage', label: msg`Manage` },
  ],
  '/settings': [
    { to: '/settings/general', label: msg`General` },
    { to: '/settings/engines', label: msg`Engines` },
    { to: '/settings/analysis', label: msg`Analysis` },
    {
      to: '/settings/correspondence',
      label: msg`Correspondence`,
      shown: (_capabilities, features) => features.correspondence,
    },
    {
      to: '/settings/ai',
      label: msg`AI / MCP`,
      shown: (capabilities, features) => capabilities.mcp && features.assistant,
    },
  ],
}

/** Whether a rail entry's own route, or one of its pages, is what is on screen. */
function inSection(pathname: string, to: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`)
}

const ROWS = 4

/** Where the folded/unfolded choice lives, so it survives a reload and a route change. */
const COLLAPSED_KEY = 'blunderbase.navCollapsed'

/**
 * Whether the rail is folded to icons.
 *
 * Context rather than a prop threaded through six components: every row, label and fold in
 * here has to know. The phone's sheet provides nothing, so there it is never folded.
 */
const Collapsed = createContext(false)
const useCollapsed = () => useContext(Collapsed)

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true'
  } catch {
    return false
  }
}

/**
 * A group heading. There is one, over Data & compute: the first group needs none (it is the
 * app), and the old spaced-caps WORKSPACE / ENGINES headings made the rail read like a
 * settings page. Sentence case and semibold, so it reads as a label and not a destination.
 * Folded, the words have nowhere to go, so the grouping is said with a rule instead —
 * losing the heading entirely would run the two lists together.
 */
function SectionLabel({ children }: { children: ReactNode }) {
  if (useCollapsed()) return <div className="mx-2 my-1.5 h-px bg-hairline" />
  return <div className="px-2 pt-3 pb-1 text-label font-semibold text-dim">{children}</div>
}

/** The quiet label over a fold's contents — "Filters", "Your lines · black". */
function FoldLabel({ children }: { children: ReactNode }) {
  return <div className="px-1.5 py-1 text-meta text-dim-2">{children}</div>
}

/**
 * How a rail row is marked: `leaf` is the one "you are here" (the deepest current place),
 * `parent` the entry a lit leaf is folded under, `idle` everything else.
 */
type Mark = 'leaf' | 'parent' | 'idle'

/** The leaf's pill: a neutral step up from the panel, accent text. Never a blue fill. */
const LEAF = 'bg-nav-current font-medium text-accent-teal'
/** Idle rows are quiet and hover changes only the text: a hover fill was a second lit row. */
const IDLE = 'text-soft hover:text-ink'
/** Keyboard focus draws inside the row, since the rail clips what spills over its edge. */
const RING = 'focus-visible:outline-offset-[-0.125rem]'

function Item({
  item,
  mark,
  trailing,
  trailingClass,
}: {
  item: NavItem
  mark: Mark
  trailing?: string
  trailingClass?: string
}) {
  const Icon = item.icon
  const collapsed = useCollapsed()
  const { i18n } = useLingui()
  const label = i18n._(item.label)
  const key = pageKeyHint(item.to)
  // Folded to icons there is no leaf to show, so the entry it is under lights instead.
  const shown: Mark = collapsed && mark === 'parent' ? 'leaf' : mark
  // The screen's code is fetched while the pointer is still on its way to the click.
  const preload = () => preloadRoute(item.to)
  // A walked screen opens where it was left; pressed while on it, at its start.
  const { pathname } = useLocation()
  return (
    <Link
      to={placeFor(item.to, pathname)}
      onPointerEnter={preload}
      onFocus={preload}
      aria-current={shown === 'leaf' ? 'page' : undefined}
      // Folded, the icon is the whole row, so the name it would have read has to be said
      // some other way or the link has no accessible name at all.
      aria-label={collapsed ? label : undefined}
      // The row's shortcut, where it has one: the rail is where the numbers are learned.
      title={key ? `${label} ${key}` : collapsed ? label : undefined}
      className={cn(
        // Below `md` a row is the sheet's, and a finger's.
        'group flex items-center gap-2.5 rounded-md py-[0.4375rem] text-lead transition-colors max-md:py-2.5',
        RING,
        collapsed ? 'justify-center px-0' : 'px-2',
        shown === 'leaf' ? LEAF : shown === 'parent' ? 'text-ink' : IDLE,
      )}
    >
      <Icon
        className={cn(
          'size-3.5 flex-none transition-colors',
          shown === 'leaf'
            ? 'text-accent-teal'
            : shown === 'parent'
              ? 'text-body-3'
              : 'text-dim group-hover:text-body-3',
        )}
      />
      {collapsed ? null : label}
      {trailing && !collapsed ? (
        <>
          <span className="flex-1" />
          {/* A count stays a figure on the lit row: grey, regular weight. */}
          <span className={cn('font-mono text-label font-normal tabular text-dim', trailingClass)}>
            {trailing}
          </span>
        </>
      ) : null}
    </Link>
  )
}

/**
 * The pages of the open entry. Smaller than the entry above them and indented under its
 * rule, so the rail still reads as one list of destinations with one of them opened. The
 * current page is the leaf; the entry above it stays plain.
 */
function SubPages({ pages, pathname }: { pages: SubPage[]; pathname: string }) {
  const { i18n } = useLingui()
  const capabilities = useRuntimeCapabilities()
  const features = useFeatures()
  return (
    <>
      {pages.filter((page) => page.shown?.(capabilities, features) ?? true).map((page) => {
        const here = inSection(pathname, page.to)
        return (
          <Link
            key={page.to}
            to={page.to}
            aria-current={here ? 'page' : undefined}
            className={cn(
              'rounded-md px-1.5 py-[0.375rem] text-data transition-colors max-md:py-2',
              RING,
              here ? LEAF : IDLE,
            )}
          >
            {i18n._(page.label)}
          </Link>
        )
      })}
    </>
  )
}

/**
 * A row of a fold or of the pinned collections: an optional marker, a label, a mono figure
 * on the right.
 *
 * One metric for every such row: the marker sits in a fixed `size-2` slot, so the text of
 * a saved filter (a round dot, centred) and of a collection (its square swatch, filling the
 * slot) starts at the same x. The two shapes stay distinct on purpose, so a collection never
 * reads as a saved filter even in the same colour.
 */
function DotRow({
  to,
  lit = false,
  marker,
  markerClass,
  children,
  trailing,
  trailingClass,
  title,
  leading,
}: {
  to: string
  lit?: boolean
  marker?: 'dot' | 'swatch'
  markerClass?: string
  children: ReactNode
  trailing?: ReactNode
  trailingClass?: string
  title?: string
  /** Set before the label — the ECO code in "Your lines". */
  leading?: ReactNode
}) {
  return (
    <Link
      to={to}
      title={title}
      aria-current={lit ? 'page' : undefined}
      className={cn(
        'flex items-center gap-1.5 rounded-md px-1.5 py-[0.375rem] text-data transition-colors max-md:py-2',
        RING,
        lit ? LEAF : IDLE,
      )}
    >
      {marker ? (
        <span aria-hidden className="flex size-2 flex-none items-center justify-center">
          <span
            className={cn(
              marker === 'dot' ? 'size-1.5 rounded-full' : 'size-2 rounded-[0.125rem]',
              markerClass,
            )}
          />
        </span>
      ) : null}
      {leading}
      <span className="truncate">{children}</span>
      {trailing !== undefined ? (
        <>
          <span className="flex-1" />
          <span className={cn('font-mono text-meta font-normal tabular text-dim', trailingClass)}>
            {trailing}
          </span>
        </>
      ) : null}
    </Link>
  )
}

/** How many rows a route fold shows before the rest go behind `More (n) ›`. */
const FOLD_CAP = 4

interface FoldRow {
  key: string
  lit: boolean
  node: ReactNode
}

/**
 * A route fold's rows: at most `FOLD_CAP` rows in all, the last of them `More (n) ›` to the
 * page they belong to when there are more. A fold that grows with every saved filter pushed
 * the last entry under the foot on a 900px window, and `More` counts as a row because it
 * takes one (measured: with five saved filters, four of them plus `More` was a row too
 * many). The lit row is never the one hidden, so the rail always shows where you are.
 */
function CappedRows({ rows, more }: { rows: FoldRow[]; more: string }) {
  const { t } = useLingui()
  const overflow = rows.length > FOLD_CAP
  const litIndex = rows.findIndex((row) => row.lit)
  const room = overflow ? FOLD_CAP - 1 : FOLD_CAP
  // A lit row past the room takes the last place, so the fold never grows for it.
  const head = litIndex >= room ? room - 1 : room
  const shown = rows.filter((row, index) => index < head || row.lit)
  const hidden = rows.length - shown.length
  return (
    <>
      {shown.map((row) => (
        <Fragment key={row.key}>{row.node}</Fragment>
      ))}
      {hidden > 0 ? (
        <Link
          to={more}
          className={cn(
            'flex items-center gap-0.5 rounded-md px-1.5 py-[0.375rem] text-data text-dim transition-colors hover:text-ink',
            RING,
          )}
        >
          {t`More (${hidden})`}
          <ChevronRight className="size-3 flex-none" aria-hidden />
        </Link>
      ) : null}
    </>
  )
}

/**
 * What the correspondence engines are doing, as one line under the engines: searches running
 * out of the slots there are, `1/2`. The rest of what the strip under the foot used to list —
 * paused engines, searches waiting, quick looks, each remote host — is the line's tooltip: a
 * search runs for days and "are both slots taken" is the question asked from every screen,
 * the others are what you ask next and only then.
 *
 * Only while the mode is on (the caller mounts it then) and only while there is something to
 * say: an install with no search running gets its line back.
 */
function SearchSlots() {
  const { t } = useLingui()
  const status = useCorrespondenceStatus()
  const data = status.data
  if (!data) return null
  const remote = (data.hosts ?? []).filter((host) => host.runner_id !== null)
  const inUse = data.in_use ?? 0
  const slots = data.slots ?? 0
  // The warm processes, not the paused rows: a restart makes every paused search cold, and
  // `still in memory` is a claim about memory this machine is actually holding.
  const parked = (data.parked ?? []).length
  const paused = data.paused ?? 0
  const queued = data.queued ?? 0
  // Beside the slots, never against them: a task is a run in the analysis queue and may be
  // working on another machine, so it takes nothing from the slots.
  const running = data.tasks?.running ?? 0
  const tasks = (data.tasks?.queued ?? 0) + running
  if (inUse === 0 && paused === 0 && queued === 0 && tasks === 0 && remote.length === 0) {
    return null
  }
  const lines = [
    t`Correspondence searches: ${inUse} of ${slots} slots`,
    ...(parked > 0 ? [t`paused, still in memory: ${parked}`] : []),
    ...(queued > 0 ? [t`waiting: ${queued}`] : []),
    ...(tasks > 0
      ? [running > 0 ? t`quick looks: ${running} of ${tasks} running` : t`quick looks: ${tasks}`]
      : []),
    ...remote.map((host) => `${host.host}: ${host.in_use ?? 0} / ${host.slots}`),
  ]
  return (
    <div
      title={lines.join('\n')}
      aria-label={lines.join(', ')}
      className="flex min-w-0 items-center gap-1.5 px-1 py-[0.1875rem] text-label text-dim"
    >
      <StatusDot tone={inUse > 0 ? 'working' : 'waiting'} />
      <span className="min-w-0 flex-1 truncate">
        {/* Named for the mode, not "searches": down here, beside the engines, a bare
            "searches" could be anything the engines do. */}
        <Trans comment="Rail foot: correspondence searches running, beside in-use/slots">
          Correspondence
        </Trans>
      </span>
      <span className="flex-none font-mono text-meta tabular text-soft">
        {inUse}/{slots}
      </span>
    </div>
  )
}

/**
 * The engines, at the head of the foot: one line per enabled engine, its dot (green, or
 * orange when its binary is no longer where its row says) and its
 * name, each a way to that engine on Settings › Engines (the page's `?engine=` selection,
 * so the line lands on the editor it names); in correspondence mode a line for the searches
 * under them (`SearchSlots`). One line per engine rather than the names run together, which
 * cut off after the second at 200px and left the rest to guess. A disabled engine does no
 * work, so it has no line here and is found on the Engines page; with every one disabled, a
 * single grey line says so, so the way there does not go with them.
 * Not nav rows: they have no pill and never light, even on the Engines page, since they are
 * a status and the rail already marks where you are. Folded, one chip with the dot of the
 * whole set.
 */
function EnginesLine({ correspondence }: { correspondence: boolean }) {
  const engines = useEngines()
  const collapsed = useCollapsed()
  const { t } = useLingui()
  // A Maia that is switched off does nothing, like a disabled engine, and has no line here.
  const { maia } = useFeatures()
  const list = (engines.data ?? []).filter((engine) => maia || engine.kind !== 'maia')
  const enabled = list.filter((engine) => engine.enabled)
  const none = engines.data !== undefined && list.length === 0
  const allDisabled = list.length > 0 && enabled.length === 0
  const names = enabled.map((engine) => engine.label).join(', ')
  // Enabled is not the same as able to run: an engine whose binary is gone says so
  // (`EngineResponse.problem`), and a green dot over it here contradicted the orange one
  // on its own page. Folded, one such engine turns the chip's dot.
  const broken = enabled.some((engine) => engine.problem)
  const dot =
    list.length === 0 ? (
      <span aria-hidden className="size-1.5 flex-none rounded-full border border-faint" />
    ) : (
      <StatusDot tone={enabled.length === 0 ? 'away' : broken ? 'degraded' : 'healthy'} />
    )
  const title = none
    ? t`Settings › Engines: set one up`
    : allDisabled
      ? t`Settings › Engines: enable one`
      : t`${names} — Settings › Engines`
  // Folded, the chip with its dot on its corner: the same status, the same way in.
  if (collapsed) {
    return (
      <Link
        to="/settings/engines"
        aria-label={title}
        title={title}
        className={cn(
          'relative flex size-7 items-center justify-center rounded-md text-dim transition-colors hover:bg-raised hover:text-ink',
          RING,
        )}
      >
        <ComputeIcon className="size-3.5" />
        <span className="absolute top-1 right-1 flex">{dot}</span>
      </Link>
    )
  }
  const row = cn(
    'group flex min-w-0 items-center gap-1.5 rounded-md px-1 py-[0.1875rem] text-label text-dim transition-colors hover:text-ink',
    RING,
  )
  return (
    <div className="flex min-w-0 flex-col">
      {/* Nothing while the list is on its way: a placeholder line would only jump. */}
      {none || allDisabled ? (
        <Link to="/settings/engines" title={title} className={row}>
          {dot}
          <span className="min-w-0 truncate underline-offset-2 group-hover:underline">
            {none ? t`No engines` : t`No engine enabled`}
          </span>
          <ChevronRight className="-ml-0.5 size-3 flex-none text-faint" aria-hidden />
        </Link>
      ) : (
        enabled.map((engine) => {
          const name = engine.label
          return (
            <Link
              key={engine.id}
              to={`/settings/engines?engine=${engine.id}`}
              title={
                engine.problem
                  ? t`${name}, not found — Settings › Engines`
                  : t`${name}, enabled — Settings › Engines`
              }
              className={row}
            >
              <StatusDot tone={engine.problem ? 'degraded' : 'healthy'} />
              <span className="min-w-0 truncate underline-offset-2 group-hover:underline">
                {name}
              </span>
            </Link>
          )
        })
      )}
      {correspondence ? <SearchSlots /> : null}
    </div>
  )
}

/**
 * Design 2b's "Saved filters": the cuts of the library worth one click, put there by the
 * filter row's "Save filter…" — see `routes/games/savedFilters.ts`. All alike: one dot, and
 * every one can be forgotten, the two a new library starts with included. The × asks first
 * (`ForgetFilterDialog`).
 */
function SavedFilterRow({
  filter,
  lit,
  search,
}: {
  filter: SavedFilter
  lit: boolean
  search: string
}) {
  const { t } = useLingui()
  const { id, name, filters } = filter
  const forget = useForgetFilter()
  const [asking, setAsking] = useState(false)
  const params = paramsFromFilters(filters)
  const count = useGames({ ...toGameQuery(filters), limit: 1 })

  return (
    <div className="group/saved relative">
      <DotRow
        // Only shown on the library itself, so the order the reader chose goes with them to
        // the next cut rather than falling back to newest first (`libraryLinks`).
        to={carrySort(`/games?${params.toString()}`, '/games', search)}
        lit={lit}
        marker="dot"
        markerClass="bg-accent-teal"
        trailing={count.data === undefined ? '' : formatCount(count.data.total)}
        // The count gives its place to the forget button while the row is pointed at. With a
        // finger there is no pointing, so the button is always there and the count beside it.
        trailingClass="group-hover/saved:invisible group-focus-within/saved:invisible pointer-coarse:visible! pointer-coarse:mr-7"
      >
        {name}
      </DotRow>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t`Forget the saved filter “${name}”`}
        title={t`Forget this filter`}
        disabled={forget.isPending}
        onClick={() => setAsking(true)}
        className="absolute top-1/2 right-0.5 hidden size-5 -translate-y-1/2 text-dim group-focus-within/saved:flex group-hover/saved:flex hover:not-disabled:text-blunder pointer-coarse:flex pointer-coarse:size-8"
      >
        <X className="size-3" aria-hidden />
      </Button>
      {asking ? (
        <ForgetFilterDialog
          name={name}
          // Closed straight away: the row going is the answer, and a failure is a toast.
          onConfirm={() => {
            setAsking(false)
            forget.mutate(id)
          }}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </div>
  )
}

function SavedFilters({ search }: { search: string }) {
  const filters = useSavedFilters()
  return (
    <>
      {/* Named, the way "Your lines" is: without it the cuts read as more destinations
          under Games rather than as one list of ways to slice the one below. */}
      <FoldLabel>
        <Trans>Filters</Trans>
      </FoldLabel>
      <CappedRows
        more="/games"
        rows={(filters ?? []).map((filter) => {
          // Lit only when the library is showing exactly this cut and nothing else — however
          // it is sorted and whichever page it is on, since those are how it is read.
          const lit = showsCut(paramsFromFilters(filter.filters), search)
          return {
            key: String(filter.id),
            lit,
            node: <SavedFilterRow filter={filter} lit={lit} search={search} />,
          }
        })}
      />
      {filters?.length === 0 ? (
        <div className="px-2 py-[0.4375rem] text-data text-dim-2">
          <Trans>No saved filters yet</Trans>
        </div>
      ) : null}
    </>
  )
}

/**
 * The pinned collections, always under the Collections row (decision D4-A): places the owner
 * goes back to, one click from anywhere, in the Collections page's order. At the fold's
 * indent but without its rule, because they are always there and must not look like a fold
 * that opens with its page; each marked by the collection's square swatch. Which ones is the
 * owner's choice ("Show in the rail" in the collection's dialog), and so is how many: the
 * rail used to pin the first two (one in correspondence mode) to fit a 900px window, which
 * pinned whichever sorted first rather than the ones worth a click. Past a few the rail's
 * middle scrolls, as it does with a long fold open.
 *
 * A row opens Games on that collection alone (`pinnedCollectionHref`), and while Games shows
 * exactly that, the row is the lit leaf and the title reads `Collections › <name>`
 * (`lib/libraryPlace`, which both of them ask).
 */
function PinnedCollections({
  collections,
  current,
}: {
  collections: readonly Collection[]
  current: number | null
}) {
  const { t } = useLingui()
  if (useCollapsed() || collections.length === 0) return null
  return (
    <div
      role="group"
      aria-label={t`Pinned collections`}
      className="ml-3 flex flex-col border-l border-transparent pl-1"
    >
      {collections.map((collection) => (
        <DotRow
          key={collection.id}
          to={pinnedCollectionHref(collection.id)}
          lit={collection.id === current}
          marker="swatch"
          markerClass={collectionColorClasses(collection.color).fill}
          trailing={formatCount(collection.game_count)}
        >
          {collection.name}
        </DotRow>
      ))}
    </div>
  )
}

/** Design 2c's "Your lines · black": the ECO codes the scoped games keep reaching. */
function YourLines({ search }: { search: string }) {
  const scope = (new URLSearchParams(search).get('color') as Color | null) ?? undefined
  const games = useGames({ limit: LINE_SAMPLE, ...(scope ? { color: scope } : {}) })
  const lines = topLines(games.data?.games, ROWS)
  const { t } = useLingui()
  const scopeLabel =
    scope === 'white' ? t`white` : scope === 'black' ? t`black` : t`both colours`
  const sample = LINE_SAMPLE

  return (
    <>
      <FoldLabel>{t`Your lines · ${scopeLabel}`}</FoldLabel>
      {lines.map(({ eco, name, games: played, score }) => (
        <DotRow
          key={eco}
          to={`/games?eco=${eco}${scope ? `&color=${scope}` : ''}`}
          title={t`${name} — ${played} of your last ${sample} games`}
          leading={<span className="font-mono text-meta text-dim">{eco}</span>}
          trailing={`${Math.round(score)}%`}
          trailingClass={scoreTone(score)}
        >
          {name}
        </DotRow>
      ))}
      {games.isPending || lines.length > 0 ? null : (
        <div className="px-2 py-[0.4375rem] text-data text-dim-2">
          <Trans>No openings on record yet</Trans>
        </div>
      )}
    </>
  )
}

/** Whether `/events` is carrying anything — a dot, because a word would crowd the row. */
function ConnectionDot() {
  const { status, reconnects } = useEvents()
  const { t } = useLingui()
  const label =
    status === 'open'
      ? reconnects > 0
        ? t`live · reconnected ${reconnects}×`
        : t`live`
      : status === 'connecting'
        ? t`connecting to /events`
        : t`offline — retrying`
  return (
    <span
      title={label}
      aria-label={label}
      className={cn(
        'size-[0.375rem] flex-none rounded-full',
        // Green is alive; blue is kept for interaction, so a status never reads as a choice.
        status === 'open'
          ? 'bg-good'
          : status === 'connecting'
            ? 'bg-mistake'
            : 'bg-blunder',
      )}
    />
  )
}

/**
 * The rail's foot: the window's bottom edge, where the app keeps what is about the app
 * rather than about a page. One block, about 50px with one engine:
 *
 * - On the left, the engine lines (`EnginesLine`): what is set up, and in correspondence
 *   mode what its searches are doing, each line also the way to Settings › Engines.
 * - In the bottom-right corner, Help (`HelpMenu`), a `?` square opening upward, and after it
 *   the live-connection dot: the one signal that is always there, green while `/events`
 *   carries the app's news.
 *
 * It used to be four rows: the engines, a correspondence strip naming the same machines
 * again, the owner's name borrowed from a chess account, and a row of odds and ends (the
 * fold control, the manual as an icon and a word, the source as an icon, the dot and the
 * version). The fold control went to the brand row, where it is always in the same place;
 * the manual, the source and the version went into Help, which is where once-in-a-while
 * things live; the strip became the engine line's figure.
 *
 * Then two: the engines, and a Settings row with Help and the dot beside it. When Settings
 * became an entry in the list, the row would have held only a square and a dot — a row
 * spent on two marks, and a lone `?` that reads as a stray. So they moved up beside the
 * engines, into the corner where a help mark is looked for: the engine lines keep their
 * full width for the names, and the foot is a row shorter, which the list above needs now
 * that Settings unfolds there with its pages. The dot stays in the right-hand column,
 * apart from the engines' own green dots, so the two kinds of green never read as one list.
 * The last engine line sits level with the square (`pb-[0.1875rem]` is half the difference
 * between their heights), so with one engine the block reads as a single row.
 *
 * Folded, the words drop and the same three stay as icons: the chip with its status dot,
 * the help mark, the connection dot.
 */
function NavFooter({ collapsed, correspondence }: { collapsed: boolean; correspondence: boolean }) {
  if (collapsed) {
    return (
      <div className="flex flex-none flex-col items-center gap-1 border-t border-hairline px-1 pt-1.5 pb-1.5">
        <EnginesLine correspondence={correspondence} />
        <HelpMenu />
        <ConnectionDot />
      </div>
    )
  }
  return (
    // The square's parent is the whole row on purpose: Help hangs its menu from the left of
    // the row its trigger sits in (`placeAbove`), so it opens over the rail, not off it.
    <div className="flex min-w-0 flex-none items-end gap-1 border-t border-hairline pt-1.5 pr-2.5 pl-2 pb-[max(0.375rem,env(safe-area-inset-bottom,0rem))]">
      <div className="min-w-0 flex-1 pb-[0.1875rem]">
        <EnginesLine correspondence={correspondence} />
      </div>
      <HelpMenu />
      <span className="flex h-control-sm flex-none items-center">
        <ConnectionDot />
      </span>
    </div>
  )
}

/**
 * What unfolds under the open entry: its pages, or the list that belongs to the screen it
 * is showing — the same indent and hairline either way, so a fold is one shape.
 *
 * Games opens on the library itself and not on one game: a saved cut is a jump within the
 * list, which is not a question anyone is asking while looking at a board.
 */
function Folded({ to, pathname, search }: { to: string; pathname: string; search: string }) {
  // Folded to icons there is no room for a second level, and no label to hang it under.
  if (useCollapsed()) return null
  const pages = SUBPAGES[to]
  const body = pages ? (
    <SubPages pages={pages} pathname={pathname} />
  ) : to === '/games' ? (
    pathname === '/games' ? <SavedFilters search={search} /> : null
  ) : to === '/explorer' ? (
    <YourLines search={search} />
  ) : null

  if (!body) return null
  return (
    <div data-shot="rail-fold" className="ml-3 flex flex-col border-l border-hairline pl-1">{body}</div>
  )
}

/**
 * The destinations, and which one is lit: the same fragment fills the desktop rail and the
 * phone's sheet, so a route added here appears in both. The sheet leaves out the entries that
 * are tabs, and keeps the one list that hung under any of them: on Games, the saved filters.
 *
 * Only the leaf lights (`Mark`). An entry whose fold holds the current place — Library
 * or Settings with a page, Games with a saved cut — is its plain parent. A collection shown whole on Games is the collection's place, not Games': its
 * pinned row lights (or Collections itself, for one that is not pinned), Collections is its
 * parent, and Games stays unlit with its Filters fold shut. That answer comes from
 * `lib/libraryPlace`, which the Games title asks too, so the rail and the bar never disagree.
 */
function NavSections({ features, sheet = false }: { features: Features; sheet?: boolean }) {
  const { pathname, search } = useLocation()
  const { t } = useLingui()
  const games = useGames({ limit: 1 })
  const correspondence = features.correspondence
  // "On air" is the assistant's mark — something it put on the board — so the session is
  // asked for only while the assistant is on; with it off every page would otherwise fetch
  // `/live` for a marker it would never draw.
  const live = useLiveState({ enabled: features.assistant })
  const collections = useCollections().data?.collections ?? []

  const total = games.data?.total
  // On air is the assistant driving: a board the owner is playing on is not a broadcast.
  const liveActive =
    features.assistant && live.data?.active === true && live.data.driver !== 'owner'

  // Correspondence mode. The count beside the entry is the one number that decides whether
  // the owner has to do anything today — games waiting on *their* move — which is why it is
  // in the rail rather than on the page. The list is only asked for once the mode is on, so
  // an install that never plays correspondence makes no request for it.
  const corrGames = useCorrespondenceGames(undefined, { enabled: correspondence })
  const yourMove = corrGames.data?.counts.your_move ?? 0

  const onGames = pathname === '/games'
  const place = useLibraryPlace(onGames ? search : '')
  const shownCollection = onGames && place.kind === 'collection' ? place.collectionId ?? null : null
  const pinned = collections.filter((collection) => collection.pinned)
  const pinnedHere = pinned.some((collection) => collection.id === shownCollection)

  const markOf = (to: string): Mark => {
    if (to === '/games') {
      if (shownCollection !== null) return 'idle'
      if (onGames && place.kind === 'cut') return 'parent'
    }
    if (to === '/collections' && shownCollection !== null) return pinnedHere ? 'parent' : 'leaf'
    const here = to === '/' ? pathname === '/' : inSection(pathname, to)
    if (!here) return 'idle'
    const pages = SUBPAGES[to]
    if (pages?.some((page) => inSection(pathname, page.to))) return 'parent'
    return 'leaf'
  }

  const entry = (item: NavItem, trailing?: string) => {
    const mark = markOf(item.to)
    return (
      <Fragment key={item.to}>
        <Item item={item} mark={mark} trailing={trailing} />
        {item.to === '/collections' ? (
          <PinnedCollections collections={pinned} current={pinnedHere ? shownCollection : null} />
        ) : null}
        {mark !== 'idle' && item.to !== '/collections' ? (
          <Folded to={item.to} pathname={pathname} search={search} />
        ) : null}
      </Fragment>
    )
  }

  const workspace = features.repertoire
    ? WORKSPACE.flatMap((item) => (item.to === '/explorer' ? [item, REPERTOIRE] : [item]))
    : WORKSPACE

  return (
    <>
      {sheet && onGames ? (
        <div className="mb-1 flex flex-col border-b border-hairline pb-1">
          <SavedFilters search={search} />
        </div>
      ) : null}
      {workspace.filter((item) => !sheet || !TABS.includes(item.to)).map((item) =>
        entry(
          item,
          item.to === '/games' && total !== undefined
            ? formatCount(total)
            : item.to === '/board' && liveActive
              ? t`on air`
              : undefined,
        ),
      )}
      {correspondence ? (
        <Item
          item={CORRESPONDENCE}
          mark={markOf(CORRESPONDENCE.to)}
          trailing={yourMove > 0 ? String(yourMove) : undefined}
          // Amber, not the quiet mono of the Games count: this number is a deadline, and
          // the only reason the entry carries one at all.
          trailingClass="text-mistake"
        />
      ) : null}

      <SectionLabel>
        <Trans>Data &amp; compute</Trans>
      </SectionLabel>
      {DATA.map((item) => entry(item))}
    </>
  )
}

/**
 * The brand mark is drawn for a light ground (a near-black pawn with a teal band), so the
 * light theme takes it as-is; inverting it and putting the hue back is what makes it legible
 * on the dark `--bb-panel` without shipping a second asset.
 */
function BrandMark() {
  return (
    <img
      src="/logo.png"
      alt=""
      className="size-[1.1875rem] flex-none dark:[filter:invert(1)_hue-rotate(180deg)]"
    />
  )
}

/**
 * The folded rail's way back out: the mark, turning into the unfold glyph under the pointer.
 * For a finger it is the glyph from the start, since nothing would ever turn it.
 */
function UnfoldButton({ onToggle, className }: { onToggle: () => void; className?: string }) {
  const { t } = useLingui()
  const label = t`Expand the navigation`
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={onToggle}
      aria-label={label}
      aria-expanded={false}
      title={label}
      className={cn('group', className)}
    >
      <span className="group-hover:hidden group-focus-visible:hidden pointer-coarse:hidden">
        <BrandMark />
      </span>
      <PanelLeftOpen
        className="hidden size-4 text-dim group-hover:block group-focus-visible:block pointer-coarse:block"
        aria-hidden
      />
    </Button>
  )
}

/**
 * The rail's first row: the mark, the name and, on the public demo, a flat tint saying so.
 *
 * 42px with its own strong rule, so the bar's band and rule run the window's whole width and
 * the silhouette stays the one the app always had; the brand simply sits in the rail's
 * column now. The demo tint is a fact about this instance and a way out (↗ to where a copy
 * of one's own comes from), so it is a flat tint with no border, not a control; "read-only"
 * went to its `title`, where the sentence has room (`DemoBadge`).
 *
 * On the desktop the fold control ends it: the right end of the brand row is where a
 * sidebar's fold lives in most apps, always in the same place, and it used to be the first
 * of five odds and ends in the foot. Folded, the mark itself is the way back out — it turns
 * into the unfold glyph under the pointer, so the 52px strip needs no second button.
 *
 * In the Mac desktop app the row is also the left end of the window's title strip: the
 * traffic lights sit at its start and it drags the window (`lib/desktop/titlebar.ts`). The
 * row starts after them, which leaves 200px too little for the mark, the name and the fold
 * control, so the name stands down — the mark stays the way home and keeps the name as its
 * label, and the app's name is in the menu bar beside it anyway. Folded, the lights fill the
 * band of the strip, so the band is only for dragging and the mark moves to the head of the
 * list (`RailBody`).
 */
function BrandRow({ onToggle }: { onToggle: () => void }) {
  const collapsed = useCollapsed()
  const overlay = useOverlayTitlebar()
  const { t } = useLingui()
  if (collapsed) {
    return (
      <div
        {...dragRegion(overlay)}
        className="flex h-[calc(2.625rem+env(safe-area-inset-top,0rem))] flex-none items-center justify-center border-b border-edge-strong pt-[env(safe-area-inset-top,0rem)]"
      >
        {overlay ? null : <UnfoldButton onToggle={onToggle} />}
      </div>
    )
  }
  return (
    <div
      {...dragRegion(overlay)}
      className={cn(
        'flex h-[calc(2.625rem+env(safe-area-inset-top,0rem))] flex-none items-center gap-2 border-b border-edge-strong px-3 pt-[env(safe-area-inset-top,0rem)]',
        overlay && 'pl-[4.5rem]',
      )}
    >
      <Link
        to="/"
        aria-label={overlay ? 'Blunderbase' : undefined}
        className="flex min-w-0 items-center gap-2 rounded-md"
      >
        <BrandMark />
        {overlay ? null : (
          <span className="truncate text-lead font-semibold tracking-[-0.01em] text-ink">
            Blunderbase
          </span>
        )}
      </Link>
      <span className="flex-1" />
      <DemoBadge />
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onToggle}
        aria-label={t`Collapse the navigation`}
        aria-expanded
        title={t`Collapse the navigation`}
        className="-mr-1 text-dim"
      >
        <PanelLeftClose className="size-3.5" aria-hidden />
      </Button>
    </div>
  )
}

/** On the public demo, a tint that says so and leads to a copy of one's own. */
function DemoBadge() {
  const capabilities = useRuntimeCapabilities()
  const { t } = useLingui()
  if (!capabilities.read_only) return null
  return (
    <a
      href={SITE_URL}
      target="_blank"
      rel="noreferrer"
      // The screenshot script hides the badge by this, since the README's and the
      // site's pictures are of the app rather than of the demo (scripts/screenshots.py).
      data-demo-badge=""
      title={t`This is the public demo · read-only: look at everything, change nothing. Get your own Blunderbase at blunderbase.org.`}
      className="inline-flex flex-none items-center gap-[0.1875rem] rounded-sm bg-chip-info px-1.5 text-label font-medium text-info transition-colors hover:text-ink"
    >
      <Trans>Demo</Trans>
      <ArrowUpRight className="size-3" aria-hidden />
    </a>
  )
}

/**
 * "Search everything": the ⌘K palette's way in, drawn as a field because it is one (it opens
 * a box to type in), where the old bare `⌘K` keycap read as a status chip. "Everything",
 * not "Search", because Games and Notes have their own filter fields on the same screen.
 * Folded, a magnifier.
 */
function SearchField() {
  const collapsed = useCollapsed()
  const palette = useCommandPalette()
  const { t } = useLingui()
  if (collapsed) {
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={palette.open}
        aria-label={t`Search everything`}
        title={t`Search everything (⌘K)`}
        className="mx-auto mt-2 mb-1 flex-none text-dim"
      >
        <Search className="size-3.5" aria-hidden />
      </Button>
    )
  }
  return (
    <button
      type="button"
      onClick={palette.open}
      aria-label={t`Search everything`}
      title={t`Search everything (⌘K)`}
      className="mt-2 mb-1 flex h-control-sm w-full flex-none items-center gap-1.5 rounded-md border border-edge-input bg-field px-2 text-left text-data text-dim shadow-field transition-colors hover:border-edge-hover hover:text-body"
    >
      <Search className="size-3.5 flex-none" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <Trans>Search everything</Trans>
      </span>
      <span data-shot="palette-key" aria-hidden className="font-mono text-meta text-dim-2">
        ⌘K
      </span>
    </button>
  )
}

/**
 * Everything the rail holds, without the frame around it: brand, then the part that may
 * scroll (search and the destinations), then the foot.
 *
 * The middle is the only part that scrolls, and only when it must (Settings open, or many
 * collections pinned, on a window shorter than full HD): the brand row and the foot never
 * move, and the scrollbar is left visible, so there is always a sign that more is below.
 */
function RailBody({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const features = useFeatures()
  const overlay = useOverlayTitlebar()
  return (
    <>
      <BrandRow onToggle={onToggle} />
      <div
        data-testid="rail-middle"
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-px overflow-x-hidden overflow-y-auto pb-2',
          collapsed ? 'px-1.5' : 'px-2',
        )}
      >
        {/* Folded under the Mac's traffic lights, the brand row has no room for its mark. */}
        {collapsed && overlay ? (
          <UnfoldButton onToggle={onToggle} className="mx-auto mt-2 flex-none" />
        ) : null}
        <SearchField />
        <NavSections features={features} />
      </div>
      <NavFooter collapsed={collapsed} correspondence={features.correspondence} />
    </>
  )
}

/**
 * The rail, and the fold it remembers.
 *
 * Folded it is an icon strip: every destination keeps a row and a tooltip, and everything
 * that is words — the heading, the counts, the open entry's second level, the pinned
 * collections, the foot's names — stands down until it comes back. That is a narrower rail
 * rather than no rail, because a rail that vanishes has to put the way back somewhere else,
 * and there is nowhere on this window that is not already spoken for.
 *
 * The choice is this component's rather than the shell's: nothing above it needs to know,
 * the column beside it is `minmax(0, 1fr)` and simply takes the width back, and
 * `localStorage` is what carries it across a reload.
 */
export function SideNav() {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const toggle = useCallback(() => {
    setCollapsed((was) => {
      const next = !was
      try {
        window.localStorage.setItem(COLLAPSED_KEY, String(next))
      } catch {
        // Private mode: the fold simply does not survive a reload.
      }
      return next
    })
  }, [])

  const { t } = useLingui()
  const overlay = useOverlayTitlebar()

  return (
    <Collapsed.Provider value={collapsed}>
      <nav
        aria-label={t`Sections`}
        className={cn(
          // The fold is a width that moves rather than a width that jumps; the labels are
          // clipped for the 200ms rather than wrapped, which is what `overflow-hidden` and
          // `whitespace-nowrap` are for. Nothing in the rail is prose, so nothing selects.
          'flex min-h-0 flex-none flex-col overflow-hidden border-r border-edge-strong bg-panel whitespace-nowrap transition-[width] duration-200 ease-out select-none max-md:hidden',
          // Folded under the Mac's traffic lights, the strip is as wide as they are, so its
          // rule never runs through the green one (`lib/desktop/titlebar.ts`).
          collapsed ? (overlay ? 'w-[4.5rem]' : 'w-[3.25rem]') : 'w-50',
        )}
      >
        <RailBody collapsed={collapsed} onToggle={toggle} />
      </nav>
    </Collapsed.Provider>
  )
}

/**
 * What More opens on a phone: the rail without the entries that are tabs, in the rail's order,
 * then its foot with the engine lines and Help (and in that the theme and the manual).
 *
 * It comes up from the bottom because that is where the button is and where the thumb already
 * rests; the drawer it replaces came from the left, with its rows at the far end of the
 * window. No search field in it: the titlebar has the magnifier on every screen.
 *
 * Only in the tree while it is open, so nothing below `md` pays for a second copy of the
 * nav's queries and no test finds two of every link. `md:hidden` is the belt to that
 * brace — a window widened while the sheet is up gets the rail back and nothing on top of
 * it, without a resize listener.
 *
 * Four ways out, because a sheet that traps you is worse than no sheet: the backdrop, the ×,
 * Escape, and following any link in it. The last watches the location rather than the
 * anchors, so the lists in it (saved filters, pinned collections) close it too.
 */
export function NavSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pathname, search } = useLocation()
  const here = `${pathname}${search}`
  const wasHere = useRef(here)
  const panel = useRef<HTMLElement>(null)
  const features = useFeatures()
  const { t } = useLingui()

  useEffect(() => {
    if (wasHere.current === here) return
    wasHere.current = here
    if (open) onClose()
  }, [here, open, onClose])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // A modal opened from the sheet is what Escape is for while it is up.
      if (document.querySelector('[aria-modal="true"]')) return
      onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  // Moving focus into the panel is what makes Escape and tabbing land here rather than
  // back in the page behind the backdrop.
  useEffect(() => {
    if (open) panel.current?.focus()
  }, [open])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end md:hidden">
      <div
        aria-hidden
        data-testid="nav-backdrop"
        onClick={onClose}
        className="absolute inset-0 animate-in bg-void/70 duration-200 fade-in-0"
      />
      <nav
        ref={panel}
        tabIndex={-1}
        aria-label={t`Sections`}
        className="relative flex max-h-[85dvh] flex-col rounded-t-md border-t border-edge-strong bg-panel whitespace-nowrap shadow-[0_0_2rem_var(--bb-shadow)] outline-none select-none duration-200 animate-in slide-in-from-bottom"
      >
        <div className="flex flex-none items-center gap-2 py-1 pr-2 pl-4">
          <span className="flex-1 text-heading font-semibold text-ink">
            <Trans context="tool bar">More</Trans>
          </span>
          <DemoBadge />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label={t`Close the navigation`}
            className="text-dim"
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-px overflow-x-hidden overflow-y-auto overscroll-contain px-2 pb-2">
          <NavSections features={features} sheet />
        </div>
        <NavFooter collapsed={false} correspondence={features.correspondence} />
      </nav>
    </div>
  )
}
