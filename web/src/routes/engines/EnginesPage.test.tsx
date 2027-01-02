import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import type { EngineResponse } from '@/lib/api/types'
import { hostByEngineId } from '@/lib/engines/hosts'
import { RuntimeCapabilitiesProvider } from '@/lib/runtime/RuntimeCapabilitiesProvider'
import { ChromeActions } from '@/test/chrome'

import { EngineDetail } from './EngineDetail'
import { EnginesPage } from './EnginesPage'
import {
  FakeSocket,
  MAIA,
  PROBE,
  ROLES,
  SETTINGS,
  SF_REMOTE,
  STOCKFISH,
  memoryStorage,
  release,
  remoteEngine,
  requestedPaths,
  resetRelease,
  role,
  roles,
  runner,
  runnersStatus,
  stubFetch,
} from './engines.fixtures'

/** Where the page has put the selection, for a case about the address. */
function Where() {
  const location = useLocation()
  return <span data-testid="where">{`${location.pathname}${location.search}`}</span>
}

function renderPage(ui: ReactNode = <EnginesPage />, at = '/settings/engines') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[at]}>
        {ui}
        <ChromeActions />
        <Where />
      </MemoryRouter>
    </Providers>,
  )
}

const LOCAL_ONLY = { password_auth: false, mcp: false, remote_runners: false, read_only: false }

/** The list beside the pane: machines, and the engines under each. */
async function list() {
  return screen.findByRole('navigation', { name: 'Machines and engines' })
}

/** Selects an item in the list by the name it starts with. */
async function pick(name: string) {
  const row = await within(await list()).findByRole('button', { name: new RegExp(`^${name}`) })
  await userEvent.click(row)
}

async function openMoreSettings(name: string) {
  await pick(name)
  await userEvent.click(await screen.findByRole('button', { name: /More settings/ }))
}

/** The four reads the page makes, with one local Stockfish on four threads. */
const ROUTES = {
  '/api/engines': [{ ...STOCKFISH, options: { Threads: 4, Hash: 8192 } }],
  '/api/engines/roles': ROLES,
  '/api/engines/probe': PROBE,
  '/api/settings': SETTINGS,
  '/api/runners/status': runnersStatus(),
}

