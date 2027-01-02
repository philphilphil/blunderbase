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
 *
 * A row that counts blunders opens them (`BlundersPage`), over the filters set here.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import { FileDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

import { CollectionSwatch } from '@/components/collections/CollectionChip'
import { FilterStrip } from '@/components/filters/FilterStrip'
import { SpeedPicker } from '@/components/filters/SpeedPicker'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { PickerSelect } from '@/components/ui/native-select'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { useCollections, useStatsDashboard } from '@/lib/api/queries'
import { SPEEDS } from '@/lib/api/types'
import type { StatsDashboardResponse } from '@/lib/api/types'
import { formatDecimal } from '@/lib/i18n/number'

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
  total,
} from './kit/analytics'
import { downloadCsv, exportRows, toCsv } from './kit/csv'
import { EmptyBlock, ErrorBlock, type StatsQuery } from './kit/states'
import {
  blundersPath,
  scopeFromParams,
  scopeQuery,
  speedGamesPath,
  windowDays,
  writeScope,
  type Facet,
  type StatsScope,
} from './scope'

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
  // The filters are the address (`scope.ts`), so a row's list is counted over the same games
  // and Back from it, or from a game, finds the page as it was left.
  const asked = scopeFromParams(params)
  const collections = useCollections()
  const collectionList = collections.data?.collections
  const inCollection = collectionList?.find((entry) => entry.id === asked.collection) ?? null
  // Asked for straight from the URL while the list is loading, so the page does not count
  // everything first and then again; a collection the list no longer has (deleted since
  // the link was made) is no scope at all rather than a page of zeros.
  const collection = collectionList === undefined || inCollection ? asked.collection : null
  const scoped: StatsScope = { ...asked, collection }
  const { window: windowKey, color, speeds } = scoped
  const setScope = (change: Partial<StatsScope>) =>
    setParams((current) =>
      writeScope(new URLSearchParams(current), { ...scopeFromParams(current), ...change }),
      { replace: true },
    )
  const { t } = useLingui()
  const [comparing, setComparing] = useState(false)
  const allSpeeds = speeds.length === SPEEDS.length

  // All time has nothing before it.
  const canCompare = windowDays(windowKey) !== undefined
  const compared = comparing && canCompare
  const query = scopeQuery(scoped)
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

  /** Where a card's rows lead: the blunders each one counted. */
  const listOf = (facet: Facet) => (key: string) => blundersPath(scoped, { facet, key })

  const per100 = blundersPer100(total(data?.dimensions.blunders_by_phase))
  const average = per100 === null ? undefined : formatDecimal(per100)
  const nothing = data !== undefined && numOr(total(data.dimensions.performance_by_speed), 'games') === 0

  function download() {
    const csv = toCsv(
      exportRows(
        DIMENSIONS.map((dimension) => ({ dimension, data: data?.dimensions[dimension] })),
      ),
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
   * A hairline rule stands between groups. On a phone they are one row that scrolls sideways
   * (`FilterStrip`), with the switch on a line of its own under it.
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
    <div
      data-shot="stats-scope"
      className="flex flex-wrap items-center gap-x-2.5 gap-y-2 [--strip-gutter:1rem] max-md:relative"
    >
      <FilterStrip>
        <Field label={t`Window`}>
          <Segmented
            label={t`Window`}
            value={windowKey}
            onChange={(window) => setScope({ window })}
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
            onChange={(color) => setScope({ color })}
            options={[
              { value: 'both', label: t`both` },
              { value: 'white', label: t`white` },
              { value: 'black', label: t`black` },
            ]}
          />
        </Field>
        <Rule />
        <SpeedPicker speeds={SPEEDS} value={speeds} onChange={(speeds) => setScope({ speeds })} />
        {collectionList?.length ? (
          <>
            <Rule />
            <PickerSelect
              label={t`Collection`}
              value={inCollection ? String(inCollection.id) : ''}
              set={inCollection !== null}
              leading={inCollection ? <CollectionSwatch color={inCollection.color} /> : undefined}
              onChange={(next) => setScope({ collection: next === '' ? null : Number(next) })}
              options={[
                { value: '', label: t`All games` },
                ...collectionList.map((entry) => ({ value: String(entry.id), label: entry.name })),
              ]}
              className="max-w-[18rem]"
            />
          </>
        ) : null}
      </FilterStrip>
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
        phoneMenu={[
          { label: t`Export CSV`, icon: FileDown, onSelect: download, disabled: !data },
        ]}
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
          <section data-shot="blunder-causes" className="flex flex-none flex-col gap-2.5">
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
              <KindCard
                query={card('blunders_by_kind')}
                before={before('blunders_by_kind')}
                rowHref={listOf('kind')}
              />
              <PhaseCard
                query={card('blunders_by_phase')}
                before={before('blunders_by_phase')}
                rowHref={listOf('phase')}
              />
              <ClockCard
                query={card('time_trouble_loss')}
                before={before('time_trouble_loss')}
                rowHref={listOf('clock')}
              />
              <PieceCard
                query={card('blunders_by_piece')}
                before={before('blunders_by_piece')}
                rowHref={listOf('piece')}
              />
              <SpeedCard
                query={card('performance_by_speed')}
                rowHref={(speed) => speedGamesPath(scoped, speed, data?.since, data?.until)}
              />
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
    <div data-shot="stats-field" className="flex items-center gap-1.5">
      <span aria-hidden className="flex-none text-label text-dim">
        {label}
      </span>
      {children}
    </div>
  )
}

/** The hairline between two groups of the scope row. */
function Rule() {
  return <span aria-hidden className="h-4 w-px flex-none bg-hairline" />
}
