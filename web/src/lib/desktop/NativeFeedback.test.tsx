import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/lib/i18n/I18nProvider'

import { NativeFeedback } from './NativeFeedback'

const listeners = new Map<string, (event: unknown) => void>()
const bridge = vi.hoisted(() => ({
  sendNativeNotification: vi.fn(() => Promise.resolve()),
  setNativeProgress: vi.fn(() => Promise.resolve()),
  hasNativeBridge: vi.fn(() => true),
}))

vi.mock('./nativeBridge', () => bridge)
vi.mock('@/lib/events/EventsProvider', () => ({
  useEventListener: (name: string, handler: (event: unknown) => void) => {
    listeners.set(name, handler)
  },
}))

function finishImport(fields: { status: string; imported: number; message?: string | null }) {
  listeners.get('import.finished')?.({
    event: 'import.finished',
    skipped: 3,
    message: null,
    ...fields,
  })
}

describe('the import notification', () => {
  beforeEach(() => {
    // Notifications are for work that finished while the window was not being looked at.
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    render(<NativeFeedback />, { wrapper: I18nProvider })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    bridge.sendNativeNotification.mockClear()
    listeners.clear()
  })

  it('says how many games a sync brought in', () => {
    finishImport({ status: 'done', imported: 2 })
    expect(bridge.sendNativeNotification).toHaveBeenCalledWith(
      'Import complete',
      '2 imported, 3 already in the Library.',
    )
  })

  it('stays quiet when a sync brought nothing in', () => {
    finishImport({ status: 'done', imported: 0 })
    finishImport({ status: 'cancelled', imported: 0 })
    expect(bridge.sendNativeNotification).not.toHaveBeenCalled()
  })

  it('still reports a failure that imported nothing', () => {
    finishImport({ status: 'failed', imported: 0, message: 'lichess is unreachable' })
    expect(bridge.sendNativeNotification).toHaveBeenCalledWith(
      'Import failed',
      'lichess is unreachable',
    )
  })
})
