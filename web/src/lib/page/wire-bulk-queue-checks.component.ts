import { beforeEach, expect, test, vi } from 'vitest';

// What the page wires for the header's bulk actions, the actions queued for a
// rate limit's reset and the row checks: that the factories are made in the
// order the inline code made them, that what the page makes later or changes
// is read when used, that what it had made already is the value captured when
// this is called, and that what the page destructured comes back as the
// objects the factories made. The feature factories are replaced by recorders;
// the row folds' page is the real one. This wiring registers no abort listener
// or timer of its own: those live inside the factories, so their order is the
// order pinned here. Moved out of Dashboard.svelte's startDashboard (#6994).

// biome-ignore lint/suspicious/noExplicitAny: recorders take whatever the page gives
type Fn = (...args: any[]) => any;
// biome-ignore lint/suspicious/noExplicitAny: a recorded page is read by name
type Rec = Record<string, any>;

const made = vi.hoisted(() => ({
  order: [] as string[],
  bulk: null as Rec | null,
  queued: null as Rec | null,
  folds: null as Rec | null,
  checks: null as Rec | null,
  bulkApi: { name: 'bulk' } as Rec,
  queuedApi: {} as Rec,
  foldsApi: { name: 'folds' } as Rec,
  checksApi: { open: vi.fn(), follow: vi.fn() } as Rec,
  buttons: [] as unknown[],
}));

vi.mock('#lib/features/bulk-actions/index.js', () => ({
  createPageKeep: (page: Rec) => ({ pageKeep: page }),
  wireBulkActions: (page: Rec) => {
    made.order.push('bulk');
    made.bulk = page;
    return made.bulkApi;
  },
  probeRerunnable: 'probe',
}));

vi.mock('#lib/features/pipeline/index.js', async () => ({
  rowFoldsPage: (await vi.importActual<Rec>('#lib/features/pipeline/index.js'))
    .rowFoldsPage,
  createRowFolds: (page: Rec) => {
    made.order.push('folds');
    made.folds = page;
    return made.foldsApi;
  },
  createPullChecks: (page: Rec) => {
    made.order.push('checks');
    made.checks = page;
    return made.checksApi;
  },
}));

vi.mock('#lib/features/actions/index.js', () => ({
  readOnlyBecauseRateLimited: 'rate-limited',
}));
vi.mock('#lib/features/filters/index.js', () => ({
  focusFilterBar: () => made.order.push('focusFilterBar'),
}));
vi.mock('#lib/data/pull-key.js', () => ({
  prKey: (item: { n: number }) => `key-${item.n}`,
}));
vi.mock('#lib/ui/dom.js', () => ({
  buttonEl: (cls: string) => `button-${cls}`,
}));
vi.mock('#lib/page/wire-queued-actions.js', () => ({
  wireQueuedActions: (page: Rec) => {
    made.order.push('queued');
    made.queued = page;
    return made.queuedApi;
  },
}));

const { wireBulkQueueChecks } = await import('./wire-bulk-queue-checks');

type Calls = { name: string; args: unknown[] }[];

const gone = { now: false };

function setup() {
  const calls: Calls = [];
  const note =
    (name: string, result?: unknown): Fn =>
    (...args) => {
      calls.push({ name, args });
      return result;
    };
  made.queuedApi = {
    queuedCancel: { name: 'cancel' },
    queueOffer: { name: 'offer' },
    queueForResets: note('queueForResets', 'queued-rows'),
    queueActionCell: { name: 'cell' },
    queuedWaitChip: { name: 'chip' },
    queuedCancelButton: { name: 'button' },
    syncQueuedActions: { name: 'sync' },
  };
  const page = {
    feedback: {
      notify: vi.fn(note('notify')),
      announce: note('announce'),
      quietly: note('quietly', 'quiet'),
    },
    locks: {
      proactiveActionLockReason: note('proactive', { reason: 'locked' }),
      lockedActionButton: note('lockedButton', 'locked-button'),
    },
    reads: { refreshNow: note('refreshNow') },
    feed: { refreshQuietly: note('refreshQuietly') },
    reruns: {
      state: { 'key-1': { phase: 'requesting' } } as Rec,
      queued: note('rerunQueued', true),
      send: note('rerunSend', 'sent'),
    },
    footerButtons: { queue: note('footerQueue', 'queue-button') },
    ciModel: (...args: unknown[]) => {
      calls.push({ name: 'ciModel', args });
      return { model: 'pill', status: 'passing' };
    },
    stateClaim: () => ({ actionsOpen: true }),
    showError: note('showError'),
    destroyed: () => gone.now,
    keepPlace: (draw: () => void) => {
      calls.push({ name: 'keepPlace', args: [draw] });
      draw();
    },
    keepFocusAcross: note('keepFocusAcross'),
    holds: {
      freezes: () => false,
      pointer: { restsOnList: () => false },
    },
    issueShown: { items: ['issue'] },
    dashboard: { forges: ['forges'], pulls: ['pull'] } as Rec,
    renderPRBoard: note('render'),
    redrawAccepted: note('redrawAccepted'),
    rebaseRequested: note('rebaseRequested', true),
    updateBranchState: { name: 'update' },
    dependabotActionState: { name: 'dependabot' },
    renovateRebaseState: { name: 'renovate' },
    updateRequested: note('updateRequested', true),
    updateBranchHidden: note('updateBranchHidden', true),
    doDependabotAction: note('doDependabot', true),
    doRenovateRebase: note('doRenovate', true),
    doUpdateBranch: note('doUpdate', true),
    bulkButtons: () => ({ name: 'buttons' }) as Rec | undefined,
    bulkDialogs: () => ({ say: note('say') }) as Rec | undefined,
    pipeline: {
      dialog: { name: 'dialog' } as Rec,
      ready: vi.fn((open: Fn, ...args: unknown[]) => {
        open(...args);
        return Promise.resolve();
      }),
    },
    view: () => 'pulls',
    livePaused: () => false,
    prBoard: () => ({ find: note('find', { n: 1 }) }) as Rec,
    issueBoard: () => ({ setItems: note('setItems') }) as Rec,
  };
  const wired = wireBulkQueueChecks(page as never);
  return { page, calls, wired };
}

