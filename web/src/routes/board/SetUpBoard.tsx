/**
 * "Set up…" — start the board from something other than the initial position.
 *
 * One sunk field for both kinds of paste, because the person holding a position does not
 * want to be asked which kind it is: a FEN copied off a puzzle and a PGN copied off a
 * broadcast both go in the same box, and the server tells them apart (`services.live.
 * set_up`, python-chess on that side as everywhere else). A PGN's main line becomes the
 * board's line, so ← and → step through it, with its side lines beside it; its comments are
 * left out, since the board has nowhere to show them.
 *
 * A popover off the button rather than a modal, shaped like "Save as note…" beside it:
 * a small form that asks for one thing, with the refusal said inline under the field so a
 * typo is fixed in place rather than retyped.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Trans, useLingui } from '@lingui/react/macro'
import { ClipboardPaste, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { setUpLive } from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'

export function SetUpBoard({ disabled, disabledTitle }: { disabled?: boolean; disabledTitle?: string }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const client = useQueryClient()
  const { t } = useLingui()
  const setUp = useMutation({
    mutationFn: setUpLive,
    onSuccess: (state) => {
      client.setQueryData(queryKeys.live(), state)
      setText('')
      close()
    },
  })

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
    if (!text.trim() || setUp.isPending) return
    setUp.mutate(text)
  }

  return (
    <div ref={host} className="flex items-center md:relative">
      <Button
        ref={trigger}
        type="button"
        size="sm"
        variant="secondary"
        disabled={disabled}
        aria-expanded={open}
        title={disabled ? disabledTitle : t`Set the board up from a FEN or a PGN`}
        onClick={() => {
          setUp.reset()
          setOpen((was) => !was)
        }}
        className="aria-expanded:bg-raised aria-expanded:shadow-none"
      >
        <ClipboardPaste aria-hidden />
        <Trans>Set up…</Trans>
      </Button>

      {open ? (
        // Off the page's header on a phone, where it would leave the screen: see `SaveAsNote`.
        <div data-shot="set-up-board" className="bb-pop-in absolute top-[calc(100%+0.375rem)] right-0 z-30 flex w-[22rem] flex-col gap-2 rounded-lg border border-edge bg-elevated p-2.5 shadow-[0_1.125rem_2.5rem_-1.125rem_var(--bb-shadow)] max-md:inset-x-3 max-md:top-full max-md:w-auto">
          <span className="text-label font-medium text-dim">
            <Trans>A FEN, or a PGN</Trans>
          </span>
          <Textarea
            autoFocus
            rows={5}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              if (setUp.isError) setUp.reset()
            }}
            onKeyDown={(event) => {
              // A PGN has lines of its own, so Enter is a new line here; ⌘↵ sets it up.
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                commit()
              }
            }}
            aria-label={t`FEN or PGN to set up`}
            aria-invalid={setUp.isError || undefined}
            placeholder={t`Paste a position or a game`}
            spellCheck={false}
            className="resize-y font-mono leading-[1.5]"
          />
          {setUp.isError ? (
            <span role="alert" className="text-label text-blunder">
              {setUp.error.message}
            </span>
          ) : null}
          <span className="text-meta leading-snug text-dim">
            <Trans>
              The board goes to the end of the main line. Side lines are kept, comments are not.
            </Trans>
          </span>
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={close}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              size="sm"
              onClick={commit}
              disabled={setUp.isPending || !text.trim()}
              title={text.trim() ? undefined : t`Paste something first`}
            >
              {setUp.isPending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
              <Trans>Set up</Trans>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
