import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Copy, Pin, PinOff, X } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'

import { useMoveMenu, type MenuAnchor } from '@/components/move-menu/useMoveMenu'
import { SymbolMarks } from '@/components/notes/SymbolMarks'
import { Segmented } from '@/components/ui/segmented'
import type { MoveRow } from '@/lib/api/types'
import { GLYPHS, glyphFor } from '@/lib/chess/classification'
import { formatScore, type Score } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { glyphOfSign, moveMarkOf, sortSymbols } from '@/lib/chess/noteSymbols'
import { copyPending, copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'

import {
  formatRemaining,
  moveNumberOf,
  sharedMoves,
  whiteScoreAfter,
  type MovePair,
} from '../gameModel'
import type { MoveFigure } from '../moveFigure'
import { usePlyNumbering, usePlyOffset } from '../plyNumbering'
import { isPrefix } from '../sessionVariations'
import { PANE_TOOL, STRIP_FACTS, STRIP_RULE, TAB_ROW } from './paneTabs'
import { VariationMenu, type Removal } from './VariationMenu'

/**
 * What the engine would have played for the move the board is on, where that move was a
 * mistake: the answer to the question it raises, one click away.
 *
 * It is only a line, with its evaluation. There was a sentence over it once, "21. Nh2?? Best was
 * Kg1. −0.25 → −5.35 (−35.5% win)", and all of it is said elsewhere: the mark beside the move
 * says that it was a mistake, the line opens with the move that was better, and the evaluation
 * after the move is under the board, on the bar and in the graph. The change in evaluation alone
 * was tried in a row of its own and was one place too many (the owner, 2026-12-27).
 */
export interface BetterLine {
  /** The game's move it is better than. */
  ply: number
  sans: string[]
  moves: string[]
  score: Score | null
}

/**
 * One line in the table, drawn inline under the move it is an alternative to.
 *
 * Every line the session has walked is here, in the order they were walked, and the one the
 * board is standing in is among them rather than pulled out in front of them: `cursor` says
 * how far into it the board is, and null says the board is not in this line at all — a line
 * to look at, and to click back into.
 */
export interface MoveListVariation {
  /**
   * The kept entry (`../sessionVariations`) this row stands for, or null for a line the
   * store has not been handed yet. It is what a click on a line the board has left names.
   */
  id: number | null
  /**
   * The pinned line (`POST /lines`) this row stands for, where the server holds it. Null
   * for a line that only this session knows about.
   */
  lineId?: number | null
  /**
   * The number of game plies the line branches from. Its first move is ply `base`, and so is
   * the game's move it stands in for, which is the one it is drawn under.
   */
  base: number
  /** The line in SAN, whole, however far into it the board currently is. */
  sans: string[]
  /**
   * The same line in UCI. Nothing the table draws comes from it — it rides along so that the
   * pin affordance and the menu can name the line without the page having to look it up again
   * by shape, and an open menu can find its line again (`MoveList`).
   */
  moves?: readonly string[]
  /**
   * How many of its moves are on the board — `0` is the position it branched from — or null
   * where the board is somewhere else entirely.
   */
  cursor: number | null
  /**
   * How many of `sans` are actually pinned. `0` is "not pinned at all"; a number short of
   * `sans.length` is "pinned, and since walked further", which the pin affordance offers to
   * extend rather than to undo.
   */
  pinnedThrough?: number
  /** Indices into `sans` that carry a note, drawn as a mark on that move. */
  noted?: readonly number[]
  /** What those notes say, by the same index — the mark's tooltip. A pinned line's only. */
  noteTexts?: ReadonlyMap<number, readonly string[]>
  /** The owner's signs on its moves (`lib/chess/noteSymbols`), by the same index. */
  symbols?: ReadonlyMap<number, readonly string[]>
}

/** What the menu on a variation's moves can do to the line (`VariationMenu`). */
export interface VariationEdits {
  /** Pin its first `length` moves. */
  onPin: (variation: MoveListVariation, length: number) => void
  /** Take away what comes after its first `length` moves: `0` is the whole line. */
  onRemove: (variation: MoveListVariation, length: number) => void
}

export interface MoveListProps {
  pairs: MovePair[]
  /** The ply last played; `-1` for the starting position. */
  cursor: number
  /** Move number through which the opening is folded away, or null. */
  collapsedThrough: number | null
  better: BetterLine | null
  plyCount: number
  /** The game as PGN, for the title strip's export affordance. */
  pgn?: PgnSource
  /**
   * Every line of this game, drawn inline under the moves they replace, oldest first — the one
   * the board is standing in included, in the place its age gives it.
   */
  variations?: readonly MoveListVariation[]
  /** Put the board after the `index`-th move of the line it is standing in (0-based). */
  onSelectVariationMove?: (index: number) => void
  /** Walk back into kept line `id`, standing after its `index`-th move (0-based). */
  onSelectKeptMove?: (id: number, index: number) => void
  /** The same, for a line only the server holds — one this session has never walked. */
  onSelectLineMove?: (lineId: number, index: number) => void
  /** Pin a variation, or extend a pin the walk has grown past. Hidden without it. */
  onPinVariation?: (variation: MoveListVariation) => void
  /** Unpin a variation the server holds. */
  onUnpinVariation?: (lineId: number) => void
  /**
   * The menu on the moves of these lines. Without it there is none, and a right-click is the
   * browser's. Never on `better`, which is the engine's line and not the reader's to edit.
   */
  variationEdits?: VariationEdits
  /** Walk into the `better` line, standing after its `index`-th move (0-based). */
  onSelectBetterMove?: (index: number) => void
  onSelectPly: (ply: number) => void
  /**
   * Mainline move indices that carry a note, each with its text (`notesModel.notedMoveIndices`):
   * the move is marked, and pointing at it reads the note. A note without words is an empty
   * string here, and draws no mark: its signs, if it has any, are in `moveSymbols`.
   */
  notedMoves?: ReadonlyMap<number, readonly string[]>
  /** The owner's signs on the game's own moves (`lib/chess/noteSymbols`), by move index. */
  moveSymbols?: ReadonlyMap<number, readonly string[]>
  /**
   * A line under the last row, where the table stops short of the game: retrying a mistake
   * cuts it off at the question, and a list that simply ends there reads as the end of the
   * game. It also stands in for the "no moves" sentence, which would be untrue.
   */
  footer?: ReactNode
  /** What stands beside each move (`../moveFigure`): its clock, or the evaluation after it. */
  figure?: MoveFigure
  /** Switch between the two, in the title strip. Left out where there is no evaluation to show. */
  onFigureChange?: (figure: MoveFigure) => void
  /**
   * Draw the title strip. False where the caller draws a strip of its own — the phone does,
   * and since the PGN affordance lives in this one, it has to place `PgnButton` itself.
   */
  showTitleStrip?: boolean
  className?: string
}

/**
 * The paired move table: a shaded number gutter and two cells per row, each holding a move,
 * its glyph and the clock it was played on (`MoveCell` says why the clock moved into the
 * cell), and the opening folded behind a "moves 1–18 collapsed" rule.
 *
 * The layout is #45's: five spacings were set side by side on a real game in
 * `docs/design/prototypes/move-list-layouts.html` and the owner chose this one (B, the
 * ledger, 2026-10-06). It is Lichess's shape on purpose — the gutter numbers the rows the way
 * every analysis board does, the cells are the targets — and capped at 22rem so a wide pane
 * leaves its spare width after the row instead of inside it. The pair under the cursor is
 * marked by its number in accent rather than by a tinted row (`ROW_CURSOR` was made for
 * this list and went with that row): the current move's selected cell is already in that
 * row, and the tint was a second highlight for the same fact.
 *
 * A line is drawn under the move it replaces, as in a book, a PGN file and on Lichess: what
 * else could have been played for 21.Nh2 stands under 21.Nh2. It hung one move higher first,
 * under the move that led to the position it starts from, and read as being about that one
 * (the owner, 2026-12-27). Where the move is White's its row is split, so that nothing stands
 * between a line and its move, and Black's answer goes on in a row of its own below.
 *
 * Only a pinned line is always there. One that was merely walked shows while the board is on the
 * move it replaces or on the position it starts from, and so does the engine's better line for a
 * mistake, on its move: lines under every move they were ever walked from, or under all the
 * mistakes at once as on Lichess, split the table so often that the game was hard to follow (the
 * owner's choice among four mockups, 2026-12-27).
 *
 * A clicked engine line or Maia rollout is drawn that way too, walkable move by move, and stays listed there for the rest of the
 * session once the board has left it — a shade quieter, with nothing lit — so the table
 * remembers the reading rather than only the last detour. `variations` holds them all in
 * one order, oldest first: a line keeps its place when the board walks back into it, and
 * only the styling and the lit move move.
 *
 * A clock column follows each move where the game was played with one — the clock as it
 * read when the move was played, the way Lichess and chess.com print it — quiet and mono,
 * and turning `--bb-mistake` under twenty seconds: in a 3+2 blitz game time trouble is
 * what explains the late blunders, and putting the two in the same row lets that
 * correlation be read straight off the table instead of captioned under it.
 *
 * The strip's `Time | Eval` switch puts the evaluation after each move in the clock's place, for
 * following how a game went without looking from the table to the graph. In its place and not
 * beside it: the cell has room for one number (the owner, 2026-12-27).
 *
 * The pane wears a title strip, not tabs. The design's row was `Moves / Variations / Book`;
 * variations are drawn inline here and Book has a pane of its own. A `Flagged` tab filled
 * the slot for a while and was removed (#45): it said nothing the glyph badges, the eval
 * graph's marks and ↑/↓ do not already say, and a filtered copy of the list is a second
 * place to look for the same moves.
 */
export function MoveList({
  pairs,
  cursor,
  collapsedThrough,
  better,
  plyCount,
  pgn,
  variations,
  onSelectVariationMove,
  onSelectKeptMove,
  onSelectLineMove,
  onPinVariation,
  onUnpinVariation,
  variationEdits,
  onSelectBetterMove,
  onSelectPly,
  notedMoves,
  moveSymbols,
  footer,
  figure = 'clock',
  onFigureChange,
  showTitleStrip = true,
  className,
}: MoveListProps) {
  const { t } = useLingui()
  const [expanded, setExpanded] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const activeRow = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLDivElement>(null)
  /** Whether the list keeps the current move in view: until the reader scrolls it out of view. */
  const follows = useRef(true)

  const offset = usePlyOffset()
  const cursorMove = cursor < 0 ? 0 : moveNumberOf(cursor, offset)
  // Stepping into the folded part of the game opens it rather than stranding the cursor.
  const cursorInFold =
    collapsedThrough !== null && cursor >= 0 && cursorMove <= collapsedThrough
  const folded = collapsedThrough !== null && !expanded && !cursorInFold
  const rows = pairs.filter((pair) => !folded || pair.moveNumber > collapsedThrough!)

  // Built off every pair, not the shown ones: a reading belongs to the move two plies after
  // the one that produced it, and the fold may well have taken that earlier move off screen.
  const clocks = useMemo(() => clocksAtMove(pairs), [pairs])

  const sans = useMemo(
    () => new Map(pairs.flatMap((pair) => [pair.white, pair.black]).map((m) => [m?.ply, m?.san])),
    [pairs],
  )
  const lines = (variations ?? []).map((entry) => {
    const shared = sharedMoves((ply) => sans.get(ply), entry.base, entry.sans)
    return { entry, shared, replaces: entry.base + shared }
  })

  /**
   * The move a menu is open on, and the removal being pointed at in it.
   *
   * Held here and not in the line's own row, and against the line's moves rather than its ids:
   * a note saved by the very click that opens the menu pins the line, and the row it was opened
   * on is then drawn anew under another id.
   */
  const [menu, setMenu] = useState<{
    base: number
    moves: readonly string[]
    index: number
    anchor: MenuAnchor
  } | null>(null)
  const [removal, setRemoval] = useState<Removal | null>(null)
  const closeMenu = () => {
    setMenu(null)
    setRemoval(null)
  }
  const menuOn =
    menu && variationEdits
      ? (lines.find(({ entry }) => {
          const { base, moves = [] } = entry
          return (
            base === menu.base &&
            moves.length > menu.index &&
            (isPrefix(moves, menu.moves) || isPrefix(menu.moves, moves))
          )
        })?.entry ?? null)
      : null
  // Its line has gone from under it, or may not be edited any more. Forgotten rather than only
  // not drawn, or it would be back with the line.
  if (menu && !menuOn) closeMenu()

  // The line the board is standing in, if any, and whether the board has left the game in it.
  // Then no move of the game is the current one: the lit move is in the line, and the game's
  // move before it, a row further up, must not be lit beside it.
  const walked = lines.find(({ entry }) => entry.cursor !== null)
  const walkedTo = walked?.entry.cursor ?? 0
  const inLine = walked !== undefined && walkedTo > walked.shared
  const lit = inLine ? null : walked ? walked.entry.base + walkedTo - 1 : cursor
  const current = inLine ? walked.replaces : lit

  // What stands under each move: what was better first, then the other lines in the order they
  // were handed over, which is the order they were walked. A line's place is its age and nothing
  // else: walking back into one lights it and hands it the cursor where it stands, rather than
  // lifting it to the front of its stack.
  const shown = new Set(rows.flatMap((pair) => [pair.white?.ply, pair.black?.ply]))
  const under = new Map<number, React.ReactNode[]>()
  // A line whose move is folded away has nothing on screen to hang under, so it goes to the top
  // of the list rather than disappearing with it.
  const orphans: React.ReactNode[] = []
  const isBetter = ({ entry, shared, replaces }: (typeof lines)[number]) =>
    better !== null &&
    replaces === better.ply &&
    better.sans.every((san, at) => entry.sans[shared + at] === san)
  // Walked into or pinned, the better line is one of the game's lines and is drawn as that one.
  // So is one that was cut short: beside it the engine's would put the removed moves back.
  const isBetterCut = ({ entry, shared, replaces }: (typeof lines)[number]) =>
    better !== null &&
    replaces === better.ply &&
    entry.sans.slice(shared).every((san, at) => better.sans[at] === san)
  const known = lines.find(isBetter) ?? lines.find(isBetterCut)
  if (better && !known && shown.has(better.ply)) {
    under.set(better.ply, [
      <Variation
        key="better"
        testId="better-line"
        variation={{
          id: null,
          base: better.ply,
          sans: better.sans,
          moves: better.moves,
          cursor: null,
        }}
        score={better.score}
        quiet
        onSelectMove={onSelectBetterMove}
        onPin={onPinVariation}
      />,
    ])
  }
  for (const item of known ? [known, ...lines.filter((other) => other !== known)] : lines) {
    const { entry, shared, replaces } = item
    const id = entry.id
    const lineId = entry.lineId ?? null
    const walking = entry.cursor !== null
    if (lineId === null && !walking && replaces !== current && replaces - 1 !== lit) continue
    const node = (
      <Variation
        key={id !== null ? `kept-${id}` : lineId !== null ? `line-${lineId}` : 'active'}
        ref={walking && inLine ? activeRow : undefined}
        variation={entry}
        from={shared}
        score={item === known ? better?.score : null}
        quiet={!walking}
        onSelectMove={
          walking
            ? onSelectVariationMove
            : onSelectKeptMove && id !== null
              ? (index) => onSelectKeptMove(id, index)
              : onSelectLineMove && lineId !== null
                ? (index) => onSelectLineMove(lineId, index)
                : undefined
        }
        onPin={onPinVariation}
        onUnpin={onUnpinVariation}
        onMenu={
          variationEdits && entry.moves
            ? (index, anchor) => {
                setRemoval(null)
                setMenu({ base: entry.base, moves: entry.moves ?? [], index, anchor })
              }
            : undefined
        }
        menuAt={menu && entry === menuOn ? menu.index : null}
        goingFrom={
          menu && removal && entry === menuOn ? (removal === 'line' ? 0 : menu.index + 1) : null
        }
      />
    )
    // Past the last move there is nothing to replace: the line goes on from it, and stands
    // under it.
    const anchor = shown.has(replaces) ? replaces : replaces - 1
    if (!shown.has(anchor)) orphans.push(node)
    else under.set(anchor, [...(under.get(anchor) ?? []), node])
  }

  // The moves a line shares with the game are drawn on the game's own, and so is what the reader
  // put on them there.
  const onShared = <T,>(of: (entry: MoveListVariation) => ReadonlyMap<number, readonly T[]> | undefined, ply: number) =>
    lines.flatMap(({ entry, shared }) =>
      ply >= entry.base && ply < entry.base + shared ? (of(entry)?.get(ply - entry.base) ?? []) : [],
    )
  const notesOn = (ply: number) => {
    const more = onShared((entry) => entry.noteTexts, ply)
    return more.length > 0 ? [...(notedMoves?.get(ply) ?? []), ...more] : notedMoves?.get(ply)
  }
  const symbolsOn = (ply: number) => {
    const more = onShared((entry) => entry.symbols, ply)
    return more.length > 0
      ? [...new Set([...(moveSymbols?.get(ply) ?? []), ...more])]
      : moveSymbols?.get(ply)
  }

  // Keep the cursor's row in view *inside this box*. `scrollIntoView` would do it by
  // scrolling every scrollable ancestor as well — on this page that means the studio's own
  // columns and the window, so stepping through a game dragged the whole screen about.
  // The scroller is the row's offset parent (it is `relative`), so the arithmetic is local.
  useEffect(() => {
    follows.current = true
    if (scroller.current && activeRow.current) reveal(scroller.current, activeRow.current)
    // Walking a variation moves nothing in the table, but the line itself has to stay in view
    // while it does.
  }, [cursor, walkedTo, walked?.entry.sans.length])

  // The row also moves with the cursor standing still: the pinned lines load after the game and
  // push it down, and the box gets shorter when the engine is shown again or the note box opens.
  // It is kept in view then too, unless the reader has scrolled away from it.
  useEffect(() => {
    const box = scroller.current
    const content = table.current
    if (!box || !content) return
    let boxHeight = box.clientHeight
    let contentHeight = content.offsetHeight
    const observer = new ResizeObserver(() => {
      boxHeight = box.clientHeight
      contentHeight = content.offsetHeight
      if (follows.current && activeRow.current) reveal(box, activeRow.current)
    })
    const onScroll = () => {
      // The browser scrolls too, to fit a layout that has just changed. That says nothing about
      // the reader, and the observer has yet to answer the change.
      if (box.clientHeight !== boxHeight || content.offsetHeight !== contentHeight) return
      if (activeRow.current) follows.current = inView(box, activeRow.current)
    }
    observer.observe(box)
    observer.observe(content)
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', onScroll)
    }
  }, [])

  return (
    <div data-testid="move-list" className={cn('flex min-h-0 flex-col', className)}>
      {showTitleStrip ? (
      // `@container` on top of the shared strip: the ply count below hides by this row's own
      // width, which only a container query can read.
      <div className={cn(TAB_ROW, '@container')}>
        {/* A plain title where a tab would stand, in a tab's own type and inset so the strip
            lines up with the tabbed strips around it — not a tablist of one, which would
            announce a choice there is none of. */}
        <h2 className="flex items-center px-3 text-data font-medium text-ink">
          <Trans>Moves</Trans>
        </h2>
        <div className="flex-1" />
        {/*
          The strip's order is title │ facts │ tools. `flex-none`, so whatever else this row
          has to give up, the PGN tool is never the thing that gets clipped off the right edge.

          The ply total goes below `md`: of everything here it is the one thing said
          elsewhere — the phone's own header carries `ply 34/91`. The phone layout switches
          this whole strip off (`showTitleStrip`) and draws its own strip, so this only bites a
          narrow desktop window; it is kept because that window is real and a clipped PGN
          button is not worth the two words.
        */}
        <div className="flex flex-none items-center gap-2 whitespace-nowrap">
          {/* And on a desktop whose track is at its 15.625rem floor, by the row's own width:
              German's "Halbzüge" is longer than the word this was fitted to. With the switch
              in the strip the room is gone sooner, and the total is what gives way to it. */}
          <span
            className={cn(
              STRIP_FACTS,
              'font-mono max-md:hidden',
              onFigureChange ? '@max-[20rem]:hidden' : '@max-[16.5rem]:hidden',
            )}
          >
            <Trans>{plyCount} plies</Trans>
          </span>
          {onFigureChange ? (
            <Segmented
              size="xs"
              label={t`What to show beside each move`}
              value={figure}
              onChange={onFigureChange}
              options={[
                {
                  value: 'clock',
                  label: <Trans context="switch in the move list, very little room">Time</Trans>,
                  title: t`The clock after each move`,
                },
                {
                  value: 'eval',
                  label: <Trans context="switch in the move list, very little room">Eval</Trans>,
                  title: t`The evaluation after each move`,
                },
              ]}
            />
          ) : null}
          {pgn ? <span aria-hidden className={STRIP_RULE} /> : null}
          <PgnButton pgn={pgn} />
        </div>
      </div>
      ) : null}

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto py-0.5">
        {folded ? (
          <button
            type="button"
            onClick={() => {
              // Opened to read the opening, so the list stays there.
              follows.current = false
              setExpanded(true)
            }}
            className="flex w-full items-center gap-2 px-3 pb-1 pt-2.5 text-left"
          >
            <div className="h-px flex-1 bg-hairline" />
            <span className="text-label text-dim hover:text-soft">
              <Trans>moves 1–{collapsedThrough} collapsed</Trans>
            </span>
            <div className="h-px flex-1 bg-hairline" />
          </button>
        ) : null}

        {rows.length === 0 && !footer ? (
          <p className="px-3 py-6 text-center text-data text-dim">
            <Trans>No moves — this game has an empty move list.</Trans>
          </p>
        ) : null}

        <div ref={table} className="flex flex-col font-mono text-lead">
          {orphans.length > 0 ? <Lines>{orphans}</Lines> : null}
          {rows.map((pair) => {
            const cell = (move: MoveRow | undefined, black = false) => (
              <MoveCell
                move={move}
                cursor={lit}
                figure={
                  figure === 'eval' ? (
                    <EvalCell score={whiteScoreAfter(move)} />
                  ) : clocks ? (
                    <ClockCell seconds={clocks.get(move?.ply ?? -1)} />
                  ) : null
                }
                note={move ? notesOn(move.ply) : undefined}
                symbols={move ? symbolsOn(move.ply) : undefined}
                onSelectPly={onSelectPly}
                black={black}
              />
            )
            const row = (moves: (MoveRow | undefined)[], cells: ReactNode) => {
              const active = moves.some((move) => move !== undefined && move.ply === lit)
              return (
                <div ref={active ? activeRow : undefined}>
                  {/* A number gutter and two cells, capped at 22rem so a wide pane leaves its
                      spare width after the row rather than between a move and its clock. */}
                  <div className="grid h-6 max-w-[22rem] grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)]">
                    {/* The pair under the cursor says so in its number, accent and bold: the
                        cell already carries the one selected fill, and a tinted row under it
                        was a second highlight for the same fact. */}
                    <span
                      className={cn(
                        'flex h-full items-center justify-end bg-panel pr-1.5 text-data tabular',
                        active ? 'font-semibold text-accent-teal' : 'text-dim-2',
                      )}
                    >
                      {pair.moveNumber}
                    </span>
                    {cells}
                  </div>
                  {moves.map((move) =>
                    move && under.has(move.ply) ? (
                      <Lines key={move.ply}>{under.get(move.ply)}</Lines>
                    ) : null,
                  )}
                </div>
              )
            }
            const split = pair.white && pair.black && under.has(pair.white.ply)
            return (
              <Fragment key={pair.moveNumber}>
                {split ? (
                  <>
                    {row([pair.white], <>{cell(pair.white)}<Elsewhere black /></>)}
                    {row([pair.black], <><Elsewhere />{cell(pair.black, true)}</>)}
                  </>
                ) : (
                  row([pair.white, pair.black], <>{cell(pair.white)}{cell(pair.black, true)}</>)
                )}
              </Fragment>
            )
          })}
        </div>
        {footer ? <p className="px-3 py-2 text-label text-dim">{footer}</p> : null}
      </div>
      {menu && menuOn && variationEdits ? (
        <VariationMenu
          anchor={menu.anchor}
          pinned={(menuOn.pinnedThrough ?? 0) > menu.index}
          last={menu.index === menuOn.sans.length - 1}
          onPin={() => variationEdits.onPin(menuOn, menu.index + 1)}
          onRemove={(what) => variationEdits.onRemove(menuOn, what === 'line' ? 0 : menu.index + 1)}
          onPreview={setRemoval}
          onClose={closeMenu}
        />
      ) : null}
    </div>
  )
}

