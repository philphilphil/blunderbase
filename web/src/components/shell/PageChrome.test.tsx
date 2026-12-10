import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { PageChromeProvider, SetPageChrome, formatDocumentTitle } from './PageChrome'

afterEach(() => {
  document.title = 'Blunderbase'
})

describe('formatDocumentTitle', () => {
  it('returns the app name when the breadcrumb is empty', () => {
    expect(formatDocumentTitle([])).toBe('Blunderbase')
  })

  it('orders multi-step breadcrumbs leaf-first so narrow browser tabs show the active item', () => {
    expect(formatDocumentTitle([{ label: 'Dashboard' }])).toBe('Dashboard · Blunderbase')
    expect(
      formatDocumentTitle([
        { label: 'Games', to: '/games' },
        { label: 'Carlsen – Nepomniachtchi' },
      ]),
    ).toBe('Carlsen – Nepomniachtchi · Games · Blunderbase')
    expect(
      formatDocumentTitle([
        { label: 'Settings', to: '/settings' },
        { label: <span>General</span> },
      ]),
    ).toBe('General · Settings · Blunderbase')
  })
})

describe('PageChromeProvider document.title', () => {
  it('updates document.title as routes mount and restores Blunderbase on unmount', () => {
    const { rerender, unmount } = render(
      <PageChromeProvider>
        <SetPageChrome breadcrumb={[{ label: 'Games', to: '/games' }, { label: 'Alekhine – Capablanca' }]} />
      </PageChromeProvider>,
    )
    expect(document.title).toBe('Alekhine – Capablanca · Games · Blunderbase')

    rerender(
      <PageChromeProvider>
        <SetPageChrome breadcrumb={[{ label: 'Explorer' }]} />
      </PageChromeProvider>,
    )
    expect(document.title).toBe('Explorer · Blunderbase')

    unmount()
    expect(document.title).toBe('Blunderbase')
  })
})
