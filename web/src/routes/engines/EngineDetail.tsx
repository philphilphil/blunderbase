import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, Loader2, Play, Search, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ROW } from '@/components/ui/row'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { TextLink } from '@/components/ui/text-link'
import { probeEngine } from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'
import {
  useDeleteEngine,
  useTestRunEngine,
  useUpdateEngine,
} from '@/lib/api/queries'
import type { EngineResponse, EngineUpdate, SampleRequest } from '@/lib/api/types'
import { isRemote, type EngineHost } from '@/lib/engines/hosts'
import { readCredential } from '@/lib/runner'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'
import { cn } from '@/lib/utils'

import { KindBadge, RoleBadge } from './EngineBadges'
import { HostBadge } from './HostBadge'
import { OptionsEditor } from './OptionsEditor'
import { SampleResult } from './SampleResult'
import { localMachineName, machineHref } from './machines'
import {
  declaredOptions,
  draftFrom,
  findDeclared,
  resolveDraft,
  type OptionDraft,
} from './options'
import { NO_ROLES, roleLabel, type EngineRoles } from './roles'

/**
 * The two options every capacity question is about — what one process of the engine costs,
 * which the local machine multiplies by how many run at once — offered as fields at the
 * top of a local search engine's editor rather than only in the list under More settings.
 */
const COST_OPTIONS = ['Threads', 'Hash'] as const

const DEFAULT_NODES = 200_000
const DEFAULT_MULTIPV = 3

/**
 * Probing spawns the binary and waits for its handshake. A UCI engine answers in
 * milliseconds; a Maia model loads a network first and the backend allows it minutes, so
 * that one is asked for rather than assumed.
 */
function autoProbe(engine: EngineResponse): boolean {
  return engine.kind === 'uci'
}

function Section({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5 border-t border-hairline px-3.5 py-3.5 first:border-t-0">
      <div className="flex items-center gap-2.5">
        {/* Sentence case: spaced caps are for column heads, and only for them. */}
        <h3 className="text-label font-medium text-dim">{title}</h3>
        <div className="flex-1" />
        {aside}
      </div>
      {children}
    </section>
  )
}

/**
 * One engine, whole: what it is, what it is set to, and what it says when it is run.
 *
 * A runner-bound row is read-mostly. Its truth is the yaml on that machine — the server
 * rewrites the row every time the runner connects, and `PATCH /engines/{id}`,
 * `POST /engines/{id}/test-run` and the probe all refuse it, because `path` is a path over
 * there. So the editable half is shown rather than offered, and the probe is *not* started:
 * spawning whatever this host happens to have at a remote path is the one thing worse than
 * a disabled button.
 *
 * The one exception is the Name field, which writes `display_name` on every engine, a
 * runner's included: the label is the owner's and the runner never touches it. The
 * identity — `name`, unique, what a runner's yaml and the command line go by — is its
 * placeholder and is shown under it as a mono ID, never edited here, so renaming an engine
 * cannot change which engine a runner or a script means.
 *
 * A browser runner is the same kind of row and needs different words for all of it. There
 * is no yaml to send anybody to, no machine to log into, and `path` is `wasm:stockfish-18`,
 * which is an identifier rather than a location — printed under a label saying "Path" it
 * would have the owner searching a filesystem for a file that was never there. `inBrowser`
 * below is that branch, and it reads the backend's own `path_scheme` rather than parsing
 * the path here.
 *
 * Which of the two a row is comes from `/runners/status`, a different read from the one that
 * fetched the row — so there is a third state, `hostKnown === false`, while that read is in
 * flight or after it failed. Nothing that touches the binary happens in it: "not known to be
 * remote" is not the same claim as "local", and the probe is the difference between the two.
 * An answer that is there can also be older than the engine and not list it, so the row's own
 * `runner_id` is asked as well: it locks the form whatever the other read says.
 *
 * **Threads and Hash** are fields beside Name and Path for a local search engine, because
 * they are what the local machine's budget multiplies and the budget's warning sends the
 * owner here to lower them. They are not a second copy: both write the same options draft
 * the UCI options list under More settings edits (`options.ts`), so a value typed in one
 * shows in the other, one validation covers both and one Save sends it. Like that list they
 * wait for the probe — until the binary has said what it declares, they show what is stored
 * and take nothing.
 *
 * **Probe** stands beside the path and starts what is typed there, saved or not: checking
 * that a path was entered correctly is the first thing anyone does with this form, so it
 * is not under More settings, where it used to be the options list's refresh. It still is
 * that — an answer about the stored path is what the list and Threads/Hash read.
 *
 * Its controls follow the app's grammar: enabled is a `Switch` (a setting that holds), the
 * fields are sunk inputs, Probe and Test run are secondary faces, and the footer's one
 * primary is Save changes, last. Remove engine… is the red outline at the other end of the
 * footer; the filled red is only its confirm, after Cancel.
 */