/**
 * Scroll the list as little as brings a row into view with the lines under it. Where the two do
 * not fit, the move stays at the top and the lines are cut off.
 */
function reveal(box: HTMLElement, row: HTMLElement) {
  const top = row.offsetTop
  const bottom = top + row.offsetHeight
  if (top < box.scrollTop) box.scrollTop = top
  else if (bottom > box.scrollTop + box.clientHeight)
    box.scrollTop = Math.min(top, bottom - box.clientHeight)
}

/**
 * Whether the reader can still see a row's move, its first line, by at least half. The lines
 * under it do not count: scrolled on to those, the move has been left. In a box lower than one
 * line, half the box is enough.
 */
function inView(box: HTMLElement, row: HTMLElement): boolean {
  const half = ((row.firstElementChild as HTMLElement | null) ?? row).offsetHeight / 2
  const from = row.offsetTop - box.scrollTop
  return from + half > 0 && from + Math.min(half, box.clientHeight / 2) < box.clientHeight
}

/**
 * What the clock read when each move was played, keyed by ply — or null where this game
 * was played without one.
 *
 * The payload's `MoveRow.clock` is the source's own reading after that ply, the `%clk`
 * Lichess and chess.com print beside the move, and it is shown as it is. It used to be
 * shifted two plies — what the mover had when they sat down to choose the move — which
 * answered a better question and matched nothing anyone had seen: a reader who knew the
 * game from Lichess read 10:00 here where they remembered 9:48, and the move-time plot's
 * 26-second bar beside a 10:00 looked like an error. `backend/services/stats.py`'s
 * `_remaining_clock` reads the same ply, so a `0:19` in this table and a `<20s` blunder
 * on the Stats page are still the same number.
 *
 * Null for a game with no readings at all: an empty column of dashes down the table would
 * cost the two move cells their width and say nothing.
 */
