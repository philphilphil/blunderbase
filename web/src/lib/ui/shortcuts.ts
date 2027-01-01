/**
 * Every keyboard shortcut in the app, written down once.
 *
 * The reason this is a table and not a comment somewhere is the overlay. A shortcut list
 * that is maintained by hand beside the handlers goes stale the first time a key moves,
 * and a printed list that lies is worse than none — the reader presses the key, nothing
 * happens, and now they distrust the rest of it. So the overlay reads this, and the board
 * handler (`routes/game/useBoardKeys.ts`) dispatches from this: one row is both the
 * binding and the sentence about it, and there is nowhere for the two to disagree.
 *
 * `press` is what the browser reports as `event.key`; `keys` is what the overlay prints.
 * They are separate on purpose — `ArrowLeft` is not something to show a reader, and `f`
 * and `F` are one shortcut with two spellings rather than two rows in a list. A binding
 * that wants Shift writes it as a `shift+` prefix, which is how `chordOf` spells a
 * keystroke: a letter already carries Shift in its own `event.key` (`j` becomes `J`), an
 * arrow does not, and one spelling for both is what stops that difference leaking into
 * every handler.
 *
 * The shell's own bindings (⌘K, ⌘1–6, ⇧E) are listed but not dispatched from here: they
 * live in the components that own the dialogs, the router and the engine switch, and
 * lifting them out would move code that works to serve a list. What this table owes them
 * is an accurate line.
 *
 * Every word a reader sees is a `MessageDescriptor` rather than a string. These tables are
 * module-level constants: a sentence resolved where it is written would be frozen at import
 * in whatever language was loaded then. The descriptor is resolved where it is drawn
 * instead — `ShortcutsOverlay` is the only thing that prints one.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

/**
 * Typing in a field is never a shortcut.
 *
 * Here rather than beside any one handler because every one of them needs it — the board,
 * the games table, the explorer, the help overlay — and a second spelling of "is the
 * reader writing something" is a second place for a key to be stolen from a text box.
 */
export function isTyping(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null
  return !!element?.closest('input, textarea, select, [contenteditable="true"]')
}

/**
 * Whether this keystroke in a note box means "save it".
 *
 * A bare Enter saves, and Shift+Enter is the new line — the messenger convention, because
 * a note is a remark written in one breath far more often than it is an essay, and the
 * hand that has just typed one reaches for Enter. ⌘/Ctrl+Enter still saves too: it was
 * the binding before and costs nothing to keep. Alt+Enter is left to the platform, and a
 * keystroke that is finishing an IME composition is not a save — the reader is still
 * choosing the character.
 *
 * Here rather than in any one composer because five boxes take a note (the game page, the
 * notes page, the Board's "Save as note…", the explorer's position notes and the
 * correspondence pane with its move comment), and a second spelling of "which Enter" is
 * how two of them end up disagreeing.
 */
export function commitsOnEnter(event: {
  key: string
  shiftKey: boolean
  altKey: boolean
  nativeEvent?: { isComposing?: boolean }
}): boolean {
  if (event.key !== 'Enter') return false
  if (event.shiftKey || event.altKey) return false
  return !event.nativeEvent?.isComposing
}

/** What a board shortcut asks the game view to do. */
export type BoardAction =
  | 'step-back'
  | 'step-forward'
  | 'next-game-move'
  | 'seek-start'
  | 'seek-end'
  | 'next-flagged'
  | 'previous-flagged'
  | 'flip'
  | 'toggle-hints'
  | 'toggle-engine'
  | 'note'
  | 'game-note'
  | 'mark-1'
  | 'mark-2'
  | 'mark-3'
  | 'mark-4'
  | 'mark-5'
  | 'mark-6'
  | 'exit-line'
  | 'jump-back'
  | 'jump-forward'
  | 'play-best'
  | 'type-move'
  | 'board-settings'
  | 'analyse'
  | 'practice'
  | 'retry'
  | 'copy-pgn'
  | 'maia-compare'
  | 'graph-eval'
  | 'graph-time'
  | 'book-tab'
  | 'previous-game'
  | 'next-game'

export interface Shortcut {
  /** What is pressed, as the overlay prints it. One chip per entry. */
  keys: string[]
  /** What it does, in the overlay's words — a phrase, not a sentence. */
  label: MessageDescriptor
}

/**
 * Which heading a board shortcut is printed under.
 *
 * The game view has more keys than any other screen — enough that one list of them is a
 * wall to be searched rather than a thing to be read — so they are filed by what the hand
 * is doing: getting somewhere in the game, changing what the board says, or acting on the
 * game itself. The section is on the shortcut rather than in the overlay so that adding a
 * key still means editing exactly one row.
 */
