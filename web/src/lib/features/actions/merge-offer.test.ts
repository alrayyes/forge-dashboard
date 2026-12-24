/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createMergeOffer, type MergeOfferPage } from './merge-offer.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  allowedActions: [{ action: 'merge' }],
} as unknown as PullRequestItem;

const offerFor = (
  states: Record<string, ActionState>,
  over: Partial<MergeOfferPage> = {},
) =>
  createMergeOffer({
    states,
    scope: () => '',
    proactiveLock: () => null,
    ciStatus: () => 'success',
    liveRunHoldsMerge: () => false,
    elapsedMs: () => 0,
    ...over,
  } as unknown as MergeOfferPage).offer(item);

test('Merge is a button while nothing holds it', () => {
  expect(offerFor({})?.kind).toBe('open');
});

test('a spent rate limit leaves no Merge at all', () => {
  const lock = { reason: 'rate limited', code: 'rate_limited' as const };
  expect(offerFor({}, { proactiveLock: () => lock })).toBeNull();
});

test('a lock from a failed click keeps its reason, with a retry', () => {
  const key = 'github:o/r#1';
  const offer = offerFor(
    { [key]: { phase: 'locked', reason: 'unreachable' } },
    { retryLockedAction: () => {} },
  );
  expect(offer).toMatchObject({ kind: 'locked', reason: 'unreachable' });
});

const armed = (facts: Partial<PullRequestItem>) =>
  createMergeOffer({
    states: { 'github:o/r#1': { phase: 'confirming' } },
    scope: () => '',
    proactiveLock: () => null,
    ciStatus: () => 'success',
    liveRunHoldsMerge: () => false,
    elapsedMs: () => 0,
  } as unknown as MergeOfferPage).offer({ ...item, ...facts });

test.each([
  ['merge', 'Create merge commit'],
  ['squash', 'Squash and merge'],
  ['rebase', 'Rebase and merge'],
  ['rebase-merge', 'Rebase, then merge commit'],
  ['fast-forward-only', 'Fast-forward merge'],
] as const)('a %s repo arms "%s"', (mergeMethod, action) => {
  expect(armed({ mergeMethod })).toMatchObject({ kind: 'confirm', action });
});

test('an unsaid method arms no words of its own', () => {
  const offer = armed({});
  expect(offer).toMatchObject({ kind: 'confirm', deletesBranch: false });
  expect((offer as { action?: string }).action).toBeUndefined();
});

test('the branch is said to go only where the server says it will', () => {
  expect(armed({ mergeDeletesBranch: true })).toMatchObject({
    deletesBranch: true,
  });
  expect(armed({ mergeDeletesBranch: false })).toMatchObject({
    deletesBranch: false,
  });
});

// #805: the row follows the server's list, not the raw fields.
const noWait = {
  stoppedReason: () => null,
  rowWait: () => null,
  updateRequested: () => false,
  mergeWait: () => null,
  ciWaitIsStale: () => false,
  waitsOnCi: () => false,
  armedSaysCiWait: () => false,
};

const listed = (merge: object, facts: Partial<PullRequestItem> = {}) =>
  createMergeOffer({
    states: {},
    scope: () => '',
    proactiveLock: () => null,
    ciStatus: () => 'success',
    liveRunHoldsMerge: () => false,
    elapsedMs: () => 0,
    ...noWait,
  } as unknown as MergeOfferPage).offer({
    ...item,
    ...facts,
    allowedActions: [merge],
  } as PullRequestItem);

test("a blocked Merge carries the server's own reason and what unlocks it", () => {
  const offer = listed({
    action: 'merge',
    blocked: {
      code: 'blocked_by_protection',
      message: 'Server says no',
      next: 'Server says wait',
    },
  });
  expect(offer).toMatchObject({
    kind: 'locked',
    reason: 'Server says no',
    note: 'Server says wait',
  });
});

test('an unblocked Merge is a button where the raw fields said blocked', () => {
  const offer = listed({ action: 'merge' }, {
    draft: true,
    mergeStatus: 'blocked',
  } as Partial<PullRequestItem>);
  expect(offer?.kind).toBe('open');
});

// #8087 holds no Merge for checks the forge calls optional.
test('an unstable pull request with checks still running keeps Merge', () => {
  const offer = listed(
    { action: 'merge' },
    { mergeStatus: 'unstable', ci: 'pending' },
  );
  expect(offer?.kind).toBe('open');
});
