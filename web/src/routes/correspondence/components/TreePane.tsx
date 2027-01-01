/**
 * The tree: the game's moves as the spine, everything that was considered nested under it.
 *
 * This is the middle column and the widest, because it is the thing the mode is for. It is
 * a grid, not flowing notation: **one row per ply**, with the same columns on every row —
 * move, evaluation, depth, nodes, and the state glyphs. Every number is White's: a column
 * read down a tree cannot flip its sign on alternate rows, and White's is what every
 * evaluation bar and every chess program prints. The numbers line up
 * down the whole tree and a variation is read by comparing a column, not by parsing a
 * paragraph. That is how IDeA's tree reads, and it is what a tree of evaluated positions
 * is for; flowing PGN text was tried first and stopped being legible the moment every move
 * carried four numbers. Indentation means "a child of the row above": every reply to a
 * move sits one level in under it, outlined all the way down, with the one exception that
 * the game's own next move continues level with its parent (see `Line`). The indentation
 * lives inside the move column so the other columns never move.
 *
 * **One evaluation column, not two.** The engine's number and the minimax of the lines below
 * are the same question answered from two distances, so they share a cell: `+0.24 ↳ +0.09`
 * where the lines change the answer, one number where they do not. The right-hand one is the
 * one that counts, so it stands where the column lines up and the engine's steps back; amber
 * when the mover's move was refuted below, green when it turned out better. Two columns had
 * to be explained by name (Own, Backed), and a move that only its lines have a value for
 * looked like one nobody knew anything about.
 *
 * Marks are glyphs beside the move — `!`, `!?`, `?!`, `?`, `✕` — the owner's word against
 * the engine's, and the one the PGN exports as a NAG.
 *
 * Two kinds of quiet. A variation that hangs off a position the game has already left is
 * greyed: it was considered before the move was made and is kept in case of a
 * transposition. An **excluded** move is faded wherever it is: it is a move ruled out, and
 * it must not read as a candidate.
 *
 * The rendering is one recursion over the payload and not a flattening pass, because the
 * shape on screen *is* the shape of the tree: a run of moves, and under each of them the
 * alternatives to the move that follows it. `tree.ts` owns every question about order, so
 * the pane and the candidates table cannot disagree about which move is first.
 *
 * Two marks say what is *happening* to a node, and they are two different claims: a spinner
 * while an engine is on it, and a queue mark while a task waits its turn — carrying
 * `2 of 7` when what is waiting is an expansion under the move rather than a look at the
 * move itself. How far a number can be trusted needs no mark: its depth stands beside it,
 * coloured when an older version of the engine reached it (`node.stale`, which the server
 * compares with what is installed now).
 *
 * Hovering a row puts that node's position on the board without selecting it — the same
 * thing hovering an engine line does, so a variation can be read by running the pointer
 * down it and the selection, with its engines and notes, stays where it was.
 *
 * The menu on a move carries the whole verb set the design names, and half of it is nowhere
 * else, so it is not left to a right-click that nothing on the screen mentions and that a
 * finger and a keyboard do not have: the selected row, and the one under the pointer, end in a
 * `⋯` that opens it. One per row all the way down would be a column of dots saying nothing. A
 * verb is disabled with the reason in its title rather than left out — an excluded move is
 * never given engine time, and a menu that hid the item would leave the reader wondering where
 * it went.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { MoreHorizontal, Pin, StickyNote } from 'lucide-react'
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'

import { MoveMenu, MoveMenuItem, MoveMenuRule } from '@/components/move-menu/MoveMenu'
import { anchorAtButton, useMoveMenu, type MenuAnchor } from '@/components/move-menu/useMoveMenu'
import { Button } from '@/components/ui/button'
import { COLUMN_HEAD, ROW } from '@/components/ui/row'
import type { CorrespondenceMark, CorrespondenceTreeNode } from '@/lib/api/types'
import { formatNodes, formatScore } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'

import {
  MARK_CLASS,
  MARK_GLYPHS,
  MARK_LABELS,
  rowAsWhite,
} from '../format'
import { isActive, isLive, isWarm, taskCounts, weakNodes, type TaskProgress } from '../searches'
import { backedDirection, countNodes, inWhiteFrame, isLeftBehind, sortSiblings } from '../tree'

interface TreeMenu {
  nodeId: number
  anchor: MenuAnchor
}

/** What a row needs to open the menu, or to say that it is open. */
interface RowMenu {
  /** The right-click, the long press and the menu key, for the move with this id. */
  bind: NonNullable<ReturnType<typeof useMoveMenu>>
  /** The move the menu is open on. */
  openOn: number | null
  /** The `⋯` was pressed: the menu opens, or closes where it is open already. */
  onButton: (id: number, anchor: MenuAnchor) => void
}

