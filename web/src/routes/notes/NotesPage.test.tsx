import { QueryClient } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Providers } from '@/app/Providers'
import { hostOpenOnBoard } from '@/lib/board/openOnBoard'
import type { NoteResponse, TagCount } from '@/lib/api/types'
import { MOBILE_QUERY, TOUCH_QUERY } from '@/lib/ui/media'
import { ChromeActions } from '@/test/chrome'

import { NotesPage } from './NotesPage'
import { NOTE_VIEW_KEY, resetNoteView } from './viewMode'

class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  close() {}
}

/** A phone: narrow, and pressed with a finger. */
function onPhone() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === MOBILE_QUERY || query === TOUCH_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 5 4'

const NOTES: NoteResponse[] = [
  {
    id: 1,
    text: 'The bishop has nothing to do on b5 here.',
    tags: ['opening'],
    game_id: 10,
    ply: 8,
    fen: FEN,
    source: 'web',
    game: {
      id: 10,
      white: 'phib',
      black: 'maia',
      result: '1-0',
      date: '2026-08-20',
      is_owner_game: true,
      opponent: 'maia',
      opponent_rating: 1650,
      outcome: 'win',
      speed: 'blitz',
    },
    move: { ply: 8, move_number: 4, color: 'black', san: 'Bb4', label: '4... Bb4' },
    position_games: 3,
    position_reference_games: 1,
    created_at: '2026-08-20T10:00:00Z',
    updated_at: '2026-08-20T10:00:00Z',
  },
  {
    id: 2,
    text: 'Loose thought about rook endings.',
    tags: ['endgame'],
    source: 'mcp',
    created_at: '2026-08-21T10:00:00Z',
    updated_at: '2026-08-21T10:00:00Z',
  },
]

const TAGS: TagCount[] = [
  { tag: 'opening', notes: 4 },
  { tag: 'endgame', notes: 2 },
]

/** The note `?note=` names when it is not in the filtered list. */
const LINKED: NoteResponse = {
  id: 99,
  text: 'A note about a bare position.',
  tags: [],
  fen: FEN,
  created_at: '2026-08-01T10:00:00Z',
  updated_at: '2026-08-01T10:00:00Z',
}

const DRAWN = [
  { orig: 'e2', dest: 'e4', brush: 'green' },
  { orig: 'd4', dest: null, brush: 'red' },
] as const

/** A note with a sign and drawings and no words. */
const WORDLESS: NoteResponse = {
  id: 3,
  text: '',
  tags: [],
  game_id: 10,
  ply: 8,
  symbols: ['??'],
  shapes: [...DRAWN],
  move: NOTES[0]!.move,
  game: NOTES[0]!.game,
  created_at: '2026-08-22T10:00:00Z',
  updated_at: '2026-08-22T10:00:00Z',
}

/** What `GET /notes` and `GET /notes/symbols` answer, unless a test says otherwise. */
let listed: NoteResponse[]
let used: { symbol: string; notes: number }[]

/** What `GET /settings` answers: nothing switched on, unless a test does. */
let settings: Record<string, number>

function stubFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const path = url.split('?')[0]!
    if ((init?.method ?? 'GET') === 'PATCH') {
      const sent = JSON.parse(String(init?.body)) as { text?: string }
      return json(200, { ...NOTES[0], text: sent.text ?? NOTES[0]!.text })
    }
    if (path.endsWith('/settings')) return json(200, settings)
    if (path.endsWith('/notes/tags')) return json(200, TAGS)
    if (path.endsWith('/notes/symbols')) return json(200, { own: [], used })
    if (path.endsWith('/notes/export')) {
      return new Response('# notes', {
        status: 200,
        headers: {
          'content-type': 'text/markdown',
          'content-disposition': 'attachment; filename="blunderbase-notes.md"',
        },
      })
    }
    if (path.endsWith('/notes/99')) return json(200, LINKED)
    if (path.endsWith('/notes')) return json(200, listed)
    return json(404, { error: 'not_found', detail: path })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** jsdom in this setup exposes no `localStorage`, so the tests bring their own (see
 *  `dashboard/RatingCard.test.tsx`). */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}

/** Every URL the page asked `GET /notes` for, in order. */
function listedWith(): string[] {
  return vi
    .mocked(fetch)
    .mock.calls.map(([input]) => String(input))
    .filter((url) => /\/notes(\?|$)/.test(url))
}

