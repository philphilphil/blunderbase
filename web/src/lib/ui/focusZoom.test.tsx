import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { stopFocusZoom } from './focusZoom'

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
const BASE = 'width=device-width, initial-scale=1.0, viewport-fit=cover'

describe('stopFocusZoom', () => {
  let meta: HTMLMetaElement
  beforeEach(() => {
    meta = document.createElement('meta')
    meta.name = 'viewport'
    meta.content = BASE
    document.head.append(meta)
  })
  afterEach(() => meta.remove())

  it('caps the scale on an iPhone, once', () => {
    stopFocusZoom(IPHONE)
    stopFocusZoom(IPHONE)
    expect(meta.content).toBe(`${BASE}, maximum-scale=1`)
  })

  it('leaves every other browser its zoom', () => {
    stopFocusZoom(ANDROID)
    expect(meta.content).toBe(BASE)
  })
})