function clocksAtMove(pairs: MovePair[]): Map<number, number> | null {
  const at = new Map<number, number>()
  for (const pair of pairs) {
    for (const move of [pair.white, pair.black]) {
      if (move?.clock === null || move?.clock === undefined) continue
      at.set(move.ply, move.clock)
    }
  }
  return at.size > 0 ? at : null
}

/** How many of a move's signs the table draws; `SymbolMarks` counts the rest. */
const MAX_SIGNS = 3

/** The words of a move's notes, for its tooltip, or null where no note on it has any. */
function writtenIn(notes: readonly string[] | undefined): string | null {
  return notes?.filter((text) => text.trim() !== '').join('\n\n') || null
}

/** Under twenty seconds is time trouble — the band the late blunders fall in. */
const TIME_TROUBLE = 20

/**
 * One clock reading, at the right edge of the move's own cell and two sizes smaller than
 * the move, because it is context and not the thing being read. Context, but still data:
 * `dim-2`, the quietest step that clears AA, rather than `faint`, which is kept for marks
 * nobody has to read.
 *
 * `--bb-mistake` under twenty seconds, so a run of orange down the last ten rows sits
 * beside the run of `??` glyphs that shares a cause.
 */
function ClockCell({ seconds }: { seconds: number | undefined }) {
  const low = seconds !== undefined && seconds >= 0 && seconds < TIME_TROUBLE
  return (
    <span
      data-testid="move-clock"
      className={cn(
        'ml-auto flex-none pl-1.5 text-meta tabular',
        low ? 'text-mistake' : 'text-dim-2',
      )}
    >
      {formatRemaining(seconds)}
    </span>
  )
}

