import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render as renderBare, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { i18n } from '@lingui/core'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '@/lib/api/keys'
import { BOARD_ARROW_KEY, resetBoardArrowPrefs } from '@/lib/board/arrowPrefs'
import { LINE_PREVIEW_KEY, resetLinePreviewPrefs } from '@/lib/board/linePreviewPrefs'
import { MOVE_SOUND_KEY, resetMoveSoundPrefs } from '@/lib/board/moveSoundPrefs'
import { NOTATION_KEY, resetNotationPrefs } from '@/lib/chess/notationPrefs'
import { EVAL_GRAPH_KEY, resetEvalGraphPrefs } from '@/lib/ui/evalGraphPrefs'

import { playMoveSound } from '@/lib/board/moveSound'

import { BoardSettingsButton } from './BoardSettings'

// The click itself needs a Web Audio context jsdom does not have. What is worth asserting
// here is not the sound but *that the dialog asks for one*, and at which level.
vi.mock('@/lib/board/moveSound', () => ({ playMoveSound: vi.fn() }))

/** The gear reads whether Maia is switched on, so every case draws it with the settings read. */
function render(ui: ReactElement, maiaEnabled = 1) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(queryKeys.settings(), { maia_enabled: maiaEnabled })
  return renderBare(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.mocked(playMoveSound).mockClear()
  resetBoardArrowPrefs()
  resetLinePreviewPrefs()
  resetMoveSoundPrefs()
  resetEvalGraphPrefs()
  resetNotationPrefs()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  resetBoardArrowPrefs()
  resetLinePreviewPrefs()
  resetMoveSoundPrefs()
  resetEvalGraphPrefs()
  resetNotationPrefs()
  i18n.loadAndActivate({ locale: 'en', messages: {} })
})

