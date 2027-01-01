/**
 * The moves on the Board, in game review's table: a number, White's move and Black's, and the
 * side lines as small text under the move they stand in for, each with a branch.
 *
 * What the Board has and a game does not is side lines that leave side lines, however deep. A
 * table inside the table for each took a third more height and pushed the main line out of
 * view, so a line is one run of text and the lines that leave it stand below it, a step further
 * in. Its move number says where it leaves.
 *
 * Every move is a click that puts the board after it. The current one wears the table's one
 * selected fill; in the side lines the moves that lead to it are ink and the rest a step
 * quieter, which is how a reader in the third line down sees how they got there.
 */
import { Trans } from '@lingui/react/macro'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useMoveMenu, type MenuAnchor } from '@/components/move-menu/useMoveMenu'
import { SymbolMarks } from '@/components/notes/SymbolMarks'
import type { LiveState, LiveTreeMove } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'
import { VariationMenu, type Removal } from '@/routes/game/components/VariationMenu'

import { lineMoveLabel, moveNumber } from './live'
import {
  lineStart,
  movesAfter,
  moveTable,
  pathTo,
  type MoveTableRow,
  type SideLine,
} from './moveTree'

/** One shared empty list, so a board without moves does not lay its rows out at every render. */
const NO_MOVES: LiveTreeMove[] = []

/** The deepest a side line is indented: past it the moves would have no width left. */
const MAX_INDENT = 5

/** How many of a move's signs are drawn; the rest are counted, as in game review. */
const MAX_SIGNS = 3

type RootFen = string | null | undefined
type OpenMenu = (id: number, anchor: MenuAnchor) => void

