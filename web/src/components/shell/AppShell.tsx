import { Trans, useLingui } from '@lingui/react/macro'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { toast, Toaster } from 'sonner'

import { OpenOnBoard } from '@/components/board/OpenOnBoard'
import { useLichessSignInResult } from '@/components/lichess/useLichessSignInResult'
import { TourCoachmark } from '@/components/tour/TourCoachmark'
import { ToolDockProvider } from '@/components/ui/tool-bar'
import { onWriteRefused } from '@/lib/api/readOnly'
import { SITE_URL } from '@/lib/links'
import { browserRunner } from '@/lib/runner'
import { NativeFeedback } from '@/lib/desktop/NativeFeedback'
import { PgnDropOverlay } from '@/lib/desktop/PgnDropOverlay'
import { useShellTheme } from '@/lib/desktop/theme'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { TourProvider } from '@/lib/tour/TourProvider'
import { placeFor, rememberPlace } from '@/lib/ui/lastPlace'
import { useIsMobile } from '@/lib/ui/media'
import { useCorrespondenceSearchToasts } from '@/routes/correspondence/useSearchToasts'
import { useSavedFilterHandover } from '@/routes/games/savedFilterHandover'

import { CommandPaletteProvider } from './CommandPalette'
import { ShortcutsOverlayProvider } from './ShortcutsOverlay'
import { usePageChrome } from './PageChrome'
import { pageForKey } from './pageKeys'
import { walk, wayBack } from './phoneNav'
import { NavSheet, SideNav } from './SideNav'
import { TabBar } from './TabBar'
import { TitleTooltips } from './TitleTooltips'
import { TopBar } from './TopBar'

/**
 * `sonner`'s own styles are switched off (`unstyled`) and every slot rebuilt from the
 * app's semantic classes, so a toast reads as part of Blunderbase in both themes rather
 * than as a widget from somewhere else — the same reason nothing in this app names a hex.
 */
const TOAST_CLASSES = {
  toast:
    'flex items-center gap-2.5 rounded-md border border-edge-strong bg-panel px-3.5 py-3 text-data text-ink shadow-[0_0.5rem_1.5rem_var(--bb-shadow)]',
  // The text column gives way and the action does not: a toast with an action is a row,
  // and the button is the one thing in it that must not wrap its label into two lines.
  content: 'min-w-0 flex-1',
  title: 'text-ink',
  description: 'text-dim',
  icon: 'flex-none',
  actionButton: 'flex-none whitespace-nowrap rounded-md bg-accent-teal px-2 py-1 text-accent-ink',
  cancelButton: 'rounded-md bg-raised px-2 py-1 text-dim',
  closeButton: 'border-edge bg-elevated text-dim hover:text-ink',
  success: 'border-good/30',
  error: 'border-blunder/30',
  info: 'border-info/30',
}

/** On a phone, clear of the tab bar or the tools in its place. */
const PHONE_TOAST_OFFSET = { bottom: 'calc(4rem + env(safe-area-inset-bottom, 0rem))' }

/**
 * A page's own buttons on a phone. The titlebar is the page's heading and carries them from
 * `md` up (`SetPageChrome`'s `actions`), but at 375px it has no room left beside the way
 * back, the title, the engine switch and search — so below `md` they stand in one row of
 * their own under it, on the page's canvas. Rendered here or in the titlebar, never both: a
 * button mounted twice would be two sets of ids and two of whatever state it keeps. A page
 * with a `phoneMenu` has no such row: its commands are behind the ⋯ in the bar.
 */
function PhoneActions() {
  const { actions, phoneMenu } = usePageChrome()
  const mobile = useIsMobile()
  if (!mobile || !actions || phoneMenu) return null
  return (
    <div className="flex flex-none flex-wrap items-center justify-end gap-2 border-b border-hairline px-4 py-2">
      {actions}
    </div>
  )
}

