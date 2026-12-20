import { beforeEach, expect, test, vi } from 'vitest';

// What the page wires for its two boards and the pause toggle: that the pieces
// are made in the order the inline code made them, that what the page passes
// as an object is read when a board draws (so a property swapped after
// construction is the one used), that what was read once at construction stays
// the value captured then, and that the counters the boards set are the ones
// the page reads. The rows feature's factories are replaced by recorders, since
// what is pinned is the wiring. Moved out of Dashboard.svelte's startDashboard
// (#6994).

type Fn = (...args: unknown[]) => unknown;
type Rec = Record<string, Fn & unknown>;
type Board = { args: unknown[]; render: Fn };

const made = vi.hoisted(() => ({
  order: [] as string[],
  around: null as Rec | null,
  shown: null as Rec | null,
  draw: null as Rec | null,
  factory: null as Rec | null,
  pause: null as Rec | null,
  renderBoth: null as { pulls: Fn; issues: Fn } | null,
  boards: [] as Board[],
}));

vi.mock('#lib/features/rows/index.js', () => ({
  ALL_FIELDS: { all: true },
  createRenderBoth: (pulls: Fn, issues: Fn) => {
    made.order.push('renderBoth');
    made.renderBoth = { pulls, issues };
    return () => {
      pulls();
      issues();
    };
  },
  createAroundDraw: (page: Rec) => {
    made.order.push('around');
    made.around = page;
    return 'aroundDraw';
  },
  createBoardShown: (page: Rec) => {
    made.order.push('shown');
    made.shown = page;
    return 'boardShown';
  },
  createBoardDraw: (page: Rec) => {
    made.order.push('draw');
    made.draw = page;
    return { drawn: 'from-draw' };
  },
  createBoardFactory: (page: Rec) => {
    made.order.push('factory');
    made.factory = page;
    return (...args: unknown[]) => {
      made.order.push(`board:${args[0]}`);
      const board = { args, render: vi.fn() };
      made.boards.push(board);
      return board;
    };
  },
  createPauseToggle: (page: Rec) => {
    made.order.push('pause');
    made.pause = page;
    return () => 'toggled';
  },
}));

const { createBoardState, wireBoards } = await import('./wire-boards');

type Page = Parameters<typeof wireBoards<unknown>>[0];

function setup() {
  const calls: Record<string, unknown[][]> = {};
  const rec =
    (name: string, answer?: unknown) =>
    (...args: unknown[]) => {
      calls[name] = [...(calls[name] ?? []), args];
      return answer;
    };
  const s = {
    view: 'pulls',
    pulls: true,
    paused: false,
    phone: false,
  };
  const sharedState = { pr: { p: 1 }, issue: { i: 1 } };
  const say = rec('say');
  const page = {
    state: createBoardState(),
    sharedState,
    dashboard: { dash: true },
    view: () => s.view,
    pullsView: () => s.pulls,
    paused: () => s.paused,
    setPaused: (paused: boolean) => {
      s.paused = paused;
    },
    onPhone: () => s.phone,
    fitChips: rec('fitChips'),
    renderPRBoard: rec('renderPRBoard'),
    renderEarlierData: rec('renderEarlierData'),
    unlock: { unlock: true },
    prRows: {
      raw: ['p-raw'] as unknown[],
      applyPending: rec('pullsPending'),
      reconcile: rec('pullsReconcile'),
    },
    issueRows: {
      raw: ['i-raw'] as unknown[],
      applyPending: rec('issuesPending'),
      reconcile: rec('issuesReconcile'),
    },
    pullList: { l: 'pull' },
    issueList: { l: 'issue' },
    pullPart: rec('pullPart'),
    issuePart: rec('issuePart'),
    placeAllNotes: rec('placeAllNotes'),
    bulkActions: { setRows: rec('setRows'), draw: rec('bulkDraw') },
    hiddenPulls: { refilter: rec('refilter') },
    rowFolds: { drawn: rec('foldsDrawn'), watchFor: rec('watchFor') },
    bar: { renderResultBar: rec('renderResultBar') },
    empty: { set: rec('emptySet') },
    announcer: { say },
    withSettings: rec('withSettings'),
    pager: rec('pager'),
    choicesChanged: rec('choicesChanged'),
    resume: [rec('resumeA'), rec('resumeB')],
    clearFiltersChanged: rec('clearFilters'),
    refreshDialog: rec('refreshDialog'),
  };
  return { s, calls, say, page: page as unknown as Page, raw: page };
}

beforeEach(() => {
  made.order = [];
  made.boards = [];
});

