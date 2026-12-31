import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { COMPOSER_TEXT_ID, type ComposerFocus } from './components/NoteComposer'

/**
 * The keyboard in the note box of a page that mounts a new box for each place.
 *
 * `focus` puts it there. The box may not be there yet, because the same press opens it or, on a
 * phone, because it is in another tab, so the request also waits for the next render: that is
 * the counter and its effect. A box that is there takes it at once, and `carry` hands it on to
 * the next one if the same press has moved it to another place.
 */
export function useComposerFocus() {
  const carried = useRef<ComposerFocus | null>(null)
  useEffect(() => {
    // Handed on within a commit or not at all: a box that opens later was not being typed in.
    carried.current = null
  })
  const carry = useMemo(
    () => ({
      take: () => carried.current,
      leave: (focus: ComposerFocus) => {
        carried.current = focus
      },
    }),
    [],
  )
  const [request, setRequest] = useState(0)
  const focus = useCallback(() => {
    document.getElementById(COMPOSER_TEXT_ID)?.focus()
    setRequest((count) => count + 1)
  }, [])
  useEffect(() => {
    if (request > 0) document.getElementById(COMPOSER_TEXT_ID)?.focus()
  }, [request])
  const blur = useCallback(() => {
    const box = document.getElementById(COMPOSER_TEXT_ID)
    if (box && box === document.activeElement) box.blur()
  }, [])
  return { carry, focus, blur }
}
