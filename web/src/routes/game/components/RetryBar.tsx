/**
 * The strip that runs a round of Retry mistakes: which mistake is on the board, what became
 * of the moves tried at it, the answer once there is one, and the round's result at the end.
 *
 * On the desktop it takes the engine band's row, for the reason the practice strip does: that
 * is where the evaluation and the lines would be, and they are what is being held back. On
 * the phone it is a tab, so the board above it stays where it is while its text grows.
 *
 * It is one box that changes in place rather than a row of steps. The question, a try that
 * was not good enough, the answer and the summary all stand in the same spot, and the only
 * thing that is there throughout is the row of numbers: it says how far the round has got and
 * is the way back to any mistake in it.
 *
 * What a try cost is a number and a phrase, never a glyph. `??` beside a move the reader has
 * just thought about reads as a verdict on them; "Look again" is an instruction.
 *
 * The answer borrows the engine pane's own line rows (`LineMove`), so a line read here looks
 * like a line read there and is walked the same way, by clicking a move.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import {
  ArrowRight,
  Check,
  Eye,
  Lightbulb,
  Loader2,
  Minus,
  RotateCcw,
  SkipForward,
  Square,
  Undo2,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Readout } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ROW } from '@/components/ui/row'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { sanLine } from '@/lib/analysis'
import { cachedReplay, canStep, peekCaption, peekFen } from '@/lib/board/linePreview'
import { useLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import type { HoveredLine } from '@/lib/board/useLinePreview'
import { useWheelStep } from '@/lib/board/wheelStep'
import { errorKindLabel } from '@/lib/chess/errorKinds'
import { formatScore, formatWinLoss, type Score } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import type { Thresholds } from '@/lib/runner/protocol'
import { cn } from '@/lib/utils'

import { formatSeconds, sameMove } from '../gameModel'
import { usePlyLabel, usePlyOffset } from '../plyNumbering'
import {
  askedIndices,
  currentMistake,
  goOn,
  isAnswered,
  MAX_TRIES_SHOWN,
  missedIndices,
  remarkOn,
  replyShown,
  roundScore,
  type RetryMistake,
  type RetryOnly,
  type RetryOutcome,
  type RetryRound,
  type RetryVerdict,
} from '../retry'
import type { RetryPending, RetryProblem } from '../useRetry'
import { MoveButton, PlyNumber } from './LineMove'
import { PeekBoard } from './PeekBoard'

/** Half-moves of a line in the answer: enough to see the point, short enough to stay a row. */
const LINE_PLIES = 8

/** What stands under the title row, whichever of the four it is. */
const BODY = 'flex min-h-0 flex-col gap-2.5 px-3.5 py-3'

export interface RetryBarProps {
  round: RetryRound
  thresholds: Thresholds
  /** The position the question is asked in; null on the summary. */
  fen: string | null
  /** How long the reader thought about the move in the game; null where nothing timed it. */
  seconds: number | null
  pending: RetryPending | null
  problem: RetryProblem | null
  /** The moves on the board past the question, in SAN: a reply being looked at. */
  walked: readonly string[]
  /** The line being looked at goes on past the board. */
  goesOn: boolean
  /** The board stands somewhere else in the game than at the question. */
  away: boolean
  onHint: () => void
  onShowAnswer: () => void
  onSkip: () => void
  onTryAgain: () => void
  onNext: () => void
  onOpen: (index: number) => void
  onMissedAgain: () => void
  /** Ask about every mistake, or the blunders alone, from here on. */
  onOnly: (only: RetryOnly) => void
  /** The note box is there while the round is on, with what the reader has written. */
  notes: boolean
  onNotes: (on: boolean) => void
  /** What is written on the game's moves, by move index; empty for a note without words. */
  written: ReadonlyMap<number, string>
  /** Ask about the mistakes too, in this one round: it has no blunder to ask about. */
  onIncludeMistakes: () => void
  onStop: () => void
  /** Put a try and the reply to it on the board. */
  onShowReply: (verdict: RetryVerdict) => void
  /** Stand the board on the question again. */
  onBack: () => void
  /** Walk a line from the question's position, standing after its `index`-th move. */
  onPlayLine: (pv: string[], index: number) => void
  /** The line of the answer being pointed at, its moves counted from the question. */
  onHoverLine: (hover: HoveredLine | null) => void
  /** A wheel step along the previewed line: +1 forwards, -1 back. */
  onStepPreview: (delta: number) => void
  /** Where the preview stands, handed back so the moves can show it. */
  previewLine: string | null
  previewPly: number | null
  /** Which way up the peek board is drawn: the page's own board. */
  orientation: 'white' | 'black'
  /** The summary's own last button: what the reader does once the round is over. */
  finish: ReactNode
  className?: string
}

