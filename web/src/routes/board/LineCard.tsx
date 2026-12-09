/**
 * The board's one line: every move of it, and the four steps along it.
 *
 * The board holds a line, not a tree (`services.live`), so this is a flat run of moves
 * rather than the game screen's table: the moves played up to the board, then the ones a
 * step back left ahead of it — still listed, so it is plain that → brings them back, and a
 * click on any of them goes straight there. The current move wears the move list's current
 * look (the selection fill and its ring), as the replay card's do.
 *
 * ⏮ ◀ ▶ ⏭ are one "do one of these" group in the card's head, the way the transport sits in
 * a pane's title strip elsewhere. ← and → do the same from the keyboard (`BoardPage`).
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'

import { ButtonGroup, ButtonGroupItem } from '@/components/ui/button-group'
import type { LiveState } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { cn } from '@/lib/utils'

import { lineMoveLabel } from './live'

export function LineCard({
  state,
  pending,
  onGo,
}: {
  state: LiveState | undefined
  /** A step is on its way: the transport waits for it rather than stacking a second. */
  pending: boolean
  /** Go to `cursor` moves from the line's start. */
  onGo: (cursor: number) => void
}) {
  const { t } = useLingui()
  const notate = useNotation()
  const moves = state?.active ? (state.line_moves ?? []) : []
  const cursor = state?.active ? (state.line_cursor ?? 0) : 0
  const atStart = cursor === 0
  const atEnd = cursor >= moves.length

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-data font-semibold text-ink">
          <Trans>Moves</Trans>
        </h2>
        <ButtonGroup label={t`Move navigation`} size="xs">
          <ButtonGroupItem
            aria-label={t`Back to the start`}
            title={t`Back to the start`}
            disabled={pending || atStart}
            onClick={() => onGo(0)}
          >
            <ChevronsLeft aria-hidden className="size-3.5" />
          </ButtonGroupItem>
          <ButtonGroupItem
            aria-label={t`Take back`}
            title={atStart ? t`Already at the start` : t`Take back (←)`}
            disabled={pending || atStart}
            onClick={() => onGo(cursor - 1)}
          >
            <ChevronLeft aria-hidden className="size-3.5" />
          </ButtonGroupItem>
          <ButtonGroupItem
            aria-label={t`Forward`}
            title={atEnd ? t`Nothing ahead` : t`Forward (→)`}
            disabled={pending || atEnd}
            onClick={() => onGo(cursor + 1)}
          >
            <ChevronRight aria-hidden className="size-3.5" />
          </ButtonGroupItem>
          <ButtonGroupItem
            aria-label={t`To the end`}
            title={t`To the end`}
            disabled={pending || atEnd}
            onClick={() => onGo(moves.length)}
          >
            <ChevronsRight aria-hidden className="size-3.5" />
          </ButtonGroupItem>
        </ButtonGroup>
      </div>
      {moves.length === 0 ? (
        <p className="text-label leading-[1.5] text-dim">
          <Trans>Play a move on the board, or set up a position from a FEN or a PGN.</Trans>
        </p>
      ) : (
        <div className="flex max-h-48 flex-wrap gap-1 overflow-y-auto" aria-label={t`Line`}>
          {moves.map((move, index) => {
            const current = index === cursor - 1
            return (
              <button
                type="button"
                key={`${index}-${move.uci}`}
                aria-current={current ? 'step' : undefined}
                disabled={pending}
                className={cn(
                  'rounded-sm px-1.5 py-1 font-mono text-data transition-colors',
                  current
                    ? 'bg-selected text-bright ring-1 ring-accent-teal/55 ring-inset'
                    : index < cursor
                      ? 'text-soft hover:bg-raised hover:text-ink'
                      : // Ahead of the board: still there, and dimmer, until → or a click.
                        'text-faint hover:bg-raised hover:text-ink',
                )}
                onClick={() => onGo(index + 1)}
              >
                {lineMoveLabel(state?.root_fen, index, notate(move.san))}
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
