import { useEffect } from 'react'
import { ApiError } from '@/lib/api/client'
import { listEngineRoles } from '@/lib/api/endpoints'
import { useEngineSetup } from './useEngineSetup'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

import { PickerSelect } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import type { StreamSessionApi } from '@/lib/analysis'
import { localMachineName, type EngineHost } from '@/lib/engines/hosts'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { cn } from '@/lib/utils'

/**
 * How one engine reads in the picker. Only engines that can drive a board right now are
 * listed — the picker is a choice, and a row that cannot be chosen is noise in it. Why an
 * engine is queue-only is the Engines page's business.
 */
function engineOptionLabel(host: EngineHost, localName: string): string {
  // The host is always named, the local one included: a list that only qualifies the remote
  // ones reads as though the bare names were somehow the default, and two engines of the
  // same name on two machines is the ordinary case this picker exists for. The local one is
  // named as the Engines page names it (`localMachineName`).
  return `${host.name} · ${host.runnerName ?? localName}`
}

/** Browser engines include the runner in their unique wire name; the host beside it owns it here. */
export function displayEngine(engine: string, runner: string | null): string {
  const suffix = runner ? ` (${runner})` : ''
  return suffix && engine.endsWith(suffix) ? engine.slice(0, -suffix.length) : engine
}

/**
 * The engines a search can run on, as picker options: one helper, because the footer picker
 * and the engine pane's title strip carry the same list and must never word it apart.
 *
 * The first option names no engine, so the server's analysis role decides. Who that is can
 * only be known from a session that is actually open, so before the first one the option
 * says what it does rather than who, and after it which engine on which machine, like the
 * options below it.
 */
function useEngineOptions(stream: StreamSessionApi) {
  const { t } = useLingui()
  const localName = localMachineName(useRuntimeCapabilities().remote_runners)
  const { session } = stream
  const runner = session?.runner ?? null
  const name =
    session && stream.engineId === null
      ? `${displayEngine(session.engine, runner)} · ${runner ?? localName}`
      : null
  return [
    { value: '', label: name ? t`analysis engine — ${name}` : t`analysis engine` },
    ...stream.engines
      .filter((host) => host.streams)
      .map((host) => ({ value: String(host.engineId), label: engineOptionLabel(host, localName) })),
  ]
}

/** The line counts a search can report, as picker options ("3 lines"). */
function useLineOptions() {
  const { t } = useLingui()
  return [1, 2, 3, 4, 5].map((lines) => ({
    value: String(lines),
    label: t`${plural(lines, { one: '# line', other: '# lines' })}`,
  }))
}

interface ControlProps {
  stream: StreamSessionApi
  /** null ⇒ nothing on the board, so there is nothing to analyse. */
  fen: string | null
  className?: string
}