export function RetryBar(props: RetryBarProps) {
  const { round, fen, onOpen, onOnly, notes, onNotes, onStop, className } = props
  const { t } = useLingui()
  const mistake = currentMistake(round)
  const asked = askedIndices(round)
  const current = round.at === null ? -1 : asked.indexOf(round.at)
  const pips = useRef<HTMLDivElement>(null)

  // The number the board is on stays in sight as the round moves on. Set on the row itself
  // rather than with `scrollIntoView`, which would move the page under a phone's board too.
  useEffect(() => {
    const row = pips.current
    const pip = row?.children[current] as HTMLElement | undefined
    if (!row || !pip) return
    const right = pip.offsetLeft + pip.offsetWidth
    if (pip.offsetLeft < row.scrollLeft) row.scrollLeft = pip.offsetLeft
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth
  }, [current, round.only])

  return (
    <section
      aria-label={t`Retry mistakes`}
      data-testid="retry-bar"
      className={cn('flex min-h-0 flex-col bg-surface', className)}
    >
      {/* One row where it all fits, and the settings on a second one where it does not. They
          used to push the numbers out of sight, all of them in German on a small laptop. */}
      <div className="flex min-h-[2.1875rem] flex-none flex-wrap items-center gap-x-2.5 border-b border-line bg-panel pr-2.5 pl-3.5 select-none">
        {/* The title and its numbers wrap as one, so the title never has a row to itself. A
            long game can hold more mistakes than the rest of the row is wide; then the
            numbers scroll. */}
        <div className="flex max-w-full min-w-0 flex-auto items-center gap-x-2.5">
          {/* The phone's tab over this strip already says it. */}
          <span className="flex-none text-data font-medium text-ink max-md:hidden">
            <Trans>Retry mistakes</Trans>
          </span>
          <div
            ref={pips}
            className="relative flex min-w-0 flex-auto items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none]"
          >
            {asked.map((index, position) => (
              <Pip
                key={index}
                number={position + 1}
                outcome={round.answers[index]?.outcome}
                current={position === current}
                onOpen={() => onOpen(index)}
              />
            ))}
          </div>
        </div>
        <div className="ml-auto flex max-w-full flex-none flex-wrap items-center justify-end gap-x-2.5 gap-y-1 py-1">
          {/* Beside the numbers it changes, and there at every step: it is a setting for the
              whole round and for the next one, not something to go looking for in Settings. */}
          {round.mistakes.length > 0 ? (
            <Segmented
              size="xs"
              label={t`Which mistakes to retry`}
              value={round.only}
              onChange={onOnly}
              options={[
                {
                  value: 'all',
                  label: t({ message: 'All', context: 'mistakes and blunders, in Retry mistakes' }),
                },
                { value: 'blunders', label: t`Blunders` },
              ]}
            />
          ) : null}
          <Switch
            checked={notes}
            onCheckedChange={onNotes}
            label={t`Notes`}
            title={t`Show the note box and your notes while you retry`}
          />
          <Button
            variant="secondary"
            size="xs"
            className="flex-none"
            onClick={onStop}
            title={t`Stop and show the whole game again (R)`}
          >
            <Square className="max-md:hidden" aria-hidden />
            <Trans>Stop</Trans>
          </Button>
        </div>
      </div>

      {mistake === null || fen === null ? (
        <Summary {...props} />
      ) : isAnswered(round, round.at!) ? (
        <Answer {...props} mistake={mistake} fen={fen} />
      ) : (
        <Question {...props} mistake={mistake} fen={fen} />
      )}
    </section>
  )
}

const OUTCOME_ICON: Record<RetryOutcome, { icon: typeof Check; className: string }> = {
  first: { icon: Check, className: 'text-good' },
  later: { icon: Check, className: 'text-inaccuracy' },
  shown: { icon: Minus, className: 'text-dim' },
  skipped: { icon: Minus, className: 'text-dim' },
}

function useOutcomeLabel(): (outcome: RetryOutcome) => string {
  const { t } = useLingui()
  return (outcome) => {
    switch (outcome) {
      case 'first':
        return t`First try`
      case 'later':
        return t`Found later`
      case 'shown':
        return t`Shown`
      case 'skipped':
        return t`Skipped`
    }
  }
}

