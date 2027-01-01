import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/lib/i18n/I18nProvider'
import type { CorrespondenceTreeNode } from '@/lib/api/types'

import { TreePane } from './TreePane'

let nextId = 1

function node(patch: Partial<CorrespondenceTreeNode> = {}): CorrespondenceTreeNode {
  const id = patch.id ?? nextId++
  return {
    id,
    game_id: 1,
    parent_id: null,
    uci: 'e2e4',
    san: 'e4',
    epd: `epd-${id}`,
    ply: 1,
    move_number: 1,
    rank: 0,
    played: false,
    conditional: false,
    collapsed: false,
    comment: '',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn: 'black',
    frame: 'white',
    evals: [],
    searches: [],
    disagree: false,
    flags: {},
    children: [],
    ...patch,
  }
}

/**
 *  root ─ 1.e4 (played) ─ 1…e5 (played, own +0.34 backed +0.12, two engines disagreeing)
 *                      └─ 1…c5 (left behind, marked `?!`)
 *         and a comment on e4.
 */
function sample(): CorrespondenceTreeNode {
  const e5 = node({
    id: 3,
    san: 'e5',
    uci: 'e7e5',
    ply: 2,
    move_number: 1,
    frame: 'black',
    played: true,
    own: { cp: 34, depth: 51 },
    backed: { cp: 12 },
    disagree: true,
  })
  const c5 = node({
    id: 4,
    san: 'c5',
    uci: 'c7c5',
    ply: 2,
    move_number: 1,
    frame: 'black',
    rank: 1,
    mark: 'dubious',
  })
  const e4 = node({
    id: 2,
    san: 'e4',
    played: true,
    comment: 'The move the game was built on.',
    children: [
      { ...e5, parent_id: 2 },
      { ...c5, parent_id: 2 },
    ],
  })
  return node({
    id: 1,
    uci: null,
    san: null,
    ply: 0,
    played: true,
    children: [{ ...e4, parent_id: 1 }],
  })
}

function draw(overrides: Partial<Parameters<typeof TreePane>[0]> = {}) {
  const props = {
    tree: sample(),
    selectedId: null,
    onSelect: vi.fn(),
    onMark: vi.fn(),
    onComment: vi.fn(),
    onPromote: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  }
  render(
    <I18nProvider>
      <TreePane {...props} />
    </I18nProvider>,
  )
  return props
}

