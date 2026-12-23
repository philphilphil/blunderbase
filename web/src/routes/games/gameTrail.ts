/**
 * The library run a game was opened from, walkable without going back to the table.
 *
 * Reviewing is a batch job — twenty games from Saturday, or every loss with the French —
 * and the way that went was: open a game, read it, go back, find your place in the table,
 * open the next one. `[` and `]` on the game screen replace that (and two buttons, because
 * a keybinding with no affordance is a feature only its author knows about).
 *
 * What is kept is the *query*, not a list of ids: the filters and the sort the table was
 * showing, plus how far down that ordering this game sits. So stepping runs off the end of
 * the page the reader happened to be on and keeps going — the run is the whole filtered
 * library in the order the table put it in, which is what "the next game" means to someone
 * who was reading the table. A page's worth would have stopped at 25 for no reason the
 * reader could see.
 *
 * The neighbours are asked for rather than remembered, three rows at a time around where
 * the reader stands. That is one small request per game opened, and it is what makes the
 * run survive the library changing underneath it: the game either side is whatever is
 * either side *now*, not whatever was there when the table was last drawn.
 *
 * Session-only and a module-level value, for the same reasons as `sessionVariations`: the
 * page component unmounts on the way to the game and this does not, and a run that outlived
 * a reload would be a promise about a table nobody is looking at any more.
 *
 * The other run is a list of blunders (`/stats/blunders`), whose steps are moves rather than
 * games: two of them can be in one game. A game has one run at a time, the one it was last
 * opened from, so both live in the one slot and `[` / `]` never have two answers.
 */
import { useQuery } from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'

import * as api from '@/lib/api/endpoints'
import type { BlundersQuery, GameQuery } from '@/lib/api/endpoints'
import { queryKeys } from '@/lib/api/keys'

import { writePageParam } from './paging'

interface Trail {
  /** The table's filters and sort — everything but the paging. */
  query: GameQuery
  /** Where this game sits in that ordering, counted from 0 across the whole library. */
  offset: number
  /** Which game the offset is about, so a game reached another way inherits nothing. */
  gameId: number
  /**
   * The library's own address as the table was showing it (`location.search`) and how many
   * rows its pages held, so the game screen's "Library" crumb can go back to that table
   * rather than to an unfiltered first page. Left out, the crumb is plain `/games`.
   */
  library?: { search: string; rowsPerPage: number }
}

/** Where one blunder is: the game, and the half-moves before it. */
export interface BlunderPlace {
  gameId: number
  ply: number
}

interface BlunderTrail extends BlunderPlace {
  /** The list's row, scope and order: everything but the paging. */
  query: BlundersQuery
  /** Where this blunder sits in that order, counted from 0 over every page. */
  offset: number
  /** The list's own address (`location.search`) and how many rows its pages hold. */
  list: { search: string; rowsPerPage: number }
}

const LIBRARY = '/games'

let trail: Trail | null = null
let blunders: BlunderTrail | null = null
const listeners = new Set<() => void>()

function announce() {
  for (const listener of listeners) listener()
}

/** Hand over the query the table was showing, and where in it the opened game sits. */
export function rememberTrail(next: Trail): void {
  trail = next
  blunders = null
  announce()
}

/**
 * Follow the run one game along. Called as the game screen navigates, so the next screen
 * knows where it is without the table having been involved.
 */
export function advanceTrail(delta: number, gameId: number): void {
  if (!trail) return
  trail = { ...trail, offset: Math.max(0, trail.offset + delta), gameId }
  announce()
}