export interface TreePaneProps {
  tree: CorrespondenceTreeNode | null
  selectedId: number | null
  onSelect: (id: number) => void
  /**
   * The row the pointer is on, or null when it has left the tree. The board shows that
   * node's position while it lasts, so a line can be read by running the pointer down it
   * without moving the selection — the same gesture an engine line already has.
   */
  onHover?: (id: number | null) => void
  onMark: (id: number, mark: CorrespondenceMark | null) => void
  onComment: (node: CorrespondenceTreeNode) => void
  onPromote: (id: number) => void
  onDelete: (id: number) => void
  /**
   * Fold the lines under a move away, or unfold them. Kept on the node by the server, so
   * it is offered on a finished game too — the one edit a read-only tree still takes.
   */
  onFold?: (id: number, collapsed: boolean) => void
  /** Open the search dialog on this node — the menu's first verb. */
  onSearch?: (node: CorrespondenceTreeNode) => void
  /** One bounded look at this position, through the analysis queue. */
  onQueueTask?: (node: CorrespondenceTreeNode) => void
  /** Open the expand dialog on this node: how wide, how deep, and whether to queue tasks. */
  onExpand?: (node: CorrespondenceTreeNode) => void
  /** Open the refresh dialog on this node: a task on every shallow position from here down. */
  onRefresh?: (node: CorrespondenceTreeNode) => void
  /** Take this node's waiting task back out of the queue. */
  onCancelTask?: (searchId: number) => void
  /** A finished game's tree is read-only: every verb that writes is gone. */
  readOnly?: boolean
}

/** `12.` before a White move, `12…` before a Black one. */
function moveNumber(node: CorrespondenceTreeNode): string {
  const number = node.move_number ?? Math.floor((node.ply - 1) / 2) + 1
  return node.frame === 'white' ? `${number}.` : `${number}…`
}

/**
 * One column template for every row and for the heading, so the numbers line up down the
 * whole tree whatever a variation's depth: move (with the indentation inside it),
 * evaluation (wide enough for two numbers and the arrow), depth, nodes, and the state glyphs.
 * Where the pane has the room, the last is wide enough for the `⋯` after the glyphs.
 */
const COLUMNS =
  'grid-cols-[minmax(0,1fr)_7.5rem_2.5rem_3.5rem_4.5rem] @min-[29rem]:grid-cols-[minmax(0,1fr)_7.5rem_2.5rem_3.5rem_6rem]'

/** How far a variation's rows step in per level of nesting. */
function indent(level: number): string {
  return `${level * 0.875}rem`
}

/** What the evaluation cell prints: the engine's number, the lines' one, both, or neither. */
function Evaluation({ node }: { node: CorrespondenceTreeNode }) {
  const { t } = useLingui()
  const direction = backedDirection(node)
  const own = node.own ? formatScore(inWhiteFrame(node.own, node.frame)) : null
  // The lines' number is shown where it says something the engine's does not. On a move of
  // the game that no engine judged it would only repeat, once per ply, what the position the
  // game has reached says already, so there it is left out.
  const passed = node.played && node.children.some((child) => child.played)
  const below =
    node.backed && direction !== 'same' && (own !== null || !passed)
      ? formatScore(inWhiteFrame(node.backed, node.frame))
      : null
  if (below === null) return <>{own}</>
  return (
    <span
      data-testid={`tree-below-${node.id}`}
      data-shot={own === null ? undefined : 'tree-below'}
      title={
        own === null
          ? t`No engine has looked at this move itself. With best play in the lines below it is ${below}.`
          : t`The engine says ${own}. With best play in the lines below it is ${below}.`
      }
    >
      <span className="text-dim">{own === null ? '↳ ' : `${own} ↳ `}</span>
      <span
        className={cn(
          direction === 'down' && 'text-mistake',
          direction === 'up' && 'text-good',
        )}
      >
        {below}
      </span>
    </span>
  )
}