describe('the tree pane', () => {
  it('scrolls its selected move into view, clear of the column heads', () => {
    // jsdom lays nothing out: a pane 200 tall, heads of 20, and the row where the test puts it.
    let rowTop = 300
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.selected) return new DOMRect(0, rowTop, 100, 20)
        if ('treeHeads' in this.dataset) return new DOMRect(0, 0, 100, 20)
        return new DOMRect(0, 0, 100, 200)
      })
    const acts = {
      onSelect: vi.fn(),
      onMark: vi.fn(),
      onComment: vi.fn(),
      onPromote: vi.fn(),
      onDelete: vi.fn(),
    }
    const pane = (selectedId: number) => (
      <I18nProvider>
        <TreePane tree={sample()} selectedId={selectedId} {...acts} />
      </I18nProvider>
    )
    const view = render(pane(3))
    const box = view.container.firstElementChild!
    expect(box.scrollTop).toBe(120)
    // Under the heads is out of view as well.
    rowTop = 5
    view.rerender(pane(4))
    expect(box.scrollTop).toBe(105)
    // The same move in a tree that came back from the server moves nothing.
    rowTop = 300
    view.rerender(pane(4))
    expect(box.scrollTop).toBe(105)
    rects.mockRestore()
  })

  it('prints the spine, the numbers and the alternative under it', () => {
    draw()
    expect(within(screen.getByTestId('tree-node-2')).getByText('e4')).toBeInTheDocument()
    expect(within(screen.getByTestId('tree-node-3')).getByText('e5')).toBeInTheDocument()
    expect(within(screen.getByTestId('tree-node-4')).getByText('c5')).toBeInTheDocument()
  })

  it('indents a reply under the move it answers, and the game itself runs straight down', () => {
    // 1.e4, then its other reply 1…c5 indented under it with 2.Nc3 indented under *that*,
    // then the played 1…e5 level with e4, then 2.Nf3 level again with its reply 2…d6 under it.
    const tree = sample()
    const e4 = tree.children[0]
    const e5 = e4.children.find((child) => child.san === 'e5') as CorrespondenceTreeNode
    const c5 = e4.children.find((child) => child.san === 'c5') as CorrespondenceTreeNode
    c5.children = [
      node({ id: 8, san: 'Nc3', uci: 'b1c3', ply: 3, move_number: 2, frame: 'white', parent_id: 4 }),
    ]
    e5.children = [
      node({
        id: 9,
        san: 'Nf3',
        uci: 'g1f3',
        ply: 3,
        move_number: 2,
        frame: 'white',
        played: true,
        parent_id: 3,
        children: [node({ id: 10, san: 'd6', uci: 'd7d6', ply: 4, move_number: 2, frame: 'black', parent_id: 9 })],
      }),
    ]
    draw({ tree })
    const order = [2, 4, 8, 3, 9, 10].map((id) => screen.getByTestId(`tree-node-${id}`))
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    expect(order.map((row) => row.dataset.level)).toEqual(['0', '1', '2', '0', '0', '1'])
  })

  it('folds the lines under a move away, keeps a folded line open around the selection, and says so', async () => {
    // e4 has a line under it (1…c5), so its row ends in a `−`; e5 has nothing to fold.
    const onFold = vi.fn()
    const { unmount } = render(
      <I18nProvider>
        <TreePane tree={sample()} selectedId={null} onSelect={vi.fn()} onMark={vi.fn()} onComment={vi.fn()} onPromote={vi.fn()} onDelete={vi.fn()} onFold={onFold} />
      </I18nProvider>,
    )
    expect(screen.queryByTestId('tree-fold-3')).not.toBeInTheDocument()
    const minus = screen.getByTestId('tree-fold-2')
    expect(minus).toHaveTextContent('−')
    await userEvent.click(minus)
    expect(onFold).toHaveBeenCalledWith(2, true)
    unmount()

    // Folded: c5 is gone from the screen, the `+` says one position is hidden, and clicking
    // it asks to unfold. The played e5 is still there — the game itself never folds.
    const folded = sample()
    folded.children[0].collapsed = true
    render(
      <I18nProvider>
        <TreePane tree={folded} selectedId={null} onSelect={vi.fn()} onMark={vi.fn()} onComment={vi.fn()} onPromote={vi.fn()} onDelete={vi.fn()} onFold={onFold} />
      </I18nProvider>,
    )
    expect(screen.queryByTestId('tree-node-4')).not.toBeInTheDocument()
    expect(screen.getByTestId('tree-node-3')).toBeInTheDocument()
    const plus = screen.getByTestId('tree-fold-2')
    expect(plus).toHaveTextContent('+')
    expect(plus).toHaveAttribute('title', expect.stringContaining('1 positions'))
    await userEvent.click(plus)
    expect(onFold).toHaveBeenLastCalledWith(2, false)
  })

  it('shows a folded line anyway while the selected node is inside it', () => {
    const folded = sample()
    folded.children[0].collapsed = true
    draw({ tree: folded, selectedId: 4, onFold: vi.fn() })
    expect(screen.getByTestId('tree-node-4')).toBeInTheDocument()
    expect(screen.getByTestId('tree-fold-2')).toHaveTextContent('−')
  })

  it('offers no fold at all when the page cannot save one', () => {
    draw()
    expect(screen.queryByTestId('tree-fold-2')).not.toBeInTheDocument()
  })

  it('prints both numbers in one cell where the lines below change the engine’s', () => {
    draw()
    // 1…e5 is Black's move, so its mover-frame +0.34 prints as White's −0.34, and the −0.12
    // the lines below make of it is the refutation, in amber.
    const cell = screen.getByTestId('tree-below-3')
    expect(cell).toHaveTextContent('−0.34 ↳ −0.12')
    expect(within(cell).getByText('−0.12')).toHaveClass('text-mistake')
    expect(cell).toHaveAttribute(
      'title',
      'The engine says −0.34. With best play in the lines below it is −0.12.',
    )
  })

  it('prints one number where the lines below agree with the engine', () => {
    const tree = sample()
    tree.children[0].children[0].backed = { cp: 34 }
    draw({ tree })
    expect(screen.queryByTestId('tree-below-3')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('tree-node-3')).getByText('−0.34')).toBeInTheDocument()
  })

  it('gives a move only its lines have a value for that value, and leaves the moves already played blank', () => {
    const tree = sample()
    const e4 = tree.children[0]
    e4.backed = { cp: -12 }
    e4.children[1].backed = { cp: 41 }
    draw({ tree })
    expect(screen.getByTestId('tree-below-4')).toHaveTextContent('↳ −0.41')
    expect(screen.queryByTestId('tree-below-2')).not.toBeInTheDocument()
  })

  it('names the engines that disagree and what each says', () => {
    const tree = sample()
    tree.children[0].children[0].evals = [
      { engine_id: 1, engine_name: 'Stockfish 18', cp: -41, depth: 40 },
      { engine_id: 2, engine_name: 'Lc0', cp: 20, depth: 12 },
    ]
    draw({ tree })
    expect(screen.getByText('≠')).toHaveAttribute(
      'title',
      'Engines disagree: Stockfish 18 +0.41, Lc0 −0.20',
    )
  })

  it('draws a mark as its glyph', () => {
    draw()
    expect(within(screen.getByTestId('tree-node-4')).getByText('?!')).toBeInTheDocument()
  })

  it('marks a move whose position has notes, and only that move', () => {
    const tree = sample()
    tree.children[0].children[1].notes = 2
    draw({ tree })
    expect(screen.getByTestId('tree-notes-4')).toHaveAttribute(
      'title',
      expect.stringContaining('2 notes'),
    )
    expect(screen.queryByTestId('tree-notes-3')).not.toBeInTheDocument()
  })

  it('carries the node comment under the move it belongs to', () => {
    draw()
    expect(screen.getByText('The move the game was built on.')).toBeInTheDocument()
  })

  it('selects a node when it is clicked', async () => {
    const props = draw()
    await userEvent.click(screen.getByTestId('tree-node-4'))
    expect(props.onSelect).toHaveBeenCalledWith(4)
  })

  it('reports the row under the pointer, and nothing once the pointer has left', async () => {
    const onHover = vi.fn()
    draw({ onHover })
    await userEvent.hover(screen.getByTestId('tree-node-4'))
    expect(onHover).toHaveBeenLastCalledWith(4)
    await userEvent.unhover(screen.getByTestId('tree-node-4'))
    expect(onHover).toHaveBeenLastCalledWith(null)
  })

  it('opens the verb set on a right click, and marks from it', async () => {
    const props = draw()
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-4') })
    const menu = screen.getByTestId('tree-menu')
    // Pressing the mark a node already carries takes it off again.
    const dubious = within(menu).getByRole('menuitemcheckbox', { name: 'Dubious' })
    expect(dubious).toBeChecked()
    await userEvent.click(dubious)
    expect(props.onMark).toHaveBeenCalledWith(4, null)
    expect(screen.queryByTestId('tree-menu')).not.toBeInTheDocument()
  })

  it('opens and closes the same menu with the ⋯ on a move, and selects the move', async () => {
    const props = draw({ selectedId: 4 })
    const more = within(screen.getByTestId('tree-node-4')).getByRole('button', {
      name: 'More for this move',
    })
    await userEvent.click(more)
    expect(within(screen.getByTestId('tree-menu')).getByText('Delete subtree')).toBeEnabled()
    expect(more).toHaveAttribute('aria-expanded', 'true')
    // Once: the click on the ⋯ is not one on the row as well.
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith(4)
    await userEvent.click(more)
    expect(screen.queryByTestId('tree-menu')).not.toBeInTheDocument()

    await userEvent.click(more)
    const other = within(screen.getByTestId('tree-node-3')).getByLabelText('More for this move')
    await userEvent.click(other)
    expect(props.onSelect).toHaveBeenLastCalledWith(3)
    expect(within(screen.getByTestId('tree-menu')).getByText('Delete subtree')).toBeDisabled()
  })

  it('is worked with the keyboard from the ⋯ of the selected move, the one Tab stop of the rows', async () => {
    const props = draw({ selectedId: 4, onExpand: vi.fn() })
    const more = within(screen.getByTestId('tree-node-4')).getByLabelText('More for this move')
    await userEvent.tab()
    expect(more).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const item = (name: string) =>
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name })
    // Without a search handler the first entry that can be chosen is this one.
    expect(item('Expand…')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByTestId('tree-menu')).not.toBeInTheDocument()
    expect(more).toHaveFocus()

    await userEvent.keyboard('{Enter}{ArrowDown}{ArrowDown}')
    expect(item('Comment…')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(props.onComment).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))

    more.focus()
    await userEvent.keyboard('{Enter}{Enter}')
    expect(props.onExpand).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))
  })

  it('takes the focus along when the arrow keys select another move', () => {
    const pane = (selectedId: number) => (
      <I18nProvider>
        <TreePane tree={sample()} selectedId={selectedId} onSelect={vi.fn()} onMark={vi.fn()} onComment={vi.fn()} onPromote={vi.fn()} onDelete={vi.fn()} />
      </I18nProvider>
    )
    const { rerender } = render(pane(4))
    const more = (id: number) =>
      within(screen.getByTestId(`tree-node-${id}`)).getByLabelText('More for this move')
    // Nothing takes the focus that did not have it.
    rerender(pane(2))
    expect(document.body).toHaveFocus()
    more(2).focus()
    rerender(pane(3))
    expect(more(3)).toHaveFocus()
    // The start position has no row and no `⋯`: none keeps the focus, and the next move gets it.
    rerender(pane(1))
    expect(document.body).toHaveFocus()
    rerender(pane(2))
    expect(more(2)).toHaveFocus()
  })

  it('keeps a resting finger from selecting the row, where there is a menu to rest for', () => {
    draw()
    expect(screen.getByTestId('tree-node-4')).toHaveClass('pointer-coarse:select-none')
  })

  it('opens the menu on a long press', () => {
    vi.useFakeTimers()
    try {
      const props = draw()
      const row = screen.getByTestId('tree-node-4')
      fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 10, clientY: 10 })
      act(() => void vi.advanceTimersByTime(600))
      expect(screen.getByTestId('tree-menu')).toBeInTheDocument()
      expect(props.onSelect).toHaveBeenCalledWith(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses to delete a move the game played, and the root', async () => {
    draw()
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-3') })
    expect(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Delete subtree' }),
    ).toBeDisabled()
  })

  it('opens no menu at all on a finished game', async () => {
    draw({ readOnly: true, selectedId: 4 })
    expect(screen.queryByLabelText('More for this move')).not.toBeInTheDocument()
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-4') })
    expect(screen.queryByTestId('tree-menu')).not.toBeInTheDocument()
  })
})

