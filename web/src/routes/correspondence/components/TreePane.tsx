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
 * The context menu carries the whole verb set the design names. A verb is disabled with the
 * reason in its title rather than left out — an excluded move is never given engine time,
 * and a menu that hid the item would leave the reader wondering where it went.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Pin, StickyNote } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'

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

export interface TreeMenu {
  nodeId: number
  x: number
  y: number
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
 */
const COLUMNS = 'grid-cols-[minmax(0,1fr)_7.5rem_2.5rem_3.5rem_4.5rem]'

/** The context menu's width (`w-56`), so it can be kept inside the pane. */
const MENU_WIDTH_REM = 14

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

function Row({
  node,
  level,
  selected,
  weak,
  behind,
  progress,
  fold,
  onSelect,
  onHover,
  onMenu,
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
  onSelect: () => void
  onHover?: (id: number | null) => void
  onMenu: (event: MouseEvent) => void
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

  return (
    <div
      role="button"
      tabIndex={-1}
      data-testid={`tree-node-${node.id}`}
      data-level={level}
      data-selected={selected ? 'true' : undefined}
      onClick={onSelect}
      onContextMenu={onMenu}
      onMouseEnter={() => onHover?.(node.id)}
      onMouseLeave={() => onHover?.(null)}
      className={cn(
        COLUMNS,
        'grid cursor-pointer items-baseline gap-x-2 rounded-sm py-px pr-1 whitespace-nowrap',
        // The move list's current move: the blue fill and its inset ring, and no hover of
        // its own, so it stays put under the pointer. A tree row is a move, so it is marked
        // the way a move is; every other row is the app's clickable row.
        selected ? 'bg-selected text-bright ring-1 ring-accent-teal/55 ring-inset' : ROW,
        (mark === 'excluded' || weak) && 'opacity-60',
        behind && 'opacity-55',
      )}
    >
      <span className="flex min-w-0 items-baseline gap-1" style={{ paddingLeft: indent(level) }}>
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
      <span className="text-right text-label text-body tabular-nums">
        <Evaluation node={node} />
      </span>
      <span
        className={cn('text-right text-meta tabular-nums', node.stale ? 'text-inaccuracy' : 'text-dim')}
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
      <span className="text-right text-meta text-body tabular-nums">
        {nodeCount ? formatNodes(nodeCount) : ''}
      </span>
      <span className="flex items-baseline gap-1">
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
            'inline-flex size-3.5 items-center justify-center rounded-sm border text-meta leading-none',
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
  onSelect,
  onHover,
  onMenu,
  onFold,
  leftBehind,
}: {
  start: CorrespondenceTreeNode
  /** How deep in variations this line sits; the spine is 0. */
  level: number
  selectedId: number | null
  weak: Set<number>
  progress: Map<number, TaskProgress>
  onSelect: (id: number) => void
  onHover?: (id: number | null) => void
  onMenu: (node: CorrespondenceTreeNode, event: MouseEvent) => void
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
          onSelect={() => onSelect(current.id)}
          onHover={onHover}
          onMenu={(event) => onMenu(current, event)}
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
            onSelect={onSelect}
            onHover={onHover}
            onMenu={onMenu}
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

function MenuItem({
  children,
  onClick,
  disabled,
  title,
  danger,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  title?: string
  danger?: boolean
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      title={title}
      onClick={onClick}
      // A menu item lifts to `raised` under the pointer like every row; blue is a choice,
      // never a hover. A disabled one keeps the pointer so its title can say why.
      className={cn(
        'w-full rounded-sm px-2 py-1 text-left text-data transition-colors focus-visible:outline-offset-[-0.125rem]',
        disabled ? 'cursor-not-allowed text-faint-2' : 'text-body hover:bg-raised hover:text-ink',
        danger && !disabled && 'text-blunder hover:text-blunder',
      )}
    >
      {children}
    </button>
  )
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

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    document.addEventListener('click', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', close)
    }
  }, [menu])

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
      className="relative min-h-0 flex-1 overflow-auto px-3 pb-2"
    >
      {/* Never narrower than the number columns and a readable move: in a narrow pane the
          tree scrolls sideways rather than laying the moves over the numbers. */}
      <div className="min-w-[26rem] font-mono text-data leading-[1.5]">
        <Heading />
        <Line
          start={tree}
          level={0}
          selectedId={selectedId}
          weak={weak}
          progress={progress}
          onFold={onFold}
          onSelect={onSelect}
          onHover={onHover}
          onMenu={(node, event) => {
            if (readOnly) return
            event.preventDefault()
            const pane = host.current
            const box = pane?.getBoundingClientRect()
            // Kept inside the pane: a right-click near its right edge would otherwise open
            // the menu half under the engine column, where the pane clips it.
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
            const scrollLeft = pane?.scrollLeft ?? 0
            const right = scrollLeft + (pane?.clientWidth || Infinity) - MENU_WIDTH_REM * rem - 4
            setMenu({
              nodeId: node.id,
              x: Math.max(scrollLeft, Math.min(event.clientX - (box?.left ?? 0) + scrollLeft, right)),
              y: event.clientY - (box?.top ?? 0) + (pane?.scrollTop ?? 0),
            })
            onSelect(node.id)
          }}
          leftBehind={false}
        />
      </div>

      {menu && menuNode ? (
        <div
          role="menu"
          data-testid="tree-menu"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
          className="bb-pop-in absolute z-30 w-56 rounded-md border border-edge-strong bg-panel p-1 shadow-[0_0.375rem_1.125rem_var(--bb-shadow)]"
        >
          <MenuItem
            disabled={!onSearch}
            onClick={() => {
              onSearch?.(menuNode)
              setMenu(null)
            }}
          >
            <Trans>Search with…</Trans>
          </MenuItem>
          <MenuItem
            disabled={!onQueueTask || menuNode.mark === 'excluded' || Boolean(menuNode.task)}
            title={
              menuNode.mark === 'excluded'
                ? t`An excluded move is never given engine time`
                : menuNode.task
                  ? t`This position is already getting a quick look`
                  : t`A short look at this position, with a fixed limit, in the analysis queue`
            }
            onClick={() => {
              onQueueTask?.(menuNode)
              setMenu(null)
            }}
          >
            <Trans>Quick look…</Trans>
          </MenuItem>
          <MenuItem
            disabled={!onExpand || menuNode.mark === 'excluded'}
            title={
              menuNode.mark === 'excluded'
                ? t`An excluded move is never expanded`
                : t`Add the best moves here as branches, with a quick look at each`
            }
            onClick={() => {
              onExpand?.(menuNode)
              setMenu(null)
            }}
          >
            <Trans>Expand…</Trans>
          </MenuItem>
          <MenuItem
            disabled={!onRefresh}
            title={t`Search the shallow positions from here down again`}
            onClick={() => {
              onRefresh?.(menuNode)
              setMenu(null)
            }}
          >
            <Trans>Refresh subtree…</Trans>
          </MenuItem>
          {menuNode.task && menuNode.task.status === 'queued' ? (
            <MenuItem
              disabled={!onCancelTask}
              title={t`Take it back out of the analysis queue`}
              onClick={() => {
                onCancelTask?.(menuNode.task?.search_id as number)
                setMenu(null)
              }}
            >
              <Trans>Cancel quick look</Trans>
            </MenuItem>
          ) : null}
          <hr className="my-1 border-0 border-t border-line" />
          <div className="flex items-center gap-1 px-2 py-1">
            <span className="text-meta text-dim">
              <Trans>Mark</Trans>
            </span>
            <div className="flex flex-1 justify-end gap-0.5">
              {(Object.keys(MARK_GLYPHS) as CorrespondenceMark[]).map((mark) => (
                // Toggles in a menu: ghost squares whose on state is the pressed fill. The
                // glyph keeps its mark colour, which is data, not state.
                <Button
                  key={mark}
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-pressed={menuNode.mark === mark}
                  // The glyph is the whole button, so the name it would have read has to be
                  // said some other way or the control has none at all.
                  aria-label={i18n._(MARK_LABELS[mark])}
                  title={i18n._(MARK_LABELS[mark])}
                  onClick={() => {
                    onMark(menuNode.id, menuNode.mark === mark ? null : mark)
                    setMenu(null)
                  }}
                  className={cn('font-mono text-label', MARK_CLASS[mark])}
                >
                  {MARK_GLYPHS[mark]}
                </Button>
              ))}
            </div>
          </div>
          <MenuItem
            onClick={() => {
              onComment(menuNode)
              setMenu(null)
            }}
          >
            <Trans>Comment…</Trans>
          </MenuItem>
          <MenuItem
            disabled={menuNode.parent_id === null}
            onClick={() => {
              onPromote(menuNode.id)
              setMenu(null)
            }}
          >
            <Trans>Promote to first</Trans>
          </MenuItem>
          <hr className="my-1 border-0 border-t border-line" />
          <MenuItem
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
            onClick={() => {
              onDelete(menuNode.id)
              setMenu(null)
            }}
          >
            <Trans>Delete subtree</Trans>
          </MenuItem>
        </div>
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
