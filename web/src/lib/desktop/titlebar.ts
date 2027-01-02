import { useSyncExternalStore } from 'react'

/**
 * The macOS overlay title bar (`titleBarStyle: "Overlay"` in the shell's tauri.conf.json).
 *
 * On a Mac the desktop window has no title bar of its own: the page runs to the top edge and
 * the traffic lights sit over it, in the rail's brand row, so the window reads as an app
 * rather than as a website under a browser's frame. That hands the page two jobs the title
 * bar used to do, and this module is where the page asks whether it has them:
 *
 * - Room. Nothing may sit under the lights. The shell places them at 18pt from the left,
 *   centred in the 42px band, and the three end at 72pt; the room is 4.5rem (86px at the
 *   app's 19.2px root), that plus the gap macOS leaves before a toolbar's first item. The
 *   components spell it `pl-[4.5rem]` / `w-[4.5rem]` (Tailwind wants the literal class): the
 *   rail's brand row starts after it, the folded rail is that wide, and on a phone-width
 *   window (never reached at the shell's 900pt minimum, but cheap to get right) the
 *   titlebar starts after it too.
 * - Dragging. The band is what the window is moved by: the titlebar and the brand row carry
 *   `data-tauri-drag-region="deep"`, which tauri's injected script reads — a press anywhere in
 *   the strip that is not on a button, link, field or other control moves the window, and a
 *   double click zooms it. The page is on a loopback origin, which tauri treats as remote, so
 *   the two window commands that takes are granted to it by a capability of their own
 *   (`desktop/src-tauri/capabilities/window-drag.json`) and nothing else is.
 *
 * Only on macOS, only in the shell and only out of full screen, where macOS hides the
 * lights: the shell sets `data-fullscreen` on `<html>` while it is (`mark_fullscreen` in
 * lib.rs), and the room goes with them. Windows and Linux keep their native title bar, and a
 * browser tab never gets any of this, because `installDesktopShell` never sets the
 * attributes there.
 */
export function hasOverlayTitlebar(root: HTMLElement = document.documentElement): boolean {
  return (
    root.dataset.shell === 'desktop' &&
    root.dataset.platform === 'macos' &&
    !root.hasAttribute('data-fullscreen')
  )
}

/** The attribute that makes an element a window drag strip, when there is a title bar to stand in for. */
export function dragRegion(overlay: boolean): { 'data-tauri-drag-region'?: 'deep' } {
  return overlay ? { 'data-tauri-drag-region': 'deep' } : {}
}

const WATCHED = ['data-shell', 'data-platform', 'data-fullscreen']

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: WATCHED })
  return () => observer.disconnect()
}

/**
 * `hasOverlayTitlebar` as React state: true while the lights are over the page, and kept
 * current as the window goes in and out of full screen.
 */
export function useOverlayTitlebar(): boolean {
  return useSyncExternalStore(subscribe, () => hasOverlayTitlebar(), () => false)
}