beforeEach(() => {
  resetRelease()
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('WebSocket', FakeSocket as unknown as typeof WebSocket)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('EnginesPage — what runs what', () => {
  it('says in the backend’s own words why an assigned role cannot run', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    // Verbatim: it is the sentence an analysis run would fail with, and rewording it here would
    // make the two look like two different problems.
    expect(
      await screen.findByText("'sf-remote' runs on 'gpu-box', which is not connected"),
    ).toBeInTheDocument()
  })

  it('lists no Maia and no role for one while Maia is switched off', async () => {
    stubFetch({
      ...ROUTES,
      '/api/engines': [STOCKFISH, MAIA],
      '/api/settings': { ...SETTINGS, maia_enabled: 0 },
    })
    renderPage()

    expect(await screen.findByLabelText('Analysis')).toBeInTheDocument()
    expect(await within(await list()).findByRole('button', { name: /^stockfish/i })).toBeInTheDocument()
    expect(screen.queryByLabelText('Human moves')).not.toBeInTheDocument()
    expect(within(await list()).queryByRole('button', { name: /^maia3/ })).not.toBeInTheDocument()
  })

  it('offers one picker per role, each saying what the job is', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, MAIA],
      '/api/engines/roles': roles(
        role({
          role: 'human',
          engine_id: 2,
          engine_name: 'maia3',
          available: true,
          configured: true,
          reason: null,
        }),
      ),
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    expect(await screen.findByText('What runs what')).toBeInTheDocument()
    expect(screen.getByLabelText<HTMLSelectElement>('Analysis')).toHaveValue('7')
    expect(screen.getByLabelText<HTMLSelectElement>('Human moves')).toHaveValue('2')
    expect(
      screen.getByText('Goes over every imported game, and is what Analyse game opens on.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Says what a player at your level would have played.'),
    ).toBeInTheDocument()
  })

  it('offers a role only the engines whose kind can serve it, named alone on one machine', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, MAIA],
      '/api/engines/roles': roles(
        role({
          role: 'analysis',
          engine_id: 1,
          engine_name: 'stockfish',
          available: true,
          configured: true,
          reason: null,
        }),
      ),
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    const analysis = await screen.findByLabelText<HTMLSelectElement>('Analysis')
    // Every engine is on this machine, so naming the machine beside each would say nothing.
    await waitFor(() =>
      expect([...analysis.options].map((option) => option.text)).toEqual([
        'Nothing assigned',
        'stockfish',
      ]),
    )
    // A human-move model answers with a policy rather than a search, so it is not offered
    // for analysis; the backend refuses it, and a dropdown offering it offers a refusal.
    const human = screen.getByLabelText<HTMLSelectElement>('Human moves')
    expect([...human.options].map((option) => option.text)).toEqual(['Nothing assigned', 'maia3'])
  })

  it('names the machine beside each engine once engines live on more than one', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, SF_REMOTE],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
      ]),
    })
    renderPage()

    const analysis = await screen.findByLabelText<HTMLSelectElement>('Analysis')
    await waitFor(() =>
      expect([...analysis.options].map((option) => option.text)).toEqual([
        'Nothing assigned',
        'stockfish · This server or PC',
        'sf-remote · gpu-box',
      ]),
    )
  })

  it('keeps an engine that cannot run the role as the selected option', async () => {
    // `sf-remote` is on a machine that is away. It is still what is stored, and a select
    // showing something else would be lying about the assignment.
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    const analysis = await screen.findByLabelText<HTMLSelectElement>('Analysis')
    expect(analysis).toHaveValue('7')
    expect([...analysis.options].map((option) => option.text)).toContain('sf-remote')
  })

  it('writes one role and leaves the other out of the body', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await userEvent.selectOptions(await screen.findByLabelText('Analysis'), '1')

    await waitFor(() => expect(requestedPaths(fetchMock)).toContain('/api/engines/roles'))
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    // Absence means "leave alone": saving one dropdown must not clear the other.
    expect(JSON.parse(String(put[1]?.body))).toEqual({ analysis: 1 })
  })

  it('says in the form why an assignment was refused', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      'PUT /api/engines/roles': {
        status: 422,
        body: { error: 'invalid_engine', detail: 'no engine with id 1 to assign to the analysis role' },
      },
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await userEvent.selectOptions(await screen.findByLabelText('Analysis'), '1')

    // It is a form, so it owns its errors: the refusal is read beside the select that
    // caused it, not in a toast that has gone by the time the owner looks up.
    expect(
      await screen.findByText('no engine with id 1 to assign to the analysis role'),
    ).toBeInTheDocument()
    // And the select is back to what is actually stored.
    expect(screen.getByLabelText<HTMLSelectElement>('Analysis')).toHaveValue('7')
  })

  it('says calmly, not in red, that a deployment simply has no human-move model', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    expect(await screen.findByText('no engine is assigned to human moves')).toBeInTheDocument()
    // A role that was chosen and cannot run is a fault and gets the red dot; one nobody has
    // chosen yet is a deployment with one fewer column, and gets neither.
    expect(screen.getByLabelText('not set up')).toBeInTheDocument()
  })

  it('says when Maia is on another machine than the analysis engine', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, MAIA],
      '/api/engines/roles': roles(
        role({
          role: 'human',
          engine_id: 2,
          engine_name: 'maia3',
          available: true,
          configured: true,
          reason: null,
          apart: true,
        }),
      ),
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    expect(
      await screen.findByText(/maia3 is not on the same machine as the analysis engine/),
    ).toBeInTheDocument()
  })

  it('reports a model that is switched off as a fault, unlike one nobody chose', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, { ...MAIA, enabled: false }],
      '/api/engines/roles': roles(
        role({
          role: 'human',
          engine_id: 2,
          engine_name: 'maia3',
          configured: true,
          reason: "'maia3' is assigned to human moves and is switched off",
        }),
      ),
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    // The card says only that the engine cannot run; the sentence is on the engine.
    const why = await screen.findByRole('link', { name: 'See why on the engine' })
    expect(why).toHaveAttribute('href', '/settings/engines?engine=2')
    expect(why.closest('p')).toHaveTextContent(/^maia3 cannot run\./)
    expect(screen.queryByText(/is switched off/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText('not set up')).not.toBeInTheDocument()

    await userEvent.click(why)
    expect(await screen.findByTestId('engine-problem')).toHaveTextContent(
      "'maia3' is assigned to human moves and is switched off",
    )
  })

  it('shows a missing binary on the engine itself, assigned to a role or not', async () => {
    const problem = "the model for 'maia3' is no longer at /opt/maia3/bin/maia3-5m"
    stubFetch({
      // Assigned to nothing: the fault is the engine's own, with no role to report it.
      '/api/engines': [STOCKFISH, { ...MAIA, problem }],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage(<EnginesPage />, '/settings/engines?engine=2')

    expect(await screen.findByTestId('engine-problem')).toHaveTextContent(problem)
    // The pane's state is no longer a green "On" over an engine that cannot start.
    const pane = await screen.findByTestId('engine-pane')
    await waitFor(() => expect(within(pane).getByText('Not found')).toBeInTheDocument())
    expect(within(pane).queryByText('On')).not.toBeInTheDocument()
  })
})

