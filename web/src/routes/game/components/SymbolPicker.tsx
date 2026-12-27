import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Pin, Trash2, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { ButtonGroup, ButtonGroupItem } from '@/components/ui/button-group'
import { Input } from '@/components/ui/input'
import type { OwnSymbol } from '@/lib/api/types'
import { isStandardSymbol, QUICK_MARKS, SYMBOL_GROUPS } from '@/lib/chess/noteSymbols'
import { cn } from '@/lib/utils'

export interface SymbolPickerProps {
  /** The signs on the note now, which are the ones shown pressed. */
  symbols: readonly string[]
  own: readonly OwnSymbol[]
  onToggle: (sign: string) => void
  /** The signs that stand on the box itself, beside the six that always do. */
  pinned: readonly string[]
  /** Put a sign on the box, or take it back off. */
  onPin: (sign: string) => void
  /** The owner's whole list, as it should be from now on. */
  onSaveOwn: (own: OwnSymbol[]) => void
  /**
   * Whether `own` and `pinned` are what is stored. A save replaces the whole list, so until
   * they have been read, adding or pinning one would throw the others away.
   */
  loaded?: boolean
  saving?: boolean
  error?: Error | null
  onClose: () => void
  /** Where it stands: the caller positions it against the box it belongs to. */
  className?: string
}

/** The server's own limits (`services/note_symbols`), said here before the round trip. */
const MAX_SIGN = 3
const MAX_MEANING = 40
const MAX_OWN = 24

interface Refusal {
  field: 'sign' | 'meaning'
  reason: string
}

/** Why this sign cannot be added, or null where it can. Both values arrive trimmed. */
function refusal(sign: string, meaning: string, own: readonly OwnSymbol[]): Refusal | null {
  const no = (field: Refusal['field'], reason: string): Refusal => ({ field, reason })
  if (own.length >= MAX_OWN) {
    return no('sign', t`You have ${MAX_OWN} symbols of your own, which is the most there can be.`)
  }
  if (sign === '') return no('sign', t`Type the symbol first.`)
  if (/\s/.test(sign)) return no('sign', t`A symbol cannot contain a space.`)
  // Code points, as the server counts them: an emoji is not two characters to anybody.
  if ([...sign].length > MAX_SIGN) {
    return no('sign', t`A symbol is at most ${MAX_SIGN} characters long.`)
  }
  // `+-` typed on a keyboard is the table's `+−`, and is stored as that.
  if (isStandardSymbol(sign) || isStandardSymbol(sign.replaceAll('-', '−'))) {
    return no('sign', t`${sign} is already a symbol.`)
  }
  if (own.some((entry) => entry.sign === sign)) {
    return no('sign', t`You already have ${sign}.`)
  }
  if (meaning === '') return no('meaning', t`Say what ${sign} means.`)
  if ([...meaning].length > MAX_MEANING) {
    return no('meaning', t`The meaning is at most ${MAX_MEANING} characters long.`)
  }
  return null
}

/** The six are on the box already, one row away, so the list is what is not. */
const SECTIONS = [
  {
    id: 'position',
    get label() {
      return t`Position`
    },
    ids: ['position'],
  },
  {
    id: 'move',
    get label() {
      return t`Move and ideas`
    },
    ids: ['move', 'about'],
  },
].map((section) =>
  Object.assign(section, {
    symbols: SYMBOL_GROUPS.filter((group) => section.ids.includes(group.id))
      .flatMap((group) => group.symbols)
      .filter((entry) => !QUICK_MARKS.includes(entry.sign)),
  }),
)

/**
 * Every sign beside the six, with what it means, and the owner's own to add to: the panel
 * behind the `+`.
 *
 * Each entry says its meaning in words, because that is what the panel is for: nobody
 * remembers which of ⩲ and ⩱ is White's. An entry is one raised key with its pin attached. It
 * was a line of plain text with a loose pin at its far end first, and neither did the text look
 * pressable nor could one tell which sign a pin between two columns belonged to (the owner,
 * 2026-12-27). The line at the top says what the two presses do.
 *
 * The pin puts the sign in the box's own row, beside the six: which ones somebody uses all the
 * time is theirs to say.
 *
 * Only the list scrolls. The way out stays above it and the owner's own signs are added below
 * it, where on a short window they used to be under the fold.
 *
 * It is not modal. The board and the text beside it stay live, and it stays open over several
 * presses, since a move often takes two signs. `role="dialog"` also makes the board's keys
 * stand down while it is up (`useBoardKeys`), so an arrow key does not step the game away from
 * the move being marked.
 *
 * It lives inside the note box, and that box saves itself when focus leaves it. So a press on
 * a button here never moves the focus (Safari would drop it on the page, the box would take
 * that for leaving), focus is put somewhere inside whenever the button that has it is about to
 * go, and closing gives it back to whatever had it. For the same reason the add row is no
 * `<form>`: inside another one it would submit that one.
 */
