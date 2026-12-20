import { beforeEach, expect, test, vi } from 'vitest';

// What the page wires onto the filter bar and the hold release: that the four
// pieces are made in the order the inline code made them, that what the page
// owns or makes later is read when used (so a value swapped after construction
// is the one seen), that what was read once stays the value captured then, and
// that the bar and the reveal the page gets back are the ones made. The
// feature factories are replaced by recorders, since what is pinned is the
// wiring. Moved out of Dashboard.svelte's startDashboard (#6994).

// biome-ignore lint/suspicious/noExplicitAny: recorders take whatever the page gives
type Fn = (...args: any[]) => any;
// biome-ignore lint/suspicious/noExplicitAny: a recorded page is read by name
type Rec = Record<string, any>;

const made = vi.hoisted(() => ({
  order: [] as string[],
  hold: null as Rec | null,
  bar: null as Rec | null,
  reveal: null as Rec | null,
  controls: null as Rec | null,
  barApi: { name: 'bar' },
  revealApi: vi.fn(),
  aborts: [] as string[],
  saved: [] as unknown[],
  released: [] as unknown[],
}));

vi.mock('#lib/features/filters/index.js', () => ({
  FILTER_CONTROLS: '.control-one, .control-two',
  wireFilterBar: (page: Rec) => {
    made.order.push('bar');
    page.signal.addEventListener('abort', () => made.aborts.push('bar'));
    made.bar = page;
    return made.barApi;
  },
  wireFilterControls: (page: Rec) => {
    made.order.push('controls');
    made.controls = page;
  },
}));

vi.mock('#lib/features/rows/index.js', () => ({
  wireHoldRelease: (page: Rec) => {
    made.order.push('hold');
    page.signal.addEventListener('abort', () => made.aborts.push('hold'));
    made.hold = page;
  },
  createRevealRow: (page: Rec) => {
    made.order.push('reveal');
    made.reveal = page;
    return made.revealApi;
  },
}));

vi.mock('#lib/filter-wiring.js', () => ({
  releaseHeldPick: (state: unknown, pick: unknown) => {
    made.released.push([state, pick]);
    return ['kept'];
  },
}));

vi.mock('#lib/filters.js', () => ({
  saveState: (state: unknown) => {
    made.saved.push(state);
  },
}));

const at = made as unknown as Record<
  'hold' | 'bar' | 'reveal' | 'controls',
  Rec
>;

const { wireFilterSurface } = await import('./wire-filter-surface');

type Calls = { name: string; args: unknown[] }[];

function setup(view = 'pulls') {
  const calls: Calls = [];
  const note =
    (name: string): Fn =>
    (...args) => {
      calls.push({ name, args });
    };
  const controller = new AbortController();
  const sharedState = { name: 'state' };
  const draftsButton = document.createElement('button');
  const page = {
    sharedState,
    toggles: { name: 'toggles' },
    picks: { name: 'picks' },
    applyPicks: note('applyPicks'),
    bar: { filtersAreDefault: note('default'), syncFilterBar: note('sync') },
    syncPills: note('syncPills'),
    reads: { draftsOn: () => false, draftsButton },
    dashboard: {
      settingsHideDependencyDashboard: false,
      settingsIgnoreTitles: false,
    },
    prRows: { reconcile: note('prReconcile') },
    issueRows: { reconcile: note('issueReconcile'), waiting: false },
    signal: controller.signal,
    boardState: { visibleResultCount: 1 },
    prBoard: { resetPage: note('prReset') },
    issueBoard: { resetPage: note('issueReset') },
    renderBoth: note('renderBoth'),
    view: () => view,
    pullsView: () => true,
    updateSharedFilterOptions: note('options'),
    setHeld: note('setHeld'),
    setChips: note('setChips'),
    drawEmpty: note('drawEmpty'),
  };
  const wired = wireFilterSurface(page as never);
  return { page, calls, wired, draftsButton, controller };
}

beforeEach(() => {
  made.order.length = 0;
  made.saved.length = 0;
  made.aborts.length = 0;
  made.released.length = 0;
  made.hold = made.bar = made.reveal = made.controls = null;
});

test('makes the hold release, the bar, the reveal and the controls in order', () => {
  setup();
  expect(made.order).toEqual(['hold', 'bar', 'reveal', 'controls']);
});

test('the abort listeners run the hold release first and the bar after', () => {
  const { controller } = setup();
  controller.abort();
  expect(made.aborts).toEqual(['hold', 'bar']);
});

test('returns the bar and the reveal that were made', () => {
  const { wired } = setup();
  expect(wired.filterBar).toBe(made.barApi);
  expect(wired.revealRow).toBe(made.revealApi);
});

test('the hold release reads the view once and the rows when used', () => {
  const { page, calls } = setup();
  expect(at.hold.view).toBe('pulls');
  expect(at.hold.signal).toBe(page.signal);
  page.view = () => 'issues';
  expect(at.hold.view).toBe('pulls');
  page.prRows.reconcile = () => {
    calls.push({ name: 'later pulls', args: [] });
  };
  page.issueRows.reconcile = () => {
    calls.push({ name: 'later issues', args: [] });
  };
  at.hold.reconcilePulls();
  at.hold.reconcileIssues();
  expect(calls.map((c) => c.name)).toEqual(['later pulls', 'later issues']);
  expect(at.hold.issuesWaiting()).toBe(false);
  page.issueRows.waiting = true;
  expect(at.hold.issuesWaiting()).toBe(true);
});

