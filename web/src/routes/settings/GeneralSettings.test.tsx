import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { getDateFormat, resetDateFormat, writeDate } from '@/lib/i18n/dateFormat'

import { GeneralSettingsPage } from './GeneralSettings'

class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  close() {}
}

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter>
        <GeneralSettingsPage />
      </MemoryRouter>
    </Providers>,
  )
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('blunderbase.dateFormat')
  localStorage.removeItem('blunderbase.theme')
  resetDateFormat()
})

describe('Settings › General', () => {
  it('holds the language, the date format and the theme, in that order', () => {
    draw()
    const language = screen.getByRole('radiogroup', { name: 'Language' })
    const date = screen.getByRole('combobox', { name: 'Date format' })
    const appearance = screen.getByRole('radiogroup', { name: 'Appearance' })
    expect(language).toHaveTextContent('EnglishDeutsch')
    expect(language.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(date.compareDocumentPosition(appearance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      Array.from(appearance.querySelectorAll('[role="radio"]')).map((radio) => radio.textContent),
    ).toEqual(['Dark', 'Light', 'System'])
    // Each takes effect as it is chosen: no form, no Save.
    expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument()
  })

  it('picks the date format from today written each way, kept in this browser', async () => {
    const user = userEvent.setup()
    draw()

    const picker = screen.getByRole('combobox', { name: 'Date format' })
    expect(picker).toHaveValue('auto')
    const today = new Date()
    const options = Array.from((picker as HTMLSelectElement).options).map((option) => option.text)
    expect(options).toEqual([
      `Automatic (${writeDate(today, 'auto')})`,
      writeDate(today, 'dmy-dot'),
      writeDate(today, 'mdy-slash'),
      writeDate(today, 'dmy-slash'),
      writeDate(today, 'iso'),
      writeDate(today, 'words'),
    ])

    await user.selectOptions(picker, 'iso')
    expect(getDateFormat()).toBe('iso')
    expect(localStorage.getItem('blunderbase.dateFormat')).toBe('iso')
  })

  it('switches the theme on the spot', async () => {
    const user = userEvent.setup()
    draw()
    const light = screen.getByRole('radio', { name: 'Light' })
    await user.click(light)
    expect(light).toHaveAttribute('aria-checked', 'true')
  })
})
