import type { ReactNode, Ref } from 'react'

import type { SinglePane } from '@/lib/ui/media'
import { cn } from '@/lib/utils'

export interface GameColumnsProps {
  /** How the right side has one pane across, or null where it has room for two. */
  single: SinglePane | null
  board: ReactNode
  /** `ColumnSplitter`, which divides the two columns wherever they are side by side. */
  splitter: ReactNode
  /** The row the splitter divides and the column it sizes, which the page measures. */
  rowRef: Ref<HTMLDivElement>
  columnRef: Ref<HTMLDivElement>
  /** The width somebody dragged the right column to, in `rem`. */
  width: number | null
  /** The move table's track where there are two, in `rem`. */
  movesTrack: number
  practice: ReactNode
  retry: ReactNode
  engine: ReactNode
  /** The moves in a track of their own; with one pane across they are a tab of `track`. */
  moves: ReactNode
  track: ReactNode
  /** Which of the two is folded to a rail (`FoldedPane`), the other having its width. */
  folded: 'moves' | 'track' | null
  composer: ReactNode
  graph: ReactNode
}

/**
 * The game screen beside or over its board, for everything but a phone (`MobileGameView`).
 *
 * The board is flush LEFT, as big as the height budget allows, and everything else is in one
 * column to the right of it. That is the owner's own instruction: a centred board was proposed
 * twice and rejected twice.
 *
 * **How many panes that column has across is a question of its width, not of the device.** The
 * owner had two side by side on an iPad and called it two strips that make no sense; with the
 * rail folded in, the same iPad had room for them. So the page measures the column
 * (`useWidthStep`), and folding the rail or dragging the divider changes the arrangement:
 *
 *   null   two tracks, the moves | the notes, under the engine band and over the graph. The
 *          note box comes between, so it takes its rows off the table's end and nothing above
 *          it moves.
 *   rows   one pane across: Engine | Maia, then Moves | Notes | Book, then the graph. The note
 *          box takes the graph's place, so writing a note leaves the moves their height.
 *   tabs   one strip of tabs with all of them, in a window too low for three rows.
 *   under  held upright: the board over that one strip, as on a phone.
 *
 * It is one tree for all four, each part in its own slot: the divider has hold of the pointer
 * while the arrangement changes under it, and a divider that was mounted anew would drop it.
 *
 * The moves are always the only `1fr`: the table is a list, and what is around it are fixed
 * things. The rows are counted rather than written out for each mode.
 */
export function GameColumns({
  single,
  board,
  splitter,
  rowRef,
  columnRef,
  width,
  movesTrack,
  practice,
  retry,
  engine,
  moves,
  track,
  folded,
  composer,
  graph,
}: GameColumnsProps) {
  const under = single === 'under'
  const oneStrip = under || single === 'tabs'
  const above = [practice, retry, oneStrip ? null : engine].filter(Boolean).length
  const box = oneStrip ? null : composer
  const foot = oneStrip || (single === 'rows' && composer) ? null : graph
  const below = [box, foot].filter(Boolean).length
  return (
    <div ref={rowRef} className={cn('flex min-h-0 flex-1', under && 'flex-col')}>
      <div
        data-testid="board-column"
        // `min-h-0` and `overflow-hidden`: the row is exactly the viewport's height and the
        // board in it is sized by its width, so a column that is allowed to grow past its box
        // grows silently *below the fold*, which is where the bar would end up. Clipped, an
        // overrun is visible. A low window has no height for board and bar, so there it scrolls.
        //
        // Untouched, this column is exactly as wide as the board it holds (the panel's own
        // budget and this padding), and the right column takes everything else: the divider
        // stands against the board's edge, and what the board does not want goes to the moves
        // and the notes. Drag the divider once and the two swap roles.
        //
        // `shrink` rather than `flex-none`: on a window that is tall for how wide it is, the
        // board wants more than the row has once the right column's floor is taken off. Its own
        // floor is the width its bar needs, with a mouse; a finger's bar gives up two of its
        // arrows before that (`ToolBar`).
        className={cn(
          'flex min-h-0 min-w-0 flex-col bg-surface px-3.5 py-2.5',
          single === 'tabs' ? 'overflow-y-auto' : 'overflow-hidden',
          under
            ? 'flex-none items-center border-b border-edge-strong'
            : cn(
                // Half a phone on its side is less than 20rem, and has to do.
                'min-w-[24.5rem] xl:min-w-[26.25rem] pointer-coarse:min-w-[min(20rem,48%)]',
                width === null
                  ? 'w-[calc(100dvh-10.8125rem-var(--touch-extra,0rem))] max-w-full shrink grow-0'
                  : 'flex-1',
              ),
        )}
      >
        {board}
      </div>

      {under ? null : splitter}

      {/*
        ONE grid, not a stack of panels each arranging itself: that is what puts the moves/notes
        rule and the engine band's own gap on the same geometry.

        Nobody having dragged it, a mouse's column keeps the floors the two tracks were drawn
        for and the board gives way instead. Under a finger the board keeps its size, which is
        what is pressed, and the panes go one across. The floors are the same in every
        arrangement (`useWidthStep`).
      */}
      <div
        ref={columnRef}
        data-testid="moves-column"
        className={cn(
          'grid min-h-0',
          // A round of Retry mistakes is as tall as a phone on its side: the column scrolls then.
          single === 'tabs' && above > 0 && 'overflow-y-auto',
          under ? 'min-w-0' : 'min-w-[min(20rem,48%)]',
          !under &&
            width === null &&
            'not-pointer-coarse:xl:min-w-[26.875rem] not-pointer-coarse:min-[90rem]:min-w-[30rem] not-pointer-coarse:min-[100rem]:min-w-[31rem]',
          under || width === null ? 'flex-1' : 'grow-0',
        )}
        style={{
          gridTemplateColumns: single
            ? 'minmax(0,1fr)'
            : folded === 'track'
              ? 'minmax(0,1fr) 2rem'
              : `${folded === 'moves' ? 2 : movesTrack}rem minmax(0,1fr)`,
          // `max-content` where the column scrolls: an `auto` row gives way first, and the bar in
          // it would be drawn through the tabs.
          gridTemplateRows:
            single === 'tabs' && above > 0
              ? `${'max-content '.repeat(above)}minmax(12rem,1fr)`
              : `${'auto '.repeat(above)}minmax(0,1fr)${' auto'.repeat(below)}`,
          ...(under || width === null ? {} : { flexBasis: `${width}rem` }),
        }}
      >
        {practice}
        {retry}
        {oneStrip ? null : engine}
        {single ? null : moves}
        {track}
        {box}
        {foot}
      </div>
    </div>
  )
}
