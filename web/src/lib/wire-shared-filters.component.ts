import { beforeEach, expect, test, vi } from 'vitest';

// What the page wires for the filters both boards share: that the pieces are
// made in the order the inline code made them, that what the page owns or makes
// later is read when used (so a value swapped after construction is the one
// seen), that what was read once stays the value captured then, and that the
// state and the bar the page gets back are the ones the pieces were given. The
// filters feature's factories are replaced by recorders, since what is pinned
// is the wiring. Moved out of Dashboard.svelte's startDashboard (#6994).

type Fn = (...args: unknown[]) => unknown;
type Rec = Record<string, Fn & unknown>;

const made = vi.hoisted(() => ({
  order: [] as string[],
  controls: null as Rec | null,
  copy: null as Rec | null,
  picksArgs: [] as Fn[],
  pools: null as Rec | null,
  options: null as Rec | null,
  toggles: null as Rec | null,
  bar: null as Rec | null,
  notify: null as Fn | null,
  sharedState: { shared: true } as Record<string, unknown>,
  barApi: { syncFilterBar: vi.fn() },
  togglesApi: { syncQuickPills: vi.fn() },
  picksApi: { refresh: vi.fn(), announce: vi.fn() },
  restored: vi.fn(),
  pageNumber: { entered: 3 },
}));

vi.mock('#lib/features/filters/index.js', () => ({
  focusFilterBar: vi.fn(),
  reportDroppedPicks: (notify: Fn) => {
    made.order.push('droppedPicks');
    made.notify = notify;
  },
  restoreSharedControls: vi.fn(),
  createSharedControls: (page: Rec) => {
    made.order.push('controls');
    made.controls = page;
    return {
      restored: made.restored,
      syncToState: 'syncToState',
      syncPills: 'syncPills',
    };
  },
  loadServerCopy: (page: Rec) => {
    made.order.push('copy');
    made.copy = page;
  },
  createOptionPools: (page: Rec) => {
    made.order.push('pools');
    made.pools = page;
    return {
      itemsOnScreen: () => [1, 2, 3],
      sharedPoolExcluding: 'poolExcluding',
      pillPicks: 'pillPicks',
      forgePillPool: 'forgePool',
    };
  },
  createSharedOptions: (page: Rec) => {
    made.order.push('options');
    made.options = page;
    return {
      offerTitles: 'offerTitles',
      updateSharedFilterOptions: vi.fn(),
      applyPicks: 'applyPicks',
    };
  },
  createToggles: (page: Rec) => {
    made.order.push('toggles');
    made.toggles = page;
    return made.togglesApi;
  },
  createFilterBar: (page: Rec) => {
    made.order.push('bar');
    made.bar = page;
    return made.barApi;
  },
}));

vi.mock('#lib/filter-wiring.js', () => ({
  setQuickPill: vi.fn(),
}));

vi.mock('#lib/filters.js', () => ({
  loadState: () => {
    made.order.push('loadState');
    return made.sharedState;
  },
  startFilterVisit: (state: unknown, search: string) => {
    made.order.push(`visit:${state === made.sharedState}:${search}`);
  },
  currentPage: () => {
    made.order.push('currentPage');
    return made.pageNumber;
  },
  saveState: vi.fn(),
}));

vi.mock('#lib/shared-picks.js', () => ({
  SharedPicks: function SharedPicks(...args: Fn[]) {
    made.order.push('picks');
    made.picksArgs = args;
    return made.picksApi;
  },
}));

// What the recorders caught, once the wiring has run.
const at = made as unknown as Record<
  'pools' | 'options' | 'toggles' | 'bar' | 'copy' | 'controls',
  Rec
>;

const { wireSharedFilters } = await import('./wire-shared-filters');
const filtersMock = await import('#lib/features/filters/index.js');
const wiringMock = await import('#lib/filter-wiring.js');
const stateMock = await import('#lib/filters.js');

