/**
 * The right column's second track: Notes and Book behind a tab, and where the column has room
 * for one pane only, the others as tabs in front of them (`panes`).
 *
 * THE ANNOTATION BOX IS A PANE OF ITS OWN wherever there is a place for one. It belongs to the
 * position on the board, not to what the reader is looking up, so switching tabs never moves
 * the box somebody is typing in. Where every pane is a tab of this one strip it heads the
 * Notes (`composer`). On the desktop the track fills what it is given and its pane scrolls. On
 * the phone it stands in a page that scrolls already, and `flex-none` makes it as tall as its
 * rows, so there is one scroll and not two.
 *
 * Book and Notes share one pane because they answer the same question at two scopes — what
 * happened here before, and what you wrote about it — and because they are never both
 * wanted at once: Book is an opening-phase panel and notes matter everywhere.
 *
 * BOTH TABS ARE ALWAYS ON THE STRIP (owner's decision, 2026-09-01), NOTES FIRST AND OPEN
 * BY DEFAULT (owner's decision, 2026-09-13). The reader's pick, once made, stands for the
 * rest of the visit.
 *
 * Notes lead because they are the track's reason to exist: they matter at every ply, the
 * annotation box writes into them, and a game opened to read what you wrote
 * should show it without a click. The book used to open itself when the position had one,
 * which meant the first thing on screen changed from game to game and hid the notes on
 * exactly the games with an opening worth annotating.
 *
 * The strip is fixed for the same reason it was before: `0017_explorer_book`'s figures say
 * that of 463k positions in the owner's tree, 452k are reached by exactly one game, so
 * "None of your games reached this position" is what the Book tab says for most of most
 * games — and a tab that came and went as the board stepped moved the Notes tab under the
 * pointer. The emptiness is itself the answer to "have I been here before?".
 *
 * There is deliberately no coach card and no per-move prose here. One was built and cut.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { ArrowUpRight, Library, SlidersHorizontal } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { shapeSummary } from '@/components/notes/shapeSummary'
import { SymbolMarks } from '@/components/notes/SymbolMarks'
import { PickerSelect } from '@/components/ui/native-select'
import { useNoteSymbols } from '@/lib/api/queries'
import { symbolMeaning } from '@/lib/chess/noteSymbols'
import { cn } from '@/lib/utils'
import { SOURCES, type ExplorerSource } from '@/routes/explorer/reference'

import { bookSource, useBookFilters, useReferenceBook } from '../bookSource'
import type { NoteRow } from '../notesModel'
import { useDebounced } from '../useLiveMaia'
import { BookFiltersDialog } from './BookFiltersDialog'
import { BookPanel, type BookEntry, type BookMove } from './BookPanel'
import { FoldButton } from './FoldedPane'
import { PANE_TOOL, STRIP_FACTS, STRIP_RULE, TAB_ROW } from './paneTabs'
import { PaneTab, PaneTabList } from './PaneTabList'
import { ReferenceBook } from './ReferenceBook'

/** The Book's three sources as its picker names them. */
const SOURCE_NAMES: Record<ExplorerSource, MessageDescriptor> = {
  mine: msg`My games`,
  masters: msg`Masters`,
  lichess: msg({ message: 'Lichess', comment: 'The site’s own name — keep it as it is.' }),
}

/** How long the board sits on a position before the Book's count asks Masters or Lichess. */
const BOOK_COUNT_SETTLE_MS = 300

export type NotesTrackTab = 'book' | 'notes' | 'moves' | 'eval' | 'engine'

/** A pane of its own in a wide column that is a tab of this track in a narrow one. */
export interface TrackPane {
  name: Exclude<NotesTrackTab, 'book' | 'notes'>
  label: ReactNode
  /** At the end of the strip while the tab is open. */
  tools?: ReactNode
  body: ReactNode
}