/**
 * The evaluation after a move, in the clock's place and as quiet as it. From White's side, like
 * every score on the screen, and with no colour of its own: the move and its mark say already
 * whether it was a mistake. Empty where the position has none, as a missing clock is.
 */
function EvalCell({ score }: { score: Score | null }) {
  return (
    <span
      data-testid="move-eval"
      className="ml-auto flex-none pl-1.5 text-meta text-dim-2 tabular"
    >
      {formatScore(score, { empty: '' })}
    </span>
  )
}

/**
 * Design 1a's `PGN`, pinned to the right of the title strip. It copies rather than downloads:
 * the thing anyone wants a game's PGN for — pasting it into an analysis board, handing it
 * to your assistant over MCP — starts with it on the clipboard.
 *
 * The one PGN button on the screen, named so a key can press it.
 *
 * `c` copies the game, and it does it by pressing this rather than by copying the text a
 * second time somewhere else: the button owns the clipboard call *and* the copied/failed
 * flash that says it worked, and a second path would be a second answer to "did that
 * work". Exactly one of these is mounted at any width — the title strip's, or the phone
 * header's.
 */
export const PGN_BUTTON_ID = 'game-pgn-copy'

/**
 * What the button copies: the text, or where to get it. A game in the library is asked for from
 * the server when the button is pressed, since only that knows the notes as they are then.
 */
