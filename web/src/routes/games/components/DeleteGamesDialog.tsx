/**
 * The confirmation in front of deleting games from the library.
 *
 * No password, unlike `ResetSyncedGamesDialog`: that one takes thousands of games at once,
 * and being signed in is a session rather than a decision. This deletes what the owner picked out
 * and can see. What it does ask is that the count is read — one game and forty games are
 * the same two clicks otherwise — and it names what goes with them, because the analysis
 * and the notes are the part nobody expects to lose.
 *
 * This is the one place the filled red belongs (docs/design/README.md, "Controls"): the
 * footer's Delete… is only red-outlined, and the confirm here is the filled destructive,
 * last, after Cancel as the tool button.
 */
import { Plural, Trans } from '@lingui/react/macro'
import { Loader2, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'

export function DeleteGamesDialog({
  count,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  /** How many games are about to go. */
  count: number
  pending: boolean
  error: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!pending) onConfirm()
  }

  return (
    <div
      className="bb-fade-in fixed inset-0 z-50 flex items-start justify-center bg-void/75 px-6 pt-[12vh] max-md:overflow-y-auto max-md:px-4 max-md:pt-6 max-md:pb-6"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-games-title"
        className="bb-card bb-rise-in flex w-full max-w-[22rem] flex-col gap-4 px-5 py-5 shadow-[0_1rem_3rem_var(--bb-shadow)]"
      >
        <div className="flex flex-col gap-1.5">
          <h2
            id="delete-games-title"
            className="flex items-center gap-2 text-heading font-semibold text-ink"
          >
            <TriangleAlert className="size-3.5 text-blunder" aria-hidden />
            <Plural value={count} one="Delete 1 game" other="Delete # games" />
          </h2>
          <p className="text-data leading-[1.65] text-soft">
            {/* One message per form rather than two words swapped inside a shared frame:
                which noun the rest of the sentence agrees with is a per-language decision,
                and a language with more than two forms has nowhere to put them otherwise. */}
            <Plural
              value={count}
              one="The game goes with their analysis, the notes written about them and the variations kept off them. Notes about a position stay, and so does the sync history — a source you sync again will not fetch it back. There is no undo."
              other="They go with their analysis, the notes written about them and the variations kept off them. Notes about a position stay, and so does the sync history — a source you sync again will not fetch them back. There is no undo."
            />
          </p>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {error ? (
            <p role="alert" className="bb-error">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" variant="destructive" autoFocus disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
              <Plural value={count} one="Delete it" other="Delete them" />
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
