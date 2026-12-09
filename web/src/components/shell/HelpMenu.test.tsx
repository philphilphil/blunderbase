import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { i18n } from '@lingui/core'
import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthGate } from '@/app/AuthGate'
import { Providers } from '@/app/Providers'
import { TourProvider } from '@/lib/tour/TourProvider'

import { HelpMenu } from './HelpMenu'
import { PageChromeProvider, SetPageChrome } from './PageChrome'

class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: ((event?: CloseEvent) => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  close() {}
}

function json(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

let routes: Record<string, () => Response>

/** The row lives in the rail, which only exists once there is a session — so it is mounted
 * behind the same gate here, which is also what reads the capabilities. The tour provider
 * is here for the same reason: "Show the tour again" is one of the menu's items, and the
 * shell is what mounts the tour around the whole app. The page chrome is what names the
 * manual's chapter for the page. */
function draw({ manual }: { manual?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <AuthGate>
        <MemoryRouter>
          <PageChromeProvider>
            {manual ? <SetPageChrome manual={manual} /> : null}
            <TourProvider>
              <HelpMenu />
            </TourProvider>
          </PageChromeProvider>
        </MemoryRouter>
      </AuthGate>
    </Providers>,
  )
  return client
}

beforeEach(() => {
  routes = {
    'GET /api/auth/status': () => json(200, { setup_required: false, authenticated: true }),
    // Seen, so the tour does not start itself over a test about the menu.
    'GET /api/settings/tour': () => json(200, { seen: true }),
    'GET /api/stats/profile': () =>
      json(200, {
        accounts: [
          { id: 1, platform: 'lichess', username: 'kn1ghtmare', is_owner: true, games: 1042 },
        ],
      }),
  }
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
      return routes[key]?.() ?? json(404, { error: 'not_found', detail: key })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function openMenu() {
  await userEvent.click(await screen.findByRole('button', { name: 'Help' }))
}

describe('HelpMenu', () => {
  it('is a Help square, not a gear, with a menu that opens upward', async () => {
    draw()
    const trigger = await screen.findByRole('button', { name: 'Help' })
    // A square with its name in its title, not a word: its row is the engine names'. Not a
    // gear, and not a person either: the app has no user of its own.
    expect(trigger).toHaveAttribute('title', 'Help')
    expect(trigger).toHaveTextContent('')
    expect(trigger.querySelector('.lucide-settings')).toBeNull()
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')

    await openMenu()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    // Placed above the row, from its bottom edge, since the row is the column's last thing.
    expect(screen.getByRole('menu').style.bottom).not.toBe('')
    // No borrowed identity at its head either.
    expect(screen.getByRole('menu')).not.toHaveTextContent('kn1ghtmare')
  })

  // Portalled to the end of the page, the menu is not next in the tab order after its
  // trigger, so the focus has to be taken in and handed back.
  it('takes the focus in when it opens, walks it with the arrows and hands it back on Escape', async () => {
    draw()
    const trigger = await screen.findByRole('button', { name: 'Help' })
    await openMenu()
    const menu = screen.getByRole('menu')
    expect(menu).toContainElement(document.activeElement as HTMLElement)

    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(
      screen.getByRole('menuitem', { name: /Keyboard shortcuts/ }),
    )

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)
  })

  it('opens the manual at the chapter the page names', async () => {
    draw({ manual: 'guide/games' })
    await openMenu()
    const manual = screen.getByRole('menuitem', { name: 'Manual for this page' })
    expect(manual).toHaveAttribute('href', '/manual/guide/games/')
    expect(manual).toHaveAttribute('target', '_blank')
    expect(manual).toHaveAttribute('rel', 'noreferrer')
  })

  it('follows the language the app is in', async () => {
    i18n.loadAndActivate({ locale: 'de', messages: {} })
    try {
      draw({ manual: 'guide/explorer#build-a-repertoire' })
      await userEvent.click(await screen.findByRole('button', { name: /Help|Hilfe/ }))
      expect(screen.getByRole('menuitem', { name: /Manual|Handbuch/ })).toHaveAttribute(
        'href',
        '/manual/de/guide/explorer/#build-a-repertoire',
      )
    } finally {
      i18n.loadAndActivate({ locale: 'en', messages: {} })
    }
  })

  it('ends with the build’s version, what changed, and the source', async () => {
    // Read off disk rather than restated, so a bump that misses Vite's `define` fails here.
    const { version } = JSON.parse(
      readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
    ) as { version: string }
    draw()
    await openMenu()
    const changed = screen.getByRole('menuitem', { name: /What changed/ })
    expect(changed).toHaveTextContent(`Blunderbase v${version} · What changed`)
    expect(changed).toHaveAttribute('href', expect.stringContaining('CHANGELOG.md'))
    expect(screen.getByRole('menuitem', { name: 'Blunderbase on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/philphilphil/blunderbase',
    )
  })

  it('keeps Appearance as a shortcut, and the keyboard shortcuts, but no other setting', async () => {
    const user = userEvent.setup()
    draw()
    await openMenu()

    const appearance = screen.getByRole('radiogroup', { name: 'Appearance' })
    expect(
      Array.from(appearance.querySelectorAll('[role="radio"]')).map((radio) => radio.textContent),
    ).toEqual(['Dark', 'Light', 'System'])
    // The language and the date format are Settings › General's now.
    expect(screen.queryByRole('radiogroup', { name: 'Language' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Date format' })).not.toBeInTheDocument()

    const light = screen.getByRole('radio', { name: 'Light' })
    await user.click(light)
    expect(light).toHaveAttribute('aria-checked', 'true')

    const keys = screen.getByRole('menuitem', { name: /keyboard shortcuts/i })
    // The row prints the key that opens the list from anywhere.
    expect(keys.querySelector('kbd')).toHaveTextContent('?')
  })

  it('carries the assistant and help, and nothing about the session or the accounts', async () => {
    draw()
    await openMenu()

    expect(screen.getByRole('menuitem', { name: /^assistant$/i })).toHaveAttribute(
      'href',
      '/assistant',
    )
    const manual = screen.getByRole('menuitem', { name: /^manual$/i })
    expect(manual).toHaveAttribute('href', '/manual/')
    expect(manual).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('menuitem', { name: /show the tour again/i })).toBeInTheDocument()
    // The password and the session are Settings › Account's; the accounts are Library's.
    expect(screen.queryByRole('menuitem', { name: /change password/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /sign out/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /connected accounts/i })).not.toBeInTheDocument()
    // And no second way to Settings: the rail's entry is the one.
    expect(screen.queryByRole('menuitem', { name: /settings/i })).not.toBeInTheDocument()
  })

  it('leaves the assistant out where the installation serves no MCP', async () => {
    routes['GET /api/auth/status'] = () =>
      json(200, {
        setup_required: false,
        authenticated: true,
        capabilities: { password_auth: false, mcp: false, remote_runners: true, read_only: true },
      })
    draw()
    await openMenu()

    expect(screen.queryByRole('menuitem', { name: /^assistant$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /show the tour again/i })).toBeInTheDocument()
  })
})
