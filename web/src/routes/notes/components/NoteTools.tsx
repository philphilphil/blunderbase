/**
 * What can be done with a note, for a finger: one bar across the foot of the card, each tool
 * an icon with its name under it, the way the bar under a board is (owner, 2027-01-02: "buttons
 * are tiny"). It takes the place of the pencil and the bin in the card's head and of the links
 * in its foot, which are a mouse's size and cannot grow where they are: three links in a
 * column of text are three lines a finger apart, and that is most of a phone per note.
 *
 * Every tool is a fifth of the bar and the row ends at the right, so Edit and the last one are
 * under the thumb in the same place on every card, whatever the note has before them (a loose
 * note has no game and no position).
 *
 * Last is the bin, or, with note sharing on, a ⋯ that holds it and the link. The menu opens
 * upwards, over its own card: below the last card on screen is the tab bar.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { Library, Link2, Network, Pencil, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { BoardIcon } from '@/components/icons/NavIcons'
import { useNoteLink } from '@/components/notes/CopyNoteLink'
import { ActionMenu } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { ToolBar } from '@/components/ui/tool-bar'
import type { NoteResponse } from '@/lib/api/types'
import { openOnBoard } from '@/lib/board/openOnBoard'
import { copyText } from '@/lib/clipboard'

import { explorerHref, gameHref } from '../presentation'

export function NoteTools({
  note,
  onRewrite,
  onDelete,
}: {
  note: NoteResponse
  onRewrite: () => void
  /** Asks; nothing is deleted by this press (`DeleteNote`). */
  onDelete: () => void
}) {
  const { t } = useLingui()
  const { sharing, link } = useNoteLink(note, 'notes')
  const origin = gameHref(note)
  const explorer = explorerHref(note.fen)

  async function copy() {
    if (link === null) return
    if (await copyText(link)) toast.success(t`Link copied`)
    else toast.error(t`No clipboard to copy to`)
  }

  return (
    <ToolBar
      flat
      role="group"
      aria-label={t`This note`}
      className="flex-nowrap justify-end gap-x-0 border-t border-line pt-1 *:w-1/5 *:flex-none"
    >
      {origin ? (
        <Button asChild variant="ghost" size="tool" title={t`Open where this note was written`}>
          <Link to={origin}>
            <Library aria-hidden />
            <Trans>Game</Trans>
          </Link>
        </Button>
      ) : null}
      {explorer ? (
        <Button
          asChild
          variant="ghost"
          size="tool"
          title={t`Open this position in the opening explorer`}
        >
          <Link to={explorer}>
            <Network aria-hidden />
            <Trans>Explorer</Trans>
          </Link>
        </Button>
      ) : null}
      {note.fen ? (
        <Button
          type="button"
          variant="ghost"
          size="tool"
          title={
            note.has_board
              ? t`Open the Board as it was, with every line on it`
              : t`Open this position on the Board`
          }
          onClick={() => openOnBoard({ note_id: note.id })}
        >
          <BoardIcon aria-hidden />
          <Trans>Board</Trans>
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="tool"
        title={t`Rewrite this note`}
        onClick={onRewrite}
      >
        <Pencil aria-hidden />
        <Trans context="tool bar">Edit</Trans>
      </Button>
      {sharing ? (
        <ActionMenu
          label={t`More`}
          tool={<Trans context="tool bar">More</Trans>}
          side="top"
          align="end"
          items={[
            {
              label: t`Copy link to this note`,
              icon: Link2,
              disabled: link === null,
              onSelect: () => void copy(),
            },
            { label: t`Delete this note`, icon: Trash2, onSelect: onDelete },
          ]}
        />
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="tool"
          title={t`Delete this note`}
          onClick={onDelete}
        >
          <Trash2 aria-hidden />
          <Trans>Delete</Trans>
        </Button>
      )}
    </ToolBar>
  )
}
