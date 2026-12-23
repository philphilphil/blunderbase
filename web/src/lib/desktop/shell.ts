import { installDesktopContextMenu } from './contextMenu'
import { hasNativeBridge } from './nativeBridge'

export type DesktopPlatform = 'macos' | 'windows' | 'linux'

/** `navigator.userAgentData` is Chromium's (WebView2 has it); the DOM typings do not. */
type NavigatorLike = Pick<Navigator, 'platform' | 'userAgent'> & {
  userAgentData?: { platform?: string }
}

/**
 * Which OS the shell is running on, from what the webview says about itself: the
 * client-hint platform where there is one (WebView2), then the legacy `platform` string
 * (WKWebView, WebKitGTK), then the user agent. Null when none of them names one of the
 * three the shell is built for — a guess would put the macOS title bar on a window that
 * has no traffic lights, so an unknown platform simply gets no attribute.
 */
export function detectPlatform(nav: NavigatorLike): DesktopPlatform | null {
  const hints = [nav.userAgentData?.platform, nav.platform, nav.userAgent]
  for (const hint of hints) {
    if (!hint) continue
    if (/\bmac/i.test(hint)) return 'macos'
    if (/\bwin/i.test(hint)) return 'windows'
    if (/\b(linux|x11)/i.test(hint)) return 'linux'
  }
  return null
}

/** Whether this page is the desktop app's window, read off the mark `installDesktopShell` left. */
export function inDesktopShell(target: Document = document): boolean {
  return target.documentElement.dataset.shell === 'desktop'
}

/**
 * Desktop mode: the page running inside the Tauri shell rather than a browser tab.
 *
 * Inside the shell the same web build is the app's whole window, and the web habits that
 * make sense on a page — selectable chrome, a hand over every button, the webview's own
 * Reload / Inspect Element menu — make it read as a wrapped website. Those are switched
 * off here, and only here: with no native bridge this does nothing, so a browser tab and
 * a self-hosted install look exactly as before.
 *
 * The switch is two attributes on `<html>`, and they are the one place the rest of the
 * code asks: `data-shell="desktop"` for anything desktop-only (`index.css` scopes its
 * rules under `:root[data-shell='desktop']`), `data-platform="macos" | "windows" |
 * "linux"` for what differs between the three windows. Set before the first render, so
 * no frame is ever painted in the browser's habits.
 */
export function installDesktopShell(
  bridge: boolean = hasNativeBridge(),
  target: Document = document,
  nav: NavigatorLike = navigator,
): boolean {
  if (!bridge) return false
  const root = target.documentElement
  root.dataset.shell = 'desktop'
  const platform = detectPlatform(nav)
  if (platform) root.dataset.platform = platform
  installDesktopContextMenu(target)
  return true
}
