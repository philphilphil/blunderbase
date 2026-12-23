/**
 * The blunders behind one row of Stats: press "Hung piece 66" and these are the 66.
 *
 * It has no filters of its own. The row and the scope of the page it was pressed on are in
 * the address, so the count here is the count there, and what is being listed is said in
 * words rather than offered as a second bar of controls. The one choice is the order. A game
 * whose engine is still hidden is in the list too: Stats counted its blunders, and a list
 * that came up short of the number pressed would only raise the question where they went.
 *
 * A compact list with one large board beside it, chosen by the owner over a grid of boards
 * (2026-12-23): dozens of blunders are gone through rather than looked at, and the arrow
 * keys turn the board without leaving the list. Selecting shows the position; Enter, a
 * double click or the button opens the game on it. `[` and `]` over there carry on down this
 * list (`gameTrail`), and coming back stands on the one the reader got to.
 */
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { keepPreviousData } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { Board } from '@/components/board/Board'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { Pager } from '@/components/ui/pager'
import { COLUMN_HEAD, ROW, ROW_SELECTED } from '@/components/ui/row'
import { Segmented } from '@/components/ui/segmented'
import { useBlunders, useCollections } from '@/lib/api/queries'
import { SPEEDS } from '@/lib/api/types'
import type { BlunderResponse } from '@/lib/api/types'
import { errorKindLabel } from '@/lib/chess/errorKinds'
import { formatWinLoss } from '@/lib/chess/evaluation'
import { arrowsOf, moveLabel, moverOf, phaseLabel, squaresOf } from '@/lib/chess/moment'
import { useNotation } from '@/lib/chess/notationPrefs'
import { useDateFormat } from '@/lib/i18n/dateFormat'
import { useEngineHidden } from '@/lib/ui/engineVisibility'
import { isTyping } from '@/lib/ui/shortcuts'
import { cn } from '@/lib/utils'
import { formatRemaining } from '@/routes/game/gameModel'
import { SPEED_WORDS } from '@/routes/games/filters'
import { blunderLeftAt, rememberBlunders } from '@/routes/games/gameTrail'
import { pageFromParams, writePageParam } from '@/routes/games/paging'

import { fullDate, windowProseNow } from './kit/analytics'
import { rowTitle } from './kit/rows'
import { Bar, EmptyBlock, ErrorBlock } from './kit/states'
import { rowFromParams, scopeFromParams, scopeQuery, statsPath, type Facet } from './scope'

/** Few enough that a page is one short scroll, many enough that most rows are one page. */
const BLUNDERS_PER_PAGE = 50

type Sort = 'worst' | 'newest'