/** One mistake of the round: its number until it has an outcome, then the outcome's mark. */
function Pip({
  number,
  outcome,
  current,
  onOpen,
}: {
  number: number
  outcome: RetryOutcome | undefined
  current: boolean
  onOpen: () => void
}) {
  const { t } = useLingui()
  const label = useOutcomeLabel()
  const name = outcome ? t`Mistake ${number}: ${label(outcome)}` : t`Mistake ${number}`
  const mark = outcome ? OUTCOME_ICON[outcome] : null
  return (
    <Button
      variant="secondary"
      size="xs"
      aria-pressed={current}
      aria-label={name}
      title={name}
      onClick={onOpen}
      className="min-w-6 flex-none px-1 font-mono tabular"
    >
      {mark ? <mark.icon className={mark.className} strokeWidth={3} aria-hidden /> : number}
    </Button>
  )
}

/** `13…h6`, in the reader's notation, for a move played from the question's position. */
function useMoveName(fen: string, ply: number): (uci: string) => string {
  const notate = useNotation()
  const plyLabel = usePlyLabel()
  return (uci) => {
    const san = sanLine(fen, [uci])[0]
    return `${plyLabel(ply)}${san ? notate(san) : uci}`
  }
}

function Question({
  round,
  thresholds,
  mistake,
  fen,
  pending,
  problem,
  walked,
  goesOn,
  away,
  onHint,
  onShowAnswer,
  onSkip,
  onShowReply,
  onBack,
}: RetryBarProps & { mistake: RetryMistake; fen: string }) {
  const { t } = useLingui()
  const notate = useNotation()
  const plyLabel = usePlyLabel()
  const name = useMoveName(fen, mistake.ply)
  const move = `${plyLabel(mistake.ply)}${notate(mistake.san)}`
  const [own, reply] = walked

  // A try and its reply are on the board. The sentence is about them, and there is one thing
  // to do next; everything else on the strip would act on a position that is not showing.
  if (!pending && own !== undefined) {
    const tried = `${plyLabel(mistake.ply)}${notate(own)}`
    const answer = reply === undefined ? null : `${plyLabel(mistake.ply + 1)}${notate(reply)}`
    return (
      <div className={BODY}>
        <div role="status" aria-live="polite" className="flex flex-col gap-1">
          <p className="text-lead text-ink">
            {answer === null ? (
              <Trans>The position after {tried}.</Trans>
            ) : (
              <Trans>
                After {tried} the reply is {answer}.
              </Trans>
            )}
          </p>
          {goesOn ? (
            <p className="text-data text-dim">
              <Trans>Step on to see where it leads.</Trans>
            </p>
          ) : null}
        </div>
        <div className="flex">
          <Button size="sm" onClick={onBack}>
            <Undo2 aria-hidden />
            <Trans>Back to the question</Trans>
          </Button>
        </div>
      </div>
    )
  }

  const checking = pending ? name(pending.uci) : null
  const failed = problem ? name(problem.uci) : null
  const reason = problem?.reason ?? null
  const tries = (round.tries[round.at!] ?? []).slice(-MAX_TRIES_SHOWN)
  return (
    <div className={BODY}>
      <div role="status" aria-live="polite" className="flex flex-col gap-1">
        <p className="text-lead text-ink">
          {mistake.side === 'white' ? (
            <Trans>You played {move} here. Find a good move for White.</Trans>
          ) : (
            <Trans>You played {move} here. Find a good move for Black.</Trans>
          )}
        </p>
        {checking !== null ? (
          <p className="flex items-center gap-1.5 text-data text-dim">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            <Trans>Checking {checking}…</Trans>
          </p>
        ) : failed !== null ? (
          <p className="text-data text-blunder">
            {reason === null ? (
              <Trans>{failed} could not be checked, so it does not count.</Trans>
            ) : (
              <Trans>
                {failed} could not be checked, so it does not count: {reason}
              </Trans>
            )}
          </p>
        ) : null}
      </div>

      {tries.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label={t`Moves you tried`}>
          {tries.map((verdict, index) => (
            <Try
              key={`${index}-${verdict.uci}`}
              name={name(verdict.uci)}
              verdict={verdict}
              mistake={mistake}
              thresholds={thresholds}
              onShowReply={pending ? undefined : onShowReply}
            />
          ))}
        </ul>
      ) : null}

      {away && !pending ? (
        <div className="flex flex-wrap items-center gap-2 text-data text-dim">
          <Trans>You are looking back.</Trans>
          <Button size="sm" onClick={onBack}>
            <Undo2 aria-hidden />
            <Trans>Back to the question</Trans>
          </Button>
        </div>
      ) : (
        // No glyphs on the phone: without them the three stay on one row, above the fold.
        <div className="flex flex-wrap items-center gap-1.5 max-md:[&_svg]:hidden">
          <Button
            variant="secondary"
            size="sm"
            onClick={onHint}
            disabled={pending !== null}
            aria-pressed={round.hint}
            title={t`Circle the piece that should move`}
          >
            <Lightbulb aria-hidden />
            <Trans comment="Button in Retry mistakes that circles the piece to move">Hint</Trans>
          </Button>
          <Button variant="secondary" size="sm" onClick={onShowAnswer} disabled={pending !== null}>
            <Eye aria-hidden />
            <Trans>Show the answer</Trans>
          </Button>
          <Button variant="secondary" size="sm" onClick={onSkip} disabled={pending !== null}>
            <SkipForward aria-hidden />
            <Trans comment="Button in Retry mistakes that leaves this mistake for later">Skip</Trans>
          </Button>
        </div>
      )}
    </div>
  )
}

