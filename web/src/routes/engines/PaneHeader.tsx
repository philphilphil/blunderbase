/**
 * The head of every detail pane on Settings › Engines — a machine's or an engine's: its
 * dot, its name, a caption, and at the right what it is doing now.
 *
 * One shape for all four kinds of pane because the list beside them draws all of them as
 * one list: the row that was pressed and the heading it opened read as the same thing.
 * The name is the pane's heading (`h2`, the same level as "What runs what" above the
 * split); the caption is quiet text and the status is mono, since it is a number.
 */
import type { ReactNode } from 'react'

import { StatusDot, type StatusDotTone } from '@/components/badges/StatusDot'

export function PaneHeader({
  dot,
  title,
  caption,
  status,
}: {
  dot: StatusDotTone
  title: ReactNode
  caption?: ReactNode
  status?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <StatusDot tone={dot} />
      <h2 className="min-w-0 truncate text-heading font-semibold text-ink">{title}</h2>
      {caption ? (
        <span className="flex min-w-0 items-center gap-2 text-label text-dim">{caption}</span>
      ) : null}
      <div className="flex-1" />
      {status ? <span className="font-mono text-label tabular text-soft">{status}</span> : null}
    </div>
  )
}
