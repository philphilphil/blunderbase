import { Trans, useLingui } from '@lingui/react/macro'
import { Cpu, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TextLink } from '@/components/ui/text-link'
import { useEngineRoles, useEngines, useRunnersStatus } from '@/lib/api/queries'
import { hostByEngineId } from '@/lib/engines/hosts'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import { DemoEngines } from './DemoEngines'

import { AddEngineForm } from './AddEngineForm'
import { EngineInventory } from './EngineInventory'
import { RolesForm } from './RolesForm'
import { engineRoles } from './roles'

/**
 * **Settings › Engines**: what is installed, how each engine is set up, and which job it does.
 * (It and Machines were a rail entry of their own, Compute, until Settings took them in.)
 *
 * Two sections, ranked. Policy comes first because a role that cannot run is the actionable
 * failure; the flat inventory under it makes kind, machine, threads, hash and state
 * comparable in one table, with the editor under the row it belongs to. Nothing about
 * capacity: how many processes a machine runs at once is a fact about the machine, and it
 * lives on the Machines page beside every other host — the split that stopped this screen
 * from being three equally loud sections and a wall of cards.
 *
 * Adding an engine happens here rather than on a machine's card. A path-based engine is
 * always this server's — a runner's engines come from its own yaml and a browser's from
 * the one-press install on Machines — so the form has nothing to ask about *where*.
 *
 * One detail key spans the engine editors and the add form: the summaries stay visible and
 * every new detail replaces the old.
 *
 * The bar carries the page (`Settings › Engines`, the parent linked) and its one primary,
 * Add an engine; everything else on the page is a secondary face, a field or a readout.
 */
export function EnginesPage() {
  const { t } = useLingui()
  const capabilities = useRuntimeCapabilities()
  const engines = useEngines()
  const roles = useEngineRoles()
  const status = useRunnersStatus()
  const [openDetail, setOpenDetail] = useState<string | null>(null)
  const list = engines.data ?? []
  const hosts = useMemo(() => hostByEngineId(status.data), [status.data])
  // The assignment is read once for the page: the inventory and the form use the same map,
  // so one engine can never be described two ways in two sections.
  const byRole = useMemo(() => engineRoles(roles.data), [roles.data])

  if (capabilities.read_only) return <DemoEngines />

  const adding = openDetail === 'add-engine'

  return (
    <PageBody>
      <SetPageChrome
        breadcrumb={[{ label: t`Settings`, to: '/settings' }, { label: t`Engines` }]}
        manual="operate/engines"
        actions={
          <Button
            type="button"
            size="sm"
            aria-expanded={adding}
            onClick={() => setOpenDetail(adding ? null : 'add-engine')}
          >
            <Plus aria-hidden />
            <Trans>Add an engine</Trans>
          </Button>
        }
      />

      <div className="flex max-w-5xl flex-col gap-5">
        {adding ? (
          <AddEngineForm
            onCancel={() => setOpenDetail(null)}
            onAdded={(engine) => setOpenDetail(`engine:${engine.id}`)}
          />
        ) : null}

        <RolesForm
          roles={roles.data}
          engines={list}
          hosts={hosts}
          isLoading={roles.isPending}
          error={roles.error}
        />

        <section data-tour="engines" className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <div>
              <h2 className="text-data font-semibold text-ink">
                <Trans>Engines</Trans>
              </h2>
              <p className="mt-1 text-label text-dim">
                <Trans>Every configured engine, where it runs, and what it costs per process.</Trans>
              </p>
            </div>
          </div>

          {engines.isPending ? (
            <div className="flex flex-col gap-1.5" data-testid="engines-loading">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : engines.isError ? (
            <div className="rounded-xl border border-blunder/28 bg-blunder/5 px-4 py-6 text-center">
              <p className="text-data text-blunder">
                <Trans>The engine list could not be read.</Trans>
              </p>
              <p className="mt-1 font-mono text-label text-blunder/80">
                {engines.error.message}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => void engines.refetch()}
              >
                <Trans>Try again</Trans>
              </Button>
            </div>
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-edge-strong bg-panel/60 px-4 py-8 text-center">
              <Cpu className="size-5 text-faint" aria-hidden />
              <p className="text-data text-soft">
                <Trans>No engines are registered.</Trans>
              </p>
              <p className="max-w-md text-label leading-[1.5] text-dim">
                {capabilities.remote_runners ? (
                  <Trans>
                    Add a path-based engine above, or install browser Stockfish and connect
                    remote runners on{' '}
                    <TextLink to="/settings/machines" placement="inline">
                      Machines
                    </TextLink>
                    .
                  </Trans>
                ) : (
                  <Trans>Add a path-based engine on this computer above.</Trans>
                )}
              </p>
            </div>
          ) : (
            <EngineInventory
              engines={list}
              hosts={hosts}
              roles={byRole}
              hostKnown={status.isSuccess}
              openDetail={openDetail}
              onOpenDetail={setOpenDetail}
              localLabel={capabilities.remote_runners ? t`This server` : t`This computer`}
            />
          )}

          <p className="text-label leading-[1.6] text-dim">
            <Trans>
              Threads and hash belong to one process of one engine. How many processes a machine
              runs at once — passes, boards and correspondence searches together — is set per machine on{' '}
              <TextLink to="/settings/machines" placement="inline">
                Machines
              </TextLink>
              .
            </Trans>
          </p>
        </section>
      </div>
    </PageBody>
  )
}