/**
 * The `⋯` of a row: a ghost, like every action inside a row, on the row's own fill so that it
 * covers what it stands over.
 *
 * It is in view however far the tree is scrolled sideways: it sticks to the right edge of the
 * pane, inside the columns it is laid over. Where the pane is wide that is all of them, and it
 * stands behind the glyphs. In a narrower one it is all but the glyphs, so it ends up in the
 * place of the node count, which the row gives up for it (`Row`) — the one number of a row that
 * the engine's own pane prints as well.
 */
function MoreButton({
  selected,
  open,
  ...props
}: Pick<ComponentProps<'button'>, 'onClick'> & { selected: boolean; open: boolean }) {
  const { t } = useLingui()
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      data-tree-more
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={t`More for this move`}
      title={t`More for this move`}
      // One stop for the Tab key, on the move that everything else on the page is about.
      tabIndex={selected ? 0 : -1}
      // Lower than the size's own square, or a row would grow under the pointer.
      className={cn(
        'sticky right-0 col-start-1 col-end-5 row-start-1 h-[1.125rem] w-[1.375rem] self-center justify-self-end rounded-sm bg-inherit @min-[29rem]:col-end-6 pointer-coarse:w-9',
        // Not `hidden`: the browser takes the focus off a button that is gone before it can be
        // handed on to the next selected row. A tap on its empty place is one on the row.
        !selected &&
          'pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100',
      )}
      {...props}
    >
      <MoreHorizontal aria-hidden />
    </Button>
  )
}

