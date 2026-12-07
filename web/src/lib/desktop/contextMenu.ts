/** Input types a person types into; the rest (checkbox, range, file, …) are buttons. */
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const field = target.closest('input, textarea')
  if (field instanceof HTMLTextAreaElement) return true
  if (field instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(field.type)
  // `isContentEditable` is the inherited answer; jsdom does not compute it, so the
  // attribute is asked as well.
  if (target instanceof HTMLElement && target.isContentEditable) return true
  const editable = target.closest('[contenteditable]')
  return editable !== null && editable.getAttribute('contenteditable') !== 'false'
}

function hasSelection(view: Window | null): boolean {
  const selection = view?.getSelection()
  return !!selection && !selection.isCollapsed && selection.toString().trim() !== ''
}

/**
 * Whether a right-click is one the webview's own menu should answer: in a field, or on a
 * text selection. The rule below, exported so a row's own menu (`nativeMenu.ts`) stands
 * down in the same places rather than taking Copy away from a selected sentence. Narrower
 * than the rule below in one way: the selection has to be under the pointer, so a word left
 * selected somewhere else on the screen does not take every row's menu away.
 */
export function keepsWebviewMenu(event: Event): boolean {
  const target = event.target
  if (isEditable(target)) return true
  if (!(target instanceof Node)) return false
  const view = target.ownerDocument?.defaultView ?? null
  const selection = view?.getSelection()
  if (!selection || !hasSelection(view)) return false
  // Range by range rather than `Selection.containsNode`, whose partial form jsdom gets wrong.
  for (let index = 0; index < selection.rangeCount; index++) {
    if (selection.getRangeAt(index).intersectsNode(target)) return true
  }
  return false
}

/**
 * The webview's own right-click menu, in the desktop app.
 *
 * Left alone, a right-click anywhere in the window offers Reload, Back and Inspect
 * Element: a browser's menu on what is meant to be an app, and Reload or Back from it
 * throws away whatever the screen was holding. So in the shell it is cancelled, except
 * where it does something a person wants — in a field (cut, copy, paste, spelling) and
 * over a text selection (copy, look up).
 *
 * One listener on `document`, in the bubbling phase: anything on the page that binds its
 * own `contextmenu` has already run by the time it gets here. The board is the one that
 * matters — chessground cancels the menu itself so a right-drag draws an arrow — and
 * arrows are drawn from the mouse events, not from this one, so nothing here can reach
 * them. Installed by `installDesktopShell` only; a browser keeps its menu.
 */
export function installDesktopContextMenu(target: Document = document): void {
  target.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return
    if (isEditable(event.target) || hasSelection(target.defaultView)) return
    event.preventDefault()
  })
}
