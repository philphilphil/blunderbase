/**
 * Everything that changes what the board draws, behind one gear under the board.
 *
 * There were two problems with where these lived before. The engine-line-preview settings
 * were behind a 14px gear in a panel header — a good dialog nobody would ever find — and
 * the three standing arrows had no control at all beyond the all-or-nothing `Hints`
 * switch. Both are the same kind of preference (per-browser, judged by looking at the
 * board while you change them), so they are one dialog, opened from the transport row
 * where the reader's hand already is for Flip and the step buttons.
 *
 * Three pages down the side (`ui/side-tabs`), in the order the reader meets what they
 * change. **Board** is the board itself: how a move is written, the standing arrows, the
 * click as a move lands — short settings, most of them made once. **Eval graph** is the
 * shape the evaluation pane draws the game in. **Line preview** is what the board does when
 * a line in a panel is pointed at, the one group with enough controls to need a page of its
 * own. It used to be one long column of six sections in no particular order, taller than a
 * laptop screen; three pages of one fixed height fit on one and never jump as they change.
 *
 * The graph is here for the same reason the rest is: it is judged by looking at it, and the
 * gear that opens this is the nearest control to it. Notation is the odd one out — it
 * reaches every screen that prints a move, not just this one — and it is here rather than
 * on a settings page of its own because the move list beside this gear is where the choice
 * is judged, and because one dialog of per-browser reading preferences is one thing to
 * find, where a general settings page would be a second. None of them has a Save: every
 * store writes straight through, so what is behind the dialog changes as the controls are
 * used. Closing it is Escape, the X, or a click on the backdrop.
 *
 * The words are rationed on purpose. A control whose label needs a paragraph is the wrong
 * control; a section gets one short line at most, and everything else it might have said is
 * visible on the board the moment the box is ticked, which is what this dialog is placed
 * beside. That reasoning stays here in the source, where it costs the reader nothing.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronDown, Settings2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  LinePreviewFields,
  Range,
  SettingsCheck,
  SettingsSection,
} from '@/components/analysis/LinePreviewSettings'
import { Button } from '@/components/ui/button'
import { SideTab, SideTabList } from '@/components/ui/side-tabs'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { setBoardArrowPrefs, useBoardArrowPrefs } from '@/lib/board/arrowPrefs'
import { playMoveSound } from '@/lib/board/moveSound'
import {
  MOVE_SOUND_STEP,
  setMoveSoundPrefs,
  useMoveSoundPrefs,
} from '@/lib/board/moveSoundPrefs'
import { hasLocalLetters, type NotationStyle } from '@/lib/chess/notation'
import { setNotationPrefs, useNotationPrefs } from '@/lib/chess/notationPrefs'
import { useFeatures } from '@/lib/features'
import { DEFAULT_LOCALE, isLocale } from '@/lib/i18n/locale'
import {
  setEvalGraphPrefs,
  useEvalGraphPrefs,
  type EvalGraphMarks,
  type EvalGraphStyle,
} from '@/lib/ui/evalGraphPrefs'
import { useDialog } from '@/lib/ui/useDialog'
import { cn } from '@/lib/utils'

/**
 * The three standing arrows, each with the colour it is drawn in beside its name — the
 * legend and the switch in one row, so there is nowhere else to look up what the blue one
 * meant. The swatches read the `--bb-arrow-*` family, not the panel colours those hues come
 * from, so the dot here is exactly the arrow on the board rather than a saturated cousin.
 *
 * A dot and three words each. The sentence that used to follow every row said what the
 * board says better: tick the box and the arrow appears on the position in front of you.
 */
const ARROWS: { key: 'engine' | 'maia' | 'played'; label: MessageDescriptor; swatch: string }[] = [
  { key: 'engine', label: msg`Engine move`, swatch: 'var(--bb-arrow-engine)' },
  { key: 'maia', label: msg`Maia move`, swatch: 'var(--bb-arrow-maia)' },
  { key: 'played', label: msg`Played move`, swatch: 'var(--bb-arrow-played)' },
]

