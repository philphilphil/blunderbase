import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import type { PositionRepertoire, RepertoireNode } from '@/lib/api/types'

import { buildLine } from '../line'
import { InRepertoire, departure, marksOf, repertoireHref } from './RepertoireLinks'

function node(id: number, uci: string, san: string, children: RepertoireNode[] = []): RepertoireNode {
  return { id, uci, san, comment: '', rank: 0, epd: `epd-${id}`, children }
}

/** A Black repertoire that meets 1.e4 with the Sicilian and nothing else. */
const BLACK = [node(1, 'e2e4', 'e4', [node(2, 'c7c5', 'c5')])]

const ENTRY: PositionRepertoire = {
  color: 'black',
  line: ['e2e4'],
  comment: '',
  moves: [node(2, 'c7c5', 'c5')],
}

describe('marksOf', () => {
  it('names the repertoires that hold each move', () => {
    const white: PositionRepertoire = { ...ENTRY, color: 'white', moves: [node(9, 'c7c5', 'c5')] }
    const marks = marksOf([ENTRY, white])
    expect(marks.get('c7c5')).toEqual(['black', 'white'])
    expect(marks.has('e7e5')).toBe(false)
  })

  it('is empty with no answer', () => {
    expect(marksOf(undefined).size).toBe(0)
  })
})

describe('departure', () => {
  it('finds the first move the repertoire does not hold', () => {
    const found = departure('black', BLACK, buildLine(['e2e4', 'e7e5', 'g1f3']).steps)
    expect(found?.kept).toEqual(['e2e4'])
    expect(found?.step.san).toBe('e5')
  })

  it('is nothing for a line still in the repertoire, or one that never entered it', () => {
    expect(departure('black', BLACK, buildLine(['e2e4', 'c7c5']).steps)).toBeNull()
    expect(departure('black', BLACK, buildLine(['d2d4']).steps)).toBeNull()
    expect(departure('black', undefined, buildLine(['e2e4', 'e7e5']).steps)).toBeNull()
  })
})

describe('repertoireHref', () => {
  it('carries the own-games lens and nothing else of the page', () => {
    const search = new URLSearchParams('line=d2d4&source=masters&tc=blitz&period=90d')
    expect(repertoireHref('black', ['e2e4'], search)).toBe(
      '/repertoire?color=black&line=e2e4&tc=blitz&period=90d',
    )
  })
})

describe('InRepertoire', () => {
  function show(entries: PositionRepertoire[], steps = buildLine(['e2e4', 'e7e5']).steps) {
    const left = departure('black', BLACK, steps)
    return render(
      <MemoryRouter>
        <InRepertoire
          entries={entries}
          departures={left ? [left] : []}
          search={new URLSearchParams()}
        />
      </MemoryRouter>,
    )
  }

  it('links into the repertoire that contains the position, by its own move order', () => {
    show([ENTRY])
    expect(screen.getByRole('link', { name: /In your black repertoire/ })).toHaveAttribute(
      'href',
      '/repertoire?color=black&line=e2e4',
    )
    // The position is in that repertoire, so where an earlier walk left it is not news.
    expect(screen.queryByText(/Left your/)).not.toBeInTheDocument()
  })

  it('says where the line left a repertoire, and links to the last prepared position', () => {
    show([])
    const link = screen.getByRole('link', { name: /Left your black repertoire at 1…e5/ })
    expect(link).toHaveAttribute('href', '/repertoire?color=black&line=e2e4')
  })

  it('draws nothing when no repertoire has anything to say', () => {
    const { container } = show([], buildLine(['d2d4']).steps)
    expect(container).toBeEmptyDOMElement()
  })
})
