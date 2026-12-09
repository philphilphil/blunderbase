import { Trans, useLingui } from '@lingui/react/macro'
import { BookOpen, Bot, CircleHelp, Compass, Keyboard, Palette } from 'lucide-react'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useLocale } from '@/lib/i18n/I18nProvider'
import { REPO_URL } from '@/lib/links'
import { manualUrl } from '@/lib/manual'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { useTour } from '@/lib/tour/TourProvider'
import { VERSION_LABEL } from '@/lib/version'

import { usePageChrome } from './PageChrome'
import { useShortcutsOverlay } from './ShortcutsOverlay'
import { ThemeToggle } from './ThemeToggle'

/**
 * The GitHub mark, drawn here rather than imported: lucide-react 1.x dropped its brand
 * icons, so this is lucide's own `github` glyph inlined in the same stroke idiom as the rest.
 */
function Github({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  )
}

const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-label text-soft transition-colors hover:bg-raised hover:text-ink focus-visible:outline-offset-[-0.125rem]'

/** The menu's commands, which the arrow keys walk. */
const MENU_ITEM = '[role="menuitem"]:not([disabled])'

/** What opening the menu puts the focus on: the first control in it. */
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), a[href], [tabindex]:not([tabindex="-1"])'

/** The Appearance row: its name on the left, the `Segmented` that sets it on the right. */
const FIELD = 'flex items-center gap-2 py-1 pr-1 pl-2 text-label text-soft'

/**
 * Where the menu stands: its bottom edge a step above the trigger, its left edge at the
 * left of the row the trigger sits in. The trigger is a square at the row's right end, and
 * a 20rem menu hung from there would run off a phone's drawer; the row's left is where the
 * menu stood when the whole row was its trigger.
 */
function placeAbove(trigger: HTMLElement | null): CSSProperties {
  if (!trigger) return {}
  const row = (trigger.parentElement ?? trigger).getBoundingClientRect()
  const rect = trigger.getBoundingClientRect()
  return { left: Math.max(row.left, 8), bottom: window.innerHeight - rect.top + 4 }
}

/**
 * Help, at the bottom of the rail: a `?` square in the foot's corner beside the engine
 * lines, opening its menu upward, because it is the last thing in its column.
 *
 * It was the Settings menu — the whole row, a gear, the word and a `⌃` — and held the
 * language, the date format and the session as well. Those are settings, and settings have
 * pages now (`routes/settings/`), reached from the Settings entry in the rail's list; a
 * second thing called Settings in the foot would leave the reader to guess which one holds
 * what. What stayed here is what is reached for mid-task and never set: help and a few
 * quick actions, so it is named Help, and the mark is a `?`. A square rather than a word:
 * it shares its row with the engine names, which need the width, and the `?` is the mark
 * every app uses for this menu.
 *
 * Not a person either. It used to be the owner's initials and name, borrowed from a
 * connected chess account — but Blunderbase has no user of its own: one library, one owner,
 * and on the desktop not even a sign-in.
 *
 * In the order it is reached for: Appearance, the one setting kept here as a shortcut as
 * well as on Settings › General, because a dark room or a bright one asks for it at any
 * moment; the keyboard shortcuts; the MCP setup, which has no rail entry of its own; help
 * (this page's chapter of the manual, the tour); and last, as small print, the build's
 * version with what changed and the source.
 *
 * The menu is portalled and fixed rather than hung off the trigger: the rail clips what
 * overflows it (its fold animates its width), and the menu is wider than the rail.
 */