export type PgnSource = string | (() => Promise<string>)

/**
 * Copy the whole game as PGN. Exported because the title strip it normally sits in is switched
 * off below `md` (`showTitleStrip`), and the phone layout has to put it somewhere of its own.
 */
export function PgnButton({ pgn }: { pgn?: PgnSource }) {
  const { t } = useLingui()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  /** Why the PGN could not be had, where it was that and not the clipboard. */
  const [refusal, setRefusal] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  if (!pgn) return null

  async function copy() {
    if (timer.current !== null) clearTimeout(timer.current)
    setRefusal(null)
    try {
      const copied = typeof pgn === 'string' ? await copyText(pgn) : await copyPending(pgn!())
      setState(copied ? 'copied' : 'failed')
    } catch (error) {
      // The server did not hand it over. Not the bare moves instead: a copy without the notes
      // that looks like one with them is found out only where it was pasted.
      setRefusal(error instanceof Error ? error.message : String(error))
      setState('failed')
    }
    timer.current = setTimeout(() => setState('idle'), 1_600)
  }

  // The name stays "Copy PGN" whatever the flash says, so the key's target is findable;
  // the flash is the glyph, the title and a polite announcement.
  const said =
    state === 'copied'
      ? t`PGN copied`
      : state === 'failed'
        ? refusal !== null
          ? t`PGN not copied: ${refusal}`
          : t`No clipboard to copy to`
        : null
  const Glyph = state === 'copied' ? Check : state === 'failed' ? X : Copy
  return (
    <>
      <button
        type="button"
        id={PGN_BUTTON_ID}
        onClick={() => void copy()}
        aria-label={t`Copy PGN`}
        aria-keyshortcuts="c"
        title={said ?? t`Copy PGN (C)`}
        // An icon tool in the strip's tools slot (`PANE_TOOL`), like the focus and compare
        // tools beside it. It had been the ghost word "PGN", a text button without a face,
        // which the grammar does not allow; a labelled face squeezed the ply count off a
        // narrow strip. The copy glyph turns into a check (or a cross) for the flash.
        className={cn(
          PANE_TOOL,
          state === 'copied' && 'text-good',
          state === 'failed' && 'text-blunder',
        )}
      >
        <Glyph aria-hidden className="size-3.5" />
      </button>
      <span role="status" className="sr-only">
        {said}
      </span>
    </>
  )
}