describe('BoardSettingsButton', () => {
  it('opens from the board’s own toolbar and switches one arrow off', async () => {
    render(<BoardSettingsButton />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Maia move' }))

    expect(JSON.parse(window.localStorage.getItem(BOARD_ARROW_KEY) ?? '{}')).toMatchObject({
      engine: true,
      maia: false,
      played: true,
    })
  })

  it('has no Maia arrow while Maia is switched off', async () => {
    render(<BoardSettingsButton />, 0)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    expect(screen.getByRole('checkbox', { name: 'Engine move' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Maia move' })).not.toBeInTheDocument()
  })

  it('takes the focus while it is open and gives it back to the gear', async () => {
    render(<BoardSettingsButton />)
    const gear = screen.getByRole('button', { name: 'Board settings' })
    await userEvent.click(gear)
    expect(screen.getByRole('dialog')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(gear).toHaveFocus()
  })

  // The whole reason this dialog exists: the line-preview settings used to be behind a gear
  // in a panel header nobody opened, and they are now a section of the board's own dialog.
  it('carries the line-preview settings in the same dialog', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Line preview' }))
    await userEvent.selectOptions(screen.getByLabelText('Row hover'), 'peek')

    expect(JSON.parse(window.localStorage.getItem(LINE_PREVIEW_KEY) ?? '{}')).toMatchObject({
      row: 'peek',
    })
  })

  // The curve is what an unconfigured browser draws; bars are here for whoever prefers the
  // direction of each move to the shape of the game, and nothing is stored until they say so.
  it('offers the eval graph’s two shapes, the filled curve by default', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Eval graph' }))

    const shape = screen.getByLabelText('Shape')
    expect(shape).toHaveValue('area')
    expect(window.localStorage.getItem(EVAL_GRAPH_KEY)).toBeNull()

    await userEvent.selectOptions(shape, 'bars')
    expect(JSON.parse(window.localStorage.getItem(EVAL_GRAPH_KEY) ?? '{}')).toMatchObject({
      style: 'bars',
    })
  })

  // The sound is on out of the box, so the checkbox's job is turning it off, and the level
  // slider goes with it — disabled rather than removed, so it is still where it was.
  it('turns the move sound off and takes the level slider with it', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    const level = screen.getByRole('slider', { name: 'Level' })
    expect(level).toHaveValue('60')
    expect(level).toBeEnabled()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Move sounds' }))
    expect(JSON.parse(window.localStorage.getItem(MOVE_SOUND_KEY) ?? '{}')).toMatchObject({
      enabled: false,
    })
    expect(level).toBeDisabled()
  })

  // The readout beside the slider is the only thing that says where it has been dragged to,
  // so it moves with it.
  it('writes the level the slider is dragged to, and shows it', () => {
    render(<BoardSettingsButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    fireEvent.change(screen.getByRole('slider', { name: 'Level' }), { target: { value: '25' } })
    expect(JSON.parse(window.localStorage.getItem(MOVE_SOUND_KEY) ?? '{}')).toMatchObject({
      volume: 25,
    })
    expect(screen.getByText('25%')).toBeInTheDocument()
  })

  // Without this the slider is a number between 0 and 100 with no meaning: you cannot judge
  // a volume you have not heard. Trailing, so a sweep across the track is one click at the
  // value it landed on rather than twenty on the way there.
  it('plays the level the slider lands on, once the drag stops', () => {
    vi.useFakeTimers()
    render(<BoardSettingsButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    const level = screen.getByRole('slider', { name: 'Level' })
    fireEvent.change(level, { target: { value: '30' } })
    fireEvent.change(level, { target: { value: '35' } })
    fireEvent.change(level, { target: { value: '40' } })
    expect(playMoveSound).not.toHaveBeenCalled()

    vi.advanceTimersByTime(200)
    expect(playMoveSound).toHaveBeenCalledTimes(1)
    expect(playMoveSound).toHaveBeenCalledWith('move', 40)
  })

  // Ticking the box answers itself. Turning it off does not: a confirming click from a
  // control whose whole job was to stop the clicks would be a joke at the reader's expense.
  it('sounds once when the box is ticked and never when it is cleared', () => {
    vi.useFakeTimers()
    render(<BoardSettingsButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    const box = screen.getByRole('checkbox', { name: 'Move sounds' })
    fireEvent.click(box)
    vi.advanceTimersByTime(200)
    expect(playMoveSound).not.toHaveBeenCalled()

    fireEvent.click(box)
    vi.advanceTimersByTime(200)
    expect(playMoveSound).toHaveBeenCalledTimes(1)
    expect(playMoveSound).toHaveBeenCalledWith('move', 60)
  })

  // English has no piece letters of its own, so the choice is letters or figurines and the
  // English-letters row would be a duplicate. What is stored is still `local`, which is what
  // makes this same browser read `Sc3` the day it is switched to German.
  it('offers letters or figurines, and writes the figurines', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    const pieces = screen.getByLabelText('Pieces')
    expect(pieces).toHaveValue('local')
    expect(within(pieces).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Letters (Nc3)',
      'Figurines (♞c3)',
    ])

    await userEvent.selectOptions(pieces, 'figurines')
    expect(JSON.parse(window.localStorage.getItem(NOTATION_KEY) ?? '{}')).toMatchObject({
      style: 'figurines',
    })
  })

  // German writes its pieces differently, so the English letters become a third choice —
  // the lichess and chess.com convention, which a German reader may well be used to.
  it('offers English letters as well where the language has its own', async () => {
    i18n.loadAndActivate({ locale: 'de', messages: {} })
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    const pieces = screen.getByLabelText('Pieces')
    expect(within(pieces).getAllByRole('option')).toHaveLength(3)
    await userEvent.selectOptions(pieces, 'english')
    expect(JSON.parse(window.localStorage.getItem(NOTATION_KEY) ?? '{}')).toMatchObject({
      style: 'english',
    })
  })

  // The quiet disc is the default and the glyphs the loud mark, so all three are offered
  // rather than one switch: the disc, the tab, or a plot with nothing on it.
  it('turns the graph’s marks up to glyphs', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Eval graph' }))

    const marks = screen.getByLabelText('Marks')
    expect(marks).toHaveValue('dots')

    await userEvent.selectOptions(marks, 'glyphs')
    expect(JSON.parse(window.localStorage.getItem(EVAL_GRAPH_KEY) ?? '{}')).toMatchObject({
      marks: 'glyphs',
    })
  })

  // Three pages, one shown: the Board page first, and the arrows keys walk the list the way
  // they walk every tab strip in the app.
  it('shows one page at a time and walks the pages with the arrow keys', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Board', 'Eval graph', 'Line preview'])
    expect(screen.getByRole('tab', { name: 'Board' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText('Pieces')).toBeInTheDocument()
    expect(screen.queryByLabelText('Shape')).not.toBeInTheDocument()

    screen.getByRole('tab', { name: 'Board' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('tab', { name: 'Eval graph' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Eval graph' })).toHaveFocus()
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'board-settings-tab-graph',
    )
    expect(screen.queryByLabelText('Pieces')).not.toBeInTheDocument()

    await userEvent.keyboard('{End}')
    expect(screen.getByLabelText('Row hover')).toBeInTheDocument()
  })

  // Closing and reopening is the gesture of checking a change on the board; the reader comes
  // back to the page they were on rather than to the top.
  it('reopens on the page it was closed on', async () => {
    render(<BoardSettingsButton />)
    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Line preview' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Board settings' }))
    expect(screen.getByRole('tab', { name: 'Line preview' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })
})