type Page = Parameters<typeof wireSharedFilters>[0];

function setup() {
  const calls: Record<string, unknown[][]> = {};
  const rec =
    (name: string, answer?: unknown) =>
    (...args: unknown[]) => {
      calls[name] = [...(calls[name] ?? []), args];
      return answer;
    };
  const s = { view: 'pulls', pulls: true, subject: 'pull requests' };
  const draftsButton = { drafts: true };
  const raw = {
    dashboard: {
      pulls: ['pull'],
      issues: ['issue'],
      repos: { get: (key: string) => ({ logoUrl: `logo:${key}` }) },
      listKnown: true,
    } as Record<string, unknown>,
    withSettings: rec('withSettings'),
    destroyed: rec('destroyed'),
    view: () => s.view,
    pullsView: () => s.pulls,
    loadingSubject: () => s.subject,
    reads: {
      draftsPreferenceArrived: rec('prefArrived', 'arrived'),
      draftsButton,
    } as Record<string, unknown>,
    feedback: { notify: rec('notify') },
    prRows: { applyPending: rec('pullsPending') },
    issueRows: { applyPending: rec('issuesPending') },
    prShown: { landed: true, items: ['p-shown'] },
    issueShown: { landed: true, items: ['i-shown'] },
    boardState: { visibleResultCount: 0, visibleRows: [] as unknown[] },
    renderBoth: rec('renderBoth'),
    resetBoards: rec('resetBoards'),
    syncAutoMerge: rec('syncAutoMerge'),
    syncRefs: rec('syncRefs'),
  };
  return { s, calls, raw, page: raw as unknown as Page };
}

beforeEach(() => {
  made.order = [];
  made.picksApi.refresh.mockClear();
  made.picksApi.announce.mockClear();
  made.barApi.syncFilterBar.mockClear();
  made.togglesApi.syncQuickPills.mockClear();
  vi.mocked(wiringMock.setQuickPill).mockClear();
  vi.mocked(stateMock.saveState).mockClear();
});

test('makes the pieces in the inline order and hands back what the page uses later', () => {
  const { page } = setup();
  const wired = wireSharedFilters(page);
  expect(made.order).toEqual([
    'loadState',
    'droppedPicks',
    `visit:true:${window.location.search}`,
    'controls',
    'currentPage',
    'copy',
    'picks',
    'pools',
    'options',
    'toggles',
    'bar',
  ]);
  expect(Object.keys(wired).sort((a, b) => a.localeCompare(b))).toEqual([
    'applyPicks',
    'bar',
    'offerTitles',
    'page',
    'picks',
    'sharedControls',
    'sharedState',
    'toggles',
    'updateSharedFilterOptions',
  ]);
  expect(wired.sharedState).toBe(made.sharedState);
  expect(wired.page).toBe(made.pageNumber);
  expect(wired.picks).toBe(made.picksApi);
  expect(wired.toggles).toBe(made.togglesApi);
  expect(wired.bar).toBe(made.barApi);
  expect(wired.applyPicks).toBe('applyPicks');
  expect(wired.offerTitles).toBe('offerTitles');
  expect(wired.sharedControls.syncPills).toBe('syncPills');
});

test('registers nothing of its own to tear down', () => {
  const { page } = setup();
  const wired = wireSharedFilters(page) as Record<string, unknown>;
  expect('destroy' in wired).toBe(false);
  expect('stop' in wired).toBe(false);
});