/**
 * The frame: the rail carries the app, the bar carries the page (the clarity pass, decision
 * D3-A). From `md` it is an explicit two-column grid: the 200px rail runs the full height
 * on the left, holding the brand, search, the destinations and, in its foot, the engines,
 * the queue and the account; the right column is the 42px bar over the page's canvas, and
 * the bar holds only this page's title, its actions and the Hide engine switch. The frame
 * that never changes is one column and the strip that changes with every page is the
 * other, which is what made the Apple sidebar's navigation read so plainly; the rail's
 * brand row is 42px with its own strong rule, so that band still runs the whole width and
 * the window keeps today's silhouette. The rail and the bar are chrome (`--bb-panel`), the
 * page is canvas (`--bb-surface`), and the boundary is a rule: that pair is the whole visual
 * grammar of the shell, and every pane inside a page repeats it.
 *
 * Every route renders inside the `<Outlet />`, so a page never has to know about the
 * chrome — it fills the titlebar through `<SetPageChrome>` instead.
 *
 * The ⌘K palette wraps the lot rather than sitting in the rail: the shortcut is global,
 * and the dialog has to outlive whichever route is under it. The `?` overlay is mounted
 * inside it for the same reason — and inside rather than outside, so the list can be
 * raised from anywhere the palette can be.
 *
 * Below `md` the rail has nowhere to stand, so the titlebar runs the full width and the rail
 * becomes a tab bar at the foot of the window (`TabBar`), with what does not fit in a sheet
 * over the page (`NavSheet`). Whether the sheet is up is the shell's state and not the tab
 * bar's: the button is in the bar, but the sheet covers everything. A screen with a board has
 * its tools there instead (`ToolBar`'s `dock`), so the shell also remembers the way there, for the titlebar to lead back.
 *
 * The orientation tour wraps the lot for the reason the palette does and one more: its
 * steps walk from screen to screen, so it has to outlive every route under it, and the
 * account menu — which is where "Show the tour again" lives — is in the rail's foot.
 */
