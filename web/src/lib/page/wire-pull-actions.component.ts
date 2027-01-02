import { beforeEach, expect, test, vi } from 'vitest';

// What the page wires for the actions on a pull request row: that Merge and
// Close, the status fix, the armed chip watch and the fix actions are made in
// the order the inline code made them, that what the page makes later is read
// when used, that what it had made already is the value captured when this
// is called, and that the row watch registers its abort listeners where the
// inline code did. The feature factories are replaced by recorders; the row
// watch is the real one, since its registration is what is pinned. Moved out of
// Dashboard.svelte's startDashboard (#6994).

// biome-ignore lint/suspicious/noExplicitAny: recorders take whatever the page gives
type Fn = (...args: any[]) => any;
// biome-ignore lint/suspicious/noExplicitAny: a recorded page is read by name
type Rec = Record<string, any>;

const made = vi.hoisted(() => ({
  order: [] as string[],
  merge: null as Rec | null,
  fix: null as Rec | null,
  status: null as Rec | null,
  mergeApi: {} as Rec,
  fixApi: {} as Rec,
  statusApi: { name: 'status' },
  deleted: [] as unknown[],
  phone: 'phone',
  same: null as Rec | null,
}));

vi.mock('#lib/page/wire-merge-same.js', () => ({
  wireMergeSame: (page: Rec) => {
    made.same = page;
  },
}));

vi.mock('#lib/features/actions/index.js', () => ({
  wireMergeClose: (page: Rec) => {
    made.order.push('merge');
    page.signal.addEventListener('abort', () => {});
    made.merge = page;
    return made.mergeApi;
  },
  createStatusFix: (page: Rec) => {
    made.order.push('status');
    made.status = page;
    return made.statusApi;
  },
  wireFixActions: (page: Rec) => {
    made.order.push('fix');
    page.signal.addEventListener('abort', () => {});
    made.fix = page;
    return made.fixApi;
  },
}));

vi.mock('#lib/features/details/index.js', () => ({
  CLOSED_STATUS: 'closed-status',
}));

vi.mock('#lib/features/rows/index.js', () => ({
  earlierWhyId: 'earlier',
  focusWaitChip: 'focus',
  holderNote: 'holder',
  snapshotWaitsOnCi: 'waits-on-ci',
  unconfirmedConflict: 'unconfirmed',
  oneLineList: () => 'one-line',
}));

vi.mock('#lib/data/details-cache.js', () => ({
  detailsCache: {
    delete: (key: unknown) => {
      made.deleted.push(key);
    },
  },
  detailsKey: (parts: unknown) => ({ key: parts }),
}));

vi.mock('#lib/page/list-announcer.js', () => ({
  keepCancelFocus: 'keep-cancel',
}));
vi.mock('#lib/ui/dom.js', () => ({ onPhone: () => made.phone }));

const { wirePullActions } = await import('./wire-pull-actions');

type Calls = { name: string; args: unknown[] }[];