test('what the inline code read once is the value captured at construction', () => {
  const { page, raw } = setup();
  wireSharedFilters(page);
  const first = { drafts: raw.reads.draftsButton, destroyed: raw.destroyed };
  raw.reads.draftsButton = { drafts: 'later' };
  raw.destroyed = () => 'later';
  expect(at.bar.draftsButton).toBe(first.drafts);
  expect(at.copy.destroyed).toBe(first.destroyed);
  expect(at.pools.withSettings).toBe(raw.withSettings);
  expect(at.pools.sharedState).toBe(made.sharedState);
  expect(at.options.sharedState).toBe(made.sharedState);
  expect(at.bar.sharedState).toBe(made.sharedState);
  expect(at.copy.sharedState).toBe(made.sharedState);
  expect(at.bar.titlePool).toBe('poolExcluding');
  expect(at.options.sharedPoolExcluding).toBe('poolExcluding');
  expect(at.options.pillPicks).toBe('pillPicks');
  expect(at.options.forgePillPool).toBe('forgePool');
  expect(at.toggles.pillPicks).toBe('pillPicks');
  expect(at.copy.restored).toBe(made.restored);
  expect(at.copy.syncControls).toBe('syncToState');
});

test('what is made later in the page is read when used', () => {
  const { page, raw, calls } = setup();
  wireSharedFilters(page);
  // Swapped after construction: the later one answers.
  const later = vi.fn();
  raw.syncAutoMerge = later;
  raw.syncRefs = later;
  raw.renderBoth = later;
  raw.resetBoards = later;
  (at.controls.autoMerge as Fn)();
  (at.controls.refs as Fn)();
  (at.copy.renderBoth as Fn)();
  (at.options.renderBoards as Fn)();
  (at.toggles.render as Fn)();
  (at.options.resetBoards as Fn)();
  (at.toggles.resetBoards as Fn)();
  expect(later).toHaveBeenCalledTimes(7);
  expect(calls.syncAutoMerge).toBeUndefined();
  expect(calls.syncRefs).toBeUndefined();
  expect(calls.renderBoth).toBeUndefined();
  expect(calls.resetBoards).toBeUndefined();
});

test('the toggles and the bar made after the options are the ones they sync', () => {
  const { page } = setup();
  wireSharedFilters(page);
  (at.controls.quickPills as Fn)();
  (at.options.syncPills as Fn)();
  expect(made.togglesApi.syncQuickPills).toHaveBeenCalledTimes(2);
  (at.options.syncBar as Fn)();
  expect(made.barApi.syncFilterBar).toHaveBeenCalledTimes(1);
});

test('the view and which list is shown are read when the pieces ask', () => {
  const { s, page, raw } = setup();
  wireSharedFilters(page);
  expect((at.pools.view as Fn)()).toBe('pulls');
  expect((at.pools.onScreen as Fn)()).toBe(raw.prShown);
  expect((at.pools.snapshot as Fn)()).toEqual(['pull']);
  expect((at.pools.pulls as Fn)()).toBe(true);
  expect((at.options.pulls as Fn)()).toBe(true);
  expect((at.bar.pulls as Fn)()).toBe(true);
  s.view = 'issues';
  s.pulls = false;
  expect((at.pools.view as Fn)()).toBe('issues');
  expect((at.pools.onScreen as Fn)()).toBe(raw.issueShown);
  expect((at.pools.snapshot as Fn)()).toEqual(['issue']);
  expect((at.pools.pulls as Fn)()).toBe(false);
  expect((at.options.pulls as Fn)()).toBe(false);
  expect((at.bar.pulls as Fn)()).toBe(false);
  // The store's lists are read off it when asked.
  raw.dashboard.issues = ['issue-later'];
  expect((at.pools.snapshot as Fn)()).toEqual(['issue-later']);
});

test('the bar reads the store, the counters and the loading subject when asked', () => {
  const { s, page, raw } = setup();
  wireSharedFilters(page);
  expect((at.bar.settings as Fn)()).toBe(raw.dashboard);
  expect((at.bar.listKnown as Fn)()).toBe(true);
  raw.dashboard.listKnown = false;
  expect((at.bar.listKnown as Fn)()).toBe(false);
  expect((at.bar.rowsOnScreen as Fn)()).toBe(3);
  expect((at.bar.visibleCount as Fn)()).toBe(0);
  const rows = [{ forge: 'github', repo: 'a/b' }];
  raw.boardState.visibleResultCount = 4;
  raw.boardState.visibleRows = rows;
  expect((at.bar.visibleCount as Fn)()).toBe(4);
  expect((at.bar.visibleRows as Fn)()).toBe(rows);
  expect((at.bar.subject as Fn)()).toBe('pull requests');
  s.subject = 'issues';
  expect((at.bar.subject as Fn)()).toBe('issues');
});

