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
