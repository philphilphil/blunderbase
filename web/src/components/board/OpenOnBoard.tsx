/**
 * What stands behind every "Open on Board" (`lib/board/openOnBoard`): put it on the Board and
 * go there, but ask first where something is on the Board already.
 *
 * There is one Board and it is not stored, so what is replaced is gone. The dialog shows what
 * that is, since it may have been put there yesterday or by the assistant, and offers the one
 * way to keep it: a note takes the whole Board along and can open it again. Saving happens in
 * the dialog, because the way over the Board page and back would lose what was to be opened.
 * A Board whose note has all of it is not asked about, and one changed since then is offered
 * to that note.
 *
 * Whether the Board is empty is asked at the click and not read from the cache: pages that do
 * not show the Board do not follow it.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, StickyNote } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { MiniBoard } from '@/components/board/MiniBoard'
import { DialogFooter, Field, Frame } from '@/components/engine-dialog/DialogFrame'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { getLiveState, openLive, updateLiveNote } from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'
import { useGame, useSaveNote } from '@/lib/api/queries'
import type { LiveOpen, LiveState } from '@/lib/api/types'
import { hostOpenOnBoard } from '@/lib/board/openOnBoard'
import { useNotation } from '@/lib/chess/notationPrefs'
import { boardFen, describeSession, START_FEN } from '@/routes/board/live'

/** Nothing to lose: never set up, back at the initial position with every move removed, or all
 *  of it in a note. */
function isExpendable(board: LiveState): boolean {
  return board.note_saved || !board.active || (!board.tree?.length && (board.root_fen ?? START_FEN) === START_FEN)
}

export function OpenOnBoard() {
  const { t } = useLingui()
  const client = useQueryClient()
  const navigate = useNavigate()
  /** What waits for an answer, and the Board it would replace. */
  const [asking, setAsking] = useState<{ request: LiveOpen; board: LiveState } | null>(null)
  const { mutate: open, isPending } = useMutation({
    mutationFn: openLive,
    onSuccess: (state) => {
      client.setQueryData(queryKeys.live(), state)
      setAsking(null)
      void navigate('/board')
    },
    onError: ({ message }) => toast.error(t`Not opened on the Board: ${message}`),
  })

  const request = useCallback(
    async (wanted: LiveOpen) => {
      try {
        const board = await getLiveState()
        client.setQueryData(queryKeys.live(), board)
        if (!isExpendable(board)) setAsking({ request: wanted, board })
        else open(wanted)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        toast.error(t`Not opened on the Board: ${message}`)
      }
    },
    [client, open, t],
  )
  useEffect(() => hostOpenOnBoard((wanted) => void request(wanted)), [request])

  return asking ? (
    <ReplaceBoardDialog
      board={asking.board}
      opening={isPending}
      onReplace={() => open(asking.request)}
      onClose={() => setAsking(null)}
    />
  ) : null
}

function ReplaceBoardDialog({
  board,
  opening,
  onReplace,
  onClose,
}: {
  board: LiveState
  opening: boolean
  onReplace: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const notate = useNotation()
  const game = useGame(board.game_id ?? 0, {}, { enabled: Boolean(board.game_id) }).data?.game
  const moves = notate(board.movetext ?? '')
  /** The note's words, or null until the reader asks for one. */
  const [text, setText] = useState<string | null>(null)
  const save = useSaveNote({ onSuccess: onReplace })
  const box = useRef<HTMLTextAreaElement>(null)
  const update = useMutation({ mutationFn: updateLiveNote, onSuccess: onReplace })
  const busy = opening || save.isPending || update.isPending

  // The thought goes below the moves the box is filled with, as in `SaveAsNote`.
  const writing = text !== null
  useEffect(() => {
    if (writing) box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
  }, [writing])

  // As in `RemoveMovesDialog`: Escape is the dialog's, and not also the board's behind it.
  useEffect(() => {
    const claim = (event: KeyboardEvent) => event.key === 'Escape' && event.preventDefault()
    document.addEventListener('keydown', claim, true)
    return () => document.removeEventListener('keydown', claim, true)
  }, [])

  return createPortal(
    <Frame
      title={<Trans>Replace what is on the Board?</Trans>}
      description={
        <Trans>
          There is only one Board. This replaces its position, with all moves and side lines.
        </Trans>
      }
      labelledBy="replace-board-title"
      onClose={onClose}
      className="max-w-[28rem]"
    >
      <div className="flex items-start gap-3">
        <MiniBoard fen={boardFen(board)} size="8rem" label={t`On the Board now`} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-label font-medium text-dim">
            <Trans>On the Board now</Trans>
          </span>
          <span className="text-data text-body">{describeSession(board, game)}</span>
          {moves ? (
            <span className="line-clamp-3 font-mono text-label leading-[1.5] text-soft">
              {moves}
            </span>
          ) : null}
          {board.note_id ? (
            <span className="text-label text-dim">
              <Trans>Changed since it was saved in a note.</Trans>
            </span>
          ) : null}
        </div>
      </div>
      {text === null ? null : (
        <Field id="replace-board-note" label={<Trans>Note</Trans>}>
          <Textarea
            ref={box}
            id="replace-board-note"
            autoFocus
            rows={4}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={t`What is worth remembering here?`}
            className="resize-y leading-[1.55]"
          />
          <span className="text-meta leading-snug text-dim">
            <Trans>The whole Board is saved with the note. You can open it again from Notes.</Trans>
          </span>
          {save.isError ? (
            <span role="alert" className="text-label text-blunder">
              {save.error.message}
            </span>
          ) : null}
        </Field>
      )}
      {update.isError ? (
        <span role="alert" className="text-label text-blunder">
          {update.error.message}
        </span>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        {board.note_id ? (
          <>
            <Button type="button" variant="secondary" disabled={busy} onClick={onReplace}>
              <Trans context="button">Replace</Trans>
            </Button>
            <Button
              type="button"
              autoFocus
              disabled={busy}
              // As below: opening can fail after the note was updated.
              onClick={() => (update.isSuccess ? onReplace() : update.mutate())}
            >
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              <Trans>Update note and replace</Trans>
            </Button>
          </>
        ) : text === null ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              // A game names itself in the note; without one the moves say what this was.
              onClick={() => setText(board.game_id || !moves ? '' : `${moves}\n`)}
            >
              <StickyNote aria-hidden />
              <Trans>Save as note first…</Trans>
            </Button>
            <Button type="button" autoFocus disabled={busy} onClick={onReplace}>
              {opening ? <Loader2 className="animate-spin" aria-hidden /> : null}
              <Trans context="button">Replace</Trans>
            </Button>
          </>
        ) : (
          <Button
            type="button"
            disabled={busy || !text.trim()}
            title={text.trim() ? undefined : t`Write something first`}
            // A note that is saved already is not saved again when opening failed after it.
            onClick={() =>
              save.isSuccess ? onReplace() : save.mutate({ text: text.trim(), from_live: true })
            }
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
            <Trans>Save and replace</Trans>
          </Button>
        )}
      </DialogFooter>
    </Frame>,
    document.body,
  )
}
