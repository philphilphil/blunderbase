/**
 * Design 2b's 46px footer, which now carries the paging as well as the selection.
 *
 * Both halves are here for the same reason: this strip is pinned, and everything it holds
 * is one click away wherever the reader has got to. That is what the table gained by
 * trading infinite scroll for pages — under a list that grew as you scrolled, the controls
 * at the end of it were somewhere you had to travel to.
 *
 * The design's "Add to study" and "Export PGN" still have no route behind them. What is
 * here is what is real: queue the analysis pass over the selection, and delete it. There is
 * no deeper pass to queue over a selection: asking for more is a choice about one game, made
 * in its Analyse dialog while looking at it.
 *
 * The selection half follows the control grammar (docs/design/README.md, "Controls"): the
 * count is data ("2 selected" in ink, not accent, which is for links), then Clear selection
 * as a tool button with its ×, a rule, and the commands in the order a selection is made
 * for them. "Add to ⌄" opens a menu, so it ends in the menu chevron; "Queue analysis" is the
 * region's one filled primary, last of the everyday commands; Delete… stands apart after a
 * gap as the red-outlined command, never the filled red: a filled red button on a strip
 * that appears every time a row is ticked is a warning about the page, not about the
 * action. The filled one is in the confirmation, which is also why its label ends in "…".
 * `size="sm"` is 28px inside the 46px line, which leaves the strip its breathing room.
 *
 * Below `md` it is one line with nothing ticked, the range and the pager: the hint and Rows
 * had made it three, a fifth of a phone (owner, 2027-01-02), and the page there is one length
 * that scrolls (`PHONE_ROWS`). With rows ticked the commands take the paging's place and wrap
 * with their words, since "Queue analysis" is what the button does. From `md` it is one line that
 * must not break, so with rows ticked it gives things up as it narrows (`FITS`).
 *
 * "Add to" comes first among the actions because it is the one a selection is most often
 * made for, and it opens the shared collection checklist (`CollectionChecklist`) above
 * itself — the footer is pinned to the bottom, so a panel below it would open off screen.
 * With the Collection filter set the footer also offers "Remove from collection": the
 * checklist can do the same, but in a list narrowed to one collection taking games out is
 * the everyday act and deserves a button.
 *
 * "Show the engine" is the game page's button of that name over a selection, for games an
 * import held the engine back on. It is there only while a selected game is held back —
 * the same rule as on the game — and stands before Queue analysis, which stays the last of
 * the everyday commands.
 *
 * The paging half is the app's pickers and pager: Rows is a `PickerSelect` ("Rows: Fit
 * (13)", a value from a list, ⇅), and ‹ › are the `Pager`'s faces around a flat readout.
 */
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronDown, Eye, FolderMinus, Play, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { CollectionChecklist, type ChecklistGame } from '@/components/collections/CollectionChecklist'
import { Button } from '@/components/ui/button'
import { PickerSelect } from '@/components/ui/native-select'
import { Pager } from '@/components/ui/pager'
import { formatCount } from '@/lib/i18n/number'
import { cn } from '@/lib/utils'

import { pageRange, PAGE_SIZE_OPTIONS, type PageSizeChoice } from '../paging'

/**
 * What leaves the one line, and at which width of the footer, while rows are ticked.
 *
 * The order is by what is missed least: the range text, the words of the buttons whose icon
 * says it (×, then Remove and Show the engine), Rows, and then the pager. A selection counts
 * only on the page it was made on (`GamesPage`), so turning the page is the last thing wanted
 * while one is up, and all of it is back when it is cleared. The commands a selection is made
 * for keep their words longest, the primary to the end.
 *
 * One set for each number of buttons that are there only for some selections (Remove, Show
 * the engine). The widths are the German row's, which is the longer, with room for a
 * three-digit count and page number.
 */
const FITS = [
  {
    range: 'md:@max-[72rem]:hidden',
    clear: 'md:@max-[62rem]:icon-only',
    extras: '',
    rows: 'md:@max-[55rem]:hidden',
    pager: 'md:@max-[46rem]:hidden',
    delete: 'md:@max-[36rem]:icon-only',
    queue: 'md:@max-[31rem]:icon-only',
  },
  {
    range: 'md:@max-[85rem]:hidden',
    clear: 'md:@max-[75rem]:icon-only',
    extras: 'md:@max-[68rem]:icon-only',
    rows: 'md:@max-[57rem]:hidden',
    pager: 'md:@max-[48rem]:hidden',
    delete: 'md:@max-[37rem]:icon-only',
    queue: 'md:@max-[34rem]:icon-only',
  },
  {
    range: 'md:@max-[93rem]:hidden',
    clear: 'md:@max-[84rem]:icon-only',
    extras: 'md:@max-[76rem]:icon-only',
    rows: 'md:@max-[60rem]:hidden',
    pager: 'md:@max-[51rem]:hidden',
    delete: 'md:@max-[41rem]:icon-only',
    queue: 'md:@max-[36rem]:icon-only',
  },
] as const
/** With nothing ticked only the hint truncates, and the range text leaves to give it room. */
const NOTHING_TICKED = { range: 'md:@max-[64rem]:hidden', rows: '', pager: '' }