function Row({
  node,
  level,
  selected,
  weak,
  behind,
  progress,
  fold,
  menu,
  onSelect,
  onHover,
}: {
  node: CorrespondenceTreeNode
  /** How many variations deep this row sits; the spine is 0. */
  level: number
  selected: boolean
  /** Far enough behind its best sibling to have left the decision — see `searches.ts`. */
  weak: boolean
  /** Hangs off a position the game has already left. */
  behind: boolean
  /** How much of the work under this node is still outstanding — the `2 of 7`. */
  progress?: TaskProgress
  /** The `−`/`+` at the row's end: present only where there are lines to fold. */
  fold?: { collapsed: boolean; hidden: number; onToggle: () => void }
  /** Null on a finished game, which has no menu. */
  menu: RowMenu | null
  onSelect: () => void
  onHover?: (id: number | null) => void
}) {
  const { t } = useLingui()
  const notate = useNotation()
  const depth = node.own?.depth ?? null
  // Every verdict here, for the hover on `≠`: which engines disagree, and by how much.
  const verdicts = node.evals
    .map((verdict) => ({ name: verdict.engine_name, score: rowAsWhite(verdict, node) }))
    .filter(({ score }) => (score?.cp ?? score?.mate ?? null) !== null)
    .map(({ name, score }) => `${name} ${formatScore(score)}`)
    .join(', ')
  const searches = node.searches ?? []
  const searching = searches.some(isLive)
  const parked = searches.some(isWarm)
  const queued = searches.some((search) => search.status === 'queued')
  // A task is drawn from the node's own `task` rather than from the searches under it: the
  // server has already decided which of them the mark is about, and the two must not
  // disagree about whether a position is being worked on.
  const task = node.task ?? null
  const outstanding = progress && progress.left > 0 ? progress : null
  // Leela's depth means little and its node count means a lot, so a node whose verdict
  // came with one prints both — `docs/correspondence.md`, decision 5.
  const nodeCount = node.own?.nodes ?? null
  const mark = node.mark ?? null
  // The `⋯` stands on the node count where the pane is too narrow for all the columns, and half
  // a count reads as another one.
  const nodesYield =
    menu && (selected ? '@max-[29rem]:invisible' : '@max-[29rem]:group-hover/row:invisible')

  return (
    <div
      role="button"
      tabIndex={-1}
      data-testid={`tree-node-${node.id}`}
      data-level={level}
      data-line
      data-selected={selected ? 'true' : undefined}
      onClick={onSelect}
      {...menu?.bind(node.id)}
      onMouseEnter={() => onHover?.(node.id)}
      onMouseLeave={() => onHover?.(null)}
      className={cn(
        COLUMNS,
        // The cells name their columns, because the `⋯` lies over several of them and the grid
        // would otherwise deal the others around it.
        'group/row grid cursor-pointer items-baseline gap-x-2 rounded-sm py-px pr-1 whitespace-nowrap pointer-coarse:py-1.5',
        // The move list's current move: the blue fill and its inset ring, and no hover of
        // its own, so it stays put under the pointer. A tree row is a move, so it is marked
        // the way a move is; every other row is the app's clickable row.
        selected ? 'bg-selected text-bright ring-1 ring-accent-teal/55 ring-inset' : ROW,
        (mark === 'excluded' || weak) && 'opacity-60',
        behind && 'opacity-55',
        // A finger resting on a row asks for the menu, and must not select the text or bring up
        // iOS' callout with it.
        menu && 'pointer-coarse:select-none [-webkit-touch-callout:none]',
      )}
    >
      <span className="col-start-1 row-start-1 flex min-w-0 items-baseline gap-1" style={{ paddingLeft: indent(level) }}>
        <span className={cn(level > 0 && 'border-l border-hairline pl-2', 'flex items-baseline gap-1')}>
          <span className="text-faint">{moveNumber(node)}</span>
          <span className={cn('text-ink', node.played && 'font-semibold')}>
            {notate(node.san ?? node.uci ?? '')}
          </span>
          {mark ? (
            <span className={cn('-ml-0.5', MARK_CLASS[mark])} aria-hidden>
              {MARK_GLYPHS[mark]}
            </span>
          ) : null}
        </span>
      </span>
      <span className="col-start-2 row-start-1 text-right text-label text-body tabular-nums">
        <Evaluation node={node} />
      </span>
      <span
        className={cn(
          'col-start-3 row-start-1 text-right text-meta tabular-nums',
          node.stale ? 'text-inaccuracy' : 'text-dim',
        )}
        title={node.stale ? t`From an older version of this engine` : undefined}
      >
        {depth !== null ? (
          <>
            d<span className={cn(!node.stale && 'text-body')}>{depth}</span>
          </>
        ) : (
          ''
        )}
      </span>
      <span
        className={cn(
          'col-start-4 row-start-1 text-right text-meta text-body tabular-nums',
          nodesYield,
        )}
      >
        {nodeCount ? formatNodes(nodeCount) : ''}
      </span>
      <span className="col-start-5 row-start-1 flex items-baseline gap-1">
      {fold ? (
        <button
          type="button"
          data-testid={`tree-fold-${node.id}`}
          aria-expanded={!fold.collapsed}
          aria-label={fold.collapsed ? t`Unfold the lines under this move` : t`Fold the lines under this move away`}
          title={
            fold.collapsed
              ? t`${fold.hidden} positions folded away — click to show them`
              : t`Fold the lines under this move away`
          }
          onClick={(event) => {
            event.stopPropagation()
            fold.onToggle()
          }}
          className={cn(
            'inline-flex size-3.5 items-center justify-center rounded-sm border text-meta leading-none pointer-coarse:-my-1 pointer-coarse:size-6',
            fold.collapsed
              ? 'border-edge-strong text-body hover:bg-raised'
              : 'border-edge text-dim hover:border-edge-hover hover:text-ink',
          )}
        >
          {fold.collapsed ? '+' : '−'}
        </button>
      ) : null}
      {node.disagree ? (
        <span className="text-meta text-mistake" title={t`Engines disagree: ${verdicts}`}>
          ≠
        </span>
      ) : null}
      {node.pinned_engine_id ? (
        <span title={t`One engine's verdict is pinned here`}>
          <Pin className="size-2.5 text-accent-teal" aria-label={t`one engine's verdict is pinned here`} />
        </span>
      ) : null}
      {node.notes ? (
        // Notes pinned to the position, as distinct from the move comment printed under
        // the row: a comment is read in passing, a note has to be opened, so the row has
        // to say there is one to open.
        <span
          data-testid={`tree-notes-${node.id}`}
          title={
            node.notes === 1
              ? t`One note on this position — under the board`
              : t`${node.notes} notes on this position — under the board`
          }
        >
          <StickyNote
            className="size-2.5 text-accent-teal"
            aria-label={
              node.notes === 1 ? t`one note on this position` : t`${node.notes} notes on this position`
            }
          />
        </span>
      ) : null}
      {searching ? (
        <span
          aria-label={t`searching`}
          className="inline-block size-2 animate-spin rounded-full border-[0.09375rem] border-good border-r-transparent align-[-0.0625rem]"
        />
      ) : null}
      {parked ? (
        <span
          aria-label={t`paused`}
          className="inline-block size-2 rounded-full border-[0.09375rem] border-mistake align-[-0.0625rem]"
          title={t`An engine is paused here and still in memory, so it can go on at once`}
        />
      ) : null}
      {queued || outstanding ? (
        <span
          data-testid={`tree-queued-${node.id}`}
          className="text-meta text-soft"
          title={
            task?.status === 'queued'
              ? t`A quick look is waiting in the analysis queue`
              : queued
                ? t`waiting for a slot`
                : t`The quick looks at the positions under this move are not all done yet`
          }
        >
          ◌
          {outstanding ? (
            <span className="ml-0.5 text-meta text-dim">
              {t`${outstanding.left} of ${outstanding.total}`}
            </span>
          ) : null}
        </span>
      ) : null}
      </span>
      {menu ? (
        <MoreButton
          selected={selected}
          open={menu.openOn === node.id}
          onClick={(event) => {
            event.stopPropagation()
            menu.onButton(node.id, anchorAtButton(event))
          }}
        />
      ) : null}
    </div>
  )
}