/**
 * A move with a task waiting on it, one child being worked on, and a verdict from an older
 * version of the engine, on one tree.
 */
function tasked(): CorrespondenceTreeNode {
  const grandchild = node({
    id: 12,
    san: 'Nf6',
    uci: 'g8f6',
    ply: 3,
    frame: 'black',
    task: { search_id: 31, status: 'queued' },
  })
  const child = node({
    id: 11,
    san: 'Nf3',
    uci: 'g1f3',
    ply: 2,
    frame: 'white',
    task: { search_id: 30, status: 'running' },
    children: [grandchild],
  })
  const root = node({
    id: 10,
    san: 'e4',
    uci: 'e2e4',
    ply: 1,
    own: { cp: 20, depth: 18 },
    stale: true,
    task: { search_id: 29, status: 'queued', stages: 2, width: 3 },
    children: [child],
  })
  return node({ id: 9, uci: null, san: null, ply: 0, played: true, children: [root] })
}

describe('the tree pane and the tasks under it', () => {
  it('marks the position a task is waiting on, and how much is still out below it', () => {
    draw({ tree: tasked() })
    const chip = screen.getByTestId('tree-queued-10')
    expect(chip).toHaveTextContent('◌')
    // Two of the two positions under this move are still waiting; the node's own task is
    // the mark itself and is not counted twice.
    expect(chip).toHaveTextContent('2 of 2')
  })

  it('colours the depth an older version of the engine reached, and says so', () => {
    draw({ tree: tasked() })
    expect(
      within(screen.getByTestId('tree-node-10')).getByTitle('From an older version of this engine'),
    ).toHaveTextContent('d18')
  })

  it('queues a task from the menu, and refuses one where a task is already going', async () => {
    const onQueueTask = vi.fn()
    draw({ tree: tasked(), onQueueTask })
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-10') })
    expect(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Quick look…' }),
    ).toBeDisabled()

    await userEvent.keyboard('{Escape}')
    const plain = node({ id: 4, san: 'c5', uci: 'c7c5', ply: 2, frame: 'black' })
    draw({ tree: node({ id: 1, uci: null, san: null, children: [plain] }), onQueueTask })
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-4') })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Quick look…' }),
    )
    expect(onQueueTask).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))
  })

  it('never offers engine time on an excluded move', async () => {
    const excluded = node({ id: 5, san: 'h5', uci: 'h7h5', ply: 2, frame: 'black', mark: 'excluded' })
    draw({
      tree: node({ id: 1, uci: null, san: null, children: [excluded] }),
      onQueueTask: vi.fn(),
      onExpand: vi.fn(),
    })
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-5') })
    const menu = screen.getByTestId('tree-menu')
    expect(within(menu).getByRole('menuitem', { name: 'Quick look…' })).toBeDisabled()
    expect(within(menu).getByRole('menuitem', { name: 'Expand…' })).toBeDisabled()
  })

  it('cancels a waiting task, and offers no cancel for one already being worked on', async () => {
    const onCancelTask = vi.fn()
    draw({ tree: tasked(), onExpand: vi.fn(), onRefresh: vi.fn(), onCancelTask })
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-11') })
    expect(
      within(screen.getByTestId('tree-menu')).queryByRole('menuitem', { name: 'Cancel quick look' }),
    ).not.toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-12') })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Cancel quick look' }),
    )
    expect(onCancelTask).toHaveBeenCalledWith(31)
  })

  it('offers Expand… and Refresh subtree…, and hands over the node they were raised on', async () => {
    const onExpand = vi.fn()
    const onRefresh = vi.fn()
    draw({ tree: tasked(), onExpand, onRefresh })
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-11') })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Expand…' }),
    )
    expect(onExpand).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }))

    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByTestId('tree-node-11') })
    await userEvent.click(
      within(screen.getByTestId('tree-menu')).getByRole('menuitem', { name: 'Refresh subtree…' }),
    )
    expect(onRefresh).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }))
  })
})
