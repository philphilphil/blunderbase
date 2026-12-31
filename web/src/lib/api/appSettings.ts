/**
 * The deployment's `AppSettings`, as the screens that edit a slice of it need them.
 *
 * Three screens own part of these values — the Analysis pass, Maia and Correspondence
 * — and `PUT /settings` replaces the lot: an omitted field is a cleared one. So none of
 * them may send just what it edits, and `completeUpdate` is the one place that says what
 * "everything else, untouched" means. The rest is the reading and writing of a number in a
 * box, which is the same three lines wherever it appears.
 */
import type { AppSettings, AppSettingsUpdate } from './types'
import { DEFAULT_MAIA_TARGET_ELO } from './types'

/**
 * The defaults the backend falls back to under an empty box (`services/app_settings.py`).
 * Repeated here rather than fetched because they are what a *page* has to say about a
 * field nobody has set, and a second call to learn them would leave the form blank while
 * it landed.
 */
export const SETTING_DEFAULTS = {
  maia_target_elo: DEFAULT_MAIA_TARGET_ELO,
  maia_on_analysis: 1,
  maia_both_sides: 1,
  analysis_nodes: 500_000,
  analysis_multipv: 2,
  inaccuracy_threshold: 5,
  mistake_threshold: 10,
  blunder_threshold: 15,
  hide_engine_new_games: 0,
  correspondence_enabled: 0,
  assistant_enabled: 0,
  repertoire_enabled: 0,
  maia_enabled: 0,
  note_sharing_enabled: 0,
  note_previews_enabled: 0,
  correspondence_multipv: 3,
  correspondence_task_nodes: 40_000_000,
  correspondence_task_multipv: 3,
} as const

/** The switches of Settings › General › Features, each 0 or 1 and off by default. */
export type FeatureKey =
  | 'correspondence_enabled'
  | 'assistant_enabled'
  | 'repertoire_enabled'
  | 'maia_enabled'
  | 'note_sharing_enabled'
  | 'note_previews_enabled'

/**
 * Whether one optional feature is on: the stored flag, else its default — which is off, so
 * settings that have not landed yet read as off rather than as a guess.
 */
export function featureOn(settings: AppSettings | undefined, key: FeatureKey): boolean {
  return (settings?.[key] ?? SETTING_DEFAULTS[key]) === 1
}

/** What a box holds: a number, or the empty string that means "nobody has set this". */
export function parseSetting(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/** One stored setting as text for its box. The list of Maia levels is not one of these. */
export function settingText(settings: AppSettings | undefined, key: keyof AppSettings): string {
  const value = settings?.[key]
  return value === null || value === undefined || Array.isArray(value) ? '' : String(value)
}

/**
 * Every setting as it stands, so a page that changes one does not clear the others.
 *
 * All but the two switches of note sharing and Maia's, which the server keeps when a save
 * leaves them out. These values are as old as the page: links closed on another device since
 * then must not come open again because somebody saved a node budget here, and a Maia that a
 * runner switched on by bringing one along must not go off again.
 */
export function completeUpdate(settings: AppSettings): AppSettingsUpdate {
  return {
    maia_target_elo: null,
    maia_elos: settings.maia_elos ?? [settings.maia_target_elo],
    maia_on_analysis: settings.maia_on_analysis,
    maia_both_sides: settings.maia_both_sides,
    analysis_nodes: settings.analysis_nodes,
    analysis_multipv: settings.analysis_multipv,
    inaccuracy_threshold: settings.inaccuracy_threshold,
    mistake_threshold: settings.mistake_threshold,
    blunder_threshold: settings.blunder_threshold,
    // Whether new games arrive with the engine hidden: the Analysis settings page edits it, and
    // every other form has to carry it or its next save would switch it off.
    hide_engine_new_games: settings.hide_engine_new_games ?? null,
    // Correspondence mode's four, and the machine's cap. A settings form that left them out would switch the
    // mode off on its next save — the PUT is a replace, and an absent key is a cleared one.
    correspondence_enabled: settings.correspondence_enabled ?? null,
    // The other switches of Settings › General › Features, for the same reason.
    assistant_enabled: settings.assistant_enabled ?? null,
    repertoire_enabled: settings.repertoire_enabled ?? null,
    correspondence_multipv: settings.correspondence_multipv ?? null,
    // The machine's engine cap lives on the Engines page's local machine, and is a full member of the
    // registry like the rest.
    analysis_concurrency: settings.analysis_concurrency ?? null,
    correspondence_task_nodes: settings.correspondence_task_nodes ?? null,
    correspondence_task_multipv: settings.correspondence_task_multipv ?? null,
  }
}