function Comment({ text, level }: { text: string; level: number }) {
  return (
    <div
      className="my-0.5 border-l-2 border-edge py-px pl-2 font-sans text-label leading-[1.45] text-soft"
      style={{ marginLeft: `calc(${indent(level)} + 1.75rem)` }}
    >
      {text}
    </div>
  )
}

/** The column heads, sticky over the rows so a long tree still says what a column is. */
function Heading() {
  return (
    <div
      data-tree-heads
      className={cn(
        COLUMNS,
        COLUMN_HEAD,
        'sticky top-0 z-10 grid gap-x-2 border-b border-hairline bg-surface py-1 pr-1 font-sans',
      )}
    >
      <span>
        <Trans>Move</Trans>
      </span>
      <span data-shot="tree-eval" className="text-right">
        <Trans>Eval</Trans>
      </span>
      <span className="text-right">
        <Trans>Depth</Trans>
      </span>
      <span className="text-right">
        <Trans>Nodes</Trans>
      </span>
      <span />
    </div>
  )
}

/**
 * One run of moves and, under each of them, the alternatives to the move that follows.
 *
 * The chain is followed through the first child at every step (`mainlineFrom` in spirit,
 * expanded here so the alternatives can be emitted in place), which is exactly how a
 * printed game reads: a line, interrupted where somebody considered something else.
 */
