/**
 * ⌘K: the one box over the whole app.
 *
 * Two halves that never mix. The "Pages" group is client-side and answers instantly —
 * the workspace routes, the stats reports, the owner's saved filters and their collections
 * are all things this build (or the app's own query cache) already knows, so asking the
 * backend where the Stats page is would only add a frame of nothing. The other four groups are `GET /search`, which the backend holds
 * back until the query is two characters long.
 *
 * Everything a row can be is flattened into one list before it is drawn, because the
 * highlight moves across the *groups*, not within them: ↓ from the last page lands on the
 * first game. The groups are only how the flat list is printed.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Bot, Signpost, Swords, User } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

// The rail's own glyphs for the rail's own destinations, so a page reads the same here as
// it does in the sidebar (`NavIcons`).
import {
  AnalysisIcon,
  BoardIcon,
  CollectionsIcon,
  ComputeIcon,
  DashboardIcon,
  ExplorerIcon,
  GamesIcon,
  LibraryIcon,
  NotesIcon,
  RepertoireIcon,
  SettingsIcon,
  StatsIcon,
} from '@/components/icons/NavIcons'
import { CollectionSwatch } from '@/components/collections/CollectionChip'
import { useCollections, useSearch } from '@/lib/api/queries'
import type {
  Collection,
  GameSummary,
  NoteResponse,
  OpeningHit,
  OpponentHit,
} from '@/lib/api/types'
import type { RuntimeCapabilities } from '@/lib/api/types'
import { collectionPath } from '@/lib/collections'
import { useFeatures, type Features } from '@/lib/features'
import { useDateFormat, type DateFormat } from '@/lib/i18n/dateFormat'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { cn } from '@/lib/utils'
import { paramsFromFilters } from '@/routes/games/filters'
import { formatGameDate, formatResult, outcomeTone } from '@/routes/games/format'
import { placeFor } from '@/lib/ui/lastPlace'
import { carrySort } from '@/routes/games/libraryLinks'
import { filterLabel, useSavedFilters } from '@/routes/games/savedFilters'
import { noteHref, oneLine } from '@/routes/notes/presentation'
import { REPORTS, reportPath } from '@/routes/stats/reports'

import { pageKeyHint } from './pageKeys'

/** Under this the backend answers four empty groups, so the box says so itself. */
const MIN_QUERY = 2
/** Per group. The dialog is a jump list, not a results page — five is a glance. */
const PER_GROUP = 5

/**
 * The identity of a group, and never the words printed over it: the flat list is bucketed
 * by this and the heading is looked up from it, so a translated heading cannot silently
 * re-bucket a row.
 */
type GroupName = 'Pages' | 'Games' | 'Opponents' | 'Openings' | 'Notes'

const GROUP_LABELS = {
  Pages: msg`Pages`,
  Games: msg`Games`,
  Opponents: msg`Opponents`,
  Openings: msg`Openings`,
  Notes: msg`Notes`,
} satisfies Record<GroupName, MessageDescriptor>

interface PaletteItem {
  /** Unique across every group — it is the React key and the highlight's identity. */
  id: string
  group: GroupName
  label: string
  /** The dim half of the row: what the label does not already say. */
  hint?: string
  /** Right-aligned, monospaced — a date, a count, a result. */
  trailing?: string
  trailingClass?: string
  icon: ComponentType<{ className?: string }>
  /**
   * A collection's colour key: the row leads with its square instead of the icon, the mark
   * the collection wears on its card and on every chip.
   */
  swatch?: string
  to: string
}

// --- the pages half -------------------------------------------------------

interface PageRoute {
  label: MessageDescriptor
  hint: MessageDescriptor
  icon: ComponentType<{ className?: string }>
  to: string
}

/**
 * The workspace, as the rail lists it, every page under its entries included. This is the
 * empty-query list: what you get for pressing ⌘K and Enter.
 */
