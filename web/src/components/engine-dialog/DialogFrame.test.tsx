import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { Frame } from './DialogFrame'

function Page({ autoFocus = false, removes = false }: { autoFocus?: boolean; removes?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {removes && open ? null : (
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
      )}
      <button type="button">Behind</button>
      {open ? (
        <Frame title="Title" description="…" labelledBy="title" onClose={() => setOpen(false)}>
          <button type="button">First</button>
          <button type="button" autoFocus={autoFocus}>
            Second
          </button>
        </Frame>
      ) : null}
    </>
  )
}

describe('the dialog frame and the focus', () => {
  it('takes it from the button that opened it, and gives it back on closing', async () => {
    const user = userEvent.setup()
    render(<Page />)
    await user.tab()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toHaveFocus()
    await user.tab()
    expect(screen.getByText('First')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Open')).toHaveFocus()
  })

  it('leaves it to a control inside that asks for it, and still gives it back', async () => {
    const user = userEvent.setup()
    render(<Page autoFocus />)
    await user.click(screen.getByText('Open'))
    expect(screen.getByText('Second')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByText('Open')).toHaveFocus()
  })

  it('closes without a complaint where the opener is gone', async () => {
    const user = userEvent.setup()
    render(<Page removes />)
    await user.click(screen.getByText('Open'))
    expect(screen.getByRole('dialog')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(document.body).toHaveFocus()
  })
})