function setup(rows = true) {
  const calls: Calls = [];
  const note =
    (name: string, result?: unknown): Fn =>
    (...args) => {
      calls.push({ name, args });
      return result;
    };
  const controller = new AbortController();
  const rowsEl = document.createElement('div');
  rowsEl.id = 'pr-rows';
  rowsEl.style.width = '100px';
  if (rows) document.body.append(rowsEl);
  made.mergeApi = {
    recreateState: { name: 'recreate' },
    armConfirm: note('armConfirm'),
    confirmArm: { name: 'confirmArm' },
    dropWithItsRow: note('dropWithItsRow'),
  };
  made.fixApi = {
    updateRequested: note('updateRequested', true),
    dependabotOffer: note('dependabotOffer', 'offer'),
    dependabotActionButton: note('dependabotButton', 'button'),
    updateBranchActionCell: note('updateCell', 'cell-u'),
    renovateRebaseActionCell: note('renovateCell', 'cell-r'),
  };
  const page = {
    locks: {
      proactiveActionLockReason: note('proactive', 'locked'),
      retryLockedAction: note('retry'),
    },
    feedback: { announce: note('announce') },
    mergeState: { name: 'mergeState' },
    signal: controller.signal,
    ids: {
      active: () => 'active-',
      current: () => 'now-',
      waitChipTipId: 'tip',
      statusAreaId: note('statusAreaId', 'area'),
    },
    renderActionRefusal: { name: 'refusal' },
    failAction: { name: 'fail' },
    boardDialog: {
      closeOf: note('closeOf'),
      key: () => 'dialog-key',
      showClosed: note('showClosed'),
    },
    reads: {
      refreshBoard: note('refreshBoard'),
      withDrafts: (url: string) => `${url}?drafts`,
      apply: note('apply'),
      refreshSnapshot: note('refreshSnapshot'),
    },
    feed: { name: 'feed' },
    footerButtons: {
      close: note('footerClose', 'close-button'),
      dependabot: note('footerDependabot', 'dependabot-button'),
    },
    waits: {
      rowWaitOf: note('rowWait', 'row-wait'),
      mergeWaitOf: note('mergeWait', 'merge-wait'),
      stoppedBlockedReason: note('stopped'),
      ciWaitIsStale: note('stale', true),
      armedSaysCiWait: note('armedSays', false),
    },
    ciModel: note('ciModel', { status: 'passing' }),
    armedChipOf: note('armedChip', { label: 'armed' }),
    conflictReasonId: note('conflictReasonId'),
    conflictReasonOf: note('conflictReasonOf'),
    heldForReset: note('heldForReset'),
    isSettled: note('isSettled', true),
    keepFocusAcross: note('keepFocusAcross'),
    boardState: { oneLineKnown: false as unknown },
    prBoard: () => ({ find: note('find', { number: 1 }) }),
    prRows: () => ({ dropClosed: note('dropClosed') }),
    prShown: () => ({ items: ['shown'] }),
    autoMergeChoice: () => ({ accept: note('accept', 'accepted') }),
    bulkActions: () => ({ markSent: note('markSent'), draw: note('draw') }),
    placeAllNotes: note('placeAllNotes'),
    renderPRBoard: note('render'),
    redrawKeepingFocus: note('redraw'),
  };
  const listen = controller.signal.addEventListener.bind(controller.signal);
  controller.signal.addEventListener = ((
    ...args: Parameters<typeof listen>
  ) => {
    made.order.push('listen');
    listen(...args);
  }) as typeof listen;
  const wired = wirePullActions(page as never);
  return { page, calls, wired, controller, rowsEl };
}

beforeEach(() => {
  made.order.length = 0;
  made.deleted.length = 0;
  made.phone = 'phone';
  made.merge = made.fix = made.status = null;
  document.body.replaceChildren();
});

const merge = () => made.merge as Rec;
const fix = () => made.fix as Rec;
const status = () => made.status as Rec;

test('registers the abort listeners in the order the inline code did', () => {
  setup();
  // Merge and Close, the row watch's two, then the fix actions.
  expect(made.order).toEqual([
    'merge',
    'listen',
    'status',
    'listen',
    'listen',
    'fix',
    'listen',
  ]);
});

test('aborting stops the row watch', async () => {
  const { controller, page, rowsEl, calls } = setup();
  await vi.waitFor(() =>
    expect(calls.some((c) => c.name === 'placeAllNotes')).toBe(true),
  );
  controller.abort();
  calls.length = 0;
  made.phone = 'tablet';
  rowsEl.style.width = '300px';
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(calls.some((c) => c.name === 'placeAllNotes')).toBe(false);
  expect(page.boardState.oneLineKnown).toBe('one-line');
});

test('without the rows the watch and the row drop are skipped', () => {
  const { calls } = setup(false);
  expect(calls.some((c) => c.name === 'dropWithItsRow')).toBe(false);
  expect(made.order).toEqual(['merge', 'listen', 'status', 'fix', 'listen']);
});

test('drops with its row on the rows the watch is on', () => {
  const { calls, rowsEl } = setup();
  const drop = calls.find((c) => c.name === 'dropWithItsRow');
  expect(drop?.args).toEqual([rowsEl]);
});

test('returns what Merge and the fix actions made, and the status fix', () => {
  const { wired } = setup();
  expect(wired.recreateState).toBe(made.mergeApi.recreateState);
  expect(wired.updateRequested).toBe(made.fixApi.updateRequested);
  expect(wired.statusFix).toBe(made.statusApi);
});

