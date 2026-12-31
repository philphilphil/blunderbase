/**
 * One note, in either of the two shapes this screen draws it in.
 *
 * **Full** (`stream` in the code, see `viewMode.ts`) is a wide panel, two to a row: the
 * position on the left, the words beside it, everything about the note under them. It is the
 * reading shape — full text, nothing clipped, a column capped at a readable measure — and it
 * is what the page opens in.
 *
 * **Grid** (`sheet`) is a tile: the position on top at full width, the words clamped under
 * it. It is the browsing shape, and it works because chess memory is visual — you find the
 * note about the Berlin by seeing the Berlin, which no amount of prose does as fast.
 *
 * One component rather than two because the two differ only in the arrangement of the same
 * parts and must never differ in anything else: the same provenance, the same tags, the same
 * editor, the same two-press delete. A note that could be rewritten in one view and not the
 * other would be a bug with a layout for a cause.
 *
 * **The foot is where the note came from and where else it applies**, which is the part a
 * note pinned to a *position* cannot do without. Such a note resurfaces wherever the owner
 * reaches that position again — in the explorer, in the repertoire, in a later game — and a
 * paragraph with no provenance is then a message from a stranger. So it says two things and
 * links both: the move and game it was written on (`gameHref`, which opens that game at that
 * move), and how many games in the library pass through the position (`explorerHref`, which
 * opens the explorer rooted there to show how they went). The third link takes it to the Board:
 * a note saved from there brings back every line that was on it. The variation a note hangs off
 * sits there too, for the same reason: it is about the note, not in it.
 *
 * A note written on a model game rather than one of the owner's says so beside its scope:
 * the same sentence means something different when the game is not theirs.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Library, Network, Pencil, Trash2 } from 'lucide-react'
import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { MiniBoard } from '@/components/board/MiniBoard'
import { BoardIcon } from '@/components/icons/NavIcons'
import { CopyNoteLink } from '@/components/notes/CopyNoteLink'
import { shapeSummary } from '@/components/notes/shapeSummary'
import { SymbolMarks } from '@/components/notes/SymbolMarks'
import { Readout } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { useNoteSymbols } from '@/lib/api/queries'
import type { NoteResponse } from '@/lib/api/types'
import { openOnBoard } from '@/lib/board/openOnBoard'
import { useNotation } from '@/lib/chess/notationPrefs'
import { useRowContextMenu } from '@/lib/desktop/nativeMenu'
import { useDateFormat, writeDateTime } from '@/lib/i18n/dateFormat'
import { relative } from '@/lib/mcp/status'
import { cn } from '@/lib/utils'

import {
  explorerHref,
  gameHref,
  gameLabel,
  lineText,
  originLabel,
  reachLabel,
  SCOPE_BADGES,
  scopeOf,
  wordless,
} from '../presentation'
import { DeleteConfirm, NoteEditor } from './NoteEditor'
import { TagChip } from './TagChip'

const SOURCE_LABELS: Record<string, MessageDescriptor> = {
  mcp: msg`via MCP`,
  live: msg`from live`,
}

/**
 * The same two, as the hover says them. A whole sentence apiece rather than "written " with
 * the chip's words appended: the two halves do not necessarily stay in that order.
 */
const SOURCE_TITLES: Record<string, MessageDescriptor> = {
  mcp: msg`written via MCP`,
  live: msg`written from live`,
}

export type NoteLayout = 'stream' | 'sheet'

export interface NoteItemProps {
  note: NoteResponse
  layout: NoteLayout
  /** The note `/notes?note=12` asked for: ringed, and scrolled to on arrival. */
  highlighted?: boolean
  /** Arrive in the editor: the list's pencil opens a row already being rewritten. */
  startEditing?: boolean
  /** Every tag in use, for the editor's completion. */
  tagSuggestions?: string[]
  /** Clicking a tag chip filters the list by it. */
  onTagClick?: (tag: string) => void
}