test('the hold release gets the issues view as it is when made', () => {
  setup('issues');
  expect(at.hold.view).toBe('issues');
});

test('the bar gets the state, the toggles and the picks the page made', () => {
  const { page } = setup();
  expect(at.bar.sharedState).toBe(page.sharedState);
  expect(at.bar.toggles).toBe(page.toggles);
  expect(at.bar.picks).toBe(page.picks);
  expect(at.bar.applyPicks).toBe(page.applyPicks);
  expect(at.bar.signal).toBe(page.signal);
});

test('the bar reads pullsView, the options and the boards when used', () => {
  const { page, calls } = setup();
  expect(at.bar.pulls()).toBe(true);
  page.pullsView = () => false;
  expect(at.bar.pulls()).toBe(false);
  page.updateSharedFilterOptions = (...args: unknown[]) => {
    calls.push({ name: 'later options', args });
  };
  at.bar.updateOptions(true);
  at.bar.updateOptions();
  expect(calls).toEqual([
    { name: 'later options', args: [true] },
    { name: 'later options', args: [undefined] },
  ]);
  calls.length = 0;
  page.renderBoth = () => {
    calls.push({ name: 'later render', args: [] });
  };
  at.bar.renderBoth();
  at.bar.resetPulls();
  at.bar.resetIssues();
  expect(calls.map((c) => c.name)).toEqual([
    'later render',
    'prReset',
    'issueReset',
  ]);
});

test('the chrome reads drafts and the count when used, the button once', () => {
  const { page, draftsButton } = setup();
  const chrome = at.bar.chrome;
  expect(chrome.drafts()).toBe(false);
  page.reads.draftsOn = () => true;
  expect(chrome.drafts()).toBe(true);
  expect(chrome.draftsButton).toBe(draftsButton);
  expect(chrome.visibleCount()).toBe(1);
  page.boardState.visibleResultCount = 7;
  expect(chrome.visibleCount()).toBe(7);
});

test("the chrome is handed the page's own writers and the bar's readers", () => {
  const { page } = setup();
  const chrome = at.bar.chrome;
  expect(chrome.filtersAreDefault).toBe(page.bar.filtersAreDefault);
  expect(chrome.syncBar).toBe(page.bar.syncFilterBar);
  expect(chrome.drawEmpty).toBe(page.drawEmpty);
  expect(chrome.setHeld).toBe(page.setHeld);
  expect(chrome.setChips).toBe(page.setChips);
});

test('releasing a held pick goes through the shared state', () => {
  const { page } = setup();
  const pick = { key: 'label' };
  expect(at.bar.chrome.releaseHeld(pick)).toEqual(['kept']);
  expect(made.released).toEqual([[page.sharedState, pick]]);
});

test('the reveal reads the view and the board when used', () => {
  const { page } = setup();
  expect(at.reveal.sharedState).toBe(page.sharedState);
  expect(at.reveal.controls).toBe('.control-one, .control-two');
  expect(at.reveal.syncPills).toBe(page.syncPills);
  expect(at.reveal.view()).toBe('pulls');
  page.view = () => 'issues';
  expect(at.reveal.view()).toBe('issues');
  expect(at.reveal.board()).toBe(page.prBoard);
});

test('the reveal redraws the options, both pages, the state and the lists', () => {
  const { page, calls } = setup();
  page.updateSharedFilterOptions = () => {
    calls.push({ name: 'options', args: [] });
  };
  page.renderBoth = () => {
    calls.push({ name: 'render', args: [] });
  };
  at.reveal.redraw();
  expect(calls.map((c) => c.name)).toEqual([
    'options',
    'prReset',
    'issueReset',
    'render',
  ]);
  expect(made.saved).toEqual([page.sharedState]);
});

test('the controls read pullsView, Settings and the options when used', () => {
  const { page, calls } = setup();
  expect(at.controls.sharedState).toBe(page.sharedState);
  expect(at.controls.syncPills).toBe(page.syncPills);
  expect(at.controls.renderBoth).toBe(page.renderBoth);
  expect(at.controls.pulls()).toBe(true);
  page.pullsView = () => false;
  expect(at.controls.pulls()).toBe(false);
  expect(at.controls.settings()).toEqual({
    hideDependencyDashboard: false,
    ignoreTitles: false,
  });
  page.dashboard.settingsHideDependencyDashboard = true;
  page.dashboard.settingsIgnoreTitles = true;
  expect(at.controls.settings()).toEqual({
    hideDependencyDashboard: true,
    ignoreTitles: true,
  });
  page.updateSharedFilterOptions = (...args: unknown[]) => {
    calls.push({ name: 'later options', args });
  };
  at.controls.updateOptions();
  expect(calls).toEqual([{ name: 'later options', args: [] }]);
});

test('the controls reset both lists and save the state', () => {
  const { page, calls } = setup();
  at.controls.resetPages();
  expect(calls.map((c) => c.name)).toEqual(['prReset', 'issueReset']);
  at.controls.save();
  expect(made.saved).toEqual([page.sharedState]);
});