test('Merge and Close get what the page had made, as it was', () => {
  const { page } = setup();
  expect(merge().locks).toBe(page.locks);
  expect(merge().feedback).toBe(page.feedback);
  expect(merge().mergeState).toBe(page.mergeState);
  expect(merge().signal).toBe(page.signal);
  expect(merge().mergeRun.failAction).toBe(page.failAction);
  expect(merge().mergeRun.refusal).toBe(page.renderActionRefusal);
  expect(merge().autoMergeRequests.refusal).toBe(page.renderActionRefusal);
  expect(merge().closeRun.refusal).toBe(page.renderActionRefusal);
  expect(merge().mergeRun.applySnapshot).toBe(page.reads.apply);
  expect(merge().autoMergeRequests.refreshSnapshot).toBe(
    page.reads.refreshSnapshot,
  );
  expect(merge().mergeOffer.waitChipTipId).toBe('tip');
  expect(merge().mergeOffer.statusAreaId).toBe(page.ids.statusAreaId);
  expect(merge().mergeOffer.stoppedReason).toBe(
    page.waits.stoppedBlockedReason,
  );
  expect(merge().mergeOffer.mergeWait).toBe(page.waits.mergeWaitOf);
  expect(merge().mergeOffer.waitsOnCi).toBe('waits-on-ci');
  expect(merge().mergeOffer.unconfirmedConflict).toBe('unconfirmed');
  expect(merge().mergeOffer.earlierWhyId).toBe('earlier');
  expect(merge().autoMergeRequests.keepCancelFocus).toBe('keep-cancel');
  expect(merge().autoMergeOffers.holderNote).toBe('holder');
  expect(merge().closeRun.closedStatus).toBe('closed-status');
});

test('what the page had made is the value captured when this is called', () => {
  const { page, calls } = setup();
  const was = page.waits.stoppedBlockedReason;
  page.waits.stoppedBlockedReason = () => 'later';
  expect(merge().mergeOffer.stoppedReason).toBe(was);
  page.ciModel = () => ({ status: 'failing' });
  expect(merge().mergeOffer.ciStatus({})).toBe('passing');
  page.armedChipOf = () => ({ label: 'later' });
  expect(merge().mergeOffer.armedLabel({})).toBe('armed');
  page.isSettled = () => false;
  expect(merge().autoMergeOffers.isSettled({})).toBe(true);
  expect(status().isSettled({})).toBe(true);
  page.footerButtons = { close: () => 'x', dependabot: () => 'y' } as never;
  expect(merge().closeOffer.button('o')).toBe('close-button');
  expect(fix().footerButton('o')).toBe('dependabot-button');
  page.conflictReasonId = (() => 'x') as never;
  expect(merge().mergeOffer.conflictReasonId).not.toBe(page.conflictReasonId);
  expect(calls.length).toBeGreaterThan(0);
});

test('the scopes and the dialog are read when used', () => {
  const { page } = setup();
  expect(merge().activeScope()).toBe('active-');
  expect(merge().mergeOffer.scope()).toBe('now-');
  expect(merge().closeOffer.scope()).toBe('now-');
  expect(status().scope()).toBe('now-');
  expect(fix().scope()).toBe('now-');
  expect(fix().inDialog()).toBe(true);
  page.ids.current = () => '';
  expect(fix().inDialog()).toBe(false);
  expect(merge().closeRun.inDialog('dialog-key')).toBe(true);
  page.boardDialog.key = () => 'other';
  expect(merge().closeRun.inDialog('dialog-key')).toBe(false);
});

test('the board, the rows and the redraws are read when used', () => {
  const { page, calls } = setup();
  calls.length = 0;
  merge().findShown('k');
  merge().render();
  merge().mergeRun.redraw();
  fix().render();
  merge().autoMergeRequests.redraw();
  expect(calls.map((c) => c.name)).toEqual([
    'find',
    'render',
    'render',
    'render',
    'redraw',
  ]);
  calls.length = 0;
  const found: unknown[] = [];
  page.prBoard = () => ({ find: (key: string) => found.push(key) }) as never;
  page.renderPRBoard = () => {
    calls.push({ name: 'later render', args: [] });
  };
  page.redrawKeepingFocus = () => {
    calls.push({ name: 'later redraw', args: [] });
  };
  page.prRows = () => ({ dropClosed: note2(calls, 'later drop') }) as never;
  merge().findShown('k2');
  merge().render();
  merge().mergeRun.redraw();
  fix().render();
  merge().autoMergeRequests.redraw();
  merge().mergeRun.drop('a');
  merge().closeRun.drop('b');
  expect(found).toEqual(['k2']);
  expect(calls.map((c) => c.name)).toEqual([
    'later render',
    'later render',
    'later render',
    'later redraw',
    'later drop',
    'later drop',
  ]);
});

function note2(calls: Calls, name: string): Fn {
  return (...args) => {
    calls.push({ name, args });
  };
}