/**
 * The ways a move can be written, with the example doing the explaining. `local` is the
 * letters of the UI's own language, and in a language whose letters are English that is
 * the only kind of letters there is: the list then drops the English row and calls the
 * local one plain `Letters`, since a choice between two identical things is a puzzle.
 */
const NOTATIONS: { value: NotationStyle; label: MessageDescriptor; onlyLocal?: boolean }[] = [
  { value: 'english', label: msg`English letters (Nc3)`, onlyLocal: true },
  { value: 'local', label: msg`Letters in your language`, onlyLocal: true },
  { value: 'local', label: msg`Letters (Nc3)`, onlyLocal: false },
  // No flag: figurines are figurines in every language.
  { value: 'figurines', label: msg`Figurines (♞c3)` },
]

/** The two shapes the evaluation pane can draw. The option names are the explanation. */
const GRAPH_STYLES: { value: EvalGraphStyle; label: MessageDescriptor }[] = [
  { value: 'bars', label: msg`Bars — one per move` },
  { value: 'area', label: msg`Filled curve` },
]

/** What a flagged move is marked with, quietest first. */
const GRAPH_MARKS: { value: EvalGraphMarks; label: MessageDescriptor }[] = [
  { value: 'none', label: msg`None` },
  { value: 'dots', label: msg`Dots` },
  { value: 'glyphs', label: msg`Glyphs` },
]

type SettingsPage = 'board' | 'graph' | 'preview'

/**
 * The dialog's pages, in the order the reader meets what they change: the board itself, the
 * graph under it, then what the engine panels do to the board when a line is pointed at.
 */
const PAGES: { value: SettingsPage; label: MessageDescriptor }[] = [
  { value: 'board', label: msg`Board` },
  { value: 'graph', label: msg`Eval graph` },
  { value: 'preview', label: msg`Line preview` },
]

/**
 * The one board-settings button on the screen, named so a key can press it.
 *
 * `s` opens the panel by pressing this rather than by lifting the open/closed state up to
 * the page: the button owns the panel, and a second way in would be a second thing to keep
 * in step with it. Escape closes it, which is the panel's own business either way.
 */
export const BOARD_SETTINGS_ID = 'board-settings-button'

/**
 * The gear that opens the panel. A ghost in the board's header strip (with `chevron`), a
 * secondary square in a control row: the caller picks which (`variant`, `size`), since the
 * two rows are drawn to different heights.
 *
 * With `chevron` it ends in a ⌄ and stands after a rule, last among the board's tools: it
 * opens something, where Flip, Hints and Type a move act on the board, so it must not share
 * their silhouette (the clarity pass).
 */