export interface NotesTrackProps {
  /**
   * The tabs in front of Notes and Book. A narrow column has no room for two panes side by
   * side (`useSinglePane`), so there the moves are the first tab of this track, and held upright
   * the evaluation and the engine too.
   */
  panes?: readonly TrackPane[]
  /**
   * The note box, over the notes, where the whole screen has one strip of tabs and the box no
   * place of its own. Everywhere else it is not in here (see above).
   */
  composer?: ReactNode
  /**
   * The owner's own tree from the position on the board — `GameDetail.book[bookPly]`, passed
   * straight through. Absent, or carrying no continuations, is the common case and the Book
   * tab says so; see the note above.
   */
  book?: BookEntry | null
  /** The half-move count on the board: the key `book` was taken from, and the moves' label. */
  bookPly: number
  /** What the opening book calls the line the board is in (`gameModel.openingAt`). */
  opening?: { eco: string; name: string } | null
  /**
   * The position on the board, which is what the masters and Lichess books are asked about
   * (`ReferenceBook`). The owner's own book arrives ready in `book`; theirs is fetched.
   */
  fen?: string | null
  onPlayBookMove?: (move: BookMove) => void
  /**
   * Open the position on the board in `/explorer`, where the same tree has the whole screen
   * — a table of continuations, the reference books beside it and the games in the line.
   * Offered as a small arrow on the Book tab's own row; without it the row is just the
   * count it always was.
   */
  onOpenInExplorer?: () => void
  /** Preview a continuation on the board without selecting it; `null` restores. */
  onPreviewBookMove?: (continuation: string[] | null) => void

  /** This game's notes in reading order (`notesModel.noteRows`). */
  notes: readonly NoteRow[]
  /** The note the composer is currently on, which is the row that lights up. */
  activeNoteId?: number | null
  /** Clicking a row seeks the board to where that note hangs. */
  onSelectNote: (row: NoteRow) => void
  /**
   * Point the composer at the game entire — what the *game* row does while this game has
   * no note of its own yet. Absent (a game nobody can write on), there is no such row.
   */
  onWriteGameNote?: () => void
  /** Whether the composer is on the game entire, which is when the *game* row lights up. */
  gameNoteActive?: boolean
  /**
   * Router state for the links to where a note was written — the position the board is on,
   * so the game or explorer they open offers the way back to exactly here, and who played
   * this game, which another game names that way back with.
   */
  originState?: { from: string; label?: string }

  /**
   * What the Notes tab says when it has no rows, in place of "No notes in this game yet." —
   * a game nobody can write on says *why*.
   */
  emptyNotes?: string
  /** The open tab, when the page holds it. */
  tab?: NotesTrackTab
  onTabChange?: (tab: NotesTrackTab) => void
  /** Folds the track to a rail at the column's edge, where it stands beside the moves. */
  onCollapse?: () => void
  className?: string
}

