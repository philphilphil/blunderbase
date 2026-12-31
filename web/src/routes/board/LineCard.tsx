/**
 * The moves on the Board: the main line, the side lines under the moves they stand in for, and
 * the steps along the line the board is in.
 *
 * It is the game screen's grammar in a flat run rather than its table: every move is a click
 * that puts the board after it, a side line hangs on a small branch, and what → brings back is
 * listed too. Which line the steps walk is told by the moves themselves: the ones that lead to
 * the board are ink, every other move is a step quieter, and the current one wears the move
 * list's look (the selection fill and its ring), as the replay card's do.
 *
 * ⏮ ◀ ▶ ⏭ are one "do one of these" group in the card's head, the way the transport sits in
 * a pane's title strip elsewhere. ← and → do the same from the keyboard (`BoardPage`).
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useMoveMenu, type MenuAnchor } from '@/components/move-menu/useMoveMenu'
import { ButtonGroup, ButtonGroupItem } from '@/components/ui/button-group'
import { getLivePgn } from '@/lib/api/endpoints'
import type { LiveState, LiveTreeMove } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'
import { PgnButton } from '@/routes/game/components/PgnButton'
import { VariationMenu, type Removal } from '@/routes/game/components/VariationMenu'

import { lineMoveLabel } from './live'
import { lineStart, moveRows, movesAfter, pathTo, type LineRow } from './moveTree'

/** One shared empty list, so a board without moves does not lay its rows out at every render. */
const NO_MOVES: LiveTreeMove[] = []

/** The deepest a side line is indented: past it the moves would have no width left. */
const MAX_INDENT = 4

interface OpenMenu {
  id: number
  anchor: MenuAnchor
}

export function LineCard({
  state,
  pending,
  onStep,
  onGoTo,
  onPromote,
  onRemove,
}: {
  state: LiveState | undefined
  /** A step is on its way: the transport waits for it rather than stacking a second. */
  pending: boolean
  /** Go to `cursor` moves from the start of the line the board is in. */
  onStep: (cursor: number) => void
  /** Stand after any move, by its id. */
  onGoTo: (id: number) => void
  /** Make the line a move is in the main line. */
  onPromote: (id: number) => void
  /** Take a move and what follows it away, or with `after` only what follows it. */
  onRemove: (id: number, after: boolean) => void
}) {
  const { t } = useLingui()
  const active = state?.active === true
  const length = active ? (state.line_moves?.length ?? 0) : 0
  const cursor = active ? (state.line_cursor ?? 0) : 0
  const atStart = cursor === 0
  const atEnd = cursor >= length

  const tree = (active ? state.tree : undefined) ?? NO_MOVES
  const at = state?.at ?? null
  const rows = useMemo(() => moveRows(tree), [tree])
  const path = useMemo(() => pathTo(tree, at), [tree, at])

  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [removal, setRemoval] = useState<Removal | null>(null)
  const openMenu = useCallback((id: number, anchor: MenuAnchor) => {
    setRemoval(null)
    setMenu({ id, anchor })
  }, [])
  const closeMenu = () => {
    setMenu(null)
    setRemoval(null)
  }
  // Its move has gone from under it: the assistant plays on this board too.
  const menuMove = menu ? tree.find((move) => move.id === menu.id) : undefined
  if (menu && !menuMove) closeMenu()
  const going = useMemo(() => {
    if (!menu || !removal) return null
    if (removal === 'after') return movesAfter(tree, menu.id)
    const start = lineStart(tree, menu.id)
    return movesAfter(tree, start).add(start)
  }, [menu, removal, tree])

  // Keep the current move in view inside this box. `scrollIntoView` would scroll the rail and
  // the page as well.
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = box.current
    const move = list?.querySelector('[aria-current]')
    if (!list || !move) return
    const outer = list.getBoundingClientRect()
    const inner = move.getBoundingClientRect()
    if (inner.top < outer.top) list.scrollTop -= outer.top - inner.top
    else if (inner.bottom > outer.bottom) list.scrollTop += inner.bottom - outer.bottom
  }, [at, rows])

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-data font-semibold text-ink">
          <Trans>Moves</Trans>
        </h2>
        <PgnButton pgn={tree.length > 0 ? getLivePgn : undefined} />
        <ButtonGroup label={t`Move navigation`} size="xs">
          <ButtonGroupItem
            aria-label={t`Back to the start`}
            title={t`Back to the start`}
            disabled={pending || atStart}
            onClick={() => onStep(0)}
          >
            <ChevronsLeft aria-hidden className="size-3.5" />
          </ButtonGroupItem>
          <ButtonGroupItem
            aria-label={t`Take back`}
            title={atStart ? t`Already at the start` : t`Take back (←)`}
            disabled={pending || atStart}
            onClick={() => onStep(cursor - 1)}
          >
            <ChevronLeft aria-hidden className="size-3.5" />
          </ButtonGroupItem>
          <ButtonGroupItem
            aria-label={t`Forward`}
            title={atEnd ? t`Nothing ahead` : t`Forward (→)`}
            disabled={pending || atEnd}
            onClick={() => onStep(cursor + 1)}
          >
            <ChevronRight aria-hidden className="size-3.5" />
          </ButtonGroupItem>
          <ButtonGroupItem
            aria-label={t`To the end`}
            title={t`To the end`}
            disabled={pending || atEnd}
            onClick={() => onStep(length)}
          >
            <ChevronsRight aria-hidden className="size-3.5" />
          </ButtonGroupItem>
        </ButtonGroup>
      </div>
      {rows.length === 0 ? (
        <p className="text-label leading-[1.5] text-dim">
          <Trans>Play a move on the board, or set up a position from a FEN or a PGN.</Trans>
        </p>
      ) : (
        <div
          ref={box}
          className="flex max-h-64 flex-col gap-1 overflow-y-auto"
          aria-label={t`Line`}
        >
          {rows.map((row) => {
            const on = row.moves.findIndex((move) => move.id === at)
            const menuAt = menu ? row.moves.findIndex((move) => move.id === menu.id) : -1
            const from = going ? row.moves.findIndex((move) => going.has(move.id)) : -1
            return (
              <Line
                key={row.moves[0]!.id}
                row={row}
                rootFen={state?.root_fen}
                current={on}
                // The path runs along a row from its start, so how far is all there is to say.
                walked={row.moves.filter((move) => path.has(move.id)).length}
                menuAt={menuAt}
                goingFrom={from}
                onGoTo={onGoTo}
                onMenu={openMenu}
              />
            )
          })}
        </div>
      )}
      {menu && menuMove ? (
        <VariationMenu
          anchor={menu.anchor}
          last={!tree.some((move) => move.parent === menu.id)}
          main={rows.some(
            (row) => row.depth === 0 && row.moves.some((move) => move.id === menu.id),
          )}
          onPromote={() => onPromote(menu.id)}
          onRemove={
            menuMove.given
              ? undefined
              : (what) =>
                  what === 'after'
                    ? onRemove(menu.id, true)
                    : onRemove(lineStart(tree, menu.id), false)
          }
          onPreview={setRemoval}
          onClose={closeMenu}
        />
      ) : null}
    </section>
  )
}

