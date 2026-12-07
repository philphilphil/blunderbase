import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { installDesktopContextMenu } from './contextMenu'

function rightClick(element: Element): MouseEvent {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
  element.dispatchEvent(event)
  return event
}

function mount(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  return host
}

beforeAll(() => installDesktopContextMenu())

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

describe('installDesktopContextMenu', () => {
  it('cancels the webview menu on chrome', () => {
    const host = mount('<nav><button type="button">Games</button></nav><p>Some label</p>')
    expect(rightClick(host.querySelector('button')!).defaultPrevented).toBe(true)
    expect(rightClick(host.querySelector('p')!).defaultPrevented).toBe(true)
  })

  it('keeps the menu in a text field and a textarea', () => {
    const host = mount('<input type="text" /><input type="search" /><textarea></textarea>')
    for (const field of host.querySelectorAll('input, textarea')) {
      expect(rightClick(field).defaultPrevented).toBe(false)
    }
  })

  it('keeps it in an editable region, down to the element inside it', () => {
    const host = mount('<div contenteditable="true"><b>note</b></div>')
    expect(rightClick(host.querySelector('b')!).defaultPrevented).toBe(false)
  })

  it('does not count contenteditable="false" or a checkbox as a field', () => {
    const host = mount('<div contenteditable="false">x</div><input type="checkbox" />')
    expect(rightClick(host.querySelector('div')!).defaultPrevented).toBe(true)
    expect(rightClick(host.querySelector('input')!).defaultPrevented).toBe(true)
  })

  it('keeps the menu over a text selection, for Copy', () => {
    const host = mount('<p>Nf3 is the move</p>')
    const paragraph = host.querySelector('p')!
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    window.getSelection()!.addRange(range)
    expect(rightClick(paragraph).defaultPrevented).toBe(false)
  })

  it('treats a collapsed selection as no selection', () => {
    const host = mount('<p>Nf3</p>')
    const paragraph = host.querySelector('p')!
    const range = document.createRange()
    range.setStart(paragraph.firstChild!, 1)
    range.collapse(true)
    window.getSelection()!.addRange(range)
    expect(rightClick(paragraph).defaultPrevented).toBe(true)
  })

  it("leaves the board's own listener alone, so a right-drag still draws an arrow", () => {
    // What chessground's `bindBoard` does when drawing is on: cancel the menu itself.
    const host = mount('<div class="cg-wrap"><cg-board></cg-board></div>')
    const board = host.querySelector('cg-board')!
    let seen = 0
    board.addEventListener('contextmenu', (event) => {
      seen += 1
      event.preventDefault()
    })
    const event = rightClick(board)
    expect(seen).toBe(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('never stops the event from reaching anything else on the page', () => {
    const host = mount('<span>chrome</span>')
    let reached = false
    window.addEventListener('contextmenu', () => {
      reached = true
    })
    rightClick(host.querySelector('span')!)
    expect(reached).toBe(true)
  })
})
