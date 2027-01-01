/**
 * The colour of a way back to the screen the reader came from — the explorer's "← Back to
 * game", and a game's button back to the game a note link was followed from.
 *
 * One constant because they are one feature on two screens and should look it (owner's
 * call, 2026-09-25). A light orange of its own (`--bb-way-back`), tinted the way the row's
 * other lit tools are: purple in the game's bar is "Back to game" out of a variation into the
 * game's own line, which is a different act, teal there is the bar's one affirmative button,
 * and a neutral grey was tried first and sank into the row. Over a `ghost` tool of the bar
 * under the board (`components/ui/tool-bar.tsx`), which is where both of them stand.
 */
export const WAY_BACK =
  'bg-way-back/10 text-way-back hover:not-disabled:not-aria-pressed:bg-way-back/15 hover:not-disabled:text-way-back'
