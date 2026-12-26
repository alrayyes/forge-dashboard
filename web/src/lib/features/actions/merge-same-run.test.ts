/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { MergeOutcome } from './merge-run.js';
import {
  type MemberOutcome,
  mergeSame,
  type RunStatus,
  runSummary,
} from './merge-same-run.js';

const merged: MergeOutcome = { kind: 'merged' };

async function run(outcomes: MemberOutcome[]) {
  const sent: number[] = [];
  const seen: RunStatus[][] = [];
  let busy = 0;
  let most = 0;
  const result = await mergeSame(
    outcomes.map((_, i) => i),
    async (i) => {
      most = Math.max(most, ++busy);
      sent.push(i);
      await Bun.sleep(0);
      busy--;
      return outcomes[i] as MemberOutcome;
    },
    (statuses) => seen.push(statuses),
  );
  return { result, sent, seen, most };
}

test('merges one at a time, in order', async () => {
  const { result, sent, most, seen } = await run([merged, merged]);

  expect(sent).toEqual([0, 1]);
  expect(most).toBe(1);
  expect(seen[0]).toEqual(['merging', 'waiting']);
  expect(result.statuses).toEqual(['merged', 'merged']);
});

test('goes on past a refusal', async () => {
  const { result, sent } = await run([
    { kind: 'refused', code: 'head_moved' },
    { kind: 'refused', code: 'conflict' },
    merged,
  ]);

  expect(sent).toEqual([0, 1, 2]);
  expect(result.statuses).toEqual(['head-moved', 'refused', 'merged']);
  expect(result.rateLimit).toBeUndefined();
});

test('counts one added to a merge queue apart from the merged', async () => {
  const { result } = await run([{ kind: 'queued' }, merged]);

  expect(result.statuses).toEqual(['queued', 'merged']);
  expect(runSummary(result.statuses)).toBe('1 merged, 1 queued');
});

test('goes on past one it skipped', async () => {
  const { result, sent } = await run([
    { kind: 'skipped', reason: 'checks failed' },
    merged,
  ]);

  expect(sent).toEqual([0, 1]);
  expect(result.statuses).toEqual(['skipped', 'merged']);
});

test('stops at a rate limit and attempts nothing further', async () => {
  const resetsAt = '2026-12-26T12:12:00Z';
  const { result, sent } = await run([
    merged,
    { kind: 'refused', code: 'rate_limited', resetsAt },
    merged,
  ]);

  expect(sent).toEqual([0, 1]);
  expect(result.statuses).toEqual(['merged', 'not-attempted', 'not-attempted']);
  expect(result.rateLimit).toEqual({ resetsAt });
});

test.each([
  [['merged', 'head-moved'], '1 merged, 1 refused'],
  [['merged', 'not-attempted', 'not-attempted'], '1 merged, 2 not attempted'],
  [['merged', 'merged'], '2 merged'],
  [['merged', 'skipped'], '1 merged, 1 skipped'],
  [['merged', 'merging', 'waiting'], '1 merged, 2 to go'],
] as [RunStatus[], string][])('sums %j up as %s', (statuses, words) => {
  expect(runSummary(statuses)).toBe(words);
});
