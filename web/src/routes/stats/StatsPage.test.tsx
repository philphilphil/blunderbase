import { QueryClient } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UseQueryResult } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { usePageChrome } from '@/components/shell/PageChrome'
import { MOBILE_QUERY } from '@/lib/ui/media'
import type { RatingLine, StatsResponse } from '@/lib/api/types'

import { StatsPage } from './StatsPage'
import { exportRows, toCsv } from './kit/csv'

const useStats = vi.hoisted(() => vi.fn())
const useProfile = vi.hoisted(() => vi.fn())
const useStatsDashboard = vi.hoisted(() => vi.fn())
const useCollections = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/queries', () => ({ useStats, useProfile, useStatsDashboard, useCollections }))

/** Just the fields the cards read off a query result. */
function result(state: Partial<UseQueryResult<StatsResponse, Error>>) {
  return {
    data: undefined,
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...state,
  }
}

const PHASES: StatsResponse = {
  dimension: 'blunders_by_phase',
  buckets: [
    {
      key: 'opening',
      moves: 174,
      evaluated: 174,
      inaccuracy: 21,
      mistake: 3,
      blunder: 3,
      blunder_rate: 0.0172,
    },
    {
      key: 'middlegame',
      moves: 270,
      evaluated: 270,
      inaccuracy: 28,
      mistake: 10,
      blunder: 28,
      blunder_rate: 0.1037,
    },
    {
      key: 'endgame',
      moves: 23,
      evaluated: 23,
      inaccuracy: 0,
      mistake: 0,
      blunder: 0,
      blunder_rate: 0,
    },
  ],
  total: {
    key: 'total',
    moves: 467,
    evaluated: 467,
    blunder: 31,
    blunder_rate: 0.0664,
    avg_win_loss: 6.9144,
  },
}

describe('CSV export', () => {
  it('quotes only what has to be quoted', () => {
    expect(
      toCsv([
        ['a', 'b'],
        ['plain', 1],
      ]),
    ).toBe('a,b\nplain,1')
    expect(toCsv([['with,comma', 'with"quote']])).toBe('"with,comma","with""quote"')
  })

  it('flattens every bucket of every dimension, totals included', () => {
    const rows = exportRows([{ dimension: 'blunders_by_phase', data: PHASES }])
    expect(rows[0]).toEqual(['dimension', 'bucket', 'field', 'value'])
    expect(rows).toContainEqual(['blunders_by_phase', 'middlegame', 'blunder', 28])
    expect(rows).toContainEqual(['blunders_by_phase', 'total', 'moves', 467])
    // `key` is the bucket name, not a measurement.
    expect(rows.some((row) => row[2] === 'key')).toBe(false)
  })

  it('skips a dimension that has not loaded', () => {
    expect(exportRows([{ dimension: 'rating_trend', data: undefined }])).toHaveLength(1)
  })
})

/**
 * The filter bar scopes every card on the page, so it belongs on the page — above the
 * cards it qualifies, at every width. It used to live in the titlebar on a desktop and
 * come down into the body on a phone; nobody looked at it up there, and a control that
 * moves depending on the window is a control that has to be found twice.
 *
 * The titlebar stand-in stays, because "not in the chrome" is half of what is being
 * asserted.
 */
