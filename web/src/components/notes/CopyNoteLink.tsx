import { useLingui } from '@lingui/react/macro'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Link2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { queryKeys } from '@/lib/api/keys'
import { useNote } from '@/lib/api/queries'
import type { NoteResponse } from '@/lib/api/types'
import { copyText } from '@/lib/clipboard'
import { useFeatures } from '@/lib/features'
import { cn } from '@/lib/utils'
import { gameNoteLink, notesPageLink } from '@/routes/notes/presentation'

export interface CopyNoteLinkProps {
  /** The saved note. In a game it needs its anchors (`game_id`, `ply`, `line_id`) as well. */
  note: NoteResponse
  /** Where the icon stands, which is where the link leads: the Notes page, or into the game. */
  place: 'notes' | 'game'
  /** A bare icon among a card's icons, or the tool button's square in a row of buttons. */
  variant: 'ghost' | 'secondary'
  size: 'icon-xs' | 'icon-sm'
  className?: string
}

/**
 * The address a note's link button copies, null while it is not there yet; `sharing` is false
 * where there is to be no button at all. `CopyNoteLink` says what decides both.
 */
export function useNoteLink(note: NoteResponse, place: 'notes' | 'game') {
  const { noteSharing, notePreviews } = useFeatures()
  const signed = useNote(note.id, {
    enabled: notePreviews && place === 'game' && !note.share_url,
  })
  const client = useQueryClient()
  const outdated = notePreviews && place === 'notes' && !note.share_url
  useEffect(() => {
    if (!outdated) return
    void client.invalidateQueries({ queryKey: queryKeys.notes() }, { cancelRefetch: false })
  }, [client, outdated])
  const shared = { ...note, share_url: note.share_url ?? signed.data?.share_url ?? null }
  const link =
    place === 'game' ? gameNoteLink(shared, notePreviews) : notesPageLink(shared, notePreviews)
  return { sharing: noteSharing, link }
}

/**
 * The link icon on a saved note, and the whole of note sharing as somebody uses it: no menu
 * and no question about what kind of link. That follows from where the icon stands and from
 * the two switches in the settings, so both places draw this one button and cannot disagree
 * about it. With sharing off, and in the desktop app, it draws nothing (`useFeatures`).
 *
 * With link previews on the address is signed by the server and comes with the note as
 * `share_url`, but only from the `/notes` routes. A game's own payload does not carry it, so
 * there the one note on the box is asked for, and only then: with previews off the address is
 * built here and nothing is fetched. Until the signed one has arrived the button is disabled,
 * because the plain address in its place would be a link without the preview the owner
 * switched on, and nobody would notice until it had been sent.
 *
 * On the Notes page the signed address is missing only from a list fetched before previews
 * were switched on somewhere else. The list is then asked for again, once for all the icons
 * on it: `cancelRefetch: false` joins the request the first of them started.
 *
 * The name stays "Copy link to this note" throughout, so the button is findable while it
 * says how it went: that is the glyph, the title and a polite announcement, as on the PGN
 * button. Key it on the note where the note can change under it, or the check of one note's
 * copy is worn by the next.
 */
export function CopyNoteLink({ note, place, variant, size, className }: CopyNoteLinkProps) {
  const { t } = useLingui()
  const { sharing, link } = useNoteLink(note, place)
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  if (!sharing) return null

  async function copy() {
    if (link === null) return
    const done = await copyText(link)
    if (timer.current !== null) clearTimeout(timer.current)
    setState(done ? 'copied' : 'failed')
    timer.current = setTimeout(() => setState('idle'), 1_800)
  }

  const said =
    state === 'copied' ? t`Link copied` : state === 'failed' ? t`No clipboard to copy to` : null
  const Glyph = state === 'copied' ? Check : state === 'failed' ? X : Link2

  return (
    // `relative` holds the hidden announcement: it is absolutely positioned, and a page of
    // notes would otherwise leave one hanging outside the scroller for every card.
    <span className="relative inline-flex flex-none">
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={link === null}
        onClick={() => void copy()}
        aria-label={t`Copy link to this note`}
        title={said ?? (link === null ? t`The link is not ready yet` : t`Copy link to this note`)}
        className={cn(
          className,
          state === 'copied' && 'text-good hover:not-disabled:text-good',
          state === 'failed' && 'text-blunder hover:not-disabled:text-blunder',
        )}
      >
        <Glyph className="size-3.5" aria-hidden />
      </Button>
      <span role="status" className="sr-only">
        {said}
      </span>
    </span>
  )
}
