import type * as React from 'react'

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
 * `flat` is the phone's game screen and Board, where the tools are a row of their own, sharing
 * out its width, and the steps are in a `ToolDock` instead. `sticky` is a phone's page that
 * scrolls, board and all: the bar stays at the foot of the window while its board is above it.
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
  className,
  ...props
}: React.ComponentProps<'div'> & { flat?: boolean; sticky?: boolean }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-0.5',
        flat ? 'justify-between *:flex-auto' : '@container rounded-bar bg-panel p-1',
        sticky && 'stacked:sticky stacked:bottom-0 stacked:z-10',
        className,
      )}
      {...props}
    />
  )
}

/**
 * The steps through the moves, kept together and at the bar's right end, or alone in a
 * `ToolDock`, where they share out its width.
 */
export function ToolSteps({
  label,
  docked = false,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'role'> & { label: string; docked?: boolean }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('flex items-center', docked ? 'w-full *:flex-1' : 'ml-auto flex-none', className)}
      {...props}
    />
  )
}

/**
 * The foot of a phone's window, for the steps of a screen that is a board with panes under it
 * (a game, the Board). They are there under every tab, where the thumb of the hand that holds
 * the phone already is. The bottom inset keeps them clear of an iPhone's home indicator.
 */
export function ToolDock({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-testid="tool-dock"
      className="flex-none border-t border-line bg-panel px-2 py-1 pb-[calc(0.25rem+env(safe-area-inset-bottom,0rem))]"
    >
      {children}
    </div>
  )
}

/**
 * One step: an arrow with no name under it, since four arrows side by side say what they do and
 * are pressed thirty times a game without looking. `minor` is the jump to either end, drawn
 * quieter than the step beside it, which is the one the thumb is after. It goes where the bar is
 * narrow, since Home and End do the same; a page without those keys says `keep`.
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
          : 'text-ink [&_svg]:size-5.5 pointer-coarse:[&_svg]:size-6.5',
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