export function HelpMenu() {
  const capabilities = useRuntimeCapabilities()
  const { manual } = usePageChrome()
  const tour = useTour()
  const shortcuts = useShortcutsOverlay()
  const { t } = useLingui()
  const { locale } = useLocale()
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<CSSProperties>({})
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  const label = t`Help`

  useLayoutEffect(() => {
    if (open) setPlace(placeAbove(trigger.current))
  }, [open])

  // Portalled to the end of the page, the menu is not next in the tab order after its
  // trigger, so opening it moves the focus in (onto the first control, Appearance's) and
  // Escape hands it back, as `ActionMenu` does for a menu that hangs off its trigger.
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (trigger.current?.contains(target) || menu.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    const onResize = () => setOpen(false)
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  const close = () => setOpen(false)

  // The arrows walk the menu's items, as a `role=menu` promises; Tab walks every control in
  // it, Appearance's segments included, and leaving it by Tab closes it rather than
  // leaving it open over the page behind the focus.
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const items =Array.from(menu.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    const next = at === -1 ? (step === 1 ? 0 : items.length - 1) : at + step
    event.preventDefault()
    items[(next + items.length) % items.length]?.focus()
  }
  const onMenuBlur = (event: FocusEvent<HTMLDivElement>) => {
    const to = event.relatedTarget as Node | null
    if (!to || menu.current?.contains(to) || trigger.current?.contains(to)) return
    setOpen(false)
  }

  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        size="icon-sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((was) => !was)}
        className="flex-none text-dim aria-expanded:bg-raised"
      >
        <CircleHelp className="size-3.5" aria-hidden />
      </Button>

      {open
        ? createPortal(
            <div
              ref={menu}
              role="menu"
              aria-label={label}
              onKeyDown={onMenuKeyDown}
              onBlur={onMenuBlur}
              style={place}
              className="bb-card fixed z-[60] flex w-[20rem] max-w-[calc(100vw-1rem)] flex-col gap-0.5 p-1 shadow-[0_0.75rem_2rem_var(--bb-shadow)]"
            >
              <div className={FIELD}>
                <span className="inline-flex flex-1 items-center gap-2 whitespace-nowrap">
                  <Palette className="size-3.5" aria-hidden />
                  <Trans>Appearance</Trans>
                </span>
                <ThemeToggle />
              </div>
              {/*
                The row prints its key, so opening the list once teaches the `?` that opens
                it from anywhere without the menu.
              */}
              <button
                type="button"
                role="menuitem"
                className={ITEM}
                onClick={() => {
                  close()
                  shortcuts.open()
                }}
              >
                <Keyboard className="size-3.5" aria-hidden />
                <span className="flex-1">
                  <Trans>Keyboard shortcuts</Trans>
                </span>
                <kbd className="rounded-sm bg-chip-neutral px-[0.3125rem] font-mono text-meta text-dim">
                  ?
                </kbd>
              </button>
              {/*
                The MCP setup has no row in the rail, so this is its one way in by pointer
                (the palette and the tour are the others).
              */}
              {capabilities.mcp ? (
                <>
                  <div className="my-0.5 h-px bg-hairline" />
                  <Link to="/assistant" role="menuitem" className={ITEM} onClick={close}>
                    <Bot className="size-3.5" aria-hidden />
                    <Trans>Assistant</Trans>
                  </Link>
                </>
              ) : null}
              <div className="my-0.5 h-px bg-hairline" />

              {/*
                The manual at the chapter the page names (`SetPageChrome`'s `manual`), or at
                its front page when it names none, in the language the app is in. A new tab:
                the manual is a separate site served beside the app, and the reader is
                mid-task, looking something up about the page they will come back to.
              */}
              <a
                href={manualUrl(locale, manual ?? '')}
                target="_blank"
                rel="noreferrer"
                role="menuitem"
                className={ITEM}
                onClick={close}
              >
                <BookOpen className="size-3.5" aria-hidden />
                {manual ? <Trans>Manual for this page</Trans> : <Trans>Manual</Trans>}
              </a>
              {/*
                Beside it, because it answers the same kind of question one screen earlier:
                the manual explains what the engines do, the tour says what the screens are.
                The tour runs once by itself on a fresh installation and this is the only way
                back to it.
              */}
              <button
                type="button"
                role="menuitem"
                className={ITEM}
                onClick={() => {
                  close()
                  tour.replay()
                }}
              >
                <Compass className="size-3.5" aria-hidden />
                <Trans>Show the tour again</Trans>
              </button>
              {/*
                Small print, last: which build this is, a link to what changed in it, and the
                source. Metadata rather than commands, so `meta` in `dim-2` like every figure.
              */}
              <div className="mt-0.5 flex items-center gap-2 border-t border-hairline px-2 pt-1.5 pb-1 text-meta text-dim-2">
                <a
                  href={`${REPO_URL}/blob/main/CHANGELOG.md`}
                  target="_blank"
                  rel="noreferrer"
                  role="menuitem"
                  onClick={close}
                  className="rounded-sm text-dim-2 transition-colors hover:text-ink"
                  title={t`Blunderbase ${VERSION_LABEL} — what changed`}
                >
                  Blunderbase <span className="font-mono">{VERSION_LABEL}</span>
                  {' · '}
                  <Trans>What changed</Trans>
                </a>
                <span className="flex-1" />
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  role="menuitem"
                  onClick={close}
                  aria-label={t`Blunderbase on GitHub`}
                  title={t`Blunderbase on GitHub`}
                  className="flex items-center rounded-sm text-dim-2 transition-colors hover:text-ink"
                >
                  <Github className="size-3.5" />
                </a>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