/** For the tests, which are one session each. */
export function resetTrail(): void {
  trail = null
  blunders = null
  announce()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The list a game was opened from: where to go back to, and the address to name it by. */
export interface LibraryOrigin {
  /** The table this game was opened from (its filters, sort and page), or bare `/games`. */
  address: string
  /**
   * That address's query (`?` left off), which `useLibraryPlace` reads to name the place:
   * "Games", a saved cut, a collection, or "Games (filtered)". Empty for bare `/games`.
   */
  search: string
}

/**
 * Where the game screen's trail and back link lead: the table this game was opened from —
 * its filters, sort and page — or the bare library for a game reached any other way.
 *
 * The page is worked out from where the reader now stands in the run rather than copied
 * from the address, so a reader who stepped with `]` off the end of page 2 goes back to
 * page 3, where the game they are on is.
 */
export function useLibraryOrigin(gameId: number | null): LibraryOrigin {
  const read = useCallback(() => trail, [])
  const here = useSyncExternalStore(subscribe, read, read)
  if (here === null || gameId === null || here.gameId !== gameId || !here.library) {
    return { address: LIBRARY, search: '' }
  }
  const { search, rowsPerPage } = here.library
  const params = new URLSearchParams(search)
  if (rowsPerPage > 0) writePageParam(params, Math.floor(here.offset / rowsPerPage) + 1)
  const query = params.toString()
  return { address: query ? `${LIBRARY}?${query}` : LIBRARY, search: query }
}

/** `useLibraryOrigin`'s address alone. */
export function useLibraryAddress(gameId: number | null): string {
  return useLibraryOrigin(gameId).address
}

export interface TrailPosition {
  /** The game either side of this one in the run, or null at either end of the library. */
  previous: number | null
  next: number | null
}

/**
 * The games either side of this one in the run it was opened from, or null when it is not
 * in one — a game opened from the dashboard, from a note, from the palette or from a link.
 * Nothing is offered then, rather than something arbitrary: the run has to be one the
 * reader chose for stepping along it to mean anything.
 */
export function useGameTrail(gameId: number | null): TrailPosition | null {
  const read = useCallback(() => trail, [])
  const here = useSyncExternalStore(subscribe, read, read)
  const on = here !== null && gameId !== null && here.gameId === gameId

  // Three rows centred on where the reader stands — the game before, this one, the game
  // after — which is the whole of what the two arrows need. At the top of the library the
  // window starts at 0 and holds only this game and its follower.
  const from = on ? Math.max(0, here.offset - 1) : 0
  const query = { ...here?.query, limit: 3, offset: from }
  const window = useQuery({
    queryKey: queryKeys.gameCards(query),
    queryFn: () => api.listGameCards(query),
    enabled: on,
  })

  if (!on) return null
  const ids = window.data?.games.map((game) => game.id) ?? []
  // Found by id rather than by arithmetic on the offset: a game imported or deleted since
  // the table was drawn has moved everything after it, and the id is the only thing in the
  // window that still means what it meant.
  const at = ids.indexOf(gameId)
  if (at === -1) return { previous: null, next: null }
  return { previous: ids[at - 1] ?? null, next: ids[at + 1] ?? null }
}

// --- the run of blunders ----------------------------------------------------

/** Hand over the list a blunder was opened from, and where in it the blunder sits. */
export function rememberBlunders(next: BlunderTrail): void {
  blunders = next
  trail = null
  announce()
}

/**
 * Follow the list to another of its blunders, as the game screen moves to it. `offset` is
 * where that one sits now (`useBlunderTrail` counts it), not a step from where the list was
 * opened: that count is stale once an analysis has put a blunder above it.
 */
export function advanceBlunders(offset: number, to: BlunderPlace): void {
  if (!blunders) return
  blunders = { ...blunders, ...to, offset: Math.max(0, offset) }
  announce()
}

/** An address with its page taken off: which list it is, however far down it is read. */
function listOf(search: string): string {
  const params = new URLSearchParams(search)
  params.delete('page')
  params.sort()
  return params.toString()
}

/** The blunder the reader last stood on in the list at this address, or null. */
export function blunderLeftAt(search: string): BlunderPlace | null {
  if (!blunders || listOf(blunders.list.search) !== listOf(search)) return null
  return { gameId: blunders.gameId, ply: blunders.ply }
}

export interface BlunderTrailPosition {
  /** The list's address, on the page the reader has got to. */
  address: string
  /** That address's query (`?` left off), which names the row and the scope. */
  search: string
  /** `14` of `66`; the total is null until the neighbours are in. */
  place: number
  total: number | null
  previous: BlunderPlace | null
  next: BlunderPlace | null
}

/**
 * How many rows either side of a blunder are asked for. The arrows need one; the rest is
 * how far the list can move, as analyses finish while a game is being read, before the
 * blunder is no longer among the rows that come back.
 */
const BLUNDER_REACH = 12

/**
 * The blunders either side of the one this game was opened on, or null when the game was not
 * opened from a list of them.
 */
export function useBlunderTrail(gameId: number | null): BlunderTrailPosition | null {
  const read = useCallback(() => blunders, [])
  const here = useSyncExternalStore(subscribe, read, read)
  const on = here !== null && gameId !== null && here.gameId === gameId

  const from = on ? Math.max(0, here.offset - BLUNDER_REACH) : 0
  const query = { ...here?.query, limit: 2 * BLUNDER_REACH + 1, offset: from }
  const window = useQuery({
    queryKey: queryKeys.blunders(query),
    queryFn: () => api.listBlunders(query),
    enabled: on,
  })
  if (!on) return null

  const places = (window.data?.blunders ?? []).map(({ game, ply }) => ({ gameId: game.id, ply }))
  // By game and ply rather than by the offset, for `useGameTrail`'s reason.
  const at = places.findIndex((each) => each.gameId === here.gameId && each.ply === here.ply)
  const offset = at === -1 ? here.offset : from + at
  const params = new URLSearchParams(here.list.search)
  writePageParam(params, Math.floor(offset / here.list.rowsPerPage) + 1)
  const search = params.toString()
  return {
    address: `/stats/blunders?${search}`,
    search,
    place: offset + 1,
    total: window.data?.total ?? null,
    previous: at === -1 ? null : (places[at - 1] ?? null),
    next: at === -1 ? null : (places[at + 1] ?? null),
  }
}
