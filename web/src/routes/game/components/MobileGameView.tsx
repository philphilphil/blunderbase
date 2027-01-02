import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ExternalLink } from 'lucide-react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { SideDot } from '@/components/badges/SideDot'
import { RunStatusBadge, UnanalysedBadge } from '@/components/badges/RunBadge'
import { buttonVariants } from '@/components/ui/button'
import type { Color, GameRunSummary, GameSummary, RunResponse } from '@/lib/api/types'
import { formatScore, type Score } from '@/lib/chess/evaluation'
import { cn } from '@/lib/utils'

import { formatResult } from '../gameModel'
import { PaneTab, PaneTabList } from './PaneTabList'
import { PgnButton, type PgnSource } from './PgnButton'

/**
 * The phone's tabs. `moves` is the move list, whose own title strip is switched off here
 * (see `MoveList`'s `showTitleStrip`); the rest are the panels that have nowhere else to live
 * once the second column is gone.
 */
export type MobileTab = 'retry' | 'moves' | 'eval' | 'engine' | 'notes'

/**
 * Reading order, not grouping order: Moves, then the two panels that describe the position
 * the board is on, then the one that is about what you wrote. Notes is last because it is a
 * place you go on purpose.
 *
 * There is no Flagged tab, here or on the desktop. The Eval tab carries `FlaggedMoments` —
 * the list of the curve's marks — directly under the curve that explains them, and two
 * doors to one room is one door too many on a strip this narrow.
 */
const MOBILE_TABS: readonly MobileTab[] = ['moves', 'eval', 'engine', 'notes']

/**
 * The strip with the engine hidden (⇧E): two of the four tabs are the engine and nothing
 * else, so they go rather than open onto an empty pane. Moves and Notes are what a game
 * read unaided is made of, and they are what is left.
 */
const UNAIDED_TABS: readonly MobileTab[] = ['moves', 'notes']

/**
 * The strip while mistakes are being retried: the round first, because it is what the screen
 * is for just then, and the same two unaided tabs behind it. A tab rather than a strip over
 * the board, as practice has: the round's text grows and shrinks with every try, and above
 * the board it would move the board with it.
 */
const RETRY_TABS: readonly MobileTab[] = ['retry', ...UNAIDED_TABS]

const TAB_LABEL: Record<MobileTab, MessageDescriptor> = {
  // A context of its own: everywhere else "Retry" means asking for something that failed.
  retry: msg({ message: 'Retry', context: 'phone tab with the Retry mistakes round' }),
  moves: msg`Moves`,
  notes: msg`Notes`,
  eval: msg`Eval`,
  engine: msg`Engine`,
}

export interface MobileGameViewProps {
  game: GameSummary
  /** The finished run that answers for the game, for the header's run chip. */
  best: GameRunSummary | null
  /** A run queued or running right now, which the chip reports instead. */
  active: RunResponse | null
  /** The game as PGN. The tab row that normally holds this affordance is switched off. */
  pgn?: PgnSource
  /** The ply last played; `-1` for the starting position. */
  cursor: number
  plyCount: number
  /**
   * The evaluation of the position on the board. It is read in the header rather than in
   * the transport row below `md` — see `CompactHeader`.
   */
  score: Score | null
  /**
   * How many moves the engine flagged. It rides the *Eval* tab's label below, that being
   * where the list it counts now lives — `FlaggedMoments` filters on the same predicate, so
   * the number and the rows behind the tab are always the same number.
   */
  flaggedCount: number
  noteCount: number
  /**
   * The engine is hidden everywhere (⇧E, `lib/ui/engineVisibility`). Two tabs go with it,
   * and so do the two readouts in the header that are evaluations rather than facts about
   * the game. Everything else on this screen was emptied upstream.
   */
  engineHidden?: boolean
  tab: MobileTab
  onTabChange: (tab: MobileTab) => void
  /** `BoardPanel`, whole — eval bar, board and the bar, which docks itself. */
  board: ReactNode
  /** `MoveList`, already told which of its two tabs to draw. */
  moveList: ReactNode
  evalGraph: ReactNode
  /** `FlaggedMoments` — the curve's marks as a tappable list, under the curve. */
  flaggedMoments: ReactNode
  /** `MaiaPanel` — the human column and the engine pane, the live search a switch in the latter. */
  maiaPanel: ReactNode
  /**
   * `NotesTrack` — Book and Notes behind one tab row, the desktop's second track.
   */
  notesTrack: ReactNode
  /**
   * The note box, while there is one: over the board, clear of the keyboard. Retrying a mistake
   * it stands under the round instead, where the Notes switch puts it. For a game that is not in
   * the library it is the line that says so, at the top of the Notes tab.
   */
  composer: ReactNode
  /** The game is being annotated, so `composer` is the box and goes over the board. */
  annotating?: boolean
  /** `RetryBar`, while a round of Retry mistakes is on; its tab exists only with it. */
  retry?: ReactNode
}