export function AppShell() {
  const capabilities = useRuntimeCapabilities()
  const mobile = useIsMobile()
  const { t, i18n } = useLingui()
  // If a browser runner is installed in this browser, this is where it comes back: the
  // shell is what a signed-in tab mounts, and the link has to be alive on every page rather
  // than only while somebody is looking at `/engines`. A no-op when nothing is installed,
  // and safe to call again — the client ignores a resume it is already connected for. Not
  // on a read-only deployment: registering a runner is a write the demo refuses, and its
  // browser Stockfish is a private one that never dials in (`lib/demo/analysis.ts`), so a
  // credential left over from another deployment must not try to reconnect here.
  useEffect(() => {
    if (capabilities.remote_runners && !capabilities.read_only) browserRunner.resume()
    else browserRunner.stop()
  }, [capabilities.remote_runners, capabilities.read_only])

  // The demo refusing a write is said here, once, whichever button was pressed — see
  // `lib/api/readOnly.ts`. One toast id, so a visitor who keeps trying reads one sentence
  // rather than a stack of them.
  //
  // The three strings are resolved during the render rather than inside the callback, so
  // the subscription depends on plain values: it is renewed when the language changes and
  // at no other time.
  const refusedTitle = t`This is a read-only demo.`
  const refusedDetail = t`Nothing you do here is saved. Run your own Blunderbase to import, analyse and annotate your games.`
  const refusedAction = t`Get it`
  useEffect(
    () =>
      onWriteRefused(() =>
        toast.info(refusedTitle, {
          id: 'read-only',
          description: refusedDetail,
          action: {
            label: refusedAction,
            onClick: () => window.open(SITE_URL, '_blank', 'noopener'),
          },
        }),
      ),
    [refusedTitle, refusedDetail, refusedAction],
  )

  // A correspondence search ends after hours or days, whatever screen the owner is on by
  // then, so the announcement belongs to the shell rather than to the correspondence pages.
  // Silent while the mode is off.
  useCorrespondenceSearchToasts()

  // "Connect Lichess" leaves the app and comes back to the screen it was pressed on, so the
  // sentence saying how it went belongs to whichever screen that is.
  useLichessSignInResult()

  // Saved filters used to be this browser's own; what is left of them moves to the server.
  useSavedFilterHandover()

  // The desktop shell paints its next launch in the app's theme (`lib/desktop/theme.ts`).
  useShellTheme()

  const [navOpen, setNavOpen] = useState(false)
  // State and not a ref: a page drawn before the slot is there is drawn again with it.
  const [dock, setDock] = useState<HTMLElement | null>(null)
  const main = useRef<HTMLElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const closeNav = useCallback(() => setNavOpen(false), [])
  const openNav = useCallback(() => setNavOpen(true), [])

  // Kept during the render rather than in an effect, so a screen is never drawn once with the
  // way back of the one before it.
  const { pathname, search } = location
  const [trail, setTrail] = useState(() => walk([], { pathname, search }))
  const last = trail.at(-1)
  if (last?.pathname !== pathname || last.search !== search) {
    setTrail(walk(trail, { pathname, search }))
  }
  const before = wayBack(trail)

  // A route change starts at the page rather than wherever focus happened to be in the
  // previous screen. The main landmark remains visible because it takes no custom outline.
  useEffect(() => {
    const frame = requestAnimationFrame(() => main.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [location.pathname])

  // Where the owner stands on a walked screen, for the next bare link back to it
  // (`lib/ui/lastPlace`).
  useEffect(() => {
    rememberPlace(location.pathname, location.search)
  }, [location.pathname, location.search])

  const here = location.pathname
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      // The numbers are `PAGE_KEYS`, the table the rail's titles and the palette print.
      const route =
        event.shiftKey && event.key.toLowerCase() === 'i' ? '/library/import' : pageForKey(event.key)
      if (!route) return
      event.preventDefault()
      navigate(placeFor(route, here))
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [navigate, here])

  return (
    <TourProvider>
      <CommandPaletteProvider>
        <ShortcutsOverlayProvider>
          <a
            href="#main-content"
            className="fixed top-2 left-2 z-[80] -translate-y-16 rounded-md bg-accent-teal px-3 py-2 text-data font-semibold text-accent-ink transition-transform focus:translate-y-0"
          >
            <Trans>Skip to content</Trans>
          </a>
          <div className="flex h-full min-h-0 flex-col bg-surface md:grid md:grid-cols-[auto_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
            <SideNav />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <TopBar wayBack={before ? { label: i18n._(before.label), to: before.to } : null} />
              <main
                ref={main}
                id="main-content"
                tabIndex={-1}
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none"
              >
                <PhoneActions />
                <ToolDockProvider value={dock}>
                  <Suspense
                    fallback={
                      <div
                        role="status"
                        className="flex flex-1 items-center justify-center text-data text-dim"
                      >
                        <Trans>Loading…</Trans>
                      </div>
                    }
                  >
                    <Outlet />
                  </Suspense>
                </ToolDockProvider>
              </main>
              {/* Empty but on a phone's screens with a board, where the tab bar is not. */}
              <div ref={setDock} className="flex-none" />
              <TabBar open={navOpen} onMore={openNav} />
            </div>
          </div>
          <NavSheet open={navOpen} onClose={closeNav} />
          {/* Every `title=` in the app, drawn by the app rather than by the browser. */}
          <TitleTooltips />
          <PgnDropOverlay />
          <OpenOnBoard />
          <NativeFeedback />
          <TourCoachmark />
          <Toaster
            position="bottom-right"
            gap={8}
            // Both, because sonner calls a window narrow only below 600px and the bar is there up to `md`.
            offset={mobile ? PHONE_TOAST_OFFSET : undefined}
            mobileOffset={PHONE_TOAST_OFFSET}
            toastOptions={{ unstyled: true, classNames: TOAST_CLASSES }}
          />
        </ShortcutsOverlayProvider>
      </CommandPaletteProvider>
    </TourProvider>
  )
}