export type BoardSection = 'Moving about the game' | 'The board' | 'The game itself'

export interface BoardShortcut extends Shortcut {
  /** The `event.key` values that fire it. */
  press: string[]
  action: BoardAction
  section: BoardSection
}

/**
 * How far ⇧← and ⇧→ travel.
 *
 * Five plies rather than ten: a jump is for crossing an opening you have read before, and
 * one that lands two and a half moves away is one you can steer with — ten is far enough
 * that you overshoot and come back, which is two gestures where the arrows were one.
 */
export const JUMP = 5

const MOVING = 'Moving about the game' as const
const BOARD = 'The board' as const
const GAME = 'The game itself' as const

/** The order the overlay prints the game's sections in. */
export const BOARD_SECTIONS: BoardSection[] = [MOVING, BOARD, GAME]

/**
 * The game view's keys.
 *
 * Ordered as a hand would learn them: move about the game first, then how the board is
 * drawn, then what to do to the position. The overlay prints them in this order and so
 * does the transport row's grouping, which is the same argument made in pixels.
 *
 * The four arrows are the whole point of the page under one hand: sideways steps a move,
 * and up and down jump between the moves worth stopping at. Down is forwards, as it is for
 * the wheel over the board and over the engine lines. Home / End keep the ends of the game,
 * which is where the arrows used to go.
 *
 * `,` and `.` jump between flagged moves beside the arrows — the prev/next pair every video
 * player uses, unshifted, symmetric and adjacent under one finger. They replace the `j` /
 * `⇧J` this screen used to carry: a jump backwards is worth as little effort as a jump
 * forwards, and one of those two needed Shift.
 *
 * `Escape` leaves an analysis line rather than doing nothing at the end of one. It is the
 * only key here that is also a browser-wide idiom, and it means the same thing here as it
 * does everywhere else: back out of what you stepped into.
 */
