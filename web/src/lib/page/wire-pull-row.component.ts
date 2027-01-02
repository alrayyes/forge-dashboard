import { beforeEach, expect, test, vi } from 'vitest';

// What a page wires so a pull request row can act and open its dialog: the
// parts are made in the order the dashboard's inline code made them, the rows
// come from the page in the middle of it, and what is made later is read when
// used. The parts are recorders; each one's own test pins what it does. Moved
// out of Dashboard.svelte's startDashboard (#9440).

// biome-ignore lint/suspicious/noExplicitAny: a recorded page is read by name
type Rec = Record<string, any>;

const made = vi.hoisted(() => ({
  order: [] as string[],
  seen: {} as Rec,
  api: {} as Rec,
}));

// Records what a part was handed and gives back what the test set up for it.
const part = vi.hoisted(() => (name: string) => (page: unknown) => {
  made.order.push(name);
  made.seen[name] = page;
  return made.api[name];
});

vi.mock('#lib/page/wire-action-feedback.js', () => ({
  wireActionFeedback: part('feedback'),
}));
vi.mock('#lib/page/wire-row-cells.js', () => ({ wireRowCells: part('cells') }));
vi.mock('#lib/page/wire-row-chips.js', () => ({ wireRowChips: part('chips') }));
vi.mock('#lib/page/wire-details-adapters.js', () => ({
  createDetailsPage: (page: unknown, late: () => Rec) => ({ page, late }),
}));
vi.mock('#lib/page/wire-details-dialog.js', () => ({
  wireDetailsDialog: part('dialog'),
}));
vi.mock('#lib/page/wire-dialog-handlers.js', () => ({
  wireDialogHandlers: part('handlers'),
  wireActionRefusal: part('refusal'),
}));
vi.mock('#lib/page/wire-boards.js', () => ({
  createBoardState: () => {
    made.order.push('boardState');
    return made.api.boardState;
  },
}));
vi.mock('#lib/page/wire-pull-actions.js', () => ({
  wirePullActions: part('actions'),
}));
vi.mock('#lib/page/wire-pull-choices.js', () => ({
  wirePullChoices: part('choices'),
}));
vi.mock('#lib/page/wire-bulk-queue-checks.js', () => ({
  wireBulkQueueChecks: part('queue'),
}));

const { wirePullRow } = await import('./wire-pull-row');

const prRows = { name: 'prRows' };
const prBoard = { name: 'prBoard' };

beforeEach(() => {
  made.order.length = 0;
  made.seen = {};
  made.api = {
    feedback: {
      feedback: { name: 'feedback' },
      feedbackUI: {},
      failAction: {},
      locks: { name: 'locks' },
    },
    cells: {
      mergeState: { name: 'merge' },
      isSettled: () => false,
      footerButtons: {},
      issueList: { name: 'issueList' },
    },
    chips: { waits: { rowWaitOf: () => 'waiting' }, ciModel: {} },
    dialog: {
      boardDialog: { key: () => null },
      dialogFollow: { name: 'follow' },
      headerParts: {},
      reruns: { name: 'reruns' },
      following: {
        followReference: 'reference',
        trackedRepo: 'repo',
        openPullRequestReadOnly: 'readOnly',
      },
    },
    handlers: { name: 'handlers' },
    boardState: { name: 'boardState' },
    refusal: { name: 'refusal' },
    actions: {
      closeState: { name: 'close' },
      confirmArm: { name: 'confirmArm' },
      mergeOffer: 'offer',
    },
    choices: { renderPRBoard: vi.fn() },
    queue: { pullChecks: { open: vi.fn() }, queuedCancel: {} },
  };
});