const PAGES: PageRoute[] = [
  {
    label: msg`Dashboard`,
    hint: msg`the last games and what went wrong`,
    icon: DashboardIcon,
    to: '/',
  },
  // Never "the library" for Games: the rail's Library is Import and Manage, and one word
  // meaning two places was the collision the clarity pass removed.
  { label: msg`Games`, hint: msg`every game you have imported`, icon: GamesIcon, to: '/games' },
  {
    label: msg`Collections`,
    hint: msg`the groups you keep, and how each went`,
    icon: CollectionsIcon,
    to: '/collections',
  },
  {
    label: msg`Explorer`,
    hint: msg`your games, the reference books and model games`,
    icon: ExplorerIcon,
    to: '/explorer',
  },
  // Beside Explorer as in the rail, and like it offered only while switched on.
  {
    label: msg`Repertoire`,
    hint: msg`the openings you mean to play, one tree per colour`,
    icon: RepertoireIcon,
    to: '/repertoire',
  },
  {
    label: msg`Stats`,
    hint: msg`reports over your games`,
    icon: StatsIcon,
    to: '/stats',
  },
  { label: msg`Notes`, hint: msg`everything written down`, icon: NotesIcon, to: '/notes' },
  {
    label: msg`Board`,
    hint: msg`an analysis board: play, paste a FEN or PGN`,
    icon: BoardIcon,
    to: '/board',
  },
  {
    label: msg`Library`,
    hint: msg`import, export and reset`,
    icon: LibraryIcon,
    to: '/library',
  },
  {
    label: msg`Analysis`,
    hint: msg`coverage, backfills and what they cost`,
    icon: AnalysisIcon,
    to: '/analysis',
  },
  // A row per Settings page, as the rail has, and one each for the Features and Account
  // sections of General: they were pages, they are what people type, and each row lands on
  // its section. The hints name what each page holds, so the words the pages used to be
  // called — "engine passes", "Maia" — still find them. They stand where the rail's
  // order puts General's sections: Features with General, Account last.
  {
    label: msg`Settings`,
    hint: msg`language, date format and theme`,
    icon: SettingsIcon,
    to: '/settings/general',
  },
  {
    label: msg`Features`,
    hint: msg`switch on correspondence, the AI assistant and the repertoire`,
    icon: SettingsIcon,
    to: '/settings/general#features',
  },
  // Engines keeps the engine glyph rather than the settings one: among the settings rows it
  // is what tells the page about engines from the forms. It holds the machines as well, so
  // the hint names both halves.
  {
    label: msg`Engines`,
    hint: msg`what runs what, where, and how much at once`,
    icon: ComputeIcon,
    to: '/settings/engines',
  },
  {
    label: msg`Analysis settings`,
    hint: msg`engine passes, move labels and Maia levels`,
    icon: SettingsIcon,
    to: '/settings/analysis',
  },
  {
    label: msg`Correspondence settings`,
    hint: msg`what searches and tasks start from`,
    icon: SettingsIcon,
    to: '/settings/correspondence',
  },
  // The bot rather than the settings glyph, for the reason Engines keeps its own above.
  // "assistant" in the hint: it is what the page was called, and what someone still types.
  {
    label: msg`AI / MCP`,
    hint: msg`the assistant's MCP keys and client setup`,
    icon: Bot,
    to: '/settings/ai',
  },
  {
    label: msg`Account`,
    hint: msg`change the password or sign out`,
    icon: SettingsIcon,
    to: '/settings/general#account',
  },
  {
    label: msg`Import`,
    hint: msg`lichess, chess.com, FICS and PGN`,
    icon: LibraryIcon,
    to: '/library/import',
  },
  {
    label: msg`Manage Library`,
    hint: msg`export or reset`,
    icon: LibraryIcon,
    to: '/library/manage',
  },
]

/**
 * Words that are matched but never printed: a report and a saved cut answer to what they
 * *are* as well as to what they are called, and the owner types that in their own language.
 * `saved filter` is also the cut's hint, so the one message does both jobs.
 */
const REPORT_KEYWORD = msg`stats report`
const SAVED_FILTER = msg`saved filter`
const COLLECTION = msg`collection`

function matches(query: string, ...fields: (string | undefined)[]): boolean {
  if (!query) return true
  return fields.some((field) => field?.toLowerCase().includes(query))
}