test('the saved copy applies to the issue list only on the issues view, and reads the rows and preference when it lands', () => {
  const { s, page, raw, calls } = setup();
  wireSharedFilters(page);
  (at.copy.applyPending as Fn)();
  expect(calls.pullsPending).toEqual([[false]]);
  expect(calls.issuesPending).toBeUndefined();
  s.view = 'issues';
  (at.copy.applyPending as Fn)();
  expect(calls.issuesPending).toEqual([[false]]);
  const later = vi.fn(() => 'later');
  raw.prRows.applyPending = later;
  raw.issueRows.applyPending = later;
  (at.copy.applyPending as Fn)();
  expect(later).toHaveBeenCalledTimes(2);
  expect((at.copy.draftsPreferenceArrived as Fn)()).toBe('arrived');
  raw.reads.draftsPreferenceArrived = () => 'changed';
  expect((at.copy.draftsPreferenceArrived as Fn)()).toBe('changed');
});

test('the dropped picks are said through the notice the page has when they are said', () => {
  const { page, raw, calls } = setup();
  wireSharedFilters(page);
  made.notify?.('first');
  expect(calls.notify).toEqual([['first']]);
  const later = vi.fn();
  raw.feedback.notify = later;
  (at.copy.sayDroppedPicks as Fn)();
  made.notify?.('second');
  expect(later).toHaveBeenCalledWith('second');
});

test('the Label control reads the store and the filters when used', () => {
  const { s, page, raw } = setup();
  wireSharedFilters(page);
  const [logo, focus] = made.picksArgs as [Fn, Fn];
  expect(logo('github:a/b')).toBe('logo:github:a/b');
  raw.dashboard.repos = { get: () => ({ logoUrl: 'later' }) };
  expect(logo('x')).toBe('later');
  focus('from');
  expect(vi.mocked(filtersMock.focusFilterBar)).toHaveBeenCalledWith('from');
  (at.options.refreshPicks as Fn)('hold');
  expect(made.picksApi.refresh).toHaveBeenCalledWith(
    made.sharedState,
    expect.any(Function),
    'hold',
    false,
  );
  s.pulls = false;
  (at.options.refreshPicks as Fn)('hold');
  expect(made.picksApi.refresh.mock.calls[1]?.[3]).toBe(true);
});

test('a pick is announced with the count the boards last set and the view then', () => {
  const { s, page, raw } = setup();
  wireSharedFilters(page);
  raw.boardState.visibleResultCount = 1;
  (at.options.announcePick as Fn)('forge');
  expect(made.picksApi.announce).toHaveBeenLastCalledWith(
    'forge',
    '1 pull request',
  );
  raw.boardState.visibleResultCount = 2;
  s.view = 'issues';
  (at.options.announcePick as Fn)('forge');
  expect(made.picksApi.announce).toHaveBeenLastCalledWith('forge', '2 issues');
});

test('a quick pill set from the toggles lands in the shared state and the page save reads it', () => {
  const { page } = setup();
  wireSharedFilters(page);
  (at.toggles.setPill as Fn)('ci', 'red');
  expect(wiringMock.setQuickPill).toHaveBeenCalledWith(
    made.sharedState,
    'ci',
    'red',
  );
  (at.toggles.save as Fn)();
  expect(stateMock.saveState).toHaveBeenCalledWith(made.sharedState);
  (at.controls.restore as Fn)();
  expect(filtersMock.restoreSharedControls).toHaveBeenCalledWith(
    made.sharedState,
  );
});