function setup() {
  // The page makes these later or they are its own state: reading one while
  // wiring fails the setup.
  const setupState = { wired: false };
  const later = <T>(name: string, value: T) =>
    vi.fn(() => {
      if (!setupState.wired) {
        throw new Error(`${name} read before wirePullRow returned`);
      }
      return value;
    });
  const own = {
    detailsDialog: later('detailsDialog', { name: 'details' }),
    bulkButtons: later('bulkButtons', { name: 'bulkButtons' }),
    bulkDialogs: later('bulkDialogs', { name: 'bulkDialogs' }),
    view: later('view', 'pulls'),
    paused: later('paused', true),
    sharedState: later('sharedState', { view: { sort: 'oldest' } }),
    prBoard: later('prBoard', prBoard),
    issueBoard: later('issueBoard', { name: 'issueBoard' }),
    placeAllNotes: later('placeAllNotes', undefined),
    revealRow: later('revealRow', undefined),
  };
  const connectDialogHooks = vi.fn();
  const list = vi.fn((_made: Rec) => {
    made.order.push('list');
    return { prRows };
  });
  const page = {
    dashboard: { forges: [] },
    reads: { feed: { name: 'feed' } },
    connectDialogHooks,
    pullsView: true,
    leaving: new AbortController(),
    hiddenPulls: { name: 'hidden' },
    ...own,
    list,
  };
  const row = wirePullRow(page as unknown as Parameters<typeof wirePullRow>[0]);
  setupState.wired = true;
  return { row: row as unknown as Rec, own, list, connectDialogHooks };
}

test('the parts are made in order, with the rows made mid-way', () => {
  setup();

  expect(made.order).toEqual([
    'feedback',
    'cells',
    'chips',
    'dialog',
    'handlers',
    'boardState',
    'refusal',
    'actions',
    'list',
    'choices',
    'queue',
  ]);
});

test('the page makes its rows from what is wired so far', () => {
  const { list } = setup();

  const given = list.mock.calls[0]?.[0] as Rec;
  expect(given.feedback).toBe(made.api.feedback.feedback);
  expect(given.boardDialog).toBe(made.api.dialog.boardDialog);
  expect(given.dialogFollow).toBe(made.api.dialog.dialogFollow);
  expect(given.issueList).toBe(made.api.cells.issueList);
  expect(given.rowWaitOf()).toBe('waiting');
  expect(given.states().merge).toBe(made.api.cells.mergeState);
  expect(given.states().close).toBe(made.api.actions.closeState);
  expect(made.seen.choices.prRows).toBe(prRows);
});

test('what is made later is read when used', () => {
  setup();

  made.seen.chips.openPipelineDialog('item');
  expect(made.api.queue.pullChecks.open).toHaveBeenCalledWith('item');
  made.seen.handlers.renderPRBoard();
  expect(made.api.choices.renderPRBoard).toHaveBeenCalledOnce();
  expect(made.seen.handlers.confirmArm()).toBe(made.api.actions.confirmArm);
  expect(made.seen.actions.prRows()).toBe(prRows);
  const late = made.seen.dialog.late();
  expect(late.prRows).toBe(prRows);
  expect(late.prBoard).toBe(prBoard);
  expect(late.mergeOffer).toBe('offer');
});

test("the page's own state is read when used", () => {
  const { own } = setup();

  expect(made.seen.queue.livePaused()).toBe(true);
  expect(made.seen.queue.bulkButtons()).toEqual({ name: 'bulkButtons' });
  expect(made.seen.dialog.page.dialog()).toEqual({ name: 'details' });
  expect(made.seen.choices.detailsDialog()).toEqual({ name: 'details' });
  expect(made.seen.cells.sort()).toBe('oldest');
  expect(made.seen.choices.sharedState()).toEqual({
    view: { sort: 'oldest' },
  });
  made.seen.actions.placeAllNotes();
  expect(own.placeAllNotes).toHaveBeenCalledOnce();
});

test('the dialog is connected and the row parts are handed back', () => {
  const { row, connectDialogHooks } = setup();

  expect(connectDialogHooks).toHaveBeenCalledWith({
    following: made.api.dialog.following,
    handlers: made.api.handlers,
  });
  expect(row.prRows).toBe(prRows);
  expect(row.mergeOffer).toBe('offer');
  expect(row.boardState).toBe(made.api.boardState);
  expect(row.rowWaitOf()).toBe('waiting');
  expect(row.openPullRequestReadOnly).toBe('readOnly');
});
