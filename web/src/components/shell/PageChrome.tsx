import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

import type { ActionMenuItem } from '@/components/ui/action-menu'

const APP_TITLE = 'Blunderbase'

/** Extract plain text from a breadcrumb label so `document.title` never prints `[object Object]`. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

/**
 * Format the browser tab title from the active breadcrumb, leaf-first so narrow tabs show
 * the specific game or report before the section and app name:
 * `Carlsen – Nepomniachtchi · Games · Blunderbase`, `Dashboard · Blunderbase`, or
 * `Blunderbase` on routes with no breadcrumb (such as sign-in).
 */
export function formatDocumentTitle(breadcrumb: readonly Crumb[]): string {
  const parts = breadcrumb
    .map((crumb) => textOf(crumb.label).trim())
    .filter((label) => label.length > 0)
    .reverse()
  return parts.length > 0 ? `${parts.join(' · ')} · ${APP_TITLE}` : APP_TITLE
}

/**
 * One step of the titlebar's trail: `Library › Import`, `Collections › League 2026`.
 *
 * The last crumb is the page's title. Every crumb before it is a place, so it carries its
 * `to` and the bar draws it as a link; something that is not a place (a date) belongs in the
 * page, not in the trail.
 */
export interface Crumb {
  label: ReactNode
  to?: string
  /** Render in mono, the way the design sets dates and IDs. */
  mono?: boolean
}

/**
 * The phone bar's way out of a detail page: `‹ Games`, naming the page it returns to (the
 * game page's list, a correspondence game's list). Top-level pages leave it unset; the ones
 * with a board, which have no tab bar, get the screen they were opened from (`phoneNav`).
 */
export interface PageBack {
  label: string
  to: string
}

export interface PageChromeValue {
  breadcrumb: Crumb[]
  /** The page's own buttons, right-aligned in the titlebar before the Hide engine switch. */
  actions: ReactNode
  /**
   * The same commands for a phone, behind one ⋯ in the bar. For a page whose commands are rare
   * (import, export): in a row of their own they took a seventh of the window from the list.
   * A page that sets none keeps the row (`AppShell`'s `PhoneActions`).
   */
  phoneMenu: readonly ActionMenuItem[] | null
  /** Set by a detail page; see `PageBack`. */
  back: PageBack | null
  /**
   * The manual page this screen is written up in — `guide/analysis`, or
   * `guide/settings#features` for a heading inside one. The rail's Manual link
   * (`SideNav`) opens it; a page that sets nothing gets the manual's front page.
   */
  manual: string | null
}

interface ChromeStore extends PageChromeValue {
  set: (value: Partial<PageChromeValue>) => void
}

const PageChromeContext = createContext<ChromeStore | null>(null)

export function PageChromeProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<PageChromeValue>({
    breadcrumb: [],
    actions: null,
    phoneMenu: null,
    back: null,
    manual: null,
  })
  useEffect(() => {
    document.title = formatDocumentTitle(value.breadcrumb)
    return () => {
      document.title = APP_TITLE
    }
  }, [value.breadcrumb])
  const store = useMemo<ChromeStore>(
    () => ({
      ...value,
      set: (next) => setValue((current) => ({ ...current, ...next })),
    }),
    [value],
  )
  return <PageChromeContext.Provider value={store}>{children}</PageChromeContext.Provider>
}

function useChromeStore(): ChromeStore {
  const store = useContext(PageChromeContext)
  if (!store) throw new Error('page chrome used outside <PageChromeProvider>')
  return store
}

/** What the titlebar should render right now. Used by the shell, not by pages. */
export function usePageChrome(): PageChromeValue {
  const { breadcrumb, actions, phoneMenu, back, manual } = useChromeStore()
  return { breadcrumb, actions, phoneMenu, back, manual }
}

/**
 * Declared by a page to fill in the titlebar without touching the shell:
 *
 * ```tsx
 * <SetPageChrome
 *   breadcrumb={[{ label: t`Games`, to: libraryAddress }, { label: players }]}
 *   back={{ label: t`Games`, to: libraryAddress }}
 *   actions={<Button variant="secondary" size="sm">…</Button>}
 *   manual="guide/game"
 * />
 * ```
 *
 * The last crumb is the title (`text-heading`); the ones before it are places with a `to`.
 * `actions` stand right-aligned in the bar from `md` and in a row under it on a phone, or,
 * with a `phoneMenu`, behind the bar's ⋯ there.
 * `back` is only for a detail page, and only the phone bar draws it.
 *
 * Renders nothing; the shell reads it out of context.
 */
export function SetPageChrome({
  breadcrumb,
  actions,
  phoneMenu,
  back,
  manual,
}: {
  breadcrumb?: Crumb[]
  actions?: ReactNode
  phoneMenu?: readonly ActionMenuItem[]
  back?: PageBack
  manual?: string
}) {
  const { set } = useChromeStore()
  // The identity of `breadcrumb` and `back` changes every render for an inline literal, so
  // the effect keys off their content instead.
  const signature = JSON.stringify([
    (breadcrumb ?? []).map((crumb) => [typeof crumb.label === 'string' ? crumb.label : '', crumb.to]),
    back ? [back.label, back.to] : null,
  ])

  // A layout effect rather than a passive one: the titlebar is then written before the
  // frame that shows the new page is painted, instead of one frame after it — a frame in
  // which the reader saw the new screen under the old screen's breadcrumb and buttons.
  useLayoutEffect(() => {
    set({
      breadcrumb: breadcrumb ?? [],
      actions: actions ?? null,
      phoneMenu: phoneMenu ?? null,
      back: back ?? null,
      manual: manual ?? null,
    })
    return () => set({ breadcrumb: [], actions: null, phoneMenu: null, back: null, manual: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, actions, phoneMenu, manual])

  return null
}
