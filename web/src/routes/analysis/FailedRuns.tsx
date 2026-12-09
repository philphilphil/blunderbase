import type { I18n } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Loader2, RotateCcw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { ApiError } from '@/lib/api/client'
import { useFailedRuns, useRetryFailed } from '@/lib/api/queries'
import type { RunResponse } from '@/lib/api/types'
import { RUN_STYLES, runKind, runLabel, type RunKind } from '@/lib/chess/classification'
import { useDateFormat } from '@/lib/i18n/dateFormat'
import { cn } from '@/lib/utils'
import { formatCount } from '@/routes/games/format'
// The same absolute stamp the sync history uses, and for the same reason: a list of
// failures is read as a log, where "3 days ago" is worse than the day it happened.
import { stamp } from '@/routes/import/format'

/**
 * The failures, and the one press that picks them back up.
 *
 * A failed run had nowhere to be seen: the socket announces it once, the queue widget
 * shows it while it is recent, and after that a game with a failed pass looks exactly like
 * a game with no pass. This is the listing, newest first.
 *
 * Grouped by the message rather than listed run by run, because a few hundred failures are
 * almost never a few hundred problems — on the library this was built for, 372 of 382 share
 * one error string, which is one deployment mistake (an analysis role with no engine on the
 * day the import ran) repeated once per game. One row per message says that; 382 rows hide it.
 *
 * Retrying queues a *new* run per game with the failed run's own engine, limit, window and
 * priority; the failed row stays, because it is the record of what went wrong. The refusal
 * worth naming is a 409: the engine behind these failures still cannot run, so a retry
 * would only fail again — and the fix is a page away rather than in this listing.
 *
 * Retry is a secondary face: the page's library actions are peers, none filled. The run
 * chips are borderless tints (facts, not controls), and the game links are quiet links,
 * because a row of accent `#id`s outshouted the error they illustrate.
 */

/** How many of a group's games are named before the rest become a count. */
const NAMED_GAMES = 4

/** What ran, as the run chip words it, and whether somebody had asked for it. */
interface RunChip {
  label: string
  kind: RunKind
}

interface Group {
  message: string
  runs: RunResponse[]
  /**
   * The distinct kinds of run behind one message. One chip per shape rather than per run:
   * a message shared by 500k import passes and one run somebody asked for at d30 is two
   * facts, and both are worth seeing before pressing Retry.
   */
  chips: RunChip[]
}

/**
 * One row per distinct error message, in the order the messages were first seen.
 *
 * The engine's own text is passed through untranslated; only the stand-in for a run that
 * recorded nothing is ours to say, which is why the resolver comes in.
 */
function groupByError(runs: RunResponse[], i18n: I18n): Group[] {
  const groups = new Map<string, Group>()
  for (const run of runs) {
    const message = run.error?.trim() || i18n._(msg`no message was recorded`)
    const group = groups.get(message) ?? { message, runs: [], chips: [] }
    group.runs.push(run)
    const chip = { label: runLabel(run), kind: runKind(run) }
    if (!group.chips.some((each) => each.label === chip.label && each.kind === chip.kind)) {
      group.chips.push(chip)
    }
    groups.set(message, group)
  }
  return [...groups.values()]
}

/** The message for a refusal, with the 409 spelled out rather than passed through. */
function RetryError({ error }: { error: Error }) {
  const unavailable = error instanceof ApiError && error.status === 409

  return (
    <p role="alert" className="text-label leading-[1.5] text-blunder">
      {unavailable ? (
        <Trans>
          Nothing was queued: the engine these runs failed on still cannot take them, so a
          retry would fail the same way.{' '}
          <TextLink to="/settings/engines" placement="inline">
            Register or enable an engine
          </TextLink>{' '}
          for them first.
        </Trans>
      ) : (
        error.message
      )}
    </p>
  )
}

