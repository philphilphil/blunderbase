/**
 * By phase, by clock left, by piece moved: one card three times, over the three dimensions
 * that count the owner's moves (`blunders_by_phase`, `time_trouble_loss`,
 * `blunders_by_piece`).
 *
 * All three answer in blunders per 100 moves, against the same average. They used to answer
 * in three units on three scales: a share of the blunders, a mean loss, and a bar chart of
 * counts, on which the pawn always came out worst because it is the piece moved most. A rate
 * takes that out, and one unit lets the cards be read against each other.
 *
 * One row is singled out in red, the highest rate well above the average with enough moves
 * behind it to mean something (`FEW_MOVES`). Where nothing stands out, nothing is red.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'

import {
  Async,
  BarRows,
  LoadingRows,
  Movement,
  StatCard,
  type BarRow,
  type Comparison,
  type StatsQuery,
} from '../kit/states'
import {
  FEW_MOVES,
  STANDS_OUT,
  blundersPer100,
  buckets,
  formatCount,
  numOr,
  total,
} from '../kit/analytics'

/** A row before it is drawn: its bucket, its name, and what the name covers, on hover. */
interface RowName {
  key: string
  label: string
  sub?: string
}

interface Named {
  key: string
  label: MessageDescriptor
  sub?: MessageDescriptor
}

export interface RateCardProps {
  query: StatsQuery
  /** The window before, while the page is comparing. */
  before?: Comparison
}

function RateCard({
  title,
  query,
  before,
  names,
  emptyMessage,
}: RateCardProps & {
  title: string
  /** The rows in the order they are read, by bucket key. */
  names: RowName[]
  emptyMessage?: string
}) {
  const { t } = useLingui()
  const found = buckets(query.data)
  const average = blundersPer100(total(query.data)) ?? 0

  const rows = names.flatMap(({ key, label, sub }) => {
    const bucket = found.find((entry) => entry.key === key)
    const rate = blundersPer100(bucket)
    if (rate === null) return []
    const was = buckets(before?.data).find((entry) => entry.key === key)
    return [
      {
        key,
        label,
        sub,
        rate,
        moves: numOr(bucket, 'moves'),
        blunders: numOr(bucket, 'blunder'),
        previous: blundersPer100(was),
        // A movement between two windows is only as good as the thinner of them.
        faintBefore: numOr(was, 'moves') < FEW_MOVES,
      },
    ]
  })
  const solid = rows.filter((row) => row.moves >= FEW_MOVES)
  const highest = Math.max(0, ...solid.map((row) => row.rate))
  // Room past the average even when no row reaches it, so its mark never sits on the edge.
  const scale = Math.max(average * 1.4, highest) || 1
  const worst =
    rows.length > 1 && highest > average * STANDS_OUT
      ? solid.find((row) => row.rate === highest)?.key
      : undefined

  const drawn: BarRow[] = rows.map((row) => {
    const faint = row.moves < FEW_MOVES
    const delta = row.previous === null ? null : row.rate - row.previous
    // Named locals: the identifier is what a translator sees as the placeholder.
    const blunders = formatCount(row.blunders)
    const moves = formatCount(row.moves)
    const usual = average.toFixed(1)
    const previous = row.previous?.toFixed(1)
    return {
      key: row.key,
      label: row.label,
      value: row.rate.toFixed(1),
      width: (row.rate / scale) * 100,
      worst: row.key === worst,
      faint,
      end: before ? (
        before.isPending ? (
          '…'
        ) : (
          <Movement value={delta} lowerIsBetter={faint || row.faintBefore ? undefined : true} />
        )
      ) : (
        blunders
      ),
      title: [
        ...(row.sub === undefined ? [] : [row.sub]),
        t`Blunders: ${blunders} in ${moves} moves · your average: ${usual} per 100`,
        ...(previous === undefined ? [] : [t`window before: ${previous}`]),
        ...(faint ? [t`too few moves to say much`] : []),
      ].join(' · '),
    }
  })

  return (
    <StatCard title={title} aside={<Trans>per 100 moves</Trans>}>
      <Async
        query={query}
        loading={<LoadingRows rows={names.length || 4} />}
        empty={drawn.length === 0}
        emptyMessage={emptyMessage ?? <Trans>No analysed moves in this window.</Trans>}
      >
        <BarRows rows={drawn} mark={(average / scale) * 100} />
      </Async>
    </StatCard>
  )
}

/** The backend's `phase_of`: ply < 24 is the opening, and thin material is an endgame. */
const PHASES: Named[] = [
  { key: 'opening', label: msg`Opening`, sub: msg`moves 1–12` },
  { key: 'middlegame', label: msg`Middlegame`, sub: msg`moves 13+` },
  { key: 'endgame', label: msg`Endgame`, sub: msg`thin material` },
]

/** The backend's `PIECES`, in the order a chess player expects to read them. */
const PIECES: Named[] = [
  { key: 'pawn', label: msg`Pawn` },
  { key: 'knight', label: msg`Knight` },
  { key: 'bishop', label: msg`Bishop` },
  { key: 'rook', label: msg`Rook` },
  { key: 'queen', label: msg`Queen` },
  { key: 'king', label: msg`King` },
]

const named = (table: Named[], i18n: I18n): RowName[] =>
  table.map(({ key, label, sub }) => ({
    key,
    label: i18n._(label),
    ...(sub ? { sub: i18n._(sub) } : {}),
  }))

export function PhaseCard(props: RateCardProps) {
  const { i18n, t } = useLingui()
  return <RateCard {...props} title={t`By phase`} names={named(PHASES, i18n)} />
}

export function PieceCard(props: RateCardProps) {
  const { i18n, t } = useLingui()
  return <RateCard {...props} title={t`By piece moved`} names={named(PIECES, i18n)} />
}

/**
 * `<10s` / `<30s` / `<60s` / `>=60s`, as `stats._clock_bucket` spells its bands, tightest
 * first. Each is written with both its ends: "under 30s" beside "under 10s" read as if it
 * held those moves too. Moves with no clock time are in no band, so they are not a row.
 */
function clockBands(keys: string[], thresholds: unknown, i18n: I18n) {
  const ends = Array.isArray(thresholds)
    ? thresholds.filter((each): each is number => typeof each === 'number')
    : []
  return keys.flatMap((key) => {
    if (key.startsWith('>=')) return [{ key, label: `${key.slice(2)}+` }]
    if (!key.startsWith('<')) return []
    const seconds = key.slice(1)
    const floor = ends.filter((end) => end < Number.parseFloat(seconds)).at(-1)
    return [{ key, label: floor === undefined ? i18n._(msg`under ${seconds}`) : `${floor}–${seconds}` }]
  })
}

export function ClockCard(props: RateCardProps) {
  const { i18n, t } = useLingui()
  const { data } = props.query
  return (
    <RateCard
      {...props}
      title={t`By clock left`}
      names={clockBands(
        buckets(data).map((bucket) => bucket.key),
        data?.thresholds,
        i18n,
      )}
      emptyMessage={
        numOr(total(data), 'moves') > 0 ? t`These games carry no clock times.` : undefined
      }
    />
  )
}