export function MoveTable({
  state,
  signs,
  onGoTo,
  onPromote,
  onRemove,
  className,
}: {
  state: LiveState | undefined
  /** What the owner has marked the moves with, by move id. Only a game's moves can be. */
  signs?: ReadonlyMap<number, string[]>
  /** Stand after any move, by its id. */
  onGoTo: (id: number) => void
  /** Make the line a move is in the main line. */
  onPromote: (id: number) => void
  /** Take a move and what follows it away, or with `after` only what follows it. */
  onRemove: (id: number, after: boolean) => void
  className?: string
}) {
  const tree = (state?.active ? state.tree : undefined) ?? NO_MOVES
  const at = state?.at ?? null
  const rootFen = state?.root_fen
  const blackFirst = !moveNumber(rootFen, 0).white
  const rows = useMemo(() => moveTable(tree, blackFirst), [tree, blackFirst])
  const path = useMemo(() => pathTo(tree, at), [tree, at])

  const [menu, setMenu] = useState<{ id: number; anchor: MenuAnchor } | null>(null)
  const [removal, setRemoval] = useState<Removal | null>(null)
  const openMenu = useCallback<OpenMenu>((id, anchor) => {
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

  // Keep the current move in view inside this box. `scrollIntoView` would scroll the page too.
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
    <div
      ref={box}
      data-testid="move-table"
      className={cn('min-h-0 flex-1 overflow-y-auto pb-2 font-mono text-lead', className)}
    >
      {rows.length === 0 ? (
        <p className="px-3 py-3 font-sans text-data leading-[1.5] text-dim">
          <Trans>Play a move on the board, or set up a position from a FEN or a PGN.</Trans>
        </p>
      ) : null}
      {rows.map((row) => (
        <div key={(row.white ?? row.black)!.id}>
          <Pair
            row={row}
            rootFen={rootFen}
            current={at !== null && (row.white?.id === at || row.black?.id === at) ? at : null}
            menuOn={menu && (row.white?.id === menu.id || row.black?.id === menu.id) ? menu.id : null}
            whiteGoing={Boolean(row.white && going?.has(row.white.id))}
            blackGoing={Boolean(row.black && going?.has(row.black.id))}
            whiteSigns={row.white && signs?.get(row.white.id)}
            blackSigns={row.black && signs?.get(row.black.id)}
            onGoTo={onGoTo}
            onMenu={openMenu}
          />
          {row.lines.length > 0 ? (
            <div className="border-y border-hairline bg-panel">
              {row.lines.map((line) => (
                <Line
                  key={line.moves[0]!.id}
                  line={line}
                  rootFen={rootFen}
                  current={line.moves.findIndex((move) => move.id === at)}
                  // The path runs along a line from its start, so how far is all there is to say.
                  walked={line.moves.filter((move) => path.has(move.id)).length}
                  menuAt={menu ? line.moves.findIndex((move) => move.id === menu.id) : -1}
                  goingFrom={going ? line.moves.findIndex((move) => going.has(move.id)) : -1}
                  signs={signs}
                  onGoTo={onGoTo}
                  onMenu={openMenu}
                />
              ))}
            </div>
          ) : null}
        </div>
      ))}
      {menu && menuMove ? (
        <VariationMenu
          anchor={menu.anchor}
          last={!tree.some((move) => move.parent === menu.id)}
          main={rows.some((row) => row.white?.id === menu.id || row.black?.id === menu.id)}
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
    </div>
  )
}

/**
 * One row of the main line. Memoised like `Line`, with nothing but plain values and the row
 * itself in its props: a pasted analysis can have hundreds of rows, and a step changes two.
 *
 * The menu is on the owner's own moves. The game or the PGN the board was set up with stays, so
 * there a right-click is the browser's, unless another line has been promoted over it: then it
 * is a side line, and the menu is how it becomes the main one again.
 */
const Pair = memo(function Pair({
  row,
  rootFen,
  current,
  menuOn,
  whiteGoing,
  blackGoing,
  whiteSigns,
  blackSigns,
  onGoTo,
  onMenu,
}: {
  row: MoveTableRow
  rootFen: RootFen
  /** The move of this row the board is on, or null. */
  current: number | null
  /** The move the menu is open on, or null: it stays lit under the pointer that has left it. */
  menuOn: number | null
  /** Struck through: what the removal pointed at would take. */
  whiteGoing: boolean
  blackGoing: boolean
  whiteSigns: string[] | undefined
  blackSigns: string[] | undefined
  onGoTo: (id: number) => void
  onMenu: OpenMenu
}) {
  const notate = useNotation()
  const asksForMenu = useMoveMenu((index, anchor) =>
    onMenu((index === 0 ? row.white : row.black)!.id, anchor),
  )
  const cell = (move: LiveTreeMove | undefined, black: boolean, missing: boolean) => {
    const edge = black && 'border-l border-hairline'
    if (!move) {
      return (
        <span aria-hidden className={cn('flex h-full items-center pl-2 text-faint', edge)}>
          {missing ? '…' : null}
        </span>
      )
    }
    const san = notate(move.san)
    const going = black ? blackGoing : whiteGoing
    return (
      <button
        type="button"
        aria-current={move.id === current ? 'step' : undefined}
        aria-label={lineMoveLabel(rootFen, row.base + (black && row.white ? 1 : 0), san)}
        onClick={() => onGoTo(move.id)}
        {...(move.given ? undefined : asksForMenu?.(black ? 1 : 0))}
        data-going={going ? 'true' : undefined}
        className={cn(
          'flex h-full min-w-0 items-center gap-1 pr-1.5 pl-2 text-left focus-visible:outline-offset-[-0.125rem]',
          edge,
          move.id === current
            ? 'bg-selected text-bright'
            : cn(
                'text-ink hover:bg-raised hover:text-bright',
                move.id === menuOn && 'bg-raised text-bright',
              ),
          going && 'text-dim line-through decoration-blunder',
        )}
      >
        <span className="truncate">{san}</span>
        <SymbolMarks symbols={black ? blackSigns : whiteSigns} max={MAX_SIGNS} />
      </button>
    )
  }

  return (
    <div
      data-testid="main-line"
      className="grid h-row grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)] max-md:h-7 pointer-coarse:select-none [-webkit-touch-callout:none]"
    >
      <span
        className={cn(
          'flex h-full items-center justify-end bg-panel pr-1.5 text-data tabular',
          current === null ? 'text-dim-2' : 'font-semibold text-accent-teal',
        )}
      >
        {moveNumber(rootFen, row.base).number}
      </span>
      {cell(row.white, false, true)}
      {cell(row.black, true, row.goesOn)}
    </div>
  )
})

/** One side line: the look of a kept line in game review. */
const Line = memo(function Line({
  line,
  rootFen,
  current,
  walked,
  menuAt,
  goingFrom,
  signs,
  onGoTo,
  onMenu,
}: {
  line: SideLine
  rootFen: RootFen
  /** The move of this line the board is on, or -1. */
  current: number
  /** How many of its moves lead to the board. */
  walked: number
  /** The move the menu is open on, or -1. */
  menuAt: number
  /** Struck through from this move on, or -1. */
  goingFrom: number
  signs: ReadonlyMap<number, string[]> | undefined
  onGoTo: (id: number) => void
  onMenu: OpenMenu
}) {
  const notate = useNotation()
  const asksForMenu = useMoveMenu((index, anchor) => onMenu(line.moves[index]!.id, anchor))

  return (
    <div
      data-line
      data-testid="side-line"
      style={line.depth ? { marginLeft: `${Math.min(line.depth, MAX_INDENT)}rem` } : undefined}
      className={cn(
        'relative flex flex-wrap items-baseline gap-x-1 gap-y-0.5 py-1 pr-2 pl-5 text-data leading-[1.5] pointer-coarse:gap-y-1.5',
        // A finger resting on a move asks for the menu, and must not select the text or bring
        // up iOS' callout with it.
        'pointer-coarse:select-none [-webkit-touch-callout:none]',
      )}
    >
      <span
        aria-hidden
        className="absolute top-0 left-2 h-[0.8125rem] w-2 rounded-bl-xs border-b border-l border-edge-strong"
      />
      {line.moves.map((move, index) => {
        const { number, white } = moveNumber(rootFen, line.base + index)
        const san = notate(move.san)
        const going = goingFrom !== -1 && index >= goingFrom
        return (
          <span key={move.id} className="inline-flex items-baseline">
            {white || index === 0 ? (
              <span aria-hidden className="text-label tabular text-dim-2">
                {number}
                {white ? '.' : '…'}
              </span>
            ) : null}
            <button
              type="button"
              aria-current={index === current ? 'step' : undefined}
              aria-label={lineMoveLabel(rootFen, line.base + index, san)}
              onClick={() => onGoTo(move.id)}
              {...asksForMenu?.(index)}
              data-going={going ? 'true' : undefined}
              className={cn(
                'inline-flex items-baseline gap-0.5 rounded-sm px-0.5 pointer-coarse:px-1.5',
                index === current
                  ? 'bg-selected text-bright'
                  : cn(
                      'hover:bg-raised hover:text-ink',
                      index < walked ? 'text-ink' : 'text-soft',
                      index === menuAt && 'bg-raised text-ink',
                    ),
                going && 'text-dim line-through decoration-blunder',
              )}
            >
              {san}
              <SymbolMarks symbols={signs?.get(move.id)} max={MAX_SIGNS} />
            </button>
          </span>
        )
      })}
    </div>
  )
})