export const BOARD_SHORTCUTS: BoardShortcut[] = [
  // Moving about the game.
  {
    section: MOVING,
    action: 'step-back',
    press: ['ArrowLeft'],
    keys: ['←'],
    label: msg`One move back`,
  },
  {
    section: MOVING,
    action: 'step-forward',
    press: ['ArrowRight'],
    keys: ['→'],
    label: msg`One move on`,
  },
  // → walks whatever the board is on, a line included; ↵ always means the game. Off a line
  // the two are the same key, and inside one ↵ is the way back that also moves on, so
  // Space-Space-↵ reads the engine's idea and then carries on with the game.
  {
    section: MOVING,
    action: 'next-game-move',
    press: ['Enter'],
    keys: ['↵'],
    label: msg`The game’s next move, leaving any line`,
  },
  {
    section: MOVING,
    action: 'previous-flagged',
    press: ['ArrowUp', ','],
    keys: ['↑', ','],
    label: msg`The previous flagged move`,
  },
  {
    section: MOVING,
    action: 'next-flagged',
    press: ['ArrowDown', '.'],
    keys: ['↓', '.'],
    label: msg`The next flagged move`,
  },
  {
    section: MOVING,
    action: 'jump-back',
    press: ['shift+ArrowLeft'],
    keys: ['⇧←'],
    label: msg`${JUMP} moves back`,
  },
  {
    section: MOVING,
    action: 'jump-forward',
    press: ['shift+ArrowRight'],
    keys: ['⇧→'],
    label: msg`${JUMP} moves on`,
  },
  {
    section: MOVING,
    action: 'seek-start',
    press: ['Home'],
    keys: ['Home'],
    label: msg`The starting position`,
  },
  {
    section: MOVING,
    action: 'seek-end',
    press: ['End'],
    keys: ['End'],
    label: msg`The last move`,
  },
  {
    section: MOVING,
    action: 'previous-game',
    press: ['['],
    keys: ['['],
    label: msg`Previous game in your games list`,
  },
  {
    section: MOVING,
    action: 'next-game',
    press: [']'],
    keys: [']'],
    label: msg`Next game in your games list`,
  },

  // What the board draws, and what the engines are asked.
  {
    section: BOARD,
    action: 'flip',
    press: ['f', 'F'],
    keys: ['F'],
    label: msg`Flip the board`,
  },
  {
    section: BOARD,
    action: 'toggle-hints',
    press: ['h', 'H'],
    keys: ['H'],
    label: msg`Hints — the board’s arrows and the engine columns`,
  },
  {
    section: BOARD,
    action: 'toggle-engine',
    press: ['e', 'E'],
    keys: ['E'],
    label: msg`The live engine on this position`,
  },
  // One key per pane, named after what it opens: `L` for Maia's levels (`M` types a move,
  // `H` is hints), `V` for the eValuation (`E` is the live engine), `T` for time, `B` for
  // book. A key that opens a tab opens it rather than cycling, and pressed again folds the
  // pane away, so it never lands on another tab.
  {
    section: BOARD,
    action: 'maia-compare',
    press: ['l', 'L'],
    keys: ['L'],
    label: msg`Maia — every level side by side, or back to one`,
  },
  {
    section: BOARD,
    action: 'graph-eval',
    press: ['v', 'V'],
    keys: ['V'],
    label: msg`The evaluation graph, and again to fold it away`,
  },
  {
    section: BOARD,
    action: 'graph-time',
    press: ['t', 'T'],
    keys: ['T'],
    label: msg`The move-time graph, and again to fold it away`,
  },
  {
    section: BOARD,
    action: 'book-tab',
    press: ['b', 'B'],
    keys: ['B'],
    label: msg`Your book for this position, and again to fold it away`,
  },
  // Space: it is the biggest key under the hand, and walking the engine's line move by move
  // is what a review does far more often than anything else here.
  {
    section: BOARD,
    action: 'play-best',
    press: [' '],
    keys: ['Space'],
    label: msg`Play the engine’s move onto the board`,
  },
  // `M` as on Lichess, where the same key opens the same box: a reader who plays there has
  // it in their hand already.
  {
    section: BOARD,
    action: 'type-move',
    press: ['m', 'M'],
    keys: ['M'],
    label: msg`Type a move — Nf3, exd5, O-O — instead of dragging it`,
  },
  {
    section: BOARD,
    action: 'board-settings',
    press: ['s', 'S'],
    keys: ['S'],
    label: msg`Board settings — arrows, sound, the eval graph`,
  },
  {
    section: BOARD,
    action: 'exit-line',
    press: ['Escape'],
    keys: ['Esc'],
    label: msg`Back to the game`,
  },

  // Acting on the game.
  {
    section: GAME,
    action: 'note',
    press: ['n', 'N'],
    keys: ['N'],
    label: msg`Write a note about this position`,
  },
  // The same box with its switch on Game: a note that names no position and so comes back
  // under this game only. Shift on the same letter, so the hand that knows N knows it.
  {
    section: GAME,
    action: 'game-note',
    press: ['shift+N'],
    keys: ['⇧N'],
    label: msg`Write a note about the whole game`,
  },
  // The six marks in the order the note box shows them (`QUICK_MARKS`). Digits and not the
  // signs themselves: `?` raises this list on every screen, and has to keep doing it here.
  { section: GAME, action: 'mark-1', press: ['1'], keys: ['1'], label: msg`Mark the move !` },
  { section: GAME, action: 'mark-2', press: ['2'], keys: ['2'], label: msg`Mark the move !!` },
  { section: GAME, action: 'mark-3', press: ['3'], keys: ['3'], label: msg`Mark the move !?` },
  { section: GAME, action: 'mark-4', press: ['4'], keys: ['4'], label: msg`Mark the move ?!` },
  { section: GAME, action: 'mark-5', press: ['5'], keys: ['5'], label: msg`Mark the move ?` },
  { section: GAME, action: 'mark-6', press: ['6'], keys: ['6'], label: msg`Mark the move ??` },
  // One key for one dialog rather than a key per kind of run: what to stop at, how many
  // lines and which moves are choices, and a key cannot carry them.
  {
    section: GAME,
    action: 'analyse',
    press: ['a', 'A'],
    keys: ['A'],
    label: msg`Analyse game…`,
  },
  // One key both ways: it opens the practice dialog, and while a practice game is on it
  // ends it, so the hand that started one has one thing to press to stop.
  {
    section: GAME,
    action: 'practice',
    press: ['p', 'P'],
    keys: ['P'],
    label: msg`Practise from this position against the computer, or stop`,
  },
  // The same both ways as P, for the same reason.
  {
    section: GAME,
    action: 'retry',
    press: ['r', 'R'],
    keys: ['R'],
    label: msg`Retry your mistakes in this game, or stop`,
  },
  {
    section: GAME,
    action: 'copy-pgn',
    press: ['c', 'C'],
    keys: ['C'],
    label: msg`Copy the PGN`,
  },
]

export interface ShortcutGroup {
  name: MessageDescriptor
  /**
   * Where the group applies, tested against the pathname. A group with no `where` is
   * everywhere, and the overlay prints it whatever screen it was raised from.
   */
  where?: RegExp
  shortcuts: Shortcut[]
}

/** The key that raises the overlay, and the one thing about it a component needs to know. */
export const HELP_KEY = '?'

/** A library game or a model game out of the reference books: the same screen either way. */
const READING_A_GAME = /^\/(games\/[^/]+|reference\/)/

