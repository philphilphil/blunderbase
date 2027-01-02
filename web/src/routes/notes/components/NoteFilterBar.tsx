/**
 * The chips over the notes list, in the library's own idiom — the same popover, the same
 * chip states (`routes/games/components/FilterPopover`), so the two screens filter the
 * same way rather than each inventing a control.
 *
 * The free-text box sits outside the pickers because it is what the screen is usually used
 * with: a note is prose, and prose is searched, not faceted. It is the page's own search
 * field (a sunk field with a leading magnifier and the scoped "Filter notes…"), so it never
 * reads as the rail's "Search everything", and it ends the row, as Games' does: view |
 * filters … text. On a phone, as there, the view and the pickers are one row that scrolls
 * sideways (`FilterStrip`), and the box has the line under it.
 */
import type { I18n, MessageDescriptor } from '@lingui/core'
import { Trans, useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'

import { FilterStrip } from '@/components/filters/FilterStrip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useNoteSymbols, useNoteTags } from '@/lib/api/queries'
import { NOTE_SCOPES, NOTE_SOURCES } from '@/lib/api/types'
import { symbolMeaning } from '@/lib/chess/noteSymbols'
import { presetOf, presetStart } from '@/lib/days'
import { DATE_PANEL_WIDTH, DateRangePanel } from '@/routes/games/components/DateRangePanel'
import { DebouncedInput } from '@/routes/games/components/FilterBar'
import {
  FilterPopover,
  OptionRow,
  PopoverLabel,
} from '@/routes/games/components/FilterPopover'

import {
  clearGroup,
  filterCount,
  GROUP_LABELS,
  groupSummary,
  NOTE_FILTER_GROUPS,
  OUTCOME_LABELS,
  OUTCOMES,
  prune,
  SCOPE_LABELS,
  SOURCE_LABELS,
  toggleSymbolFilter,
  toggleTag,
  type NoteFilterGroup,
  type NoteFilters,
} from '../filters'

export interface NoteFilterBarProps {
  filters: NoteFilters
  onChange: (next: NoteFilters) => void
  /** The page's view selector, which leads the row as Mine / Others / All leads Games'. */
  leading: ReactNode
}

export function NoteFilterBar({ filters, onChange, leading }: NoteFilterBarProps) {
  const { t, i18n } = useLingui()
  const active = filterCount(filters)
  // No signs anywhere is nothing to narrow by; one filtered by keeps its chip to be undone.
  const symbols = useNoteSymbols()
  const signed = Boolean(symbols.data?.used.length || filters.symbols?.length)
  const groups = NOTE_FILTER_GROUPS.filter((group) => group !== 'symbols' || signed)
  const patch = (next: Partial<NoteFilters>) => onChange(prune({ ...filters, ...next }))

  return (
    // `max-md:relative` anchors the pickers' panels to the bar instead of to the picker they
    // hang off, which is the only way a 250px panel stays on a 375px screen; see
    // `FilterPopover`.
    <div
      data-tour="notes"
      className="flex flex-wrap items-center gap-[0.4375rem] [--strip-gutter:1rem] max-md:relative"
    >
      <FilterStrip>
        {leading}
        <span aria-hidden className="mx-0.5 h-4 w-px flex-none bg-hairline" />
        {groups.map((group) => (
          <FilterPopover
            key={group}
            label={i18n._(GROUP_LABELS[group])}
            value={groupSummary(group, filters)}
            onClear={() => onChange(clearGroup(filters, group))}
            width={group === 'date' ? DATE_PANEL_WIDTH : '14.5rem'}
          >
            {(close) => (
              <GroupPanel
                group={group}
                filters={filters}
                patch={patch}
                onChange={onChange}
                close={close}
              />
            )}
          </FilterPopover>
        ))}
      </FilterStrip>

      {active > 0 ? (
        <Button type="button" size="sm" variant="secondary" onClick={() => onChange({})}>
          <X aria-hidden />
          <Trans>Clear {active}</Trans>
        </Button>
      ) : null}
      {/* It gives up width (down to 8rem) before it gives up the line, so the row stays one
          line at 1440. */}
      <DebouncedInput
        aria-label={t`Filter notes`}
        placeholder={t`Filter notes…`}
        value={filters.text ?? ''}
        onCommit={(value) => patch({ text: value || undefined })}
        wrapperClassName="ml-auto max-w-[11rem] min-w-[8rem] flex-1 basis-[8rem] max-md:max-w-none"
      />
    </div>
  )
}

function GroupPanel({
  group,
  filters,
  patch,
  onChange,
  close,
}: {
  group: NoteFilterGroup
  filters: NoteFilters
  patch: (next: Partial<NoteFilters>) => void
  onChange: (next: NoteFilters) => void
  /** Closes the popover, for the panels whose gestures finish the choice (the date's). */
  close: () => void
}) {
  const { t, i18n } = useLingui()
  switch (group) {
    case 'tags':
      return <TagPanel filters={filters} onChange={onChange} />

    case 'symbols':
      return <SymbolPanel filters={filters} onChange={onChange} />

    case 'scope':
      return (
        <>
          <PopoverLabel>
            <Trans>The note is about</Trans>
          </PopoverLabel>
          <OptionRow
            options={NOTE_SCOPES}
            value={filters.scope}
            onChange={(scope) => patch({ scope })}
            labels={resolve(i18n, SCOPE_LABELS)}
          />
          <span className="text-label leading-snug text-dim">
            <Trans>
              A variation note is pinned to a line off a game; a loose note is pinned to
              nothing at all.
            </Trans>
          </span>
        </>
      )

    case 'opponent':
      return (
        <>
          <PopoverLabel>
            <Trans>Written on a game against</Trans>
          </PopoverLabel>
          <DebouncedInput
            aria-label={t`Opponent`}
            placeholder={t`Part of a name`}
            value={filters.opponent ?? ''}
            onCommit={(value) => patch({ opponent: value || undefined })}
          />
          <span className="text-label leading-snug text-dim">
            <Trans>
              Only notes written on a game, and a model game matches either player.
            </Trans>
          </span>
        </>
      )

    case 'outcome':
      return (
        <>
          <PopoverLabel>
            <Trans>How the game went</Trans>
          </PopoverLabel>
          <OptionRow
            options={OUTCOMES}
            value={filters.outcome}
            onChange={(outcome) => patch({ outcome })}
            labels={resolve(i18n, OUTCOME_LABELS)}
          />
        </>
      )

    case 'source':
      return (
        <>
          <PopoverLabel>
            <Trans>Who wrote it</Trans>
          </PopoverLabel>
          <OptionRow
            options={NOTE_SOURCES}
            value={filters.source}
            onChange={(source) => patch({ source })}
            labels={resolve(i18n, SOURCE_LABELS)}
          />
          <span className="text-label leading-snug text-dim">
            <Trans>
              In the app by you, by your assistant over MCP, or grabbed off the Board.
            </Trans>
          </span>
        </>
      )

    case 'game':
      return (
        <>
          <PopoverLabel>
            <Trans>Game id</Trans>
          </PopoverLabel>
          <Input
            type="number"
            min={1}
            aria-label={t`Game id`}
            placeholder={t`e.g. 412`}
            value={filters.game_id ?? ''}
            onChange={(event) => {
              const parsed = Number(event.target.value)
              patch({ game_id: Number.isInteger(parsed) && parsed > 0 ? parsed : undefined })
            }}
            inputSize="sm"
            className="font-mono"
          />
          <span className="text-label leading-snug text-dim">
            <Trans>
              Usually arrived at by following a note into its game and back — the id is the
              one in the game's address.
            </Trans>
          </span>
        </>
      )

    case 'date':
      return (
        <DateRangePanel
          heading={<Trans>Written between</Trans>}
          from={filters.since}
          to={filters.until}
          preset={presetOf(filters.since, filters.until)}
          onRange={(since, until) => patch({ since, until })}
          onPreset={(preset) => patch({ since: presetStart(preset), until: undefined })}
          onClear={() => patch({ since: undefined, until: undefined })}
          close={close}
          fromLabel={t`Written from`}
          toLabel={t`Written until`}
        />
      )
  }
}

/**
 * A table of descriptors as the strings `OptionRow` draws — the row takes labels, it does
 * not know about catalogs.
 */
function resolve<T extends string>(
  i18n: I18n,
  labels: Record<T, MessageDescriptor>,
): Record<T, string> {
  const out = {} as Record<T, string>
  for (const key of Object.keys(labels) as T[]) out[key] = i18n._(labels[key])
  return out
}

/**
 * Every sign in use, with what it means and its count, as the tags' checklist. A sign the
 * address asks for that no note carries is listed too, or it could not be switched off.
 */
function SymbolPanel({
  filters,
  onChange,
}: {
  filters: NoteFilters
  onChange: (next: NoteFilters) => void
}) {
  const symbols = useNoteSymbols()
  const chosen = filters.symbols ?? []
  const used = symbols.data?.used ?? []
  const rows = [
    ...used,
    ...chosen
      .filter((sign) => !used.some((row) => row.symbol === sign))
      .map((sign) => ({ symbol: sign, notes: 0 })),
  ]

  return (
    <>
      <PopoverLabel>
        <Trans>Carrying every symbol</Trans>
      </PopoverLabel>
      <div className="flex max-h-[13rem] flex-col gap-0.5 overflow-y-auto">
        {rows.map((row) => (
          <Button
            key={row.symbol}
            variant="ghost"
            size="sm"
            aria-pressed={chosen.includes(row.symbol)}
            onClick={() => onChange(toggleSymbolFilter(filters, row.symbol))}
            className="justify-start gap-2 px-1.5 font-normal"
          >
            <span className="min-w-[2.5ch] flex-none text-left font-mono font-semibold text-accent-teal">
              {row.symbol}
            </span>
            <span className="flex-1 truncate text-left">
              {symbolMeaning(row.symbol, symbols.data?.own)}
            </span>
            <span className="font-mono text-meta tabular text-dim-2">{row.notes}</span>
          </Button>
        ))}
      </div>
    </>
  )
}

/** Every tag in use, with its count, as a checklist. */
function TagPanel({
  filters,
  onChange,
}: {
  filters: NoteFilters
  onChange: (next: NoteFilters) => void
}) {
  const { t } = useLingui()
  const tags = useNoteTags()
  const chosen = filters.tags ?? []
  const rows = tags.data ?? []

  return (
    <>
      <PopoverLabel>
        <Trans>Carrying every tag</Trans>
      </PopoverLabel>
      {rows.length === 0 ? (
        <span className="text-label text-dim">
          {tags.isPending ? t`Reading the tags…` : t`Nothing is tagged yet.`}
        </span>
      ) : (
        <div className="flex max-h-[13rem] flex-col gap-0.5 overflow-y-auto">
          {rows.map((row) => {
            const on = chosen.includes(row.tag)
            return (
              <Button
                key={row.tag}
                variant="ghost"
                size="sm"
                aria-pressed={on}
                onClick={() => onChange(toggleTag(filters, row.tag))}
                className="justify-start gap-2 px-1.5 font-normal"
              >
                <span className="flex-1 truncate text-left">{row.tag}</span>
                <span className="font-mono text-meta tabular text-dim-2">{row.notes}</span>
              </Button>
            )
          })}
        </div>
      )}
    </>
  )
}
