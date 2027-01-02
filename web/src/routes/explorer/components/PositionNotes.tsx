/**
 * What has been written about *this* position, and where the owner writes it.
 *
 * It began as design 2c's "Where this line goes wrong" card, read-only, because notes
 * arrived over MCP and nowhere else. They are the explorer's own annotations now — the move
 * table's `Note` column shows each continuation's newest one — so this is the one place in
 * the app where a note about a position is authored rather than a note about a game. It sits
 * under the board rather than beside the tree because that is what it is about, and it
 * renders even with nothing to show: an empty card is the invitation to write the first one.
 *
 * Provenance stays visible, and this is the card that needs it most. A note the coach wrote
 * over MCP keeps the amber left edge and the `note via MCP` readout (flat text: it is a
 * fact about the note, not something to press, so it has no border); one the owner typed
 * here carries neither, because a conclusion the coach reached and a reminder they left
 * themselves should not look identical. The card's controls follow the app's grammar:
 * "Add note" is a secondary button, edit and delete are ghost icons (delete turns red
 * under the pointer), and the line naming the game a note came from is a quiet link.
 *
 * **A note that came from a game says which game and which move**, as a link that opens it
 * there. Most notes here were not written here: a note pinned to a position resurfaces
 * wherever that position does, so the same paragraph can arrive from the owner's own game
 * last March or from a model game somebody else played — and unattributed advice about a
 * position is advice from nobody. A note written on this card has no game and says nothing,
 * which is correct: there is nowhere else it came from.
 *
 * **Writing is a native `<textarea>` that saves itself when it loses focus** — there is no
 * Save button, because the one failure a notes box does not get to have is losing what
 * somebody typed, and a button is a thing to forget to press. The rules that makes safe:
 *
 * - Text that did not change writes nothing. A focus and a blur is not an edit, and a
 *   `PATCH` per glance would put a write in the log for every click on the board.
 * - An empty box that had no note behind it writes nothing either: `POST /notes` requires
 *   text (`min_length=1`) and would answer 422 to the act of opening a box and closing it.
 * - **A note with a drawing or a sign may be left without words**, since it is still a note;
 *   the card then says what was drawn in their place.
 * - **Clearing any other existing note to empty leaves it alone.** Blur is not a decision —
 *   a select-all and a stray keystroke would otherwise destroy a note with no way back — so
 *   deleting stays the explicit button it has always been, and the box simply reverts.
 * - One write at a time, in the order they were made: saves are chained, so an edit made
 *   while an earlier save is still in flight is queued rather than dropped or raced.
 * - Escape abandons what is in the box and closes it.
 *
 * With no button to press, the confirmation is a `saved` mark beside the card's title for a
 * couple of seconds — small, in the good-news colour, never over the text.
 *
 * Tags are deliberately not here: the game page's composer is where a note is filed
 * properly, and a position note is the cheap kind, written in the middle of walking a line.
 *
 * `POST /notes` with a FEN creates the position row if no game ever reached it, so a note
 * can be left on a position the owner has only browsed to. Every write invalidates the
 * explorer as well as `['notes']` (`lib/api/queries`, `lib/events/invalidation`), since the
 * tree payload carries these same notes on its rows.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { DeleteNoteDialog } from '@/components/notes/DeleteNoteDialog'
import { Readout } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { Textarea } from '@/components/ui/textarea'
import { useDeleteNote, useNotes, useSaveNote, useUpdateNote } from '@/lib/api/queries'
import type { NoteResponse } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { MCP_SERVER_NAME, relative } from '@/lib/mcp/status'
import { commitsOnEnter } from '@/lib/ui/shortcuts'
import { cn } from '@/lib/utils'
import {
  gameHref,
  gameLabel,
  hasMarks,
  originLabel,
  wordless,
} from '@/routes/notes/presentation'

const LIMIT = 3

/** How long the `saved` mark stays up: long enough to notice, short enough to forget. */
const FLASH_MS = 2000

/**
 * The box that is open — a new note (`id: null`) or one being rewritten. `saved` is the text
 * the server already has, which is what "did this actually change" is measured against.
 */