export function FailedRuns({ failed }: { failed: number }) {
  const { i18n, t } = useLingui()
  const dateFormat = useDateFormat()
  // Coverage has already counted them, so a library with no failures asks for no listing.
  const runs = useFailedRuns(undefined, { enabled: failed > 0 })
  const retry = useRetryFailed()
  const groups = groupByError(runs.data ?? [], i18n)
  const receipt = retry.data ?? null
  const listed = runs.data?.length ?? 0
  // Named locals: the identifier is what a translator sees as the placeholder.
  const shown = formatCount(listed)
  const failures = formatCount(failed)
  const queuedCount = formatCount(receipt?.queued ?? 0)
  const skippedCount = formatCount(receipt?.skipped ?? 0)

  return (
    <section
      aria-labelledby="failed-runs-title"
      className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-3.5"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 id="failed-runs-title" className="text-data font-semibold text-ink">
          <Trans>Failed runs</Trans>
        </h2>
        <span className="font-mono text-label tabular text-blunder">
          {formatCount(failed)}
        </span>
        <div className="flex-1" />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={retry.isPending || failed === 0}
          title={failed === 0 ? t`Nothing has failed` : undefined}
          onClick={() => retry.mutate(undefined)}
        >
          {retry.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <RotateCcw aria-hidden />
          )}
          <Trans>Retry them all</Trans>
        </Button>
      </header>

      {receipt ? (
        <p role="status" className="text-label leading-[1.5] text-dim">
          {receipt.queued === 0
            ? t`Nothing queued — all ${skippedCount} of them are over games that have since been analysed, or over a position rather than a game.`
            : t`Queued ${queuedCount} ${plural(receipt.queued, {
                one: 'game',
                other: 'games',
              })}; skipped ${skippedCount}.`}
        </p>
      ) : null}
      {retry.isError ? <RetryError error={retry.error} /> : null}

      {failed === 0 ? (
        <p className="text-label leading-[1.5] text-dim-2">
          <Trans>Nothing has failed. A run that does will be listed here until it is retried.</Trans>
        </p>
      ) : runs.isPending ? (
        <p className="text-label text-dim-2">
          <Trans>Reading the failures…</Trans>
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-px">
            {groups.map((group) => (
              <li
                key={group.message}
                className="flex flex-col gap-1 rounded-[0.3125rem] bg-blunder/5 px-2 py-2"
              >
                <div className="flex items-start gap-2">
                  <span className="font-mono text-label tabular text-blunder">
                    {`${formatCount(group.runs.length)}×`}
                  </span>
                  {group.chips.map((chip) => (
                    <span
                      key={`${chip.kind}:${chip.label}`}
                      className={cn(
                        'rounded-sm px-1.5 py-px text-label whitespace-nowrap',
                        RUN_STYLES[chip.kind].chipClass,
                      )}
                    >
                      {chip.label}
                    </span>
                  ))}
                  <span className="flex-1 text-label leading-[1.45] text-body-3">
                    {group.message}
                  </span>
                  <span className="flex-none font-mono text-meta tabular text-dim-2">
                    {stamp(group.runs[0]?.finished_at ?? group.runs[0]?.created_at, dateFormat)}
                  </span>
                </div>
                <GameList runs={group.runs} />
              </li>
            ))}
          </ul>

          {failed > listed ? (
            <p className="text-meta text-dim-2">
              <Trans>
                Showing the newest {shown} of {failures}. Retrying takes on every one of them, not
                only the ones listed.
              </Trans>
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}

/** The first few games behind a group, as links, and how many more there are. */
function GameList({ runs }: { runs: RunResponse[] }) {
  // Distinct games, not runs: a game whose pass failed twice is one game to re-analyse and
  // one link to offer, and listing it twice would both mislead and collide as a React key.
  const games = [
    ...new Set(
      runs.map((run) => run.game_id).filter((id): id is number => typeof id === 'number'),
    ),
  ]
  if (games.length === 0) {
    return (
      <span className="text-meta text-dim-2">
        <Trans>Over a position rather than a game — nothing to re-analyse.</Trans>
      </span>
    )
  }
  const named = games.slice(0, NAMED_GAMES)
  const rest = games.length - named.length
  const more = formatCount(rest)
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-meta text-dim-2">
      {named.map((id) => (
        <TextLink key={id} to={`/games/${id}`} tone="quiet" className="font-mono tabular">
          {`#${id}`}
        </TextLink>
      ))}
      {rest > 0 ? (
        <span>
          <Trans>and {more} more</Trans>
        </span>
      ) : null}
    </span>
  )
}
