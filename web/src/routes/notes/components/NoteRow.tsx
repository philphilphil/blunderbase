/**
 * One note as one line — the list view.
 *
 * The full view is for reading and the grid for finding a note by its position; the list is
 * for finding it by *where it came from*. So a row spends its width on provenance and gives
 * the words one clipped line: when it was written, what it is about and the move, then the
 * game it was written on — who the opponent was, how it went, when it was played — and the
 * tags. Scanning a column of opponents is how "what did I write after losing to him?" gets
 * answered, which neither of the other views can do at a glance.
 *
 * **A row opens in place** into the whole note, drawn by `NoteItem` in the full view's shape,
 * because a view you can only read from is a view you leave (see `NotesPage`). The pencil
 * and the bin are on the closed row as well: with them only inside the note, the list looked
 * like the one view that could not rewrite or delete. The pencil opens the note already
 * being rewritten, the bin asks under the row, and an open row leaves both to the note, so
 * there is never a second set beside the first. The note a link named arrives open.
 *
 * The opponent and the tags are buttons that narrow the list, the same as a tag chip does
 * in the other two views — a row is where you notice the name, so it is where you click it.
 *
 * **On a phone the row is one button** that opens the note, and the tools, the tags and the
 * opponent are in what it opens: seven targets in a strip the height of one finger were seven
 * ways to miss (owner, 2027-01-02).
 *
 * The columns are one template (`LIST_COLUMNS`) shared by the header and every row, which is
 * what keeps them aligned across the date rules that split the list into sections. Where the
 * list is too narrow for a table, a row wraps into the note's line and one line of what
 * matters about it under it.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowUpRight, ChevronRight, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { shapeSummary } from '@/components/notes/shapeSummary'
import { SymbolMarks } from '@/components/notes/SymbolMarks'
import { Readout } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { COLUMN_HEAD, ROW } from '@/components/ui/row'
import { useNoteSymbols } from '@/lib/api/queries'
import type { NoteResponse } from '@/lib/api/types'
import { useNotation } from '@/lib/chess/notationPrefs'
import { useRowContextMenu } from '@/lib/desktop/nativeMenu'
import { useDateFormat, writeDateTime } from '@/lib/i18n/dateFormat'
import { relative } from '@/lib/mcp/status'
import { useIsMobile } from '@/lib/ui/media'
import { cn } from '@/lib/utils'
import { formatGameDate, formatResult, outcomeTone } from '@/routes/games/format'

import { gameLabel, noteHref, oneLine, originLabel, SCOPE_BADGES, scopeOf } from '../presentation'
import { DeleteNote } from './NoteEditor'
import { NoteItem } from './NoteItem'
import { TagChip } from './TagChip'

/**
 * Written · note · about · opponent · result · played · tools.
 *
 * The note is the one column that gives, so the breakpoints are what keep it readable: about
 * 14rem at the least. They ask the *page's* width and not the window's (`@container` on
 * `NotesPage`'s body), because the rail beside it folds away, and because a container's rem
 * is the app's 120% one, the same the columns are cut in. By the window the note was three letters wide at 1024px. The tags have no column: most notes have none, and
 * an empty 9rem was taken from the words. They follow the words instead.
 *
 * Played is 6rem: the reader's date format can be words, and `28. Sept. 2026` is fourteen
 * mono glyphs where a date in figures is ten.
 */
export const LIST_COLUMNS =
  '@[50rem]:grid @[50rem]:items-center @[50rem]:gap-x-3 ' +
  '@[50rem]:grid-cols-[4.5rem_minmax(0,1fr)_9rem_10rem_2.75rem_4.5rem] ' +
  '@[58rem]:grid-cols-[4.5rem_minmax(0,1fr)_9rem_10rem_2.75rem_6rem_4.5rem]'

const HEAD = COLUMN_HEAD

/**
 * The column names, once over the whole list. Nothing to align where rows wrap, so nothing
 * drawn there. They are the app's one column-head style (`COLUMN_HEAD`): caps are for column
 * heads and only for them, which is why the date rules between the sections are sentence
 * case now.
 * None is sortable: the list is in the order it was written, cut by those rules.
 *
 * Held to the panels' own box — the same cap, and a transparent border where theirs is
 * drawn — because the note column is `1fr`: a header even a pixel wider than the rows
 * shifts every column right of it.
 */
export function NoteListHeader() {
  return (
    <div
      className={cn(
        LIST_COLUMNS,
        'max-w-[93rem] border-x border-transparent px-3 pb-0.5 @max-[50rem]:hidden',
      )}
      aria-hidden
    >
      <span className={HEAD}>
        <Trans>Written</Trans>
      </span>
      <span className={HEAD}>
        <Trans>Note</Trans>
      </span>
      <span className={HEAD}>
        <Trans>About</Trans>
      </span>
      <span className={HEAD}>
        <Trans>Opponent</Trans>
      </span>
      <span className={cn(HEAD, 'text-center')}>
        <Trans>Res</Trans>
      </span>
      <span className={cn(HEAD, '@max-[58rem]:hidden')}>
        <Trans>Played</Trans>
      </span>
      <span />
    </div>
  )
}

