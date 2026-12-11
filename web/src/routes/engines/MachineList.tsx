/**
 * The left half of Settings › Engines: every machine, and under each the engines that run
 * on it — the model the page is about, drawn as a list.
 *
 * This is why the page is list-and-detail. Engines and Machines were two pages, and the
 * split had to be understood before the first click: an engine's threads were on one, the
 * number they were multiplied by on the other, and every engine was listed on both. A list
 * of machines with their engines under them draws the one thing both pages were describing,
 * and gives the editor a fixed place beside it instead of a disclosure under a table row.
 *
 * Each item is a button — the machine's heading row (dot, name, "2 running" while it is working) and one row
 * per engine (dot, label, then the role badge if it holds a role, or a quiet "off") — and
 * pressing one selects it, which the page keeps in the address. The selected row is the
 * app's row grammar (`ui/row.ts`, the blue fill and the accent bar) and says so to
 * assistive technology with `aria-current`; nothing here is a tab, because selecting a row
 * changes what the pane beside it is about, not which of several views of one thing shows.
 *
 * Until `/runners/status` has said where each engine lives there are no machines to draw,
 * so the list waits; if that read fails the engines are still listed, flat, so none of them
 * becomes unreachable because the machine list could not be read.
 */
import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

import { StatusDot, type StatusDotTone } from '@/components/badges/StatusDot'
import { Button } from '@/components/ui/button'
import { ROW, ROW_SELECTED } from '@/components/ui/row'
import { Skeleton } from '@/components/ui/skeleton'
import type { EngineResponse } from '@/lib/api/types'
import type { EngineHost } from '@/lib/engines/hosts'
import { cn } from '@/lib/utils'

import { RoleBadge } from './EngineBadges'
import { engineState, selectionKey, type Machine, type Selection } from './machines'
import { NO_ROLES, type EngineRoles } from './roles'

export function MachineList({
  machines,
  engines,
  hosts,
  hostKnown,
  roles,
  selected,
  onSelect,
  statusError,
  onRetryStatus,
  enginesError,
  onRetryEngines,
  footer,
}: {
  /** Null until `/runners/status` has answered. */
  machines: Machine[] | null
  /** The whole roster — what the list falls back to when the machines cannot be read. */
  engines: EngineResponse[]
  hosts: Map<number, EngineHost>
  hostKnown: boolean
  roles: Map<number, EngineRoles>
  /** `selectionKey` of what the pane shows, or null while it shows a form. */
  selected: string | null
  onSelect: (selection: Selection) => void
  statusError: Error | null
  onRetryStatus: () => void
  enginesError: Error | null
  onRetryEngines: () => void
  footer?: ReactNode
}) {
  const { t } = useLingui()

  const engineRow = (engine: EngineResponse, indented: boolean) => {
    const selection: Selection = { kind: 'engine', id: engine.id }
    const held = roles.get(engine.id) ?? NO_ROLES
    const state = engineState(engine, hosts.get(engine.id), hostKnown)
    return (
      <Item
        key={`engine:${engine.id}`}
        selected={selected === selectionKey(selection)}
        onSelect={() => onSelect(selection)}
        dot={state.dot}
        className={cn('text-body', indented && 'pl-[1.375rem]')}
      >
        <span className="min-w-0 flex-1 truncate">{engine.label}</span>
        {held.length > 0 ? (
          <RoleBadge roles={held} />
        ) : !engine.enabled ? (
          <span className="flex-none text-meta text-faint">
            <Trans context="engine state">off</Trans>
          </span>
        ) : null}
      </Item>
    )
  }

  return (
    <div className="flex min-w-0 flex-col border-line max-md:border-b md:border-r">
      <nav aria-label={t`Machines and engines`} className="flex flex-col gap-px p-1.5">
        {enginesError ? (
          <Failure message={enginesError.message} onRetry={onRetryEngines}>
            <Trans>The engine list could not be read.</Trans>
          </Failure>
        ) : null}
        {statusError ? (
          <>
            <Failure message={statusError.message} onRetry={onRetryStatus}>
              <Trans>Which machine runs what could not be read.</Trans>
            </Failure>
            {engines.map((engine) => engineRow(engine, false))}
          </>
        ) : machines === null ? (
          <div className="flex flex-col gap-1.5 p-1" data-testid="machines-loading">
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
          </div>
        ) : (
          machines.map((machine, index) => {
            const selection: Selection = { kind: 'machine', machine: machine.key }
            return (
              <div key={`machine:${machine.key}`} className={cn('flex flex-col gap-px', index > 0 && 'mt-2')}>
                <Item
                  selected={selected === selectionKey(selection)}
                  onSelect={() => onSelect(selection)}
                  dot={machine.dot}
                  className="font-semibold text-ink"
                >
                  <span className="min-w-0 flex-1 truncate">{machine.name}</span>
                  {/*
                    Only while the machine is working, and in words: at rest the row is its
                    name and its dot. Sans, since it is a phrase and not a bare figure.
                  */}
                  {machine.running > 0 ? (
                    <span className="flex-none text-meta font-normal text-dim tabular">
                      <Trans>{machine.running} running</Trans>
                    </span>
                  ) : null}
                </Item>
                {machine.engines.map((engine) => engineRow(engine, true))}
              </div>
            )
          })
        )}
      </nav>
      {footer ? (
        <div className="mt-auto flex items-center gap-1.5 border-t border-hairline p-2">{footer}</div>
      ) : null}
    </div>
  )
}

/** One selectable row; machines and engines differ only in weight and indent. */
function Item({
  selected,
  onSelect,
  dot,
  className,
  children,
}: {
  selected: boolean
  onSelect: () => void
  dot: StatusDotTone
  className?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex min-h-[1.875rem] w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-data',
        ROW,
        selected && ROW_SELECTED,
        className,
      )}
    >
      <StatusDot tone={dot} />
      {children}
    </button>
  )
}

/** A read that failed, said where its rows would have been, with the way to ask again. */
function Failure({
  message,
  onRetry,
  children,
}: {
  message: string
  onRetry: () => void
  children: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-1.5 rounded-md bg-blunder/5 px-2 py-2">
      <p className="text-label text-blunder">{children}</p>
      <p className="font-mono text-meta break-all text-blunder/80">{message}</p>
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        <Trans>Try again</Trans>
      </Button>
    </div>
  )
}