type Draft = { id: number | null; text: string; saved: string; keeps?: boolean } | null

export function PositionNotes({ fen }: { fen: string }) {
  const notes = useNotes({ fen, limit: LIMIT })
  const save = useSaveNote()
  const update = useUpdateNote()
  const remove = useDeleteNote()
  const [draft, setDraft] = useState<Draft>(null)
  const [deleting, setDeleting] = useState<{ id: number; text: string } | null>(null)
  const [flash, setFlash] = useState(0)

  // Escape closes the box by unmounting it, which the browser also reports as a blur; this
  // is how the blur that follows an abandonment knows not to save what was abandoned.
  const abandoned = useRef(false)
  // Writes run one after another. A blur while a save is in flight would otherwise race it
  // or have to be dropped, and dropping it is losing what somebody typed.
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const found = notes.data ?? []
  const error = save.error ?? update.error ?? remove.error

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(0), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flash])

  function enqueue(write: () => Promise<unknown>) {
    // `.then(write, write)` so one failed save does not strand the ones behind it, and a
    // trailing catch so a rejection the card is already showing is not also unhandled.
    queue.current = queue.current.then(write, write).catch(() => {})
  }

  function open(next: NonNullable<Draft>) {
    abandoned.current = false
    setDraft(next)
  }

  /** Focus left the box: write what changed, if anything did, and close it. */
  function commit(box: NonNullable<Draft>) {
    setDraft(null)
    if (abandoned.current) {
      abandoned.current = false
      return
    }
    const text = box.text.trim()
    // Unchanged, or emptied of all there was — neither is a write. See the header for why
    // emptying an existing note is not a delete.
    if (text === box.saved.trim() || (text === '' && !box.keeps)) return
    const written = () => setFlash(Date.now())
    const id = box.id
    if (id === null) enqueue(() => save.mutateAsync({ text, fen }).then(written))
    else enqueue(() => update.mutateAsync({ id, body: { text } }).then(written))
  }

  function abandon() {
    abandoned.current = true
    setDraft(null)
  }

  return (
    <div
      data-testid="position-notes"
      className="flex flex-none flex-col gap-[0.4375rem] rounded-[0.5625rem] border border-line bg-panel p-[0.8125rem]"
    >
      <div className="flex items-center gap-2">
        <span className="text-data font-semibold text-ink">
          <Trans>Your notes on this position</Trans>
        </span>
        {flash ? (
          <span role="status" className="text-meta text-good">
            <Trans>saved</Trans>
          </span>
        ) : null}
        <div className="flex-1" />
        {draft === null ? (
          <Button
            variant="secondary"
            size="xs"
            onClick={() => open({ id: null, text: '', saved: '' })}
          >
            <Plus aria-hidden />
            <Trans>Add note</Trans>
          </Button>
        ) : null}
      </div>

      {/*
        The left pane does not scroll — the board holds it open — so the card scrolls inside
        itself rather than pushing "Your results in this line" off the bottom of a short
        window. Three notes is what this list asks the server for in the first place.
      */}
      <div className="flex max-h-[11.5rem] flex-col gap-[0.4375rem] overflow-y-auto">
        {found.map((note) =>
          draft?.id === note.id ? (
            <Composer
              key={note.id}
              draft={draft}
              onChange={(text) => setDraft({ ...draft, text })}
              onCommit={() => commit(draft)}
              onAbandon={abandon}
            />
          ) : (
            <Written
              key={note.id}
              note={note}
              onEdit={() =>
                open({ id: note.id, text: note.text, saved: note.text, keeps: hasMarks(note) })
              }
              onDelete={() => setDeleting(note)}
            />
          ),
        )}
        {deleting ? (
          <DeleteNoteDialog
            text={deleting.text}
            onConfirm={() => {
              remove.mutate(deleting.id)
              setDeleting(null)
            }}
            onClose={() => setDeleting(null)}
          />
        ) : null}

        {draft?.id === null ? (
          <Composer
            draft={draft}
            onChange={(text) => setDraft({ ...draft, text })}
            onCommit={() => commit(draft)}
            onAbandon={abandon}
          />
        ) : null}

        {found.length === 0 && draft === null ? (
          <button
            type="button"
            onClick={() => open({ id: null, text: '', saved: '' })}
            className="rounded-md border border-dashed border-edge-strong px-2.5 py-2.5 text-left text-data text-dim hover:border-edge-hover hover:text-soft"
          >
            <Trans>Nothing written about this position yet. What is worth remembering here?</Trans>
          </button>
        ) : null}
      </div>

      {error ? <p className="text-label text-blunder">{error.message}</p> : null}
    </div>
  )
}

