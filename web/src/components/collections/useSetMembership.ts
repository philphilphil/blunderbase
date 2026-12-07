import { useLingui } from '@lingui/react/macro'
import { useCallback } from 'react'

import { useAddToCollection, useRemoveFromCollection } from '@/lib/api/queries'
import type { Collection } from '@/lib/api/types'
import { toast } from '@/lib/toast'

/**
 * One click of the collection checklist (`CollectionChecklist`): put the games in a
 * collection, or take them out of it, and say so in a toast when that fails. A hook of its
 * own so the games list's right-click menu (`GamesPage`), which offers the same ticks
 * natively, writes them the same way. A toast rather than a line in the list: the popover
 * is a menu, and it has nowhere to keep a red sentence without pushing the rows the owner
 * is aiming at — and a native menu has closed by the time the answer comes. Resolves
 * whether it worked.
 */
export function useSetMembership() {
  const { t } = useLingui()
  const add = useAddToCollection()
  const remove = useRemoveFromCollection()
  return useCallback(
    async (collection: Collection, gameIds: number[], leaving: boolean): Promise<boolean> => {
      try {
        if (leaving) {
          await remove.mutateAsync({ collectionId: collection.id, gameIds })
        } else {
          await add.mutateAsync({ collectionId: collection.id, gameIds })
        }
        return true
      } catch {
        const name = collection.name
        toast.error(
          leaving ? t`Could not take the games out of ${name}.` : t`Could not add the games to ${name}.`,
        )
        return false
      }
    },
    [add, remove, t],
  )
}