export interface TableFooterProps {
  selectedCount: number
  /**
   * The selected rows with the collections each is in, for Add to…'s ticks. The same rows
   * `selectedCount` counts.
   */
  selectedGames?: readonly ChecklistGame[]
  /** "+ New collection from these N…" — the page opens `CollectionDialog` with them. */
  onNewCollection?: () => void
  /** The Collection filter is set: offer to take the selection out of that collection. */
  inCollection?: boolean
  removing?: boolean
  onRemoveFromCollection?: () => void
  /** How many selected games have the engine held back; "Show the engine" shows above 0. */
  heldBackCount?: number
  revealing?: boolean
  onShowEngine?: () => void
  /** Rows on this page. */
  loadedCount: number
  total: number
  queueing: boolean
  deleting: boolean
  onQueue: () => void
  onDelete: () => void
  onClearSelection: () => void
  /** Set after a queue or a delete so the footer can say what happened. */
  message: string | null
  /** 1-based. */
  page: number
  pageCount: number
  onPageChange: (page: number) => void
  pageSize: PageSizeChoice
  onPageSizeChange: (size: PageSizeChoice) => void
  /** The page size as a row count — what was asked for, which the last page falls short of. */
  rowsPerPage: number
  /** What "Fit" currently resolves to, so the option can say it. */
  fitRows: number
}

