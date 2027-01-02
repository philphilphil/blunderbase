/**
 * The tag box: chips that can be taken off, and one input that adds another.
 *
 * The suggestions come from `GET /notes/tags`, which is every tag already in use with how
 * many notes carry it — offered through a native `<datalist>` so the list behaves like the
 * browser's own completion and needs no floating panel of its own.
 *
 * The whole box is one FIELD (the sunk fill and inner top shade every place you type into
 * wears), since it is one place you type into; the chips inside it are bordered with no
 * face, like the tag chips on a card, and its caret is found by the accent border the box
 * takes while the input inside has focus.
 */
import { useLingui } from '@lingui/react/macro'
import { useId, useState } from 'react'

import { FIELD } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export interface TagEditorProps {
  tags: string[]
  onChange: (next: string[]) => void
  /** Every tag in use, for completion. */
  suggestions?: string[]
  placeholder?: string
  className?: string
  /** Announced on the input — a note's tags, or a filter's. */
  label?: string
}

/**
 * Trimmed, and nothing else: the backend's `normalize_tags` keeps the writer's case and
 * folds only for de-duplication, so lower-casing or hyphenating here would invent a second
 * vocabulary and `Endgame` written on the game page would come back as a second tag.
 */
function normalizeTag(raw: string): string {
  return raw.trim()
}

export function TagEditor({
  tags,
  onChange,
  suggestions = [],
  placeholder,
  className,
  label,
}: TagEditorProps) {
  // The two defaults are resolved in the body rather than in the parameter list: they are
  // words now, and `t` is a hook result that does not exist yet where a default would run.
  const { t } = useLingui()
  const hint = placeholder ?? t`add a tag`
  const name = label ?? t`Tags`
  const [draft, setDraft] = useState('')
  const listId = useId()

  function commit(raw: string) {
    const tag = normalizeTag(raw)
    setDraft('')
    // Case-insensitively, the way the backend de-duplicates: `Endgame` twice is one tag.
    if (!tag || tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return
    onChange([...tags, tag])
  }

  const taken = new Set(tags.map((tag) => tag.toLowerCase()))
  const offered = suggestions.filter((tag) => !taken.has(tag.toLowerCase()))

  return (
    <div
      className={cn(
        FIELD,
        'flex flex-wrap items-center gap-1 px-1.5 py-1 focus-within:border-accent-teal',
        className,
      )}
    >
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex h-5 items-center gap-1 rounded-sm border border-edge px-1.5 text-meta text-soft pointer-coarse:h-control-xs pointer-coarse:pr-0 pointer-coarse:text-label"
        >
          {tag}
          <button
            type="button"
            aria-label={t`Remove the tag ${tag}`}
            onClick={() => onChange(tags.filter((one) => one !== tag))}
            className="text-faint transition-colors hover:text-blunder pointer-coarse:size-control-xs"
          >
            ×
          </button>
        </span>
      ))}
      <input
        type="text"
        value={draft}
        list={offered.length ? listId : undefined}
        aria-label={name}
        placeholder={hint}
        onChange={(event) => {
          const value = event.target.value
          // A comma is how a list is typed, and picking from the datalist fires a change
          // with the whole tag — both end the tag rather than leaving it in the box.
          if (value.endsWith(',')) commit(value.slice(0, -1))
          else setDraft(value)
        }}
        onBlur={() => commit(draft)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit(draft)
            return
          }
          if (event.key === 'Backspace' && draft === '' && tags.length) {
            event.preventDefault()
            onChange(tags.slice(0, -1))
          }
        }}
        className="min-w-[6rem] flex-1 bg-transparent text-label text-ink outline-none placeholder:text-faint"
      />
      {offered.length ? (
        <datalist id={listId}>
          {offered.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
      ) : null}
    </div>
  )
}
