/**
 * How wide an element is drawn, as the last of a few steps it has reached.
 *
 * For a layout that depends on the room a pane has rather than on the window: the same window
 * gives it more with the rail folded in, or with the divider beside it dragged. A container
 * query answers that in CSS; this is for what CSS cannot do, which is to mount one arrangement
 * or another. Steps and not the width itself, so that a page renders when its layout changes
 * and not at every pixel of a drag.
 *
 * The width must not depend on the answer, or the two would chase each other: whatever holds
 * the element has to give it the same floor in every arrangement.
 */
import { useCallback, useState } from 'react'

import { rootPx } from './scale'

/**
 * `steps` in `rem`, rising, and the same array at every render. The answer is the largest the
 * element has reached, 0 under the first, and null while there is nothing to measure.
 */
export function useWidthStep(steps: readonly number[]) {
  const [step, setStep] = useState<number | null>(null)
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return
      const measure = () => {
        const width = element.getBoundingClientRect().width / rootPx()
        // Half a hundredth under is there: widths are fractions of a pixel.
        setStep(width > 0 ? (steps.filter((each) => width >= each - 0.005).at(-1) ?? 0) : null)
      }
      // At once, before the first paint, and then whenever it changes.
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(element)
      return () => observer.disconnect()
    },
    [steps],
  )
  return [ref, step] as const
}