/**
 * A board section's heading, in the reader's language.
 *
 * The union itself stays English: it is the discriminator a row is filed under, not the
 * words — a section that renamed itself with the locale would stop matching its own rows.
 */
const SECTION_NAMES: Record<BoardSection, MessageDescriptor> = {
  [MOVING]: msg`Moving about the game`,
  [BOARD]: msg`The board`,
  [GAME]: msg`The game itself`,
}

/**
 * The game view's keys that the Board binds as well (`routes/board/BoardPage.tsx`): the
 * ones that need no stored game behind them. The page's handlers and this set are the
 * same list, and `BoardPage.test.tsx` holds them to it.
 */
export const BOARD_PAGE_ACTIONS: ReadonlySet<BoardAction> = new Set<BoardAction>([
  'step-back',
  'step-forward',
  'jump-back',
  'jump-forward',
  'seek-start',
  'seek-end',
  'flip',
  'toggle-engine',
  'play-best',
  'board-settings',
  'copy-pgn',
])

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    name: msg`Anywhere`,
    shortcuts: [
      { keys: ['⌘K'], label: msg`Search games, opponents, openings and notes` },
      { keys: ['⇧E'], label: msg`Hide the engine's evaluations, flags and panels` },
      { keys: ['?'], label: msg`This list` },
      { keys: ['⌘1'], label: msg`Dashboard` },
      { keys: ['⌘2'], label: msg`Games` },
      { keys: ['⌘3'], label: msg`Explorer` },
      { keys: ['⌘4'], label: msg`Notes` },
      { keys: ['⌘5'], label: msg`Stats` },
      { keys: ['⌘6'], label: msg`Collections` },
      { keys: ['⌘⇧I'], label: msg`Import` },
      { keys: ['Esc'], label: msg`Close whatever is open` },
    ],
  },
  ...BOARD_SECTIONS.map(
    (section): ShortcutGroup => ({
      name: SECTION_NAMES[section],
      where: READING_A_GAME,
      shortcuts: BOARD_SHORTCUTS.filter((shortcut) => shortcut.section === section),
    }),
  ),
  {
    name: msg`The library table`,
    where: /^\/games\/?$/,
    shortcuts: [
      { keys: ['↑', '↓'], label: msg`Move along the rows` },
      { keys: ['Home', 'End'], label: msg`The first and the last row` },
      { keys: ['↵'], label: msg`Open the game under the cursor` },
      { keys: ['/'], label: msg`Search the library` },
      { keys: ['Esc'], label: msg`Leave the search box, keeping what was typed` },
    ],
  },
  {
    // The Board takes the game view's own keys (`useBoardKeys`), so its list is the same
    // rows rather than a second spelling of them: whatever the game view calls a key and
    // whatever it does there is what it is called and does here.
    name: msg`The Board`,
    where: /^\/board/,
    shortcuts: BOARD_SHORTCUTS.filter((shortcut) => BOARD_PAGE_ACTIONS.has(shortcut.action)),
  },
  {
    name: msg`Walking a line`,
    where: /^\/(explorer|repertoire)/,
    shortcuts: [
      { keys: ['←'], label: msg`Back one move` },
      { keys: ['→'], label: msg`Forward, back down the line you just left` },
    ],
  },
]

/** The groups worth printing on this screen: the global ones, plus whatever matches. */
export function shortcutsFor(pathname: string, { maia = true } = {}): ShortcutGroup[] {
  const groups = SHORTCUT_GROUPS.filter((group) => !group.where || group.where.test(pathname))
  if (maia) return groups
  // With Maia switched off its pane is not on the screen, and its key does nothing.
  return groups.map((group) => ({
    ...group,
    shortcuts: group.shortcuts.filter(
      (shortcut) => !('action' in shortcut) || shortcut.action !== 'maia-compare',
    ),
  }))
}

/**
 * One keystroke, spelled the way `press` spells it.
 *
 * Shift is written out even where the browser has already folded it into the key (`J`), so
 * that a table entry and a real event are compared as the same kind of thing.
 */
export function chordOf(event: KeyboardEvent): string {
  return event.shiftKey ? `shift+${event.key}` : event.key
}

/**
 * The board's keystroke → action lookup, built from the table above.
 *
 * A map rather than a switch so that adding a row to `BOARD_SHORTCUTS` is the whole change:
 * the binding, the overlay's line and the dispatch all come from it.
 */
export const BOARD_KEYS: ReadonlyMap<string, BoardAction> = new Map(
  BOARD_SHORTCUTS.flatMap((shortcut) =>
    shortcut.press.map((key) => [key, shortcut.action] as const),
  ),
)
