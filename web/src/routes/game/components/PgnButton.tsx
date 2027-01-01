import { useLingui } from '@lingui/react/macro'
import { Check, Copy, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { copyPending, copyText } from '@/lib/clipboard'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

import { PANE_TOOL } from './paneTabs'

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
 * work". At most one of these is mounted at any width: the title strip's, the phone header's
 * or, on the Board, the one over its moves. None is while the game's moves are folded away or
 * behind another tab, and there a toast says it instead (`usePgnKey`).
 */
export const PGN_BUTTON_ID = 'game-pgn-copy'

/**
 * What the button copies: the text, or where to get it. A game in the library is asked for from
 * the server when the button is pressed, since only that knows the notes as they are then, and
 * the Board for the same reason: its moves are the server's.
 */
export type PgnSource = string | (() => Promise<string>)

/** Rejects where the text could not be had, and answers false where it found no clipboard. */
function copyPgn(pgn: PgnSource): Promise<boolean> {
  return typeof pgn === 'string' ? copyText(pgn) : copyPending(pgn())
}

/** What `c` does: press the button, or copy with a toast while there is no button to press. */
export function usePgnKey(pgn?: PgnSource): () => void {
  const { t } = useLingui()
  return () => {
    const button = document.getElementById(PGN_BUTTON_ID)
    if (button) return button.click()
    if (!pgn) return
    copyPgn(pgn).then(
      (copied) =>
        copied ? toast.success(t`PGN copied`) : toast.error(t`No clipboard to copy to`),
      (error: unknown) => {
        const refusal = error instanceof Error ? error.message : String(error)
        toast.error(t`PGN not copied: ${refusal}`)
      },
    )
  }
}

/**
 * Copy the whole game as PGN. A file of its own because three places draw it: the move list's
 * title strip, the phone layout, which switches that strip off, and the Board.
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
      setState((await copyPgn(pgn!)) ? 'copied' : 'failed')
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
