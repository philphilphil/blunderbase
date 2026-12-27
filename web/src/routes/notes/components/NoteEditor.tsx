/**
 * Rewriting a note, and forgetting one — the two write paths, extracted so the boxes and
 * the grid cannot drift apart.
 *
 * They were inside `NoteCard` while the card was the only way to read a note. The table
 * needs exactly the same two things (in an expanded row rather than in the card's body),
 * and a second copy of "what Enter does" or "which button is the destructive one" is how
 * two views of the same note end up behaving differently.
 *
 * Both own their own mutation. A note is edited in one place at a time, so there is nothing
 * for a parent to hold on their behalf, and keeping the mutation here is what lets either
 * view drop one in without wiring anything up.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Loader2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useDeleteNote, useUpdateNote } from '@/lib/api/queries'
import type { NoteResponse } from '@/lib/api/types'
import { commitsOnEnter } from '@/lib/ui/shortcuts'
import { useState } from 'react'

import { hasMarks } from '../presentation'
import { TagEditor } from './TagEditor'

export interface NoteEditorProps {
  note: NoteResponse
  /** Saved, or cancelled — either way this editor is done and its host should close it. */
  onDone: () => void
  /** Every tag in use, for the editor's completion. */
  tagSuggestions?: string[]
}

/**
 * The box a note is rewritten in: its text, its tags, and the two ways out.
 *
 * A note with a sign, a drawing or a tag may be left without words, since those keep it.
 * Neither of the first two is sent, so both stay as they are: they are put on and taken off where the board
 * is, on the game's own page.
 */
export function NoteEditor({ note, onDone, tagSuggestions = [] }: NoteEditorProps) {
  const { t } = useLingui()
  const [text, setText] = useState(note.text)
  const [tags, setTags] = useState<string[]>(note.tags)
  const update = useUpdateNote()

  const trimmed = text.trim()
  const savable = trimmed !== '' || hasMarks(note) || (tags.length > 0 && !note.stray)

  function save() {
    if (!savable) return
    update.mutate({ id: note.id, body: { text: trimmed, tags } }, { onSuccess: onDone })
  }

  return (
    <>
      <Textarea
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onDone()
          // Enter saves; Shift+Enter is the new line — the same in every note box.
          if (commitsOnEnter(event)) {
            event.preventDefault()
            save()
          }
        }}
        aria-label={t`Note`}
        rows={4}
        className="resize-y px-2.5 py-2 leading-[1.55]"
      />
      <TagEditor
        tags={tags}
        onChange={setTags}
        suggestions={tagSuggestions}
        label={t`This note's tags`}
      />
      {/* The footer every form has: the way out, then the one filled button that commits. */}
      <div className="flex items-center gap-1.5 max-md:flex-wrap max-md:gap-y-1.5">
        {update.isError ? (
          <span className="text-label text-blunder">{update.error.message}</span>
        ) : null}
        <span className="flex-1" />
        <Button size="sm" variant="secondary" onClick={onDone}>
          <X aria-hidden />
          <Trans>Cancel</Trans>
        </Button>
        <Button
          size="sm"
          onClick={save}
          disabled={update.isPending || !savable}
          title={savable ? undefined : t`A note needs some words to be saved`}
        >
          {update.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Check aria-hidden />
          )}
          <Trans>Save</Trans>
        </Button>
      </div>
    </>
  )
}

/**
 * The second click on a delete. A note is somebody's own thinking and there is no undo, so
 * the trash icon only ever arms this; nothing is destroyed by one press.
 */
export function DeleteConfirm({ noteId, onCancel }: { noteId: number; onCancel: () => void }) {
  const remove = useDeleteNote()
  return (
    <div className="flex items-center gap-2 rounded-md border border-blunder/28 bg-blunder/5 px-2 py-1.5 max-md:flex-wrap max-md:gap-y-1.5">
      <span className="text-label text-blunder">
        <Trans>Forget this note for good?</Trans>
      </span>
      <span className="flex-1" />
      <Button size="sm" variant="secondary" onClick={onCancel}>
        <Trans>Keep it</Trans>
      </Button>
      <Button
        size="sm"
        variant="destructive"
        disabled={remove.isPending}
        onClick={() => remove.mutate(noteId)}
      >
        {remove.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
        <Trans>Forget it</Trans>
      </Button>
    </div>
  )
}