export function BoardSettingsButton({
  className,
  // The gear's own size, for a caller that draws this button beside others and needs the
  // four icons to match (`BoardPanel`'s board toggles).
  iconClassName,
  variant = 'secondary',
  size = 'icon-sm',
  chevron = false,
  unseen = false,
}: {
  className?: string
  iconClassName?: string
  variant?: 'secondary' | 'ghost'
  size?: 'icon-sm' | 'icon-xs' | 'xs'
  chevron?: boolean
  /** Not drawn, but there to be pressed by the key and by a menu; the tour points at the menu. */
  unseen?: boolean
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  // The page survives closing the dialog, so reopening it lands where the reader left off.
  const [page, setPage] = useState<SettingsPage>('board')

  return (
    <>
      <Button
        variant={variant}
        size={size}
        id={BOARD_SETTINGS_ID}
        data-tour={unseen ? undefined : 'board-settings'}
        aria-label={t`Board settings`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t`Board settings — notation, arrows, sound, the eval graph and line preview (S)`}
        onClick={() => setOpen(true)}
        className={cn('flex-none', chevron && 'w-auto gap-0.5 px-1', unseen && 'hidden', className)}
      >
        <Settings2 className={cn('size-3.5', iconClassName)} aria-hidden />
        {chevron ? <ChevronDown className="size-3 flex-none text-dim" aria-hidden /> : null}
      </Button>

      {open ? (
        <BoardSettingsDialog page={page} onPage={setPage} onClose={() => setOpen(false)} />
      ) : null}
    </>
  )
}

function BoardSettingsDialog({
  page,
  onPage,
  onClose,
}: {
  page: SettingsPage
  onPage: (page: SettingsPage) => void
  onClose: () => void
}) {
  const { t, i18n } = useLingui()
  const dialog = useDialog(onClose)

  return (
    <div
      className="bb-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-void/75 px-6 py-[8vh]"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-settings-title"
        tabIndex={-1}
        className="bb-card bb-rise-in flex w-full max-w-2xl flex-col shadow-[0_1rem_3rem_var(--bb-shadow)] outline-none"
      >
        <header className="flex items-start gap-3 border-b border-hairline px-4 py-3.5">
          <div className="flex flex-1 flex-col gap-1">
            <h2 id="board-settings-title" className="text-heading font-semibold text-ink">
              <Trans>Board settings</Trans>
            </h2>
            <p className="text-label text-dim">
              <Trans>This browser only.</Trans>
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t`Close`}
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </header>

        {/* The pages down the side, the chosen one beside them. A fixed height from `sm`
            up, so stepping between pages never resizes the dialog under the pointer. */}
        <div className="flex min-h-0 flex-col sm:h-[min(36rem,76vh)] sm:flex-row">
          <SideTabList label={t`Board settings`} className="sm:w-40">
            {PAGES.map((entry) => (
              <SideTab
                key={entry.value}
                id={`board-settings-tab-${entry.value}`}
                controls="board-settings-page"
                selected={page === entry.value}
                onSelect={() => onPage(entry.value)}
              >
                {i18n._(entry.label)}
              </SideTab>
            ))}
          </SideTabList>
          <div
            role="tabpanel"
            id="board-settings-page"
            aria-labelledby={`board-settings-tab-${page}`}
            className="min-w-0 flex-1 overflow-y-auto bg-surface"
          >
            {page === 'board' ? <BoardPage /> : null}
            {page === 'graph' ? <GraphPage /> : null}
            {page === 'preview' ? <LinePreviewFields /> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * The board itself: how a move is written, the standing arrows, and the click as a move
 * lands — the short settings a reader makes once and the ones judged on the board alone.
 */
function BoardPage() {
  const { t, i18n } = useLingui()
  const arrows = useBoardArrowPrefs()
  const { maia } = useFeatures()
  const sound = useMoveSoundPrefs()
  const notation = useNotationPrefs()
  // Whether the UI's language writes its pieces differently from English — which rows of
  // `NOTATIONS` to offer, and what a stored `english` is called when it does not.
  const localLetters = hasLocalLetters(isLocale(i18n.locale) ? i18n.locale : DEFAULT_LOCALE)
  const notationRows = NOTATIONS.filter(
    (row) => row.onlyLocal === undefined || row.onlyLocal === localLetters,
  )
  const notationValue = !localLetters && notation.style === 'english' ? 'local' : notation.style

  /*
   * The volume control plays what it is setting. There is no other way to know: a number
   * between 0 and 100 says nothing about how loud a room is, and a slider you cannot hear is
   * one you drag, close, step a move, reopen and drag again.
   *
   * Trailing rather than on every step. A sweep across the track fires a change every five
   * percent, and twenty clicks in half a second is a texture, not a level — what you want to
   * hear is the value you *landed* on. So each change cancels the pending click and books
   * another, which makes a slow deliberate drag click per step (every pause outlasts the
   * wait) and a fast sweep click once, at the end. 90 ms is under the threshold where a
   * control feels laggy and well over the length of the click itself.
   */
  const pending = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (pending.current !== null) clearTimeout(pending.current)
    },
    [],
  )
  const previewSound = (volume: number) => {
    if (pending.current !== null) clearTimeout(pending.current)
    pending.current = window.setTimeout(() => {
      pending.current = null
      playMoveSound('move', volume)
    }, 90)
  }

  return (
    <>
      {/* The one setting here that is not about the board: it is what every screen writes a
          move as. See the file comment for why it lives in this dialog. */}
      <SettingsSection
        title={<Trans>Notation</Trans>}
        hint={<Trans>How a move is written, here and on every other screen.</Trans>}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="notation-style">{t`Pieces`}</Label>
          <NativeSelect
            id="notation-style"
            value={notationValue}
            onChange={(event) => setNotationPrefs({ style: event.target.value as NotationStyle })}
            className="h-8 w-56"
          >
            {notationRows.map((row) => (
              <option key={row.value} value={row.value}>
                {i18n._(row.label)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </SettingsSection>

      <SettingsSection
        title={<Trans>Arrows</Trans>}
        hint={<Trans>Drawn on the position the board is showing.</Trans>}
      >
        {/* One wrapping line: three switches, read across in a glance, rather than three
            stacked paragraphs. */}
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {ARROWS.filter((arrow) => arrow.key !== 'maia' || maia).map((arrow) => (
            <div key={arrow.key} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2 flex-none rounded-full"
                style={{ background: arrow.swatch }}
              />
              <SettingsCheck
                id={`board-arrow-${arrow.key}`}
                label={i18n._(arrow.label)}
                checked={arrows[arrow.key]}
                onChange={(on) => setBoardArrowPrefs({ [arrow.key]: on })}
              />
            </div>
          ))}
        </div>
      </SettingsSection>

      {/* The slider is disabled rather than hidden while the sound is off — a control that
          vanishes is a control nobody finds twice — and it plays as it is dragged (see
          `previewSound` above), which is the only way anyone has ever set a volume. */}
      <SettingsSection
        title={<Trans>Sound</Trans>}
        hint={<Trans>A click as each move lands.</Trans>}
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <SettingsCheck
            id="board-sound-enabled"
            label={t`Move sounds`}
            checked={sound.enabled}
            onChange={(on) => {
              setMoveSoundPrefs({ enabled: on })
              // Ticking the box answers itself: you hear the thing you just turned on.
              if (on) previewSound(sound.volume)
            }}
          />
          <Range
            id="board-sound-volume"
            label={t`Level`}
            value={sound.volume}
            min={0}
            max={100}
            step={MOVE_SOUND_STEP}
            suffix="%"
            disabled={!sound.enabled}
            onChange={(volume) => {
              setMoveSoundPrefs({ volume })
              previewSound(volume)
            }}
          />
        </div>
      </SettingsSection>
    </>
  )
}

/** The evaluation graph under the board: the shape it draws the game in, and its marks. */
function GraphPage() {
  const { t, i18n } = useLingui()
  const graph = useEvalGraphPrefs()
  return (
    <SettingsSection
      title={<Trans>Evaluation graph</Trans>}
      hint={<Trans>The game move by move, under the board.</Trans>}
    >
      {/* Two fields, each named by its own label — the section title cannot label two
          controls, and a word over a select is shorter than a sentence beside it. */}
      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="eval-graph-style">{t`Shape`}</Label>
          <NativeSelect
            id="eval-graph-style"
            value={graph.style}
            onChange={(event) => setEvalGraphPrefs({ style: event.target.value as EvalGraphStyle })}
            className="h-8 w-48"
          >
            {GRAPH_STYLES.map((style) => (
              <option key={style.value} value={style.value}>
                {i18n._(style.label)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="eval-graph-marks">{t`Marks`}</Label>
          <NativeSelect
            id="eval-graph-marks"
            value={graph.marks}
            onChange={(event) => setEvalGraphPrefs({ marks: event.target.value as EvalGraphMarks })}
            className="h-8 w-36"
          >
            {GRAPH_MARKS.map((mark) => (
              <option key={mark.value} value={mark.value}>
                {i18n._(mark.label)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
    </SettingsSection>
  )
}
