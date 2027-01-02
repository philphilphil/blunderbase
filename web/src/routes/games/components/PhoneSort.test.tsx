import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MOBILE_QUERY } from '@/lib/ui/media'

import { DEFAULT_SORT, type Sort } from '../sorting'
import { arrangeColumns, columnsFor } from './columns'
import { PhoneSort } from './PhoneSort'

function draw(sort: Sort, phone = true) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: phone && query === MOBILE_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  const onChange = vi.fn()
  render(
    <I18nProvider i18n={i18n}>
      <PhoneSort columns={columnsFor(arrangeColumns(null), false)} sort={sort} onChange={onChange} />
    </I18nProvider>,
  )
  return onChange
}

describe('PhoneSort', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('offers what the card shows, each in its natural direction', async () => {
    const onChange = draw(DEFAULT_SORT)
    const picker = screen.getByRole('combobox', { name: 'Sort' })
    const names = within(picker)
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(names).toContain('Date')
    expect(names).not.toContain('Opening')
    await userEvent.selectOptions(picker, 'white')
    expect(onChange).toHaveBeenCalledWith({ key: 'white', direction: 'asc' })
  })

  it('turns the order round', async () => {
    const onChange = draw(DEFAULT_SORT)
    await userEvent.click(screen.getByRole('button', { name: 'Reverse the order' }))
    expect(onChange).toHaveBeenCalledWith({ key: 'played_at', direction: 'asc' })
  })

  it('is not there where the table has heads', () => {
    draw(DEFAULT_SORT, false)
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})
