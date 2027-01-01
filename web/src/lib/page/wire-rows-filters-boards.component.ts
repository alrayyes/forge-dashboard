import { beforeEach, expect, test, vi } from 'vitest';

// What the page wires for its rows, shared filters and boards: that the three
// factories are made in the order the inline code made them, that what the
// page owns (its view, pause flag, pagers, dialogs and the sync functions made
// later) is read when used, that what it had made already is the value handed
// over when this is called, that the shared filters read the draw and the
// boards the bar made after and before them, and that what the page
// destructured comes back as the objects the factories made. The factories are
// replaced by recorders. This wiring registers no abort listener or timer of
// its own: those live inside the factories, so their order is the order pinned
// here. Moved out of Dashboard.svelte's startDashboard (#6994).

// biome-ignore lint/suspicious/noExplicitAny: recorders take whatever the page gives
type Rec = Record<string, any>;

const made = vi.hoisted(() => ({
  order: [] as string[],
  rows: null as Record<string, unknown> | null,
  shared: null as Record<string, unknown> | null,
  boards: null as Record<string, unknown> | null,
  rowsApi: {} as Record<string, unknown>,
  sharedApi: {} as Record<string, unknown>,
  boardsApi: {} as Record<string, unknown>,
}));

vi.mock('#lib/features/rows/index.js', () => ({
  wireRowParts: (page: Record<string, unknown>) => {
    made.order.push('rows');
    made.rows = page;
    return made.rowsApi;
  },
}));
vi.mock('#lib/page/wire-shared-filters.js', () => ({
  wireSharedFilters: (page: Record<string, unknown>) => {
    made.order.push('shared');
    made.shared = page;
    return made.sharedApi;
  },
}));
vi.mock('#lib/page/wire-boards.js', () => ({
  wireBoards: (page: Record<string, unknown>) => {
    made.order.push('boards');
    made.boards = page;
    return made.boardsApi;
  },
}));

const { wireRowsFiltersBoards } = await import('./wire-rows-filters-boards');

const rowKeys = [
  'linkedCi',
  'isSettled',
  'mergeActionCell',
  'mergeOffer',
  'statusFixCell',
  'armedChipOf',
  'autoMergeWaitChip',
  'queuedWaitChip',
  'unarmedWaitChip',
  'rowCancelOffer',
  'rowEnableOffer',
  'rowAutoUpdateOffer',
  'rowWaitOf',
  'rowRenovateRebase',
  'dependabotCommand',
  'dependabotOffer',
  'mergeBusy',
  'rowUpdateBranchOffer',
  'rowCloseOffer',
  'queueOffer',
  'openClosingIssue',
  'openIssueDialog',
  'openLinkedPullRequest',
  'attributeChips',
  'ciPillProps',
  'mergeFacts',
  'statusModel',
  'stoppedFacts',
  'dashboard',
  'mergeState',
  'closeState',
  'rowCells',
  'feedbackUI',
  'milestoneOpens',
];
const sharedKeys = [
  'dashboard',
  'withSettings',
  'destroyed',
  'reads',
  'feedback',
  'prRows',
  'issueRows',
  'prShown',
  'issueShown',
  'boardState',
];
const boardKeys = [
  'dashboard',
  'onPhone',
  'fitChips',
  'renderPRBoard',
  'renderEarlierData',
  'unlock',
  'prRows',
  'issueRows',
  'pullList',
  'issueList',
  'bulkActions',
  'hiddenPulls',
  'rowFolds',
  'empty',
  'announcer',
  'withSettings',
  'resume',
];
const lateKeys = [
  'view',
  'pullsView',
  'loadingSubject',
  'paused',
  'setPaused',
  'pager',
  'syncAutoMerge',
  'syncRefs',
  'clearFiltersChanged',
  'refreshDialog',
  'openDetailsDialog',
  'statusFixName',
  'cancelRenovateRebase',
  'closeStepShown',
  'closeCell',
  'rerunCell',
];

function setup() {
  const prBoard = { resetPage: vi.fn() };
  const issueBoard = { resetPage: vi.fn() };
  made.rowsApi = {
    pullPart: { name: 'pullPart' },
    issuePart: { name: 'issuePart' },
    placeAllNotes: { name: 'placeAllNotes' },
  };
  made.sharedApi = {
    sharedState: { name: 'sharedState' },
    sharedControls: { name: 'sharedControls' },
    page: { name: 'page' },
    picks: { name: 'picks' },
    applyPicks: { name: 'applyPicks' },
    offerTitles: { name: 'offerTitles' },
    updateSharedFilterOptions: vi.fn(),
    toggles: { name: 'toggles' },
    bar: { name: 'bar' },
  };
  made.boardsApi = {
    renderBoth: vi.fn(),
    prBoard,
    issueBoard,
    togglePause: { name: 'togglePause' },
  };
  const page: Rec = {
    boardState: {
      pullFields: 'pull fields',
      issueFields: 'issue fields',
      oneLineKnown: false,
    },
  };
  for (const key of new Set([...rowKeys, ...sharedKeys, ...boardKeys])) {
    page[key] ??= { name: key };
  }
  for (const key of lateKeys) page[key] = vi.fn(() => `first ${key}`);
  const wired = wireRowsFiltersBoards(page as never);
  return { page, wired, prBoard, issueBoard };
}

beforeEach(() => {
  made.order.length = 0;
  made.rows = made.shared = made.boards = null;
});

const rows = () => made.rows as Rec;
const shared = () => made.shared as Rec;
const boards = () => made.boards as Rec;

