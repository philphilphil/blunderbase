/**
 * "What do I already know about this position?" — one tab's worth of it beside the Board,
 * answered from `GET /positions/knowledge` as the owner moves.
 *
 * Three questions, one at a time (`show`): what the owner **wrote** here (notes), what they
 * **played** from here (their games), and what they **mean** to play (the repertoire). They
 * were three sections of one card until the Board took game review's panes, where the tab names
 * them and the pane scrolls. Each says so in one quiet line when it has nothing: "no notes on
 * this position" is itself an answer. The repertoire page takes only the notes, as
 * `PositionNotesCard`.
 *
 * The games are a dense ledger — date, opponent, the move played next, the result — in mono for
 * everything that is a figure or a move and sans for the name, the way the explorer's "games in
 * this line" reads; on a narrow pane the date leaves first. Every way out is a `TextLink`: a
 * note to where it was written, a game to the ply it stood here, the repertoire to this line.
 * Moves go through the owner's notation (`useNotation`), as everywhere a move is shown.
 *
 * Everything is keyed by the position rather than the path, so a transposition shows the
 * same notes, games and preparation (the backend's rule). While the next square loads the
 * previous answer stays up (`usePositionKnowledge` keeps it as placeholder data), so moving
 * a piece does not blank the column; `aria-busy` says when what is shown is the square
 * before.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

import { Badge, Readout } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { TextLink } from '@/components/ui/text-link'
import { usePositionKnowledge } from '@/lib/api/queries'
import type {
  NoteResponse,
  PositionKnowledgeGames,
  PositionOccurrence,
  PositionRepertoire,
} from '@/lib/api/types'
import type { Notate } from '@/lib/chess/notation'
import { useNotation } from '@/lib/chess/notationPrefs'
import { useDateFormat } from '@/lib/i18n/dateFormat'
import { relative } from '@/lib/mcp/status'
import { cn } from '@/lib/utils'
import { formatLineParam } from '@/routes/explorer/line'
import { formatGameDate, formatResult, outcomeTone } from '@/routes/games/format'
import { explorerHref, gameHref, gameLabel, wordless } from '@/routes/notes/presentation'

/** The questions, in the order a screen lists them. */
export type KnowledgeKind = 'notes' | 'games' | 'repertoire'

export function PositionKnowledge({
  fen,
  show,
  className,
}: {
  fen: string
  /**
   * Which of the three is drawn. The caller offers the repertoire only while that is switched
   * on: off, the server reports none, and "Not in your repertoire" would be a claim about a
   * feature that is not there.
   */
  show: KnowledgeKind
  className?: string
}) {
  const knowledge = usePositionKnowledge(fen)
  const data = knowledge.data

  return (
    <div
      data-testid="position-knowledge"
      aria-busy={knowledge.isPlaceholderData || knowledge.isLoading}
      className={cn('@container flex flex-col gap-1.5 px-3 py-2.5', className)}
    >
      {data ? (
        show === 'notes' ? (
          <Notes notes={data.notes} />
        ) : show === 'games' ? (
          <Games games={data.games} fen={data.fen} />
        ) : (
          <Repertoire entries={data.repertoire} />
        )
      ) : knowledge.isError ? (
        <p className="text-label text-blunder">{knowledge.error.message}</p>
      ) : (
        <Skeleton className="h-5 rounded-sm" data-testid="position-knowledge-loading" />
      )}
    </div>
  )
}

/**
 * Only the notes, as a card of its own, for the repertoire page: under the
 * box that holds the repertoire's comment on the move, the notes the owner wrote on the
 * same position elsewhere — in a game, on the Board, in the explorer.
 *
 * It draws nothing while there are none, unlike the Board's tab. There the empty line
 * is the answer to a tab that was asked; here it stood next to a comment box with text in it and read
 * as "no notes" about a move that plainly had one. The title names them as notes from the
 * Notes screen for the same reason: two kinds of text about one position have to be
 * tellable apart by their headings. The games are left out because the page's own table
 * already counts them per move.
 */
