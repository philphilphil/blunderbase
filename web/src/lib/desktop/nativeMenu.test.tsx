import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MAX_MENU_ENTRIES,
  runContextMenu,
  showNativeContextMenu,
  useRowContextMenu,
  type MenuEntry,
  type NativeMenuItem,
} from './nativeMenu'

const native = vi.hoisted(() => ({
  bridge: true,
  ask: vi.fn<(path: string, payload: unknown) => Promise<unknown>>(),
}))

vi.mock('./nativeBridge', () => ({
  hasNativeBridge: () => native.bridge,
  askNatively: native.ask,
}))

/** What the last menu sent to the shell held. */
function sent(): NativeMenuItem[] {
  const [path, payload] = native.ask.mock.lastCall!
  expect(path).toBe('context-menu')
  return (payload as { items: NativeMenuItem[] }).items
}

/** The shell answers by picking the item with this label, wherever it is. */
function pick(label: string) {
  native.ask.mockImplementation(async (_path, payload) => {
    const find = (items: NativeMenuItem[]): string | null => {
      for (const item of items) {
        if (item.type === 'item' && item.label === label) return item.id
        if (item.type === 'submenu') {
          const inner = find(item.items)
          if (inner) return inner
        }
      }
      return null
    }
    return { chosen: find((payload as { items: NativeMenuItem[] }).items) }
  })
}

afterEach(() => {
  native.bridge = true
  native.ask.mockReset()
  window.getSelection()?.removeAllRanges()
})

describe('showNativeContextMenu', () => {
  it('sends the items and resolves with the id the shell chose', async () => {
    native.ask.mockResolvedValue({ chosen: 'open' })
    const items: NativeMenuItem[] = [
      { type: 'item', id: 'open', label: 'Open game' },
      { type: 'separator' },
      { type: 'item', id: 'delete', label: 'Delete…', enabled: false },
    ]
    await expect(showNativeContextMenu(items)).resolves.toBe('open')
    expect(native.ask).toHaveBeenCalledWith('context-menu', { items })
  })

  it('resolves with null when the menu was dismissed', async () => {
    native.ask.mockResolvedValue({ chosen: null })
    await expect(showNativeContextMenu([{ type: 'item', id: 'a', label: 'A' }])).resolves.toBeNull()
  })

  it('resolves with null when there is no answer to read', async () => {
    // No bridge, a failed request or an old shell all come back from `askNatively` as null.
    native.ask.mockResolvedValue(null)
    await expect(showNativeContextMenu([{ type: 'item', id: 'a', label: 'A' }])).resolves.toBeNull()
    native.ask.mockResolvedValue({ chosen: 7 })
    await expect(showNativeContextMenu([{ type: 'item', id: 'a', label: 'A' }])).resolves.toBeNull()
  })

  it('does not ask for an empty menu or one past the shell’s cap', async () => {
    await expect(showNativeContextMenu([])).resolves.toBeNull()
    const many = Array.from({ length: MAX_MENU_ENTRIES + 1 }, (_, index) => ({
      type: 'item' as const,
      id: String(index),
      label: `Item ${index}`,
    }))
    await expect(showNativeContextMenu(many)).resolves.toBeNull()
    expect(native.ask).not.toHaveBeenCalled()
  })
})

