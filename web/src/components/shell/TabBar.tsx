/**
 * The phone's tab bar: four places and More, at the foot of every screen without a board.
 *
 * The rail used to be a drawer behind a ☰ in the top left corner, two presses from anywhere and
 * the far end of the window from the thumb. Here the places the owner goes to most are one press
 * away and always in sight (owner, 2027-01-02), and the rest of the rail is the sheet More opens
 * (`NavSheet`). On a screen with a board the bar under the board stands here instead (`ToolBar`'s
 * `dock`): see `phoneNav`.
 *
 * Flat and the chrome's own colour, with the shape of the bar under a board: an icon with its
 * name under it. Where you are is accent text, as in the rail, without the rail's pill, since
 * the five are equally wide and a pill would read as a pressed button. More is lit while the
 * screen is one of those behind it.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { MoreHorizontal } from 'lucide-react'
import type { ComponentType } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { preloadRoute } from '@/app/lazyRoutes'
import { BoardIcon, DashboardIcon, GamesIcon, NotesIcon } from '@/components/icons/NavIcons'
import { Button, buttonVariants } from '@/components/ui/button'
import { FOOT_BAR } from '@/components/ui/tool-bar'
import { useLibraryPlace } from '@/lib/libraryPlace'
import { useIsMobile } from '@/lib/ui/media'
import { cn } from '@/lib/utils'

import { hasBoard, TABS } from './phoneNav'

const LOOK: Record<string, { label: MessageDescriptor; icon: ComponentType<{ className?: string }> }> = {
  '/': { label: msg`Dashboard`, icon: DashboardIcon },
  '/games': { label: msg`Games`, icon: GamesIcon },
  '/board': { label: msg`Board`, icon: BoardIcon },
  '/notes': { label: msg`Notes`, icon: NotesIcon },
}

const TAB = 'min-w-0 flex-1 basis-0 px-0 pointer-coarse:px-0'
const HERE = 'text-accent-teal hover:not-disabled:text-accent-teal'

export function TabBar({ open, onMore }: { open: boolean; onMore: () => void }) {
  const { pathname } = useLocation()
  const mobile = useIsMobile()
  if (!mobile || hasBoard(pathname)) return null
  return <Tabs open={open} onMore={onMore} />
}

/** Apart from `TabBar` so that a desktop does not ask which collection Games is showing. */
function Tabs({ open, onMore }: { open: boolean; onMore: () => void }) {
  const { pathname, search } = useLocation()
  const { t, i18n } = useLingui()
  // A collection shown whole on Games is the collection's place, as in the rail.
  const place = useLibraryPlace(pathname === '/games' ? search : '')
  const here = TABS.find((tab) => tab === pathname)
  const lit = here === '/games' && place.kind === 'collection' ? undefined : here

  return (
    <nav
      aria-label={t`Tab bar`}
      className={cn(FOOT_BAR, 'flex gap-0.5')}
    >
      {TABS.map((to) => {
        const { label, icon: Icon } = LOOK[to]!
        return (
          <Link
            key={to}
            to={to}
            onPointerDown={() => preloadRoute(to)}
            aria-current={lit === to ? 'page' : undefined}
            className={cn(buttonVariants({ variant: 'ghost', size: 'tool' }), TAB, lit === to && HERE)}
          >
            <Icon />
            <span className="max-w-full truncate">{i18n._(label)}</span>
          </Link>
        )
      })}
      <Button
        type="button"
        variant="ghost"
        size="tool"
        aria-expanded={open}
        aria-current={lit === undefined ? 'true' : undefined}
        onClick={onMore}
        className={cn(TAB, lit === undefined && HERE)}
      >
        <MoreHorizontal aria-hidden />
        <Trans context="tool bar">More</Trans>
      </Button>
    </nav>
  )
}