describe('EnginesPage — the list', () => {
  it('lists each machine with the engines on it, local first, then this browser and runners', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, SF_REMOTE],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
      ]),
    })
    renderPage()

    await within(await list()).findByRole('button', { name: /^gpu-box/ })
    const names = within(await list())
      .getAllByRole('button')
      .map((button) => button.textContent ?? '')
    // `sf-remote` holds the analysis role, and says so on its row.
    expect(names).toEqual([
      // At rest a machine is its name; one that is working says how much.
      'This server or PC',
      'stockfish',
      'This browser',
      'gpu-box2 running',
      'sf-remoteAnalysis',
    ])
  })

  it('marks an engine with the role it holds, and a switched-off one as off', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, { ...MAIA, enabled: false }],
      '/api/engines/roles': roles(
        role({
          role: 'analysis',
          engine_id: 1,
          engine_name: 'stockfish',
          available: true,
          configured: true,
          reason: null,
        }),
      ),
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    const nav = await list()
    const stockfish = await within(nav).findByRole('button', { name: /^stockfish/ })
    expect(within(stockfish).getByText('Analysis')).toBeInTheDocument()
    const maia = within(nav).getByRole('button', { name: /^maia3/ })
    expect(within(maia).getByText('off')).toBeInTheDocument()
    // An engine with no role says nothing more than its name: no em dash, no chip.
    expect(within(stockfish).queryByText('off')).not.toBeInTheDocument()
  })

  it('opens on the local machine, marked as the current item', async () => {
    stubFetch(ROUTES)
    renderPage()

    expect(await screen.findByRole('heading', { name: 'This server or PC' })).toBeInTheDocument()
    expect(within(await list()).getByRole('button', { name: /^This server or PC/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('Runs at once')).toBeInTheDocument()
  })

  it('keeps the selection in the address, and lands on it again from a link', async () => {
    stubFetch(ROUTES)
    renderPage()

    await pick('stockfish')
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/engines?engine=1')
    expect(await screen.findByLabelText('Path')).toHaveValue(STOCKFISH.path)
  })

  it('opens the item a link names', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([runner({ id: 3, name: 'gpu-box' })]),
    })
    renderPage(<EnginesPage />, '/settings/engines?machine=3')

    expect(await screen.findByRole('heading', { name: 'gpu-box' })).toBeInTheDocument()
    expect(within(await list()).getByRole('button', { name: /^gpu-box/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  it('says when a runner limits itself to less than the number set for it', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', slots: 2, slots_configured: 8, busy: 1, free_slots: 1 }),
      ]),
    })
    renderPage(<EnginesPage />, '/settings/engines?machine=3')

    const pane = within(await screen.findByTestId('runner-pane'))
    expect(pane.getByText('1 of 2 in use')).toBeInTheDocument()
    expect(
      pane.getByText(
        'Set to 8, but the runner itself allows only 2. Raise slots in its runner.yaml and restart it.',
      ),
    ).toBeInTheDocument()

    // The box holds the owner's number, not the one the runner leaves of it.
    await userEvent.click(pane.getByRole('button', { name: 'Edit gpu-box' }))
    expect(pane.getByLabelText('Runs at once')).toHaveValue('8')
  })

  it('writes a new number for a runner, and refuses none at all or too many', async () => {
    const fetchMock = stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', slots: 4, slots_configured: 4 }),
      ]),
      '/api/runners/3': runner({ id: 3, name: 'gpu-box', slots: 6, slots_configured: 6 }),
    })
    renderPage(<EnginesPage />, '/settings/engines?machine=3')

    const pane = within(await screen.findByTestId('runner-pane'))
    expect(pane.queryByText(/the runner itself allows only/)).toBeNull()
    await userEvent.click(pane.getByRole('button', { name: 'Edit gpu-box' }))
    const box = pane.getByLabelText('Runs at once')
    await userEvent.clear(box)
    const save = pane.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute('title', 'A runner takes 1 to 64 jobs at once')
    await userEvent.type(box, '65')
    expect(save).toBeDisabled()

    await userEvent.clear(box)
    await userEvent.type(box, '6')
    await userEvent.click(save)
    await waitFor(() =>
      expect(
        fetchMock.mock.calls
          .filter(([, init]) => init?.method === 'PATCH')
          .map(([, init]) => JSON.parse(String(init?.body))),
      ).toEqual([{ slots: 6 }]),
    )
  })

  it('still renames a runner whose number was set before there was a most', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', slots: 100, slots_configured: 100 }),
      ]),
    })
    renderPage(<EnginesPage />, '/settings/engines?machine=3')

    const pane = within(await screen.findByTestId('runner-pane'))
    await userEvent.click(pane.getByRole('button', { name: 'Edit gpu-box' }))
    await userEvent.type(pane.getByLabelText('Name'), '-2')
    expect(pane.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('falls back to the local machine for an item that does not exist', async () => {
    stubFetch(ROUTES)
    renderPage(<EnginesPage />, '/settings/engines?engine=99')

    expect(await screen.findByRole('heading', { name: 'This server or PC' })).toBeInTheDocument()
  })

  it('calls this machine a computer, alone, when remote runners are unavailable', async () => {
    stubFetch(ROUTES)
    renderPage(
      <RuntimeCapabilitiesProvider capabilities={LOCAL_ONLY}>
        <EnginesPage />
      </RuntimeCapabilitiesProvider>,
    )
    expect(await screen.findByRole('heading', { name: 'This computer' })).toBeInTheDocument()
    expect(screen.queryByText('This server or PC')).not.toBeInTheDocument()
    expect(screen.queryByText('Where Blunderbase runs')).not.toBeInTheDocument()
    expect(screen.queryByText('This browser')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /remote runner/i })).not.toBeInTheDocument()
  })
})

