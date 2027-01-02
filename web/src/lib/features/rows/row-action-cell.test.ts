import { expect, test } from 'bun:test';
import type { ActionName } from '#lib/data/allowed-actions.js';
import type { DependabotOffer, RenovateOffer } from '#lib/data/offers.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createRowActionCell } from './row-action-cell.js';

const MERGE = {} as HTMLElement;
const CLOSE = {} as HTMLElement;
const BOT = {} as DependabotOffer;
const CANCEL = {} as RenovateOffer;
const RERUN = {} as HTMLElement;

type Action = { action: string; primary?: boolean; blocked?: string };

const pull = (allowedActions: Action[], over: object = {}) =>
  ({
    forge: 'github',
    author: 'dependabot[bot]',
    kind: 'bot',
    allowedActions,
    ...over,
  }) as unknown as PullRequestItem;

function cells({
  fix = null as ActionName | null,
  busy = false,
  settled = false,
  closeShown = false,
  renovate = null as RenovateOffer | null,
} = {}) {
  return createRowActionCell({
    mergeBusy: () => busy,
    isSettled: () => settled,
    statusFix: () => fix,
    dependabotOffer: () => BOT,
    renovateRebase: () => renovate,
    cancelRenovateRebase: () => CANCEL,
    closeStepShown: () => closeShown,
    closeCell: () => CLOSE,
    updateBranchOffer: () => ({ kind: 'described', describedBy: 'x' }),
    rerunCell: () => RERUN,
  });
}

test('a primary Merge takes the action column', () => {
  const pr = pull([{ action: 'merge', primary: true }]);
  expect(cells().action(pr, false, MERGE)).toBe(MERGE);
});

test('a settled row keeps the merge cell, whatever is primary', () => {
  const pr = pull([{ action: 'close', primary: true }]);
  expect(cells().action(pr, true, MERGE)).toBe(MERGE);
});

test('a primary Close is drawn only once asked or refused', () => {
  const pr = pull([{ action: 'close', primary: true }]);
  expect(cells().action(pr, false, MERGE)).toBeNull();
  expect(cells({ closeShown: true }).action(pr, false, MERGE)).toBe(CLOSE);
});

test('with no primary, a requested rebase offers its cancel', () => {
  const pr = pull([{ action: 'cancel_renovate_rebase' }]);
  expect(cells().action(pr, false, MERGE)).toBe(CANCEL);
});

test('a requested rebase leaves the cancel alone: no rebase request beside it', () => {
  const renovate = {} as RenovateOffer;
  const pr = pull([
    { action: 'merge', blocked: 'behind' },
    { action: 'close' },
    { action: 'cancel_renovate_rebase' },
  ]);
  const drawn = cells({ renovate }).action(pr, false, MERGE);
  expect(drawn).toBe(CANCEL);
  expect(drawn).not.toBe(renovate);
});

test('with no primary, a blocked Merge stays as the only button', () => {
  const pr = pull([{ action: 'merge', blocked: 'behind' }]);
  expect(cells().action(pr, false, MERGE)).toBe(MERGE);
  expect(cells().action(pull([]), false, MERGE)).toBeNull();
});

test('a blocked rebase keeps its place unless the status block draws it', () => {
  const pr = pull([
    { action: 'dependabot_rebase', blocked: 'held' },
    { action: 'bot_recreate' },
  ]);
  expect(cells().action(pr, false, MERGE)).toBe(BOT);
  expect(
    cells({ fix: 'dependabot_rebase' }).action(pr, false, MERGE),
  ).toBeNull();
});

test('Update branch is offered where the server marks it primary', () => {
  const pr = pull([{ action: 'update_branch', primary: true }]);
  expect(cells().updateBranch(pr)).not.toBeNull();
  expect(cells().updateBranch(pull([]))).toBeNull();
});

test('a rebase stays beside Merge on a behind pull request', () => {
  const pr = pull(
    [{ action: 'merge', primary: true }, { action: 'bot_rebase' }],
    { behind: true },
  );
  expect(cells().beside(pr)).toBe(CANCEL);
  expect(cells({ busy: true }).beside(pr)).toBeNull();
});