export function EngineDetail({
  engine,
  host,
  hostKnown,
  roles = NO_ROLES,
  embedded = false,
  onDeleted,
}: {
  engine: EngineResponse
  /** Where the binary is, from `/runners/status`; absent means this host. */
  host?: EngineHost
  /** Whether `/runners/status` has answered — until it has, `host` says nothing. */
  hostKnown: boolean
  /** What this engine is assigned to, from `/engines/roles` (`roles.ts`). */
  roles?: EngineRoles
  /** Under the engine pane's own header, which already names and locates it. */
  embedded?: boolean
  onDeleted: () => void
}) {
  const { t } = useLingui()
  const localName = localMachineName(useRuntimeCapabilities().remote_runners)
  const remote = isRemote(host)
  /** Known to be somebody else's, or not yet known to be ours. */
  const locked = remote || !hostKnown || engine.runner_id != null
  const runnerName = host?.runnerName ?? t`that machine`
  const engineName = engine.label
  const engineId = engine.name
  const enginePath = engine.path
  /**
   * Whether this engine lives inside a browser tab rather than on a filesystem.
   *
   * Read off `path_scheme`, which the backend derives — `services.engines.path_scheme` — so
   * that no client parses `wasm:stockfish-18` for itself and no client is ever one release
   * behind on what a scheme means. `browser` on the runner says the same thing about the
   * *host*; either is enough, and a wasm engine on a host that has not been read yet still
   * must not be described as a file.
   */
  const inBrowser = engine.path_scheme === 'wasm' || host?.browser === true
  // Two whole phrases rather than one run through a capitaliser: which letter a language
  // raises at the head of a field value is not something a `charAt(0)` can decide.
  const here = installedHere(host)
  const whereItRuns = here ? t`in this browser` : t`in ${runnerName}`
  const whereItRunsLeading = here ? t`In this browser` : t`In ${runnerName}`
  // The machine this row belongs to, on the same page: where it is revoked or uninstalled.
  const hostHref = machineHref(host?.runnerId ?? 'local')
  const hostName = here ? t`This browser` : runnerName
  const [name, setName] = useState(engine.display_name ?? '')
  const [path, setPath] = useState(engine.path)
  const [draft, setDraft] = useState<OptionDraft>(() => draftFrom(engine.options))
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Advanced controls belong to this engine rather than to a global mode, and close when
  // another engine replaces this one in the pane.
  const [moreSettings, setMoreSettings] = useState(false)

  const [fen, setFen] = useState('')
  const [nodes, setNodes] = useState(String(DEFAULT_NODES))
  const [multipv, setMultipv] = useState(String(DEFAULT_MULTIPV))
  const [ratings, setRatings] = useState('')

  const probe = useQuery({
    // Deliberately outside the `['engines']` prefix: a socket event that invalidates
    // engines must not start a subprocess.
    queryKey: ['engine-probe', engine.path, engine.kind],
    queryFn: () => probeEngine({ path: engine.path, kind: engine.kind }),
    // Never for a runner-bound engine — nor for one that has not been shown to be local:
    // `path` may be a path on the other machine, and probing it here would start whatever
    // this host happens to have at that path.
    enabled: autoProbe(engine) && !locked,
    staleTime: 5 * 60_000,
    retry: false,
  })

  // Probe, beside the path: start whatever is typed there and say what answered. It is
  // the check that a path was entered correctly, so it takes the field's text and not the
  // stored path — the whole point is to find out before saving. When the two are the same
  // the answer is also what the options list and Threads/Hash read (the query above), and
  // the engine's own "not found" is asked for again, since a probe that started the binary
  // has just shown it is there.
  const client = useQueryClient()
  const check = useMutation({
    mutationFn: (typed: string) => probeEngine({ path: typed, kind: engine.kind }),
    onSuccess: (answer, typed) => {
      if (typed !== engine.path) return
      client.setQueryData(['engine-probe', engine.path, engine.kind], answer)
      void client.invalidateQueries({ queryKey: queryKeys.engines() })
    },
  })

  const declared = useMemo(() => declaredOptions(probe.data), [probe.data])
  const resolved = useMemo(
    () => resolveDraft(declared, draft, engine.options),
    [declared, draft, engine.options],
  )

  const update = useUpdateEngine({
    onSuccess: (saved) => {
      setName(saved.display_name ?? '')
      setPath(saved.path)
      setDraft(draftFrom(saved.options))
    },
  })
  const remove = useDeleteEngine({ onSuccess: onDeleted })
  const testRun = useTestRunEngine()

  const assignment = roleLabel(roles)
  // Threads and Hash as draft entries: keyed by whatever spelling is already stored, else
  // the binary's own, so the field and the options list write the same key.
  const costFields =
    engine.kind === 'uci' && !locked
      ? COST_OPTIONS.map((key) => {
          const option = findDeclared(declared, key)
          const name =
            Object.keys(draft.values).find((stored) => stored.toLowerCase() === key.toLowerCase()) ??
            option?.name ??
            key
          return { key, option, name, value: draft.values[name] ?? '' }
        })
      : []

  function setOption(name: string, next: string) {
    const values = { ...draft.values }
    if (next === '') delete values[name]
    else values[name] = next
    setDraft({ values })
  }

  // Blank is no display name at all: the engine reads as its ID again.
  const renamed = (name.trim() || null) !== (engine.display_name ?? null)
  // A locked row offers its name and nothing else, so nothing else can make it dirty.
  const repathed = !locked && path.trim() !== engine.path
  // An options change can only be trusted once the probe has said what this binary
  // declares; until then the editor is read-only anyway.
  const optionsChanged = !locked && probe.isSuccess && resolved.changed
  const dirty = renamed || repathed || optionsChanged
  const blocked = Object.keys(resolved.errors).length > 0

  function save() {
    const body: EngineUpdate = {}
    if (renamed) body.display_name = name.trim() || null
    if (repathed) body.path = path.trim()
    if (optionsChanged && resolved.options) body.options = resolved.options
    if (Object.keys(body).length === 0) return
    update.mutate({ id: engine.id, body })
  }

  function run() {
    const body: SampleRequest = {}
    const trimmed = fen.trim()
    if (trimmed) body.fen = trimmed
    const nodeBudget = Number.parseInt(nodes, 10)
    if (Number.isFinite(nodeBudget) && nodeBudget > 0) body.nodes = nodeBudget
    const lines = Number.parseInt(multipv, 10)
    if (Number.isFinite(lines) && lines > 0) body.multipv = lines
    const levels = ratings
      .split(/[,\s]+/)
      .map((level) => Number.parseInt(level, 10))
      .filter((level) => Number.isFinite(level))
    if (engine.kind === 'maia' && levels.length > 0) body.ratings = levels
    testRun.mutate({ id: engine.id, body })
  }

  return (
    <div
      className={cn(
        'flex flex-1 flex-col',
        embedded ? 'rounded-lg border border-line bg-panel' : 'rounded-xl border border-line bg-panel',
      )}
    >
      <div className="flex items-center gap-2.5 border-b border-hairline px-3.5 py-3">
        {embedded ? (
          <span className="text-label text-dim">
            {locked ? t`Only the name is editable here` : t`Engine settings`}
          </span>
        ) : (
          <>
            <span className="text-data font-semibold text-ink">{engine.label}</span>
            <KindBadge kind={engine.kind} />
            {engine.version ? (
              <span className="truncate font-mono text-meta text-dim">
                {engine.version}
              </span>
            ) : null}
            <HostBadge host={host} />
          </>
        )}
        <div className="flex-1" />
        {/* One switch labelled with what it states, rather than a word that changed with
            the state beside a bare track: the track already says on or off. */}
        <Switch
          label={t`Enabled`}
          checked={engine.enabled}
          disabled={locked || update.isPending}
          title={locked ? t`Runner-owned settings are read-only here` : undefined}
          onCheckedChange={(next) => update.mutate({ id: engine.id, body: { enabled: next } })}
        />
      </div>

      <Section title={t`Binary`} aside={<RoleBadge roles={roles} />}>
        {remote && inBrowser ? (
          // A tab has no yaml and no filesystem, so the sentence a remote *machine* gets
          // would be three wrong instructions in a row.
          <p className="rounded-md border border-edge bg-elevated px-3 py-2.5 text-label leading-[1.6] text-dim">
            <Trans>
              Runs <span className="font-medium text-soft">{whereItRuns}</span>. Everything here
              but its name is the tab&rsquo;s own advertisement and is rewritten every time it
              connects — there is no file to point at. It goes away when the browser runner is
              uninstalled.
            </Trans>
          </p>
        ) : remote ? (
          <p className="rounded-md border border-edge bg-elevated px-3 py-2.5 text-label leading-[1.6] text-dim">
            <Trans>
              Advertised by <span className="font-medium text-soft">{runnerName}</span>. Apart
              from its name, this row is that machine&rsquo;s advertisement and is rewritten
              every time it connects — change it in{' '}
              <span className="font-mono text-soft">runner.yaml</span> over there. Its path is a
              path on that machine.
            </Trans>
          </p>
        ) : hostKnown ? null : (
          <p className="rounded-md border border-edge bg-elevated px-3 py-2.5 text-label leading-[1.6] text-dim">
            <Trans>
              Which machine advertises this engine is not known yet, so nothing here but its name
              is editable and the binary is not probed — a runner&rsquo;s path is a path on that
              machine, not on this one.
            </Trans>
          </p>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`engine-${engine.id}-name`}>
            <Trans>Name</Trans>
          </Label>
          {/*
            The display name, on every engine: renaming touches no binary and no runner, so
            it is open even while the host is unknown. Empty shows the ID, which is why the
            ID is the placeholder.
          */}
          <Input
            id={`engine-${engine.id}-name`}
            value={name}
            placeholder={engineId}
            spellCheck={false}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
          />
          <p className="text-label text-dim">
            {remote && !inBrowser ? (
              <Trans>
                ID <span className="font-mono text-soft">{engineId}</span> — what{' '}
                <span className="font-mono">runner.yaml</span> and the command line know it by.
                Leave the name empty to show the ID.
              </Trans>
            ) : (
              <Trans>
                ID <span className="font-mono text-soft">{engineId}</span> — what the command line
                knows it by. Leave the name empty to show the ID.
              </Trans>
            )}
          </p>
        </div>
        {/*
          There is no field here for what this engine runs, and there was one: a "default
          tier" the resolution could fall back away from, so the card offered a setting that
          did not decide anything. What it runs is an assignment, made in one place for both
          roles — this card says which of them this engine holds and points at it. An engine
          with no role still runs whatever names it: the Analyse dialog, a correspondence
          search, an analysis board.
        */}
        <p className="text-label leading-[1.5] text-dim">
          {roles.length > 0 ? (
            <Trans>
              Assigned to <span className="font-medium text-soft">{assignment}</span>.
            </Trans>
          ) : (
            <Trans>
              Assigned to nothing, so it runs only when it is picked by name — in a game&rsquo;s
              Analyse dialog, a test run or an analysis board.
            </Trans>
          )}{' '}
          <Trans>
            Which engine runs what is chosen under{' '}
            <span className="font-medium text-soft">What runs what</span> at the top of this page.
          </Trans>
        </p>
        <div className="flex flex-col gap-1.5">
          {/*
            A wasm engine's `path` is `wasm:stockfish-18`, which is an identifier and not a
            location. Printing it in a field labelled "Path" would invite the owner to look
            for it, so the field is relabelled and answers the question it is really being
            asked: where does this thing run.
          */}
          <Label htmlFor={`engine-${engine.id}-path`}>
            {inBrowser ? t`Where it runs` : t`Path`}
          </Label>
          <div className="flex gap-2">
            <Input
              id={`engine-${engine.id}-path`}
              value={inBrowser ? whereItRunsLeading : remote ? engine.path : path}
              spellCheck={false}
              readOnly={locked}
              className={inBrowser ? undefined : 'font-mono'}
              onChange={(event) => {
                setPath(event.target.value)
                // An answer about the old text says nothing about the new one.
                check.reset()
              }}
            />
            {/*
              Beside the field it checks, as on Add an engine. It stood on the UCI options
              heading under More settings, a closed fold, where nobody who had just typed
              a path would look. Not offered for a runner's or a browser's engine: there is
              nothing on this host to start.
            */}
            {remote || inBrowser ? null : (
              <Button
                type="button"
                variant="secondary"
                disabled={locked || !path.trim() || check.isPending}
                title={check.isPending ? t`Probing the binary` : undefined}
                onClick={() => check.mutate(path.trim())}
              >
                {check.isPending ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <Search aria-hidden />
                )}
                <Trans>Probe</Trans>
              </Button>
            )}
          </div>
          {check.isError ? (
            <div
              role="alert"
              className="rounded-md border border-blunder/28 bg-blunder/5 px-3 py-2.5"
            >
              <p className="text-data text-blunder">
                <Trans>That binary could not be started.</Trans>
              </p>
              <p className="mt-1 font-mono text-label leading-[1.5] break-words text-blunder/80">
                {check.error.message}
              </p>
            </div>
          ) : check.isSuccess ? (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-md border border-good/30 bg-good/8 px-3 py-2"
            >
              <Check className="size-3.5 flex-none text-good" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-data text-good">
                {check.data.name ?? t`unnamed engine`}
              </span>
              <span className="font-mono text-label text-good/70 tabular">
                <Plural
                  value={check.data.options?.length ?? 0}
                  one="# option"
                  other="# options"
                />
              </span>
            </div>
          ) : null}
          <p className="text-label text-dim">
            {inBrowser
              ? t`The build ships with Blunderbase and is loaded by the tab itself. There is no file on any machine.`
              : remote
                ? t`A path on ${runnerName}, not here.`
                : engine.kind === 'maia'
                  ? t`A file, a command line with arguments, or a name on PATH. Probe starts it to check the path; a Maia model loads its network first, which takes a while.`
                  : t`A file, a command line with arguments, or a name on PATH. Probe starts it to check the path.`}
          </p>
        </div>
        {costFields.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {costFields.map(({ key, option, name: optionName, value }) => {
                const id = `engine-${engine.id}-cost-${key.toLowerCase()}`
                const problem = resolved.errors[optionName]
                return (
                  <div key={key} className="flex flex-col gap-1.5">
                    <Label htmlFor={id}>{key === 'Threads' ? t`Threads` : t`Hash`}</Label>
                    <Input
                      id={id}
                      value={value}
                      inputMode="numeric"
                      className="font-mono tabular"
                      aria-invalid={problem !== undefined}
                      placeholder={option?.default || undefined}
                      disabled={!option}
                      title={
                        option
                          ? undefined
                          : probe.isFetching
                            ? t`Probing the binary`
                            : probe.isError
                              ? t`The binary could not be probed.`
                              : t`This binary does not declare it`
                      }
                      onChange={(event) => setOption(optionName, event.target.value)}
                    />
                    <p className={cn('text-label', problem ? 'text-blunder' : 'text-dim')}>
                      {problem ?? (key === 'Threads' ? t`Per process` : t`MB per process`)}
                    </p>
                  </div>
                )
              })}
            </div>
            <p className="text-label leading-[1.5] text-dim">
              <Trans>
                They are what one process of this engine costs. How many processes run at once
                is set on{' '}
                <TextLink to={machineHref('local')} placement="inline">
                  {localName}
                </TextLink>
                .
              </Trans>
            </p>
          </div>
        ) : null}
      </Section>

      <button
        type="button"
        aria-expanded={moreSettings}
        onClick={() => setMoreSettings((open) => !open)}
        className={cn('flex w-full items-center gap-2.5 border-t border-hairline px-3.5 py-3 text-left', ROW)}
      >
        <span className="text-label font-medium text-soft">
          <Trans>More settings</Trans>
        </span>
        <span className="text-label text-dim">
          <Trans>UCI options and test runs</Trans>
        </span>
        <div className="flex-1" />
        <ChevronRight
          className={cn('size-3.5 text-faint transition-transform', moreSettings && 'rotate-90')}
          aria-hidden
        />
      </button>

      {moreSettings ? (
        <>
          <Section
            title={t`UCI options`}
            aside={
              remote ? null : (
                <div className="flex items-center gap-2">
                  {probe.isFetching ? (
                    <span className="text-label text-dim">{t`probing…`}</span>
                  ) : probe.isSuccess ? (
                    <span className="font-mono text-label text-dim">
                      {probe.data.name ?? t`unnamed`}
                      {probe.data.author ? ` · ${probe.data.author.split('(')[0]!.trim()}` : ''}
                    </span>
                  ) : null}
                </div>
              )
            }
          >
            {remote ? (
              <p className="rounded-md border border-dashed border-edge-strong px-3 py-4 text-center text-data text-dim">
                <Trans>Options come from the runner&rsquo;s own probe.</Trans>
              </p>
            ) : probe.isFetching && !probe.data ? (
              <div className="flex flex-col gap-2" data-testid="probe-loading">
                {[0, 1, 2].map((row) => (
                  <Skeleton key={row} className="h-8 w-full" />
                ))}
              </div>
            ) : probe.isError ? (
              <div className="rounded-md border border-blunder/28 bg-blunder/5 px-3 py-2.5">
                <p className="text-data text-blunder">
                  <Trans>The binary could not be probed.</Trans>
                </p>
                <p className="mt-1 font-mono text-label leading-[1.5] text-blunder/80">
                  {probe.error.message}
                </p>
              </div>
            ) : !probe.data ? (
              <p className="rounded-md border border-dashed border-edge-strong px-3 py-4 text-center text-data text-dim">
                {engine.kind === 'maia'
                  ? t`Probing a Maia model loads its network first, which takes a while — press Probe beside the path when you want to edit its options.`
                  : t`Press Probe beside the path to read what this binary declares.`}
              </p>
            ) : (
              <OptionsEditor
                declared={declared}
                draft={draft}
                errors={resolved.errors}
                onChange={setDraft}
              />
            )}
          </Section>

          {remote ? (
            <Section title={t`Test run`}>
              <p className="text-label leading-[1.6] text-dim">
                {inBrowser ? (
                  <Trans>
                    A test run starts a binary on this host. This engine has none — it runs{' '}
                    <span className="font-medium text-soft">{whereItRuns}</span>.
                  </Trans>
                ) : (
                  <Trans>
                    A test run starts the binary here;{' '}
                    <span className="font-mono text-soft">{enginePath}</span> is a path on{' '}
                    <span className="font-medium text-soft">{runnerName}</span>.
                  </Trans>
                )}
              </p>
            </Section>
          ) : (
            <Section title={t`Test run`}>
              <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_5.625rem_4.375rem]">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`engine-${engine.id}-fen`}>
                    <Trans>Position</Trans>
                  </Label>
                  <Input
                    id={`engine-${engine.id}-fen`}
                    value={fen}
                    spellCheck={false}
                    className="font-mono"
                    placeholder={t`starting position`}
                    onChange={(event) => setFen(event.target.value)}
                  />
                </div>
                {engine.kind === 'maia' ? (
                  <div className="col-span-2 flex flex-col gap-1.5">
                    <Label htmlFor={`engine-${engine.id}-ratings`}>
                      <Trans>Ratings</Trans>
                    </Label>
                    <Input
                      id={`engine-${engine.id}-ratings`}
                      value={ratings}
                      className="font-mono"
                      placeholder="1500 1900"
                      onChange={(event) => setRatings(event.target.value)}
                    />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`engine-${engine.id}-nodes`}>
                        <Trans>Nodes</Trans>
                      </Label>
                      <Input
                        id={`engine-${engine.id}-nodes`}
                        value={nodes}
                        inputMode="numeric"
                        className="font-mono"
                        onChange={(event) => setNodes(event.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`engine-${engine.id}-multipv`}>
                        <Trans>Lines</Trans>
                      </Label>
                      <Input
                        id={`engine-${engine.id}-multipv`}
                        value={multipv}
                        inputMode="numeric"
                        className="font-mono"
                        onChange={(event) => setMultipv(event.target.value)}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="flex-1 text-label text-dim">
                  <Trans>
                    Runs whether the engine is enabled or not — the point of the button is to
                    decide.
                  </Trans>
                </span>
                {/* Secondary: the detail's one primary is Save changes in its footer. */}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={locked || testRun.isPending}
                  onClick={run}
                >
                  {testRun.isPending ? (
                    <Loader2 className="animate-spin" aria-hidden />
                  ) : (
                    <Play aria-hidden />
                  )}
                  <Trans>Test run</Trans>
                </Button>
              </div>

              {testRun.isError ? (
                <div className="rounded-md border border-blunder/28 bg-blunder/5 px-3 py-2.5">
                  <p className="text-data text-blunder">
                    <Trans>The engine did not answer.</Trans>
                  </p>
                  <p className="mt-1 font-mono text-label leading-[1.5] text-blunder/80">
                    {testRun.error.message}
                  </p>
                </div>
              ) : null}
              {testRun.data ? <SampleResult sample={testRun.data} /> : null}
            </Section>
          )}
        </>
      ) : null}

      {/* The footer carries a sentence and up to two buttons; below `md` it wraps. */}
      <div className="mt-auto flex items-center gap-2 border-t border-hairline px-3.5 py-2.5 max-md:flex-wrap max-md:justify-end">
        {remote ? (
          // Removing the row would delete an advertisement the runner recreates on its next
          // connection. Revoking the runner in the section below is the honest way out. The
          // name is the owner's, so it is saved here like any other engine's.
          <>
            <p className="min-w-0 flex-1 text-label leading-[1.6] text-dim">
              {update.isError ? (
                <span className="text-blunder">{update.error.message}</span>
              ) : inBrowser ? (
                <Trans>
                  The name is the one thing editable here. This row belongs to a browser tab —
                  uninstall it, or revoke the runner, under{' '}
                  <TextLink to={hostHref} placement="inline">
                    {hostName}
                  </TextLink>
                  .
                </Trans>
              ) : (
                <Trans>
                  The name is the one thing editable here. Change everything else in{' '}
                  <span className="font-mono text-soft">runner.yaml</span> on {runnerName}, or
                  open{' '}
                  <TextLink to={hostHref} placement="inline">
                    {runnerName}
                  </TextLink>{' '}
                  to revoke it.
                </Trans>
              )}
            </p>
            <Button
              type="button"
              size="sm"
              disabled={!renamed || update.isPending}
              title={!renamed ? t`Nothing has changed` : undefined}
              onClick={save}
            >
              {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              <Trans>Save changes</Trans>
            </Button>
          </>
        ) : confirmDelete ? (
          <>
            <span className="flex-1 text-label text-blunder">
              <Trans>Remove {engineName}? Analysis already stored keeps its runs.</Trans>
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setConfirmDelete(false)}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate(engine.id)}
            >
              <Trans context="button">Remove</Trans>
            </Button>
          </>
        ) : (
          <>
            {/* The red outline, first in the footer and away from Save: it only asks, and
                the filled red is its confirm. */}
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 aria-hidden />
              <Trans context="button">Remove engine…</Trans>
            </Button>
            {update.isError ? (
              <span className="min-w-0 flex-1 truncate text-label text-blunder" title={update.error.message}>
                {update.error.message}
              </span>
            ) : (
              <div className="flex-1" />
            )}
            {blocked ? (
              <span className="text-label text-blunder">
                <Trans>Fix the options above first</Trans>
              </span>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={!dirty || blocked || update.isPending}
              title={
                blocked
                  ? t`Fix the options above first`
                  : !dirty
                    ? t`Nothing has changed`
                    : undefined
              }
              onClick={save}
            >
              {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              <Trans>Save changes</Trans>
            </Button>
          </>
        )}
      </div>
      {remove.isError ? (
        <p className="px-3.5 pb-2.5 text-label text-blunder">{remove.error.message}</p>
      ) : null}
    </div>
  )
}

/**
 * Whether this host is the browser runner installed *here*, so the card can say "in this
 * browser" rather than name a tab the owner is not looking at.
 *
 * Read from the stored credential rather than from anything the server said: only this
 * browser knows which runner id it holds a token for, and a second browser looking at the
 * same deployment sees the same row and must not claim it.
 */
function installedHere(host: EngineHost | undefined): boolean {
  if (!host || host.runnerId === null) return false
  return readCredential()?.runnerId === host.runnerId
}