/**
 * One half of a row: the move, its glyph, its note mark and the clock it was played on, as
 * one cell and one button (#45, layout B of `docs/design/prototypes/move-list-layouts.html`).
 *
 * The clock is *inside* the cell, at its right edge, and Black's cell opens with a hairline.
 * The table used to give each clock a column of its own after a stretching move cell, which
 * put White's clock right beside Black's move — about 11px from Nf6 and 77px from d4 — so
 * it read as Black's. A cell is a region the eye groups by, and the hairline is its edge.
 *
 * The whole cell is the target, and the current move fills it with the one selected blue.
 * The glyph is coloured text after the move rather than a boxed badge: a box on half the
 * moves of a game was most of what made the table look busy. The evaluation takes the same
 * place where the reader asks for it (`figure`).
 *
 * Pointing at a move shows a tooltip only where there is a note, and then the note itself
 * (owner's call, 2026-10-06). It used to repeat the move — "12.Nxd4" over a cell that
 * already says 12 and Nxd4 — which told nobody anything; what the mark cannot show is what
 * was written, and that is now one hover away.
 *
 * The owner's own signs follow the move (`SymbolMarks`), three of them at most. A verdict
 * among them, `!` or `??`, takes the engine's place, and the move is coloured by it as it
 * would be by the engine's: two marks after one move read as one odd mark, and in their own
 * notes the reader's is the one that counts. Any other sign says something the engine does
 * not, so it stands beside the engine's mark.
 *
 * A cell with signs can hold more than the narrowest track has room for. There the clock
 * leaves before the move is cut short: it is laid out as a wrapping item of a one-line cell,
 * so where it does not fit it goes to a second line that is clipped. After that the SAN
 * truncates, as it does in every cell.
 */