export function NotesTrack({
  panes = [],
  composer,
  book,
  bookPly,
  opening = null,
  fen = null,
  onPlayBookMove,
  onPreviewBookMove,
  onOpenInExplorer,
  notes,
  activeNoteId = null,
  onSelectNote,
  onWriteGameNote,
  gameNoteActive = false,
  originState,
  emptyNotes,
  tab,
  onTabChange,
  onCollapse,
  className,
}: NotesTrackProps) {
  const { t, i18n } = useLingui()
  // Notes until the reader picks one, and their pick from then on. Deliberately not a
  // function of the position: a default that follows the board is a pane that changes
  // behind the reader's back (see the note above). The game view holds the pick so `B`
  // can make it; left uncontrolled, the track keeps its own.
  const [ownActive, setOwnActive] = useState<NotesTrackTab>('notes')
  const wanted = tab ?? ownActive
  const pane = panes.find(({ name }) => name === wanted)
  // The one asked for can be gone: the engine's tabs leave while it is hidden.
  const active = pane || wanted === 'book' || wanted === 'notes' ? wanted : (panes[0]?.name ?? 'notes')
  const shownPane = panes.find(({ name }) => name === active)
  const setActive = (next: NotesTrackTab) =>
    onTabChange ? onTabChange(next) : setOwnActive(next)

  const moves = book?.moves ?? []
  // The entry's own count, which includes games that *ended* here and so is not the sum of
  // the continuations. Falling back to that sum keeps the tab honest either way.
  const games = book?.games ?? moves.reduce((total, move) => total + (move.games ?? 0), 0)
  const noteCount = notes.length

  // Which book the tab reads, and the Lichess filters (`../bookSource`): per browser, the
  // owner's own games until they pick another. The filters dialog is the Book's alone.
  const source = bookSource.use()
  const filters = useBookFilters()
  const [filtering, setFiltering] = useState(false)
  const reference = source !== 'mine'

  // How many rows each tab holds, on the tab's name, so the reader can see without opening
  // it whether there is anything there — the book's continuations from this position, this
  // game's notes. A masters or Lichess book is asked for that even while Notes is open,
  // through the very query the Book tab reads (`useReferenceBook`), cached for good, so
  // opening the tab afterwards costs nothing. It is asked only once the board has settled
  // on a position, though: an arrow key held through a game would otherwise send Lichess a
  // request per move flicked past, and a burst like that is what its rate limit answers. A
  // position already answered is counted at once, from the cache, settled or not.
  //
  // A zero is printed too (owner's call, 2026-10-05): "Book 0" is the answer to "have I been
  // here before?" without a click, and it is the answer for most positions of most games.
  // Only a book that has not answered — not asked yet, still loading, or not reachable —
  // shows no number, because a zero there would be a claim nobody made.
  const settledFen = useDebounced(fen, BOOK_COUNT_SETTLE_MS)
  const referenceBook = useReferenceBook(
    reference ? source : null,
    reference ? fen : null,
    filters.speeds,
    filters.ratings,
    settledFen === fen,
  )
  const bookRows = reference ? referenceBook.data?.moves.length : moves.length

  // Five tabs and a tool or two are wider than half a phone on its side. There the tabs stand
  // closer and drop their counts, and what still does not fit is a swipe away.
  const crowded = panes.length > 1
  const tabClass = crowded
    ? 'flex-none whitespace-nowrap @max-[30rem]:px-2 @max-[22rem]:px-1.5 @max-[22rem]:*:hidden @max-[17rem]:px-1'
    : undefined

  return (
    <section
      data-testid="notes-track"
      className={cn('flex min-h-0 min-w-0 flex-col', className)}
    >
      <div
        className={cn(
          TAB_ROW,
          '@container',
          crowded &&
            'overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        )}
      >
        <PaneTabList
          label={panes.length > 0 ? t`Panes` : t`Book and notes`}
          className={crowded ? 'flex-none' : undefined}
        >
          {panes.map(({ name, label }) => (
            <PaneTab
              key={name}
              id={`notes-track-tab-${name}`}
              controls="notes-track-pane"
              selected={active === name}
              onSelect={() => setActive(name)}
              className={tabClass}
            >
              {label}
            </PaneTab>
          ))}
          <PaneTab
            id="notes-track-tab-notes"
            controls="notes-track-pane"
            selected={active === 'notes'}
            onSelect={() => setActive('notes')}
            count={noteCount}
            className={tabClass}
          >
            <Trans>Notes</Trans>
          </PaneTab>
          <PaneTab
            id="notes-track-tab-book"
            controls="notes-track-pane"
            selected={active === 'book'}
            onSelect={() => setActive('book')}
            count={bookRows}
            className={tabClass}
          >
            <Trans>Book</Trans>
          </PaneTab>
        </PaneTabList>
        <span className="flex-1" />
        {shownPane?.tools}
        {/* Which book, on the Book tab: a value picked from a list, so a strip picker — no
            face at rest among the strip's quiet facts — and beside it, for Lichess only, the
            way into its filters. Masters is one book with nothing to filter. */}
        {active === 'book' ? (
          <PickerSelect
            label={t`Book`}
            hideLabel
            size="strip"
            value={source}
            options={SOURCES.map((value) => ({ value, label: i18n._(SOURCE_NAMES[value]) }))}
            onChange={(value) => bookSource.set(value as ExplorerSource)}
            title={`${i18n._(SOURCE_NAMES[source])}: ${t`Which games the book is drawn from`}`}
            leading={<Library className="size-3.5 flex-none text-soft" aria-hidden />}
            // In a narrow track the name gives way to the icon and ⇅ (the line preview's
            // picker does the same), so the filters and the explorer arrow stay on the row.
            className="flex-none self-center @max-[17rem]:[&>span.font-medium]:sr-only"
          />
        ) : null}
        {active === 'book' && source === 'lichess' ? (
          <button
            type="button"
            onClick={() => setFiltering(true)}
            aria-label={t`Lichess filters`}
            title={t`Lichess filters — speed and rating`}
            className={cn(PANE_TOOL, 'ml-0.5 self-center')}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
          </button>
        ) : null}
        {/* The count belongs to whichever pane is open: a fact of the strip, in the quietest
            type on the row — and it is the part that leaves when the track is too narrow for
            it and the explorer arrow both, since the arrow is the only way out of this pane.
            A reference book has no count here: its numbers are in the table, by the thousand. */}
        {/* How many of the owner's games reached this position, which the tab's count of
            continuations does not say. Notes have no fact here: their count is on the tab. */}
        {active === 'book' && !reference ? (
          <span
            className={cn('ml-2 flex items-center font-mono', STRIP_FACTS, '@max-[13rem]:hidden')}
          >
            <Plural value={games} one="# game" other="# games" />
          </span>
        ) : null}
        {/*
          The way out to the full explorer, on the Book tab only: this pane is four columns
          of a seven-column table and has no room for the reference books, the line summary
          or the games in the line. An arrow rather than a word — the row is 35 design pixels
          with two tabs and a count already on it — and the explorer it opens carries the way
          back to this game, so following it is not leaving the game behind.
        */}
        {active === 'book' && onOpenInExplorer ? (
          <span aria-hidden className={cn(STRIP_RULE, 'ml-2 self-center @max-[17rem]:hidden')} />
        ) : null}
        {active === 'book' && onOpenInExplorer ? (
          <button
            type="button"
            onClick={onOpenInExplorer}
            aria-label={t`Open this position in the explorer`}
            title={t`Open this position in the explorer`}
            className={cn(PANE_TOOL, 'ml-1 self-center')}
          >
            <ArrowUpRight className="size-3.5" aria-hidden />
          </button>
        ) : null}
        {onCollapse ? (
          <FoldButton side="right" label={t`Collapse notes & book`} onFold={onCollapse} />
        ) : null}
      </div>

      {/*
        The pane is as tall as its rows, and shrinks and scrolls where the track is shorter
        than that. A `flex-none` track is never shorter, so there it does not scroll.
      */}
      <div
        role="tabpanel"
        id="notes-track-pane"
        aria-labelledby={`notes-track-tab-${active}`}
        // The panes that come in from outside fill the track and scroll themselves.
        className={cn('min-h-0', shownPane ? 'flex flex-1 flex-col' : 'overflow-y-auto')}
      >
        {active === 'notes' ? composer : null}
        {shownPane ? (
          shownPane.body
        ) : active === 'book' && reference ? (
          fen ? (
            <ReferenceBook
              source={source}
              fen={fen}
              ply={bookPly}
              speeds={filters.speeds}
              ratings={filters.ratings}
              onPlay={onPlayBookMove}
              onPreview={onPreviewBookMove}
            />
          ) : null
        ) : active === 'book' ? (
          <>
            {/* The name heads the pane rather than sitting on the tab row: that row is 35
                design pixels with two tabs, a count and the explorer arrow already on it,
                and an opening name is as long as "Sicilian Defense: Najdorf Variation". */}
            {opening ? (
              <div
                data-testid="book-opening"
                title={opening.name}
                className="flex items-baseline gap-2 px-3 pt-2 pb-1"
              >
                <span className="truncate text-data font-semibold text-ink">
                  {opening.name}
                </span>
                <span className="flex-none font-mono text-meta text-dim">{opening.eco}</span>
              </div>
            ) : null}
            <BookPanel
              moves={moves}
              ply={bookPly}
              onPlay={onPlayBookMove}
              onPreview={onPreviewBookMove}
            />
          </>
        ) : (
          <NoteList
            notes={notes}
            activeNoteId={activeNoteId}
            onSelect={onSelectNote}
            onWriteGameNote={onWriteGameNote}
            gameNoteActive={gameNoteActive}
            empty={emptyNotes}
            originState={originState}
          />
        )}
      </div>

      {filtering ? <BookFiltersDialog onClose={() => setFiltering(false)} /> : null}
    </section>
  )
}

/**
 * This game's notes, one row each: where it hangs, then its text clamped to two lines.
 *
 * The signs on the move follow its label, wrapping under a long one. A note need not have
 * words: one that is only a sign or a drawing says so in dim (`NoteWords`), since an empty
 * line beside a label reads as something that failed to load.
 *
 * Two lines rather than one elided one because a note is a sentence, and the first eight
 * words of one are rarely the point. The row for the note the composer is on lights up, so
 * the list and the box under it are visibly about the same note.
 *
 * **Not every row is this game's.** A note pinned to a position turns up under every game
 * that reaches it, which is the point of pinning it — but an unmarked paragraph under a
 * game the reader is working through reads as being about the moves in front of them, and
 * for a note written on somebody else's game that is false. So those rows say why they are
 * here, on a line of their own under the words (`Origin`): the same position in another game,
 * or a note on the position itself. The line wraps rather than being cut off, since what is
 * lost at its end is the name.
 * They are also the rows the composer will not rewrite (`notesModel.ownNote`), so the mark
 * doubles as the reason the pencil does nothing for them.
 *
 * That line is a link (owner's ask, 2026-09-24): to the game at the move the note was written
 * on, which its tooltip names, or to the explorer at the position. It sits beside the row's
 * button, never inside it, because clicking the row still means "take this board there" and
 * the two must not be one click.
 *
 * **The first row is always the game's own**, when the game can be written on: its note on
 * the game entire, or a quiet stub offering one. That stub is how a note about the whole
 * game gets written — clicking it points the composer at the game — and it replaced a
 * Position / Game switch on the composer that asked the question in the wrong place (see
 * `NoteComposer`). A game that has a note about itself shows that note instead, and a game
 * with several (from MCP, or the correspondence journal) shows them all and no stub.
 *
 * With nothing to show and no stub, the tab gets one quiet line and not a dashed box: a box
 * around "no notes yet" is furniture for a state that every game starts in.
 */
export function NoteList<Row extends NoteRow>({
  notes,
  activeNoteId,
  onSelect,
  onWriteGameNote,
  gameNoteActive = false,
  empty,
  originState,
}: {
  notes: readonly Row[]
  activeNoteId: number | null
  onSelect: (row: Row) => void
  onWriteGameNote?: () => void
  gameNoteActive?: boolean
  empty?: string
  originState?: { from: string; label?: string }
}) {
  const { t } = useLingui()
  const gameLabel = t({
    message: 'game',
    comment: 'Label on a note that hangs on the whole game rather than one move',
  })
  const stub =
    onWriteGameNote && !notes.some((row) => row.anchor.kind === 'loose' && !row.elsewhere)

  if (notes.length === 0 && !stub) {
    return (
      <p className="px-3 py-4 text-data text-dim">
        {empty ?? <Trans>No notes in this game yet.</Trans>}
      </p>
    )
  }

  return (
    <div data-testid="game-notes" className="flex flex-col px-1.5 pt-1 pb-2">
      {stub ? (
        <button
          type="button"
          data-testid="game-note-stub"
          onClick={onWriteGameNote}
          className={cn(ROW, 'py-1.5', gameNoteActive ? 'bg-row-active' : 'hover:bg-raised')}
        >
          <span className={cn(LABEL, 'text-dim')} title={t`On the game`}>
            {gameLabel}
          </span>
          <span className="min-w-0 flex-1 text-data text-dim">
            <Trans>What was this game about? Click to write.</Trans>
          </span>
        </button>
      ) : null}
      {notes.map((row) => {
        // Named, because they are the placeholders a translator sees in "Open … at …".
        const from = row.from
        const move = row.originMove
        return (
          <div
            key={row.note.id}
            className={cn(
              'flex flex-col rounded-md transition-colors',
              row.note.id === activeNoteId ? 'bg-row-active' : 'hover:bg-raised',
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(row)}
              className={cn(ROW, row.elsewhere ? 'pt-1.5 pb-0.5' : 'py-1.5')}
            >
              <span
                // A note on a pinned variation and a note on the game both label themselves
                // with a move, and `1…c6` on a detour is not the `1…c6` of the game. The old
                // panel said which by printing the word "variation" beside it; this row is a
                // quarter of that width, so it says it in the colour instead — the same
                // brilliant the variation's own moves are drawn in — and spells it out in the
                // title for anyone the colour does not reach. A note from somewhere else gets
                // the quietest of the three: the label is still where *this* game reaches the
                // position, which is where clicking the row goes.
                className={cn(
                  LABEL,
                  row.elsewhere ? 'text-dim-2' : row.onLine ? 'text-brilliant' : 'text-dim',
                )}
                title={
                  row.elsewhere
                    ? t`About this position`
                    : row.onLine
                      ? t`On a pinned variation`
                      : typeof row.note.game_id === 'number'
                        ? t`On the game`
                        : undefined
                }
              >
                {/* A note that names no position is about the game entire; it still needs a
                    label, and "game" is what it is. */}
                {row.context ?? gameLabel}
                {row.note.symbols?.length ? (
                  <>
                    {' '}
                    <SymbolMarks symbols={row.note.symbols} />
                  </>
                ) : null}
              </span>
              <NoteWords row={row} />
            </button>
            {row.elsewhere ? (
              // Indented to the text column: the row's padding, the label's width, the gap.
              <span className="min-w-0 pr-4.5 pb-1.5 pl-[4.5rem] text-meta wrap-anywhere text-dim-2">
                {row.originHref ? (
                  <Link
                    to={row.originHref}
                    state={originState}
                    title={
                      from
                        ? move
                          ? t`Open ${from} at ${move}`
                          : t`Open ${from}`
                        : t`Open this position in the explorer`
                    }
                  >
                    <Origin row={row} />
                    {/* Its margin takes back its width, or it would wrap to a line of its own under
                        a name that fills the row. It stands in the padding instead. */}
                    <ArrowUpRight className="-mr-3 ml-0.5 inline size-2.5" aria-hidden />
                  </Link>
                ) : (
                  <Origin row={row} />
                )}
              </span>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/**
 * What a note says: its text with what was drawn under it, or, where there is no text, what
 * it holds instead. The drawing is counted because the board is not in the row; the signs
 * are spelled out only when there is nothing else, since they already stand by the label. The
 * tags are what is left of a note whose text was taken away.
 */
function NoteWords({ row }: { row: NoteRow }) {
  const { text, symbols, shapes, tags } = row.note
  const drawn = shapeSummary(shapes)
  if (text.trim() === '') {
    return (
      <span className="line-clamp-2 min-w-0 flex-1 text-data text-dim">
        {drawn ??
          (symbols?.length ? (
            <Meanings symbols={symbols} />
          ) : (
            (tags ?? []).map((tag) => `#${tag}`).join(' ')
          ))}
      </span>
    )
  }
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span
        className={cn('line-clamp-2 text-data', row.elsewhere ? 'text-dim' : 'text-body')}
      >
        {text}
      </span>
      {drawn ? <span className="text-label text-dim">{drawn}</span> : null}
    </span>
  )
}

/** A component of its own so that only a note that is nothing but signs asks what they mean. */
function Meanings({ symbols }: { symbols: readonly string[] }) {
  const own = useNoteSymbols().data?.own
  return symbols.map((sign) => symbolMeaning(sign, own)).join(', ')
}

/**
 * Why a note that is not this game's stands under it: the same position, and whose game it was
 * written in. The opponent's name is enough for a game of the owner's; a model game needs both
 * players. "In a line" is said because the other game never stood in the position, so opening
 * it to look for the move would find nothing.
 *
 * A note without a game says only that it is about the position. Where it was written is not
 * told: the explorer, the Board, correspondence, an assistant and a game deleted since all
 * leave the same kind of note, and it means the same whichever it was.
 */
function Origin({ row }: { row: NoteRow }) {
  // Named, because they are the placeholders a translator sees.
  const { opponent, from: game } = row
  if (opponent) {
    return row.inLine ? (
      <Trans>Same position in a line against {opponent}</Trans>
    ) : (
      <Trans>Same position against {opponent}</Trans>
    )
  }
  if (game) {
    return row.inLine ? (
      <Trans comment="{game} is two players, e.g. Carlsen vs Caruana">
        Same position in a line of {game}
      </Trans>
    ) : (
      <Trans comment="{game} is two players, e.g. Carlsen vs Caruana">
        Same position in {game}
      </Trans>
    )
  }
  return <Trans>Note on this position</Trans>
}

/** A Notes-tab row's button: the label column, then the words. */
const ROW = 'flex w-full items-baseline gap-2.5 rounded-md px-1.5 text-left'
/** The label column — `6.Bc4`, `game` — whose width the origin line indents past. */
const LABEL = 'w-14 flex-none font-mono text-label'