export function PositionNotesCard({ fen, className }: { fen: string; className?: string }) {
  const notes = usePositionKnowledge(fen).data?.notes ?? []
  if (notes.length === 0) return null

  return (
    <section
      data-testid="position-notes-card"
      className={cn('flex flex-col gap-1.5 rounded-xl border border-line bg-panel px-3.5 py-2.5', className)}
    >
      <div className="flex items-baseline gap-2">
        <span className="text-data font-semibold text-ink">
          <Trans>Your notes on this position</Trans>
        </span>
        <div className="flex-1" />
        <Readout num>{notes.length}</Readout>
      </div>
      <ul className="flex max-h-[14rem] flex-col gap-1.5 overflow-y-auto">
        {notes.map((note) => (
          <NoteRow key={note.id} note={note} />
        ))}
      </ul>
    </section>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-data text-dim">{children}</p>
}

// --- notes --------------------------------------------------------------------

function Notes({ notes }: { notes: NoteResponse[] }) {
  if (notes.length === 0) {
    return (
      <Empty>
        <Trans>No notes on this position</Trans>
      </Empty>
    )
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {notes.map((note) => (
        <NoteRow key={note.id} note={note} />
      ))}
    </ul>
  )
}

/**
 * One note: its words (or what was drawn, where it has none), its tags, and where it was written as the link back. A note that
 * names no game — written on the position itself — links to itself on the Notes page.
 */
function NoteRow({ note }: { note: NoteResponse }) {
  const { t } = useLingui()
  const notate = useNotation()
  const origin = gameHref(note)
  const move = note.move
    ? moveLabel(note.move.move_number, note.move.color, note.move.san, notate)
    : null
  const from = typeof note.game_id === 'number' ? gameLabel(note.game, note.game_id) : null

  return (
    <li className="flex flex-col gap-1 rounded-md bg-elevated px-2 py-1.5">
      {note.text ? (
        <p className="bb-selectable line-clamp-3 whitespace-pre-wrap text-data leading-[1.5] text-body-2">
          {note.text}
        </p>
      ) : (
        <p className="text-data text-dim">{wordless(note)}</p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {origin && from ? (
          <TextLink
            to={origin}
            tone="quiet"
            title={move ? t`Open ${from} at ${move}` : t`Open ${from}`}
            className="min-w-0 text-label"
          >
            {move ? <span className="flex-none font-mono tabular">{move}</span> : null}
            <span className="truncate">{from}</span>
          </TextLink>
        ) : (
          <TextLink to={`/notes?note=${note.id}`} tone="quiet" className="text-label">
            <Trans>Open note</Trans>
          </TextLink>
        )}
        {note.tags.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
        <div className="flex-1" />
        <Readout num className="text-faint">
          {relative(note.created_at)}
        </Readout>
      </div>
    </li>
  )
}

// --- games ---------------------------------------------------------------------

function Games({ games, fen }: { games: PositionKnowledgeGames; fen: string }) {
  const more = games.total - games.recent.length
  const explorer = explorerHref(fen)
  const reference = games.reference_games

  return (
    <>
      {games.total === 0 ? (
        <Empty>
          <Trans>None of your games reached this position</Trans>
        </Empty>
      ) : (
        <>
          <Score games={games} />
          <ul className="flex flex-col font-mono text-data tabular">
            {games.recent.map((occurrence) => (
              <GameRow key={`${occurrence.game.id}-${occurrence.ply}`} occurrence={occurrence} />
            ))}
          </ul>
        </>
      )}
      {games.total > 0 && explorer ? (
        <TextLink to={explorer} className="self-start text-label">
          {more > 0 ? (
            <Trans>All {games.total} in the explorer</Trans>
          ) : (
            <Trans>Open in the explorer</Trans>
          )}
        </TextLink>
      ) : null}
      {reference > 0 ? (
        <p className="text-label text-dim">
          <Plural
            value={reference}
            one="Also in # model game"
            other="Also in # model games"
          />
        </p>
      ) : null}
    </>
  )
}

/** `5 · 3–1–1 · 70%`: how many, won–drawn–lost, and the owner's score from here. */
function Score({ games }: { games: PositionKnowledgeGames }) {
  const { t } = useLingui()
  const percent = games.score === null ? null : Math.round(games.score * 100)
  return (
    <Readout
      num
      title={t`${games.wins} won, ${games.draws} drawn, ${games.losses} lost`}
    >
      {games.total} · {games.wins}–{games.draws}–{games.losses}
      {percent === null ? null : ` · ${percent}%`}
    </Readout>
  )
}

/**
 * One game that stood here: when, against whom, what was played next, how it ended. The
 * opponent is the link — to the game at the ply it reached this position — because the name
 * is what a person recognises a game by.
 */
function GameRow({ occurrence }: { occurrence: PositionOccurrence }) {
  const { t } = useLingui()
  const notate = useNotation()
  const dateFormat = useDateFormat()
  const game = occurrence.game
  const href = occurrence.ply > 0 ? `/games/${game.id}?ply=${occurrence.ply}` : `/games/${game.id}`
  const players = t`${game.white ?? '?'} vs ${game.black ?? '?'}`

  return (
    <li className="flex h-[1.75rem] items-center gap-2.5 whitespace-nowrap border-b border-hairline last:border-b-0">
      <span className="min-w-[10ch] flex-none text-soft @max-[17rem]:hidden">
        {formatGameDate(game.played_at, dateFormat)}
      </span>
      <TextLink
        to={href}
        tone="quiet"
        title={players}
        className="min-w-0 flex-1 font-sans text-data"
      >
        <span className="truncate">{game.opponent ?? players}</span>
      </TextLink>
      <span className="min-w-10 flex-none text-right text-body">
        {occurrence.move_san ? notate(occurrence.move_san) : '—'}
      </span>
      <span
        className={cn('w-[2.125rem] flex-none text-center font-semibold', outcomeTone(game.outcome))}
      >
        {formatResult(game.result)}
      </span>
    </li>
  )
}

// --- repertoire ------------------------------------------------------------------

function Repertoire({ entries }: { entries: PositionRepertoire[] }) {
  if (entries.length === 0) {
    return (
      <Empty>
        <Trans>Not in your repertoire</Trans>
      </Empty>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {entries.map((entry) => (
        <RepertoireEntry key={entry.color} entry={entry} />
      ))}
    </div>
  )
}

/**
 * What one colour's repertoire says here: the prepared moves, main move first and brighter,
 * the comment on the move that got here, and the way into the repertoire at this line.
 */
function RepertoireEntry({ entry }: { entry: PositionRepertoire }) {
  const notate = useNotation()
  const params = new URLSearchParams({ color: entry.color })
  if (entry.line.length) params.set('line', formatLineParam(entry.line))

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <span className="text-label text-soft">
          {entry.color === 'white' ? <Trans>As White</Trans> : <Trans>As Black</Trans>}
        </span>
        <div className="flex-1" />
        <TextLink to={`/repertoire?${params.toString()}`} tone="quiet" className="text-label">
          <Trans>Open in repertoire</Trans>
        </TextLink>
      </div>
      {entry.comment ? (
        <p className="border-l-2 border-accent-teal/60 pl-2.5 text-data leading-[1.5] text-body-2">
          {entry.comment}
        </p>
      ) : null}
      {entry.moves.length === 0 ? (
        <Empty>
          <Trans>End of your prepared line</Trans>
        </Empty>
      ) : (
        <ul className="flex flex-col">
          {entry.moves.map((move) => (
            <li key={move.id} className="flex items-baseline gap-2.5">
              <span
                className={cn(
                  'w-14 flex-none font-mono text-data',
                  move.rank === 0 ? 'font-semibold text-bright' : 'text-soft',
                )}
              >
                {notate(move.san)}
              </span>
              {move.comment ? (
                <span className="min-w-0 truncate text-label text-dim" title={move.comment}>
                  {move.comment}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** `3. Bb5` / `3… a6` in the owner's notation, from a note's move. */
function moveLabel(number: number, color: string, san: string, notate: Notate): string {
  return `${number}${color === 'white' ? '.' : '…'} ${notate(san)}`
}