/**
 * Every page-shaped row the query touches.
 *
 * An empty query is deliberately *not* everything: the reports and the saved filters are
 * only worth the space once they have been asked for, so the resting list is the nine
 * routes and nothing else.
 *
 * The catalog is handed in rather than reached for globally: this is called out of the
 * dialog's render, so what it matches against is the language on screen — the owner types
 * "Eröffnungen", not "Openings".
 *
 * A page is offered only where the rail has it: what this installation can do
 * (`capabilities`) and what the owner has switched on under Settings › General › Features
 * (`features`).
 */
function pageItems(
  i18n: I18n,
  query: string,
  saved: ReturnType<typeof useSavedFilters>,
  capabilities: RuntimeCapabilities,
  features: Features,
  collections: readonly Collection[] = [],
  /** The query string of the Stats page the palette was opened over, if it was. */
  statsSearch?: string,
): PaletteItem[] {
  const items: PaletteItem[] = []

  for (const page of PAGES) {
    if (!(capabilities.mcp && features.assistant) && page.to === '/settings/ai') continue
    if (!capabilities.password_auth && page.to === '/settings/general#account') continue
    if (!features.correspondence && page.to === '/settings/correspondence') continue
    if (!features.repertoire && page.to === '/repertoire') continue
    const label = i18n._(page.label)
    const hint = i18n._(page.hint)
    if (!matches(query, label, hint)) continue
    items.push({
      id: `page:${page.to}`,
      group: 'Pages',
      label,
      hint,
      // The page's ⌘ number, the same one the rail's row names: the palette is where
      // someone reaching for a page by name learns it has a key.
      trailing: pageKeyHint(page.to),
      icon: page.icon,
      to: page.to,
    })
  }
  if (!query) return items

  for (const report of REPORTS) {
    const label = i18n._(report.label)
    const hint = i18n._(report.hint)
    if (!matches(query, label, hint, i18n._(REPORT_KEYWORD))) continue
    items.push({
      id: `report:${report.key}`,
      group: 'Pages',
      label,
      hint: i18n._(msg`report · ${hint}`),
      icon: StatsIcon,
      // Keeps the collection a Stats page is scoped to, as the rail's report rows do.
      to: reportPath(report.key, statsSearch),
    })
  }

  const savedLabel = i18n._(SAVED_FILTER)
  for (const filter of saved) {
    // The shipped cuts are named by the catalog, so they are searched by that name too —
    // typing the English one in a German UI should not find a row that reads differently.
    const name = filterLabel(i18n, filter)
    if (!matches(query, name, savedLabel)) continue
    items.push({
      id: `filter:${filter.id}`,
      group: 'Pages',
      label: name,
      hint: savedLabel,
      icon: Signpost,
      to: `/games?${paramsFromFilters(filter.filters).toString()}`,
    })
  }

  // After the saved cuts, since each opens the library with its chip set as a saved cut
  // does, and found by what they are as well as by name — "collection" lists them all.
  const collectionLabel = i18n._(COLLECTION)
  for (const collection of collections) {
    if (!matches(query, collection.name, collectionLabel)) continue
    items.push({
      id: `collection:${collection.id}`,
      group: 'Pages',
      label: collection.name,
      hint: collectionLabel,
      trailing: collection.game_count.toLocaleString(),
      icon: Signpost,
      swatch: collection.color,
      to: collectionPath(collection.id),
    })
  }
  return items
}

// --- the searched half ----------------------------------------------------

/** `kn1ghtmare vs Dr_Nykterstein` — whoever the two were, in the colours they had. */
function gameLabel(i18n: I18n, game: GameSummary): string {
  const white = game.white ?? '?'
  const black = game.black ?? '?'
  return i18n._(msg`${white} vs ${black}`)
}

function gameHint(game: GameSummary): string {
  const parts = [game.opening ?? game.eco ?? null, game.speed ?? null].filter(Boolean)
  return parts.join(' · ')
}

