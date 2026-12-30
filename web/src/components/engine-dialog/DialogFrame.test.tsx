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

  it('keeps Tab inside, both ways round', async () => {
    const user = userEvent.setup()
    render(<Page />)
    await user.click(screen.getByText('Open'))
    // Back from the dialog itself goes to its last control and not to the page.
    await user.tab({ shift: true })
    expect(screen.getByText('Second')).toHaveFocus()
    await user.tab()
    const first = document.activeElement
    expect(screen.getByRole('dialog')).toContainElement(first as HTMLElement)
    await user.tab({ shift: true })
    expect(screen.getByText('Second')).toHaveFocus()
    expect(screen.getByText('Behind')).not.toHaveFocus()
  })

  it('closes only the dialog on top on Escape', async () => {
    const user = userEvent.setup()
    function Nested() {
      const [inner, setInner] = useState(true)
      const [outer, setOuter] = useState(true)
      return (
        <>
          {outer ? (
            <Frame title="Outer" description="…" labelledBy="outer" onClose={() => setOuter(false)}>
              <p>under</p>
            </Frame>
          ) : null}
          {inner ? (
            <Frame title="Inner" description="…" labelledBy="inner" onClose={() => setInner(false)}>
              <p>over</p>
            </Frame>
          ) : null}
        </>
      )
    }
    render(<Nested />)
    await user.keyboard('{Escape}')
    expect(screen.queryByText('over')).not.toBeInTheDocument()
    expect(screen.getByText('under')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByText('under')).not.toBeInTheDocument()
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