test('makes the row parts, the shared filters and the boards in order', () => {
  setup();
  expect(made.order).toEqual(['rows', 'shared', 'boards']);
});

test('returns what the factories made', () => {
  const { wired } = setup();
  expect(wired.issuePart).toBe(made.rowsApi.issuePart);
  expect(wired.placeAllNotes).toBe(made.rowsApi.placeAllNotes);
  expect(wired.sharedState).toBe(made.sharedApi.sharedState);
  expect(wired.sharedControls).toBe(made.sharedApi.sharedControls);
  expect(wired.page).toBe(made.sharedApi.page);
  expect(wired.picks).toBe(made.sharedApi.picks);
  expect(wired.applyPicks).toBe(made.sharedApi.applyPicks);
  expect(wired.offerTitles).toBe(made.sharedApi.offerTitles);
  expect(wired.updateSharedFilterOptions).toBe(
    made.sharedApi.updateSharedFilterOptions,
  );
  expect(wired.toggles).toBe(made.sharedApi.toggles);
  expect(wired.bar).toBe(made.sharedApi.bar);
  expect(wired.boards).toBe(made.boardsApi);
  expect(new Set(Object.keys(wired))).toEqual(
    new Set([
      'issuePart',
      'placeAllNotes',
      'sharedState',
      'sharedControls',
      'page',
      'picks',
      'applyPicks',
      'offerTitles',
      'updateSharedFilterOptions',
      'toggles',
      'bar',
      'boards',
    ]),
  );
});

test('what the page had made is handed over as it is', () => {
  const { page } = setup();
  for (const key of rowKeys) expect(rows()[key]).toBe(page[key]);
  for (const key of sharedKeys) expect(shared()[key]).toBe(page[key]);
  for (const key of boardKeys) expect(boards()[key]).toBe(page[key]);
  expect(boards().state).toBe(page.boardState);
});

test('the boards get the row parts and the shared filters made before', () => {
  setup();
  expect(boards().pullPart).toBe(made.rowsApi.pullPart);
  expect(boards().issuePart).toBe(made.rowsApi.issuePart);
  expect(boards().placeAllNotes).toBe(made.rowsApi.placeAllNotes);
  expect(boards().sharedState).toBe(made.sharedApi.sharedState);
  expect(boards().bar).toBe(made.sharedApi.bar);
});

const asked: [string, 'rows' | 'shared' | 'boards', unknown[]][] = [
  ['view', 'rows', []],
  ['view', 'shared', []],
  ['view', 'boards', []],
  ['pullsView', 'shared', []],
  ['pullsView', 'boards', []],
  ['loadingSubject', 'shared', []],
  ['paused', 'boards', []],
  ['setPaused', 'boards', [true]],
  ['pager', 'boards', ['pr', { name: 'pager' }]],
  ['syncAutoMerge', 'shared', []],
  ['syncRefs', 'shared', []],
  ['clearFiltersChanged', 'boards', []],
  ['refreshDialog', 'boards', []],
  ['openDetailsDialog', 'rows', ['a', 'b', 'c']],
  ['statusFixName', 'rows', [{ n: 1 }]],
  ['cancelRenovateRebase', 'rows', [{ n: 2 }]],
  ['closeStepShown', 'rows', [{ n: 3 }]],
  ['closeCell', 'rows', [{ n: 4 }]],
  ['rerunCell', 'rows', [{ n: 5 }]],
];

test.each(asked)(
  '%s for the %s is read from the page when used',
  (key, who, args) => {
    const { page } = setup();
    const target = { rows, shared, boards }[who]();
    const first = page[key] as ReturnType<typeof vi.fn>;
    expect(target[key](...args)).toBe(`first ${key}`);
    expect(first).toHaveBeenCalledWith(...args);
    const second = vi.fn(() => `second ${key}`);
    page[key] = second;
    expect(target[key](...args)).toBe(`second ${key}`);
    expect(second).toHaveBeenCalledWith(...args);
    expect(first).toHaveBeenCalledTimes(1);
  },
);

test('every late read of the page is covered', () => {
  expect(new Set(asked.map(([key]) => key))).toEqual(new Set(lateKeys));
});

test('the rows read the board state when used', () => {
  const { page } = setup();
  expect(rows().pullFields()).toBe('pull fields');
  expect(rows().issueFields()).toBe('issue fields');
  expect(rows().oneLine()).toBe(false);
  page.boardState.pullFields = 'later pull';
  page.boardState.issueFields = 'later issue';
  page.boardState.oneLineKnown = true;
  expect(rows().pullFields()).toBe('later pull');
  expect(rows().issueFields()).toBe('later issue');
  expect(rows().oneLine()).toBe(true);
});

test('the shared filters redraw both boards and reset them, made after', () => {
  const { prBoard, issueBoard } = setup();
  expect(made.boardsApi.renderBoth).not.toHaveBeenCalled();
  shared().renderBoth();
  expect(made.boardsApi.renderBoth).toHaveBeenCalledTimes(1);
  shared().resetBoards();
  expect(prBoard.resetPage).toHaveBeenCalledTimes(1);
  expect(issueBoard.resetPage).toHaveBeenCalledTimes(1);
});

test('the boards update the choices through the shared filters', () => {
  setup();
  boards().choicesChanged();
  expect(made.sharedApi.updateSharedFilterOptions).toHaveBeenCalledTimes(1);
  expect(made.sharedApi.updateSharedFilterOptions).toHaveBeenCalledWith();
});

test('nothing made later is called while the factories are made', () => {
  // The shared filters take renderBoth and resetBoards before the boards exist.
  expect(() => setup()).not.toThrow();
});
