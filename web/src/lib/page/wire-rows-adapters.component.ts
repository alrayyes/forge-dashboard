import { expect, test, vi } from 'vitest';
import { createRowsBoardsPage } from './wire-rows-adapters';

// What the page hands wireRowsFiltersBoards: values it made before pass
// straight through, and the few that depend on what it makes later, or on its
// own state, are read when a callback runs. Moved out of Dashboard.svelte
// (#6994).

// The fakes are poked at by name, so they are typed loosely.
// biome-ignore lint/suspicious/noExplicitAny: loose fakes
type Loose = Record<string, any>;

const pr = { forge: 'github', repo: 'a/b', number: 3 };

// What goes straight through, by name. Each must arrive as the very same value.
const passThrough = [
  'boardState',
  'linkedCi',
  'isSettled',
  'mergeActionCell',
  'mergeOffer',
  'armedChipOf',
  'autoMergeWaitChip',
  'queuedWaitChip',
  'unarmedWaitChip',
  'rowCancelOffer',
  'rowEnableOffer',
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
  'withSettings',
  'destroyed',
  'reads',
  'feedback',
  'prRows',
  'issueRows',
  'prShown',
  'issueShown',
  'onPhone',
  'fitChips',
  'renderPRBoard',
  'renderEarlierData',
  'unlock',
  'pullList',
  'issueList',
  'bulkActions',
  'hiddenPulls',
  'rowFolds',
  'empty',
  'announcer',
  'resume',
  'setPaused',
  'pager',
] as const;

function makeNow() {
  const now: Record<string, unknown> = {};
  for (const name of passThrough) now[name] = { name };
  now.boardDialog = {
    refresh: vi.fn(() => 'refreshed'),
    open: vi.fn(() => 'opened'),
  };
  now.statusFix = { cell: { id: 'cell' }, name: vi.fn(() => 'fixName') };
  now.autoUpdate = { rowOffer: { id: 'rowOffer' } };
  now.reruns = { cell: vi.fn(() => 'rerunCell') };
  now.cancelRenovateRebaseOffer = vi.fn(() => 'cancelled');
  now.closeStepShown = vi.fn(() => 'step');
  now.closeActionCell = vi.fn(() => 'closeCell');
  return now;
}

function makeLate(tag = 'a') {
  return {
    view: `view-${tag}`,
    pullsView: tag === 'a',
    loadingSubject: `subject-${tag}`,
    paused: tag === 'b',
  };
}

function makeAfter() {
  return {
    chrome: { updateClearFiltersButton: vi.fn(() => 'cleared') },
    syncAutoMerge: vi.fn(() => 'auto'),
    syncRefs: vi.fn(() => 'refs'),
  };
}

function build() {
  const now = makeNow();
  let late = makeLate();
  let after = makeAfter();
  const page = createRowsBoardsPage(
    now as never,
    () => late as never,
    () => after as never,
  ) as unknown as Loose;
  return {
    page,
    now: now as Loose,
    swapLate: (next: ReturnType<typeof makeLate>) => (late = next),
    swapAfter: (next: ReturnType<typeof makeAfter>) => (after = next),
    after: () => after,
  };
}

test.each(passThrough)('%s reaches the page unchanged', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.now[name]);
});

test('the page has exactly the fields the rows wiring reads', () => {
  const t = build();
  expect(Object.keys(t.page).sort((a, b) => a.localeCompare(b))).toEqual(
    [
      ...passThrough,
      'view',
      'pullsView',
      'loadingSubject',
      'paused',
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
      'statusFixCell',
      'rowAutoUpdateOffer',
    ].sort((a, b) => a.localeCompare(b)),
  );
});

test('the status fix cell and the auto-update offer are read when the page is made', () => {
  const t = build();
  expect(t.page.statusFixCell).toBe(t.now.statusFix.cell);
  expect(t.page.rowAutoUpdateOffer).toBe(t.now.autoUpdate.rowOffer);
});

