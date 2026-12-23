import { afterEach, describe, expect, it } from 'vitest'

import { detectPlatform, inDesktopShell, installDesktopShell } from './shell'

const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)'

function nav(platform: string, userAgent: string, hint?: string) {
  return { platform, userAgent, ...(hint === undefined ? {} : { userAgentData: { platform: hint } }) }
}

afterEach(() => {
  delete document.documentElement.dataset.shell
  delete document.documentElement.dataset.platform
})

describe('detectPlatform', () => {
  it('reads the three webviews the shell runs in', () => {
    expect(detectPlatform(nav('MacIntel', MAC_UA))).toBe('macos')
    expect(detectPlatform(nav('Win32', WINDOWS_UA, 'Windows'))).toBe('windows')
    expect(detectPlatform(nav('Linux x86_64', LINUX_UA))).toBe('linux')
  })

  it('trusts the client hint over the legacy platform string', () => {
    expect(detectPlatform(nav('', WINDOWS_UA, 'Windows'))).toBe('windows')
    expect(detectPlatform(nav('Linux x86_64', LINUX_UA, 'macOS'))).toBe('macos')
  })

  it('falls back to the user agent when platform is empty', () => {
    expect(detectPlatform(nav('', MAC_UA))).toBe('macos')
    expect(detectPlatform(nav('', LINUX_UA))).toBe('linux')
  })

  it('does not take Darwin for Windows', () => {
    expect(detectPlatform(nav('', 'Darwin/24.0'))).toBeNull()
  })

  it('names nothing it cannot recognise', () => {
    expect(detectPlatform(nav('', ''))).toBeNull()
    expect(detectPlatform(nav('', 'SomethingElse/1.0', ''))).toBeNull()
  })
})

describe('installDesktopShell', () => {
  it('leaves a browser tab exactly as it was', () => {
    expect(installDesktopShell(false, document, nav('MacIntel', MAC_UA))).toBe(false)
    expect(document.documentElement.hasAttribute('data-shell')).toBe(false)
    expect(document.documentElement.hasAttribute('data-platform')).toBe(false)
  })

  it('does nothing without a bridge by default (the test page has none)', () => {
    expect(installDesktopShell()).toBe(false)
    expect(document.documentElement.hasAttribute('data-shell')).toBe(false)
    expect(inDesktopShell()).toBe(false)
  })

  it('marks the document with the shell and the platform when the bridge is there', () => {
    expect(installDesktopShell(true, document, nav('Win32', WINDOWS_UA, 'Windows'))).toBe(true)
    expect(document.documentElement.getAttribute('data-shell')).toBe('desktop')
    expect(inDesktopShell()).toBe(true)
    expect(document.documentElement.getAttribute('data-platform')).toBe('windows')
  })

  it('marks the shell but names no platform it cannot recognise', () => {
    installDesktopShell(true, document, nav('', ''))
    expect(document.documentElement.getAttribute('data-shell')).toBe('desktop')
    expect(document.documentElement.hasAttribute('data-platform')).toBe(false)
  })

  it('installs the context-menu guard only in the shell', () => {
    const rightClick = (target: Document) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      target.body.dispatchEvent(event)
      return event.defaultPrevented
    }
    const browser = document.implementation.createHTMLDocument()
    installDesktopShell(false, browser, nav('MacIntel', MAC_UA))
    expect(rightClick(browser)).toBe(false)

    const shell = document.implementation.createHTMLDocument()
    installDesktopShell(true, shell, nav('MacIntel', MAC_UA))
    expect(rightClick(shell)).toBe(true)
  })
})