describe('EnginesPage — the local machine', () => {
  it('says where Blunderbase runs among other machines, and shows this browser beside it', async () => {
    stubFetch(ROUTES)
    renderPage()
    expect(await screen.findByText('Where Blunderbase runs')).toBeInTheDocument()
    expect(within(await list()).getByRole('button', { name: /^This browser/ })).toBeInTheDocument()
    expect(screen.queryByText('queue only')).not.toBeInTheDocument()
  })

  it('says nothing can be analysed when no engine is registered', async () => {
    stubFetch({
      '/api/engines': [],
      '/api/engines/roles': roles(role({ role: 'analysis' })),
      '/api/settings': SETTINGS,
      '/api/runners/status': runnersStatus([], { engines: [] }),
    })
    renderPage()

    expect(await screen.findByText('No engines are registered.')).toBeInTheDocument()
  })

  it('weighs the one cap against the cores, and names the engine that makes it heavy', async () => {
    stubFetch(ROUTES)
    renderPage()
    const budget = await screen.findByTestId('core-budget')
    // Six runs of the four-thread Stockfish: 24 threads on 8 cores. With correspondence on,
    // every slot is priced at the heaviest engine a search could hold, and it says that too.
    await waitFor(() => expect(budget).toHaveTextContent(/heaviest engine a search could hold/))
    expect(budget).toHaveTextContent('6 at once × 4 threads = 24 threads · 8 cores')
    expect(budget).toHaveTextContent(
      'At full load, more threads than cores. Lower the number, or the threads of stockfish.',
    )
    // The fix is one link away, on this page: the engine whose threads set the price.
    const link = within(budget).getByRole('link', { name: 'stockfish' })
    expect(link).toHaveAttribute('href', '/settings/engines?engine=1')
    await userEvent.click(link)
    expect(await screen.findByLabelText<HTMLInputElement>('Threads')).toHaveValue('4')
  })

  it('follows the box as it is typed, before anything is saved', async () => {
    stubFetch(ROUTES)
    renderPage()
    const budget = await screen.findByTestId('core-budget')
    await waitFor(() => expect(budget).toHaveTextContent('6 at once'))
    await userEvent.type(screen.getByLabelText('Runs at once'), '1')
    expect(budget).toHaveTextContent('1 at once × 4 threads = 4 threads')
    expect(budget).toHaveTextContent(/everything fits/)
  })

  it('saves the cap as part of the whole record', async () => {
    const fetchMock = stubFetch({
      ...ROUTES,
      'PUT /api/settings': { ...SETTINGS, analysis_concurrency: 2 },
    })
    renderPage()
    await userEvent.type(await screen.findByLabelText('Runs at once'), '2')
    await userEvent.click(screen.getByRole('button', { name: /^Save$/ }))

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true),
    )
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    // A PUT is a replace: every other key rides along untouched.
    const body = JSON.parse(String(put[1]?.body))
    expect(body).toMatchObject({
      analysis_concurrency: 2,
      correspondence_enabled: 1,
      maia_elos: [2000],
    })
    expect(body).not.toHaveProperty('correspondence_slots')
  })

  it('counts the searches among the slots in use', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([], { busy: 1, streams: 0, searches: 2 }),
    })
    renderPage()
    expect(await screen.findByText('3 of 6 in use · 2 searching')).toBeInTheDocument()
    expect(within(await list()).getByRole('button', { name: 'This server or PC3 running' })).toBeInTheDocument()
  })

  it('never asks for a restart over the cap', async () => {
    stubFetch({
      ...ROUTES,
      '/api/settings': { ...SETTINGS, analysis_concurrency: 3 },
      '/api/runners/status': runnersStatus([], {
        slots: 6,
        slots_source: 'setting',
        slots_configured: 3,
      }),
    })
    renderPage()
    expect(await screen.findByLabelText('Runs at once')).toBeInTheDocument()
    expect(screen.queryByText(/until the server restarts/)).not.toBeInTheDocument()
  })

  it('shows the cap read-only when the environment pins it', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([], { slots_source: 'env', slots_configured: 6 }),
    })
    renderPage()
    const queue = await screen.findByLabelText<HTMLInputElement>('Runs at once')
    expect(queue).toHaveAttribute('readonly')
    expect(queue).toHaveValue('6')
    expect(screen.getByText('Set by BLUNDERBASE_ANALYSIS_CONCURRENCY')).toBeInTheDocument()
  })

  it('prices the queue without the searches while correspondence mode is off', async () => {
    stubFetch({ ...ROUTES, '/api/settings': { ...SETTINGS, correspondence_enabled: 0 } })
    renderPage()
    const budget = await screen.findByTestId('core-budget')
    await waitFor(() =>
      expect(budget).toHaveTextContent('6 at once × 4 threads = 24 threads · 8 cores'),
    )
    expect(budget).not.toHaveTextContent(/search could hold/)
  })

  it('lists the engines here with their threads, each a way to its editor', async () => {
    stubFetch(ROUTES)
    renderPage()
    // The engines-here line, and the budget's warning naming the same engine.
    const links = await screen.findAllByRole('link', { name: 'stockfish' })
    expect(links).toHaveLength(2)
    for (const link of links) expect(link).toHaveAttribute('href', '/settings/engines?engine=1')
    expect(screen.getByText('4 threads')).toBeInTheDocument()
  })
})