function Line({
  start,
  level,
  selectedId,
  weak,
  progress,
  menu,
  onSelect,
  onHover,
  onFold,
  leftBehind,
}: {
  start: CorrespondenceTreeNode
  /** How deep in variations this line sits; the spine is 0. */
  level: number
  selectedId: number | null
  weak: Set<number>
  progress: Map<number, TaskProgress>
  menu: RowMenu | null
  onSelect: (id: number) => void
  onHover?: (id: number | null) => void
  onFold?: (id: number, collapsed: boolean) => void
  leftBehind: boolean
}) {
  const parts: ReactNode[] = []
  let node: CorrespondenceTreeNode | undefined = start

  // Indentation means exactly one thing here: *a child of the row it hangs under*. The one
  // exception is the game itself — a played move's played child continues at the same
  // level, because a spine that stepped in once per ply would be off the screen by move
  // twenty. So under a played move come its other children, indented, each with its whole
  // subtree outlined beneath it, and then the move the game actually went on with, level
  // with its parent. Under a move that was not played, every child is indented, the best
  // first: an analysis line is short enough to be read as the outline it is.
  while (node) {
    const current: CorrespondenceTreeNode = node
    const children = sortSiblings(current.children)
    const next: CorrespondenceTreeNode | undefined = current.played
      ? children.find((child) => child.played)
      : undefined
    // What would be indented under this row: every child but the game's own continuation.
    // Those are what the fold hides. A fold never hides the selected node — the row the
    // board is showing has to be on screen — so a subtree holding it stays open until the
    // selection leaves it, and the `+` is drawn again then.
    const branches = children.filter((child) => child !== next)
    const folded =
      current.collapsed && !branches.some((branch) => contains(branch, selectedId))
    const fold =
      onFold && branches.length > 0
        ? {
            collapsed: folded,
            hidden: branches.reduce((total, branch) => total + countNodes(branch), 0),
            onToggle: () => onFold(current.id, !folded),
          }
        : undefined

    if (current.uci) {
      parts.push(
        <Row
          key={`c${current.id}`}
          node={current}
          level={level}
          selected={current.id === selectedId}
          weak={weak.has(current.id)}
          behind={leftBehind}
          progress={progress.get(current.id)}
          fold={fold}
          menu={menu}
          onSelect={() => onSelect(current.id)}
          onHover={onHover}
        />,
      )
    }

    if (current.comment) {
      parts.push(<Comment key={`m${current.id}`} text={current.comment} level={level} />)
    }

    for (const child of folded ? [] : branches) {
      const behind = leftBehind || isLeftBehind(current, child)
      parts.push(
        <div key={`v${child.id}`} data-weak={weak.has(child.id) ? 'true' : undefined}>
          <Line
            start={child}
            level={level + 1}
            selectedId={selectedId}
            weak={weak}
            progress={progress}
            menu={menu}
            onSelect={onSelect}
            onHover={onHover}
            onFold={onFold}
            leftBehind={behind}
          />
        </div>,
      )
    }

    node = next
  }

  return <>{parts}</>
}

/** Whether `id` is `node` or anywhere under it. Null is nowhere. */
function contains(node: CorrespondenceTreeNode, id: number | null): boolean {
  if (id === null) return false
  if (node.id === id) return true
  return node.children.some((child) => contains(child, id))
}

