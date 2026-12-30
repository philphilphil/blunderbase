import { t } from '@lingui/core/macro'

import type { ImportJob } from '@/lib/api/types'
import { writeDateTime, type DateFormat } from '@/lib/i18n/dateFormat'

/**
 * `26.08.2026 09:31` — an absolute stamp, because a sync history is read as a log; the date
 * in the reader's date format (`lib/i18n/dateFormat`), the time as the browser writes it.
 */
export function stamp(iso: string | null | undefined, format: DateFormat): string {
  if (!iso) return '—'
  const value = Date.parse(iso)
  return Number.isNaN(value) ? '—' : writeDateTime(new Date(value), format)
}

/** One decimal, always, with the decimal sign the reader's browser writes: `481.0`, `481,0`. */
function oneDecimal(value: number): string {
  return value.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

/** The size of a file, a chosen PGN or the backup to come: `481.0 MB`, `12 kB`. */
export function fileSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${oneDecimal(bytes / 1_000_000_000)} GB`
  if (bytes >= 1_000_000) return `${oneDecimal(bytes / 1_000_000)} MB`
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} kB`
  return `${bytes} B`
}

/**
 * How long the sync took, as the history writes it: `1.3s`, `47s`, `4m 12s`, `3h 7m`. A dash
 * without a finish time: the sync is still running, or a crash or a quit cut it off and
 * nobody knows when.
 */
export function duration(job: ImportJob): string {
  if (!job.started_at || !job.finished_at) return '—'
  const ms = Date.parse(job.finished_at) - Date.parse(job.started_at)
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 10_000) return seconds(oneDecimal(ms / 1000))
  const whole = Math.round(ms / 1000)
  if (whole < 60) return seconds(String(whole))
  if (whole >= 3600) {
    const hours = Math.floor(whole / 3600)
    const mins = Math.floor((whole % 3600) / 60)
    return t({
      message: `${hours}h ${mins}m`,
      comment: 'A duration in hours and minutes, e.g. "3h 7m"',
    })
  }
  const mins = Math.floor(whole / 60)
  const secs = whole % 60
  return t({
    message: `${mins}m ${secs}s`,
    comment: 'A duration in minutes and seconds, e.g. "4m 12s"',
  })
}

/** The seconds half of `duration`, so both branches carry one message rather than two. */
function seconds(secs: string): string {
  return t({ message: `${secs}s`, comment: 'A duration in seconds, e.g. "1.3s" or "47s"' })
}
