import { afterEach, expect, test, vi } from 'vitest';
import { dependabotActionKey } from '#lib/data/dependabot-action.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { type PullChoicesPage, wirePullChoices } from './wire-pull-choices';

// What the page wires for the choices a person makes on a pull request row and
// what redraws after them: that each input the page makes later, or keeps as
// its own state, is read when it is used and not when the wiring is made, and
// that each choice reaches the right list, failure record and redraw. Moved out
// of Dashboard.svelte's startDashboard (#6994).

const KEY = 'github:a/b#1';
const fromRepo = { enabled: false, source: 'repo', unavailable: null };
const pr = (extra: object = {}) =>
  ({
    forge: 'github',
    repo: 'a/b',
    number: 1,
    autoMergeEnabled: true,
    autoUpdate: { ...fromRepo },
    allowedActions: [{ action: 'cancel_auto_merge', primary: true }],
    ...extra,
  }) as unknown as PullRequestItem;

function setup() {
  const s = {
    calls: [] as string[],
    pulls: [pr()],
    copies: [pr()],
    generatedAt: '2026-01-01T10:00:00.000Z',
    seq: 5,
    scope: 'one-',
    settled: false,
    key: null as string | null,
    dialog: { close: () => Promise.resolve() } as
      | { close(): unknown }
      | undefined,
    shared: { one: 1 } as unknown,
    board: { render: () => s.calls.push('render one') },
    reconciles: [false, false] as boolean[],
    lock: null as unknown,
    refreshed: [] as string[],
    hid: [] as unknown[],
    hideResult: true,
    hideDialog: undefined as
      | { holds(): boolean; fail(message: string): void; close(): unknown }
      | undefined,
    dependabot: {} as Record<string, { phase: string }>,
    renovate: {} as Record<string, { phase: string }>,
    updating: false,
  };
  const connect = vi.fn();
  const reads = {
    refreshBoard: async () => {
      s.refreshed.push('first');
    },
  };
  const first = reads.refreshBoard;
  const feed = { seq: 0, amend: () => {} };
  const prRows = {
    dropClosed: () => {},
    copies: () => [s.copies],
    reconcile: () => {
      s.calls.push('reconcile');
      return s.reconciles.shift() ?? false;
    },
  };
  const reruns = { hideFailures: {}, autoUpdateFailures: {} };
  const opened: unknown[][] = [];
  const page = {
    hiddenPulls: {
      connect,
      hide: async (_item: unknown, days: unknown, dialog: unknown) => {
        s.hid.push(days);
        s.hideDialog = dialog as typeof s.hideDialog;
        return s.hideResult;
      },
    },
    dashboard: {
      get pulls() {
        return s.pulls;
      },
      get generatedAt() {
        return s.generatedAt;
      },
    },
    reads,
    feed: Object.defineProperty(feed, 'seq', { get: () => s.seq }),
    prRows,
    feedback: { announce: (m: string) => s.calls.push(`say ${m}`) },
    boardDialog: {
      key: () => s.key,
      redraw: () => s.calls.push('dialog redraw'),
      refresh: () => s.calls.push('dialog refresh'),
    },
    reruns,
    ids: { current: () => s.scope },
    locks: { proactiveActionLockReason: () => s.lock },
    keepFocusAcross: (draw: () => void) => {
      s.calls.push('keep');
      draw();
    },
    openPullRequestReadOnly: (...args: unknown[]) => opened.push(args),
    isSettled: () => s.settled,
    dependabotActionState: s.dependabot,
    renovateRebaseState: s.renovate,
    updateRequested: () => s.updating,
    detailsDialog: () => s.dialog,
    sharedState: () => s.shared,
    prBoard: () => s.board,
  } as unknown as PullChoicesPage;
  return {
    s,
    page,
    wired: wirePullChoices(page),
    connect,
    first,
    reads,
    feed,
    prRows,
    reruns,
    opened,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test('the hidden list is connected to the first read and the rows', () => {
  const { s, connect, first, reads, feed, prRows, opened } = setup();
  reads.refreshBoard = async () => {};
  const [refresh, show, context] = connect.mock.calls[0];
  expect(refresh).toBe(first);
  expect(context.rows).toBe(prRows);
  expect(context.feed).toBe(feed);
  expect(context.filters()).toBe(s.shared);
  s.shared = { two: 2 };
  expect(context.filters()).toBe(s.shared);
  show({ number: 1 }, 'trigger');
  expect(opened).toEqual([[{ number: 1 }, 'trigger']]);
  expect(connect).toHaveBeenCalledOnce();
});

test('hiding a row goes through its own choice, dialog and redraw', async () => {
  const { s, wired, reruns } = setup();
  const [, week] = wired.hideActionCells(pr()) as HTMLElement[];
  expect(week.textContent).toBe('Hide for 7 days');
  s.key = null;
  week.click();
  await vi.waitFor(() => expect(s.hid).toEqual([7]));
  const dialog = s.hideDialog as NonNullable<typeof s.hideDialog>;
  expect(dialog.holds()).toBe(false);
  s.key = KEY;
  expect(dialog.holds()).toBe(true);
  dialog.fail('Nope');
  expect(reruns.hideFailures).toEqual({ [KEY]: 'Nope' });
  expect(s.calls).toContain('say Nope');
  const closed = vi.fn();
  s.dialog = { close: closed };
  dialog.close();
  expect(closed).toHaveBeenCalledOnce();
  s.dialog = undefined;
  expect(dialog.close()).toBeUndefined();
});

test('a refused hide redraws the board read when used', async () => {
  const { s, wired } = setup();
  s.hideResult = false;
  const board = { render: () => s.calls.push('render two') };
  s.board = board;
  (wired.hideActionCells(pr()) as HTMLElement[])[0].click();
  await vi.waitFor(() => expect(s.calls).toContain('render two'));
  expect(s.calls).toEqual(['reconcile', 'render two', 'reconcile']);
});

test('a forge that cannot be asked draws no hide buttons', () => {
  const { s, wired } = setup();
  expect(wired.hideActionCells(pr())).toHaveLength(2);
  s.lock = { code: 'rate_limited' };
  expect(wired.hideActionCells(pr())).toEqual([]);
});

test('a board waiting to land is drawn first and the board draws after', () => {
  const { s, wired } = setup();
  s.reconciles = [true];
  wired.renderPRBoard();
  expect(s.calls).toEqual(['reconcile']);
  s.calls = [];
  wired.renderPRBoard();
  expect(s.calls).toEqual(['reconcile', 'render one', 'reconcile']);
});

test('an accepted change redraws the dialog, the board, then the dialog', () => {
  const { s, wired } = setup();
  wired.redrawAccepted();
  expect(s.calls).toEqual([
    'dialog redraw',
    'keep',
    'reconcile',
    'render one',
    'reconcile',
    'dialog refresh',
  ]);
});

test('an accepted auto-merge choice reaches both lists and its clock', () => {
  const { s, wired } = setup();
  s.generatedAt = '2026-01-01T10:00:09.000Z';
  const item = pr();
  const late = pr();
  s.pulls = [late];
  wired.autoMergeChoice.accept(
    item,
    false,
    new Response(null, { status: 204 }),
  );
  for (const p of [item, late, s.copies[0]]) {
    expect(p.autoMergeEnabled).toBe(false);
  }
  expect(s.calls[0]).toBe('dialog redraw');
  // The clock read at the choice keeps it over a board built before then.
  expect(
    wired.autoMergeChoice.withChoices([pr()], '2026-01-01T10:00:09.000Z')[0]
      .autoMergeEnabled,
  ).toBe(false);
});

test('the automatic update reads the page when it is used', async () => {
  const { s, wired, reads, reruns } = setup();
  const second = vi.fn(async () => {});
  reads.refreshBoard = second;
  s.seq = 9;
  s.scope = 'two-';
  let sent = 0;
  vi.stubGlobal('fetch', () => {
    sent += 1;
    return Promise.resolve({ status: sent === 1 ? 204 : 500 });
  });
  const late = pr();
  s.pulls = [late];
  s.copies = [pr()];
  const option = wired.autoUpdate.option(pr()) as HTMLElement;
  document.body.append(option);
  expect(option.querySelector('[role="switch"]')?.id).toContain(
    'two-auto-update-',
  );
  (option.querySelector('[role="switch"]') as HTMLElement).click();
  await vi.waitFor(() => expect(s.calls).toContain('dialog refresh'));
  await vi.waitFor(() => expect(second).toHaveBeenCalledOnce());
  await vi.waitFor(() =>
    expect(s.calls).toContain('say Automatic updates saved for a/b#1.'),
  );
  // Both lists and the item itself carry the choice.
  for (const p of [late, s.copies[0]]) {
    expect(p.autoUpdate).toMatchObject({ source: 'pullRequest' });
  }
  // A read begun at seq 8 predates nothing: the write was at seq 9.
  expect(wired.autoUpdate.withChoices([pr()], 8)[0].autoUpdate).toMatchObject({
    source: 'pullRequest',
    enabled: true,
  });
  s.settled = true;
  expect(wired.autoUpdate.option(pr())).toBeNull();
  expect(reruns.autoUpdateFailures).toEqual({});
});

test('a refused automatic update is kept in the failures of the reruns', async () => {
  const { s, wired, reruns } = setup();
  let answer = (_: { status: number }) => {};
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const option = wired.autoUpdate.option(pr()) as HTMLElement;
  document.body.append(option);
  (option.querySelector('[role="switch"]') as HTMLElement).click();
  // The switch is drawn where the press put it before the write answers.
  expect(s.calls).toEqual(['dialog refresh']);
  answer({ status: 500 });
  await vi.waitFor(() => expect(s.calls).toContain('dialog redraw'));
  expect((reruns.autoUpdateFailures as Record<string, string>)[KEY]).toBe(
    "Couldn't change automatic updates for a/b#1. Try again.",
  );
});

test('a fix already asked for is read from the state maps and the update', () => {
  const { s, wired } = setup();
  const item = pr();
  expect(wired.rebaseRequested(item)).toBe(false);
  expect(wired.fixRequested(item)).toBe(false);
  s.dependabot[dependabotActionKey(KEY, 'rebase')] = { phase: 'queued' };
  expect(wired.rebaseRequested(item)).toBe(true);
  delete s.dependabot[dependabotActionKey(KEY, 'rebase')];
  s.renovate[KEY] = { phase: 'queued' };
  expect(wired.fixRequested(item)).toBe(true);
  delete s.renovate[KEY];
  s.updating = true;
  expect(wired.rebaseRequested(item)).toBe(false);
  expect(wired.fixRequested(item)).toBe(true);
});