export function SymbolPicker({
  symbols,
  own,
  onToggle,
  pinned,
  onPin,
  onSaveOwn,
  loaded = true,
  saving = false,
  error,
  onClose,
  className,
}: SymbolPickerProps) {
  const { t } = useLingui()
  const panel = useRef<HTMLDivElement>(null)
  const signField = useRef<HTMLInputElement>(null)
  const meaningField = useRef<HTMLInputElement>(null)
  const [sign, setSign] = useState('')
  const [meaning, setMeaning] = useState('')
  const [refused, setRefused] = useState<Refusal | null>(null)
  /** The sign on its way to the server: the row empties when it is in `own`, not before. */
  const [adding, setAdding] = useState<string | null>(null)

  if (adding !== null && own.some((entry) => entry.sign === adding)) {
    setAdding(null)
    setSign('')
    setMeaning('')
  }

  // A layout effect, so that on the way out the panel is still there to be asked whether it
  // has the focus: an element that is removed with it takes it to the page without a blur.
  useLayoutEffect(() => {
    const node = panel.current
    const before = document.activeElement
    node?.focus({ preventScroll: true })
    return () => {
      if (node?.contains(document.activeElement) && before instanceof HTMLElement) {
        before.focus({ preventScroll: true })
      }
    }
  }, [])

  function edit(set: (value: string) => void, value: string) {
    set(value)
    setRefused(null)
    setAdding(null)
  }

  function add() {
    if (saving || !loaded) return
    const entry = { sign: sign.trim(), meaning: meaning.trim() }
    const no = refusal(entry.sign, entry.meaning, own)
    setRefused(no)
    if (no) {
      const field = no.field === 'sign' ? signField : meaningField
      field.current?.focus()
      return
    }
    // Off the Add button, which is about to be disabled, and ready for the next one.
    signField.current?.focus()
    setAdding(entry.sign)
    onSaveOwn([...own, entry])
    if (!symbols.includes(entry.sign)) onToggle(entry.sign)
  }

  function onFieldKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    add()
  }

  const message = refused?.reason ?? error?.message ?? null

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={t`Symbols and what they mean`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.stopPropagation()
        onClose()
      }}
      onMouseDown={(event) => {
        if (!(event.target instanceof Element && event.target.closest('input'))) {
          event.preventDefault()
        }
      }}
      className={cn(
        'bb-pop-in flex max-h-[min(30rem,65dvh)] flex-col overflow-hidden rounded-md border border-edge-strong bg-elevated outline-none shadow-[0_1.125rem_2.5rem_-1.125rem_var(--bb-shadow)]',
        className,
      )}
    >
      <div className="flex flex-none items-start gap-2 border-b border-edge py-1.5 pr-1.5 pl-3">
        <p className="min-w-0 flex-1 py-1 text-data text-dim">
          <Trans>
            Click a symbol to put it on the move.{' '}
            <Pin aria-label={t`The pin`} className="inline size-3 align-[-0.0625rem]" /> keeps it in
            the row beside <span className="font-mono">??</span>.
          </Trans>
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t`Close`}
          title={t`Close (Esc)`}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>

      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-3 py-2.5">
        {/* First, or a sign just added would be out of sight below all the others. */}
        {own.length > 0 ? (
          <Group label={t`Your own`}>
            {own.map(({ sign, meaning }) => (
              <Entry
                key={sign}
                sign={sign}
                meaning={meaning}
                on={symbols.includes(sign)}
                onToggle={onToggle}
                pinned={pinned.includes(sign)}
                onPin={onPin}
                removing={saving}
                onRemove={() => {
                  panel.current?.focus({ preventScroll: true })
                  onSaveOwn(own.filter((other) => other.sign !== sign))
                }}
              />
            ))}
          </Group>
        ) : null}
        {SECTIONS.map((section) => (
          <Group key={section.id} label={section.label}>
            {section.symbols.map((entry) => (
              <Entry
                key={entry.sign}
                sign={entry.sign}
                meaning={entry.meaning}
                on={symbols.includes(entry.sign)}
                onToggle={onToggle}
                pinned={pinned.includes(entry.sign)}
                onPin={onPin}
                pinnable={loaded}
              />
            ))}
          </Group>
        ))}
      </div>

      <div className="flex-none border-t border-edge px-3 py-2">
        <div className="flex items-center gap-1.5">
          <span className="flex-none text-label text-dim max-md:hidden">
            <Trans>Add your own</Trans>
          </span>
          <Input
            ref={signField}
            inputSize="sm"
            value={sign}
            onChange={(event) => edit(setSign, event.target.value)}
            onKeyDown={onFieldKey}
            aria-label={t`Symbol`}
            aria-invalid={refused?.field === 'sign' || undefined}
            placeholder="★"
            autoComplete="off"
            className="w-14 flex-none text-center font-mono text-lead max-md:h-9"
          />
          <Input
            ref={meaningField}
            inputSize="sm"
            value={meaning}
            onChange={(event) => edit(setMeaning, event.target.value)}
            onKeyDown={onFieldKey}
            aria-label={t`What it means`}
            aria-invalid={refused?.field === 'meaning' || undefined}
            placeholder={t`What it means`}
            autoComplete="off"
            className="flex-1 max-md:h-9"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving || !loaded}
            onClick={add}
            className="max-md:h-9"
          >
            <Trans comment="Button that adds a symbol of the reader’s own">Add</Trans>
          </Button>
        </div>
        {message ? (
          <p role="alert" className="bb-error mt-1.5">
            {message}
          </p>
        ) : null}
      </div>
    </div>
  )
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-none flex-col gap-1.5">
      <h3 id={id} className="text-label font-medium text-soft">
        {label}
      </h3>
      {/* As many columns as have room for the longest meaning in full; on a phone that is one. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-1.5">{children}</div>
    </div>
  )
}

/**
 * One sign and its meaning, its pin, and for one of the owner's own the way to remove it. The
 * meaning is the button's name and the sign is not: a screen reader has no word for ⩲, or the
 * wrong one.
 */
function Entry({
  sign,
  meaning,
  on,
  onToggle,
  pinned,
  onPin,
  pinnable = true,
  onRemove,
  removing,
}: {
  sign: string
  meaning: string
  on: boolean
  onToggle: (sign: string) => void
  pinned: boolean
  onPin: (sign: string) => void
  pinnable?: boolean
  onRemove?: () => void
  removing?: boolean
}) {
  const { t } = useLingui()
  return (
    <ButtonGroup label={meaning} className="flex min-w-0 max-md:h-9">
      <ButtonGroupItem
        aria-label={meaning}
        title={on ? t`Take ${sign} off the move` : t`Put ${sign} on the move`}
        aria-pressed={on}
        onClick={() => onToggle(sign)}
        className="min-w-0 flex-1 justify-start gap-2 px-1.5 text-data aria-pressed:bg-selected aria-pressed:text-ink"
      >
        <span
          aria-hidden
          className="w-7 flex-none text-center font-mono text-lead font-semibold text-ink"
        >
          {sign}
        </span>
        <span className="truncate">{meaning}</span>
      </ButtonGroupItem>
      <ButtonGroupItem
        disabled={!pinnable}
        aria-label={pinned ? t`Unpin ${sign}` : t`Pin ${sign}`}
        title={pinned ? t`Take ${sign} out of the row` : t`Keep ${sign} in the row`}
        onClick={() => onPin(sign)}
        // Filled is pinned. Not `aria-pressed`, whose fill says that the sign is on the move.
        className={cn(
          'min-w-7 flex-none px-0 max-md:min-w-9 [&_svg]:size-3.5',
          pinned ? 'text-accent-teal enabled:hover:text-accent-teal' : 'text-dim-2',
        )}
      >
        <Pin aria-hidden className={cn(pinned && 'fill-current')} />
      </ButtonGroupItem>
      {onRemove ? (
        <ButtonGroupItem
          disabled={removing}
          aria-label={t`Remove ${sign} from your symbols`}
          title={t`Remove ${sign} from your symbols. Notes that carry it keep it.`}
          onClick={onRemove}
          className="min-w-7 flex-none px-0 text-dim-2 enabled:hover:text-blunder max-md:min-w-9 [&_svg]:size-3.5"
        >
          <Trash2 aria-hidden />
        </ButtonGroupItem>
      ) : null}
    </ButtonGroup>
  )
}
