/**
 * Every statistic on one sheet: five numbers over the one chart that draws them, then six
 * small cards on where the blunders come from.
 *
 * It had been four reports behind the rail, each with two or three charts stretched to fill
 * the frame, so a comparison between phase and piece meant remembering one of them, and a
 * line through four monthly points was the largest thing in the app. A card is now the
 * height of its rows, and the page scrolls when the window is short.
 *
 * One filter set (window · colour · speed · collection) drives everything, forwarded to
 * `/stats/dashboard`. The "vs previous window" switch asks the same endpoint for the equally
 * long window before this one, so both sides of a comparison are counted by the same code.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { FileDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

import { CollectionSwatch } from '@/components/collections/CollectionChip'
import { SpeedPicker } from '@/components/filters/SpeedPicker'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { PickerSelect } from '@/components/ui/native-select'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { useCollections, useStatsDashboard } from '@/lib/api/queries'
import { SPEEDS } from '@/lib/api/types'
import type { Color, Speed, StatsDashboardResponse } from '@/lib/api/types'

import { HourCard } from './cards/HourCard'
import { KindCard } from './cards/KindCard'
import { ClockCard, PhaseCard, PieceCard } from './cards/RateCards'
import { SpeedCard } from './cards/SpeedCard'
import { TrendPanel } from './cards/TrendPanel'
import {
  DEFAULT_WINDOWS,
  WINDOW_LABELS,
  blundersPer100,
  numOr,
  parseCollectionParam,
  total,
  type WindowKey,
} from './kit/analytics'
import { downloadCsv, exportRows, toCsv } from './kit/csv'
import { EmptyBlock, ErrorBlock, type StatsQuery } from './kit/states'

type ColorChoice = 'both' | Color

const WINDOW_DAYS: Record<WindowKey, number | undefined> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '1y': 365,
  all: undefined,
}

/** The dimensions of the answer, in the order the page reads and the file lists them. */
const DIMENSIONS = [
  'rating_trend',
  'blunders_by_kind',
  'blunders_by_phase',
  'time_trouble_loss',
  'blunders_by_piece',
  'performance_by_speed',
  'performance_by_hour',
] as const

type Dimension = (typeof DIMENSIONS)[number]

