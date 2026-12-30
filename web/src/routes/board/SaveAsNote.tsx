/**
 * "Save as note…" — the board, written down.
 *
 * Something happens on the board — a line the owner found, a position the assistant put up
 * — and this is where the thought about it goes. Useful with or without an assistant, so
 * it is always in the bar. `POST /notes {from_live: true}` snapshots
 * the board on the backend rather than here — its FEN, the game it is following and, off
 * the mainline, the departure as a kept line — so the note is pinned to what was actually
 * on the board at that instant and not to whatever this tab last received.
 *
 * Without a game there is nothing to keep a line with, and the note would hold the last
 * position and not a word of how it came about. So the moves are put in the box, to be
 * written around or taken out: they are the note's text like any other.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Loader2, StickyNote } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { Textarea } from '@/components/ui/textarea'
import { useSaveNote } from '@/lib/api/queries'
import { commitsOnEnter } from '@/lib/ui/shortcuts'

export interface SaveAsNoteProps {
  /** Nothing on the board is nothing to save — the backend would have no position. */
  active: boolean
  /** The moves up to the board as text, or null while it follows a game, which keeps them.
   *  In the reader's notation: from here on it is their own text, not a move of the store. */
  moves: string | null
}

export function SaveAsNote({ active, moves }: SaveAsNoteProps) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  /** What the box was filled with, to tell the moves from what the owner has written. */
  const [filled, setFilled] = useState('')
  const [saved, setSaved] = useState<number | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const save = useSaveNote()
  const { t } = useLingui()

  // Where the caret starts in a filled box differs by browser, and the thought goes below.
  useEffect(() => {
    if (open) box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
  }, [open])

  function toggle() {
    setSaved(null)
    // The board may have moved on since the box was last open, and the note is about where it
    // is now. So the moves the box was filled with become the ones up to there, and what was
    // written below them stays. Moves that were changed or taken out are the owner's words.
    if (!open && (text.startsWith(filled) || !text.trim())) {
      const fresh = moves ? `${moves}\n` : ''
      setText(text.startsWith(filled) ? fresh + text.slice(filled.length) : fresh)
      setFilled(fresh)
    }
    setOpen(!open)
  }

  /** Closed by the keyboard or a button inside, which goes with the panel: back to the trigger. */
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (host.current && !host.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function commit() {
    const trimmed = text.trim()
    if (!trimmed) return
    save.mutate(
      { text: trimmed, from_live: true },
      {
        onSuccess: (note) => {
          setSaved(note.id)
          setText('')
          close()
        },
      },
    )
  }

  return (
    <div ref={host} className="flex items-center gap-2 md:relative">
      {saved !== null && !open ? (
        <span className="inline-flex items-center gap-1.5 text-label text-good">
          <Check className="size-3" aria-hidden />
          <Trans>Saved</Trans>
          <TextLink to={`/notes?note=${saved}`}>
            <Trans>open it</Trans>
          </TextLink>
        </span>
      ) : null}

      {/* A secondary face ending in "…": it opens a small form that asks for the words. */}
      <Button
        ref={trigger}
        type="button"
        size="sm"
        variant="secondary"
        disabled={!active}
        aria-expanded={open}
        title={
          active
            ? t`Write a note about the position on the board`
            : t`Play a move or set up a position first`
        }
        onClick={toggle}
        className="aria-expanded:bg-raised aria-expanded:shadow-none"
      >
        <StickyNote aria-hidden />
        <Trans>Save as note…</Trans>
      </Button>

      {open ? (
        // The panel hangs off the button's right edge. On a phone the row wraps, that edge can
        // be anywhere and the panel would leave the screen, so below `md` it hangs off the
        // page's header instead, as wide as that is.
        <div className="bb-pop-in absolute top-[calc(100%+0.375rem)] right-0 z-30 flex w-[19rem] flex-col gap-2 rounded-lg border border-edge bg-elevated p-2.5 shadow-[0_1.125rem_2.5rem_-1.125rem_var(--bb-shadow)] max-md:inset-x-3 max-md:top-full max-md:w-auto">
          <span className="text-label font-medium text-dim">
            <Trans>About this position</Trans>
          </span>
          <Textarea
            ref={box}
            autoFocus
            rows={4}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Enter saves; Shift+Enter is the new line — the same in every note box.
              if (commitsOnEnter(event)) {
                event.preventDefault()
                commit()
              }
            }}
            aria-label={t`Note about this position`}
            placeholder={t`What is worth remembering here?`}
            className="resize-y leading-[1.55]"
          />
          {/* Every form's footer: Cancel as the secondary face, then the one primary. */}
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={close}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              size="sm"
              onClick={commit}
              disabled={save.isPending || !text.trim()}
              title={text.trim() ? undefined : t`Write something first`}
            >
              {save.isPending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
              <Trans>Save note</Trans>
            </Button>
          </div>
          {save.isError ? (
            <span className="text-label text-blunder">{save.error.message}</span>
          ) : null}
          {moves === null ? (
            <span className="text-meta leading-snug text-dim">
              <Trans>
                The board's position is taken on the server, along with the game it is following
                and any line it has wandered into.
              </Trans>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
