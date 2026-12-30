/**
 * Design 2a, "Recent games" — moved into the rail as a QueueCard-shaped list, one row per
 * game, so it sits beside the queue instead of stretching across the main column. Twelve
 * rows fit where five cards used to; opening/source/analysis no longer have room on the line,
 * so they ride along in the row's `title` tooltip instead of disappearing.
 *
 * A row is a clickable row in the app's one row grammar (`ROW`: hover `raised`, the focus
 * ring pulled inside), and nothing in it is blue: the result letter and the swing are data
 * colour. The region's one accent is its "All 3,000 ›" link, the way out to Games, so blue
 * in the rail means "go there" and nothing else.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Download, EyeOff } from 'lucide-react'
import { Link } from 'react-router-dom'

import { ClassificationBadge } from '@/components/badges/ClassificationBadge'
import { SectionHead } from '@/components/shell/Section'
import { Button } from '@/components/ui/button'
import { ROW } from '@/components/ui/row'
import { TextLink } from '@/components/ui/text-link'
import { useGameCards } from '@/lib/api/queries'
import type { GameCard as GameCardRow, WorstMoment } from '@/lib/api/types'
import { formatWinLoss } from '@/lib/chess/evaluation'
import { formatCount } from '@/lib/i18n/number'
import { useEngineHidden } from '@/lib/ui/engineVisibility'
import { cn } from '@/lib/utils'

import { Bar, EmptyBlock, ErrorBlock } from '@/routes/stats/kit/states'

const LIST = 12
/** How many thin bars the loading skeleton stacks — enough to read as a list, not the full 12. */
const SKELETON_ROWS = 6

/**
 * Reused from the old strip: the letter and colour a game's result reads as. The letter is
 * a message rather than a constant because it is the first letter of a word — W/L/D in
 * English, and something else wherever "win" is not spelt with a W.
 */
const OUTCOME = {
  win: {
    letter: msg({ message: 'W', comment: 'One-letter result marker for a win' }),
    text: 'text-good',
  },
  loss: {
    letter: msg({ message: 'L', comment: 'One-letter result marker for a loss' }),
    text: 'text-blunder',
  },
  draw: {
    letter: msg({ message: 'D', comment: 'One-letter result marker for a draw' }),
    text: 'text-soft',
  },
} as const

function outcomeOf(game: GameCardRow): { letter: MessageDescriptor | string; text: string } {
  if (game.outcome === 'win' || game.outcome === 'loss' || game.outcome === 'draw') {
    return OUTCOME[game.outcome]
  }
  return { letter: '·', text: 'text-dim' }
}

function worstOf(game: GameCardRow): WorstMoment | null {
  return game.worst_moments?.[0] ?? null
}

const UNNAMED_OPENING = msg`Unnamed opening`

/**
 * Whether an engine has been over the game, in the tooltip's one word. One word for any
 * pass, since there is one: what a run stopped at is the game's own business, and a card
 * does not carry it.
 */
const ANALYSIS_WORD = {
  done: msg`analysed`,
  none: msg`unanalysed`,
}

/** Everything that used to be a chip on the card, folded into one tooltip line. */
function titleOf(game: GameCardRow, i18n: I18n): string {
  const named = game.opening ?? i18n._(UNNAMED_OPENING)
  const opening = `${named}${game.eco ? ` ${game.eco}` : ''}`
  const analysis = i18n._(ANALYSIS_WORD[game.analyzed ? 'done' : 'none'])
  // Three translated parts joined by separators rather than one message: there is no
  // sentence here to keep whole, only a middle dot between them.
  return `${opening} · ${game.source} · ${analysis}`
}

/**
 * One game on one line. With the engine hidden (⇧E) the row keeps its result, opponent
 * and rating and loses the swing and the badge — those two are the engine's verdict on how
 * the game went. The tooltip's analysis word stays: whether a pass has run is the app's own
 * bookkeeping, not a verdict.
 */
function GameRow({ game, engineHidden }: { game: GameCardRow; engineHidden: boolean }) {
  const { t, i18n } = useLingui()
  const outcome = outcomeOf(game)
  // Quiet under ⇧E, which takes the swing off every row, and quiet for a game imported with
  // its engine held back (`engine_hidden`). The second keeps the swing's place and puts the
  // eye the games list shows there, so the row says *why* it is quiet rather than reading
  // like a game nothing has analysed.
  const heldBack = !engineHidden && game.engine_hidden === true
  const worst = engineHidden || heldBack ? null : worstOf(game)
  return (
    <Link
      to={`/games/${game.id}`}
      title={titleOf(game, i18n)}
      // A 28px line is a comfortable list row under a mouse and a cramped one under a
      // thumb, so the phone gets a taller one. The rule above each row but the first is
      // what makes the list a list rather than a stack of pills: `-mt-px` collapses it into
      // the row above so the hairlines do not double up.
      className={cn(
        ROW,
        '-mt-px flex items-center gap-2 border-t border-hairline px-1 py-[0.4375rem] first:mt-0 first:border-t-0 max-md:py-2.5',
      )}
    >
      <span className={cn('font-mono text-label font-semibold', outcome.text)}>
        {typeof outcome.letter === 'string' ? outcome.letter : i18n._(outcome.letter)}
      </span>
      <span className="flex-1 truncate text-data text-ink">
        {game.opponent ?? t`Unknown`}
      </span>
      <span className="font-mono text-label tabular text-soft">
        {game.opponent_rating ?? '—'}
      </span>
      {engineHidden ? null : heldBack ? (
        <span className="flex items-center text-dim">
          <EyeOff
            className="size-3"
            role="img"
            aria-label={t`Engine hidden on this game until you show it`}
          />
        </span>
      ) : (
        <span className={cn('font-mono text-label tabular', worst ? 'text-body' : 'text-dim-2')}>
          {worst ? formatWinLoss(worst.win_loss) : '—'}
        </span>
      )}
      {worst ? <ClassificationBadge classification={worst.classification} size="sm" /> : null}
    </Link>
  )
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-1.5" data-testid="loading">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <Bar key={index} className="h-4 w-full" />
      ))}
    </div>
  )
}

export function RecentGamesList() {
  const { t } = useLingui()
  // Read once here rather than per row, like the games table does: every row is laid out
  // from the same answer.
  const engineHidden = useEngineHidden()
  const query = useGameCards({ limit: LIST })
  const games = query.data?.games ?? []
  const total = query.data ? formatCount(query.data.total) : undefined

  return (
    <section className="flex flex-none flex-col gap-2">
      <SectionHead
        title={t`Recent games`}
        end={
          <TextLink to="/games" className="text-label">
            {total === undefined ? t`All games` : t`All ${total}`}
          </TextLink>
        }
      />
      {query.isPending ? (
        <ListSkeleton />
      ) : query.isError ? (
        <ErrorBlock
          error={query.error}
          onRetry={() => void query.refetch()}
          className="flex-none"
        />
      ) : games.length === 0 ? (
        <EmptyBlock
          className="flex-none"
          action={
            <Button asChild size="sm">
              <Link to="/library/import">
                <Download aria-hidden />
                <Trans>Import games</Trans>
              </Link>
            </Button>
          }
        >
          <Trans>
            No games in the database yet. Sync an account or drop a PGN in and this fills up.
          </Trans>
        </EmptyBlock>
      ) : (
        <div className="flex flex-col border-b border-hairline">
          {games.map((game) => (
            <GameRow key={game.id} game={game} engineHidden={engineHidden} />
          ))}
        </div>
      )}
    </section>
  )
}