describe('StatsPage — the filter bar', () => {
  /** Renders whatever the page put in the titlebar, which the shell would otherwise draw. */
  function Titlebar() {
    const { actions, breadcrumb } = usePageChrome()
    return (
      <>
        <div data-testid="titlebar">{actions}</div>
        <div data-testid="crumbs">
          {breadcrumb.map((crumb) => `${crumb.label}${crumb.to ? `@${String(crumb.to)}` : ''}`).join(' › ')}
        </div>
      </>
    )
  }

  /** `EventsProvider` dials one of these; nothing here cares what it says. */
  class FakeSocket {
    onopen: (() => void) | null = null
    onmessage: ((event: MessageEvent<string>) => void) | null = null
    onerror: (() => void) | null = null
    onclose: (() => void) | null = null
    close() {}
  }

  /** A `matchMedia` that answers only the mobile query, so the theme is left alone. */
  function stubViewport(mobile: boolean) {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: mobile && query === MOBILE_QUERY,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
  }

  /** Prints the query string, so what the page wrote to the URL can be asserted. */
  function Where() {
    const location = useLocation()
    return <span data-testid="where">{location.search}</span>
  }

  function draw(path = '/stats') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <Providers client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Titlebar />
          <Where />
          <StatsPage />
        </MemoryRouter>
      </Providers>,
    )
  }

  /** The last thing asked for this window; the one before it is a query of its own. */
  const asked = (): unknown =>
    useStatsDashboard.mock.calls.map(([query]) => query as { previous?: boolean }).findLast(
      (query) => !query.previous,
    )

  beforeEach(() => {
    useStatsDashboard.mockReset()
    // Every card stays a skeleton: this is about where two controls are rendered, not
    // about what the aggregations say.
    useStats.mockReturnValue(result({ isPending: true }))
    useProfile.mockReturnValue(result({ isPending: true }))
    useStatsDashboard.mockReturnValue(result({ isPending: true }))
    useCollections.mockReturnValue({ data: undefined, isPending: true })
    vi.stubGlobal('WebSocket', FakeSocket)
  })

  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['a desktop', false],
    ['a phone', true],
  ])('draws every filter on the page and only the page’s one command in the titlebar on %s', (_name, mobile) => {
    stubViewport(mobile)
    draw()

    // The titlebar carries the page's verb (the shell moves it under the bar on a phone)
    // and none of its filters or modes.
    const titlebar = screen.getByTestId('titlebar')
    expect(within(titlebar).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Export CSV',
    ])
    expect(within(titlebar).queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(within(titlebar).queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Window' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Colour' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Speed:\s*All$/ })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'vs previous window' })).toBeInTheDocument()
  })

  it('is one page, named once in the bar', () => {
    stubViewport(false)
    draw('/stats?report=blunders&collection=3')
    expect(screen.getByTestId('crumbs')).toHaveTextContent(/^Stats$/)
  })

  it('turns the comparison on with the switch, and disables it with a reason under All', async () => {
    stubViewport(false)
    // A window with dates has one before it; all time answers with none.
    useStatsDashboard.mockImplementation((filters: { days?: number }) =>
      result({
        data: {
          since: filters.days ? '2026-06-01T00:00:00Z' : null,
          until: filters.days ? '2026-08-30T00:00:00Z' : null,
          dimensions: {},
        } as never,
      }),
    )
    draw()

    const compare = screen.getByRole('switch', { name: 'vs previous window' })
    expect(compare).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(compare)
    expect(compare).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Window' })).getByRole('radio', { name: 'All' }),
    )
    expect(compare).toBeDisabled()
    expect(compare).toHaveAttribute('aria-checked', 'false')
    expect(compare).toHaveAttribute('title', 'All time has nothing before it to compare against')
  })

  it('loads the page through one anchored dashboard query', () => {
    stubViewport(false)
    draw()

    expect(useStatsDashboard).toHaveBeenCalledWith({ days: 90 })
    expect(useProfile).not.toHaveBeenCalled()
  })

  const loaded = (dimensions: Record<string, StatsResponse>, ratings?: RatingLine[]) =>
    result({ data: { anchor: '', since: null, until: null, dimensions, ratings } as never })
  const SPEED = {
    dimension: 'performance_by_speed',
    buckets: [],
    total: { key: 'total', games: 3, analyzed_games: 3, wins: 1, losses: 2, score: 0.333 },
  }
  const KINDS = {
    dimension: 'blunders_by_kind',
    buckets: [{ key: 'hung', blunder: 9, mistake: 4, errors: 13, per_game: 0.65 }],
    total: { key: 'total', moves: 467, blunder: 31 },
  }
  const RAPID: RatingLine = {
    platform: 'lichess',
    speed: 'rapid',
    games: 3,
    points: [
      { key: '2026-W40', rating: 1510 },
      { key: '2026-W41', rating: 1498 },
    ],
  }

  it('puts everything on the one page, and all of it in the export', async () => {
    stubViewport(false)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stats')
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue()
    useStatsDashboard.mockReturnValue(
      loaded(
        { performance_by_speed: SPEED, blunders_by_phase: PHASES, blunders_by_kind: KINDS },
        [RAPID],
      ),
    )
    draw()

    expect(screen.getAllByRole('heading').map((each) => each.textContent)).toEqual([
      'Blunders per 100 moves',
      'Where the blunders come from',
      'By kind',
      'By phase',
      'By clock left',
      'By piece moved',
      'By speed',
      'By time of day',
    ])
    expect(screen.getByText('your average, 6.6 per 100 moves')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    // jsdom's Blob has no `text()`; its FileReader is the way in.
    const csv = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(createObjectURL.mock.calls[0]![0] as Blob)
    })
    expect(csv).toContain('blunders_by_kind,hung,errors,13')
    expect(csv).toContain('blunders_by_kind,total,blunder,31')
    expect(csv).toContain('rating_lichess_rapid,2026-W41,rating,1498')
    vi.restoreAllMocks()
  })

  it('opens against a server without the kinds or the ratings', () => {
    stubViewport(false)
    useStatsDashboard.mockReturnValue(
      loaded({ performance_by_speed: SPEED, blunders_by_phase: PHASES }),
    )
    draw()

    expect(screen.getByRole('heading', { name: 'By kind' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Rating\s*—$/ })).toBeInTheDocument()
  })

  it('reads its filters from the address, writes them there, and hands them to the rows', async () => {
    stubViewport(false)
    useStatsDashboard.mockReturnValue(
      loaded({ performance_by_speed: SPEED, blunders_by_phase: PHASES, blunders_by_kind: KINDS }),
    )
    draw('/stats?color=white&speed=blitz,rapid')
    expect(asked()).toEqual({ days: 90, color: 'white', speed: ['blitz', 'rapid'] })

    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Window' })).getByRole('radio', { name: '1y' }),
    )
    expect(asked()).toEqual({ days: 365, color: 'white', speed: ['blitz', 'rapid'] })
    const address = new URLSearchParams(screen.getByTestId('where').textContent ?? '')
    expect(Object.fromEntries(address)).toEqual({
      window: '1y',
      color: 'white',
      speed: 'blitz,rapid',
    })

    const row = new URL(
      screen.getByRole('link', { name: /^Hung piece/ }).getAttribute('href')!,
      'http://localhost',
    )
    expect(row.pathname).toBe('/stats/blunders')
    expect(Object.fromEntries(row.searchParams)).toEqual({
      kind: 'hung',
      window: '1y',
      color: 'white',
      speed: 'blitz,rapid',
    })
  })

  it('compares every number with the window before, asked for only while comparing', async () => {
    stubViewport(false)
    const earlier = {
      ...PHASES,
      total: { ...PHASES.total!, blunder: 47 },
    }
    useStatsDashboard.mockImplementation((query: { previous?: boolean }) =>
      loaded(
        { performance_by_speed: SPEED, blunders_by_phase: query.previous ? earlier : PHASES },
        // Blitz was played most back then; it is still rapid the number is about.
        query.previous
          ? [
              { ...RAPID, speed: 'blitz', points: [{ key: '2026-W30', rating: 1200 }] },
              { ...RAPID, points: [{ key: '2026-W30', rating: 1591 }] },
            ]
          : [RAPID],
      ),
    )
    draw()
    expect(useStatsDashboard).toHaveBeenCalledWith({ days: 90, previous: true }, { enabled: false })

    await userEvent.click(screen.getByRole('switch', { name: 'vs previous window' }))
    expect(useStatsDashboard).toHaveBeenCalledWith({ days: 90, previous: true }, { enabled: true })
    expect(screen.getByRole('button', { name: /^Blunders per 100 moves/ })).toHaveTextContent('−3.4')
    expect(screen.getByRole('button', { name: /^Rating/ })).toHaveTextContent('−93')
  })

  it('fails once, with one way out, rather than in every card', async () => {
    stubViewport(false)
    const refetch = vi.fn()
    useStatsDashboard.mockReturnValue(
      result({ isError: true, error: new Error('backend unreachable'), refetch }),
    )
    draw()

    expect(screen.getByRole('alert')).toHaveTextContent('backend unreachable')
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it('says once that no game matches, where every card would have been empty', () => {
    stubViewport(false)
    useStatsDashboard.mockReturnValue(
      loaded({ performance_by_speed: { ...SPEED, total: { key: 'total' } } }),
    )
    draw()

    expect(screen.getAllByTestId('empty')).toHaveLength(1)
    expect(screen.getByTestId('empty')).toHaveTextContent('No games match these filters.')
  })

  it('asks for no speeds at all until one is switched off', async () => {
    stubViewport(false)
    draw()

    // Every speed on is the same question as no speed filter, and it is sent as none.
    expect(useStatsDashboard).toHaveBeenCalledWith({ days: 90 })

    await userEvent.click(screen.getByRole('button', { name: /^Speed:\s*All$/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Bullet' }))

    expect(asked()).toEqual({
      days: 90,
      speed: ['blitz', 'rapid', 'classical', 'correspondence'],
    })
    expect(screen.getByRole('checkbox', { name: 'Bullet' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('refuses to leave the bar with no speed on it', async () => {
    stubViewport(false)
    draw()

    await userEvent.click(screen.getByRole('button', { name: /^Speed:\s*All$/ }))
    for (const speed of ['Bullet', 'Blitz', 'Rapid', 'Classical', 'Correspondence']) {
      await userEvent.click(screen.getByRole('checkbox', { name: speed }))
    }

    // The last speed cannot be switched off: an empty set counts no games, and a page
    // answering "nothing here" because of it reads as broken rather than as filtered.
    expect(asked()).toEqual({ days: 90, speed: ['correspondence'] })
  })

  const COLLECTIONS = {
    collections: [
      { id: 3, name: '45-45 League', color: 'good', game_count: 8, created_at: '' },
      { id: 7, name: 'Tough losses', color: 'blunder', game_count: 23, created_at: '' },
    ],
  }

  it('offers no collection field until there is a collection to pick', () => {
    stubViewport(false)
    useCollections.mockReturnValue({ data: { collections: [] }, isPending: false })
    draw()

    expect(screen.queryByRole('combobox', { name: 'Collection' })).not.toBeInTheDocument()
  })

  it('scopes every number to the collection the URL names', () => {
    stubViewport(false)
    useCollections.mockReturnValue({ data: COLLECTIONS, isPending: false })
    draw('/stats?collection=3')

    expect(asked()).toEqual({ days: 90, collection: 3 })
    expect(screen.getByRole('combobox', { name: 'Collection' })).toHaveValue('3')
  })

  it('asks for the collection straight away, before the list has loaded', () => {
    stubViewport(false)
    useStatsDashboard.mockClear()
    draw('/stats?collection=3')

    // Not a first request for everything and a second one for the league: every render
    // asks the one question.
    expect(useStatsDashboard).toHaveBeenCalled()
    for (const [query] of useStatsDashboard.mock.calls) {
      expect(query).toMatchObject({ days: 90, collection: 3 })
    }
  })

  it('writes the chosen collection to the URL, and takes it out for all games', async () => {
    stubViewport(false)
    useCollections.mockReturnValue({ data: COLLECTIONS, isPending: false })
    draw('/stats?report=blunders')

    const select = screen.getByRole('combobox', { name: 'Collection' })
    expect(select).toHaveValue('')

    await userEvent.selectOptions(select, 'Tough losses')
    expect(screen.getByTestId('where')).toHaveTextContent('?report=blunders&collection=7')
    expect(asked()).toEqual({ days: 90, collection: 7 })

    await userEvent.selectOptions(select, 'All games')
    expect(screen.getByTestId('where')).toHaveTextContent(/^\?report=blunders$/)
    expect(asked()).toEqual({ days: 90 })
  })

  it('reads a collection that no longer exists as no scope at all', () => {
    stubViewport(false)
    useCollections.mockReturnValue({ data: COLLECTIONS, isPending: false })
    draw('/stats?collection=99')

    expect(asked()).toEqual({ days: 90 })
    expect(screen.getByRole('combobox', { name: 'Collection' })).toHaveValue('')
  })
})