test('a primary bot rebase is left to the status block that draws it', () => {
  const renovate = {} as RenovateOffer;
  const pr = pull([{ action: 'bot_rebase', primary: true }], {
    author: 'renovate[bot]',
  });
  expect(cells({ renovate }).action(pr, false, MERGE)).toBe(renovate);
  expect(
    cells({ renovate, fix: 'renovate_rebase' }).action(pr, false, MERGE),
  ).toBeNull();

  const dependabot = pull([
    { action: 'bot_rebase', primary: true },
    { action: 'bot_recreate' },
  ]);
  expect(cells().action(dependabot, false, MERGE)).toBe(BOT);
  expect(
    cells({ fix: 'dependabot_rebase' }).action(dependabot, false, MERGE),
  ).toBeNull();
});

test('Update branch is drawn beside a Merge, and not over a conflict', () => {
  const behind = pull(
    [{ action: 'merge', primary: true }, { action: 'update_branch' }],
    { behind: true },
  );
  expect(cells().updateBranch(behind)).not.toBeNull();
  const conflicted = pull([{ action: 'update_branch', primary: true }], {
    mergeStatus: 'conflicting',
  });
  expect(cells().updateBranch(conflicted)).toBeNull();
});

test('beside Merge: a Renovate request wins, then the cancel', () => {
  const renovate = {} as RenovateOffer;
  const pr = pull([{ action: 'merge', primary: true }], { behind: true });
  expect(cells({ renovate }).beside(pr)).toBe(renovate);
  expect(cells().beside(pr)).toBe(CANCEL);
  expect(cells({ settled: true }).beside(pr)).toBeNull();
});

test('a conflict warns alone where Merge is primary and not in flight', () => {
  const conflicting = pull([{ action: 'merge', primary: true }], {
    mergeStatus: 'conflicting',
  });
  expect(cells().conflictWarnsAlone(conflicting)).toBe(true);
  expect(cells({ busy: true }).conflictWarnsAlone(conflicting)).toBe(false);
});

test('a conflict does not warn alone on a pull request that has none', () => {
  const clean = pull([{ action: 'merge', primary: true }]);
  expect(cells().conflictWarnsAlone(clean)).toBe(false);
});

const RERUN_PRIMARY = { action: 'rerun_checks', primary: true };

test('a primary Rerun failed takes the action column', () => {
  expect(cells().action(pull([RERUN_PRIMARY]), false, null)).toBe(RERUN);
});

test('a waiting or locked bot rebase keeps the column over Rerun failed', () => {
  const waiting = pull([{ action: 'cancel_renovate_rebase' }, RERUN_PRIMARY]);
  expect(cells().action(waiting, false, null)).toBe(CANCEL);
  const locked = pull([
    { action: 'dependabot_rebase', blocked: 'held' },
    RERUN_PRIMARY,
  ]);
  expect(cells().action(locked, false, null)).toBe(BOT);
});

// #5879: a step waiting on an earlier one shows nothing in the action column.
const WAITING = { stack: { position: 2 }, stackedOn: { number: 1 } };

test('a step waiting on an earlier one draws no Merge, locked or not', () => {
  const pr = pull([{ action: 'merge', blocked: 'stacked' }], WAITING);
  expect(cells().action(pr, false, MERGE)).toBeNull();
});

test('a waiting step still offers its primary Rerun failed', () => {
  const pr = pull(
    [{ action: 'merge', blocked: 'stacked' }, RERUN_PRIMARY],
    WAITING,
  );
  expect(cells().action(pr, false, MERGE)).toBe(RERUN);
});

test('the bottom step keeps its locked Merge', () => {
  const pr = pull([{ action: 'merge', blocked: 'behind' }], {
    stack: { position: 1 },
  });
  expect(cells().action(pr, false, MERGE)).toBe(MERGE);
});

test('with no primary and an unblocked Merge, the row draws nothing', () => {
  const pr = pull([{ action: 'merge' }, { action: 'close' }]);
  expect(cells().action(pr, false, MERGE)).toBeNull();
});
