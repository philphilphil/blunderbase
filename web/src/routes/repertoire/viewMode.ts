/**
 * How the repertoire page draws the repertoire — from the position on the board, or whole.
 *
 * A per-browser reading preference like the notes' (`routes/notes/viewMode.ts`), kept out
 * of the URL for the same reason: the line in the URL says *where* in the repertoire, this
 * says how it is laid out, and a link to a position should open in whichever shape the
 * person opening it reads in.
 *
 * `here` is the default because it is the one that needs no reading: it shows what follows
 * the board and nothing else. `tree` is the whole colour, for looking a line up.
 */
import { viewPreference } from '@/lib/ui/viewPreference'

export type RepertoireView = 'here' | 'tree'

export const REPERTOIRE_VIEW_KEY = 'blunderbase.repertoireView'

const pref = viewPreference<RepertoireView>(REPERTOIRE_VIEW_KEY, ['here', 'tree'], 'here')

export const setRepertoireView = pref.set
export const resetRepertoireView = pref.reset
export const useRepertoireView = pref.use