/** A move that did not count: what it was, what it gave away, and what that means. */
function Try({
  name,
  verdict,
  mistake,
  thresholds,
  onShowReply,
}: {
  name: string
  verdict: RetryVerdict
  mistake: RetryMistake
  thresholds: Thresholds
  onShowReply?: (verdict: RetryVerdict) => void
}) {
  const remark = remarkOn(mistake, verdict, thresholds)
  return (
    <li className="flex min-h-6 items-center gap-2.5 text-data">
      <span className="min-w-14 flex-none font-mono text-ink">{name}</span>
      <span
        className={cn(
          'min-w-10 flex-none text-right font-mono tabular',
          verdict.classification === 'blunder'
            ? 'text-blunder'
            : verdict.classification === 'mistake'
              ? 'text-mistake'
              : 'text-inaccuracy',
        )}
      >
        {formatWinLoss(verdict.loss, 0)}
      </span>
      <span className="min-w-0 flex-1 text-soft">
        {remark === 'played' ? (
          <Trans>The move from the game</Trans>
        ) : remark === 'close' ? (
          <Trans>Close, but there is better</Trans>
        ) : remark === 'better' ? (
          <Trans>Better than the game, not enough</Trans>
        ) : (
          <Trans>Look again</Trans>
        )}
      </span>
      {verdict.reply.length > 0 && onShowReply ? (
        <Button
          variant="secondary"
          size="xs"
          className="flex-none"
          onClick={() => onShowReply(verdict)}
        >
          <Trans comment="Button beside a tried move that shows the opponent's best answer to it">
            Their reply
          </Trans>
        </Button>
      ) : null}
    </li>
  )
}

