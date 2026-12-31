import { QueryClient, type QueryKey } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import { queryKeys } from '@/lib/api/keys'

import { dedupeKeys, invalidationsFor } from './invalidation'
import { parseEvent, type AnyEvent } from './types'

function names(keys: QueryKey[]): string[] {
  return keys.map((key) => JSON.stringify(key))
}

function has(keys: QueryKey[], key: QueryKey): boolean {
  return names(keys).includes(JSON.stringify(key))
}

describe('invalidationsFor — import', () => {
  const started: AnyEvent = {
    event: 'import.started',
    job_id: 3,
    source: 'lichess',
    at: '2026-08-25T10:00:00Z',
  }

  it('refetches the sync history, the games and the aggregates', () => {
    const keys = invalidationsFor(started)
    expect(has(keys, queryKeys.imports())).toBe(true)
    expect(has(keys, queryKeys.games())).toBe(true)
    expect(has(keys, queryKeys.stats())).toBe(true)
  })

  it('touches the queue, because an imported game is enqueued for an analysis pass', () => {
    expect(has(invalidationsFor({ ...started, event: 'import.game' }), queryKeys.queue())).toBe(
      true,
    )
  })

  it('treats all three import events the same way', () => {
    const game = invalidationsFor({ ...started, event: 'import.game' })
    const finished = invalidationsFor({ ...started, event: 'import.finished' })
    expect(names(game)).toEqual(names(finished))
  })
})

