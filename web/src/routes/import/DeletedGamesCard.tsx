/**
 * The deletion record: the games an import will not store again, and the way to take that
 * back.
 *
 * Deleting a game deletes the only record of it, and the importer deduplicates by looking
 * in the games table — so without these rows a sync from the beginning, or a PGN with the
 * game in it, would bring it back as something new. Which makes this screen the other half
 * of the delete: without somewhere to see and undo it, "deleted" would be a decision nobody
 * could revisit.
 *
 * Allowing a game again brings nothing back by itself, and usually the next sync does not
 * either: it starts where the last one stopped. So the button does not say Restore, the text
 * names the step that does fetch the game, and after a press the card stays, even with its
 * last row gone, to say it once more with the way to Import beside it. "Forget", the word
 * the API uses for this, is what deletes a note or a saved filter for good elsewhere.
 *
 * Collapsed by default and absent entirely on a library that has deleted nothing: this is a
 * record to consult, not a thing to read every time the page opens. Its commands are
 * secondary faces and none is filled: nothing here is the one thing the page is for.
 */
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { ChevronDown, ChevronRight, Loader2, Undo2 } from 'lucide-react'
import { useState } from 'react'

import { SourceBadge } from '@/components/badges/SourceBadge'
import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { useDeletedGames, useForgetDeletions } from '@/lib/api/queries'
import type { DeletedGame } from '@/lib/api/types'
import { useDateFormat, writeDate } from '@/lib/i18n/dateFormat'
import { cn } from '@/lib/utils'

import { stamp } from './format'

/** How many rows the card lists before it defers to "and N more". */
const SHOWN = 25

export function DeletedGamesCard() {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  // How many games were let back in since the page was opened, over every press.
  const [allowed, setAllowed] = useState(0)
  const deleted = useDeletedGames({ limit: SHOWN })
  const allow = useForgetDeletions({
    onSuccess: ({ forgotten }) => setAllowed((before) => before + forgotten),
  })
  const total = deleted.data?.total ?? 0
  const rows = deleted.data?.games ?? []
  const pending = allow.isPending ? allow.variables : undefined
  const rest = total - rows.length

  // Nothing deleted, nothing to explain. The card appears with the first deletion.
  if (total === 0 && allowed === 0) return null

  return (
    <section className="flex flex-col rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
        <Undo2 className="size-4 text-faint" aria-hidden />
        <div className="min-w-56 flex-1">
          <h2 className="text-data font-semibold text-ink">
            <Trans>Deleted games</Trans>
          </h2>
          {/* One message per number rather than singular/plural switches inside one sentence:
              "it" and "them" agree with the count in ways no other language agrees in the
              same places. */}
          {total > 0 ? (
            <p className="mt-1 text-label leading-[1.5] text-dim">
              <Plural
                value={total}
                one="Syncs and imports skip this game. To get it back, press “Allow again”, then sync “From the beginning” or import its PGN. Its old analysis, symbols and pinned lines are gone."
                other="Syncs and imports skip these # games. To get one back, press “Allow again”, then sync “From the beginning” or import its PGN. Its old analysis, symbols and pinned lines are gone."
              />
            </p>
          ) : null}
          {allowed > 0 ? (
            <p role="status" className="mt-1 text-label leading-[1.5] text-soft">
              <Plural
                value={allowed}
                one="# game allowed again. Sync “From the beginning” or import its PGN to get it back."
                other="# games allowed again. Sync “From the beginning” or import their PGN to get them back."
              />{' '}
              <TextLink to="/library/import">
                <Trans>Open Import</Trans>
              </TextLink>
            </p>
          ) : null}
          {allow.isError ? (
            <p role="alert" className="mt-1 text-label text-blunder">
              {allow.error.message}
            </p>
          ) : null}
        </div>
        {total > 0 ? (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-expanded={open}
              onClick={() => setOpen((current) => !current)}
            >
              {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
              {open ? t`Hide list` : t`Show list`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={allow.isPending}
              title={allow.isPending ? t`Allowing` : undefined}
              onClick={() => allow.mutate(undefined)}
            >
              {allow.isPending && pending === undefined ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : null}
              <Trans>Allow all</Trans>
            </Button>
          </>
        ) : null}
      </div>

      {open && total > 0 ? (
        <ul className="flex flex-col border-t border-hairline">
          {deleted.isPending ? (
            <li className="px-4 py-3 text-label text-dim">
              <Trans>Reading the record…</Trans>
            </li>
          ) : null}
          {rows.map((row) => (
            <Row
              key={row.id}
              row={row}
              busy={allow.isPending && pending?.includes(row.id) === true}
              onAllow={() => allow.mutate([row.id])}
            />
          ))}
          {rest > 0 ? (
            <li className="px-4 py-2 text-label text-dim">
              <Plural
                value={rest}
                one="and # more — “Allow all” covers it too."
                other="and # more — “Allow all” covers every one of them."
              />
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  )
}

/**
 * One record. The source and its ID are what an import is matched on, so they are what the
 * row leads with; the players and the date are how a person recognises which game it was —
 * a game with no source ID (a PGN, an OTB game) has nothing else to go by.
 *
 * The day it was deleted has no time, and the first two columns are only as wide as they
 * need to be: that is what leaves the button room on the row, in German too.
 */
function Row({
  row,
  busy,
  onAllow,
}: {
  row: DeletedGame
  busy: boolean
  onAllow: () => void
}) {
  const { t } = useLingui()
  const dateFormat = useDateFormat()
  const white = row.white_name
  const black = row.black_name
  const when = writeDate(new Date(row.deleted_at), dateFormat)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-hairline px-4 py-2 last:border-b-0">
      <SourceBadge source={row.source} variant="plain" className="w-[4.75rem] flex-none" />
      <span
        className={cn(
          'w-[6.5rem] flex-none truncate font-mono text-label',
          row.source_id ? 'text-soft' : 'text-faint',
        )}
        title={row.source_id ?? row.dedup_hash}
      >
        {row.source_id ?? `${row.dedup_hash.slice(0, 12)}…`}
      </span>
      <span
        className="min-w-28 flex-1 truncate text-data text-body"
        title={t`${white} vs ${black}`}
      >
        <Trans>
          {white} vs {black}
        </Trans>
      </span>
      <span className="font-mono text-label text-dim tabular">
        {row.played_at ? stamp(row.played_at, dateFormat) : '—'}
      </span>
      <span className="font-mono text-meta text-faint tabular">
        <Trans>deleted {when}</Trans>
      </span>
      {/* A secondary face, not a ghost: a ghost is for icon actions, and a ghost *word* read
          as a label beside the date. */}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={busy}
        title={busy ? t`Allowing` : undefined}
        onClick={onAllow}
        aria-label={t`Allow again: ${white} vs ${black}`}
      >
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
        <Trans>Allow again</Trans>
      </Button>
    </li>
  )
}