describe('EnginesPage — an engine', () => {
  it('heads the pane with its kind and the machine it runs on, as a link', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, MAIA],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await pick('maia3')
    expect(await screen.findByRole('heading', { name: 'maia3' })).toBeInTheDocument()
    // Not `UCI`/`Maia`: the distinction an owner makes is normal engine versus
    // plays-like-a-person.
    expect(screen.getByText('Human')).toBeInTheDocument()
    expect(screen.queryByText('UCI')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'This server or PC' })).toHaveAttribute(
      'href',
      '/settings/engines',
    )
  })

  it('says an engine that holds no role is assigned to nothing', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, { ...SF_REMOTE, id: 4, name: 'sf-spare', label: 'sf-spare' }],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await pick('sf-spare')
    expect(await screen.findByTitle('Assigned to nothing right now')).toHaveTextContent('—')
  })

  it('keeps paths off the list, where they cannot be edited anyway', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH, MAIA],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await pick('stockfish')
    expect(await screen.findByLabelText<HTMLInputElement>('Path')).toHaveValue(STOCKFISH.path)
    expect(screen.queryByText(STOCKFISH.path)).not.toBeInTheDocument()
    expect(screen.queryByText(MAIA.path)).not.toBeInTheDocument()
  })

  it('renames a local engine by its display name and lists it by that name', async () => {
    const named = { ...STOCKFISH, display_name: 'Desk Fish', label: 'Desk Fish' }
    const fetchMock = stubFetch({
      '/api/engines': [named],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
      'PATCH /api/engines/1': STOCKFISH,
    })
    renderPage()

    // The row reads by its label; the identity is the field's placeholder and its mono ID.
    await pick('Desk Fish')
    const field = await screen.findByLabelText<HTMLInputElement>('Name')
    expect(field).toHaveValue('Desk Fish')
    expect(field).toHaveAttribute('placeholder', 'stockfish')
    expect(screen.getByText('stockfish', { selector: '.font-mono' })).toBeInTheDocument()

    // Emptied, it goes back to the ID: the identity itself is never sent.
    await userEvent.clear(field)
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true),
    )
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')!
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ display_name: null })
  })

  it('edits threads beside the name, and refuses a value the engine would reject', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
      'PATCH /api/engines/1': { ...STOCKFISH, options: { Threads: 8 } },
    })
    renderPage()

    await pick('stockfish')
    const threads = await screen.findByLabelText<HTMLInputElement>('Threads')
    // It waits for the probe to say what the binary declares, as the options list does.
    await waitFor(() => expect(threads).toBeEnabled())
    // This binary declares no Hash, so that field takes nothing.
    expect(screen.getByLabelText('Hash')).toBeDisabled()

    const save = screen.getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()

    await userEvent.type(threads, '9000')
    expect(await screen.findByText('at most 1024')).toBeInTheDocument()
    expect(save).toBeDisabled()
    expect(screen.getByText('Fix the options above first')).toBeInTheDocument()

    await userEvent.clear(threads)
    await userEvent.type(threads, '8')
    await waitFor(() => expect(save).toBeEnabled())
    await userEvent.click(save)
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true),
    )
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')!
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ options: { Threads: 8 } })
  })

  it('shares one draft between the threads field and the options list', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await openMoreSettings('stockfish')
    const [field, option] = await screen.findAllByLabelText<HTMLInputElement>('Threads')
    await waitFor(() => expect(field).toBeEnabled())
    await userEvent.type(field!, '6')
    // Typed at the top, shown in the list: one value, not two to keep in step.
    expect(option).toHaveValue('6')
    // The driver sets MultiPV per analysis, so it is shown but not editable.
    expect(screen.queryByLabelText('MultiPV')).not.toBeInTheDocument()
    expect(screen.getByText('set per analysis')).toBeInTheDocument()
  })

  it('surfaces a probe that failed instead of an empty option list', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus(),
      '/api/engines/probe': {
        status: 422,
        body: {
          error: 'engine_probe_failed',
          detail: '/opt/homebrew/bin/stockfish is not a usable uci engine: no handshake',
        },
      },
    })
    renderPage()

    await openMoreSettings('stockfish')
    expect(await screen.findByText('The binary could not be probed.')).toBeInTheDocument()
    expect(
      screen.getByText('/opt/homebrew/bin/stockfish is not a usable uci engine: no handshake'),
    ).toBeInTheDocument()
    // Nothing to validate against, so the cost fields take nothing either.
    expect(screen.getAllByLabelText('Threads')[0]).toBeDisabled()
  })

  it('probes the path as typed, beside the field, without opening More settings', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [MAIA],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus(),
      '/api/engines/probe': PROBE,
    })
    renderPage()
    await pick('maia3')

    // A Maia model is not probed by itself, so nothing has been asked yet.
    const probe = await screen.findByRole('button', { name: 'Probe' })
    await waitFor(() => expect(probe).toBeEnabled())
    expect(requestedPaths(fetchMock)).not.toContain('/api/engines/probe')

    const path = screen.getByLabelText('Path')
    await userEvent.clear(path)
    await userEvent.type(path, '/opt/maia3/bin/maia3-5m')
    await userEvent.click(probe)

    const answer = await screen.findByRole('status')
    expect(answer).toHaveTextContent(PROBE.name)
    const sent = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/engines/probe'))!
    // What is in the field, not what is stored: the check comes before the save.
    expect(JSON.parse(String(sent[1]?.body))).toEqual({
      path: '/opt/maia3/bin/maia3-5m',
      kind: 'maia',
    })

    // Typing again drops an answer that was about the old text.
    await userEvent.type(path, 'x')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says why beside the path when what is typed there does not start', async () => {
    stubFetch({
      '/api/engines': [MAIA],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus(),
      '/api/engines/probe': {
        status: 422,
        body: { error: 'engine_probe_failed', detail: '/models/maia-1500.pb.gz: no such file' },
      },
    })
    renderPage()
    await pick('maia3')

    const probe = await screen.findByRole('button', { name: 'Probe' })
    await waitFor(() => expect(probe).toBeEnabled())
    await userEvent.click(probe)

    expect(await screen.findByText('That binary could not be started.')).toBeInTheDocument()
    expect(screen.getByText('/models/maia-1500.pb.gz: no such file')).toBeInTheDocument()
  })

  it('runs the engine on one position and shows what it said', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus(),
      '/api/engines/probe': PROBE,
      '/api/engines/1/test-run': {
        engine_id: 1,
        engine_name: 'stockfish',
        kind: 'uci',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        elapsed_ms: 412,
        depth: 18,
        nodes: 200_000,
        cp: 31,
        mate: null,
        best_move: { uci: 'e2e4', san: 'e4' },
        lines: [{ multipv: 1, cp: 31, mate: null, pv: ['e2e4', 'e7e5'] }],
      },
    })
    renderPage()

    await openMoreSettings('stockfish')
    await userEvent.click(await screen.findByRole('button', { name: 'Test run' }))

    expect(await screen.findByText('412 ms')).toBeInTheDocument()
    // The headline eval and the one line it came from.
    expect(screen.getAllByText('+0.31')).toHaveLength(2)
    expect(screen.getByText('e4')).toBeInTheDocument()
    expect(screen.getByText('e2e4 e7e5')).toBeInTheDocument()
  })

  it('closes advanced settings without closing the engine', async () => {
    stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await openMoreSettings('stockfish')
    expect(await screen.findAllByLabelText('Threads')).toHaveLength(2)
    expect(screen.getByRole('button', { name: /More settings/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: /More settings/ }))

    expect(screen.getAllByLabelText('Threads')).toHaveLength(1)
    expect(screen.getByLabelText('Path')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /More settings/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })
})