beforeEach(() => {
  gone.now = false;
  made.order.length = 0;
  made.bulk = made.queued = made.folds = made.checks = null;
});

const bulk = () => made.bulk as Rec;
const queued = () => made.queued as Rec;
const folds = () => made.folds as Rec;
const checks = () => made.checks as Rec;

test('makes the bulk actions, the queue, the row folds and the checks in order', () => {
  setup();
  expect(made.order).toEqual(['bulk', 'queued', 'folds', 'checks']);
});

test('returns the objects the factories made', () => {
  const { wired } = setup();
  expect(wired.bulkActions).toBe(made.bulkApi);
  expect(wired.rowFolds).toBe(made.foldsApi);
  expect(wired.pullChecks.follow).toBe(made.checksApi.follow);
  expect(wired.queuedCancel).toBe(made.queuedApi.queuedCancel);
  expect(wired.queueOffer).toBe(made.queuedApi.queueOffer);
  expect(wired.queueActionCell).toBe(made.queuedApi.queueActionCell);
  expect(wired.queuedWaitChip).toBe(made.queuedApi.queuedWaitChip);
  expect(wired.queuedCancelButton).toBe(made.queuedApi.queuedCancelButton);
  expect(wired.syncQueuedActions).toBe(made.queuedApi.syncQueuedActions);
  expect(new Set(Object.keys(wired))).toEqual(
    new Set([
      'bulkActions',
      'pullChecks',
      'queueActionCell',
      'queueOffer',
      'queuedCancel',
      'queuedCancelButton',
      'queuedWaitChip',
      'rowFolds',
      'syncQueuedActions',
    ]),
  );
});

test('the pull checks get the folds the row folds made', () => {
  setup();
  expect(checks().folds).toBe(made.foldsApi);
  expect(checks().hiddenByRateLimit).toBe('rate-limited');
});

test('the bulk buttons, dialogs and say are read when used', () => {
  const { page, calls } = setup();
  expect(bulk().buttons()).toEqual({ name: 'buttons' });
  bulk().say('k', 'line');
  expect(calls.at(-1)).toEqual({ name: 'say', args: ['k', 'line'] });
  const later = { name: 'later' };
  const laterSay = vi.fn();
  page.bulkButtons = () => later;
  page.bulkDialogs = () => ({ say: laterSay });
  expect(bulk().buttons()).toBe(later);
  expect(bulk().dialogs().say).toBe(laterSay);
  bulk().say('k2', 'line2');
  expect(laterSay).toHaveBeenCalledWith('k2', 'line2');
  page.bulkDialogs = () => undefined;
  expect(() => bulk().say('k3', 'line3')).not.toThrow();
});

test('the forges, the pulls and the rerun state are read live', () => {
  const { page } = setup();
  expect(bulk().forges()).toEqual(['forges']);
  expect(checks().pulls()).toEqual(['pull']);
  page.dashboard.forges = ['later forges'];
  page.dashboard.pulls = ['later pull'];
  expect(bulk().forges()).toEqual(['later forges']);
  expect(checks().pulls()).toEqual(['later pull']);
  const first = page.reruns.state;
  expect(bulk().locks.rerun()).toBe(first);
  expect(bulk().rerun.requesting({ n: 1 })).toBe(true);
  page.reruns.state = {};
  expect(bulk().locks.rerun()).toBe(page.reruns.state);
  expect(bulk().rerun.requesting({ n: 1 })).toBe(false);
  // The checks hold the state object they were made with.
  expect(checks().rerunState).toBe(first);
});

