import { createContext, useContext } from 'react'
import type * as React from 'react'
import { createPortal } from 'react-dom'

import { useIsMobile } from '@/lib/ui/media'
import { cn } from '@/lib/utils'

import { Button } from './button'

/**
 * The bar under a board: what is done to the game on the left, each tool an icon with its name
 * under it, and the steps through the moves on the right (docs/design/README.md, "The bar under
 * a board").
 *
 * One quiet strip and no box per button. The row was up to ten bordered faces of one weight
 * before, which is a fence rather than a choice, and the ones that had lost their words to a
 * narrow column were ten riddles. Here the strip is what says "controls", so nothing in it
 * needs a face of its own: a tool lights under the pointer and sinks under the finger, and on
 * is the selected fill like everywhere else. And a name under an icon costs height, of which
 * there is one line, rather than width, of which there are ten.
 *
 * The same bar for a mouse and for a finger; only `h-tool` differs (`index.css`).
 *
 * `dock` is every screen with a board: on a phone its bar stands at the foot of the window, where
 * the other screens have the tab bar, so that the bottom edge is always where the thumb goes and
 * the bar is there however far the page is scrolled (owner, 2027-01-02). The page says where its
 * bar belongs and the shell where it goes (`ToolDockProvider`), so nothing between them has to
 * hand it down. Without a shell around it, it stays where it is written.
 *
 * `flat` has no strip around it and shares its width out among the tools: the bar along a note's
 * foot, and the docked one. `sticky` is a tablet held upright, where the page scrolls, board and
 * all: the bar stays at the foot of the window while its board is above it.
 *
 * What goes in it: `Button` at `size="tool"` (`ghost`; `default` for the one primary), an
 * `ActionMenu` with `tool`, and last a `ToolSteps`. It is one line: a `@container`, so that what
 * can be spared goes where a column is too narrow for all of it (the jumps to either end, which
 * are also Home and End, and a page's "white to move · ply 6"). Should that not do, it wraps,
 * the steps whole.
 */
export function ToolBar({
  flat = false,
  sticky = false,
  dock = false,
  className,
  ...props
}: React.ComponentProps<'div'> & { flat?: boolean; sticky?: boolean; dock?: boolean }) {
  const mobile = useIsMobile()
  const foot = useContext(ToolDock)
  const docked = dock && mobile
  const bar = (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-0.5',
        flat || docked ? 'justify-between *:flex-auto' : 'rounded-bar bg-panel p-1',
        // The note's bar sizes its tools by its own children and has nothing to spare.
        !flat && '@container',
        sticky && !docked && 'stacked:sticky stacked:bottom-0 stacked:z-10',
        // How the strip looks where it is written is not how it looks at the window's foot.
        // No gaps there: German's four tools on the Board need the pixels on a small iPhone.
        docked ? 'relative gap-x-0' : className,
      )}
      {...props}
    />
  )
  if (!docked) return bar
  // Over the page, which its menus and forms open upwards across.
  const strip = <div className={cn(FOOT_BAR, 'relative z-30')}>{bar}</div>
  return foot ? createPortal(strip, foot) : strip
}

/** The look of whatever stands at a phone's foot: a docked bar, and the tab bar (`TabBar`). */
export const FOOT_BAR =
  'flex-none border-t border-edge-strong bg-panel px-1.5 pt-0.5 pb-[env(safe-area-inset-bottom,0rem)] select-none'

const ToolDock = createContext<HTMLElement | null>(null)

/** The shell's: the element at the foot of a phone's window that a docked bar is drawn in. */
export const ToolDockProvider = ToolDock.Provider

/**
 * The steps through the moves, kept together and at the bar's right end. On a phone the tools
 * beside them stretch and these do not, so that › is under the thumb in the same place whatever
 * else is in the bar just then. (They had a bar of their own there first, under this one, and
 * two bars took too much of a phone: owner, 2027-01-02.)
 */
export function ToolSteps({
  label,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'role'> & { label: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('ml-auto flex flex-none items-center max-md:flex-none', className)}
      {...props}
    />
  )
}

/**
 * One step: an arrow with no name under it, since four arrows side by side say what they do and
 * are pressed thirty times a game without looking. `minor` is the jump to either end, drawn
 * quieter than the step beside it, which is the one the thumb is after. It goes where the bar is
 * narrow, since Home and End do the same; a page without those keys says `keep`. A phone never
 * has it, `keep` or not: there the room goes to the two arrows, which are wider for it.
 */
export function ToolStep({
  minor = false,
  keep = false,
  className,
  ...props
}: React.ComponentProps<'button'> & { 'aria-label': string; title: string; minor?: boolean; keep?: boolean }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="step"
      className={cn(
        minor
          ? 'text-dim [&_svg]:size-4.5 pointer-coarse:min-w-9 pointer-coarse:[&_svg]:size-5'
          : 'text-ink max-md:w-12 max-md:@max-[18.5rem]:w-10 [&_svg]:size-5.5 pointer-coarse:[&_svg]:size-6.5',
        minor && 'max-md:hidden',
        minor && !keep && '@max-[28.5rem]:hidden pointer-coarse:@max-[30rem]:hidden',
        className,
      )}
      {...props}
    />
  )
}

/** The hairline between two groups of steps. */
export function ToolRule() {
  return (
    <span
      aria-hidden
      className="mx-1.5 h-6 w-px flex-none bg-hairline @max-[31.5rem]:mx-0.5 pointer-coarse:mx-0.5"
    />
  )
}
