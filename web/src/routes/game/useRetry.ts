/**
 * Retry mistakes on the game page: the round, and the part of it with a clock and an engine.
 *
 * The rules are `./retry.ts`. Two hooks rather than one, because the page needs them at two
 * different points. The round has to exist before anything is derived from the game's moves,
 * since it decides which of them may be seen; the judge can only run once the page has a board
 * and a live search to ask, and both of those are derived from the moves.
 *
 * A tried move stays on the board while it is being judged and comes off again when it is
 * not good enough. Three things follow from that:
 *
 * - **Every verdict waits a beat.** The stored run answers at once for the moves it looked at,
 *   and a piece that is put back in the frame it was dropped reads as a refused drag rather
 *   than as an answer.
 * - **A verdict for a move the board has left is dropped.** Stepping back or stopping while the
 *   engine thinks ends the question, so the judge is told whether the move is still up.
 * - **A move that could not be judged is not a miss.** No engine, a runner that went away, a
 *   search that says nothing: the reader is told and the try is not counted.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { liveTop, type StreamSessionApi, type StreamSnapshot } from '@/lib/analysis'
import type { StreamLine } from '@/lib/api/types'
import type { Thresholds } from '@/lib/runner/protocol'

import {
  currentMistake,
  goOn,
  goTo,
  scoredVerdict,
  startRound,
  withAnswerShown,
  withMissedAgain,
  withOnly,
  withRetry,
  withSkip,
  withTry,
  type RetryMistake,
  type RetryOnly,
  type RetryRound,
  type RetryVerdict,
} from './retry'

/** How long a verdict that is already known waits, so the move is seen on the board first. */
export const VERDICT_BEAT_MS = 450

/** Where a search has said enough: this deep, or a little less deep after a fair look. */
const DEPTH_ENOUGH = 18
const DEPTH_FAIR = 12
const FAIR_LOOK_MS = 2500

/** How long a search may take before whatever it has is used, or the try is given up. */
export const JUDGE_TIMEOUT_MS = 20_000

/** A move on the board, waiting for its verdict. */
export interface RetryPending {
  uci: string
  /** What is already known about it; null has the live search asked. */
  known: RetryVerdict | null
}

/** A move that could not be judged, and why if anybody said. */
export interface RetryProblem {
  uci: string
  reason: string | null
}

export interface Retry {
  round: RetryRound | null
  pending: RetryPending | null
  problem: RetryProblem | null
  start: (mistakes: RetryMistake[], only: RetryOnly) => void
  stop: () => void
  /** Ask about every mistake, or about the blunders alone. */
  narrow: (only: RetryOnly) => void
  /** Put a move up for judgement. The page puts it on the board. */
  attempt: (pending: RetryPending) => void
  settle: (verdict: RetryVerdict) => void
  fail: (reason: string | null) => void
  /** The board left the move before it was judged. */
  cancel: () => void
  toggleHint: () => void
  showAnswer: () => void
  skip: () => void
  tryAgain: () => void
  next: () => void
  open: (index: number) => void
  missedAgain: () => void
}

/**
 * The round and everything a button does to it.
 *
 * `place` stands the board on the game position after that many moves, off every line; null
 * only takes it off the line it is on. Every change of question goes through it, so the
 * question and the board cannot come apart.
 *
 * A mistake the reader found the move for is placed with that move played, and what follows it
 * as the rest of the line: taking a right answer back off the board reads as a wrong one. An
 * answer that was shown is not theirs to have played, so there the question stays up.
 */
