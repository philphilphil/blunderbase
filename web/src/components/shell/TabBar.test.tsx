import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MOBILE_QUERY } from '@/lib/ui/media'

import { TabBar } from './TabBar'

vi.mock('@/lib/api/queries', () => ({
  useCollections: () => ({ data: { collections: [{ id: 7, name: 'League 2026' }] } }),
  useStoredFilters: () => ({ data: { filters: [] } }),
}))

function draw(path: string, { phone = true }: { phone?: boolean } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: phone && query === MOBILE_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  const onMore = vi.fn()
  render(
    <MemoryRouter initialEntries={[path]}>
      <TabBar open={false} onMore={onMore} />
    </MemoryRouter>,
  )
  return onMore
}

afterEach(() => vi.unstubAllGlobals())

describe('the tab bar', () => {
  it('holds four places and More', async () => {
    const onMore = draw('/')

    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/',
      '/games',
      '/board',
      '/notes',
    ])
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(onMore).toHaveBeenCalledTimes(1)
  })

  it('marks the tab it is on', () => {
    draw('/games?result=loss')

    expect(screen.getByRole('link', { name: 'Games' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
  })

  it.each(['/settings/general', '/games?collection=7&whose=all'])(
    'marks More on %s, which is behind it',
    (path) => {
      draw(path)

      expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'true')
      expect(screen.queryByRole('link', { current: 'page' })).not.toBeInTheDocument()
    },
  )

  it('leaves the height to the board', () => {
    draw('/games/14')

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('is a phone’s', () => {
    draw('/', { phone: false })

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })
})