/**
 * One row of moves. Memoised, with nothing but plain values and the row itself in its props: a
 * pasted analysis can have hundreds of them, and a step along a line changes one or two.
 *
 * The menu is on the owner's own moves. The game or the PGN the board was set up with stays, so
 * there a right-click is the browser's, unless another line has been promoted over it: then it
 * is a side line, and the menu is how it becomes the main one again.
 */
const Line = memo(function Line({
  row,
  rootFen,
  current,
  walked,
  menuAt,
  goingFrom,
  onGoTo,
  onMenu,
}: {
  row: LineRow
  rootFen: string | null | undefined
  /** The move of this row the board is on, or -1. */
  current: number
  /** How many of its moves lead to the board. */
  walked: number
  /** The move the menu is open on, or -1: it stays lit under the pointer that has left it. */
  menuAt: number
  /** Struck through from this move on, or -1: what the removal pointed at would take. */
  goingFrom: number
  onGoTo: (id: number) => void
  onMenu: (id: number, anchor: MenuAnchor) => void
}) {
  const notate = useNotation()
  const asksForMenu = useMoveMenu((index, anchor) => onMenu(row.moves[index]!.id, anchor))
  const side = row.depth > 0

  return (
    <div
      data-line
      data-testid={side ? 'side-line' : 'main-line'}
      style={side ? { marginLeft: `${Math.min(row.depth, MAX_INDENT) - 1}rem` } : undefined}
      className={cn(
        'flex flex-none flex-wrap gap-x-1 gap-y-0.5 font-mono text-data',
        side && 'relative pl-5',
        // A finger resting on a move asks for the menu, and must not select the text or bring
        // up iOS' callout with it.
        'pointer-coarse:select-none [-webkit-touch-callout:none]',
      )}
    >
      {side && row.opens ? (
        <span
          aria-hidden
          className="absolute top-0 left-2 h-[0.8125rem] w-2 rounded-bl-xs border-b border-l border-edge-strong"
        />
      ) : null}
      {row.moves.map((move, index) => {
        const going = goingFrom !== -1 && index >= goingFrom
        return (
          <button
            type="button"
            key={move.id}
            aria-current={index === current ? 'step' : undefined}
            onClick={() => onGoTo(move.id)}
            {...(move.given && !side ? undefined : asksForMenu?.(index))}
            data-going={going ? 'true' : undefined}
            className={cn(
              'rounded-sm px-1.5 transition-colors',
              side ? 'py-0.5' : 'py-1',
              index === current
                ? 'bg-selected text-bright ring-1 ring-accent-teal/55 ring-inset'
                : cn(
                    'hover:bg-raised hover:text-ink',
                    index < walked ? 'text-ink' : 'text-soft',
                    index === menuAt && 'bg-raised text-ink',
                  ),
              going && 'text-dim line-through decoration-blunder',
            )}
          >
            {lineMoveLabel(rootFen, row.base + index, notate(move.san), side && index > 0)}
          </button>
        )
      })}
    </div>
  )
})