function draw(entry = '/notes') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <NotesPage />
        <ChromeActions />
      </MemoryRouter>
    </Providers>,
  )
}

beforeEach(() => {
  settings = { maia_target_elo: 1500 }
  listed = NOTES
  used = []
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('localStorage', memoryStorage())
  stubFetch()
  resetNoteView()
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetNoteView()
})

describe('NotesPage', () => {
  it('lists the notes flat under date rules, newest first', async () => {
    draw()

    // No game headings any more — a game is where a note was written, not what it is
    // about, and the rules that replaced them are cut from when it was written.
    expect(await screen.findByText('The bishop has nothing to do on b5 here.')).toBeInTheDocument()
    expect(screen.queryByText('phib vs maia')).not.toBeInTheDocument()
    expect(screen.queryByText('Opening lines and loose notes')).not.toBeInTheDocument()
    expect(screen.getByText('August 2026')).toBeInTheDocument()

    // The game note draws its position, and links into the game at its ply.
    expect(screen.getByRole('img', { name: 'The position at 4... Bb4' })).toBeInTheDocument()
    const origin = screen.getByRole('link', { name: /Written on 4\.\.\. Bb4 in phib vs maia/ })
    expect(origin).toHaveAttribute('href', '/games/10?ply=8')
  })

  it('says where a note was written and where else the position turns up', async () => {
    draw()

    // Both counts, kept apart: the owner's games are what the explorer will show for the
    // position, and a model game is outside every one of their statistics.
    const explorer = await screen.findByRole('link', {
      name: 'In 3 of your games and 1 model game',
    })
    expect(explorer).toHaveAttribute('href', `/explorer?fen=${encodeURIComponent(FEN)}`)

    // A loose note came from nowhere and applies nowhere: no provenance row at all.
    const loose = document.querySelector('[data-note-id="2"]')!
    expect(loose.querySelectorAll('a')).toHaveLength(0)
  })

  it('opens in full, switches to the grid, and remembers it under its old name', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('The bishop has nothing to do on b5 here.')

    // Full is the default and draws no placeholder: a note with no position simply has no
    // board beside it.
    expect(screen.getByRole('radio', { name: 'Full' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByText('no position')).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Grid' }))

    // Same notes, same rules, different shape — and the boardless note says what it is
    // rather than leaving a hole in the grid.
    expect(screen.getByText('The bishop has nothing to do on b5 here.')).toBeInTheDocument()
    expect(screen.getByText('August 2026')).toBeInTheDocument()
    expect(screen.getByText('no position')).toBeInTheDocument()
    // The stored value is the one browsers already hold, so nobody loses their view.
    expect(window.localStorage.getItem(NOTE_VIEW_KEY)).toBe('sheet')

    await user.click(screen.getByRole('radio', { name: 'Full' }))
    expect(screen.queryByText('no position')).not.toBeInTheDocument()
  })

  it('lists one line per note with the game it came from, and opens a row in place', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('The bishop has nothing to do on b5 here.')

    await user.click(screen.getByRole('radio', { name: 'List' }))
    expect(window.localStorage.getItem(NOTE_VIEW_KEY)).toBe('list')

    // Where each note came from, on its own line: the move, the opponent and the result.
    const row = document.querySelector('[data-note-row="1"]')!
    expect(row).toHaveTextContent('4... Bb4')
    expect(row).toHaveTextContent('maia')
    expect(row).toHaveTextContent('1650')
    expect(row).toHaveTextContent('1–0')
    const own = within(row as HTMLElement)
    const toggle = own.getByRole('button', { name: /The bishop has nothing to do/ })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    // The open note has the tools, and the row gives up its own: one set, never two.
    expect(own.getAllByRole('button', { name: 'Rewrite this note' })).toHaveLength(1)
    expect(own.getAllByRole('button', { name: 'Delete this note' })).toHaveLength(1)
  })

  it('rewrites and forgets from a closed row of the list', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(NOTE_VIEW_KEY, 'list')
    resetNoteView()
    draw()
    await screen.findByText('Loose thought about rook endings.')
    const row = within(document.querySelector<HTMLElement>('[data-note-row="2"]')!)

    // The bin asks first, and opens nothing under the dialog, whichever way it is answered.
    await user.click(row.getByRole('button', { name: 'Delete this note' }))
    const question = within(screen.getByRole('dialog', { name: 'Delete this note?' }))
    expect(question.getByText('Loose thought about rook endings.')).toBeInTheDocument()
    await user.click(question.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(row.queryByRole('textbox', { name: 'Note' })).toBeNull()
    expect(document.querySelector('[data-note-id="2"]')).toBeNull()

    // The pencil opens the note with the editor already in it.
    await user.click(row.getByRole('button', { name: 'Rewrite this note' }))
    expect(row.getByRole('textbox', { name: 'Note' })).toHaveValue(
      'Loose thought about rook endings.',
    )
  })

  it('opens a row already on screen when a link names its note', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(NOTE_VIEW_KEY, 'list')
    resetNoteView()
    draw()
    await screen.findByText('Loose thought about rook endings.')

    // A loose note's ↗ goes to `/notes?note=2`: same page, same rows, nothing remounts.
    const row = document.querySelector<HTMLElement>('[data-note-row="2"]')!
    const toggle = within(row).getByRole('button', { name: /Loose thought/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(within(row).getByRole('link', { name: 'Open where this note was written' }))

    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'))
  })

  it('re-asks for one opponent when a name in the list is clicked', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(NOTE_VIEW_KEY, 'list')
    resetNoteView()
    draw()
    await screen.findByText('The bishop has nothing to do on b5 here.')

    await user.click(screen.getByRole('button', { name: 'maia' }))

    await waitFor(() => expect(listedWith().some((url) => url.includes('opponent=maia'))).toBe(true))
  })

  it('rewrites a note in either view, because a view you cannot write from is one you leave', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(NOTE_VIEW_KEY, 'sheet')
    resetNoteView()
    draw()
    await screen.findByText('The bishop has nothing to do on b5 here.')

    await user.click(screen.getAllByRole('button', { name: 'Rewrite this note' })[0]!)
    const box = screen.getByRole('textbox', { name: 'Note' })
    await user.clear(box)
    await user.type(box, 'the bishop is fine, it was the knight')
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      const written = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PATCH')
      expect(written).toHaveLength(1)
      expect(String(written[0]![0])).toContain('/notes/1')
    })
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull())
  })

  it('has no link icon until note sharing is on, and then keeps it while rewriting', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('Loose thought about rook endings.')
    expect(screen.queryByRole('button', { name: 'Copy link to this note' })).toBeNull()
    cleanup()

    settings = { maia_target_elo: 1500, note_sharing_enabled: 1 }
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    })
    draw()
    await screen.findByText('Loose thought about rook endings.')
    const card = within(document.querySelector<HTMLElement>('[data-note-id="2"]')!)
    await card.findByRole('button', { name: 'Copy link to this note' })

    // Rewriting takes the pencil and the bin away and leaves the link, which is to the note.
    await user.click(card.getByRole('button', { name: 'Rewrite this note' }))
    expect(card.queryByRole('button', { name: 'Delete this note' })).toBeNull()
    await user.type(card.getByRole('textbox', { name: 'Note' }), ' And pawns.')
    await user.click(card.getByRole('button', { name: 'Copy link to this note' }))

    await waitFor(() => expect(copied).toEqual([`${window.location.origin}/notes?note=2`]))
    expect(card.getByRole('textbox', { name: 'Note' })).toHaveValue(
      'Loose thought about rook endings. And pawns.',
    )
  })

  it('leaves the tools of a closed row as they are, and has the link in the open note', async () => {
    const user = userEvent.setup()
    settings = { maia_target_elo: 1500, note_sharing_enabled: 1 }
    window.localStorage.setItem(NOTE_VIEW_KEY, 'list')
    resetNoteView()
    draw()
    await screen.findByText('Loose thought about rook endings.')
    const row = within(document.querySelector<HTMLElement>('[data-note-row="2"]')!)
    expect(row.queryByRole('button', { name: 'Copy link to this note' })).toBeNull()

    await user.click(row.getByRole('button', { name: /Loose thought/ }))
    expect(await row.findByRole('button', { name: 'Copy link to this note' })).toBeEnabled()
  })

  it('gives a finger one bar of tools per note, and the bin asks first', async () => {
    onPhone()
    const user = userEvent.setup()
    draw()
    await screen.findByText('Loose thought about rook endings.')

    const placed = within(document.querySelector<HTMLElement>('[data-note-id="1"]')!)
    const bar = within(placed.getByRole('group', { name: 'This note' }))
    expect(bar.getByRole('link', { name: 'Game' })).toHaveAttribute('href', '/games/10?ply=8')
    expect(bar.getByRole('link', { name: 'Explorer' })).toBeInTheDocument()
    expect(bar.getByRole('button', { name: 'Board' })).toBeInTheDocument()
    // What the links said is still there to read.
    expect(placed.getByText(/Written on/)).toHaveTextContent('4... Bb4')

    // A loose note has no game and no position, so only its own two.
    const loose = within(document.querySelector<HTMLElement>('[data-note-id="2"]')!)
    expect(loose.queryByRole('link')).toBeNull()
    await user.click(loose.getByRole('button', { name: 'Delete' }))
    const question = within(screen.getByRole('dialog', { name: 'Delete this note?' }))
    await user.click(question.getByRole('button', { name: 'Cancel' }))

    await user.click(loose.getByRole('button', { name: 'Edit' }))
    expect(loose.getByRole('textbox', { name: 'Note' })).toHaveValue(
      'Loose thought about rook endings.',
    )
  })

  it('has the link behind the ⋯ of that bar while note sharing is on', async () => {
    onPhone()
    settings = { maia_target_elo: 1500, note_sharing_enabled: 1 }
    const user = userEvent.setup()
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    })
    draw()
    await screen.findByText('Loose thought about rook endings.')
    const card = within(document.querySelector<HTMLElement>('[data-note-id="2"]')!)
    await user.click(await card.findByRole('button', { name: 'More' }))
    expect(card.getByRole('menuitem', { name: 'Delete this note' })).toBeInTheDocument()
    await user.click(card.getByRole('menuitem', { name: 'Copy link to this note' }))
    await waitFor(() => expect(copied).toEqual([`${window.location.origin}/notes?note=2`]))
  })

  it('makes a row of the list one button on a phone', async () => {
    onPhone()
    window.localStorage.setItem(NOTE_VIEW_KEY, 'list')
    resetNoteView()
    const user = userEvent.setup()
    draw()
    await screen.findByText('Loose thought about rook endings.')
    const row = within(document.querySelector<HTMLElement>('[data-note-row="1"]')!)
    expect(row.getAllByRole('button')).toHaveLength(1)
    await user.click(row.getByRole('button'))
    expect(row.getByRole('group', { name: 'This note' })).toBeInTheDocument()
  })

  it('re-asks with the tag when a tag chip is clicked', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('Loose thought about rook endings.')

    await user.click(screen.getByRole('button', { name: 'endgame' }))

    // `tag=` in the address, `tags=` to the API — the two vocabularies are not the same.
    await waitFor(() => expect(listedWith().some((url) => url.includes('tags=endgame'))).toBe(true))
  })

  it('filters by the words typed into "Filter notes…"', async () => {
    const user = userEvent.setup()
    draw()
    await screen.findByText('Loose thought about rook endings.')

    await user.type(screen.getByRole('textbox', { name: 'Filter notes' }), 'rook')

    // `q=` in the address, `query=` to the API.
    await waitFor(() => expect(listedWith().some((url) => url.includes('query=rook'))).toBe(true))
  })

  it('fetches the note a link named when the filters do not show it', async () => {
    draw('/notes?note=99&scope=game')

    expect(await screen.findByText('The note you followed')).toBeInTheDocument()
    expect(screen.getByText('A note about a bare position.')).toBeInTheDocument()
  })

  it('exports over the filters on screen', async () => {
    const user = userEvent.setup()
    const created = vi.fn(() => 'blob:notes')
    vi.stubGlobal('URL', Object.assign(Object.create(URL), URL, {
      createObjectURL: created,
      revokeObjectURL: vi.fn(),
    }))
    draw('/notes?scope=free')
    await screen.findByText('Loose thought about rook endings.')

    // One "Export" menu in the bar, the formats inside it.
    expect(screen.queryByRole('button', { name: /markdown/i })).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Export/ }))
    await user.click(screen.getByRole('menuitem', { name: /markdown/i }))

    await waitFor(() => {
      const exported = vi
        .mocked(fetch)
        .mock.calls.map(([input]) => String(input))
        .filter((url) => url.includes('/notes/export'))
      expect(exported).toHaveLength(1)
      expect(exported[0]).toContain('scope=free')
      expect(exported[0]).toContain('format=md')
    })
    await waitFor(() => expect(created).toHaveBeenCalled())
  })

  it('shows the signs and drawings of a note with no words, in every view', async () => {
    const user = userEvent.setup()
    listed = [WORDLESS]
    draw()
    const stand = '?? Blunder · 1 arrow, 1 circle'

    for (const view of ['Full', 'Grid']) {
      await user.click(screen.getByRole('radio', { name: view }))
      expect(await screen.findByText(stand)).toBeInTheDocument()
      expect(screen.getByRole('img', { name: 'Blunder' })).toHaveTextContent('??')
    }

    await user.click(screen.getByRole('radio', { name: 'List' }))
    const row = within(document.querySelector<HTMLElement>('[data-note-row="3"]')!)
    expect(row.getByRole('button', { name: stand })).toBeInTheDocument()
    expect(row.getByRole('img', { name: 'Blunder' })).toBeInTheDocument()
  })

  it('says what was drawn under the words', async () => {
    listed = [{ ...NOTES[1]!, shapes: [DRAWN[0]] }]
    draw()

    expect(await screen.findByText('1 arrow')).toBeInTheDocument()
    expect(screen.getByText('Loose thought about rook endings.')).toBeInTheDocument()
  })

  it('saves a signed note emptied of words, leaving its signs and drawings unsent', async () => {
    const user = userEvent.setup()
    listed = [{ ...WORDLESS, text: 'Gone.' }]
    draw()
    await screen.findByText('Gone.')

    await user.click(screen.getByRole('button', { name: 'Rewrite this note' }))
    await user.clear(screen.getByRole('textbox', { name: 'Note' }))
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      const written = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PATCH')
      expect(written).toHaveLength(1)
      expect(JSON.parse(String(written[0]![1]!.body))).toEqual({ text: '', tags: [] })
    })
  })

  it('will not save a note emptied of everything', async () => {
    const user = userEvent.setup()
    listed = [{ ...NOTES[1]!, tags: [] }]
    draw()
    await screen.findByText('Loose thought about rook endings.')
    const card = within(document.querySelector<HTMLElement>('[data-note-id="2"]')!)

    await user.click(card.getByRole('button', { name: 'Rewrite this note' }))
    await user.clear(card.getByRole('textbox', { name: 'Note' }))

    expect(card.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  it('filters by the signs in use, several at once, for the list and the export', async () => {
    const user = userEvent.setup()
    used = [
      { symbol: '??', notes: 2 },
      { symbol: '→', notes: 1 },
    ]
    draw()
    await screen.findByText('Loose thought about rook endings.')

    await user.click(await screen.findByRole('button', { name: /^Symbols/ }))
    await user.click(screen.getByRole('button', { name: /Blunder.*2/ }))
    await user.click(screen.getByRole('button', { name: /Attack.*1/ }))

    const both = new URLSearchParams([
      ['symbols', '??'],
      ['symbols', '→'],
    ]).toString()
    await waitFor(() => expect(listedWith().some((url) => url.includes(both))).toBe(true))

    // Only now: the router builds addresses with `URL`, which this stand-in cannot.
    vi.stubGlobal('URL', Object.assign(Object.create(URL), URL, {
      createObjectURL: () => 'blob:notes',
      revokeObjectURL: vi.fn(),
    }))
    await user.click(screen.getByRole('button', { name: /^Export/ }))
    await user.click(screen.getByRole('menuitem', { name: /markdown/i }))
    await waitFor(() => {
      const exported = vi
        .mocked(fetch)
        .mock.calls.map(([input]) => String(input))
        .find((url) => url.includes('/notes/export'))
      expect(exported).toContain(both)
    })
  })

  it('opens a note on the Board, and says where one brings a whole Board back', async () => {
    const opened: unknown[] = []
    const unhost = hostOpenOnBoard((request) => opened.push(request))
    listed = [{ ...LINKED, has_board: true }, NOTES[0]!, NOTES[1]!]
    draw()
    await userEvent.click(await screen.findByRole('link', { name: 'Open the saved Board' }))
    // One of the two others is about no position, and has nothing to open.
    await userEvent.click(screen.getByRole('link', { name: 'Open on Board' }))
    expect(opened).toEqual([{ note_id: 99 }, { note_id: 1 }])
    unhost()
  })

  it('offers no symbol filter while no note carries one', async () => {
    draw()
    await screen.findByText('Loose thought about rook endings.')

    expect(screen.queryByRole('button', { name: /^Symbols/ })).toBeNull()
  })
})
