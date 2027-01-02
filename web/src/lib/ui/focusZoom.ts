/**
 * Keeps an iPhone from zooming the page into a field when it is tapped, and leaving it there.
 *
 * Safari does that for a field whose text it finds smaller than 16px. `index.css` gives every
 * field 16px under a finger, which is not enough wherever the page is shown smaller than it was
 * written, as with Safari's own "aA" size under 100 %: the owner's iPhone still zoomed into the
 * note box (2027-01-02). A `maximum-scale` stops the zoom for good.
 *
 * On an iPhone only. Safari there still lets two fingers zoom a page that says so, and other
 * browsers take it at its word, which would take zooming away from people who need it.
 */
export function stopFocusZoom(agent: string = navigator.userAgent): void {
  if (!/iPhone|iPod/.test(agent)) return
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  if (!viewport || viewport.content.includes('maximum-scale')) return
  viewport.content += ', maximum-scale=1'
}