test('makes the pieces in the inline order and returns the boards and the toggle', () => {
  const { page } = setup();
  const wired = wireBoards(page);
  expect(made.order).toEqual([
    'renderBoth',
    'around',
    'shown',
    'draw',
    'factory',
    'board:pr-rows',
    'board:issue-rows',
    'pause',
  ]);
  expect(Object.keys(wired).sort()).toEqual([
    'issueBoard',
    'prBoard',
    'renderBoth',
    'togglePause',
  ]);
  expect(wired.prBoard).toBe(made.boards[0]);
  expect(wired.issueBoard).toBe(made.boards[1]);
  expect(wired.togglePause()).toBe('toggled');
});

test('registers nothing of its own to tear down', () => {
  const { page } = setup();
  const wired = wireBoards(page) as Record<string, unknown>;
  expect('destroy' in wired).toBe(false);
  expect('stop' in wired).toBe(false);
});

test('renderBoth draws the pull request board, then the issue board made after it', () => {
  const { page, calls } = setup();
  const { renderBoth, issueBoard } = wireBoards(page);
  renderBoth();
  expect(calls.renderPRBoard).toHaveLength(1);
  expect(issueBoard.render).toHaveBeenCalledTimes(1);
  expect(made.renderBoth?.pulls).toBe(page.renderPRBoard);
});

test('what was read once is the value captured at construction', () => {
  const { page, raw, say } = setup();
  wireBoards(page);
  const first = {
    unlock: raw.unlock,
    fit: raw.fitChips,
    earlier: raw.renderEarlierData,
  };
  raw.unlock = { unlock: false };
  raw.announcer.say = () => 'later';
  expect(made.around?.unlock).toBe(first.unlock);
  expect(made.around?.fitChips).toBe(first.fit);
  expect(made.around?.renderEarlierData).toBe(first.earlier);
  expect(made.pause?.say).toBe(say);
  expect(made.draw?.pullList).toBe(raw.pullList);
  expect(made.draw?.issueList).toBe(raw.issueList);
  expect(made.draw?.pullPart).toBe(raw.pullPart);
  expect(made.draw?.issuePart).toBe(raw.issuePart);
  expect(made.draw?.placeAllNotes).toBe(raw.placeAllNotes);
  expect(made.factory?.sharedState).toBe(raw.sharedState);
  expect(made.factory?.dashboard).toBe(raw.dashboard);
  expect(made.factory?.withSettings).toBe(raw.withSettings);
  expect(made.factory?.pager).toBe(raw.pager);
  expect(made.factory?.choicesChanged).toBe(raw.choicesChanged);
  expect(made.factory?.aroundDraw).toBe('aroundDraw');
  expect(made.factory?.shown).toBe('boardShown');
  expect(made.pause?.resume).toBe(raw.resume);
});

test('each board gets its own filter state, and its empty and pending hooks read when used', () => {
  const { page, raw, calls } = setup();
  wireBoards(page);
  const [pr, issue] = made.boards as [Board, Board];
  expect(pr.args.slice(0, 2)).toEqual(['pr-rows', 'pr-empty']);
  expect(pr.args.slice(3)).toEqual([
    true,
    'pr',
    raw.sharedState.pr,
    expect.any(Function),
  ]);
  expect(issue.args.slice(0, 2)).toEqual(['issue-rows', 'issue-empty']);
  expect(issue.args.slice(3)).toEqual([
    false,
    'issue',
    raw.sharedState.issue,
    expect.any(Function),
  ]);
  // Swapped after construction: the later one answers.
  const later = vi.fn();
  raw.empty = { set: later };
  (pr.args[2] as Fn)(true);
  (issue.args[2] as Fn)(false);
  expect(later.mock.calls).toEqual([
    ['pr', true],
    ['issue', false],
  ]);
  raw.prRows.applyPending = later;
  raw.issueRows.applyPending = later;
  (pr.args[6] as Fn)();
  (issue.args[6] as Fn)();
  expect(later).toHaveBeenCalledTimes(4);
  expect(calls.pullsPending).toBeUndefined();
  expect(calls.issuesPending).toBeUndefined();
});