test('the paused flag, the view and the dialog are read when used', () => {
  const { page } = setup();
  expect(checks().paused()).toBe(false);
  expect(folds().held()).toBe(false);
  page.livePaused = () => true;
  expect(checks().paused()).toBe(true);
  expect(folds().held()).toBe(true);
  page.livePaused = () => false;
  page.view = () => 'bots';
  expect(folds().held()).toBe(true);
  page.view = () => 'issues';
  expect(folds().held()).toBe(false);
  expect(checks().dialog()).toEqual({ name: 'dialog' });
  const later = { name: 'later dialog' };
  page.pipeline.dialog = later;
  expect(checks().dialog()).toBe(later);
});

test('the boards are read when used', () => {
  const { page, calls } = setup();
  expect(folds().find('k')).toEqual({ n: 1 });
  calls.length = 0;
  const found: unknown[] = [];
  const set: unknown[][] = [];
  page.prBoard = () => ({ find: (key: string) => found.push(key) });
  page.issueBoard = () => ({
    setItems: (...args: unknown[]) => set.push(args),
  });
  folds().find('k2');
  expect(found).toEqual(['k2']);
  page.view = () => 'issues';
  folds().draw();
  expect(set).toEqual([[['issue'], true]]);
  page.issueShown.items = ['later'];
  folds().draw();
  expect(set.at(-1)).toEqual([['later'], true]);
});

test('the draws go through the place and focus keepers', () => {
  const { page, calls } = setup();
  calls.length = 0;
  folds().draw();
  expect(calls.map((c) => c.name)).toEqual(['keepFocusAcross']);
  expect(calls[0]?.args[0]).toBe(page.renderPRBoard);
  calls.length = 0;
  page.view = () => 'issues';
  folds().draw();
  expect(calls.map((c) => c.name)).toEqual(['keepPlace', 'setItems']);
});

test('the bulk redraw keeps focus and the finished draw is plain', () => {
  const { calls } = setup();
  calls.length = 0;
  bulk().redraw();
  bulk().finished();
  checks().draw();
  expect(calls.map((c) => c.name)).toEqual([
    'keepFocusAcross',
    'render',
    'render',
  ]);
});

test('the queue asks the offer made after it, when a run asks', () => {
  const { calls } = setup();
  calls.length = 0;
  expect(bulk().queue(['row'])).toBe('queued-rows');
  expect(calls).toEqual([{ name: 'queueForResets', args: [['row']] }]);
});

test('the lock maps and the row actions are the page values', () => {
  const { page, calls } = setup();
  expect(bulk().locks.update()).toBe(page.updateBranchState);
  expect(bulk().locks.renovate()).toBe(page.renovateRebaseState);
  expect(bulk().locks.dependabot()).toBe(page.dependabotActionState);
  expect(bulk().rebase.requested).toBe(page.rebaseRequested);
  expect(bulk().update.updating).toBe(page.updateRequested);
  expect(bulk().update.controlsHidden).toBe(page.updateBranchHidden);
  expect(bulk().rerun.probe).toBe('probe');
  expect(bulk().key({ n: 4 })).toBe('key-4');
  expect(bulk().notify).toBe(page.feedback.notify);
  calls.length = 0;
  bulk().rebase.askDependabot('i');
  bulk().rebase.askRenovate('i');
  bulk().update.ask('i');
  expect(calls).toEqual([
    { name: 'doDependabot', args: ['i', 'rebase', 'button-row-action'] },
    { name: 'doRenovate', args: ['i'] },
    { name: 'doUpdate', args: ['i', 'button-row-action', { refresh: false }] },
  ]);
});

test('a rerun, a quiet run and a refresh go to what the page passed', () => {
  const { calls } = setup();
  calls.length = 0;
  expect(bulk().quietly('send')).toBe('quiet');
  bulk().update.refresh();
  expect(bulk().rerun.queued('i')).toBe(true);
  expect(bulk().rerun.ask('i')).toBe('sent');
  expect(bulk().rerun.lockReason('forge')).toBe('locked');
  expect(bulk().rerun.lockReason('forge', 'item')).toBe('locked');
  bulk().focusElsewhere();
  expect(calls.map((c) => c.name)).toEqual([
    'quietly',
    'refreshQuietly',
    'rerunQueued',
    'rerunSend',
    'proactive',
    'proactive',
  ]);
  expect(calls[1]?.args).toEqual([undefined, false]);
  expect(calls[3]?.args).toEqual(['i', false]);
  expect(calls[4]?.args).toEqual([{ forge: 'forge' }]);
  expect(calls[5]?.args).toEqual(['item']);
  expect(made.order.at(-1)).toBe('focusFilterBar');
});