export function NoteItem({
  note,
  layout,
  highlighted = false,
  startEditing = false,
  tagSuggestions = [],
  onTagClick,
}: NoteItemProps) {
  const { t, i18n } = useLingui()
  const navigate = useNavigate()
  const dateFormat = useDateFormat()
  const [editing, setEditing] = useState(startEditing)
  const [confirming, setConfirming] = useState(false)
  const host = useRef<HTMLElement>(null)

  // The deep link lands on a page that is already scrolled wherever it was; the note it
  // named has to bring itself into view.
  useEffect(() => {
    if (highlighted) host.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlighted])

  const own = useNoteSymbols().data?.own
  // Under the words, what was drawn; in their place, the signs as well.
  const unsaid = note.text ? shapeSummary(note.shapes) : wordless(note, own)

  const scope = scopeOf(note)
  const notate = useNotation()
  const move = originLabel(note, notate)
  const sheet = layout === 'sheet'

  // The note's right-click menu in the desktop app: the pencil and the bin from its head,
  // and the two links from its foot. The bin's command opens the same two-press confirm.
  // Neither tool is offered while the note is being rewritten, when the head hides them too;
  // a right-click in the editor itself keeps the webview's Cut / Copy / Paste.
  const origin = gameHref(note)
  const from = typeof note.game_id === 'number' ? gameLabel(note.game, note.game_id) : null
  const explorer = explorerHref(note.fen)
  const menu = useRowContextMenu<null>(() => [
    editing ? null : { label: t`Rewrite this note`, run: () => setEditing(true) },
    editing ? null : { label: t`Forget this note`, run: () => setConfirming(true) },
    'separator',
    origin
      ? { label: move ? t`Open ${from} at ${move}` : t`Open ${from}`, run: () => navigate(origin) }
      : null,
    explorer
      ? { label: t`Open this position in the opening explorer`, run: () => navigate(explorer) }
      : null,
    note.fen
      ? {
          label: note.has_board ? t`Open the saved Board` : t`Open on Board`,
          run: () => openOnBoard({ note_id: note.id }),
        }
      : null,
  ])
  const onContextMenu = menu ? (event: React.MouseEvent) => menu(null, event) : undefined
  // Named because the identifier is the placeholder a translator sees in "written {when}".
  const when = writeDateTime(new Date(note.created_at), dateFormat)

  const parts = {
    heads: (
      // The kind, the model-game mark, who wrote it and when are facts, so all four are flat
      // readouts; "game" and "loose" are drawn alike and the word carries the difference.
      // They had worn a box (and "loose" a dashed one), which put them in the same shape as
      // the tags under them, and a tag is the one thing on the card that can be pressed.
      <div className="flex flex-wrap items-center gap-1.5">
        <Readout className="text-meta">{i18n._(SCOPE_BADGES[scope])}</Readout>
        {/* The move is named up here only for a sign to stand beside; the foot has it too. */}
        {note.symbols?.length ? (
          <span className="inline-flex min-w-0 items-baseline gap-1 text-label">
            {move ? <span className="font-mono tabular text-soft-2">{move}</span> : null}
            <SymbolMarks symbols={note.symbols} />
          </span>
        ) : null}
        {note.game?.is_owner_game === false ? (
          <Readout className="text-meta" title={t`Written on a model game, not one of yours`}>
            <Trans>model game</Trans>
          </Readout>
        ) : null}
        {note.source && SOURCE_LABELS[note.source] ? (
          <Readout
            className="text-meta"
            title={i18n._(SOURCE_TITLES[note.source] ?? SOURCE_LABELS[note.source]!)}
          >
            {i18n._(SOURCE_LABELS[note.source]!)}
          </Readout>
        ) : null}
        <span className="flex-1" />
        <Readout num title={t`written ${when}`}>
          {relative(note.created_at)}
        </Readout>
        {/* Ghost icons: a face on tools repeated on every card would be a wall of buttons.
            The negative margin keeps their 24px target from growing the line; `ml-auto`
            keeps them at the right edge when a narrow card wraps them. The link stays while
            the note is being rewritten: it leads to the note, not to its words. */}
        <span className="-my-1 ml-auto flex items-center empty:hidden">
          <CopyNoteLink
            note={note}
            place="notes"
            variant="ghost"
            size="icon-xs"
            className="text-dim"
          />
          {editing ? null : (
            <>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setEditing(true)}
                aria-label={t`Rewrite this note`}
                title={t`Rewrite this note`}
                className="text-dim"
              >
                <Pencil className="size-3.5" aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setConfirming((was) => !was)}
                aria-label={t`Forget this note`}
                aria-expanded={confirming}
                title={t`Forget this note`}
                className={cn(
                  'hover:not-disabled:text-blunder',
                  confirming ? 'text-blunder' : 'text-dim',
                )}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </>
          )}
        </span>
      </div>
    ),

    body: editing ? (
      <NoteEditor note={note} tagSuggestions={tagSuggestions} onDone={() => setEditing(false)} />
    ) : (
      <>
        {note.text ? (
          <p
            className={cn(
              'bb-selectable text-data leading-[1.55] text-body-2',
              // Clamped in the sheet and never in the stream, and that is the trade the two
              // views are: a tile is a way in, a row is the place you read.
              sheet ? 'line-clamp-5 whitespace-pre-wrap' : 'whitespace-pre-wrap',
            )}
          >
            {note.text}
          </p>
        ) : null}
        {unsaid ? <p className="text-data text-dim">{unsaid}</p> : null}
      </>
    ),

    tags:
      !editing && note.tags.length ? (
        <div className="flex flex-wrap gap-1">
          {note.tags.map((tag) => (
            <TagChip key={tag} tag={tag} onClick={onTagClick} />
          ))}
        </div>
      ) : null,

    foot: <Provenance note={note} move={move} />,

    confirm: confirming ? (
      <DeleteConfirm noteId={note.id} onCancel={() => setConfirming(false)} />
    ) : null,
  }

  const board = note.fen ? (
    <MiniBoard
      fen={note.fen}
      drawings={note.shapes}
      label={move ? t`The position at ${move}` : t`The position this note is about`}
      // `MiniBoard` sets its width inline, so the responsive case has to be part of the
      // value rather than a class over it. In the sheet the board is the tile's whole width
      // and the width comes from the grid, so it is handed 100%.
      size={sheet ? '100%' : 'min(11rem, 24vw)'}
    />
  ) : sheet ? (
    // A tile with no position would otherwise be a hole in the pattern. It says what it is
    // instead, which is also the only honest thing to draw: some notes are about no board.
    <div className="grid aspect-square place-items-center rounded-md border border-dashed border-edge bg-elevated/40 text-label text-faint">
      <Trans>no position</Trans>
    </div>
  ) : null

  if (sheet) {
    return (
      <article
        ref={host}
        data-note-id={note.id}
        onContextMenu={onContextMenu}
        className={cn(
          'flex flex-col gap-2 rounded-lg border bg-panel p-2.5 transition-shadow',
          highlighted
            ? 'border-accent-teal/45 shadow-[0_0_0_0.0625rem_var(--bb-accent)]'
            : 'border-line',
        )}
      >
        {board}
        {parts.heads}
        {parts.body}
        {parts.tags}
        {parts.foot}
        {parts.confirm}
      </article>
    )
  }

  return (
    <article
      ref={host}
      data-note-id={note.id}
      onContextMenu={onContextMenu}
      className={cn(
        // Bounded on all four sides rather than ruled off underneath, because the stream
        // runs two to a row: notes of different lengths sitting side by side put a bottom
        // rule at two different heights, which reads as the ragged grid this screen was
        // reworked to get rid of. The panel is the same one the sheet's tiles wear — the
        // two views are one object in two arrangements, not two objects.
        'flex gap-3 rounded-lg border bg-panel px-3 py-2.5 transition-shadow',
        highlighted
          ? 'border-accent-teal/45 shadow-[0_0_0_0.0625rem_var(--bb-accent)]'
          : 'border-line',
      )}
    >
      {board}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {parts.heads}
        {parts.body}
        {parts.tags}
        {parts.foot}
        {parts.confirm}
      </div>
    </article>
  )
}