describe('invalidationsFor — analysis lifecycle', () => {
  const base = { run_id: 9, game_id: 4, nodes: 500_000, requested: false, status: 'queued' as const }

  it('refetches the analysis rows and the queue widget when a run is queued or starts', () => {
    for (const event of ['analysis.queued', 'analysis.running'] as const) {
      const keys = invalidationsFor({ ...base, event })
      // `['analysis']` is the prefix of `['analysis', 'queue']`, so the widget comes along
      // with the rows and one key is enough.
      expect(names(keys)).toEqual([JSON.stringify(queryKeys.analysis())])
    }
  })

  // Queueing sixty games is sixty `queued` frames and sixty `running` frames; the games
  // table is the most expensive read there is, and its badge catches up at `done`.
  it('keeps the lifecycle cheap: never the games table before a run has finished', () => {
    for (const event of ['analysis.queued', 'analysis.running'] as const) {
      expect(has(invalidationsFor({ ...base, event }), queryKeys.games())).toBe(false)
    }
  })

  // A row says "In queue" from its card, so a run taken back — one by hand, or the whole
  // queue at once — must refetch the table or the row keeps saying it with no Analyse.
  it('refetches the games table when runs are taken back or queued in bulk', () => {
    const cancelled = invalidationsFor({ ...base, event: 'analysis.cancelled' })
    expect(has(cancelled, queryKeys.games())).toBe(true)
    const bulk = invalidationsFor({
      event: 'analysis.backfill',
      queued: 0,
      outstanding: 0,
      maia_only: false,
    })
    expect(has(bulk, queryKeys.analysis())).toBe(true)
    expect(has(bulk, queryKeys.games())).toBe(true)
    expect(has(bulk, queryKeys.stats())).toBe(false)
  })

  it('refetches games, stats and the explorer when a run finishes', () => {
    for (const event of ['analysis.done', 'analysis.failed'] as const) {
      const keys = invalidationsFor({ ...base, event, status: 'done' })
      expect(has(keys, queryKeys.analysis())).toBe(true)
      expect(has(keys, queryKeys.games())).toBe(true)
      expect(has(keys, queryKeys.stats())).toBe(true)
      expect(has(keys, queryKeys.explorer())).toBe(true)
      // The Collections cards' blunders per 100 moves are read from analysis; the plain list's
      // counts, which every chip reads, are not.
      expect(has(keys, queryKeys.collectionOverview())).toBe(true)
      expect(has(keys, queryKeys.collectionList())).toBe(false)
      expect(has(keys, queryKeys.collections())).toBe(false)
    }
  })

  it('reaches the worst moments of every kind, not only the unfiltered ones', () => {
    const client = new QueryClient()
    const variants = [
      queryKeys.worstMoments({ amount: 6, days: 30 }),
      queryKeys.worstMoments({ amount: 6, days: 30, kind: 'hung' }),
      queryKeys.worstMoments({ amount: 6, kind: 'tactic' }),
    ]
    for (const key of variants) client.setQueryData(key, [])
    expect(client.getQueryCache().getAll()).toHaveLength(variants.length)

    for (const queryKey of invalidationsFor({ ...base, event: 'analysis.done', status: 'done' })) {
      void client.invalidateQueries({ queryKey })
    }
    for (const key of variants) expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it('keeps progress cheap: the queue only, never the games table', () => {
    const keys = invalidationsFor({
      ...base,
      event: 'analysis.progress',
      status: 'running',
      done: 12,
      total: 40,
    })
    expect(names(keys)).toEqual([JSON.stringify(queryKeys.queue())])
    expect(has(keys, queryKeys.games())).toBe(false)
  })
})

describe('invalidationsFor — notes', () => {
  const note = {
    note_id: 12,
    text: 'knight grabs on defended squares',
    tags: ['pattern'],
    position_id: null,
    created_at: '2026-08-25T10:00:00Z',
    updated_at: '2026-08-25T10:00:00Z',
  }

  it('refetches the notes and the one game the note hangs on', () => {
    const keys = invalidationsFor({ ...note, event: 'note.created', game_id: 42 })
    expect(has(keys, queryKeys.notes())).toBe(true)
    expect(has(keys, ['games', 'detail', 42])).toBe(true)
  })

  it('leaves the games table alone — a note changes no row in it', () => {
    const keys = invalidationsFor({ ...note, event: 'note.updated', game_id: 42 })
    expect(has(keys, queryKeys.games())).toBe(false)
  })

  it('refetches the notes, the explorer and correspondence for a standalone note', () => {
    // The explorer whatever the note hangs on: its move rows carry the newest note on the
    // position each move leads to, and a note that names no game still names a position.
    // Correspondence for the same reason: a tree node counts the notes on its position.
    const keys = invalidationsFor({ ...note, event: 'note.created', game_id: null })
    expect(names(keys)).toEqual([
      JSON.stringify(queryKeys.notes()),
      JSON.stringify(queryKeys.explorer()),
      JSON.stringify(queryKeys.correspondence()),
    ])
  })

  it('takes the kept lines with it when the note is about a variation', () => {
    const keys = invalidationsFor({ ...note, event: 'note.created', game_id: 42, line_id: 8 })
    expect(has(keys, queryKeys.lines())).toBe(true)
    expect(has(keys, ['games', 'detail', 42])).toBe(true)
  })

  it('leaves the lines alone for a note that pinned none', () => {
    const keys = invalidationsFor({ ...note, event: 'note.updated', game_id: 42 })
    expect(has(keys, queryKeys.lines())).toBe(false)
  })

  it('treats a forgotten note like a written one — the anchors are all it carries', () => {
    const keys = invalidationsFor({
      event: 'note.deleted',
      note_id: 12,
      game_id: 42,
      line_id: 8,
    })
    expect(has(keys, queryKeys.notes())).toBe(true)
    expect(has(keys, queryKeys.lines())).toBe(true)
    expect(has(keys, ['games', 'detail', 42])).toBe(true)
    expect(has(keys, queryKeys.games())).toBe(false)
  })
})

describe('invalidationsFor — lines', () => {
  const line: AnyEvent = {
    event: 'line.created',
    line_id: 8,
    game_id: 42,
    base_ply: 24,
    moves: ['e2e4', 'e7e5'],
    sans: ['e4', 'e5'],
    created_at: '2026-08-25T10:00:00Z',
    updated_at: '2026-08-25T10:00:00Z',
  }

  it('refetches the lines, their notes and the one game the variation hangs off', () => {
    const keys = invalidationsFor(line)
    expect(has(keys, queryKeys.lines())).toBe(true)
    expect(has(keys, queryKeys.notes())).toBe(true)
    expect(has(keys, ['games', 'detail', 42])).toBe(true)
  })

  it('refetches the notes on an unpin too — a note survives the line it was pinned to', () => {
    const keys = invalidationsFor({ event: 'line.deleted', line_id: 8, game_id: 42 })
    expect(has(keys, queryKeys.notes())).toBe(true)
    expect(has(keys, queryKeys.games())).toBe(false)
  })
})

describe('invalidationsFor — runners', () => {
  const connected: AnyEvent = {
    event: 'runner.connected',
    runner_id: 3,
    name: 'gpu-box',
    slots: 4,
    version: '0.1.0',
    transport: 'websocket',
    engines: ['sf-remote'],
    at: '2026-08-26T10:00:00Z',
  }

  it('reads the engines, the setup and the settings again when Maia’s download is over', () => {
    const keys = invalidationsFor({ event: 'maia.updated', at: '2026-12-31T10:00:00Z' })
    for (const key of [queryKeys.maia(), queryKeys.engines(), queryKeys.settings()]) {
      expect(has(keys, key)).toBe(true)
    }
  })

  it('refetches the runners, the queue split and the engines when a link comes or goes', () => {
    // A new Maia on a runner turns Maia's switch on.
    expect(has(invalidationsFor(connected), queryKeys.settings())).toBe(true)

    for (const event of ['runner.connected', 'runner.disconnected'] as const) {
      const keys = invalidationsFor({ ...connected, event })
      expect(has(keys, queryKeys.runners())).toBe(true)
      expect(has(keys, queryKeys.queue())).toBe(true)
      // A disconnect flips `enabled` on that runner's rows, and with it whether a role's engine can run.
      expect(has(keys, queryKeys.engines())).toBe(true)
    }
  })

  it('keeps a slot change cheap: the runners and the queue, never the engine list', () => {
    const keys = invalidationsFor({
      event: 'runner.updated',
      runner_id: 3,
      name: 'gpu-box',
      slots: 4,
      connected: true,
      busy: 2,
      streams: 1,
      free_slots: 1,
      at: '2026-08-26T10:00:00Z',
    })
    expect(names(keys)).toEqual(names([queryKeys.runners(), queryKeys.queue()]))
    expect(has(keys, queryKeys.engines())).toBe(false)
  })
})

describe('invalidationsFor — quiet events', () => {
  it('invalidates nothing for a keepalive', () => {
    expect(invalidationsFor({ event: 'ping' })).toEqual([])
  })

  it('invalidates nothing for the live board, which arrives whole on the socket', () => {
    expect(
      invalidationsFor({
        event: 'live.updated',
        active: true,
        moves: [],
        arrows: [],
        squares: [],
        viewer_count: 1,
      }),
    ).toEqual([])
  })

  // Two a second per open board: anything but `[]` here is a refetch loop.
  it('invalidates nothing for a stream snapshot, which arrives whole and often', () => {
    expect(
      invalidationsFor({
        event: 'stream.snapshot',
        session_id: 'str_7f3c9a12',
        seq: 7,
        engine_id: 7,
        engine: 'sf-remote',
        runner_id: 3,
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        multipv: 3,
        depth: 24,
        nodes: 18_402_113,
        nps: 1_840_211,
        time_ms: 10_000,
        lines: [{ multipv: 1, cp: 34, mate: null, pv: ['e2e4'] }],
        at: '2026-08-26T10:00:10Z',
      }),
    ).toEqual([])
  })

  it('invalidates nothing when a stream starts or ends — the frame says it all', () => {
    expect(
      invalidationsFor({
        event: 'stream.ended',
        session_id: 'str_7f3c9a12',
        reason: 'runner_gone',
        error: null,
        engine_id: 7,
        runner_id: 3,
        at: '2026-08-26T10:00:10Z',
      }),
    ).toEqual([])
  })

  it('refetches the whole correspondence root on a change to one game', () => {
    // The root rather than that one game's key: a move changes the list's three cuts too,
    // and the tree, the move list and the deadlines are one document.
    const keys = invalidationsFor({ event: 'correspondence.updated', game_id: 7 })
    expect(has(keys, queryKeys.correspondence())).toBe(true)
  })

  it('takes the library with it, because a correspondence move rewrites the game row', () => {
    // `append_move` restamps the moves, the ply count, the PGN and the opening, clears the
    // card and adds a position — the games table, the game page and the explorer all read
    // rows that just changed.
    const keys = invalidationsFor({ event: 'correspondence.updated', game_id: 7, scope: 'game' })
    expect(has(keys, queryKeys.games())).toBe(true)
    expect(has(keys, queryKeys.explorer())).toBe(true)
  })

  it('reads a frame with no scope as the wide one, for a server that predates the field', () => {
    const keys = invalidationsFor({ event: 'correspondence.updated', game_id: 7 })
    expect(has(keys, queryKeys.games())).toBe(true)
    expect(has(keys, queryKeys.explorer())).toBe(true)
  })

  it('leaves the library and the explorer alone for a tree frame', () => {
    // One of these lands per absorbed task, and an overnight expansion is a hundred and
    // fifty of them: nothing outside correspondence changed, so nothing outside it refetches.
    const keys = invalidationsFor({ event: 'correspondence.updated', game_id: 7, scope: 'tree' })
    expect(has(keys, queryKeys.correspondence())).toBe(true)
    expect(has(keys, queryKeys.games())).toBe(false)
    expect(has(keys, queryKeys.explorer())).toBe(false)
  })

  it('ignores an event name it does not know', () => {
    expect(invalidationsFor({ event: 'something.new' })).toEqual([])
  })
})

describe('invalidationsFor — lichess connection', () => {
  it('refreshes the reference books when somebody connects or disconnects', () => {
    const keys = invalidationsFor({ event: 'lichess.connection' })
    expect(has(keys, queryKeys.lichess())).toBe(true)
    expect(has(keys, queryKeys.reference())).toBe(true)
  })

  it('refreshes only the status when the live import reports its state', () => {
    const keys = invalidationsFor({ event: 'lichess.connection', stream: 'live' })
    expect(names(keys)).toEqual(names([queryKeys.lichess()]))
  })

  it.each([true, false])('refreshes the tick in every window on sync: %s, not the books', (sync) => {
    // The status line reads the tick first, so a second Import page left with the old one
    // would call the live import off while games arrive.
    expect(names(invalidationsFor({ event: 'lichess.connection', sync }))).toEqual(
      names([queryKeys.lichess(), queryKeys.syncSchedule()]),
    )
  })
})

describe('invalidationsFor — collections', () => {
  const moved = [queryKeys.collections(), queryKeys.games(), queryKeys.stats(), queryKeys.explorer()]

  it('refreshes the collections, the games rows and every scope when games moved', () => {
    const keys = invalidationsFor({
      event: 'collections.changed',
      collection_id: 3,
      membership: true,
    })
    expect(names(keys)).toEqual(names(moved))
  })

  it('refreshes only the collections when no game moved — a rename, a colour, a rule', () => {
    const keys = invalidationsFor({
      event: 'collections.changed',
      collection_id: 3,
      membership: false,
    })
    expect(names(keys)).toEqual(names([queryKeys.collections()]))
    expect(has(keys, queryKeys.games())).toBe(false)
    expect(has(keys, queryKeys.stats())).toBe(false)
    expect(has(keys, queryKeys.explorer())).toBe(false)
  })

  it('reads a frame from a server that does not say as games having moved', () => {
    const keys = invalidationsFor({ event: 'collections.changed', collection_id: 3 })
    expect(names(keys)).toEqual(names(moved))
  })

  it('refreshes the saved filters alone when one was saved or forgotten', () => {
    const event = parseEvent(JSON.stringify({ event: 'saved_filters.changed' }))
    expect(names(invalidationsFor(event as AnyEvent))).toEqual(names([queryKeys.savedFilters()]))
  })

  it('refreshes the repertoire and what is known of a position when a repertoire was written', () => {
    const event = parseEvent(JSON.stringify({ event: 'repertoire.changed' }))
    expect(names(invalidationsFor(event as AnyEvent))).toEqual(
      names([queryKeys.repertoire(), queryKeys.positionKnowledgeAll()]),
    )
  })

  it('treats a change about several collections the same way', () => {
    const one = invalidationsFor({ event: 'collections.changed', collection_id: 3, membership: true })
    const many = invalidationsFor({
      event: 'collections.changed',
      collection_id: null,
      membership: true,
    })
    expect(names(many)).toEqual(names(one))
  })

  it('parses the membership flag off the wire', () => {
    const event = parseEvent(
      JSON.stringify({ event: 'collections.changed', collection_id: 2, membership: false }),
    )
    expect(event).not.toBeNull()
    expect(names(invalidationsFor(event as AnyEvent))).toEqual(names([queryKeys.collections()]))
  })

  it('leaves the collections out of an import frame, which the rule news arrives beside', () => {
    const keys = invalidationsFor({
      event: 'import.game',
      job_id: 1,
      source: 'lichess',
    } as AnyEvent)
    expect(has(keys, queryKeys.collections())).toBe(false)
  })
})

describe('dedupeKeys', () => {
  it('drops a key a broader prefix already covers', () => {
    const keys = dedupeKeys([queryKeys.games(), ['games', 'detail', 4], queryKeys.notes()])
    expect(names(keys)).toEqual(names([queryKeys.games(), queryKeys.notes()]))
  })

  it('removes duplicates', () => {
    expect(dedupeKeys([queryKeys.stats(), queryKeys.stats()])).toHaveLength(1)
  })

  it('keeps siblings that do not contain each other', () => {
    expect(dedupeKeys([['games', 'detail', 1], ['games', 'detail', 2]])).toHaveLength(2)
  })
})

describe('parseEvent', () => {
  it('reads a frame off the wire', () => {
    expect(parseEvent('{"event":"ping"}')).toEqual({ event: 'ping' })
  })

  it('rejects anything that is not a shaped event', () => {
    expect(parseEvent('not json')).toBeNull()
    expect(parseEvent('{"nope":1}')).toBeNull()
    expect(parseEvent('[]')).toBeNull()
  })
})