describe('runContextMenu', () => {
  it('runs the command chosen, and only that one', async () => {
    const open = vi.fn()
    const remove = vi.fn()
    pick('Delete…')
    await runContextMenu([
      { label: 'Open game', run: open },
      { label: 'Delete…', run: remove },
    ])
    expect(remove).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
  })

  it('runs nothing when the menu is dismissed', async () => {
    const open = vi.fn()
    native.ask.mockResolvedValue({ chosen: null })
    await runContextMenu([{ label: 'Open game', run: open }])
    expect(open).not.toHaveBeenCalled()
  })

  it('drops lines that do not apply and the separators they leave behind', async () => {
    native.ask.mockResolvedValue({ chosen: null })
    const entries: MenuEntry[] = [
      'separator',
      { label: 'Open game', run: () => {} },
      null,
      'separator',
      false,
      'separator',
      { label: 'Add to', items: [null, false] },
      { label: 'Queue analysis', run: () => {}, enabled: false },
      'separator',
    ]
    await runContextMenu(entries)
    expect(sent()).toEqual([
      { type: 'item', id: '0', label: 'Open game', enabled: true },
      { type: 'separator' },
      { type: 'item', id: '1', label: 'Queue analysis', enabled: false },
    ])
  })

  it('reaches into a submenu and carries a tick', async () => {
    const league = vi.fn()
    pick('League')
    await runContextMenu([
      {
        label: 'Add to',
        items: [
          { label: 'League', run: league, checked: true },
          { label: 'Traps', run: () => {}, checked: false },
        ],
      },
    ])
    expect(sent()).toEqual([
      {
        type: 'submenu',
        label: 'Add to',
        enabled: true,
        items: [
          { type: 'item', id: '0', label: 'League', enabled: true, checked: true },
          { type: 'item', id: '1', label: 'Traps', enabled: true, checked: false },
        ],
      },
    ])
    expect(league).toHaveBeenCalledOnce()
  })
})

function Row({ build }: { build: (row: string) => MenuEntry[] }) {
  const menu = useRowContextMenu(build)
  return (
    <div data-testid="row" onContextMenu={menu ? (event) => menu('row-1', event) : undefined}>
      <span>Ruy Lopez</span>
      <input aria-label="field" />
    </div>
  )
}

describe('useRowContextMenu', () => {
  it('takes a right-click on the row and asks the shell, for that row', async () => {
    const build = vi.fn((row: string) => [{ label: `Open ${row}`, run: () => {} }])
    native.ask.mockResolvedValue({ chosen: null })
    render(<Row build={build} />)
    const cancelled = !fireEvent.contextMenu(screen.getByText('Ruy Lopez'))
    expect(cancelled).toBe(true)
    expect(build).toHaveBeenCalledWith('row-1')
    await vi.waitFor(() => expect(native.ask).toHaveBeenCalledOnce())
    expect(sent()[0]).toMatchObject({ label: 'Open row-1' })
  })

  it('leaves the webview its menu in a field and over a text selection', () => {
    const build = vi.fn(() => [])
    render(<Row build={build} />)
    expect(fireEvent.contextMenu(screen.getByLabelText('field'))).toBe(true)

    const text = screen.getByText('Ruy Lopez')
    const range = document.createRange()
    range.selectNodeContents(text)
    window.getSelection()!.addRange(range)
    expect(fireEvent.contextMenu(text)).toBe(true)

    expect(build).not.toHaveBeenCalled()
    expect(native.ask).not.toHaveBeenCalled()
  })

  it('still opens over a row when the selected text is somewhere else', async () => {
    native.ask.mockResolvedValue({ chosen: null })
    render(
      <>
        <p>Elsewhere</p>
        <Row build={() => [{ label: 'Open game', run: () => {} }]} />
      </>,
    )
    const range = document.createRange()
    range.selectNodeContents(screen.getByText('Elsewhere'))
    window.getSelection()!.addRange(range)
    expect(fireEvent.contextMenu(screen.getByText('Ruy Lopez'))).toBe(false)
    await vi.waitFor(() => expect(native.ask).toHaveBeenCalledOnce())
  })

  it('intercepts nothing without the native bridge', () => {
    native.bridge = false
    const build = vi.fn(() => [])
    render(<Row build={build} />)
    expect(fireEvent.contextMenu(screen.getByText('Ruy Lopez'))).toBe(true)
    expect(build).not.toHaveBeenCalled()
    expect(native.ask).not.toHaveBeenCalled()
  })
})