function Answer({
  round,
  mistake,
  fen,
  seconds,
  onTryAgain,
  onNext,
  onPlayLine,
  onHoverLine,
  onStepPreview,
  previewLine,
  previewPly,
  orientation,
}: RetryBarProps & { mistake: RetryMistake; fen: string }) {
  const { t, i18n } = useLingui()
  const notate = useNotation()
  const offset = usePlyOffset()
  const prefs = useLinePreviewPrefs()
  const name = useMoveName(fen, mistake.ply)
  const verdict = round.answers[round.at!]?.verdict ?? null
  const best = name(mistake.lines[0]!.pv[0]!)
  const own = verdict ? name(verdict.uci) : null
  const kind = errorKindLabel(mistake.kind, i18n)
  const cost = formatWinLoss(mistake.winLoss, 0)
  const spent = seconds === null ? null : formatSeconds(seconds)
  const last = goOn(round).at === null

  const lines: { key: string; pv: string[]; score: Score | null; tag: string }[] = [
    { key: 'best', pv: mistake.lines[0]!.pv, score: mistake.lines[0]!.score, tag: t`best` },
  ]
  if (verdict && !verdict.best) {
    lines.push({
      key: 'yours',
      pv: [verdict.uci, ...verdict.reply],
      score: verdict.score,
      tag: t`yours`,
    })
  }
  if (!lines.some((line) => sameMove(line.pv[0]!, mistake.uci))) {
    lines.push({
      key: 'played',
      pv: [mistake.uci, ...replyShown(round, mistake, mistake.uci, mistake.reply)],
      score: mistake.playedScore,
      tag: t`played`,
    })
  }

  // The engine pane's own gestures, from the reader's one setting: the row previews the line
  // on the board, a move in it scrubs there, and the wheel steps along it.
  const [hovered, setHovered] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useWheelStep(box, {
    enabled: hovered !== null && canStep(prefs),
    cursor: 0,
    onSeek: onStepPreview,
  })
  const peeked = prefs.row === 'peek' ? lines.find((line) => lineId(line.key) === hovered) : null
  const replay = peeked ? cachedReplay(fen, peeked.pv) : null
  const state = { line: hovered ?? '', ply: previewLine === hovered ? previewPly : null }
  const peek = replay ? peekFen(replay, prefs, state) : null

  return (
    <div className={cn(BODY, 'relative')}>
      <p role="status" aria-live="polite" className="flex items-start gap-2 text-lead text-ink">
        {verdict ? (
          <Check className="mt-0.5 size-4 flex-none text-good" strokeWidth={3} aria-hidden />
        ) : (
          <Eye className="mt-0.5 size-4 flex-none text-dim" aria-hidden />
        )}
        <span>
          {own === null ? (
            <Trans>The best move was {best}.</Trans>
          ) : verdict?.best ? (
            <Trans>{own} is the best move.</Trans>
          ) : (
            <Trans>
              {own} works. The engine likes {best} a little more.
            </Trans>
          )}
        </span>
      </p>

      <div ref={box} className="flex flex-col">
        {lines.map((line, index) => (
          <Line
            key={line.key}
            id={lineId(line.key)}
            pv={line.pv}
            score={line.score}
            tag={line.tag}
            fen={fen}
            ply={mistake.ply}
            top={index === 0}
            previewPly={previewLine === lineId(line.key) ? previewPly : null}
            scrub={prefs.scrub}
            onHover={(hover) => {
              setHovered(hover?.line ?? null)
              onHoverLine(hover)
            }}
            onPlayLine={onPlayLine}
          />
        ))}
      </div>
      {peek && replay ? (
        <PeekBoard
          fen={peek}
          caption={peekCaption(replay, prefs, state, mistake.ply + offset, notate)}
          orientation={orientation}
        />
      ) : null}

      <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-label text-dim">
        {kind ? <span>{kind}</span> : null}
        <span>
          <Trans>The game move cost {cost} win chance</Trans>
        </span>
        {spent ? (
          <span>
            <Trans>Played in {spent}</Trans>
          </span>
        ) : null}
      </p>

      <div className="flex items-center gap-1.5">
        <Button variant="secondary" size="sm" onClick={onTryAgain}>
          <RotateCcw aria-hidden />
          <Trans>Try again</Trans>
        </Button>
        <div className="flex-1" />
        <Button size="sm" onClick={onNext}>
          {last ? (
            <Trans comment="Button in Retry mistakes that ends on the result of the round">
              Summary
            </Trans>
          ) : (
            <Trans comment="Button in Retry mistakes that goes to the next mistake">Next</Trans>
          )}
          <ArrowRight aria-hidden />
        </Button>
      </div>
    </div>
  )
}

/**
 * The preview's name for a line of the answer, in the engine pane's own scheme (`run:1`): the
 * book beside this strip previews through the same hook.
 */
function lineId(key: string): string {
  return `retry:${key}`
}