export function StatsPage() {
  const [params, setParams] = useSearchParams()
  // The one scope in the URL rather than in state: a collection's card links here with it
  // (`collectionStatsPath`), and "Stats for the league" is worth a bookmark where "the
  // last 90 days, blitz" is not.
  const collections = useCollections()
  const collectionList = collections.data?.collections
  const requested = parseCollectionParam(params.get('collection'))
  const inCollection = collectionList?.find((entry) => entry.id === requested) ?? null
  // Asked for straight from the URL while the list is loading, so the page does not count
  // everything first and then again; a collection the list no longer has (deleted since
  // the link was made) is no scope at all rather than a page of zeros.
  const collection = collectionList === undefined || inCollection ? requested : null
  const setCollection = (next: number | null) => {
    const updated = new URLSearchParams(params)
    if (next === null) updated.delete('collection')
    else updated.set('collection', String(next))
    setParams(updated, { replace: true })
  }
  const { t } = useLingui()
  const [windowKey, setWindowKey] = useState<WindowKey>('90d')
  const [color, setColor] = useState<ColorChoice>('both')
  // Every speed on is the same question as no speed filter, so that is what it is sent as:
  // an untouched bar asks for the whole library, and a game whose speed was never parsed is
  // counted until the moment somebody names the speeds they want.
  const [speeds, setSpeeds] = useState<readonly Speed[]>(SPEEDS)
  const [comparing, setComparing] = useState(false)
  const allSpeeds = speeds.length === SPEEDS.length

  const days = WINDOW_DAYS[windowKey]
  // All time has nothing before it.
  const canCompare = days !== undefined
  const compared = comparing && canCompare
  const query = {
    ...(days === undefined ? {} : { days }),
    ...(color === 'both' ? {} : { color }),
    ...(allSpeeds ? {} : { speed: speeds }),
    ...(collection === null ? {} : { collection }),
  }
  const dashboard = useStatsDashboard(query)
  const previous = useStatsDashboard({ ...query, previous: true }, { enabled: compared })

  const data: StatsDashboardResponse | undefined = dashboard.data
  const card = (dimension: Dimension): StatsQuery => ({
    ...dashboard,
    data: data?.dimensions[dimension],
  })
  /** The same dimension a window earlier; undefined is what tells a card not to compare. */
  const before = (dimension: Dimension) =>
    compared
      ? { data: previous.data?.dimensions[dimension], isPending: previous.isPending }
      : undefined

  const average = blundersPer100(total(data?.dimensions.blunders_by_phase))?.toFixed(1)
  const nothing = data !== undefined && numOr(total(data.dimensions.performance_by_speed), 'games') === 0

  function download() {
    const csv = toCsv(
      exportRows([
        ...DIMENSIONS.map((dimension) => ({ dimension, data: data?.dimensions[dimension] })),
        // The rating chart's lines, a "dimension" each so a pivot keeps them apart.
        ...(data?.ratings ?? []).map((line) => ({
          dimension: `rating_${line.platform}_${line.speed}`,
          data: { dimension: 'rating', buckets: line.points },
        })),
      ]),
    )
    // The name carries every filter the rows were counted under, so two exports taken a
    // minute apart under different filters are not the same file twice.
    downloadCsv(
      `blunderbase-stats-${windowKey}${color === 'both' ? '' : `-${color}`}${
        allSpeeds ? '' : `-${speeds.join('-')}`
      }${collection === null ? '' : `-collection-${collection}`}.csv`,
      csv,
    )
  }

  /**
   * The scope row: what every card on the screen is counting.
   *
   * These lived in the 46px titlebar, on the theory that a control scoping the whole page
   * belongs above the whole page. In practice the titlebar is chrome — a breadcrumb and the
   * queue widget — and controls parked there are not looked at: the page under them says
   * "90 days · both colours" in its own subtitle and nothing points at what would change
   * it. They sit on the page now, at the top of the cards they qualify.
   *
   * Each shape says what kind of choice it is (the clarity pass). Window and colour are
   * one-of-N, so they are the app's one segmented control, a sentence-case name beside
   * each. Speed is a set — "everything except bullet" is the ordinary question — so it is
   * the one Speed picker the Dashboard and the Explorer use too ("Speed: All"); it had been
   * a row of five lit chips, the loudest thing on the page while it narrowed nothing. The
   * collection is one-of-N of a list the owner writes, any length and any name, so a picker
   * over the native select ("Collection: All games"); it is only there once there is a
   * collection to pick. The pickers name themselves, so they carry no separate label.
   *
   * A hairline rule stands between groups on a wide screen; on a phone the groups wrap and
   * the rules go, since a rule at the start of a line would separate nothing.
   *
   * "vs previous window" sits at the row's far end as a switch. It had been a pressed
   * button in the titlebar, where it read as a command beside Export CSV; it is a mode of
   * the whole page, so it is a switch, and it lives with the other things that decide what
   * the numbers are. Disabled under All, with a title saying why: all time has nothing
   * before it.
   */
  const scope = (
    // `max-md:relative`: on a phone the Speed picker's panel spans this row rather than
    // hanging off the picker's edge (`FilterPopover`).
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 max-md:relative">
      <Field label={t`Window`}>
        <Segmented
          label={t`Window`}
          value={windowKey}
          onChange={setWindowKey}
          options={DEFAULT_WINDOWS.map((key) => ({
            value: key,
            label: WINDOW_LABELS[key],
          }))}
        />
      </Field>
      <Rule />
      <Field label={t`Colour`}>
        <Segmented
          label={t`Colour`}
          value={color}
          onChange={setColor}
          options={[
            { value: 'both', label: t`both` },
            { value: 'white', label: t`white` },
            { value: 'black', label: t`black` },
          ]}
        />
      </Field>
      <Rule />
      <SpeedPicker speeds={SPEEDS} value={speeds} onChange={setSpeeds} />
      {collectionList?.length ? (
        <>
          <Rule />
          <PickerSelect
            label={t`Collection`}
            value={inCollection ? String(inCollection.id) : ''}
            set={inCollection !== null}
            leading={inCollection ? <CollectionSwatch color={inCollection.color} /> : undefined}
            onChange={(next) => setCollection(next === '' ? null : Number(next))}
            options={[
              { value: '', label: t`All games` },
              ...collectionList.map((entry) => ({ value: String(entry.id), label: entry.name })),
            ]}
            className="max-w-[18rem]"
          />
        </>
      ) : null}
      <Switch
        label={t`vs previous window`}
        checked={compared}
        onCheckedChange={setComparing}
        disabled={!canCompare}
        title={
          canCompare
            ? t`Show every number against the equally long window before this one`
            : t`All time has nothing before it to compare against`
        }
        // Words before the track, like Hide engine in the bar: the row reads left to right
        // and the switch ends it.
        className="ml-auto flex-row-reverse max-md:ml-0"
      />
    </div>
  )

  return (
    <PageBody className="gap-3.5">
      <SetPageChrome
        breadcrumb={[{ label: t`Stats` }]}
        manual="guide/stats"
        actions={
          // The bar's one command. No "…": it downloads at once and asks nothing.
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={download}
            disabled={!data}
            title={data ? undefined : t`Nothing is counted yet, so there is nothing to export`}
          >
            <FileDown aria-hidden />
            <Trans>Export CSV</Trans>
          </Button>
        }
      />

      {scope}

      {/* One answer feeds the whole page, so it fails and comes up empty once, not in every
          card. */}
      {dashboard.isError ? (
        <ErrorBlock error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : nothing ? (
        <EmptyBlock className="flex-none py-12">
          <Trans>No games match these filters.</Trans>
        </EmptyBlock>
      ) : (
        <>
          <TrendPanel
            data={data}
            before={compared ? { data: previous.data, isPending: previous.isPending } : undefined}
          />
          <section className="flex flex-none flex-col gap-2.5">
            <header className="flex flex-wrap items-baseline justify-between gap-x-4 pt-1">
              <h2 className="text-heading font-semibold text-ink">
                <Trans>Where the blunders come from</Trans>
              </h2>
              {/* The key to the mark through every bar below, said once. */}
              {average === undefined ? null : (
                <span className="inline-flex items-center gap-2 text-label text-dim">
                  <span aria-hidden className="h-3 w-0.5 bg-ink" />
                  <Trans>your average, {average} per 100 moves</Trans>
                </span>
              )}
            </header>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              <KindCard query={card('blunders_by_kind')} before={before('blunders_by_kind')} />
              <PhaseCard query={card('blunders_by_phase')} before={before('blunders_by_phase')} />
              <ClockCard query={card('time_trouble_loss')} before={before('time_trouble_loss')} />
              <PieceCard query={card('blunders_by_piece')} before={before('blunders_by_piece')} />
              <SpeedCard query={card('performance_by_speed')} />
              <HourCard query={card('performance_by_hour')} />
            </div>
          </section>
        </>
      )}
    </PageBody>
  )
}

/**
 * One segmented filter in the row: its name beside the control that answers it.
 *
 * The name is drawn because a segment's values ("both", "90d") do not say which question
 * they answer; a picker says it itself ("Speed: All") and needs no Field. Sentence case in
 * `label` size, not spaced caps: caps are for column heads, and the rail's section heads
 * had made the two read alike. `Segmented` carries the same string as its `aria-label`,
 * which is the group's accessible name; this span is what makes it visible.
 */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden className="flex-none text-label text-dim">
        {label}
      </span>
      {children}
    </div>
  )
}

/** The hairline between two groups of the scope row; gone on a phone, where they wrap. */
function Rule() {
  return <span aria-hidden className="h-4 w-px flex-none bg-hairline max-md:hidden" />
}