/**
 * Everything about the note rather than in it — the variation it hangs off, where it was
 * written, where else the position applies — under one hairline at the foot.
 *
 * Below the words rather than above them, and ruled off from them, because the words are
 * what somebody came to the note to read and metadata stacked over them buries the first
 * line under four bands of small grey type. Drawn while the note is being rewritten as
 * well: where a note came from does not change when its text does, and a row that
 * disappears under the editor takes the reader's place with it.
 *
 * Both are quiet links (`TextLink tone="quiet"`): soft text and a faint `›` that turn
 * accent only under the pointer. They repeat on every card, and two blue lines per card
 * made the stream blue and out-shouted the notes themselves.
 */
function Provenance({ note, move }: { note: NoteResponse; move: string | null }) {
  const { t } = useLingui()
  const origin = gameHref(note)
  const from = typeof note.game_id === 'number' ? gameLabel(note.game, note.game_id) : null
  const explorer = explorerHref(note.fen)
  const reach = reachLabel(note)
  const notate = useNotation()
  const line = note.line ? lineText(note.line, notate) : null

  if (!line && !origin && !explorer) return null

  return (
    <div className="flex flex-col gap-1 border-t border-line pt-1.5 text-label">
      {line ? (
        <p className="truncate font-mono text-soft-2" title={line}>
          {line}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {origin ? (
          <TextLink
            to={origin}
            tone="quiet"
            title={move ? t`Open ${from} at ${move}` : t`Open ${from}`}
            className="min-w-0 gap-1.5"
          >
            <Library className="size-3 flex-none text-dim" aria-hidden />
            <span className="truncate">
              {move ? (
                <Trans>
                  Written on <span className="font-mono tabular">{move}</span> in {from}
                </Trans>
              ) : (
                <Trans>Written in {from}</Trans>
              )}
            </span>
          </TextLink>
        ) : null}
        {explorer ? (
          <TextLink
            to={explorer}
            tone="quiet"
            title={t`Open this position in the opening explorer`}
            className="flex-none gap-1.5"
          >
            <Network className="size-3 flex-none text-dim" aria-hidden />
            {reach ?? t`In the opening explorer`}
          </TextLink>
        ) : null}
        {note.fen ? (
          <TextLink
            to="/board"
            tone="quiet"
            // The Board may have something on it, which is asked about before going there.
            onClick={(event) => {
              event.preventDefault()
              openOnBoard({ note_id: note.id })
            }}
            title={
              note.has_board
                ? t`Open the Board as it was, with every line on it`
                : t`Open this position on the Board`
            }
            className="flex-none gap-1.5"
          >
            <BoardIcon className="size-3 flex-none text-dim" aria-hidden />
            {note.has_board ? t`Open the saved Board` : t`Open on Board`}
          </TextLink>
        ) : null}
      </div>
    </div>
  )
}