test('the page state is read when each callback runs', () => {
  const t = build();
  expect(t.page.view()).toBe('view-a');
  expect(t.page.pullsView()).toBe(true);
  expect(t.page.loadingSubject()).toBe('subject-a');
  expect(t.page.paused()).toBe(false);
  t.swapLate(makeLate('b'));
  expect(t.page.view()).toBe('view-b');
  expect(t.page.pullsView()).toBe(false);
  expect(t.page.loadingSubject()).toBe('subject-b');
  expect(t.page.paused()).toBe(true);
});

// What the page makes after the rows are read when a callback runs, so one made
// later is still the one used.
const afterReads: [
  string,
  (page: Loose) => unknown,
  (a: ReturnType<typeof makeAfter>) => unknown,
][] = [
  ['syncAutoMerge', (p) => p.syncAutoMerge(), (a) => a.syncAutoMerge],
  ['syncRefs', (p) => p.syncRefs(), (a) => a.syncRefs],
  [
    'clearFiltersChanged',
    (p) => p.clearFiltersChanged(),
    (a) => a.chrome.updateClearFiltersButton,
  ],
];

test.each(afterReads)(
  '%s reads the filter bar when it runs',
  (_name, call, pick) => {
    const t = build();
    const old = pick(t.after()) as ReturnType<typeof vi.fn>;
    const fresh = makeAfter();
    t.swapAfter(fresh);
    call(t.page);
    expect(pick(fresh)).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
  },
);

// A method of an object the page made is looked up when the callback runs, so
// replacing it after the page is built still reaches the new one.
const methodReads: [
  string,
  (now: Loose) => { holder: Loose; key: string },
  (page: Loose) => unknown,
  unknown[]?,
][] = [
  [
    'refreshDialog',
    (n) => ({ holder: n.boardDialog, key: 'refresh' }),
    (p) => p.refreshDialog(),
    [],
  ],
  [
    'openDetailsDialog',
    (n) => ({ holder: n.boardDialog, key: 'open' }),
    (p) => p.openDetailsDialog(pr, 'k', 'merge'),
    [pr, 'k', 'merge'],
  ],
  [
    'statusFixName',
    (n) => ({ holder: n.statusFix, key: 'name' }),
    (p) => p.statusFixName(pr),
    [pr],
  ],
  [
    'rerunCell',
    (n) => ({ holder: n.reruns, key: 'cell' }),
    (p) => p.rerunCell(pr),
    [pr, true],
  ],
];

test.each(methodReads)(
  '%s calls the current method of its object',
  (_name, find, call, args) => {
    const t = build();
    const { holder, key } = find(t.now);
    const old = holder[key] as ReturnType<typeof vi.fn>;
    const fresh = vi.fn(() => 'fresh');
    holder[key] = fresh;
    expect(call(t.page)).toBe('fresh');
    expect(fresh).toHaveBeenCalledWith(...(args ?? []));
    expect(old).not.toHaveBeenCalled();
  },
);

test('the pull request callbacks pass the pull request and nothing more', () => {
  const t = build();
  expect(t.page.cancelRenovateRebase(pr, 'extra')).toBe('cancelled');
  expect(t.now.cancelRenovateRebaseOffer).toHaveBeenCalledWith(pr);
  expect(t.page.closeStepShown(pr, 'extra')).toBe('step');
  expect(t.now.closeStepShown).toHaveBeenCalledWith(pr);
  expect(t.page.closeCell(pr, 'extra')).toBe('closeCell');
  expect(t.now.closeActionCell).toHaveBeenCalledWith(pr);
});

test('the rerun cell asks for the live one', () => {
  const t = build();
  t.page.rerunCell(pr);
  expect(t.now.reruns.cell).toHaveBeenCalledWith(pr, true);
});

test('the dialog opens with every argument it was given', () => {
  const t = build();
  t.page.openDetailsDialog(pr, 'k', 'merge', 'more');
  expect(t.now.boardDialog.open).toHaveBeenCalledWith(pr, 'k', 'merge', 'more');
});
