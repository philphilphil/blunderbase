import { useNoteSymbols } from '@/lib/api/queries'
import { GLYPHS } from '@/lib/chess/classification'
import { glyphOfSign, symbolMeaning } from '@/lib/chess/noteSymbols'
import { cn } from '@/lib/utils'

export interface SymbolMarksProps {
  symbols: readonly string[] | null | undefined
  /**
   * How many are drawn before the rest become a count, for a cell of the move list; elsewhere
   * they are all shown. The title always names every one.
   */
  max?: number
  className?: string
}

/**
 * The signs a person put on a move, after the move: `Qb6? ★`.
 *
 * Text, never a badge. `!` to `??` wear the colours the engine's marks have, because the colour
 * says how good the move was and not who thinks so. They used to be all in the accent to show
 * whose word it was; that read as an unstyled mark rather than as anybody's (the owner,
 * 2026-12-27). Every other sign is a remark and not a grade, and stays grey and light beside it.
 */
export function SymbolMarks({ symbols, max, className }: SymbolMarksProps) {
  const own = useNoteSymbols().data?.own
  if (!symbols || symbols.length === 0) return null
  const shown = max === undefined ? symbols : symbols.slice(0, max)
  const meaning = symbols.map((sign) => symbolMeaning(sign, own)).join(', ')
  return (
    <span
      role="img"
      aria-label={meaning}
      title={meaning}
      data-testid="symbol-marks"
      className={cn(
        'inline-flex items-baseline gap-x-1.5 font-mono',
        // All of them can be a dozen, which has to wrap where the column is narrow: the Notes
        // tab's labels are two signs wide, and ran on under the words beside them. A counted
        // few are for a cell of one line.
        max === undefined ? 'max-w-full flex-wrap' : 'flex-none whitespace-nowrap',
        className,
      )}
    >
      {shown.map((sign) => {
        const glyph = glyphOfSign(sign)
        return (
          <span key={sign} className={glyph ? cn('font-bold', GLYPHS[glyph].textClass) : 'text-dim'}>
            {sign}
          </span>
        )
      })}
      {shown.length < symbols.length ? (
        <span className="text-meta text-dim-2">+{symbols.length - shown.length}</span>
      ) : null}
    </span>
  )
}
