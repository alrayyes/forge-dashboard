import { expect, test } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { type RowChipsPage, wireRowChips } from './wire-row-chips';

// What the page wires for a row's chips, claims and waits: that the ring between
// them closes, and that each of the page's own functions is read when used.
// Moved out of Dashboard.svelte's startDashboard (#6994).

const item = {
  forge: 'github',
  repo: 'a/b',
  number: 4,
  allowedActions: [],
} as unknown as PullRequestItem;

function setup() {
  const s = {
    scope: '',
    settled: false,
    forges: [] as unknown[],
    phase: undefined as string | undefined,
    hidden: false,
    cancel: false,
  };
  const calls: string[] = [];
  const page = {
    pipelineLive: () => null,
    rowFolds: () => new Map(),
    idScope: () => s.scope,
    forges: () => s.forges,
    statusAreaId: (i: PullRequestItem) => `area-${i.number}`,
    openPipelineDialog: (i: PullRequestItem) => calls.push(`open ${i.number}`),
    proactiveActionLockReason: () => null,
    rowUpdateBranchOffer: () => null,
    updateRequested: () => false,
    fixRequested: () => false,
    queuedLive: () => null,
    checkingLineShown: () => false,
    isSettled: () => s.settled,
    ago: () => 'ago',
    hiddenByRateLimit: () => s.hidden,
    tipId: (i: PullRequestItem) => `tip-${i.number}`,
    mergePhase: () => s.phase,
    redraw: () => calls.push('redraw'),
    cancelOpen: () => s.cancel,
    enableOffered: () => false,
  } as unknown as RowChipsPage;
  return { s, calls, page };
}

test('returns every name the page reads, from the four factories', () => {
  const { page } = setup();
  const wired = wireRowChips(page);
  for (const name of [
    'ciModel',
    'linkedCi',
    'ciPillProps',
    'conflictReasonId',
    'conflictReasonOf',
    'conflictFacts',
    'mergeFacts',
    'stoppedFacts',
    'behindPill',
    'claimedChip',
    'conflictBlockShown',
    'autoMergePill',
    'attributeChips',
    'statusShown',
    'statusModel',
    'stateClaim',
    'claimed',
    'armedChipOf',
    'autoMergeWaitChip',
    'unarmedWaitChip',
  ] as const) {
    expect(typeof wired[name]).toBe('function');
  }
  for (const name of [
    'rowWaitOf',
    'mergeWaitOf',
    'checkingLineShown',
    'ciWaitIsStale',
    'armedSaysCiWait',
    'autoMergeCiWaitIsStale',
    'stoppedBlockedReason',
    'keepOnly',
    'destroy',
  ] as const) {
    expect(typeof (wired.waits as Record<string, unknown>)[name]).toBe(
      'function',
    );
  }
});

test('the id scope is read when used, by the chips and the waits', () => {
  const { s, page } = setup();
  const wired = wireRowChips(page);
  const pr = {
    ...item,
    mergeStatus: 'checking',
    allowedActions: [{ action: 'merge', blocked: { code: 'checks_pending' } }],
  } as unknown as PullRequestItem;
  const stopped = {
    ...item,
    autoMerge: { state: 'stopped' },
    allowedActions: [
      { action: 'merge', blocked: { code: 'checks_failing', message: 'why' } },
    ],
  } as unknown as PullRequestItem;
  expect(wired.waits.rowWaitOf(pr)).not.toBeNull();
  expect(wired.waits.stoppedBlockedReason(stopped)).toBe('why');
  s.scope = 'dialog-';
  expect(wired.waits.rowWaitOf(pr)).toBeNull();
  expect(wired.waits.stoppedBlockedReason(stopped)).toBeNull();
});

test('the forges are read when a claim is made', () => {
  const { s, page } = setup();
  const wired = wireRowChips(page);
  const before = wired.stateClaim(item);
  s.forges = [{ forge: 'github', health: 'down' }];
  const after = wired.stateClaim(item);
  expect(after).not.toBe(before);
});

test('isSettled is read when used by the waits', () => {
  const { s, page } = setup();
  const wired = wireRowChips(page);
  const pr = {
    ...item,
    mergeStatus: 'checking',
    allowedActions: [{ action: 'merge', blocked: { code: 'checks_pending' } }],
  } as unknown as PullRequestItem;
  expect(wired.waits.rowWaitOf(pr)).not.toBeNull();
  s.settled = true;
  expect(wired.waits.rowWaitOf(pr)).toBeNull();
});

test('the phase and the rate limit are read when a row is asked what it waits on', () => {
  const { s, page } = setup();
  const wired = wireRowChips(page);
  const pr = {
    ...item,
    mergeStatus: 'checking',
    allowedActions: [{ action: 'merge', blocked: { code: 'checks_pending' } }],
  } as unknown as PullRequestItem;
  s.hidden = true;
  expect(wired.waits.rowWaitOf(pr)).toBeNull();
  s.phase = 'merging';
  expect(wired.waits.rowWaitOf(pr)).not.toBeNull();
  s.phase = undefined;
  s.hidden = false;
  expect(wired.waits.rowWaitOf(pr)).not.toBeNull();
});

test('the wait chips read isSettled and cancelOpen when asked', () => {
  const { s, page } = setup();
  const wired = wireRowChips(page);
  const pr = {
    ...item,
    autoMerge: {
      state: 'waiting',
      code: 'checks_pending',
      message: 'Waiting for the forge',
    },
  } as unknown as PullRequestItem;
  s.cancel = true;
  expect(wired.autoMergeWaitChip(pr)).toBeNull();
  s.settled = true;
  expect(wired.autoMergeWaitChip(pr)).not.toBeNull();
  s.settled = false;
  s.cancel = false;
  expect(wired.autoMergeWaitChip(pr)).not.toBeNull();
});
