import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Fragment, useEffect, useRef, useState } from 'react'

import { MiniBoard } from '@/components/board/MiniBoard'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  formatNps,
  formatVariation,
  isFinished,
  liveLineId,
  type StreamSessionApi,
} from '@/lib/analysis'
import { ApiError } from '@/lib/api/client'
import type { StreamEndReason, StreamLine } from '@/lib/api/types'
import { cachedReplay, canStep, peekCaption, peekFen } from '@/lib/board/linePreview'
import { useLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import type { HoveredLine } from '@/lib/board/useLinePreview'
import { formatNodes, formatScore } from '@/lib/chess/evaluation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { WHEEL_STEP } from '@/lib/board/wheelStep'
import { localMachineName } from '@/lib/engines/hosts'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { cn } from '@/lib/utils'

import { AnalysisControls, displayEngine } from './AnalysisControls'
import { LinePreviewRowChip } from './LinePreviewSettings'

// What a hovered line *is* belongs to the preview, not to the panel that reports one, so
// the type lives beside the hook that consumes it — and is re-exported here because this
// is where a caller reads it off the prop.
export type { HoveredLine }

export interface InfiniteAnalysisPanelProps {
  /** The hook's whole surface; the panel renders, it never fetches. */
  stream: StreamSessionApi
  /**
   * The position the lines are read from — SAN needs it.
   */
  fen: string | null
  /** For numbering the variation; omitted numbers from move 1. */
  ply?: number | null
  /**
   * Pointing at a line offers its first move in UCI, so a surface with a board of its own
   * can preview it as an arrow; leaving a line offers `null`. Surfaces that draw nothing
   * pass nothing.
   */
  onHoverMove?: (uci: string | null) => void
  /** The line being pointed at, for a surface that draws a whole-line preview. */
  onHoverLine?: (state: HoveredLine | null) => void
  /** A wheel step along the previewed line: +1 forwards, -1 back. */
  onStepPreview?: (delta: number) => void
  /** A token clicked — enter the line, the same call `MaiaPanel` makes. */
  onPlayLine?: (ucis: string[], index: number) => void
  /** The preview's effective line and ply, handed back so the tokens can show where it is. */
  previewLine?: string | null
  previewPly?: number | null
  /** Which way up the peek board is drawn — the surface's own board, not the engine's. */
  orientation?: 'white' | 'black'
  className?: string
}

/**
 * The PV as one span per move rather than as one string.
 *
 * The numbering is `formatVariation`'s, restated here because that function joins its moves
 * into a single text node and the row needs them apart: a token is what the pointer names,
 * what a click enters, and what the preview dims as it walks past. The move numbers stay
 * plain text — they are punctuation between moves, not moves.
 */
function LineTokens({
  sans,
  ply,
  previewPly,
  onHoverPly,
  onPlay,
}: {
  sans: string[]
  ply: number | null | undefined
  /** The ply the preview stands on within *this* line, or null when it is elsewhere. */
  previewPly: number | null
  onHoverPly?: (at: number | null) => void
  onPlay?: (index: number) => void
}) {
  const notate = useNotation()
  const start = typeof ply === 'number' && ply >= 0 ? ply : 0
  return (
    <>
      {sans.map((san, offset) => {
        const at = start + offset
        const number =
          at % 2 === 0
            ? `${Math.floor(at / 2) + 1}.`
            : offset === 0
              ? `${Math.floor(at / 2) + 1}…`
              : null
        const k = offset + 1
        return (
          <Fragment key={k}>
            {offset > 0 ? ' ' : null}
            <span className="whitespace-nowrap">
              {number ? <span className="text-meta text-dim-2">{number}</span> : null}
              <span
                data-ply={k}
                role={onPlay ? 'button' : undefined}
                tabIndex={onPlay ? 0 : undefined}
                onMouseEnter={onHoverPly ? () => onHoverPly(k) : undefined}
                // Off a token and back into the row: the row's own state, not the row's
                // `mouseleave`, which only fires when the pointer leaves the row entirely.
                onMouseLeave={onHoverPly ? () => onHoverPly(null) : undefined}
                onClick={onPlay ? () => onPlay(offset) : undefined}
                onKeyDown={
                  onPlay
                    ? (event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return
                        event.preventDefault()
                        onPlay(offset)
                      }
                    : undefined
                }
                className={cn(
                  // No padding on the marked token: a background that widened as the
                  // preview walked would shove the rest of the line along under the pointer.
                  'rounded-sm',
                  previewPly !== null && k === previewPly
                    ? 'bg-selected text-accent-teal'
                    : previewPly !== null && k < previewPly
                      ? 'text-faint-2'
                      : null,
                  onPlay ? 'cursor-pointer hover:text-ink' : null,
                )}
              >
                {notate(san)}
              </span>
            </span>
          </Fragment>
        )
      })}
    </>
  )
}

/**
 * The end reasons the panel offers a way out of, in words rather than in wire vocabulary.
 *
 * A descriptor rather than a string, because this is module level: the sentence is resolved
 * where it is drawn, against whatever catalog is loaded then.
 *
 * `where` is the runner it ran on; null is this machine, which cannot go away on its own.
 */
function reasonSentence(reason: StreamEndReason, where: string | null): MessageDescriptor {
  switch (reason) {
    case 'runner_gone':
      return where === null ? msg`The search ended.` : msg`${where} went away mid-search.`
    case 'engine_failed':
      // Its own sentence for this machine, not the word filled in: German declines it.
      return where === null
        ? msg`The engine on this machine stopped mid-search.`
        : msg`The engine on ${where} stopped mid-search.`
    case 'idle':
      return msg`The search was closed for sitting idle.`
    default:
      return msg`The search ended.`
  }
}

/**
 * Where the search runs: a readout, so a borderless tint at most (a border would make it a
 * chip, and a chip is something to press). The local host is named as the Engines page
 * names it, not "local".
 */
function HostChip({ runner, localName }: { runner: string | null; localName: string }) {
  return runner === null ? (
    <span
      data-testid="infinite-analysis-host"
      className="flex-none rounded-sm bg-chip-neutral px-1.5 py-px text-meta text-dim"
    >
      {localName}
    </span>
  ) : (
    <span
      data-testid="infinite-analysis-host"
      className="inline-flex min-w-0 items-center gap-1 rounded-sm bg-chip-neutral px-1.5 py-px text-meta text-soft"
    >
      <span className="size-1 flex-none rounded-full bg-accent-teal" />
      <span className="truncate" title={runner}>{runner}</span>
    </span>
  )
}

/**
 * The controls sit under the lines, not over them: the lines are what the panel is for, and
 * a row that changes height as engines and hosts arrive would otherwise keep shoving them
 * down the page.
 */
function ControlsFooter({
  stream,
  fen,
}: {
  stream: StreamSessionApi
  fen: string | null
}) {
  return (
    <div className="flex flex-none items-center border-t border-hairline px-3 py-2">
      <AnalysisControls stream={stream} fen={fen} className="w-full" />
    </div>
  )
}

/** Who is searching: the phase as a dot, the engine's name and the host it runs on. */
function LiveSearchStatus({ stream }: { stream: StreamSessionApi }) {
  const { t } = useLingui()
  const { phase, session } = stream
  const localName = localMachineName(useRuntimeCapabilities().remote_runners)
  return (
    <>
      {/* Green is alive (the status dot's grammar): running pulses, opening waits, an error
          is red, and off is the quiet edge. */}
      <span
        className={cn(
          'size-1.5 flex-none rounded-full',
          phase === 'running'
            ? 'animate-pulse bg-good'
            : phase === 'opening'
              ? 'bg-mistake'
              : phase === 'error'
                ? 'bg-blunder'
                : 'bg-edge-strong',
        )}
      />
      <span
        data-testid="infinite-analysis-engine"
        title={session?.engine}
        className="max-w-[45%] flex-none truncate text-label font-semibold text-ink"
      >
        {session ? displayEngine(session.engine, session.runner ?? null) : t`Live analysis`}
      </span>
      {session ? <HostChip runner={session.runner ?? null} localName={localName} /> : null}
    </>
  )
}

/**
 * Depth, nodes and speed, as three short mono readouts against whatever they are placed
 * beside. `data-testid` stays on the group: it is what a test asks for when it wants to
 * know the runner's name is reported once and not twice.
 */
export function LiveSearchMeta({ stream }: { stream: StreamSessionApi }) {
  const { snapshot } = stream
  // Named here rather than in the readout below, because the identifier is the placeholder
  // a translator sees in "{nodes} nodes".
  const nodes = snapshot?.nodes ? formatNodes(snapshot.nodes) : null
  return (
    <div className="flex min-w-0 flex-none items-center gap-2" data-testid="infinite-analysis-meta">
      {/* The readouts leave in reverse order of use when the strip around them is a
          container too narrow for everything (the engine pane's title, `MaiaPanel`): speed
          first, then nodes, then depth. They are what a glance can do without; the switch
          at the end of that strip is not. Outside a container these never apply. */}
      {snapshot?.depth ? (
        <span className="flex-none whitespace-nowrap font-mono text-meta text-dim @max-[24rem]:hidden">
          d{snapshot.depth}
        </span>
      ) : null}
      {nodes ? (
        <span className="flex-none whitespace-nowrap font-mono text-meta text-dim @max-[30rem]:hidden">
          <Trans>{nodes} nodes</Trans>
        </span>
      ) : null}
      {snapshot?.nps ? (
        <span className="flex-none whitespace-nowrap font-mono text-meta text-dim @max-[36rem]:hidden">
          {formatNps(snapshot.nps)}
        </span>
      ) : null}
    </div>
  )
}

export interface LiveSearchLinesProps extends Omit<InfiniteAnalysisPanelProps, 'className'> {
  /**
   * Whether these rows draw the peek board themselves, hanging off the hovered row. Off,
   * the host draws it from `onHovered` — the game page's engine pane is a scroll container,
   * which clips anything a row inside it positions outside itself, so the board has to hang
   * off the pane instead (`MaiaPanel`).
   */
  peek?: boolean
  /** A row the pointer entered or left, by its `liveLineId` — for a host that draws the peek. */
  onHovered?: (id: string, over: boolean) => void
  className?: string
}

/**
 * What the search has to say for itself when it is not simply running: the offer to resume
 * when a session ended, the error that left the switch off, another window having taken it.
 *
 * Its own component because the game's engine pane shows the stored lines while Live is off,
 * which is exactly when most of these arrive: there they stand over those lines
 * (`MaiaPanel`), and a switch that went back by itself is never left unexplained.
 *
 * A refused engine comes with the others to search on. The pick is remembered and the game
 * page's picker is drawn only while Live is on, so without them an engine that cannot start
 * would be asked again on every press, with no way there to choose another. The one that was
 * refused is the refusal's to name: with no pick the server took the analysis role's engine,
 * and offering that one again would only be refused again.
 */
export function LiveSearchNotice({ stream }: { stream: StreamSessionApi }) {
  const { i18n } = useLingui()
  const { enabled, phase, session, offer, error, note } = stream
  // Only where the engine is what was refused: the limit on open searches holds for all of them.
  const refusal =
    !enabled && error instanceof ApiError && error.error === 'stream_unavailable' ? error : null
  const refused = refusal?.engineId ?? stream.engineId
  const others = refusal
    ? stream.engines.filter((host) => host.streams && host.engineId !== refused)
    : []
  // A face too: a ghost *text* button is not a control the grammar allows.
  const dismiss = (
    <Button variant="secondary" size="xs" onClick={stream.dismiss} className="flex-none">
      <Trans>Dismiss</Trans>
    </Button>
  )

  return (
    <>
      {offer ? (
        <div className="mx-1.5 mb-1.5 rounded-md border border-mistake/28 bg-mistake/5 px-2.5 py-2">
          <p className="text-data text-mistake">
            {i18n._(reasonSentence(offer.reason, session?.runner ?? null))}
          </p>
          {offer.error ? (
            <p className="mt-1 font-mono text-meta text-mistake/80">{offer.error}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {offer.candidates.map((host) => {
              const engine = host.name
              return (
                <Button
                  key={host.engineId}
                  variant="secondary"
                  size="xs"
                  onClick={() => stream.resume(host.engineId)}
                >
                  <Trans>Resume on {engine}</Trans>
                </Button>
              )
            })}
            {dismiss}
          </div>
        </div>
      ) : null}

      {/* The app's one error box: the message in body text inside a red frame, so a failure
          reads as a failure without a paragraph of red to squint through. It can be put down
          once the search is off; while it runs, the error is why the lines do not come. */}
      {phase === 'error' && error ? (
        <div className="bb-error mx-1.5 mb-1.5 flex flex-wrap items-start gap-2">
          <p className={cn('min-w-0 break-words', others.length > 0 ? 'basis-full' : 'flex-1')}>
            {error.message}
          </p>
          {others.map((host) => {
            const engine = host.name
            return (
              <Button
                key={host.engineId}
                variant="secondary"
                size="xs"
                onClick={() => stream.resume(host.engineId)}
              >
                <Trans>Search on {engine}</Trans>
              </Button>
            )
          })}
          {enabled ? null : dismiss}
        </div>
      ) : null}

      {phase === 'off' && !offer && note ? (
        <div className="mx-1.5 mb-1.5 flex items-start gap-2 px-1.5">
          <p className="min-w-0 flex-1 text-label text-dim">{note}</p>
          {dismiss}
        </div>
      ) : null}
    </>
  )
}

/**
 * The search's rows, with whatever it has to say over them (`LiveSearchNotice`), the idle
 * line before anything ran, and a line of its own where the game is over: there the switch
 * stays on and nothing is searched, which must not look like an engine that says nothing.
 *
 * The scores are White-relative, like every other evaluation the app draws — the stored
 * run's rows included, which is the whole reason `streamModel` flips what the engine reports.
 *
 * Three gestures point at a line, and they stay separate because they ask different
 * questions. The **row** asks where the line goes, and answers for the whole line at once;
 * a **token** asks what the position looks like after that one move, so it names a ply the
 * row cannot; the **wheel** walks that ply along without the pointer having to hit each
 * token in turn. Folding them together would lose the difference: a row-only preview cannot
 * say "here", and a token-only one cannot say "all of it". The rows only report them —
 * what any of them draws is the surface's business, which is why they leave as callbacks
 * and the preview's position comes back as `previewLine` / `previewPly`.
 */
export function LiveSearchLines({
  stream,
  fen,
  ply,
  onHoverMove,
  onHoverLine,
  onStepPreview,
  onPlayLine,
  previewLine,
  previewPly,
  orientation = 'white',
  peek: drawPeek = true,
  onHovered,
  className,
}: LiveSearchLinesProps) {
  const { t } = useLingui()
  const { phase, snapshot, offer } = stream
  const lines: StreamLine[] = [...(snapshot?.lines ?? [])].sort((a, b) => a.multipv - b.multipv)
  const prefs = useLinePreviewPrefs()
  const notate = useNotation()

  // Which row the pointer is in. The preview's own position comes back from the surface,
  // but the wheel and the peek popover need to know where the pointer *is* right now, and
  // a surface that draws nothing still never gets asked.
  const [hovered, setHovered] = useState<number | null>(null)

  // Wheeling over the lines steps the preview: down is forwards, as everywhere else. Bound
  // by hand and non-passive for the same reason as `BoardPanel` — a passive listener cannot
  // keep the page from scrolling out from under the gesture — and bound once, so the live
  // values sit behind a ref rather than in the listener's closure.
  const linesRef = useRef<HTMLDivElement>(null)
  const stepping = useRef({ hovered, prefs, onStepPreview })
  useEffect(() => {
    stepping.current = { hovered, prefs, onStepPreview }
  })
  const travel = useRef(0)
  // A live search reports its MultiPV ranks independently, so a fresh snapshot may carry
  // only the first one or two. Geometry follows the user's selection, not that transient
  // payload: every requested rank owns a slot before the engine has filled it.
  const slotCount = stream.enabled ? stream.multipv : lines.length
  const slots = Array.from(
    { length: slotCount },
    (_, index) => lines.find((line) => line.multipv === index + 1) ?? null,
  )
  const showLines = slots.length > 0

  useEffect(() => {
    const node = linesRef.current
    if (!node) return
    function onWheel(event: WheelEvent) {
      // A pinch-zoom is a wheel event too, and is not a request for the next ply.
      if (event.ctrlKey) return
      const { hovered: row, prefs: current, onStepPreview: step } = stepping.current
      // Nothing to step: the page scrolls the way it always did, so a reader who has the
      // preview switched off never notices the panel took an interest in the wheel.
      if (row === null || !step || !canStep(current)) return
      event.preventDefault()
      // `deltaMode` is lines or pages on some browsers; both become rough pixels.
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
      const delta = event.deltaY * scale
      if (delta === 0) return
      // Turning round mid-gesture starts its own count rather than paying off the old one.
      if (delta > 0 !== travel.current > 0) travel.current = 0
      travel.current += delta
      if (Math.abs(travel.current) < WHEEL_STEP) return
      const direction = travel.current > 0 ? 1 : -1
      travel.current = 0
      step(direction)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [showLines])

  if (phase === 'off' && !offer) {
    return (
      <div className={className}>
        <div className="flex items-center gap-2 px-3 py-2.5">
          <span className="size-1.5 flex-none rounded-full bg-edge-strong" />
          <span className="text-data text-dim">
            {stream.enabled && fen && isFinished(fen) ? (
              <Trans>The game is over here, so there is nothing to search.</Trans>
            ) : (
              <Trans>Analyse this position continuously.</Trans>
            )}
          </span>
        </div>
        <LiveSearchNotice stream={stream} />
      </div>
    )
  }

  return (
    <div className={className}>
      <LiveSearchNotice stream={stream} />

      {showLines ? (
        <div
          ref={linesRef}
          data-testid={
            lines.length === 0 && (phase === 'opening' || phase === 'running')
              ? 'infinite-analysis-pending'
              : 'infinite-analysis-lines'
          }
          className="flex flex-col px-1.5 pb-1.5 font-mono text-data"
        >
          {slots.map((line, index) => {
            if (line === null) {
              return (
                <div
                  key={`pending-${index + 1}`}
                  className="flex h-[1.625rem] items-center px-1.5"
                >
                  <Skeleton className="h-4 w-full" />
                </div>
              )
            }
            // One replay per line, memoised on the position and the PV: the tokens, the peek
            // board and the surface's own preview all want the same walk, and a live engine
            // hands the panel a new snapshot several times a second.
            const replay = fen ? cachedReplay(fen, line.pv) : null
            const sans = replay?.moves.map((move) => move.san) ?? []
            // A position chessops will not replay still has something true to show: the
            // engine's own UCI. Better a row of `e2e4 e7e5` than a blank one — and no
            // tokens, because there is no ply behind them to point at.
            const text = sans.length > 0 ? notate(formatVariation(ply, sans)) : line.pv.join(' ')
            // The preview's ply counts for this row only where the preview is on this row;
            // on any other it stands nowhere, and the tokens say so by staying plain.
            const id = liveLineId(line.multipv)
            const at = previewLine === id ? (previewPly ?? null) : null
            const state = { line: id, ply: at }
            // Peek draws beside the row instead of on the board, so it is the panel's own
            // job — and only while this row is the one under the pointer.
            const peeking =
              drawPeek && replay && prefs.row === 'peek' && onHoverLine && hovered === line.multipv
                ? replay
                : null
            const peek = peeking ? peekFen(peeking, prefs, state) : null
            const caption = peeking ? peekCaption(peeking, prefs, state, ply ?? 0, notate) : null
            return (
              <div
                key={line.multipv}
                data-testid="infinite-analysis-line"
                onMouseEnter={() => {
                  setHovered(line.multipv)
                  onHovered?.(id, true)
                  onHoverMove?.(line.pv[0] ?? null)
                  onHoverLine?.({ line: id, ply: null, pv: line.pv })
                }}
                onMouseLeave={() => {
                  setHovered((row) => (row === line.multipv ? null : row))
                  onHovered?.(id, false)
                  onHoverMove?.(null)
                  onHoverLine?.(null)
                }}
                className="relative flex h-[1.625rem] items-center gap-[0.5625rem] rounded-md px-1.5 hover:bg-raised"
              >
                <span
                  className={cn(
                    'min-w-11 rounded-sm px-1.5 py-0.5 text-right text-label font-semibold tabular',
                    line.multipv === 1 ? 'bg-cell-strong text-ink-2' : 'bg-cell text-body-3',
                  )}
                >
                  {formatScore({ cp: line.cp, mate: line.mate })}
                </span>
                <span
                  data-testid="infinite-analysis-pv"
                  // The top line is the one being read, so `ink`; the others `body`.
                  className={cn('flex-1 truncate', line.multipv === 1 ? 'text-ink' : 'text-body')}
                  title={text || undefined}
                >
                  {sans.length > 0 ? (
                    <LineTokens
                      sans={sans}
                      ply={ply}
                      previewPly={at}
                      // A token names a ply, which is only worth reporting where something
                      // scrubs to it; without that the row's own answer stands.
                      onHoverPly={
                        onHoverLine && prefs.scrub
                          ? (k) => onHoverLine({ line: id, ply: k, pv: line.pv })
                          : undefined
                      }
                      onPlay={onPlayLine ? (index) => onPlayLine(line.pv, index) : undefined}
                    />
                  ) : (
                    text || '—'
                  )}
                </span>
                {peek ? (
                  // Above the row, not below it: on the live page this panel hangs off the
                  // bottom of a column that clips what overflows it, so a board drawn
                  // downwards would be cut in half by the edge of the window.
                  // `pointer-events-none`, so walking along the tokens never lands on the
                  // popover and takes the hover — the row's own state has to survive it.
                  <div className="pointer-events-none absolute bottom-full right-1.5 z-20 mb-1 flex flex-col items-center gap-1 rounded-md border border-edge bg-elevated p-1.5 shadow-lg">
                    <MiniBoard
                      fen={peek}
                      orientation={orientation}
                      size="7.5rem"
                      label={t`Peek at the line`}
                    />
                    {caption ? (
                      <span className="font-mono text-meta text-dim">{caption}</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/**
 * What the engine is finding *now* in the position on the board, as a panel of its own:
 * the status line, the rows, and the controls under them.
 *
 * The live page's shape. The game page does not use it: there the same rows take the place
 * of the stored run's in one pane while Live is on (`MaiaPanel`), because a run says what an
 * analysis pass concluded about a move that was played and a search says what it is
 * concluding about the position now — two claims about one position, which read better
 * switched between than stacked four rows apart.
 */
export function InfiniteAnalysisPanel({ className, ...props }: InfiniteAnalysisPanelProps) {
  const { stream, fen } = props
  const { phase, offer } = stream

  // The workspace's foot: chrome rather than canvas, and ruled off from the pane above it
  // in the same weight as every other boundary on the screen — a status strip along the
  // bottom edge of the window, the way a desktop tool parks one.
  const shell = cn('flex flex-none flex-col border-t border-edge-strong bg-panel', className)

  return (
    <section className={shell} data-testid="infinite-analysis">
      {phase === 'off' && !offer ? null : (
        <div className="px-3 pb-2 pt-2.5" data-testid="infinite-analysis-header">
          <div className="flex min-w-0 items-center gap-2">
            <LiveSearchStatus stream={stream} />
            <div className="flex-1" />
            {/*
              Depth, nodes and speed ride on the header line rather than on a row of their
              own: three short mono readouts against an engine name, and a second row was
              spending a line's height on a gap.
            */}
            <LiveSearchMeta stream={stream} />
            {/*
              What pointing at a line does, on a surface that previews lines at all: the
              same eye the game page's engine pane carries, beside the rows it governs.
              Compact, because the readouts before it leave no room for the word.
            */}
            {props.onHoverLine ? <LinePreviewRowChip compact /> : null}
          </div>
        </div>
      )}
      <LiveSearchLines {...props} />
      <ControlsFooter stream={stream} fen={fen} />
    </section>
  )
}