/**
 * One stored note. The amber edge and the "via MCP" readout are the coach's alone, so a note reads as
 * either "what I told myself" or "what the coach concluded" at a glance.
 */
function Written({
  note,
  onEdit,
  onDelete,
}: {
  note: NoteResponse
  onEdit: () => void
  onDelete: () => void
}) {
  const viaMcp = note.source === 'mcp'
  const origin = gameHref(note)
  const notate = useNotation()
  const move = originLabel(note, notate)
  const from = typeof note.game_id === 'number' ? gameLabel(note.game, note.game_id) : null
  const model = note.game?.is_owner_game === false
  const { t } = useLingui()
  return (
    <div
      className={cn(
        'flex flex-col gap-1 rounded-md bg-elevated px-2 py-1.5',
        viaMcp && 'border-l-2 border-l-mistake',
      )}
    >
      {note.text ? (
        <p className="bb-selectable whitespace-pre-wrap text-data leading-[1.55] text-body-2">
          {note.text}
        </p>
      ) : (
        <p className="text-data text-dim">{wordless(note)}</p>
      )}

      {/*
        Where it was written, when that was somewhere else. One line, above the chrome row,
        because it belongs to the words rather than to the buttons — and elided rather than
        wrapped: two usernames and a move are longer than this column at most widths.
      */}
      {origin ? (
        <TextLink
          to={origin}
          tone="quiet"
          title={move ? t`Open ${from} at ${move}` : t`Open ${from}`}
          className="min-w-0 self-start text-label"
        >
          {move ? <span className="flex-none font-mono tabular">{move}</span> : null}
          <span className="truncate">
            {model ? <Trans>in the model game {from}</Trans> : <Trans>in {from}</Trans>}
          </span>
        </TextLink>
      ) : null}

      <div className="flex items-center gap-2">
        {viaMcp ? (
          <Readout
            className="inline-flex items-center gap-[0.3125rem] text-meta"
            title={t`written over MCP by ${MCP_SERVER_NAME}`}
          >
            <span aria-hidden className="size-[0.3125rem] rounded-full bg-good" />
            <Trans>note via MCP</Trans>
          </Readout>
        ) : null}
        <Readout num className="text-faint">
          {relative(note.created_at)}
        </Readout>
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onEdit}
          aria-label={t`Edit this note`}
          title={t`Edit this note`}
        >
          <Pencil className="size-3" aria-hidden />
        </Button>
        {/* The only thing that destroys a note: a blur never does — see the header. */}
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onDelete}
          aria-label={t`Delete this note`}
          title={t`Delete this note`}
          className="hover:not-disabled:text-blunder"
        >
          <Trash2 className="size-3" aria-hidden />
        </Button>
      </div>
    </div>
  )
}

function Composer({
  draft,
  onChange,
  onCommit,
  onAbandon,
}: {
  draft: NonNullable<Draft>
  onChange: (text: string) => void
  /** Focus left the box: save what changed and close it. */
  onCommit: () => void
  /** Escape: throw the edit away and close it. */
  onAbandon: () => void
}) {
  const { t } = useLingui()
  return (
    <Textarea
      value={draft.text}
      autoFocus
      rows={3}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onCommit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onAbandon()
        }
        // Enter saves; Shift+Enter is the new line — the same in every note box. Blurring
        // the box is what commits it, so the save is one gesture whichever way it comes.
        if (commitsOnEnter(event)) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
      placeholder={t`What is worth remembering about this position? Enter saves, Shift+Enter breaks the line.`}
      aria-label={t`Note text`}
      className="resize-none px-2.5 text-lead"
    />
  )
}