export interface NoteRowProps {
  note: NoteResponse
  /** The note `/notes?note=12` asked for: opened, and ringed by the note it opens into. */
  highlighted?: boolean
  tagSuggestions?: string[]
  onTagClick?: (tag: string) => void
  /** Clicking the opponent narrows the list to notes on games against them. */
  onOpponentClick?: (name: string) => void
}

export function NoteRow({
  note,
  highlighted = false,
  tagSuggestions = [],
  onTagClick,
  onOpponentClick,
}: NoteRowProps) {
  const { t, i18n } = useLingui()
  const navigate = useNavigate()
  const dateFormat = useDateFormat()
  const [open, setOpen] = useState(highlighted)
  /** Opened by the pencil, so the note starts out being rewritten. */
  const [rewriting, setRewriting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const toggle = () => {
    setOpen((was) => !was)
    setRewriting(false)
  }
  const rewrite = () => {
    setOpen(true)
    setRewriting(true)
  }
  // And opens when a link names it later, too: ⌘K or a row's ↗ on a note with no game goes
  // to `/notes?note=12` without remounting the rows, so the first render is not the only
  // time a row can become the one asked for.
  const [wasHighlighted, setWasHighlighted] = useState(highlighted)
  if (highlighted !== wasHighlighted) {
    setWasHighlighted(highlighted)
    if (highlighted) setOpen(true)
  }

  const scope = scopeOf(note)
  const notate = useNotation()
  const move = originLabel(note, notate)
  const game = note.game
  const when = writeDateTime(new Date(note.created_at), dateFormat)
  const own = useNoteSymbols().data?.own
  const phone = useIsMobile()
  const line = oneLine(note, 400, own)
  // A note without words already says its drawings in the line itself.
  const worded = note.text.trim() !== ''
  const drawn = worded ? shapeSummary(note.shapes) : null

  // The row's right-click menu in the desktop app: what the row itself offers — open it in
  // place, rewrite, delete, go where it was written, narrow to the opponent. An open row
  // leaves rewriting and deleting to the note, which has a menu of its own (`NoteItem`).
  const menu = useRowContextMenu<null>(() => [
    { label: open ? t`Close this note` : t`Open this note`, run: toggle },
    open ? null : { label: t`Rewrite this note`, run: rewrite },
    open ? null : { label: t`Delete this note`, run: () => setDeleting(true) },
    { label: t`Open where this note was written`, run: () => navigate(noteHref(note)) },
    game?.opponent && onOpponentClick
      ? {
          label: t`Show only notes on games against ${game.opponent}`,
          run: () => onOpponentClick(game.opponent!),
        }
      : null,
  ])

  if (phone) {
    return (
      <li data-note-row={note.id} className="border-b border-line last:border-b-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className={cn(
            ROW,
            'flex w-full items-center gap-2.5 px-3 py-2.5 text-left',
            open && 'bg-raised/40',
          )}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className={cn('truncate text-data', worded ? 'text-body-2' : 'text-dim')}>
              {line}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-label text-dim">
              {move ? (
                <span className="flex-none font-mono tabular text-soft-2">{move}</span>
              ) : (
                <span className="flex-none">{i18n._(SCOPE_BADGES[scope])}</span>
              )}
              <SymbolMarks symbols={note.symbols} max={3} />
              <span className="min-w-0 truncate">
                {game?.opponent ??
                  (typeof note.game_id === 'number' ? gameLabel(game, note.game_id) : null)}
              </span>
              {game ? (
                <span
                  className={cn('flex-none font-mono font-semibold tabular', outcomeTone(game.outcome))}
                >
                  {formatResult(game.result)}
                </span>
              ) : null}
              <span className="ml-auto flex-none font-mono tabular">{relative(note.created_at)}</span>
            </span>
          </span>
          <ChevronRight
            className={cn('size-4 flex-none text-faint transition-transform', open && 'rotate-90')}
            aria-hidden
          />
        </button>
        {open ? (
          <div className="bg-raised/40">
            <NoteItem
              note={note}
              layout="stream"
              bare
              highlighted={highlighted}
              tagSuggestions={tagSuggestions}
              onTagClick={onTagClick}
            />
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <li data-note-row={note.id} className="border-b border-line last:border-b-0">
      <div
        onContextMenu={menu ? (event) => menu(null, event) : undefined}
        className={cn(
          LIST_COLUMNS,
          ROW,
          'flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-data',
          open && 'bg-raised/40',
        )}
      >
        <Readout
          num
          className="@max-[50rem]:order-last @max-[50rem]:ml-auto"
          title={t`written ${when}`}
        >
          {relative(note.created_at)}
        </Readout>

        {/*
          The words and, after them, the tags. Where the row wraps, this and the tools are its
          first line: the basis is what the tools and the gap leave, so nothing else fits on
          it. Tags that do not fit wrap out of sight whole, rather than being cut mid-word.
        */}
        <div className="flex min-w-0 items-center gap-2 @max-[50rem]:-order-2 @max-[50rem]:grow @max-[50rem]:basis-[calc(100%-5rem)]">
          <button
            type="button"
            aria-expanded={open}
            onClick={toggle}
            title={open ? t`Close this note` : t`Open this note`}
            className="flex min-w-0 items-center gap-1 text-left text-body-2 transition-colors hover:text-ink"
          >
            <ChevronRight
              className={cn('size-3 flex-none text-faint transition-transform', open && 'rotate-90')}
              aria-hidden
            />
            <span className={cn('truncate', !worded && 'text-dim')}>{line}</span>
          </button>
          {drawn ? <span className="flex-none text-label text-dim">{drawn}</span> : null}
          {note.tags.length ? (
            <span className="flex h-5 max-w-[45%] flex-none flex-wrap gap-1 overflow-hidden pointer-coarse:h-control-xs">
              {note.tags.map((tag) => (
                <TagChip key={tag} tag={tag} onClick={onTagClick} />
              ))}
            </span>
          ) : null}
        </div>

        <span className="flex min-w-0 items-center gap-1.5">
          {/* A fact, so flat text, drawn alike for every kind (see `NoteItem`). */}
          <Readout className="text-meta">{i18n._(SCOPE_BADGES[scope])}</Readout>
          {move ? (
            <span className="truncate font-mono text-label tabular text-soft-2">{move}</span>
          ) : null}
          {/* The column is narrow: three signs, and the hover names every one. */}
          <SymbolMarks symbols={note.symbols} max={3} className="text-label" />
        </span>

        <span className="flex min-w-0 items-center gap-1.5">
          {game?.opponent ? (
            <button
              type="button"
              onClick={() => onOpponentClick?.(game.opponent!)}
              disabled={!onOpponentClick}
              title={t`Show only notes on games against ${game.opponent}`}
              className="min-w-0 truncate text-soft transition-colors enabled:hover:text-accent-teal"
            >
              {game.opponent}
            </button>
          ) : typeof note.game_id === 'number' ? (
            // A model game has no opponent: it is somebody else's game, so it is named by
            // both of its players, the way the library names one.
            <span className="truncate text-dim" title={t`Written on a model game, not one of yours`}>
              {gameLabel(game, note.game_id)}
            </span>
          ) : (
            <span className="text-faint @max-[50rem]:hidden">—</span>
          )}
          {typeof game?.opponent_rating === 'number' ? (
            <span className="flex-none font-mono text-meta tabular text-dim-2">
              {game.opponent_rating}
            </span>
          ) : null}
        </span>

        <span
          className={cn(
            'font-mono font-semibold tabular @[50rem]:text-center',
            game ? outcomeTone(game.outcome) : 'text-faint @max-[50rem]:hidden',
          )}
        >
          {game ? formatResult(game.result) : '—'}
        </span>

        <span className="font-mono text-label tabular text-dim @max-[58rem]:hidden">
          {game ? formatGameDate(game.date, dateFormat) : '—'}
        </span>

        {/* The note's own ghost icons (`NoteItem`), held to the row's height the same way. */}
        <span className="-my-1 flex w-[4.5rem] flex-none items-center justify-end @max-[50rem]:-order-1">
          {open ? null : (
            <>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={rewrite}
                aria-label={t`Rewrite this note`}
                title={t`Rewrite this note`}
                className="text-dim"
              >
                <Pencil className="size-3.5" aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setDeleting(true)}
                aria-label={t`Delete this note`}
                title={t`Delete this note`}
                className="text-dim hover:not-disabled:text-blunder"
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </>
          )}
          <Button asChild variant="ghost" size="icon-xs" className="text-dim">
            <Link
              to={noteHref(note)}
              aria-label={t`Open where this note was written`}
              title={t`Open where this note was written`}
            >
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </span>
      </div>

      {deleting ? <DeleteNote note={note} onClose={() => setDeleting(false)} /> : null}

      {open ? (
        <div className="px-3 pt-0.5 pb-2.5 @[50rem]:pl-[5.75rem]">
          <NoteItem
            note={note}
            layout="stream"
            startEditing={rewriting}
            highlighted={highlighted}
            tagSuggestions={tagSuggestions}
            onTagClick={onTagClick}
          />
        </div>
      ) : null}
    </li>
  )
}
