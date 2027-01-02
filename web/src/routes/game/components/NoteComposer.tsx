import { Trans, useLingui } from '@lingui/react/macro'
import { Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { CopyNoteLink } from '@/components/notes/CopyNoteLink'
import { DeleteNoteDialog } from '@/components/notes/DeleteNoteDialog'
import { shapeSummary } from '@/components/notes/shapeSummary'
import { Button } from '@/components/ui/button'
import { FIELD } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { OwnSymbol } from '@/lib/api/types'
import { GLYPHS } from '@/lib/chess/classification'
import { QUICK_MARKS, glyphOfSign, symbolMeaning } from '@/lib/chess/noteSymbols'
import { commitsOnEnter } from '@/lib/ui/shortcuts'
import { cn } from '@/lib/utils'

import type { GameNote } from '../gameModel'
import type { NoteContent, NoteView } from '../noteWriter'
import { targetHasMove, type NoteTarget } from '../notesModel'
import { SymbolPicker } from './SymbolPicker'

/**
 * One place in the strip of signs, of one width, so that the strip starts at the left and grows
 * with each sign somebody pins. Narrow, since a dozen of them stand beside a move's name; a
 * finger's are as wide as leaves the usual eleven in one line of the box.
 */
const SIGN =
  'w-7 flex-none rounded-tool px-0 not-pointer-coarse:@max-[34rem]:w-6 pointer-coarse:w-9 pointer-coarse:@max-[30rem]:w-7 pointer-coarse:@max-[24.5rem]:w-[1.4rem] pointer-coarse:@max-[20.75rem]:w-[1.3rem]'

export interface NoteComposerProps {
  /** What the note hangs on, already worked out by `noteTarget`. */
  target: NoteTarget
  /** What is on it: the stored note with whatever is still being saved over it. */
  content: NoteView
  /** The stored note itself, for its link. */
  note?: GameNote | null
  /** In place of the move's name: the two moves of an answered mistake (`GamePage`). */
  lead?: ReactNode
  /** What the empty box asks. Its own question for the position, the game or a kept line. */
  placeholder?: string
  /** Every tag the owner has used, for the tag box's suggestions (`GET /notes/tags`). */
  knownTags?: readonly string[]
  ownSymbols?: readonly OwnSymbol[]
  /** The signs the owner keeps on the box, beside the six that always are. */
  pinned?: readonly string[]
  onPin?: (sign: string) => void
  onSaveOwn?: (own: OwnSymbol[]) => void
  /** Whether the two lists above are what is stored, rather than not read yet. */
  symbolsLoaded?: boolean
  savingOwn?: boolean
  ownError?: Error | null
  onWrite: (patch: Partial<NoteContent>) => void
  onToggleSymbol: (sign: string) => void
  /** Take everything off this move. */
  onDelete?: () => void
  onClose: () => void
  /** The note here is still being read: nothing is typed over what may be there. */
  waiting?: boolean
  /** Leave annotating: the box goes. Absent where it is not a mode's (a round). */
  onDone?: () => void
  /** Open the symbols and the tags upwards: low in a column there is no room below. */
  opensUp?: boolean
  /**
   * Whether what is drawn on the board now goes to this note. Not while a question of Retry
   * mistakes stands, when the move the note is about is not on the board.
   */
  canDraw?: boolean
  /** The touch way to draw: a finger draws instead of moving pieces while it is on. */
  drawing?: boolean
  onDrawing?: (drawing: boolean) => void
  /**
   * What had the keyboard in the box this one replaces, from one box to the next: the page
   * mounts a new one for each place, and focus inside the old would fall to the page, where
   * the next letters typed are the board's shortcuts.
   */
  carry?: { take: () => ComposerFocus | null; leave: (focus: ComposerFocus) => void }
  className?: string
}

/** The text, or the choice between an answered mistake's two moves. */
export type ComposerFocus = 'text' | 'lead'

/** The textarea's DOM id: the page focuses it from the Note button and the move list. */
export const COMPOSER_TEXT_ID = 'note-composer-text'

/** How many suggestions the tag box offers at once: a list, not a catalogue. */
const MAX_SUGGESTIONS = 6

function sameTags(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((tag, index) => tag === right[index])
}

/**
 * The annotation box: what the reader has to say about the move on the board.
 *
 * It stands under the moves while a game is being annotated, and is always whole; in a column
 * with room for one pane it has the graph's place meanwhile, and on a phone it is over the board,
 * clear of the keyboard. It used to be one line docked at the
 * foot of the move table that opened over it (#45), which kept the table tall and made writing
 * something you went looking for; the owner asked for the box to be the place annotating
 * happens, with the signs every chess program has (2026-12-27). So the marks are on it, one
 * press each, and the full set with its meanings is one press further (`SymbolPicker`).
 *
 * Three ways to say something and one note: a sign, a sentence and what is drawn on the board
 * all go to the same place. A sign and a drawing are saved as they are made. The text is saved
 * when focus leaves the box, on Enter, and when the board moves on under it: **what was typed
 * belongs to the move it was typed on.** The page mounts one box per place (`targetPlace` is
 * its key), so stepping on unmounts this one, and unmounting saves. Until this box, unsaved
 * text followed the reader to the next move instead; with a box that names its move, that
 * would have put a remark about one move on another.
 *
 * What is in the box and what is stored are compared on the words, trimmed: the server stores
 * them trimmed, and a tag typed but never committed rides along with a save, so either would
 * otherwise read as an edit nobody made, and be written again by the next blur.
 *
 * It says which move it is about, since the board is in the other column. A note on a line
 * says too that writing it keeps the line, the one consequence that is not obvious.
 *
 * Tags are chips: typed with Enter or a comma, offered from what has been used before, and
 * removed by clicking them. Nothing is normalised here beyond trimming and case-folding
 * duplicates away: the backend owns the tag vocabulary.
 */
export function NoteComposer({
  target,
  content,
  note,
  lead,
  placeholder,
  knownTags,
  ownSymbols = [],
  pinned = [],
  onPin,
  onSaveOwn,
  symbolsLoaded = true,
  savingOwn,
  ownError,
  onWrite,
  onToggleSymbol,
  onDelete,
  onClose,
  waiting = false,
  onDone,
  opensUp = false,
  canDraw = false,
  drawing = false,
  onDrawing,
  carry,
  className,
}: NoteComposerProps) {
  const { t } = useLingui()
  const [text, setText] = useState(content.text)
  const [tags, setTags] = useState<string[]>(content.tags)
  const [draft, setDraft] = useState('')
  const [tagging, setTagging] = useState(false)
  const [picking, setPicking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const box = useRef<HTMLElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  /** What the box was last saved as or filled from: what "changed" is measured against. */
  const [stored, setStored] = useState({ text: content.text, tags: content.tags })
  /** What the page last handed in, which trails `stored` for as long as a save takes. */
  const [seen, setSeen] = useState(stored)
  const dirty =
    text.trim() !== stored.text.trim() || !sameTags(tags, stored.tags) || draft.trim().length > 0
  if (content.text !== seen.text || !sameTags(content.tags, seen.tags)) {
    // Adjusted during the render that saw it change, so the old words are never painted under
    // the new note. Words being typed stay, whatever has arrived under them.
    const arrived = { text: content.text, tags: content.tags }
    setSeen(arrived)
    setStored(arrived)
    if (!dirty) {
      setText(content.text)
      setTags(content.tags)
    }
  }

  const suggestions = useMemo(() => {
    const query = draft.trim().toLowerCase()
    const taken = new Set(tags.map((tag) => tag.toLowerCase()))
    return (knownTags ?? [])
      .filter((tag) => !taken.has(tag.toLowerCase()) && tag.toLowerCase().includes(query))
      .slice(0, MAX_SUGGESTIONS)
  }, [draft, knownTags, tags])

  function addTag(value: string) {
    const tag = value.trim()
    if (!tag) return
    setDraft('')
    setTags((current) =>
      current.some((existing) => existing.toLowerCase() === tag.toLowerCase())
        ? current
        : [...current, tag],
    )
  }

  function save() {
    // A tag half-typed and never committed is still a tag the reader meant.
    const all = draft.trim() ? [...tags, draft.trim()] : tags
    const body = text.trim()
    // The box becomes what is sent, so nothing about it reads as an edit a moment later.
    setText(body)
    setTags(all)
    setDraft('')
    setStored({ text: body, tags: all })
    onWrite({ text: body, tags: all })
  }

  // Leaving the move saves what was typed on it, however it was left: the page takes this box
  // away, and a box that is taken away gets no blur.
  const leave = useRef<() => void>(() => {})
  useEffect(() => {
    leave.current = () => {
      if (!dirty) return
      onWrite({ text: text.trim(), tags: draft.trim() ? [...tags, draft.trim()] : tags })
    }
  })
  useEffect(() => () => leave.current(), [])

  // Layout effects: on the way out the old box is still in the page to be asked, and on the
  // way in the new one takes the keyboard within the same commit.
  const leadRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const had = carry?.take()
    const field = textRef.current
    if (had === 'text' && field) {
      field.focus({ preventScroll: true })
      field.setSelectionRange(field.value.length, field.value.length)
    } else if (had === 'lead') {
      // The group's one tab stop: the chosen move.
      leadRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
    }
    return () => {
      const active = document.activeElement
      // Looked up now: the choice comes with the answer, long after this box was mounted.
      const lead = leadRef.current
      if (active === field) carry?.leave('text')
      else if (lead?.contains(active)) carry?.leave('lead')
    }
  }, [carry])

  useEffect(() => {
    if (!picking) return
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && box.current?.contains(event.target)) return
      setPicking(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [picking])

  const hasMove = targetHasMove(target)
  // Whatever else is on the move comes after the pinned ones, to be read and taken off again.
  const signs = [
    ...new Set([...pinned, ...content.symbols.filter((mark) => !QUICK_MARKS.includes(mark))]),
  ]
  const drawn = shapeSummary(content.shapes)
  /** Tags do not start a note, so on a new one they are not stored yet, and the row says so. */
  const looseTag =
    content.id === null &&
    (tags.length > 0 || draft.trim().length > 0) &&
    !text.trim() &&
    content.symbols.length === 0 &&
    content.shapes.length === 0
  const something =
    content.id !== null || content.symbols.length > 0 || content.shapes.length > 0
  // In the colour it has in the move list, so the strip is also its legend.
  const sign = (mark: string, title: string) => {
    const glyph = glyphOfSign(mark)
    return (
      <Button
        key={mark}
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={content.symbols.includes(mark)}
        aria-label={symbolMeaning(mark, ownSymbols)}
        title={title}
        disabled={!hasMove}
        onClick={() => onToggleSymbol(mark)}
        className={cn(SIGN, 'font-mono text-lead font-semibold', glyph && GLYPHS[glyph].textClass)}
      >
        {mark}
      </Button>
    )
  }

  return (
    <section
      ref={box}
      data-testid="note-composer"
      aria-label={t`Your note`}
      className={cn('@container relative flex min-w-0 flex-col gap-1.5 bg-surface px-3.5 py-1.5', className)}
      // A press anywhere in the box but its fields keeps focus where it is: on a button it
      // would blur the text and save it half-written, and where a click does not focus the
      // button (Safari) the box would not know the reader is still in it.
      onMouseDown={(event) => {
        if (!(event.target instanceof Element && event.target.closest('textarea,input'))) {
          event.preventDefault()
        }
      }}
      // Focus moving within the box (text, tags, a button) is not leaving it.
      onBlur={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && event.currentTarget.contains(next)) return
        // Nor is the question whether to delete it: saved now, it would be written to be deleted.
        if (dirty && !deleting) save()
      }}
    >
      {/* What it is about, the marks, and the way to the rest: one row where there is room.
          It wraps for the two tabs of an answered mistake, which stand where the name does. */}
      <div className="relative">
        <div
          className={cn(
            'flex flex-wrap items-start gap-x-2.5 gap-y-1.5',
            onDone && 'pr-9 pointer-coarse:pr-0',
          )}
        >
          {lead ? (
            <div ref={leadRef}>{lead}</div>
          ) : (
            <h2
              className={cn(
                'flex h-control-sm min-w-0 items-center gap-2 text-lead',
                onDone && 'pointer-coarse:pr-10',
              )}
            >
              <span className="truncate font-mono font-semibold text-ink">
                {target.kind === 'game' ? <Trans>The whole game</Trans> : target.label}
              </span>
              {target.line && content.id === null ? (
                <span className="flex-none text-label text-dim">
                  <Trans>keeps the line up to here</Trans>
                </span>
              ) : null}
            </h2>
          )}
          {/* Beside a name the signs wrap within what is left of the row; beside the two tabs of
              an answered mistake that would be a narrow column, so there they go under them. */}
          {/* A sign judges a move of a game. The Board without one has only a position. */}
          {target.kind === 'position' ? null : (
            <div className="flex min-w-0 items-start gap-1.5 pointer-coarse:basis-full">
              {/* One strip and no box per sign, as in the bar under the board. */}
              <div
                role="group"
                aria-label={t`Symbols`}
                className="flex min-w-0 flex-wrap items-center rounded-tool bg-panel px-0.5"
              >
                {QUICK_MARKS.map((mark, index) =>
                  sign(mark, t`${symbolMeaning(mark)} (${index + 1})`),
                )}
                {signs.length > 0 ? (
                  <span aria-hidden className="mx-1 h-4 w-px flex-none bg-hairline" />
                ) : null}
                {signs.map((mark) => sign(mark, symbolMeaning(mark, ownSymbols)))}
              </div>
              {/* Beside the strip and not in it: it opens the full set, and is no sign. */}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-expanded={picking}
                aria-haspopup="dialog"
                disabled={!hasMove}
                onClick={() => setPicking((open) => !open)}
                aria-label={t`More symbols`}
                title={t`More symbols`}
                className="flex-none rounded-tool bg-panel"
              >
                <Plus aria-hidden />
              </Button>
            </div>
          )}
        </div>
        {/* Out of the row, so that it stays in the corner when the row wraps. */}
        {onDone ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t`Stop annotating`}
            title={t`Stop annotating (Esc)`}
            onClick={onDone}
            className="absolute top-0 right-0"
          >
            <X aria-hidden />
          </Button>
        ) : null}
      </div>

      <Textarea
        ref={textRef}
        id={COMPOSER_TEXT_ID}
        value={text}
        readOnly={waiting}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
            return
          }
          // Enter saves; Shift+Enter is the new line (`commitsOnEnter`).
          if (commitsOnEnter(event)) {
            event.preventDefault()
            save()
          }
        }}
        placeholder={
          placeholder ??
          (target.kind === 'game'
            ? t`What is worth remembering about this game?`
            : hasMove
              ? t`Comment on this move…`
              : t`Comment on this position…`)
        }
        aria-label={t`Note text`}
        // Two lines and a fixed height: every line here is a row off the move table, and a box
        // that grew with its text would push the moves about while somebody types. A longer
        // note scrolls, and reads whole in the Notes tab. On a phone they come off the board.
        // In a narrow column the box has the graph's height and the text what is left of it.
        className="h-[3.25rem] flex-[1_0_auto] resize-none px-2.5 py-1.5 text-lead text-ink"
      />

      {content.error ? (
        <p role="alert" className="text-label text-blunder">
          <Trans>Not saved: {content.error.message}</Trans>
        </p>
      ) : null}

      <div className="relative flex min-h-6 items-center gap-2 text-label text-dim">
        {!content.error && suggestions.length > 0 && (tagging || draft.trim().length > 0) ? (
          // Over what is next to the row rather than in it, so offering a tag moves nothing.
          <div
            className={cn(
              opensUp ? 'bottom-full mb-1' : 'top-full mt-1',
              'absolute inset-x-0 z-20 flex flex-wrap gap-1 rounded-md border border-edge-strong bg-selected px-1.5 py-1 shadow-lg',
            )}
            data-testid="tag-suggestions"
          >
            {suggestions.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => addTag(tag)}
                className="rounded-sm border border-edge bg-elevated px-1.5 py-0.5 font-mono text-label text-soft hover:border-accent-teal/50 hover:text-ink"
              >
                {tag}
              </button>
            ))}
          </div>
        ) : null}

        {drawn ? (
          <span className="flex-none">{drawn}</span>
        ) : looseTag ? (
          <span className="min-w-0 truncate">
            <Trans>Kept once there is a comment</Trans>
          </span>
        ) : null}
        {/* A finger has no right button, so where there is one the gesture is a switch. */}
        {canDraw && onDrawing ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={drawing}
            onClick={() => onDrawing(!drawing)}
            title={t`Draw arrows and circles on the board`}
            className="-ml-1.5 hidden rounded-tool px-2 pointer-coarse:inline-flex"
          >
            <Pencil aria-hidden />
            <Trans context="on the board, with a finger">Draw</Trans>
          </Button>
        ) : null}

        {/* The tags and their field scroll sideways within what the buttons leave. The padding,
            taken back by the margin, is room for the focus ring. */}
        <div className="-my-1 flex min-w-[3rem] flex-1 items-center justify-end gap-1.5 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => {
                // The chip goes, so the keyboard goes back to the text first: a focused element
                // that is unmounted takes focus to the page without a blur in every browser.
                textRef.current?.focus()
                setTags((current) => current.filter((entry) => entry !== tag))
              }}
              title={t`Remove “${tag}”`}
              className="flex flex-none items-center gap-1 rounded-sm border border-edge bg-chip-info px-1.5 py-0.5 font-mono text-label text-soft hover:text-ink"
            >
              {tag}
              <X className="size-2.5" aria-hidden />
            </button>
          ))}
          <input
            value={draft}
            readOnly={waiting}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={() => setTagging(true)}
            onBlur={() => setTagging(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault()
                addTag(draft)
                return
              }
              // Backspace on an empty box takes the last chip back, as a chip list should.
              if (event.key === 'Backspace' && draft === '') setTags((current) => current.slice(0, -1))
            }}
            placeholder={t`tag…`}
            aria-label={t`Tags`}
            className={cn(FIELD, 'h-6 w-24 flex-none px-2 font-mono text-label text-ink')}
          />
        </div>

        {content.pending ? (
          <Loader2 className="size-3.5 flex-none animate-spin" aria-label={t`Saving the note…`} />
        ) : null}
        {dirty || content.error ? (
          <Button type="button" size="xs" onClick={save} title={t`Save this note (Enter)`}>
            <Trans>Save note</Trans>
          </Button>
        ) : null}
        {/* The saved note's link: its own anchor, and not the board's. The game's payload leaves
            the game's id out of its notes, so it is put back here. */}
        {note && content.id === note.id && target.gameId !== null ? (
          <CopyNoteLink
            key={note.id}
            note={{ ...note, game_id: target.gameId }}
            place="game"
            variant="ghost"
            size="icon-xs"
            className="text-soft"
          />
        ) : null}
        {something && onDelete ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setDeleting(true)}
            aria-label={t`Delete this note`}
            title={t`Delete this note, with its symbols and arrows`}
            className="text-soft hover:not-disabled:text-blunder"
          >
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>

      {picking && hasMove ? (
        <SymbolPicker
          symbols={content.symbols}
          own={ownSymbols}
          pinned={pinned}
          onPin={(mark) => onPin?.(mark)}
          onToggle={onToggleSymbol}
          onSaveOwn={(own) => onSaveOwn?.(own)}
          loaded={symbolsLoaded}
          saving={savingOwn}
          error={ownError}
          onClose={() => setPicking(false)}
          className={cn(
            'absolute inset-x-3.5 z-30',
            // 25rem is the graph, this box and the page's two header rows.
            opensUp ? 'bottom-full mb-1.5 max-h-[min(30rem,100dvh-25rem)]' : 'top-full mt-1.5',
          )}
        />
      ) : null}

      {deleting ? (
        <DeleteNoteDialog
          text={text}
          onConfirm={() => {
            setDeleting(false)
            setText('')
            setTags([])
            setDraft('')
            setStored({ text: '', tags: [] })
            textRef.current?.focus()
            onDelete?.()
          }}
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </section>
  )
}