function searchItems(
  i18n: I18n,
  games: GameSummary[],
  opponents: OpponentHit[],
  openings: OpeningHit[],
  notes: NoteResponse[],
  dateFormat: DateFormat,
): PaletteItem[] {
  const items: PaletteItem[] = []

  for (const game of games) {
    items.push({
      id: `game:${game.id}`,
      group: 'Games',
      label: gameLabel(i18n, game),
      hint: gameHint(game),
      trailing: `${formatResult(game.result)}  ${formatGameDate(game.played_at, dateFormat)}`,
      trailingClass: outcomeTone(game.outcome),
      icon: Swords,
      to: `/games/${game.id}`,
    })
  }

  for (const opponent of opponents) {
    const played = opponent.games
    items.push({
      id: `opponent:${opponent.name}`,
      group: 'Opponents',
      label: opponent.name,
      hint: i18n._(msg`${plural(played, { one: '# game', other: '# games' })}`),
      trailing: `${Math.round(opponent.score)}%`,
      icon: User,
      to: `/games?opponent=${encodeURIComponent(opponent.name)}`,
    })
  }

  for (const opening of openings) {
    items.push({
      id: `opening:${opening.eco}:${opening.name}`,
      group: 'Openings',
      label: opening.name || opening.eco,
      hint: opening.name ? opening.eco : '',
      trailing: `${opening.games}`,
      icon: ExplorerIcon,
      to: `/games?eco=${encodeURIComponent(opening.eco)}`,
    })
  }

  for (const note of notes) {
    // Every note lands somewhere now: one that knows its game opens that game at the ply
    // it is about, and one pinned to a bare position opens the notes screen on itself
    // (`noteHref`), where the position is drawn and the note can be rewritten.
    items.push({
      id: `note:${note.id}`,
      group: 'Notes',
      label: oneLine(note),
      hint: note.tags.length ? note.tags.join(' · ') : i18n._(msg`note`),
      trailing: formatGameDate(note.updated_at, dateFormat),
      icon: NotesIcon,
      to: noteHref(note),
    })
  }

  return items
}

// --- the dialog -----------------------------------------------------------

const GROUP_ORDER: GroupName[] = ['Pages', 'Games', 'Opponents', 'Openings', 'Notes']

function Row({
  item,
  active,
  onPick,
}: {
  item: PaletteItem
  active: boolean
  onPick: () => void
}) {
  const row = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const Icon = item.icon
  return (
    <button
      ref={row}
      type="button"
      role="option"
      aria-selected={active}
      onClick={onPick}
      // Down, not click: the input keeps focus, so the highlight never flickers away.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors',
        active ? 'bg-raised text-ink' : 'text-soft hover:bg-raised/60',
      )}
    >
      {item.swatch ? (
        <span className="flex size-3.5 flex-none items-center justify-center">
          <CollectionSwatch color={item.swatch} />
        </span>
      ) : (
        <Icon className={cn('size-3.5 flex-none', active ? 'text-accent-teal' : 'text-faint')} aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate text-data">{item.label}</span>
      {item.hint ? (
        <span className="max-w-[42%] flex-none truncate text-meta text-dim">{item.hint}</span>
      ) : null}
      {item.trailing ? (
        <span className={cn('flex-none font-mono text-meta tabular', item.trailingClass ?? 'text-dim-2')}>
          {item.trailing}
        </span>
      ) : null}
    </button>
  )
}

function Dialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const navigate = useNavigate()
  const location = useLocation()
  const statsSearch = location.pathname === '/stats' ? location.search : undefined
  const saved = useSavedFilters()
  const search = useSearch(query, PER_GROUP)
  const capabilities = useRuntimeCapabilities()
  const features = useFeatures()
  const collections = useCollections().data?.collections
  const dateFormat = useDateFormat()
  const { t, i18n } = useLingui()

  const needle = query.trim().toLowerCase()
  const answered = search.data

  const items = useMemo(() => {
    const pages = pageItems(i18n, needle, saved, capabilities, features, collections, statsSearch)
    if (needle.length < MIN_QUERY || !answered) return pages
    return [
      ...pages,
      ...searchItems(
        i18n,
        answered.games,
        answered.opponents,
        answered.openings,
        answered.notes,
        dateFormat,
      ),
    ]
  }, [i18n, needle, saved, answered, capabilities, features, collections, statsSearch, dateFormat])

  // A new set of rows starts at the top: the highlight belongs to the list, not to a
  // position that happened to survive a keystroke. Adjusted during the render that
  // changed the query rather than in an effect, so no frame is drawn on the old index.
  const [highlighted, setHighlighted] = useState(needle)
  if (highlighted !== needle) {
    setHighlighted(needle)
    setActive(0)
  }

  // A jump from the library to another cut of it — a saved filter, an opponent, an opening
  // — keeps the order the reader had the table in, as the rail's saved filters do.
  const { pathname: herePath, search: hereSearch } = location
  const go = useCallback(
    (item: PaletteItem) => {
      onClose()
      navigate(carrySort(placeFor(item.to, herePath), herePath, hereSearch))
    },
    [onClose, navigate, herePath, hereSearch],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (items.length === 0) return
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActive((was) => (was + step + items.length) % items.length)
        return
      }
      if (event.key === 'Enter') {
        const item = items[active]
        if (!item) return
        event.preventDefault()
        go(item)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [items, active, go, onClose])

  function pick(item: PaletteItem) {
    go(item)
  }

  const searching = needle.length >= MIN_QUERY

  return (
    <div
      className="bb-fade-in fixed inset-0 z-50 flex items-start justify-center bg-void/75 px-6 pt-[12vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t`Search everything`}
        className="bb-card bb-rise-in flex w-full max-w-[34rem] flex-col overflow-hidden shadow-[0_1rem_3rem_var(--bb-shadow)]"
      >
        <div className="flex items-center gap-2.5 border-b border-hairline px-3.5 py-2.5">
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t`Search games, opponents, openings, notes…`}
            aria-label={t`Search everything`}
            aria-controls="command-palette-results"
            className="min-w-0 flex-1 bg-transparent text-lead text-ink outline-none placeholder:text-faint"
          />
          <kbd className="flex-none rounded border border-edge px-1.5 py-0.5 font-mono text-meta text-faint">
            esc
          </kbd>
        </div>

        <div
          id="command-palette-results"
          role="listbox"
          aria-label={t`Results`}
          className="flex max-h-[26rem] flex-col gap-0.5 overflow-y-auto p-1.5"
        >
          {items.length === 0 ? (
            <p className="px-2 py-6 text-center text-label text-dim">
              {searching && search.isFetching ? t`Searching…` : t`Nothing matches that.`}
            </p>
          ) : (
            GROUP_ORDER.map((group) => {
              const rows = items.filter((item) => item.group === group)
              if (rows.length === 0) return null
              return (
                <div key={group} className="flex flex-col gap-0.5">
                  <div className="px-2 pt-1.5 pb-1 text-meta tracking-[0.12em] text-faint uppercase">
                    {i18n._(GROUP_LABELS[group])}
                  </div>
                  {rows.map((item) => (
                    <Row
                      key={item.id}
                      item={item}
                      active={items[active]?.id === item.id}
                      onPick={() => pick(item)}
                    />
                  ))}
                </div>
              )
            })
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-hairline px-3.5 py-2 text-meta text-faint">
          <span>
            <Trans>↑↓ move</Trans>
          </span>
          <span>
            <Trans>↵ open</Trans>
          </span>
          <span className="flex-1" />
          {searching ? null : (
            <span>
              <Trans>type two letters to search your games</Trans>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

// --- mounting it ----------------------------------------------------------

/** The one thing anything outside the shell wants: a way to raise the box. */
const PaletteContext = createContext<{ open: () => void }>({ open: () => {} })

/** The rail's "Search everything" field, the phone bar's magnifier, and anything else that grows a reason to open it. */
export function useCommandPalette() {
  return useContext(PaletteContext)
}

/**
 * Mounted once, around the whole shell, so ⌘K works on every route and the dialog
 * survives the page under it changing.
 *
 * Ctrl+K is taken alongside ⌘K rather than instead of it: the app runs on a laptop and on
 * whatever machine the engines are on, and the shortcut that is printed on the rail's
 * search field should work on both.
 */
export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const value = useMemo(() => ({ open: () => setOpen(true) }), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      setOpen((was) => !was)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <PaletteContext.Provider value={value}>
      {children}
      {/* Remounted on every open, so the box always comes up empty and at the top. */}
      {open ? <Dialog onClose={() => setOpen(false)} /> : null}
    </PaletteContext.Provider>
  )
}
