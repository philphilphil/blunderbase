import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { copyPending, copyText } from './clipboard'

/** What `execCommand('copy')` would have taken: the text selected when it was called. */
let taken: string | null

function stubCommand(answer: boolean) {
  taken = null
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: () => {
      const area = document.activeElement as HTMLTextAreaElement
      taken = area.value.slice(area.selectionStart, area.selectionEnd)
      return answer
    },
  })
}

function stubClipboard(clipboard: unknown) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  Reflect.deleteProperty(document, 'execCommand')
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('copyPending', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('hands the clipboard the promise at once, before there is any text', async () => {
    let arrive: (text: string) => void = () => {}
    const text = new Promise<string>((resolve) => (arrive = resolve))
    class Item {
      parts: Record<string, Promise<Blob>>
      constructor(parts: Record<string, Promise<Blob>>) {
        this.parts = parts
      }
    }
    vi.stubGlobal('ClipboardItem', Item)
    let written = ''
    const write = vi.fn(async ([item]: Item[]) => {
      written = String((await item!.parts['text/plain']!).size)
    })
    stubClipboard({ write })

    const copied = copyPending(text)
    expect(write).toHaveBeenCalledTimes(1)
    arrive('1. e4 *')
    expect(await copied).toBe(true)
    expect(written).toBe('7')
  })

  it('writes the text once it is there where the clipboard cannot wait for it', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard({ writeText })
    expect(await copyPending(Promise.resolve('1. e4 *'))).toBe(true)
    expect(writeText).toHaveBeenCalledWith('1. e4 *')
  })

  it('fails as the text does, and copies nothing', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard({ writeText })
    await expect(copyPending(Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    expect(writeText).not.toHaveBeenCalled()
  })
})

describe('copyText', () => {
  it('writes to the clipboard where there is one, and touches nothing else', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard({ writeText })
    stubCommand(true)

    expect(await copyText('a link')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('a link')
    expect(taken).toBeNull()
  })

  it.each([
    ['there is no clipboard, as over plain HTTP', undefined],
    ['the clipboard is refused', { writeText: () => Promise.reject(new Error('no')) }],
  ])('copies by selection where %s', async (_when, clipboard) => {
    stubClipboard(clipboard)
    stubCommand(true)

    expect(await copyText('a link')).toBe(true)
    expect(taken).toBe('a link')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('answers false when neither way works, and leaves nothing behind', async () => {
    stubClipboard(undefined)
    stubCommand(false)
    expect(await copyText('a link')).toBe(false)

    // No such command at all, which throws.
    Reflect.deleteProperty(document, 'execCommand')
    expect(await copyText('a link')).toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('gives the focus and the caret back, without the focus leaving the box around it', async () => {
    stubClipboard(undefined)
    stubCommand(true)
    document.body.innerHTML = '<section><textarea>half a thought</textarea></section>'
    const box = document.querySelector('section')!
    const text = document.querySelector('textarea')!
    text.focus()
    text.setSelectionRange(4, 6)
    const left = vi.fn()
    box.addEventListener('focusout', (event) => {
      if (!box.contains(event.relatedTarget as Node | null)) left()
    })

    expect(await copyText('a link')).toBe(true)
    expect(left).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(text)
    expect([text.selectionStart, text.selectionEnd]).toEqual([4, 6])
    expect(box.querySelectorAll('textarea')).toHaveLength(1)
  })
})
