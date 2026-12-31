import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from '@/lib/toast'

import { useDeleteNote, useSaveNote, useUpdateNote } from '@/lib/api/queries'

import { targetPlace } from './notesModel'
import { NoteWriter } from './noteWriter'

/**
 * The page's `NoteWriter`, connected to the server: every write to a note goes through it, one
 * at a time for each place (`./noteWriter`). The page renders again with each change in it.
 *
 * `boxPlace` is for the page to say which place its note box shows, or null while there is no
 * box. The box itself says that a save failed while it is still on that move; a save that
 * fails after the reader has moved on is a toast.
 */
export function useNoteWriter() {
  const { t } = useLingui()
  const [writer] = useState(() => new NoteWriter())
  const boxPlace = useRef<string | null>(null)
  useSyncExternalStore(writer.subscribe, writer.snapshot)
  const { mutateAsync: postNote } = useSaveNote()
  const { mutateAsync: patchNote } = useUpdateNote()
  const { mutateAsync: dropNote } = useDeleteNote()
  useEffect(() => {
    writer.connect({
      save: (body) => postNote(body),
      update: (id, body) => patchNote({ id, body }),
      remove: (id) => dropNote(id),
      failed: (at, error) => {
        if (boxPlace.current === targetPlace(at)) return
        const { label } = at
        const { message } = error
        toast.error(t`Note not saved (${label}): ${message}`)
      },
    })
  }, [dropNote, patchNote, postNote, t, writer])
  return { writer, boxPlace }
}