/** One line of the answer, drawn and pointed at as the engine pane's own are. */
function Line({
  id,
  pv,
  score,
  tag,
  fen,
  ply,
  top,
  previewPly,
  scrub,
  onHover,
  onPlayLine,
}: {
  id: string
  pv: string[]
  score: Score | null
  tag: string
  fen: string
  ply: number
  top: boolean
  /** The ply the preview stands on within this line, or null when it is elsewhere. */
  previewPly: number | null
  /** Whether pointing at a move takes the board there: the reader's own setting. */
  scrub: boolean
  onHover: (hover: HoveredLine | null) => void
  onPlayLine: (pv: string[], index: number) => void
}) {
  const sans = sanLine(fen, pv, LINE_PLIES)
  return (
    <div
      onMouseEnter={() => onHover({ line: id, ply: null, pv })}
      onMouseLeave={() => onHover(null)}
      className="-mx-1 flex items-baseline gap-1.5 rounded-md px-1 py-[0.1875rem] hover:bg-raised"
    >
      <span
        className={cn(
          'min-w-[3.25rem] flex-none rounded-sm px-1 py-px text-right font-mono text-label font-semibold tabular',
          top ? 'bg-cell-strong text-ink-2' : 'bg-cell text-body-3',
        )}
      >
        {formatScore(score)}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1 gap-y-0.5">
        {sans.map((san, index) => (
          <span key={`${index}-${san}`} className="inline-flex items-baseline gap-1">
            <PlyNumber ply={ply + index} first={index === 0} />
            <MoveButton
              san={san}
              ply={index + 1}
              className={cn(
                top ? 'text-ink' : 'text-body',
                // Where the preview stands, and what it has walked past.
                previewPly !== null && index + 1 === previewPly
                  ? 'bg-selected text-accent-teal'
                  : previewPly !== null && index + 1 < previewPly
                    ? 'text-faint-2'
                    : null,
              )}
              onHoverPly={scrub ? (at) => onHover({ line: id, ply: at, pv }) : undefined}
              onPlay={() => onPlayLine(pv, index)}
            />
          </span>
        ))}
      </div>
      <Readout className="flex-none">{tag}</Readout>
    </div>
  )
}

function Summary({
  round,
  onOpen,
  onMissedAgain,
  onIncludeMistakes,
  written,
  finish,
}: RetryBarProps) {
  const { i18n } = useLingui()
  const notate = useNotation()
  const plyLabel = usePlyLabel()
  const label = useOutcomeLabel()
  const { found, first, total } = roundScore(round)
  const missed = missedIndices(round).length
  /** Only blunders were asked for, and this game has mistakes alone. */
  const leftOut = total === 0 ? round.mistakes.length : 0
  const noted = askedIndices(round).filter((index) => written.has(round.mistakes[index]!.ply)).length

  return (
    <div className={BODY}>
      <p role="status" aria-live="polite" className="text-lead text-ink">
        {leftOut > 0 ? (
          <Trans>There is no blunder of yours to retry in this game.</Trans>
        ) : total === 0 ? (
          <Trans>There is no mistake or blunder of yours to retry in this game.</Trans>
        ) : first > 0 ? (
          <Trans>
            You found a good move in {found} of {total} positions, {first} at the first try.
          </Trans>
        ) : (
          <Trans>
            You found a good move in {found} of {total} positions.
          </Trans>
        )}
      </p>

      {noted > 0 ? (
        <p className="text-data text-dim">
          <Trans>You wrote a note on {noted}.</Trans>
        </p>
      ) : null}

      {total > 0 ? (
        <div className="flex max-h-56 min-h-0 flex-col overflow-y-auto">
          {askedIndices(round).map((index) => {
            const mistake = round.mistakes[index]!
            const outcome = round.answers[index]?.outcome ?? 'skipped'
            const mark = OUTCOME_ICON[outcome]
            return (
              <button
                key={mistake.ply}
                type="button"
                onClick={() => onOpen(index)}
                className={cn(
                  ROW,
                  'flex items-center gap-2.5 border-b border-hairline px-1 py-1.5 text-left text-data last:border-b-0',
                )}
              >
                <mark.icon
                  className={cn('size-3.5 flex-none', mark.className)}
                  strokeWidth={3}
                  aria-hidden
                />
                <span className="min-w-16 flex-none font-mono text-ink">
                  {plyLabel(mistake.ply)}
                  {notate(mistake.san)}
                </span>
                <span className="min-w-0 flex-1 truncate text-soft">
                  {/* The reader's own words say more than the kind does. A skipped mistake has not been answered, so its kind is still a hint. */}
                  {written.get(mistake.ply) ||
                    (outcome === 'skipped' ? null : errorKindLabel(mistake.kind, i18n))}
                </span>
                <span className="flex-none text-dim">{label(outcome)}</span>
              </button>
            )
          })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {missed > 0 ? (
          <Button variant="secondary" size="sm" onClick={onMissedAgain}>
            <RotateCcw aria-hidden />
            <Plural
              value={missed}
              one="Retry the one you missed"
              other="Retry the # you missed"
            />
          </Button>
        ) : null}
        {leftOut > 0 ? (
          <Button variant="secondary" size="sm" onClick={onIncludeMistakes}>
            <Plural
              value={leftOut}
              one="Retry the one mistake"
              other="Retry the # mistakes"
            />
          </Button>
        ) : null}
        <div className="flex-1" />
        {finish}
      </div>
    </div>
  )
}