test('the page view, the served rows and the layout are read when a board draws', () => {
  const { s, page, raw } = setup();
  wireBoards(page);
  const factory = made.factory!;
  expect(factory.view?.()).toBe('pulls');
  s.view = 'issues';
  expect(factory.view?.()).toBe('issues');
  expect(factory.served?.(true)).toEqual(['p-raw']);
  raw.prRows.raw = ['p-new'];
  raw.issueRows.raw = ['i-new'];
  expect(factory.served?.(true)).toEqual(['p-new']);
  expect(factory.served?.(false)).toEqual(['i-new']);
  const layout = made.draw!.layout!;
  expect(layout()).toEqual({ oneLine: false, phone: false });
  page.state.oneLineKnown = true;
  s.phone = true;
  expect(layout()).toEqual({ oneLine: true, phone: true });
});

test('the fields a board sets are the fields the page state holds', () => {
  const { page } = setup();
  wireBoards(page);
  const factory = made.factory!;
  expect(factory.fields?.(true)).toEqual({ all: true });
  expect(factory.fields?.(false)).toEqual({ all: true });
  factory.setFields?.(true, { pull: 1 });
  expect(page.state.pullFields).toEqual({ pull: 1 });
  expect(page.state.issueFields).toEqual({ all: true });
  factory.setFields?.(false, { issue: 1 });
  expect(page.state.issueFields).toEqual({ issue: 1 });
  expect(factory.fields?.(true)).toEqual({ pull: 1 });
  // The page changing its own state is seen by the next read.
  page.state.pullFields = { later: 1 } as never;
  expect(factory.fields?.(true)).toEqual({ later: 1 });
});

test('after a draw the page counters are set and what reads them gets the new count', () => {
  const { s, page, raw, calls } = setup();
  wireBoards(page);
  const shown = made.shown!;
  expect(shown.pullsView?.()).toBe(true);
  s.pulls = false;
  expect(shown.pullsView?.()).toBe(false);
  s.view = 'issues';
  expect(shown.view?.()).toBe('issues');
  const rows = [
    { forge: 'github', repo: 'a/b' },
    { forge: 'github', repo: 'c/d' },
  ];
  shown.setVisible?.(rows);
  expect(page.state.visibleResultCount).toBe(2);
  expect(page.state.visibleRows).toBe(rows);
  shown.refilterHidden?.();
  expect(calls.refilter).toEqual([[2]]);
  shown.setVisible?.([]);
  shown.refilterHidden?.();
  expect(calls.refilter?.[1]).toEqual([0]);

  // Each call is read off the object when asked.
  const later = vi.fn();
  raw.bulkActions = { setRows: later, draw: later };
  raw.rowFolds = { drawn: later, watchFor: later };
  raw.bar = { renderResultBar: later };
  raw.hiddenPulls = { refilter: later };
  shown.setBulkRows?.(rows);
  shown.updateBulkButtons?.();
  shown.foldsDrawn?.();
  shown.foldsWatch?.('issues', false, 'box', rows);
  shown.renderResultBar?.(1, 3);
  shown.refilterHidden?.();
  expect(later.mock.calls).toEqual([
    [rows],
    [],
    [],
    ['issues', false, 'box', rows],
    [1, 3],
    [0],
  ]);
});

test('after a draw the clear filters button is refreshed, and the dialog only for pull requests', () => {
  const { page, calls } = setup();
  wireBoards(page);
  made.factory!.drawn?.(false);
  expect(calls.clearFilters).toHaveLength(1);
  expect(calls.refreshDialog).toBeUndefined();
  made.factory!.drawn?.(true);
  expect(calls.clearFilters).toHaveLength(2);
  expect(calls.refreshDialog).toHaveLength(1);
});

test('the toggle reads the live state, the view and the reconcilers when pressed', () => {
  const { s, page, raw, calls } = setup();
  wireBoards(page);
  const pause = made.pause!;
  expect(pause.paused?.()).toBe(false);
  pause.setPaused?.(true);
  expect(s.paused).toBe(true);
  expect(pause.paused?.()).toBe(true);
  expect(pause.view?.()).toBe('pulls');
  s.view = 'issues';
  expect(pause.view?.()).toBe('issues');
  pause.reconcilePulls?.();
  pause.reconcileIssues?.();
  expect(calls.pullsReconcile).toHaveLength(1);
  expect(calls.issuesReconcile).toHaveLength(1);
  const later = vi.fn();
  raw.prRows.reconcile = later;
  raw.issueRows.reconcile = later;
  pause.reconcilePulls?.();
  pause.reconcileIssues?.();
  expect(later).toHaveBeenCalledTimes(2);
});

test('the state starts empty, with every field on', () => {
  expect(createBoardState()).toEqual({
    oneLineKnown: false,
    visibleResultCount: 0,
    visibleRows: [],
    pullFields: { all: true },
    issueFields: { all: true },
  });
});