function MoveCell({
  move,
  cursor,
  figure,
  note,
  symbols,
  onSelectPly,
  black = false,
}: {
  move: MoveRow | undefined
  /** The ply on the board, or null where the board is in a line and not on the game. */
  cursor: number | null
  /** The number at the cell's right edge, the clock or the evaluation, where there is one. */
  figure?: ReactNode
  /** What is written on the position this move produced, if anything: marked, and read on hover. */
  note?: readonly string[]
  /** The owner's signs on this move. */
  symbols?: readonly string[]
  onSelectPly: (ply: number) => void
  black?: boolean
}) {
  const notate = useNotation()
  const edge = black ? 'border-l border-hairline' : undefined
  if (!move?.san) return <span className={cn('h-full', edge)} />
  const san = notate(move.san)
  const signs = sortSymbols(symbols ?? [])
  const signed = signs.length > 0
  const verdict = moveMarkOf(signs)
  // The engine's mark, where the reader has not put their own in its place.
  const glyph = verdict === null ? glyphFor(move.classification) : null
  const colour = verdict === null ? glyph : glyphOfSign(verdict)
  const flagged = colour === 'blunder' || colour === 'mistake' || colour === 'inaccuracy'
  const active = move.ply === cursor
  const written = writtenIn(note)

  const said = (
    <>
      <span
        className={cn(
          'truncate',
          flagged && !active && cn(GLYPHS[colour].textClass, 'font-medium'),
        )}
      >
        {san}
      </span>
      {glyph ? (
        <span
          className={cn('flex-none font-bold', GLYPHS[glyph].textClass)}
          aria-label={GLYPHS[glyph].label}
          data-classification={glyph}
        >
          {GLYPHS[glyph].glyph}
        </span>
      ) : null}
      {signed ? <SymbolMarks symbols={signs} max={MAX_SIGNS} /> : null}
      {written ? <NoteMark /> : null}
    </>
  )

  return (
    <button
      type="button"
      onClick={() => onSelectPly(move.ply)}
      title={written ?? undefined}
      className={cn(
        // `min-w-0` so the row can never push past the track: at the 250px band the cells
        // are what has to give, and the san truncates rather than the glyph or the clock
        // being shoved off the edge. The current move is the app's one selected fill and
        // keeps it under the pointer. SAN is primary data, so `ink` at rest.
        'flex h-full min-w-0 items-center gap-x-[0.1875rem] pr-1.5 pl-2 text-left',
        signed && 'flex-wrap content-start overflow-hidden',
        edge,
        active ? 'bg-selected text-bright' : 'text-ink hover:bg-raised hover:text-bright',
      )}
    >
      {signed ? (
        <span className="flex h-6 max-w-full min-w-0 items-center gap-[0.1875rem]">{said}</span>
      ) : (
        said
      )}
      {figure}
    </button>
  )
}

/**
 * "Something is written about this position" — the note sheet, outlined, at nine design
 * pixels.
 *
 * It replaces the dot this used to be. A dot was the smallest mark that could be seen at
 * all, but it read as another status pip beside the glyph badge; a page with a fold and two
 * ruled lines says *what* it is at the same size, which is what makes a noted move findable
 * from the table rather than only from the notes track. The accent, not a classification colour,
 * because a note is the reader's own mark and not the engine's verdict — and outlined, not
 * filled, so it stays quieter than the badge sitting next to it.
 */
function NoteMark() {
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-[0.5625rem] flex-none text-accent-teal opacity-85"
    >
      <path d="M2.6 1.6h4.6L9.4 3.8v6.6H2.6z" />
      <path d="M4.3 5.6h3.4M4.3 7.6h2.2" />
    </svg>
  )
}

/** The other half of a split row: the pair's other move is in the row above, or the one below. */
function Elsewhere({ black = false }: { black?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('flex h-full items-center pl-2 text-faint', black && 'border-l border-hairline')}
    >
      …
    </span>
  )
}

/** The lines under one move, on the gutter's ground and no wider than the row above them. */
function Lines({ children }: { children: ReactNode }) {
  return <div className="max-w-[22rem] border-y border-hairline bg-panel">{children}</div>
}

/**
 * An analysis line under the move it replaces, on a small branch like the ones Lichess draws.
 * Every move is a click that puts the board after it, and the one the board is on is lit —
 * walking the line with the wheel or the arrow keys moves this mark along, which is the whole
 * point of keeping the line rather than the position. It is the table's one selected fill,
 * since no move of the game is lit while the board is in a line.
 *
 * The moves it has in common with the game (`from`) are left out: they are in the table.
 *
 * What tells a pinned line from the others is its pin, which is always to be seen.
 */