export function BlundersPage() {
  const { t, i18n } = useLingui()
  const navigate = useNavigate()
  const engineHidden = useEngineHidden()
  const [params, setParams] = useSearchParams()
  const scope = scopeFromParams(params)
  const row = rowFromParams(params)
  const sort: Sort = params.get('sort') === 'newest' ? 'newest' : 'worst'
  const page = pageFromParams(params)

  const query = { ...scopeQuery(scope), ...(row ? { [row.facet]: row.key } : {}), sort }
  const list = useBlunders(
    { ...query, limit: BLUNDERS_PER_PAGE, offset: (page - 1) * BLUNDERS_PER_PAGE },
    // The rows being left stay up while the next page is on its way.
    { placeholderData: keepPreviousData, enabled: !engineHidden },
  )
  const rows = list.data?.blunders ?? []
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / BLUNDERS_PER_PAGE))

  // Named by game and ply, not by place: a game analysed meanwhile moves the places. It
  // starts on the blunder the reader stepped to on the game page, if they came from there.
  const search = params.toString()
  const [chosen, setChosen] = useState(() => blunderLeftAt(search))
  const found = rows.findIndex(
    (each) => each.game.id === chosen?.gameId && each.ply === chosen.ply,
  )
  const at = Math.max(found, 0)
  const selected = rows[at]

  const rewrite = (change: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(params)
    change(next)
    setParams(next, { replace: true })
  }
  const setPage = (next: number) => {
    setChosen(null)
    rewrite((written) => writePageParam(written, next))
  }
  const setSort = (next: Sort) => {
    setChosen(null)
    rewrite((written) => {
      if (next === 'worst') written.delete('sort')
      else written.set('sort', next)
      writePageParam(written, 1)
    })
  }

  const open = (index: number) => {
    const blunder = rows[index]
    // Rows on their way out have no place in the list the address now names, so a trail
    // made from one would lead nowhere.
    if (!blunder || list.isPlaceholderData) return
    rememberBlunders({
      query,
      offset: (page - 1) * BLUNDERS_PER_PAGE + index,
      gameId: blunder.game.id,
      ply: blunder.ply,
      list: { search, rowsPerPage: BLUNDERS_PER_PAGE },
    })
    // Half-moves before the blunder, so the board opens with it still to come.
    navigate(`/games/${blunder.game.id}?ply=${blunder.ply}`)
  }

  // The arrows work from wherever the page is, as they do in the games table, and take the
  // focus with them. Enter opens the selected row before any row has the focus too, since
  // the list opens with one selected; on a button or a link it stays that control's key.
  const listRef = useRef<HTMLUListElement>(null)
  const count = rows.length
  // No dependency list: it reads the page as last drawn, and re-attaching costs nothing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
      if (isTyping(event.target) || count === 0) return
      // The sort moves by the same keys and has said so; a dialog on top has the keyboard.
      if (event.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      if (event.key === 'Enter') {
        if (event.target instanceof Element && event.target.closest('a, button')) return
        event.preventDefault()
        open(at)
        return
      }
      event.preventDefault()
      const next = Math.min(count - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
      listRef.current?.querySelectorAll<HTMLElement>('[data-blunder]')[next]?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const title = rowTitle(row, i18n)
  const collections = useCollections().data?.collections
  const inCollection = collections?.find((each) => each.id === scope.collection)?.name
  /** The scope in words, the way the filters on Stats spell it; only what narrows. */
  const counted = [
    windowProseNow(scope.window),
    scope.color === 'both' ? null : scope.color === 'white' ? t`white` : t`black`,
    scope.speeds.length === SPEEDS.length
      ? null
      : scope.speeds.map((speed) => i18n._(SPEED_WORDS[speed])).join(', '),
    inCollection ?? null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <PageBody className="gap-3">
      <SetPageChrome
        breadcrumb={[{ label: t`Stats`, to: statsPath(scope) }, { label: title }]}
        back={{ label: t`Stats`, to: statsPath(scope) }}
        manual="guide/stats#open-the-blunders-behind-a-row"
      />
      {engineHidden ? (
        <EmptyBlock className="flex-none py-12">
          <Trans>The engine is hidden, and this list is its verdict. Press ⇧E to show it.</Trans>
        </EmptyBlock>
      ) : list.isError ? (
        <ErrorBlock error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-heading font-semibold text-ink">
              {list.data === undefined ? '…' : t`${plural(total, { one: '# blunder', other: '# blunders' })}`}
            </h2>
            <span className="text-label text-dim">{counted}</span>
            <Segmented
              label={t`Sort`}
              value={sort}
              onChange={setSort}
              options={[
                {
                  value: 'worst',
                  label: t({ message: 'Worst', context: 'sort order of a list of blunders' }),
                  title: t`The most win chance given away first`,
                },
                { value: 'newest', label: t`Newest`, title: t`The latest game first` },
              ]}
              className="ml-auto"
            />
          </div>
          {list.data === undefined ? (
            <div className="flex flex-col gap-2" data-testid="loading">
              {Array.from({ length: 12 }, (_, index) => (
                <Bar key={index} className="h-6 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyBlock
              className="flex-none py-12"
              action={
                page > 1 ? (
                  <Button size="sm" variant="secondary" onClick={() => setPage(1)}>
                    <Trans>First page</Trans>
                  </Button>
                ) : undefined
              }
            >
              <Trans>No blunders here.</Trans>
            </EmptyBlock>
          ) : (
            <div className="grid flex-none grid-cols-[minmax(0,1fr)_minmax(16rem,25rem)] items-start gap-4 max-lg:grid-cols-1 max-lg:gap-3">
              {selected ? (
                <Selected
                  blunder={selected}
                  busy={list.isPlaceholderData}
                  onOpen={() => open(at)}
                />
              ) : null}
              <div className="@container col-start-1 row-start-1 flex min-w-0 flex-col gap-2.5 max-lg:row-start-2">
                <BlunderRows
                  ref={listRef}
                  rows={rows}
                  at={at}
                  facet={row?.facet}
                  busy={list.isPlaceholderData}
                  onSelect={(index) => {
                    const { game, ply } = rows[index]!
                    setChosen({ gameId: game.id, ply })
                  }}
                  onOpen={open}
                />
                {pages > 1 ? (
                  <Pager
                    label={t`Pages`}
                    page={page}
                    pages={pages}
                    onPrev={() => setPage(page - 1)}
                    onNext={() => setPage(page + 1)}
                    className="self-end"
                  />
                ) : null}
              </div>
            </div>
          )}
        </>
      )}
    </PageBody>
  )
}

/**
 * The tracks belong to the list, so every column is as wide as its longest cell. A narrow
 * list drops the columns the pane beside it says anyway: the better move, then what sort of
 * blunder it was.
 */
const TRACKS =
  'grid grid-cols-[auto_auto_minmax(0,1fr)_auto] gap-x-4 @min-[24rem]:grid-cols-[auto_auto_auto_minmax(0,1fr)_auto] @min-[32rem]:grid-cols-[auto_auto_auto_auto_minmax(0,1fr)_auto]'
const LINE = 'col-span-full grid grid-cols-subgrid items-center px-3'
const BETTER = '@max-[24rem]:hidden'
const WHAT = '@max-[32rem]:hidden'

function BlunderRows({
  ref,
  rows,
  at,
  facet,
  busy,
  onSelect,
  onOpen,
}: {
  ref: React.Ref<HTMLUListElement>
  rows: BlunderResponse[]
  at: number
  /** What the whole list has in common, which is the one thing its rows need not say. */
  facet: Facet | undefined
  busy: boolean
  onSelect: (index: number) => void
  onOpen: (index: number) => void
}) {
  const { t, i18n } = useLingui()
  const notate = useNotation()
  const dateFormat = useDateFormat()
  const byPhase = facet === 'kind'
  return (
    <div
      className={cn(
        TRACKS,
        'overflow-hidden rounded-lg border border-line text-data',
        busy && 'opacity-60',
      )}
      aria-busy={busy || undefined}
    >
      <div className={cn(LINE, COLUMN_HEAD, 'h-7 bg-panel')}>
        <span><Trans>Played</Trans></span>
        <span className="text-right"><Trans>Cost</Trans></span>
        <span className={BETTER}><Trans>Better</Trans></span>
        <span className={WHAT}>{byPhase ? <Trans>Phase</Trans> : <Trans>Kind</Trans>}</span>
        <span><Trans>Opponent</Trans></span>
        <span className="text-right"><Trans>Date</Trans></span>
      </div>
      <ul ref={ref} aria-label={t`Blunders`} className="col-span-full grid grid-cols-subgrid">
        {rows.map((blunder, index) => (
          <li
            key={`${blunder.game.id}-${blunder.ply}`}
            className="col-span-full grid grid-cols-subgrid border-t border-hairline"
          >
            {/* A list row, like the machines' and the games': the row is the control. */}
            <button
              type="button"
              data-blunder
              aria-current={index === at || undefined}
              // Focus selects, so the arrows, Tab and a click all turn the board alike.
              onFocus={() => onSelect(index)}
              onClick={(event) => {
                // Safari does not focus a button it clicks.
                event.currentTarget.focus()
                onSelect(index)
              }}
              onDoubleClick={() => onOpen(index)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                onOpen(index)
              }}
              className={cn(LINE, ROW, 'h-8 text-left', index === at && ROW_SELECTED)}
            >
              <span className="font-mono font-semibold whitespace-nowrap text-blunder">
                {moveLabel(blunder, notate)}
              </span>
              <span className="text-right font-mono tabular text-body">
                {formatWinLoss(blunder.win_loss)}
              </span>
              <span className={cn('font-mono whitespace-nowrap text-body', BETTER)}>
                {blunder.best_move_san ? notate(blunder.best_move_san) : '—'}
              </span>
              <span className={cn('whitespace-nowrap text-dim', WHAT)}>
                {(byPhase
                  ? phaseLabel(blunder.phase, i18n)
                  : errorKindLabel(blunder.kind, i18n)) ?? '—'}
              </span>
              <span className="truncate text-body">{blunder.game.opponent ?? t`unknown`}</span>
              <span className="text-right whitespace-nowrap text-dim">
                {fullDate(blunder.game.played_at, dateFormat)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * The selected blunder: its position, with the move played ringed and the better one drawn.
 * It stays in view down a long list, and on a phone it is a small board over the list with
 * the facts beside it, so the next row can be pressed with the board still showing.
 */
function Selected({
  blunder,
  busy,
  onOpen,
}: {
  blunder: BlunderResponse
  busy: boolean
  onOpen: () => void
}) {
  const { t, i18n } = useLingui()
  const notate = useNotation()
  const dateFormat = useDateFormat()
  const squares = useMemo(() => squaresOf(blunder.uci), [blunder.uci])
  const arrows = useMemo(() => arrowsOf(blunder.best_move_uci), [blunder.best_move_uci])
  const better = blunder.best_move_san ? notate(blunder.best_move_san) : null
  const left = blunder.clock_left == null ? null : formatRemaining(blunder.clock_left)
  const what = [
    errorKindLabel(blunder.kind, i18n),
    phaseLabel(blunder.phase, i18n),
    left === null ? null : t`${left} left`,
  ]
    .filter((word) => word !== null)
    .join(' · ')
  return (
    <section
      aria-label={t`Selected blunder`}
      className="sticky top-0 z-10 col-start-2 row-start-1 flex min-w-0 flex-col gap-2.5 rounded-lg border border-line bg-panel p-3 max-lg:col-start-1 max-lg:flex-row max-lg:gap-3"
    >
      <div className="overflow-hidden rounded-sm max-lg:w-[42%] max-lg:max-w-[18rem] max-lg:flex-none">
        {blunder.fen ? (
          <Board
            fen={blunder.fen}
            orientation={moverOf(blunder.fen)}
            coordinates={false}
            animation={false}
            squares={squares}
            arrows={arrows}
            className="w-full"
          />
        ) : (
          <Bar className="aspect-square w-full" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2.5 font-mono text-value">
          <span className="font-semibold text-blunder">{moveLabel(blunder, notate)}</span>
          <span className="text-data tabular text-soft">{formatWinLoss(blunder.win_loss)}</span>
        </div>
        {better ? <div className="font-mono text-data text-body">{t`Best: ${better}`}</div> : null}
        <div className="text-data text-dim">{what}</div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 truncate text-data text-dim">
            {blunder.game.opponent ?? t`unknown`} · {fullDate(blunder.game.played_at, dateFormat)}
          </span>
          <Button size="sm" onClick={onOpen} disabled={busy}>
            <Trans>Open game</Trans>
          </Button>
        </div>
      </div>
    </section>
  )
}