describe('EnginesPage — engines on other machines', () => {
  it('shows a runner-bound engine as read-only, and never probes its remote path', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [SF_REMOTE],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
      ]),
    })
    renderPage()

    await openMoreSettings('sf-remote')
    expect(await screen.findByText(/rewritten every time it connects/)).toBeInTheDocument()
    expect(screen.getByText(/Options come from the runner.s own probe\./)).toBeInTheDocument()
    expect(screen.getByLabelText<HTMLInputElement>('Path')).toHaveAttribute('readonly')
    // Threads and hash are the runner's yaml's, not fields here.
    expect(screen.queryByLabelText('Hash')).not.toBeInTheDocument()
    // The name is the owner's and stays editable; with nothing typed there is nothing to save.
    expect(screen.getByLabelText<HTMLInputElement>('Name')).not.toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Test run' })).not.toBeInTheDocument()
    // Probing here would start whatever *this* host has at /usr/games/stockfish.
    await waitFor(() => expect(requestedPaths(fetchMock)).toContain('/api/runners/status'))
    expect(requestedPaths(fetchMock)).not.toContain('/api/engines/probe')
  })

  it('renames a runner-bound engine through its display name, and nothing else', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [SF_REMOTE],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
      ]),
      'PATCH /api/engines/7': { ...SF_REMOTE, display_name: 'Big box', label: 'Big box' },
    })
    renderPage()

    await pick('sf-remote')
    expect(await screen.findByText(/The name is the one thing editable here/)).toBeInTheDocument()
    const field = screen.getByLabelText<HTMLInputElement>('Name')
    // Empty with the identity as its placeholder, and the identity shown beside it.
    expect(field).toHaveValue('')
    expect(field).toHaveAttribute('placeholder', 'sf-remote')
    await userEvent.type(field, 'Big box')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true),
    )
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')!
    expect(String(patch[0]).split('?')[0]).toBe('/api/engines/7')
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ display_name: 'Big box' })
  })

  it('probes nothing while it is still unknown which machine an engine is on', async () => {
    // `/engines` is the lighter read and answers first; until `/runners/status` joins the
    // binding on, a runner-bound row is indistinguishable from a local one — and probing it
    // would spawn whatever *this* host has at a path that belongs to another machine.
    const fetchMock = stubFetch(
      {
        '/api/engines': [SF_REMOTE],
        '/api/engines/roles': ROLES,
        '/api/engines/probe': PROBE,
        '/api/runners/status': runnersStatus([
          runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
        ]),
      },
      ['/api/runners/status'],
    )
    renderPage(<EnginesPage />, '/settings/engines?engine=7')

    await userEvent.click(await screen.findByRole('button', { name: /More settings/ }))
    // The linked engine is up, on a row whose host is not known yet.
    expect(await screen.findByText(/not known yet/)).toBeInTheDocument()
    expect(screen.getByLabelText<HTMLInputElement>('Path')).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Probe' })).toBeDisabled()
    expect(requestedPaths(fetchMock)).not.toContain('/api/engines/probe')

    release()
    expect(await screen.findByText(/rewritten every time it connects/)).toBeInTheDocument()
    expect(requestedPaths(fetchMock)).not.toContain('/api/engines/probe')
  })

  it('sends a runner-owned engine’s owner to its machine instead of offering deletion', async () => {
    stubFetch({
      '/api/engines': [SF_REMOTE],
      '/api/engines/roles': ROLES,
      '/api/runners/status': runnersStatus([
        runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
      ]),
    })
    renderPage()

    await pick('sf-remote')
    expect(await screen.findByText(/to revoke it/)).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'gpu-box' })
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link).toHaveAttribute('href', '/settings/engines?machine=3')
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument()
  })
})

describe('EnginesPage — delete engine', () => {
  it('confirms before deleting, and cancels without sending anything', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/runners/status': runnersStatus(),
    })
    renderPage()

    await pick('stockfish')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove engine…' }))
    expect(
      await screen.findByText(/Remove stockfish\? Analysis already stored keeps its runs\./),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(/Analysis already stored keeps its runs\./)).not.toBeInTheDocument()
    expect(requestedPaths(fetchMock)).not.toContain('/api/engines/1')
  })

  it('deletes the engine on confirm and goes back to its machine', async () => {
    const fetchMock = stubFetch({
      '/api/engines': [STOCKFISH],
      '/api/engines/roles': ROLES,
      '/api/engines/probe': PROBE,
      '/api/settings': SETTINGS,
      '/api/runners/status': runnersStatus(),
      '/api/engines/1': { status: 200, body: { unqueued: 2 } },
    })
    renderPage()

    await pick('stockfish')
    // The red outline asks; the filled red in its place is the one that deletes.
    await userEvent.click(await screen.findByRole('button', { name: 'Remove engine…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(requestedPaths(fetchMock)).toContain('/api/engines/1'))
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/api/engines/1'))!
    expect(call[1]?.method).toBe('DELETE')
    await waitFor(() => expect(screen.queryByText('Engine settings')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'This server or PC' })).toBeInTheDocument()
  })
})