/** The setup dialog behind the switch, and the effect that opens it. */
function useLiveSetup(stream: StreamSessionApi) {
  const setup = useEngineSetup()
  const { error, resume, dismiss } = stream
  const { show } = setup
  // Switching the board on with no engine behind it is a missing step, not a failure, so
  // it opens the same setup dialog Analyse game… does and turns the board on once Stockfish
  // is there. Two refusals reach here. `browser_engine_missing` is this tab's own — the
  // demo's board never asked a server — and needs no confirming. `stream_unavailable` is
  // the server's, and is the *same* status whether the analysis role has no engine or its
  // engine is simply away, so the roles are read to tell which; only the first is
  // something a browser engine fixes, and the second stays the sentence the panel shows.
  //
  // Saying no to the dialog puts the refusal down with it: left standing, it would open the
  // dialog again each time a switch is drawn (the phone's Engine tab comes and goes).
  //
  // The desktop app's dialog says to download Stockfish, which is wrong once an engine is
  // there and only the role is empty. The refusal then stands with those engines beside it.
  const { remote_runners: browserEngine } = useRuntimeCapabilities()
  const enginesOffered = !browserEngine && stream.engines.some((host) => host.streams)
  useEffect(() => {
    if (!(error instanceof ApiError)) return
    if (error.error === 'browser_engine_missing') return show(resume, dismiss)
    if (error.error !== 'stream_unavailable' || enginesOffered) return
    let cancelled = false
    void listEngineRoles()
      .then((roles) => {
        if (cancelled) return
        if (roles.roles.some((role) => role.role === 'analysis' && !role.configured)) {
          show(resume, dismiss)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [error, enginesOffered, resume, dismiss, show])
  return setup.dialog
}

/**
 * The switch that opens and closes the search, and the setup dialog behind it.
 *
 * Its own component rather than a line of `AnalysisControls` so a surface can place it apart
 * from the pickers. The dialog rides with the switch, since the switch is the one control
 * such a surface has exactly one of; two for one stream would open the dialog twice.
 */
export function LiveSwitch({
  stream,
  fen,
  named = false,
  className,
}: ControlProps & {
  /** Write "Live" beside the track, where nothing around the switch says what it switches. */
  named?: boolean
}) {
  const { t } = useLingui()
  const dialog = useLiveSetup(stream)
  const idle = fen === null || fen === ''

  return (
    <>
      {dialog}
      <Switch
        checked={stream.enabled}
        onCheckedChange={stream.setEnabled}
        label={named ? t`Live` : t`Analyse this position continuously`}
        hideLabel={!named}
        disabled={idle}
        title={idle ? t`nothing is on the board` : t`Analyse this position continuously (E)`}
        className={className}
      />
    </>
  )
}

/**
 * Which engine runs the search and how many lines it reports. Nothing here opens a search;
 * a change while one is running is applied to it, and before one the choice waits.
 *
 * Pickers (`PickerSelect`: the picker's face and ⇅ over the native select), because this
 * is a control row and not a form: a toolbar shows one picker look whatever the list is.
 */
export function LivePickers({ stream, fen, className }: ControlProps) {
  const { t } = useLingui()
  const idle = fen === null || fen === ''
  const lineOptions = useLineOptions()
  const engineOptions = useEngineOptions(stream)
  const why = idle ? t`Nothing is on the board to analyse` : undefined

  return (
    <div className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-2', className)}>
      <PickerSelect
        label={t`Engine`}
        value={stream.engineId === null ? '' : String(stream.engineId)}
        options={engineOptions}
        disabled={idle}
        title={why}
        onChange={(value) => stream.setEngineId(value === '' ? null : Number(value))}
        // Engine names carry a host and sometimes a reason, so this one takes whatever the
        // row has left; the value truncates rather than wrapping the row.
        className="min-w-0 max-w-full shrink [&>span]:truncate"
      />
      <PickerSelect
        label={t`Lines`}
        hideLabel
        value={String(stream.multipv)}
        options={lineOptions}
        disabled={idle}
        title={why}
        onChange={(value) => stream.setMultipv(Number(value))}
      />
    </div>
  )
}

/**
 * The search's engine, on the engine pane's title strip while Live is on: its name is the
 * picker (⇅, a face on hover), the way the Maia pane's level is its own, since the strip has
 * no room for a select beside the name it would repeat. The machine is in the list and the
 * tooltip, not a chip beside the name: the chip took the room the name needs.
 */
export function LiveEnginePicker({ stream }: { stream: StreamSessionApi }) {
  const { t } = useLingui()
  const options = useEngineOptions(stream)
  const { session } = stream
  const value = stream.engineId === null ? '' : String(stream.engineId)
  return (
    <PickerSelect
      label={t`Engine`}
      size="strip"
      hideLabel
      display={
        <span
          data-testid="infinite-analysis-engine"
          // The same size as the stored run's engine name, which stands here with Live off.
          className="min-w-0 truncate text-label font-medium text-ink"
        >
          {session ? displayEngine(session.engine, session.runner ?? null) : t`analysis engine`}
        </span>
      }
      title={options.find((option) => option.value === value)?.label}
      value={value}
      options={options}
      onChange={(next) => stream.setEngineId(next === '' ? null : Number(next))}
      // Shrinks rather than holding its width: the name truncates before anything to its
      // right is pushed off a strip that has run out of room.
      className="min-w-0 shrink"
    />
  )
}

/**
 * How many lines the search reports, on the engine pane while Live is on, where the run's
 * own `MPV 3` readout stands while it is off. It is the same fact about the other claim, but
 * this one can be changed, so it is a strip picker (⇅, a face on hover) and `MPV 3` a flat
 * readout: a reader should see which is which.
 *
 * On a strip under 20rem (the pane at 1280) it is the number alone, the words in its tooltip
 * and list: "3 Varianten" left the engine's name beside it no room at all.
 */
export function LiveLinesChip({ stream, className }: { stream: StreamSessionApi; className?: string }) {
  const { t } = useLingui()
  const lineOptions = useLineOptions()
  const chosen = lineOptions.find((option) => option.value === String(stream.multipv))?.label
  return (
    <span data-testid="live-lines-chip" className={cn('inline-flex flex-none', className)}>
      <PickerSelect
        label={t`Lines`}
        hideLabel
        size="strip"
        display={
          <>
            <span className="@max-[20rem]:hidden">{chosen}</span>
            <span className="hidden @max-[20rem]:inline">{stream.multipv}</span>
          </>
        }
        title={chosen}
        value={String(stream.multipv)}
        options={lineOptions}
        onChange={(value) => stream.setMultipv(Number(value))}
      />
    </span>
  )
}

/**
 * The three things a live search is steered by, on one row: whether it runs at all, which
 * engine runs it, and how many lines it reports.
 */
export function AnalysisControls({ stream, fen, className }: ControlProps) {
  return (
    // The switch leads: it is the one control that decides whether the other two matter, and
    // on a narrow rail it is the one that must never be the thing that wraps away.
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <LiveSwitch stream={stream} fen={fen} />
      <LivePickers stream={stream} fen={fen} />
    </div>
  )
}
