import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthGate } from '@/app/AuthGate'
import { Providers } from '@/app/Providers'

import { AccountSettings } from './AccountSettings'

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

/** Behind the same gate the app puts every page behind, so signing out has somewhere real
 * to land. */
function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <AuthGate>
        <MemoryRouter>
          <AccountSettings />
        </MemoryRouter>
      </AuthGate>
    </Providers>,
  )
  return client
}

beforeEach(() => {
  routes = {
    'GET /api/auth/status': () => json(200, { setup_required: false, authenticated: true }),
    'GET /api/stats/profile': () => json(200, { accounts: [] }),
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

afterEach(() => vi.unstubAllGlobals())

describe('the Account section of Settings › General', () => {
  it('signs out to the login screen and forgets what the session cached', async () => {
    routes['POST /api/auth/logout'] = () => new Response(null, { status: 204 })
    const client = draw()
    await userEvent.click(await screen.findByRole('button', { name: /sign out/i }))

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(client.getQueryData(['stats', 'profile'])).toBeUndefined()
  })

  it('keeps this browser signed in after the password is changed', async () => {
    routes['POST /api/auth/password'] = () =>
      json(200, { setup_required: false, authenticated: true })
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /change password/i }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(/every other browser is signed out/i)
    await userEvent.type(screen.getByLabelText('Current password'), 'the old one')
    await userEvent.type(screen.getByLabelText('New password'), 'the newer one')
    await userEvent.type(screen.getByLabelText('Repeat the new one'), 'the newer one')
    await userEvent.click(screen.getByRole('button', { name: /change it/i }))

    expect(await screen.findByText(/still signed in here/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument()
  })

  it('does not send a change the two new fields disagree about', async () => {
    draw()
    await userEvent.click(await screen.findByRole('button', { name: /change password/i }))
    await userEvent.type(await screen.findByLabelText('Current password'), 'the old one')
    await userEvent.type(screen.getByLabelText('New password'), 'the newer one')
    await userEvent.type(screen.getByLabelText('Repeat the new one'), 'the newer oue')
    await userEvent.click(screen.getByRole('button', { name: /change it/i }))

    expect(screen.getByRole('alert')).toHaveTextContent('those two do not match')
    expect(
      vi.mocked(fetch).mock.calls.some((call) => String(call[0]).includes('/auth/password')),
    ).toBe(false)
  })
})