export function TreePane({
  tree,
  selectedId,
  onSelect,
  onHover,
  onMark,
  onComment,
  onPromote,
  onDelete,
  onFold,
  onSearch,
  onQueueTask,
  onExpand,
  onRefresh,
  onCancelTask,
  readOnly = false,
}: TreePaneProps) {
  const { i18n, t } = useLingui()
  const [menu, setMenu] = useState<TreeMenu | null>(null)
  const host = useRef<HTMLDivElement>(null)
  // One walk of the payload rather than one per node: which moves have fallen far enough
  // behind their best sibling to have stopped being part of the decision.
  const weak = useMemo(() => weakNodes(tree), [tree])
  // The same, for how many tasks are still out under each node — one post-order walk for
  // the whole tree, because every chip asks.
  const progress = useMemo(() => taskCounts(tree), [tree])

  /** Opening it selects the move, so what an entry does is done to the move on the board. */
  const openMenu = (nodeId: number, anchor: MenuAnchor) => {
    setMenu({ nodeId, anchor })
    onSelect(nodeId)
  }
  const bind = useMoveMenu(
    readOnly
      ? undefined
      : (id, anchor) => {
          // The focus goes back to the row's `⋯` and not to the row, which is no stop of its own.
          const more = anchor.trigger.querySelector<HTMLElement>('[data-tree-more]')
          openMenu(id, { ...anchor, trigger: more ?? anchor.trigger })
        },
  )
  const rowMenu: RowMenu | null = bind && {
    bind,
    openOn: menu?.nodeId ?? null,
    onButton: (id, anchor) => (menu?.nodeId === id ? setMenu(null) : openMenu(id, anchor)),
  }

  // The arrow keys walk the tree wherever the focus is. When it is on a row's `⋯` it goes along,
  // so that Enter opens the menu of the move that is selected now and not of the one left behind.
  // The start position has no row: the focus is dropped there and picked up at the next move.
  const dropped = useRef(false)
  useLayoutEffect(() => {
    const held = document.activeElement
    const onMore =
      held instanceof HTMLElement &&
      host.current?.contains(held) &&
      held.matches('[data-tree-more]')
    if (!onMore && !(dropped.current && held === document.body)) {
      dropped.current = false
      return
    }
    const more = host.current?.querySelector<HTMLElement>('[data-selected] [data-tree-more]')
    dropped.current = !more
    if (more) more.focus()
    else if (onMore) held.blur()
  }, [selectedId])

  // Keep the selected move in view inside this pane, clear of the column heads stuck over the
  // rows. Only when it changes: the tree is refetched while engines search it, and that must
  // not take a reader who scrolled away back to it.
  const loaded = tree !== null
  useLayoutEffect(() => {
    const pane = host.current
    const row = pane?.querySelector('[data-selected]')
    if (!pane || !row) return
    const outer = pane.getBoundingClientRect()
    const inner = row.getBoundingClientRect()
    const top =
      outer.top + (pane.querySelector('[data-tree-heads]')?.getBoundingClientRect().height ?? 0)
    if (inner.top < top) pane.scrollTop -= top - inner.top
    else if (inner.bottom > outer.bottom) pane.scrollTop += inner.bottom - outer.bottom
  }, [selectedId, loaded])

  if (!tree) {
    return (
      <div className="p-4 text-data text-dim">
        <Trans>This game has no tree yet.</Trans>
      </div>
    )
  }

  const menuNode = menu ? findNode(tree, menu.nodeId) : null

  return (
    <div
      ref={host}
      // A row that unmounts under the pointer (a fold, a delete) never fires its own leave.
      onMouseLeave={() => onHover?.(null)}
      className="@container relative min-h-0 flex-1 overflow-auto pb-2"
    >
      {/* Never narrower than the number columns and a readable move: in a narrow pane the
          tree scrolls sideways rather than laying the moves over the numbers. The gutter is in
          here and not on the pane, so that the `⋯` reaches the edge of the pane. */}
      <div className="min-w-[27.5rem] px-3 font-mono text-data leading-[1.5]">
        <Heading />
        <Line
          start={tree}
          level={0}
          selectedId={selectedId}
          weak={weak}
          progress={progress}
          menu={rowMenu}
          onFold={onFold}
          onSelect={onSelect}
          onHover={onHover}
          leftBehind={false}
        />
      </div>

      {menu && menuNode ? (
        <MoveMenu
          anchor={menu.anchor}
          label={t`More for this move`}
          testId="tree-menu"
          onClose={() => setMenu(null)}
        >
          {(choose) => (
            <>
              <MoveMenuItem disabled={!onSearch} onClick={choose(() => onSearch?.(menuNode))}>
                <Trans>Search with…</Trans>
              </MoveMenuItem>
              <MoveMenuItem
                disabled={!onQueueTask || menuNode.mark === 'excluded' || Boolean(menuNode.task)}
                title={
                  menuNode.mark === 'excluded'
                    ? t`An excluded move is never given engine time`
                    : menuNode.task
                      ? t`This position is already getting a quick look`
                      : t`A short look at this position, with a fixed limit, in the analysis queue`
                }
                onClick={choose(() => onQueueTask?.(menuNode))}
              >
                <Trans>Quick look…</Trans>
              </MoveMenuItem>
              <MoveMenuItem
                disabled={!onExpand || menuNode.mark === 'excluded'}
                title={
                  menuNode.mark === 'excluded'
                    ? t`An excluded move is never expanded`
                    : t`Add the best moves here as branches, with a quick look at each`
                }
                onClick={choose(() => onExpand?.(menuNode))}
              >
                <Trans>Expand…</Trans>
              </MoveMenuItem>
              <MoveMenuItem
                disabled={!onRefresh}
                title={t`Search the shallow positions from here down again`}
                onClick={choose(() => onRefresh?.(menuNode))}
              >
                <Trans>Refresh subtree…</Trans>
              </MoveMenuItem>
              {menuNode.task && menuNode.task.status === 'queued' ? (
                <MoveMenuItem
                  disabled={!onCancelTask}
                  title={t`Take it back out of the analysis queue`}
                  onClick={choose(() => onCancelTask?.(menuNode.task?.search_id as number))}
                >
                  <Trans>Cancel quick look</Trans>
                </MoveMenuItem>
              ) : null}
              <MoveMenuRule />
              {/* One line for the arrow keys too: up and down pass it, left and right walk it. */}
              <div
                role="group"
                aria-label={t`Mark`}
                className="flex items-center gap-1 px-2 py-1"
              >
                <span aria-hidden className="text-meta text-dim">
                  <Trans>Mark</Trans>
                </span>
                <div className="flex flex-1 justify-end gap-0.5">
                  {(Object.keys(MARK_GLYPHS) as CorrespondenceMark[]).map((mark) => (
                    // Toggles in a menu: ghost squares whose on state is the pressed fill, said
                    // with `aria-checked` because these are entries of a menu. The glyph keeps
                    // its mark colour, which is data, not state.
                    <Button
                      key={mark}
                      type="button"
                      role="menuitemcheckbox"
                      tabIndex={-1}
                      variant="ghost"
                      size="icon-xs"
                      aria-checked={menuNode.mark === mark}
                      // The glyph is the whole button, so the name it would have read has to be
                      // said some other way or the control has none at all.
                      aria-label={i18n._(MARK_LABELS[mark])}
                      title={i18n._(MARK_LABELS[mark])}
                      onClick={choose(() =>
                        onMark(menuNode.id, menuNode.mark === mark ? null : mark),
                      )}
                      // On stays on under the pointer, as it does on every pressed button.
                      className={cn(
                        'font-mono text-label aria-checked:bg-selected! pointer-coarse:h-8',
                        MARK_CLASS[mark],
                      )}
                    >
                      {MARK_GLYPHS[mark]}
                    </Button>
                  ))}
                </div>
              </div>
              <MoveMenuItem onClick={choose(() => onComment(menuNode))}>
                <Trans>Comment…</Trans>
              </MoveMenuItem>
              <MoveMenuItem
                disabled={menuNode.parent_id === null}
                onClick={choose(() => onPromote(menuNode.id))}
              >
                <Trans>Promote to first</Trans>
              </MoveMenuItem>
              <MoveMenuRule />
              <MoveMenuItem
                danger
                disabled={
                  menuNode.parent_id === null ||
                  menuNode.played ||
                  (menuNode.searches ?? []).some(isActive)
                }
                title={
                  menuNode.played
                    ? t`A move the game played cannot be deleted`
                    : (menuNode.searches ?? []).some(isActive)
                      ? t`An engine is still on this line`
                      : undefined
                }
                onClick={choose(() => onDelete(menuNode.id))}
              >
                <Trans>Delete subtree</Trans>
              </MoveMenuItem>
            </>
          )}
        </MoveMenu>
      ) : null}
    </div>
  )
}

/** One node out of the payload by id — the menu holds an id, not a node. */
export function findNode(
  root: CorrespondenceTreeNode,
  id: number,
): CorrespondenceTreeNode | null {
  if (root.id === id) return root
  for (const child of root.children) {
    const found = findNode(child, id)
    if (found) return found
  }
  return null
}