/**
 * The game screen below `md`, as an app rather than as a page.
 *
 * The desktop screen is two columns of panels that are all on screen at once, which is the
 * right answer at 1440 and impossible at 375. Stacking them into one scroll was the first
 * try and it failed the only test that matters: the board — the thing the screen is *for* —
 * scrolled away the moment you looked at anything else, so every reading of a move meant
 * scrolling back up to see the position it was about.
 *
 * So the board is pinned and everything else is tabbed under it. The head — header and
 * board — never moves; one strip owns the rest, and exactly one panel is on screen at a
 * time in a pane that scrolls inside itself. The page itself does not scroll at all: there
 * is nothing above or below the fold, because there is no fold.
 *
 * Annotating is the one exception. The note box goes over the board, where the keyboard does not
 * reach, and a phone has no height for it: the header gives way, the board gets smaller, and the
 * tabs are below the window's edge, a scroll away. Box and board are what annotating needs.
 *
 * The tools and the steps are in `board` as well, and stand at the foot of the window, where the
 * other screens have their tabs (`ToolBar`'s `dock`).
 *
 * The pieces are the same ones the desktop column renders — `GamePage` builds them once and
 * hands both layouts the same nodes — so an engine line, a note or a variation behaves
 * identically whichever screen it is read on. Only the arrangement forks.
 */
export function MobileGameView({
  game,
  best,
  active,
  pgn,
  cursor,
  plyCount,
  score,
  flaggedCount,
  noteCount,
  engineHidden = false,
  tab,
  onTabChange,
  board,
  moveList,
  evalGraph,
  flaggedMoments,
  maiaPanel,
  notesTrack,
  composer,
  annotating = false,
  retry,
}: MobileGameViewProps) {
  // The box opens at the top, which may have been scrolled away since.
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (annotating && scroller.current) scroller.current.scrollTop = 0
  }, [annotating])
  // The strip is told which tabs exist; which one is *shown* is the page's state, and it can
  // name a tab that has just gone (⇧E pressed while Engine was open). Resolved here rather
  // than pushed back up as a state change: the page's tab is still the reader's choice and
  // it comes back the moment the engine does.
  const tabs = retry ? RETRY_TABS : engineHidden ? UNAIDED_TABS : MOBILE_TABS
  const shown: MobileTab = tabs.includes(tab) ? tab : 'moves'
  return (
    <div
      ref={scroller}
      className={cn(
        'flex min-h-0 flex-1 flex-col',
        // What the box takes beyond the header, the tabs and the pane, off the board's height
        // (`BoardPanel`'s sum): about 12rem for 2.75, 2.5 and 4.125.
        annotating ? 'overflow-y-auto [--note-box:2.625rem]' : 'overflow-hidden',
      )}
    >
      {annotating ? (
        composer
      ) : (
        <CompactHeader
          game={game}
          best={best}
          active={active}
          pgn={pgn}
          cursor={cursor}
          plyCount={plyCount}
          score={score}
          engineHidden={engineHidden}
        />
      )}

      {/*
        The pinned head. `flex-none`, so it keeps its natural height and the pane below is
        what gives way. The board caps itself against `100dvh` (`BoardPanel`), which is what stops
        it eating the pane on a short phone.
      */}
      <div className="flex-none px-2 py-2">{board}</div>

      <TabStrip
        tabs={tabs}
        tab={shown}
        onTabChange={onTabChange}
        flaggedCount={flaggedCount}
        noteCount={noteCount}
      />

      {/*
        The pane. `min-h-0 flex-1` is what makes it the thing that shrinks.

        Every branch owns its scrolling rather than the pane owning it, because the panels
        disagree about what should scroll: `MoveList` has an inner scroller that keeps the
        current move in view, and wrapping it in a second one would leave the outer scrolled
        somewhere the inner knows nothing about.
      */}
      <div
        data-testid="mobile-tab-pane"
        className={cn(
          'flex flex-1 flex-col',
          annotating ? 'min-h-[14rem]' : 'min-h-0',
        )}
      >
        {shown === 'eval' ? (
          /*
            The story of the game: the shape on top, the moves that made it underneath.

            One scroller over the pair, in block flow — not a fixed curve above a scrolling
            list. Splitting them made the curve a `flex-none` box that could not yield, and
            at 375×812 the card is about 178px of a 230px pane; the list under it was handed
            the remainder and drew 13 visible pixels of a 426px list. Scrolled together, a
            card that does not fit simply scrolls away and the list is the whole pane once
            you have passed it.

            The curve keeps a compact height rather than filling the pane. A stretched curve
            is not a more readable one — the same handful of turning points, drawn taller —
            and that height is worth far more spent on the list, which is the half of this
            tab a finger can hit. Scrubbing is unaffected: a touch that starts on the plot is
            recharts', a touch below it is the scroller's, and the two never see each other.
          */
          <div data-testid="eval-scroll" className="min-h-0 flex-1 overflow-y-auto">
            <div className="px-2 py-1.5">{evalGraph}</div>
            <div className="border-t border-hairline">{flaggedMoments}</div>
          </div>
        ) : shown === 'engine' ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">{maiaPanel}</div>
        ) : shown === 'retry' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {retry}
            {composer}
          </div>
        ) : shown === 'notes' ? (
          /*
            The desktop's notes track. What is over it is only ever the line for a game that is
            not in the library: the box is over the board, or the round's while there is one.
          */
          <div className="min-h-0 flex-1 overflow-y-auto">
            {retry || annotating ? null : composer}
            {notesTrack}
          </div>
        ) : (
          moveList
        )}
      </div>
    </div>
  )
}