test('the choice, the bulk buttons and the shown list are read when used', () => {
  const { page, calls } = setup();
  expect(merge().autoMergeRequests.accept('i', true, 'a')).toBe('accepted');
  fix().bulk.markSent('update', 'k');
  fix().bulk.draw();
  expect(fix().shown()).toEqual(['shown']);
  calls.length = 0;
  page.autoMergeChoice = () =>
    ({ accept: note2(calls, 'later accept') }) as never;
  page.bulkActions = () =>
    ({
      markSent: note2(calls, 'later sent'),
      draw: note2(calls, 'later draw'),
    }) as never;
  page.prShown = () => ({ items: ['later'] });
  merge().autoMergeRequests.accept('i', false, 'b');
  fix().bulk.markSent('rerun', 'k2');
  fix().bulk.draw();
  expect(fix().shown()).toEqual(['later']);
  expect(calls).toEqual([
    { name: 'later accept', args: ['i', false, 'b'] },
    { name: 'later sent', args: ['rerun', 'k2'] },
    { name: 'later draw', args: [] },
  ]);
});

test('Merge reads the fix actions it asks for after they are made', () => {
  setup();
  expect(merge().mergeOffer.updateRequested({})).toBe(true);
  made.fixApi.updateRequested = () => false;
  // The fix actions' own value, as it was returned: not read again.
  expect(merge().mergeOffer.updateRequested({})).toBe(false);
});

test('the status fix reads the fix actions it uses', () => {
  setup();
  expect(status().dependabotOffer('i')).toBe('offer');
  expect(status().dependabotButton('i')).toBe('button');
  expect(fix().armConfirm).toBeTypeOf('function');
  expect(status().updateBranchCell('i')).toBe('cell-u');
  expect(status().renovateRebaseCell('i')).toBe('cell-r');
});

test('the fix actions get Merge and Close what they share', () => {
  const { page, calls } = setup();
  calls.length = 0;
  expect(fix().recreateState).toBe(made.mergeApi.recreateState);
  expect(fix().confirmArm()).toBe(made.mergeApi.confirmArm);
  fix().armConfirm('merge', 'item');
  expect(calls.at(-1)).toEqual({ name: 'armConfirm', args: ['merge', 'item'] });
  expect(fix().locks).toBe(page.locks);
  expect(fix().feedback).toBe(page.feedback);
  expect(fix().refusal).toBe(page.renderActionRefusal);
  expect(fix().reads).toBe(page.reads);
  expect(fix().feed).toBe(page.feed);
  expect(fix().signal).toBe(page.signal);
  expect(fix().doc).toBe(document);
  expect(fix().focusWaitChip).toBe('focus');
  expect(fix().earlierWhyId).toBe('earlier');
  expect(fix().conflictReason).toBe(page.conflictReasonOf);
  expect(fix().heldForReset).toBe(page.heldForReset);
  fix().statusAreaId('i');
  fix().keepFocusAcross('draw');
  expect(calls.map((c) => c.name)).toEqual([
    'armConfirm',
    'statusAreaId',
    'keepFocusAcross',
  ]);
});

test('forgetting a closed pull request drops its cached details', () => {
  setup();
  merge().closeRun.forget({
    forge: 'f',
    repo: 'r',
    number: 3,
  });
  expect(made.deleted).toEqual([
    { key: { forge: 'f', repo: 'r', subject: 'pull-request', number: 3 } },
  ]);
});

test('a resize writes the one line layout and redraws the notes', async () => {
  const { page, calls, rowsEl } = setup();
  await vi.waitFor(() =>
    expect(calls.some((c) => c.name === 'placeAllNotes')).toBe(true),
  );
  expect(page.boardState.oneLineKnown).toBe('one-line');
  calls.length = 0;
  const later = vi.fn();
  page.placeAllNotes = later;
  made.phone = 'tablet';
  rowsEl.style.width = '300px';
  await vi.waitFor(() => expect(later).toHaveBeenCalled());
});

test("a same-title group merges with the row's own offer and the shown head", () => {
  const { rowsEl } = setup();
  const same = made.same as Rec;
  expect(same.root).toBe(rowsEl);
  made.mergeApi.mergeOffer = () => 'the offer';
  made.mergeApi.mergeActionCell = (item: Rec) => item.settled ?? null;
  const sent: unknown[] = [];
  made.mergeApi.mergeShown = (...args: unknown[]) => sent.push(args);
  expect(same.offer({ allowedActions: [{ action: 'merge' }] })).toBe(
    'the offer',
  );
  // A row found already merged draws a badge in place of Merge.
  expect(same.offer({ settled: 'a badge' })).toBeNull();
  same.merge('item', 'sha');
  expect(sent).toEqual([['item', null, { head: 'sha' }]]);
});