describe('EnginesPage — adding', () => {
  it('opens the add form in the pane over the pick, and closing it goes back there', async () => {
    stubFetch(ROUTES)
    renderPage()
    await pick('stockfish')
    expect(await screen.findByText('Engine settings')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Add an engine' }))
    expect(await screen.findByRole('button', { name: 'Add engine' })).toBeInTheDocument()
    expect(screen.queryByText('Engine settings')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add an engine' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Engine settings')).toBeInTheDocument()
  })

  it('selects the engine it added', async () => {
    const added: EngineResponse = { ...STOCKFISH, id: 5, name: 'sf-new', label: 'sf-new' }
    stubFetch({
      ...ROUTES,
      'POST /api/engines': { status: 201, body: added },
    })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Add an engine' }))
    await userEvent.type(screen.getByLabelText('Path'), '/usr/bin/sf-new')
    await userEvent.type(screen.getByLabelText('Name'), 'sf-new')
    await userEvent.click(screen.getByRole('button', { name: 'Add engine' }))
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/settings/engines?engine=5'),
    )
  })
})

describe('EnginesPage — remote runners', () => {
  it('names a runner’s connection and slots in its pane, and lists what it advertised', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([
        runner({
          id: 3,
          name: 'gpu-box',
          engines: [
            remoteEngine({ id: 7, name: 'sf-remote' }),
            remoteEngine({ id: 8, name: 'maia-remote', kind: 'maia', streams: false }),
          ],
        }),
      ]),
    })
    renderPage()
    await pick('gpu-box')
    expect(await screen.findByText('connected · websocket')).toBeInTheDocument()
    expect(screen.getByText('2 of 4 in use')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'sf-remote' })).toHaveAttribute(
      'href',
      '/settings/engines?engine=7',
    )
    expect(screen.getByRole('link', { name: 'maia-remote' })).toBeInTheDocument()
    // A Maia never drives a board, whatever its host's transport is.
    expect(screen.getAllByText('queue only')).toHaveLength(1)
  })

  it('marks a polling runner queue only', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([
        runner({
          id: 3,
          name: 'gpu-box',
          transport: 'poll',
          engines: [remoteEngine({ id: 7, name: 'sf-remote' })],
        }),
      ]),
    })
    renderPage()
    await pick('gpu-box')
    expect(await screen.findByText('connected · polling — queue only')).toBeInTheDocument()
    // The advertised-engine list repeats the transport limitation in its own context.
    expect(screen.getAllByText(/queue only/i).length).toBeGreaterThanOrEqual(2)
  })

  it('does not claim a runner that is away is taking queue work', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([
        runner({
          id: 3,
          name: 'gpu-box',
          connected: false,
          transport: null,
          engines: [remoteEngine({ id: 7, name: 'sf-remote' })],
        }),
      ]),
    })
    renderPage()
    await pick('gpu-box')
    expect(await screen.findByText('not connected')).toBeInTheDocument()
    // A machine that is away drains nothing; its grey dot is the whole story, and
    // "queue only" would be a claim about a link that is not there.
    expect(screen.queryByText('queue only')).not.toBeInTheDocument()
  })

  it('says why a revoke was refused instead of leaving the click unanswered', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([runner({ id: 3, name: 'gpu-box' })]),
      '/api/runners/3': {
        status: 409,
        body: { error: 'runner_busy', detail: 'gpu-box is running two analysis boards' },
      },
    })
    renderPage()
    await pick('gpu-box')
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke…' }))
    // The confirmation row is where the second click lands, so it is where the refusal has
    // to be readable — the row otherwise looks exactly as it did before the click.
    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    expect(await screen.findByText('gpu-box is running two analysis boards')).toBeInTheDocument()
  })

  it('goes back to the local machine once a runner is revoked', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([runner({ id: 3, name: 'gpu-box' })]),
      '/api/runners/3': { status: 200, body: {} },
    })
    renderPage()
    await pick('gpu-box')
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/settings\/engines$/))
  })

  it('sends only what a rename actually changed', async () => {
    const fetchMock = stubFetch({
      ...ROUTES,
      '/api/runners/status': runnersStatus([runner({ id: 3, name: 'gpu-box' })]),
      '/api/runners/3': runner({ id: 3, name: 'gpu-two' }),
    })
    renderPage()
    await pick('gpu-box')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit gpu-box' }))
    const pane = within(screen.getByTestId('runner-pane'))
    const field = pane.getByLabelText<HTMLInputElement>('Name')
    await userEvent.clear(field)
    await userEvent.type(field, 'gpu-two')
    await userEvent.click(pane.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(requestedPaths(fetchMock)).toContain('/api/runners/3'))
    const patch = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/api/runners/3'))!
    expect(patch[1]?.method).toBe('PATCH')
    // The slot count was left alone, so it is not in the body at all.
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ name: 'gpu-two' })
  })

  it('shows the token and the yaml once, then lets them go', async () => {
    stubFetch({
      ...ROUTES,
      '/api/runners': {
        status: 201,
        body: {
          runner: runner({ id: 3, name: 'gpu-box', connected: false, transport: null }),
          token: 'bb_rnr_kY3secret',
          config_yaml: 'server: "https://blunderbase.example.com"\ntoken: "bb_rnr_kY3secret"\n',
        },
      },
    })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Remote runner' }))
    await userEvent.type(screen.getByPlaceholderText('gpu-box'), 'gpu-box')
    await userEvent.click(screen.getByRole('button', { name: 'Register remote runner' }))
    expect(await screen.findByText('gpu-box is registered')).toBeInTheDocument()
    expect(screen.getByText('bb_rnr_kY3secret')).toBeInTheDocument()
    expect(
      screen.getByText(/Shown once. Nothing stores it, so nothing can show it again/),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByText('bb_rnr_kY3secret')).not.toBeInTheDocument())
  })

  it('explains remote runners before registration', async () => {
    stubFetch(ROUTES)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'How remote runners work' }))
    expect(screen.getByText(/connects outward to this Blunderbase deployment/)).toBeInTheDocument()
    expect(screen.getByText(/token shown once and a paste-ready/)).toBeInTheDocument()
  })
})

