/**
 * How both players' figures stand beside or over the graph, on either of its tabs.
 *
 * One grid for the two players, so that a figure stands under or beside its like whatever the
 * names and the digits are: each was a centred block of its own, as wide as its own content, and
 * on a phone the two ran into each other. From `md` a player is a name over two lines of two
 * figures, in the rail left of the plot. On a phone a player is one line, name first, so the two
 * read as a table (owner, 2027-01-02); the caller says how many figures it has.
 */
export const TALLIES =
  'grid min-w-0 gap-x-[0.3125rem] gap-y-1 [grid-area:tallies] md:grid-cols-[auto_1fr_auto_1fr] md:content-center md:gap-y-2.5'

/** One player, across the whole grid and in its columns. */
export const TALLY =
  'col-span-full grid min-w-0 grid-cols-subgrid items-baseline gap-y-[0.09375rem] text-label'

export const TALLY_NAME =
  'flex min-w-0 max-w-full items-center gap-1.5 md:col-span-full md:mb-[0.0625rem] md:justify-self-center'

/** A number, against the label after it and, on a phone, clear of the one before. */
export const TALLY_FIGURE = 'text-right font-mono max-md:pl-2'
