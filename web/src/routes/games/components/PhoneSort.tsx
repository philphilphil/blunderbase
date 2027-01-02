/**
 * The order of the games list on a phone, at the end of the filter row: which column, and a
 * button that turns it round.
 *
 * From `md` up the table's heads do both. A phone has cards and no columns, and the heads had
 * become a strip of eight small chips over them, two lines high, which is a game less to see
 * (owner, 2027-01-02). The choices are still the columns the card shows, so nobody sorts by
 * something they cannot read.
 */
import { useLingui } from '@lingui/react/macro'
import { ArrowDown, ArrowUp } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { PickerSelect } from '@/components/ui/native-select'
import { useIsMobile } from '@/lib/ui/media'

import { DEFAULT_SORT, nextSort, type Sort, type SortKey } from '../sorting'
import type { LaidColumn } from './columns'

export function PhoneSort({
  columns,
  sort,
  onChange,
}: {
  columns: readonly LaidColumn[]
  sort: Sort
  onChange: (next: Sort) => void
}) {
  const { t, i18n } = useLingui()
  const phone = useIsMobile()
  if (!phone) return null
  const options = columns.flatMap((column) => {
    const label = column.name ?? column.label
    return column.wide && column.phone !== null && column.sort && label
      ? [{ value: column.sort, label: i18n._(label) }]
      : []
  })
  const Arrow = sort.direction === 'asc' ? ArrowUp : ArrowDown
  return (
    <span className="flex items-center gap-1">
      <PickerSelect<SortKey>
        label={t`Sort`}
        value={sort.key}
        set={sort.key !== DEFAULT_SORT.key}
        options={options}
        onChange={(key) => onChange(nextSort(sort, key))}
      />
      <Button
        type="button"
        variant="secondary"
        size="icon-sm"
        aria-label={t`Reverse the order`}
        title={t`Reverse the order`}
        onClick={() => onChange(nextSort(sort, sort.key))}
      >
        <Arrow aria-hidden />
      </Button>
    </span>
  )
}
