import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * The web app manifest is a static file no code imports, so nothing else notices when an icon
 * is renamed or a theme colour moves: the browser just stops offering to install the app.
 */
const web = path.resolve(import.meta.dirname, '../..')
const read = (file: string) => readFileSync(path.join(web, file), 'utf8')

interface Manifest {
  name: string
  start_url: string
  scope: string
  display: string
  theme_color: string
  background_color: string
  icons: { src: string; sizes: string; type: string; purpose?: string }[]
}
const manifest = JSON.parse(read('public/manifest.webmanifest')) as Manifest

/** Width, height and colour type out of a PNG's header; type 2 is RGB without alpha. */
function png(src: string) {
  const file = readFileSync(path.join(web, 'public', src))
  return { width: file.readUInt32BE(16), height: file.readUInt32BE(20), colour: file[25] }
}

describe('the web app manifest', () => {
  it('opens the app in a window of its own', () => {
    expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' })
    // With credentials, or a proxy that has a login of its own refuses it.
    expect(read('index.html')).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />',
    )
  })

  it('has the icons a browser asks for, each the size it says and none see-through', () => {
    expect(manifest.icons.map((icon) => [icon.sizes, icon.purpose ?? 'any'])).toEqual([
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ])
    for (const icon of manifest.icons) {
      const { width, height, colour } = png(icon.src)
      expect(`${width}x${height}`, icon.src).toBe(icon.sizes)
      expect(colour, icon.src).toBe(2)
    }
    // iOS paints a see-through icon black, and the pawn is nearly black.
    expect(png('apple-touch-icon.png')).toEqual({ width: 180, height: 180, colour: 2 })
  })

  it('wears the dark theme’s colours, the app’s default', () => {
    const css = read('src/index.css')
    expect(css).toContain(`--bb-panel: ${manifest.theme_color};`)
    expect(css).toContain(`--bb-void: ${manifest.background_color};`)
  })
})