function Variation({
  variation,
  from = 0,
  score,
  quiet,
  onSelectMove,
  onPin,
  onUnpin,
  onMenu,
  menuAt = null,
  goingFrom = null,
  testId = quiet ? 'kept-variation' : 'move-variation',
  ref,
}: {
  /** The line, and how many of its moves the board is standing past (`0` while quiet). */
  variation: MoveListVariation
  /** The first of its moves that is not the game's own. */
  from?: number
  /** The engine's evaluation, on the line that is its own. */
  score?: Score | null
  quiet?: boolean
  onSelectMove?: (index: number) => void
  onPin?: (variation: MoveListVariation) => void
  onUnpin?: (lineId: number) => void
  /** Open the menu on the `index`-th move. Without it the browser's own menu stays. */
  onMenu?: (index: number, anchor: MenuAnchor) => void
  /** The move the menu is open on, which stays lit under the pointer that has left it. */
  menuAt?: number | null
  /** Struck through from this move on: what the removal pointed at in the menu would take. */
  goingFrom?: number | null
  testId?: string
  ref?: Ref<HTMLDivElement>
}) {
  const notate = useNotation()
  const asksForMenu = useMoveMenu(onMenu)
  const numbering = usePlyNumbering()
  const cursor = variation.cursor ?? 0
  const lineId = variation.lineId ?? null
  const pinnedThrough = variation.pinnedThrough ?? 0
  const noted = new Set(variation.noted ?? [])

  return (
    <div
      ref={ref}
      data-testid={testId}
      data-line
      data-pinned={lineId !== null ? 'true' : undefined}
      className={cn(
        'group/line relative flex flex-wrap items-baseline gap-x-1 gap-y-0.5 py-1 pr-2 pl-5 font-mono text-data leading-[1.5]',
        // The branch goes on down to the next line.
        'not-last:after:absolute not-last:after:inset-y-0 not-last:after:left-2 not-last:after:border-l not-last:after:border-edge-strong',
        // A finger resting on a move asks for the menu, and must not select the text or bring
        // up iOS' callout with it.
        onMenu && 'pointer-coarse:select-none [-webkit-touch-callout:none]',
      )}
    >
      <span
        aria-hidden
        className="absolute top-0 left-2 h-[0.8125rem] w-2 rounded-bl-xs border-b border-l border-edge-strong"
      />
      {score ? <span className="text-label tabular text-soft">{formatScore(score)}</span> : null}
      {variation.sans.map((san, index) => {
        if (index < from) return null
        const ply = variation.base + index
        const active = !quiet && cursor === index + 1
        // As on the game's own moves (`MoveCell`): a tooltip only where a note is, and
        // then what it says.
        const texts = variation.noteTexts?.get(index)
        const written = noted.has(index) ? writtenIn(texts) : null
        // Marked without its words where they were not handed over; not where there are none.
        const marked = noted.has(index) && (texts === undefined || written !== null)
        const signs = sortSymbols(variation.symbols?.get(index) ?? [])
        const going = goingFrom !== null && index >= goingFrom
        return (
          <span key={`${index}-${san}`} className="inline-flex items-baseline">
            {numbering.side(ply) === 'white' || index === from ? (
              <span className="text-label tabular text-dim-2">
                {numbering.moveNumber(ply)}
                {numbering.side(ply) === 'white' ? '.' : '…'}
              </span>
            ) : null}
            <button
              type="button"
              disabled={!onSelectMove}
              onClick={() => onSelectMove?.(index)}
              {...asksForMenu?.(index)}
              title={written ?? undefined}
              data-going={going ? 'true' : undefined}
              className={cn(
                'inline-flex items-center gap-0.5 rounded-sm px-0.5',
                active
                  ? 'bg-selected text-ink'
                  : cn(
                      'text-body',
                      onSelectMove && 'hover:bg-raised hover:text-ink',
                      menuAt === index && 'bg-raised text-ink',
                    ),
                going && 'text-dim line-through decoration-blunder',
              )}
            >
              {notate(san)}
              {signs.length > 0 ? <SymbolMarks symbols={signs} max={MAX_SIGNS} /> : null}
              {marked ? <NoteMark /> : null}
            </button>
          </span>
        )
      })}
      <PinButton
        variation={variation}
        lineId={lineId}
        pinnedThrough={pinnedThrough}
        onPin={onPin}
        onUnpin={onUnpin}
      />
    </div>
  )
}

/**
 * Keep this line, or stop keeping it — the one affordance that turns a session's reading
 * into something the database holds.
 *
 * Three states, because there are three things a line can be. Unpinned offers the pin.
 * Pinned offers to take it back. And pinned-but-since-extended offers the pin again, which
 * the backend's own prefix rule turns into "the same row, longer" rather than a second line
 * — so "extend" needs no endpoint of its own, only a button that says what it does.
 */
function PinButton({
  variation,
  lineId,
  pinnedThrough,
  onPin,
  onUnpin,
}: {
  variation: MoveListVariation
  lineId: number | null
  pinnedThrough: number
  onPin?: (variation: MoveListVariation) => void
  onUnpin?: (lineId: number) => void
}) {
  const { t } = useLingui()
  const pinned = lineId !== null
  const extendable = pinned && pinnedThrough < variation.sans.length

  if (pinned && !extendable) {
    if (!onUnpin) return null
    return (
      <button
        type="button"
        onClick={() => onUnpin(lineId)}
        aria-label={t`Unpin this line`}
        title={t`Stop keeping this line`}
        className="ml-0.5 text-brilliant/70 hover:text-blunder"
      >
        <PinOff className="size-2.5" aria-hidden />
      </button>
    )
  }

  if (!onPin) return null
  return (
    <button
      type="button"
      onClick={() => onPin(variation)}
      aria-label={extendable ? t`Extend the pin to the whole line` : t`Pin this line`}
      title={
        extendable
          ? t`Kept only as far as its first moves — pin the rest`
          : t`Keep this line with the game`
      }
      className={cn(
        'ml-0.5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/line:opacity-100',
        extendable ? 'text-brilliant/70 hover:text-brilliant' : 'text-soft hover:text-brilliant',
      )}
    >
      <Pin className="size-2.5" aria-hidden />
    </button>
  )
}
