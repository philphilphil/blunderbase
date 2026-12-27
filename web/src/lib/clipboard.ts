/**
 * Put a string on the clipboard, and answer whether it got there.
 *
 * `navigator.clipboard` needs a secure context, and a self-hosted Blunderbase is often plain
 * HTTP on a LAN, so the old `textarea` + `execCommand` route is the fallback rather than an
 * unexplained no-op.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return copyBySelection(text)
  }
}

/**
 * The same for a string that is still being fetched. Rejects as the fetch does.
 *
 * Safari takes a write only in the press itself, and by the time an answer is back that is
 * over. So the promise is handed to the clipboard at once, where the browser can wait for it.
 * Where it cannot, the text is written once it is there, which every other browser allows for
 * a few seconds after the press.
 */
export async function copyPending(text: Promise<string>): Promise<boolean> {
  try {
    const plain = text.then((value) => new Blob([value], { type: 'text/plain' }))
    // Refused below as `text` too, which is where it is reported.
    plain.catch(() => {})
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': plain })])
    return true
  } catch {
    return copyText(await text)
  }
}

/**
 * The fallback: a throwaway textarea, selected and copied from.
 *
 * It has to take the focus for a moment, which is not free. The note composer saves and folds
 * when focus leaves it, and a dialog pulls focus back into itself. So the textarea goes in
 * beside whatever has the focus rather than at the end of the page: a box watching its own
 * focus sees it move *within* itself. Afterwards the focus goes back where it was, caret and
 * all, before the textarea is taken away.
 */
function copyBySelection(text: string): boolean {
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const caret = isTextField(before)
    ? ([before.selectionStart, before.selectionEnd, before.selectionDirection] as const)
    : null

  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.setAttribute('aria-hidden', 'true')
  area.tabIndex = -1
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.opacity = '0'
  const host = before && before !== document.body ? before.parentElement : null
  ;(host ?? document.body).appendChild(area)

  try {
    area.focus({ preventScroll: true })
    area.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    before?.focus({ preventScroll: true })
    // Null on an input type that has no caret, and setting one there throws.
    if (caret && caret[0] !== null && isTextField(before)) {
      before.setSelectionRange(caret[0], caret[1], caret[2] ?? undefined)
    }
    area.remove()
  }
}

function isTextField(
  element: HTMLElement | null,
): element is HTMLTextAreaElement | HTMLInputElement {
  return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
}
