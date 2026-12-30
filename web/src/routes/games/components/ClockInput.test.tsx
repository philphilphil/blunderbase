import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ClockInput } from './ClockInput'

const committed = vi.fn<(stored: string) => void>()

function Host({ start = '', delay }: { start?: string; delay?: number }) {
  const [value, setValue] = useState(start)
  const [open, setOpen] = useState(true)
  return (
    <>
      {open ? (
        <ClockInput
          aria-label="Clock"
          value={value}
          delay={delay}
          onCommit={(stored) => {
            committed(stored)
            setValue(stored)
          }}
        />
      ) : null}
      <button type="button" onClick={() => setValue('')}>
        Clear
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        Close
      </button>
    </>
  )
}

const field = () => screen.getByLabelText('Clock')
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

afterEach(() => {
  committed.mockReset()
  vi.useRealTimers()
})

describe('ClockInput', () => {
  it('takes minutes and hands on the stored seconds', async () => {
    render(<Host />)
    await userEvent.type(field(), '10+5')
    // Not rewritten on the way: "10" is a clock already, and "+5" still has to fit behind it.
    expect(field()).toHaveValue('10+5')
    expect(committed).toHaveBeenLastCalledWith('600+5')
  })

  it('writes out how it read the text once it is left', async () => {
    render(<Host />)
    await userEvent.type(field(), '600+5')
    await userEvent.tab()
    expect(field()).toHaveValue('10+5')
    await userEvent.clear(field())
    await userEvent.type(field(), '10')
    await userEvent.tab()
    expect(field()).toHaveValue('10+0')
  })

  it('leaves a clock nobody edited as it was stored', async () => {
    render(<Host start="10800+0" />)
    expect(field()).toHaveValue('180+0')
    await userEvent.click(field())
    await userEvent.tab()
    expect(committed).not.toHaveBeenCalled()
  })

  it('waits for a pause before it commits, and for the field to go at the latest', () => {
    vi.useFakeTimers()
    render(<Host delay={300} />)
    type('10')
    act(() => vi.advanceTimersByTime(299))
    type('10+5')
    expect(committed).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(300))
    expect(committed.mock.calls).toEqual([['600+5']])

    type('3+2')
    fireEvent.click(screen.getByText('Close'))
    expect(committed.mock.calls).toEqual([['600+5'], ['180+2']])
  })

  it('empties when the filter is cleared from outside', async () => {
    render(<Host start="600+5" />)
    await userEvent.click(screen.getByText('Clear'))
    expect(field()).toHaveValue('')
    expect(committed).not.toHaveBeenCalled()
  })
})