export function TableFooter({
  selectedCount,
  selectedGames = [],
  onNewCollection,
  inCollection = false,
  removing = false,
  onRemoveFromCollection,
  heldBackCount = 0,
  revealing = false,
  onShowEngine,
  loadedCount,
  total,
  queueing,
  deleting,
  onQueue,
  onDelete,
  onClearSelection,
  message,
  page,
  pageCount,
  onPageChange,
  pageSize,
  onPageSizeChange,
  rowsPerPage,
  fitRows,
}: TableFooterProps) {
  const { t } = useLingui()
  const { first, last } = pageRange(page, rowsPerPage, loadedCount, total)
  // Named, because every one of these is what a translator sees as the placeholder.
  const selected = formatCount(selectedCount)
  const firstRow = formatCount(first)
  const lastRow = formatCount(last)
  const games = formatCount(total)
  const removable = inCollection && onRemoveFromCollection !== undefined
  const revealable = heldBackCount > 0 && onShowEngine !== undefined
  const fits = FITS[(Number(removable) + Number(revealable)) as 0 | 1 | 2]
  const paging = selectedCount > 0 ? fits : NOTHING_TICKED

  return (
    <div data-shot="table-footer" className="@container relative flex h-[2.875rem] flex-none items-center gap-3 border-t border-hairline bg-panel px-5 max-md:h-auto max-md:flex-wrap max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-3 max-md:py-2.5">
      {selectedCount > 0 ? (
        <>
          <span className="flex-none text-data font-medium tabular text-ink">
            <Trans>{selected} selected</Trans>
          </span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onClearSelection}
            title={t`Clear selection`}
            className={cn('max-md:icon-only', fits.clear)}
          >
            <X aria-hidden />
            <span>
              <Trans>Clear selection</Trans>
            </span>
          </Button>
          <span aria-hidden className="h-4 w-px flex-none bg-hairline max-md:hidden" />
          <AddTo games={selectedGames} onNew={onNewCollection} />
          {removable ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={removing}
              onClick={onRemoveFromCollection}
              title={t`Remove from collection`}
              className={fits.extras}
            >
              <FolderMinus aria-hidden />
              <span>
                <Trans>Remove from collection</Trans>
              </span>
            </Button>
          ) : null}
          {revealable ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={revealing}
              onClick={onShowEngine}
              title={plural(heldBackCount, {
                one: 'The engine was held back on # selected game when it was imported. Show its evaluations, badges and lines now.',
                other: 'The engine was held back on # selected games when they were imported. Show their evaluations, badges and lines now.',
              })}
              className={fits.extras}
            >
              <Eye aria-hidden />
              <span>
                <Trans comment="Selection footer button that reveals the engine on games imported with it hidden">
                  Show the engine
                </Trans>
              </span>
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={queueing}
            onClick={onQueue}
            title={t`Queue analysis`}
            className={fits.queue}
          >
            <Play aria-hidden />
            <span>
              <Trans>Queue analysis</Trans>
            </span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive-outline"
            disabled={deleting}
            onClick={onDelete}
            title={t({ message: 'Delete…', context: 'button' })}
            className={cn('ml-2 max-md:ml-0', fits.delete)}
          >
            <Trash2 aria-hidden />
            <span>
              <Trans context="button">Delete…</Trans>
            </span>
          </Button>
        </>
      ) : (
        <span className="min-w-0 truncate text-label text-dim max-md:hidden">
          {inCollection ? (
            <Trans>
              Select rows to remove them from this collection, queue analysis, or delete them.
            </Trans>
          ) : (
            <Trans>
              Select rows to queue analysis over them, add them to a collection, or delete them.
            </Trans>
          )}
        </span>
      )}

      {/* The one thing on the row that may truncate: it repeats what the rows already show. */}
      {message ? (
        <span title={message} className="min-w-0 truncate font-mono text-label text-good">
          {message}
        </span>
      ) : null}

      {/* The spacer pushes the paging right on one line; on a wrapped one it would only
          strand it on a line of its own. */}
      <div className="flex-1 max-md:hidden" />

      {/*
        One line at a fixed height on a desktop, because the table under "Fit" measures its
        room against it and a footer that wrapped when rows were selected would page the
        selection away. So where the games area is narrow — a laptop with the rail open, or
        German labels — things leave it instead (`FITS`).
      */}
      <PickerSelect
        label={t`Rows`}
        title={t`Rows per page`}
        value={String(pageSize)}
        options={PAGE_SIZE_OPTIONS.map((option) => ({
          value: String(option),
          label: option === 'fit' ? t`Fit (${fitRows})` : String(option),
        }))}
        onChange={(value) => onPageSizeChange(value === 'fit' ? 'fit' : Number(value))}
        className={cn('flex-none max-md:hidden', paging.rows)}
      />

      <Pager
        label={t`Pages`}
        page={page}
        pages={pageCount}
        onPrev={() => onPageChange(page - 1)}
        onNext={() => onPageChange(page + 1)}
        className={cn('flex-none max-md:ml-auto', selectedCount > 0 && 'max-md:hidden', paging.pager)}
      />

      <span
        className={cn(
          'flex-none font-mono text-label tabular text-dim max-md:order-first',
          selectedCount > 0 && 'max-md:hidden',
          paging.range,
        )}
      >
        <Trans>
          {firstRow}–{lastRow} of {games}
        </Trans>
      </span>
    </div>
  )
}

/**
 * "Add to ⌄" and the checklist it opens. The checklist does the writing and keeps its own
 * ticks honest (`CollectionChecklist`); this is only the button and the panel around it,
 * which closes on Escape, on a click outside and when "+ New collection…" hands over to the
 * dialog.
 *
 * The trigger is drawn as an `ActionMenu`'s (a face ending in ⌄, sunk to `raised` while
 * open, never blue), but the panel is a checklist rather than a list of commands: a tick
 * says where the games stand as well as changing it, which a menu item cannot.
 *
 * Below `md` the panel hangs on the footer rather than on the button (`FilterPopover` does the
 * same): the button stands mid-row there, and a panel opening at it would run off the screen.
 */
function AddTo({ games, onNew }: { games: readonly ChecklistGame[]; onNew?: () => void }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (host.current && !host.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={host} className="relative flex-none max-md:static">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="aria-expanded:bg-raised aria-expanded:shadow-none aria-expanded:hover:bg-raised"
      >
        <Trans>Add to</Trans>
        <ChevronDown aria-hidden className="-mr-0.5 size-3 text-dim" />
      </Button>
      {open ? (
        <div
          role="dialog"
          aria-label={t`Add to a collection`}
          className="bb-pop-in absolute bottom-[calc(100%+0.375rem)] left-0 z-30 max-md:left-3 max-md:max-w-[calc(100%-1.5rem)] rounded-lg border border-edge bg-elevated p-1 shadow-[0_1.125rem_2.5rem_-1.125rem_var(--bb-shadow)]"
        >
          <CollectionChecklist
            games={games}
            onNew={
              onNew
                ? () => {
                    setOpen(false)
                    onNew()
                  }
                : undefined
            }
          />
        </div>
      ) : null}
    </div>
  )
}
