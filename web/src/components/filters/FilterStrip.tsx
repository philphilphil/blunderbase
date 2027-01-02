/**
 * The filters over a list, on a phone: one row that scrolls sideways, the same on every screen
 * that has them (owner, 2027-01-02).
 *
 * Wrapped, Games' pickers took four rows of a phone's window and left no game to see under
 * them. From `md` up this is no box at all (`contents`), and its children stand in the
 * caller's own row; a caller that wants a box there says so in `className`.
 *
 * It must stay unpositioned and unmasked: the panel of a `FilterPopover` hangs from the bar
 * around it (`max-md:relative` there), and either would clip it. So nothing fades at the edge,
 * and the row runs to the window's own instead, where a picker cut in half says there is more.
 * `--strip-gutter` is the caller's padding, which the row reaches through; unset, it stays
 * inside its parent.
 */
import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export function FilterStrip({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'contents',
        className,
        'max-md:-mx-[var(--strip-gutter,0rem)] max-md:-my-1 max-md:flex max-md:w-[calc(100%+2*var(--strip-gutter,0rem))] max-md:flex-none max-md:flex-row max-md:flex-nowrap max-md:items-center max-md:gap-2 max-md:overflow-x-auto max-md:px-[var(--strip-gutter,0rem)] max-md:py-1 max-md:[scrollbar-width:none] max-md:*:flex-none max-md:[&::-webkit-scrollbar]:hidden',
      )}
    >
      {children}
    </div>
  )
}
