/**
 * The exact-clock field of the filter bar and of a collection's rule: typed in minutes the
 * way the list writes it (`10+5`), handed on as the stored seconds (`600+5`).
 *
 * It keeps the text as typed while someone is in it, since `10` is already a clock on the way
 * to `10+5` and rewriting it as `10+0` under the caret would spoil the rest. Leaving the field
 * writes it out in full, which also shows how it was read: a pasted `600+5` turns into `10+5`.
 *
 * Text nobody edited is never read back. Three hours shows as `180+0`, which typed means three
 * minutes, and an old rule's `600` would come back as `600+0`: a save that did not touch the
 * clock must not change it.
 */
import { useEffect, useRef, useState, type ComponentProps } from 'react'

import { Input } from '@/components/ui/input'
import { formatClock, parseClock } from '@/lib/chess/timeControl'
import { cn } from '@/lib/utils'

export function ClockInput({
  value,
  onCommit,
  delay = 0,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onBlur'> & {
  /** The stored clock, or '' for none. */
  value: string
  onCommit: (stored: string) => void
  /** Commit only once the typing has paused this long (ms), where every commit is a request. */
  delay?: number
}) {
  const [draft, setDraft] = useState(() => formatClock(value))
  // The clock last handed on or taken over: a `value` that differs came from outside.
  const known = useRef(value)

  useEffect(() => {
    if (value === known.current) return
    known.current = value
    setDraft(formatClock(value))
  }, [value])

  function commit(text: string) {
    if (text === formatClock(known.current)) return
    const stored = parseClock(text)
    if (stored === known.current) return
    known.current = stored
    onCommit(stored)
  }

  const flush = useRef(() => {})
  useEffect(() => {
    flush.current = () => commit(draft)
  })

  useEffect(() => {
    if (delay === 0) return
    const timer = window.setTimeout(() => flush.current(), delay)
    return () => window.clearTimeout(timer)
  }, [draft, delay])

  // A click outside a popover takes the field away before it loses focus.
  useEffect(() => () => flush.current(), [])

  return (
    <Input
      {...props}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value)
        if (delay === 0) commit(event.target.value)
      }}
      onBlur={() => {
        commit(draft)
        setDraft(formatClock(known.current))
      }}
      className={cn('font-mono', className)}
    />
  )
}