export function useRetry(place: (count: number | null, line?: string[]) => void): Retry {
  const [round, setRound] = useState<RetryRound | null>(null)
  const [pending, setPending] = useState<RetryPending | null>(null)
  const [problem, setProblem] = useState<RetryProblem | null>(null)

  const apply = useCallback(
    (next: RetryRound | null) => {
      setRound(next)
      setPending(null)
      setProblem(null)
      const found = next && next.at !== null ? next.answers[next.at]?.verdict : null
      place(
        (next && currentMistake(next)?.ply) ?? null,
        found ? [found.uci, ...found.reply] : undefined,
      )
    },
    [place],
  )
  const change = useCallback(
    (step: (round: RetryRound) => RetryRound) => {
      if (round) apply(step(round))
    },
    [apply, round],
  )

  const start = useCallback(
    (mistakes: RetryMistake[], only: RetryOnly) => apply(startRound(mistakes, only)),
    [apply],
  )
  /** The board stays where it is: stopping is "let me look at the game from here". */
  const stop = useCallback(() => {
    setRound(null)
    setPending(null)
    setProblem(null)
    if (pending) place(null)
  }, [pending, place])

  const attempt = useCallback((next: RetryPending) => {
    setProblem(null)
    setPending(next)
  }, [])
  const settle = useCallback(
    (verdict: RetryVerdict) => change((current) => withTry(current, verdict)),
    [change],
  )
  const fail = useCallback(
    (reason: string | null) => {
      if (!pending) return
      setPending(null)
      setProblem({ uci: pending.uci, reason })
      place(null)
    },
    [pending, place],
  )
  const cancel = useCallback(() => setPending(null), [])

  return {
    round,
    pending,
    problem,
    start,
    stop,
    narrow: useCallback(
      (only: RetryOnly) => change((current) => withOnly(current, only)),
      [change],
    ),
    attempt,
    settle,
    fail,
    cancel,
    // The circle is drawn on the question, so asking for it goes back there.
    toggleHint: useCallback(
      () => change((current) => ({ ...current, hint: !current.hint })),
      [change],
    ),
    showAnswer: useCallback(() => change(withAnswerShown), [change]),
    skip: useCallback(() => change(withSkip), [change]),
    tryAgain: useCallback(() => change(withRetry), [change]),
    next: useCallback(() => change(goOn), [change]),
    open: useCallback(
      (index: number) => change((current) => goTo(current, index)),
      [change],
    ),
    missedAgain: useCallback(() => change(withMissedAgain), [change]),
  }
}

/** The search's first line, once it has looked long enough to be believed. */
export function settledLine(snapshot: StreamSnapshot | null): StreamLine | null {
  if (!snapshot) return null
  const depth = snapshot.depth ?? 0
  const looked = snapshot.timeMs ?? 0
  const enough = depth >= DEPTH_ENOUGH || (depth >= DEPTH_FAIR && looked >= FAIR_LOOK_MS)
  return enough ? liveTop(snapshot, snapshot.fen) : null
}

export interface RetryJudgeArgs {
  retry: Retry
  thresholds: Thresholds
  /** The move being judged is the one on the board, and nothing after it. */
  onBoard: boolean
  /** The page's own live search, which follows the board. */
  stream: Pick<StreamSessionApi, 'enabled' | 'setEnabled' | 'snapshot' | 'error' | 'note'>
}

/**
 * Gives the move on the board its verdict.
 *
 * It asks the page's live search rather than an endpoint of its own: that session already
 * works for a local engine, for one on another machine and for the tab's own Stockfish in the
 * demo, and it already follows the board, which is standing on exactly the position in
 * question. The page switches it on together with the move (see `playMove`), so on the first
 * render with a pending move a search that is off is one that was refused.
 */
export function useRetryJudge({ retry, thresholds, onBoard, stream }: RetryJudgeArgs): void {
  const { round, pending, settle, fail, cancel } = retry
  const mistake = round ? currentMistake(round) : null
  const { enabled, setEnabled, snapshot, error, note } = stream

  // Adjusted as the render sees it, the way React adjusts one state to another: the line went
  // away under the question, by a step back, a seek or another game.
  if (pending !== null && !onBoard) cancel()

  // The newest answers, for the two timers: neither should start over on every frame.
  const latest = useRef({ settle, fail, snapshot, mistake, thresholds })
  useEffect(() => {
    latest.current = { settle, fail, snapshot, mistake, thresholds }
  })

  const known = pending?.known ?? null
  useEffect(() => {
    if (!known) return
    const timer = setTimeout(() => latest.current.settle(known), VERDICT_BEAT_MS)
    return () => clearTimeout(timer)
  }, [known])

  const asked = pending !== null && pending.known === null ? pending.uci : null
  useEffect(() => {
    if (asked === null) return
    const timer = setTimeout(() => {
      const now = latest.current
      const top = now.snapshot ? liveTop(now.snapshot, now.snapshot.fen) : null
      if (top && now.mistake) {
        const score = { cp: top.cp, mate: top.mate }
        now.settle(scoredVerdict(now.mistake, asked, score, top.pv, now.thresholds))
      } else {
        now.fail(null)
      }
    }, JUDGE_TIMEOUT_MS)
    return () => {
      clearTimeout(timer)
      // Answered, given up or left: the search was for this move alone, and left running it
      // would go on to search the question itself.
      setEnabled(false)
    }
  }, [asked, setEnabled])

  useEffect(() => {
    if (asked === null || !mistake) return
    if (error || !enabled) {
      fail(error?.message ?? note)
      return
    }
    const top = settledLine(snapshot)
    if (!top) return
    const score = { cp: top.cp, mate: top.mate }
    settle(scoredVerdict(mistake, asked, score, top.pv, thresholds))
  }, [asked, enabled, error, fail, mistake, note, settle, snapshot, thresholds])
}