/**
 * Two lines of what the desktop `GameHeaderBar` says in four, plus the three readouts that
 * lost their homes below `md`: the run chip, PGN out of the move table's hidden tab row,
 * and the evaluation out of the transport row.
 *
 * The titlebar's breadcrumb — date and players — is hidden below `md`, so this is the only
 * thing on screen naming the game, which is why the players are the line that gets the
 * room. Everything folded away (source, time control, rated, when it was analysed) is a
 * property of the game rather than of the position, and the library screen already lists it.
 *
 * The second line is the position rather than the game: what the engine makes of it, whose
 * result it ended in, how far in the board stands. It costs no height — the line was there
 * for the result anyway — which is the whole reason the evaluation was moved into it.
 */
function CompactHeader({
  game,
  best,
  active,
  pgn,
  cursor,
  plyCount,
  score,
  engineHidden,
}: {
  game: GameSummary
  best: GameRunSummary | null
  active: RunResponse | null
  pgn?: PgnSource
  cursor: number
  plyCount: number
  score: Score | null
  engineHidden: boolean
}) {
  const { t } = useLingui()
  const winner = game.result === '1-0' ? 'white' : game.result === '0-1' ? 'black' : null
  const plyNumber = cursor + 1

  return (
    <div
      data-testid="mobile-header"
      className="flex h-[2.75rem] flex-none items-center gap-2 border-b border-hairline px-3"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <div className="flex min-w-0 items-center gap-1.5 text-data font-medium text-ink">
          <Name side="white" name={game.white} rating={game.white_rating} won={winner === 'white'} owner={game.color === 'white'} />
          <span className="flex-none font-normal text-faint">
            <Trans>vs</Trans>
          </span>
          <Name side="black" name={game.black} rating={game.black_rating} won={winner === 'black'} owner={game.color === 'black'} />
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-meta text-dim">
          {/*
            The evaluation of the position on the board, in the brightest tone on the line:
            it is the only thing here that changes as the game is walked, and the one number
            the eval bar beside the board can only draw as a picture. Gone with the bar while
            the engine is hidden — this line is the phone's copy of the readouts the desktop
            transport row gives up below `md`, and it hides what that row hides.
          */}
          {engineHidden ? null : (
            <>
              <span className="flex-none font-mono text-data tabular text-ink">{formatScore(score)}</span>
              <span className="flex-none text-faint">·</span>
            </>
          )}
          <span className="flex-none font-mono tabular text-soft">{formatResult(game.result)}</span>
          <span className="flex-none text-faint">·</span>
          {/* The ply readout the transport row gives up below `md`; free here. */}
          <span className="flex-none font-mono tabular">
            <Trans>
              ply {plyNumber}/{plyCount}
            </Trans>
          </span>
          {game.opening ? (
            <>
              <span className="flex-none text-faint">·</span>
              <span className="truncate">{game.opening}</span>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex flex-none items-center gap-2">
        {active ? (
          <RunStatusBadge status={active.status} />
        ) : best ? null : (
          <UnanalysedBadge />
        )}
        {/* The desktop header's source chip is the link to the game on its site; this line
            has no room for the chip, so the arrow alone stands for it. */}
        {game.url ? (
          <a
            href={game.url}
            target="_blank"
            rel="noreferrer"
            aria-label={t`Open this game on the site it came from`}
            title={t`Open this game on the site it came from`}
            className={buttonVariants({ variant: 'secondary', size: 'icon-sm' })}
          >
            <ExternalLink aria-hidden />
          </a>
        ) : null}
        <PgnButton pgn={pgn} />
      </div>
    </div>
  )
}

/**
 * One player: side dot, name, rating.
 *
 * `max-w-[48%]` is what keeps a short name whole. Flex shares a row's overflow out in
 * proportion to what each item asked for, so two names side by side *both* give ground —
 * which is how a four-character owner ended up as "p…" beside an opponent that kept a dozen
 * characters. A cap changes the question from "how much should each give" to "is this one
 * over its half": a name under its share is never asked to shrink at all, and only the one
 * that is actually too long truncates. Two long names are still shared out, evenly, which
 * is the fair answer when there is no short one to protect.
 *
 * The dot and the rating are `flex-none`: what gives is the name, never the two things
 * beside it that are three characters wide and mean nothing truncated.
 */
function Name({
  side,
  name,
  rating,
  won,
  owner,
}: {
  side: Color
  name: string | null | undefined
  rating: number | null | undefined
  won: boolean
  owner: boolean
}) {
  const { t } = useLingui()

  return (
    <span className="inline-flex min-w-0 max-w-[48%] items-center gap-1">
      <SideDot side={side} size="sm" className="flex-none" />
      {/* Names are the header's primary data: the owner a weight heavier, the opponent in
          `ink-2` rather than dimmed, and the winner in the result's green. */}
      <span className={cn('truncate', owner && 'font-semibold', won ? 'text-good' : owner ? 'text-ink' : 'text-ink-2')}>
        {name ?? t`unknown`}
      </span>
      <span className="flex-none font-mono text-meta font-normal tabular text-dim">{rating ?? '—'}</span>
    </span>
  )
}

/**
 * The four tabs, each an equal quarter of the strip, ruled off top and bottom.
 *
 * Equal widths and no scroller — both of which this strip used to need. With Flagged gone
 * the four labels and their two counts come to about 190 of the 356 usable pixels at 375,
 * so there is no overflow left to make reachable, and machinery that scrolled an active tab
 * back into view is dead weight on a strip nothing can fall off. Quarters are also the
 * fairer target: a thumb going for Eval should not have to be more accurate than one going
 * for Engine just because the word is shorter. This is the mockup's own phone strip
 * (`game-layout.html`, `.phone .ptabs`, `flex: 1` per button between two hairlines).
 *
 * `h-[2.5rem]` rather than the mockup's 33px, and deliberately: at the app's 120 % root that
 * is 48 physical pixels, which is a touch target, and it is the height `BoardPanel`'s
 * `100dvh` budget counts for this strip. Changing it here silently changes the board.
 *
 * Two counts ride the labels. Notes carries its own. Flagged's moved to *Eval*, which is
 * where the list it counts now lives: the tab went, the number did not, because "eight
 * mistakes in this game" is the reason to open that tab at all.
 */
function TabStrip({
  tabs,
  tab,
  onTabChange,
  flaggedCount,
  noteCount,
}: {
  /** Which tabs this reading has — four, or the two that survive ⇧E. */
  tabs: readonly MobileTab[]
  tab: MobileTab
  onTabChange: (tab: MobileTab) => void
  flaggedCount: number
  noteCount: number
}) {
  const { t, i18n } = useLingui()

  return (
    // The desktop's pane strip (`PaneTabList`, folder tabs: the chosen tab is the pane's
    // surface pushed up between two side rules with the accent along its top), so the phone
    // and the desktop mark a chosen tab one way (decision D1-A applies everywhere).
    <div className="flex h-[2.5rem] flex-none items-stretch border-y border-line bg-panel select-none">
      <PaneTabList label={t`Game panels`} className="flex-1">
        {tabs.map((name) => {
          const count = name === 'eval' ? flaggedCount : name === 'notes' ? noteCount : 0
          return (
            <PaneTab
              key={name}
              selected={tab === name}
              onSelect={() => onTabChange(name)}
              className="flex-1 justify-center whitespace-nowrap px-1"
            >
              {i18n._(TAB_LABEL[name])}
              {/* The flagged count keeps the blunder hue (a verdict); a note count is plain data. */}
              {count > 0 ? (
                <span
                  className={cn(
                    'font-mono text-meta tabular',
                    name === 'eval' ? 'text-blunder' : 'text-dim-2',
                  )}
                >
                  {count}
                </span>
              ) : null}
            </PaneTab>
          )
        })}
      </PaneTabList>
    </div>
  )
}