describe('EngineDetail', () => {
  it('follows a runner-bound row when the runner re-advertises it', () => {
    // The card is keyed on the engine id, so it does not remount when the row's *contents*
    // change — and a runner that reconnects with a renamed engine rewrites exactly those.
    // A read-only field has no draft to protect, so it says what the row says; the name
    // field is the owner's display name, and shows the new identity as its placeholder.
    const hosts = hostByEngineId(
      runnersStatus([
        runner({ id: 3, name: 'gpu-box', engines: [remoteEngine({ id: 7, name: 'sf-remote' })] }),
      ]),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const tree = (engine: EngineResponse) => (
      <Providers client={client}>
        <MemoryRouter>
          <EngineDetail engine={engine} host={hosts.get(7)} hostKnown onDeleted={() => {}} />
        </MemoryRouter>
      </Providers>
    )

    const view = render(tree(SF_REMOTE))
    expect(screen.getByLabelText<HTMLInputElement>('Name')).toHaveAttribute(
      'placeholder',
      'sf-remote',
    )

    view.rerender(
      tree({ ...SF_REMOTE, name: 'sf-fast', label: 'sf-fast', path: '/opt/sf/stockfish' }),
    )
    expect(screen.getByLabelText<HTMLInputElement>('Name')).toHaveAttribute(
      'placeholder',
      'sf-fast',
    )
    expect(screen.getByLabelText<HTMLInputElement>('Path')).toHaveValue('/opt/sf/stockfish')
    // The header of the same card, which never had a stale copy to disagree with.
    expect(screen.getAllByText('sf-fast').length).toBeGreaterThan(0)
  })

  it('never probes a runner engine the runner list does not have yet', async () => {
    // The list is a read of its own and can be older than the engine. Not finding it there is
    // no proof that its path is on this host, and probing starts what the path names.
    const requests = stubFetch({ '/api/engines/probe': PROBE })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <Providers client={client}>
        <MemoryRouter>
          <EngineDetail engine={{ ...SF_REMOTE, runner_id: 3 }} hostKnown onDeleted={() => {}} />
        </MemoryRouter>
      </Providers>,
    )
    await screen.findByLabelText('Path')
    expect(screen.getByRole('button', { name: 'Probe' })).toBeDisabled()
    expect(requests).not.toHaveBeenCalled()
  })

  it('describes a browser engine as where it runs, never as a file', () => {
    // `wasm:stockfish-18` is an identifier, not a location. Under a label reading "Path" it
    // would have the owner looking for a file, and the remote wording would send them to a
    // `runner.yaml` on a machine that is a browser tab.
    const hosts = hostByEngineId(
      runnersStatus([
        runner({
          id: 5,
          name: 'Chrome on macOS',
          browser: true,
          slots: 1,
          engines: [
            remoteEngine({
              id: 8,
              name: 'Stockfish (Chrome on macOS)',
              path: 'wasm:stockfish-18',
              path_scheme: 'wasm',
              version: 'Stockfish 18',
            }),
          ],
        }),
      ]),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <Providers client={client}>
        <MemoryRouter>
          <EngineDetail
            engine={{
              id: 8,
              name: 'Stockfish (Chrome on macOS)',
              label: 'Stockfish (Chrome on macOS)',
              kind: 'uci',
              path: 'wasm:stockfish-18',
              path_scheme: 'wasm',
              version: 'Stockfish 18',
              options: { Threads: 8 },
              enabled: true,
              created_at: '2026-08-29T07:00:00Z',
            }}
            host={hosts.get(8)}
            hostKnown
            onDeleted={() => {}}
          />
        </MemoryRouter>
      </Providers>,
    )

    expect(screen.getByLabelText<HTMLInputElement>('Where it runs')).toHaveValue(
      'In Chrome on macOS',
    )
    expect(screen.queryByLabelText('Path')).toBeNull()
    expect(screen.queryByText(/wasm:stockfish-18/)).toBeNull()
    expect(screen.queryByText(/runner\.yaml/)).toBeNull()
    expect(screen.getByText(/no file on any machine/)).toBeInTheDocument()
    // Uninstalling is done on its machine, which the footer links to.
    expect(screen.getByRole('link', { name: 'Chrome on macOS' })).toHaveAttribute(
      'href',
      '/settings/engines?machine=5',
    )
  })
})
