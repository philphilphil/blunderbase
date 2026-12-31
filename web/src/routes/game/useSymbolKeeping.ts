import { useCallback, useRef } from 'react'

import { useNoteSymbols, useSaveNoteSymbols } from '@/lib/api/queries'
import type { OwnSymbol } from '@/lib/api/types'
import { MAX_PINS } from '@/lib/chess/noteSymbols'

/**
 * The signs a note box offers beside the six marks: the owner's own and the pinned ones, and
 * the changes the symbol list makes to them. `box` is those as the `NoteComposer`'s props.
 */
export function useSymbolKeeping() {
  const symbols = useNoteSymbols()
  const own = symbols.data?.own
  const pinned = symbols.data?.pinned
  const saveOwn = useSaveNoteSymbols()
  const savePins = useSaveNoteSymbols()
  /**
   * A sign of the owner's own being added right now. It is put on the move in the same gesture
   * (`SymbolPicker`), and the server refuses a sign it has not heard of, so the note waits.
   */
  const adding = useRef<Promise<unknown> | null>(null)
  const { mutateAsync: putOwn } = saveOwn
  const onSaveOwn = useCallback(
    (next: OwnSymbol[]) => {
      // Each save replaces the whole list, so none goes out before the lists have been read.
      if (!own || !pinned) return
      // Somebody who makes a sign means to use it, so a new one is pinned as well.
      const made = next
        .map((entry) => entry.sign)
        .filter((sign) => !own.some((entry) => entry.sign === sign))
      const sent = putOwn(
        made.length > 0
          ? { own: next, pinned: [...pinned, ...made].slice(0, MAX_PINS) }
          : { own: next },
      )
      adding.current = sent
      const done = () => {
        if (adding.current === sent) adding.current = null
      }
      sent.then(done, done)
    },
    [own, pinned, putOwn],
  )
  const { mutate: putPins } = savePins
  const onPin = useCallback(
    (sign: string) => {
      if (!pinned) return
      putPins({
        pinned: pinned.includes(sign) ? pinned.filter((pin) => pin !== sign) : [...pinned, sign],
      })
    },
    [pinned, putPins],
  )
  /** Do `put` once a sign on its way to the server is there. Refused, the list says why. */
  const whenKnown = useCallback((put: () => void) => {
    if (adding.current) adding.current.then(put, () => {})
    else put()
  }, [])

  return {
    box: {
      ownSymbols: own,
      pinned,
      onPin,
      onSaveOwn,
      symbolsLoaded: symbols.data !== undefined,
      savingOwn: saveOwn.isPending,
      ownError: saveOwn.error ?? savePins.error ?? (symbols.data ? null : symbols.error),
    },
    whenKnown,
  }
}
