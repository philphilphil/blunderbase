/**
 * "Save as note…" — the board, written down.
 *
 * Something happens on the board — a line the owner found, a position the assistant put up
 * — and this is where the thought about it goes. Useful with or without an assistant, so
 * it is always in the bar. `POST /notes {from_live: true}` snapshots
 * the board on the backend rather than here — its FEN, the game it is following, off the
 * mainline the departure as a kept line, and the whole tree to open again — so the note is
 * pinned to what was actually on the board at that instant and not to whatever this tab last
 * received.
 *
 * Without a game there is nothing to keep a line with, and a reader of the note would see the
 * last position and not a word of how it came about. So the moves are put in the box, to be
 * written around or taken out: they are the note's text like any other.
 *
 * From then on the board belongs to that note, as one opened from Notes does, and the server
 * says whether the note still has every line on it. While it has, this says "Saved"; once a
 * move was played, removed or promoted, **Update note** stands there instead. It is a press and
 * not an autosave, because a kept board is also opened to try things out on. "Save as note…"
 * always writes a new one.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Loader2, Save } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { Textarea } from '@/components/ui/textarea'
import { queryKeys } from '@/lib/api/keys'
import { useSaveNote } from '@/lib/api/queries'
import { commitsOnEnter } from '@/lib/ui/shortcuts'

export interface SaveAsNoteProps {
  /** Nothing on the board is nothing to save — the backend would have no position. */
  active: boolean
  /** The moves up to the board as text, or null while it follows a game, which keeps them.
   *  In the reader's notation: from here on it is their own text, not a move of the store. */
  moves: string | null
  /** The note the board belongs to, and whether it has every line on it. */
  note: { id: number; saved: boolean } | null
  /** Something is on its way to the board, which an update would miss. */
  busy: boolean
  /** Keep the board as it is now in `note`. */
  onUpdate: () => void
}

export function SaveAsNote({ active, moves, note, busy, onUpdate }: SaveAsNoteProps) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  /** What the box was filled with, to tell the moves from what the owner has written. */
  const [filled, setFilled] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const client = useQueryClient()
  const save = useSaveNote()
  const { t } = useLingui()

  // Where the caret starts in a filled box differs by browser, and the thought goes below.
  useEffect(() => {
    if (open) box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
  }, [open])

  function toggle() {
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
        onSuccess: () => {
          // The board belongs to the note now. The socket says so too, where there is one.
          void client.invalidateQueries({ queryKey: queryKeys.live() })
          setText('')
          close()
        },
      },
    )
  }

  return (
    <div ref={host} className="contents">
      {note && !note.saved ? (
        <Button
          type="button"
          size="tool"
          variant="ghost"
          disabled={busy}
          aria-label={t`Update note`}
          title={t`Save the Board as it is now in its note. The text stays.`}
          onClick={onUpdate}
        >
          <Check aria-hidden />
          <Trans context="tool bar, updates the note the Board belongs to">Update</Trans>
        </Button>
      ) : null}

      {/* It opens a small form that asks for the words. */}
      <Button
        ref={trigger}
        type="button"
        size="tool"
        variant="ghost"
        disabled={!active}
        aria-label={t`Save as note…`}
        aria-expanded={open}
        title={
          active
            ? t`Write a note about the position on the board`
            : t`Play a move or set up a position first`
        }
        onClick={toggle}
      >
        <Save aria-hidden />
        <Trans context="tool bar, saves the Board as a note">Save</Trans>
      </Button>

      {/* After the tools, which then do not move when it comes and goes. */}
      {note?.saved && !open ? (
        <span className="inline-flex flex-none flex-col items-start px-1.5 text-label text-good">
          <span className="inline-flex items-center gap-1">
            <Check className="size-3" aria-hidden />
            <Trans>Saved</Trans>
          </span>
          <TextLink to={`/notes?note=${note.id}`}>
            <Trans>open it</Trans>
          </TextLink>
        </span>
      ) : null}

      {open ? (
        // The panel hangs off the row of buttons, not off its own: that one can be anywhere in
        // a row that wraps, and the panel would leave the column. Upwards, over the board,
        // since the row is the foot of the window.
        <div className="bb-pop-in absolute bottom-[calc(100%+0.375rem)] left-0 z-30 flex w-[19rem] max-w-full flex-col gap-2 rounded-lg border border-edge bg-elevated p-2.5 shadow-[0_1.125rem_2.5rem_-1.125rem_var(--bb-shadow)]">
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
          <span className="text-meta leading-snug text-dim">
            <Trans>The whole Board is saved with the note. You can open it again from Notes.</Trans>
          </span>
        </div>
      ) : null}
    </div>
  )
}