test('the queue wiring gets the page values, and reads the claim and reads', () => {
  const { page, calls } = setup();
  expect(queued().feedback).toBe(page.feedback);
  expect(queued().redraw).toBe(page.redrawAccepted);
  expect(queued().actionsOpen('i')).toBe(true);
  queued().showError('text');
  queued().refresh(true);
  queued().refresh(false);
  expect(queued().button('offer')).toBe('queue-button');
  expect(queued().lock('i')).toEqual({ reason: 'locked' });
  expect(calls.map((c) => c.name)).toEqual([
    'showError',
    'refreshNow',
    'refreshNow',
    'footerQueue',
    'proactive',
  ]);
  expect(
    calls.filter((c) => c.name === 'refreshNow').map((c) => c.args),
  ).toEqual([[true], [false]]);
});

test('the checks use the rerun state, the pill and the locked button', () => {
  const { page, calls } = setup();
  expect(checks().rerunState).toBe(page.reruns.state);
  expect(checks().rerunQueued).toBe(page.reruns.queued);
  expect(checks().sendRerun).toBe(page.reruns.send);
  expect(checks().pillFor('i', 'fold')).toBe('pill');
  expect(checks().proactiveLock('i')).toEqual({ reason: 'locked' });
  expect(checks().lockedButton('label', 'lock')).toBe('locked-button');
  expect(calls.find((c) => c.name === 'lockedButton')?.args).toEqual([
    'label',
    'lock',
    undefined,
    '',
  ]);
});

test('what the page had made is the value captured when this is called', () => {
  const { page } = setup();
  const notify = page.feedback.notify;
  const state = page.reruns.state;
  const fixes = page.doUpdateBranch;
  page.feedback = { notify: () => 'later' } as never;
  page.reruns = { state: {}, queued: () => false, send: () => 'x' } as never;
  page.ciModel = (() => ({ model: 'later' })) as never;
  page.footerButtons = { queue: () => 'later' } as never;
  page.stateClaim = (() => ({ actionsOpen: false })) as never;
  page.holds = { freezes: () => true, pointer: { restsOnList: () => true } };
  page.doUpdateBranch = (() => 'later') as never;
  expect(bulk().notify).toBe(notify);
  expect(bulk().locks.rerun()).toBe(state);
  expect(checks().pillFor('i', null)).toBe('pill');
  expect(queued().button('o')).toBe('queue-button');
  expect(queued().actionsOpen('i')).toBe(true);
  expect(folds().held()).toBe(false);
  expect(bulk().update.ask('i')).toBe(true);
  expect(fixes).not.toBe(page.doUpdateBranch);
});

test('a draw waits while the page is gone, frozen or being pointed at', () => {
  const { page } = setup();
  expect(folds().held()).toBe(false);
  page.holds.freezes = () => true;
  expect(folds().held()).toBe(true);
  page.holds.freezes = () => false;
  page.holds.pointer.restsOnList = () => true;
  expect(folds().held()).toBe(true);
  page.holds.pointer.restsOnList = () => false;
  expect(folds().held()).toBe(false);
});

test('a draw waits once the page is gone', () => {
  setup();
  expect(folds().held()).toBe(false);
  gone.now = true;
  expect(folds().held()).toBe(true);
});

test('the pill is asked for with the fold it was given', () => {
  const { calls } = setup();
  checks().pillFor('item', 'fold');
  expect(calls.at(-1)).toEqual({ name: 'ciModel', args: ['item', 'fold'] });
});

test("opening a row's checks waits for the dialog", () => {
  const { page, wired } = setup();
  const item = { number: 7 } as Parameters<typeof wired.pullChecks.open>[0];

  wired.pullChecks.open(item);

  expect(page.pipeline.ready).toHaveBeenCalledWith(made.checksApi.open, item);
  expect(made.checksApi.open).toHaveBeenCalledWith(item);
});

test('a dialog that fails to load says so', async () => {
  const { page, wired } = setup();
  page.pipeline.ready.mockImplementationOnce(() =>
    Promise.reject(new Error('load failed')),
  );
  const item = { number: 7 } as Parameters<typeof wired.pullChecks.open>[0];

  await expect(wired.pullChecks.open(item)).rejects.toThrow('load failed');

  expect(page.feedback.notify).toHaveBeenCalledOnce();
});
