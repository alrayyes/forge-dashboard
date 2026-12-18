/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { readActionFailure } from '#lib/action-error.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createActionRefusal } from './action-refusal.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
} as unknown as PullRequestItem;

const refuse = async (status: number, body: object) => {
  const err = await readActionFailure(Response.json(body, { status }));
  const set: ActionState[] = [];
  const failed: { reason: string; canRetry: boolean }[] = [];
  const refusal = createActionRefusal({
    feedback: {},
    failAction: (
      _key: string,
      _what: string,
      reason: string,
      canRetry: boolean,
    ) => failed.push({ reason, canRetry }),
    rateLimitedReason: () =>
      'GitHub API rate limit reached. Actions resume at 14:32 (in 12 min).',
    settle: () => {},
    closeDialogOf: () => {},
    refresh: () => Promise.resolve(),
    redraw: () => {},
  } as unknown as Parameters<typeof createActionRefusal>[0]);
  refusal(item, err, 'merge:x', 'merge', (next) => set.push(next));
  return { set, failed };
};

// #732: a rate limit is a wait until the reset, not a fault to retry.
test('a 429 locks the action with the reset time and offers no retry', async () => {
  const { set, failed } = await refuse(429, {
    error: 'github: rate limit exceeded',
    code: 'rate_limited',
    message: "The forge's API rate limit is reached.",
  });
  expect(set).toEqual([
    expect.objectContaining({ phase: 'locked', code: 'rate_limited' }),
  ]);
  expect(set[0]?.reason).toMatch(/Actions resume at/);
  expect(failed).toEqual([
    { reason: expect.stringMatching(/Actions resume at/), canRetry: false },
  ]);
});

test('a 502 leaves the action idle and offers a retry', async () => {
  const { set, failed } = await refuse(502, {
    error: 'github: PUT .../merge: Bad Gateway',
    code: 'unknown',
    message: 'Bad Gateway',
  });
  expect(set).toEqual([{ phase: 'idle' }]);
  expect(failed).toEqual([{ reason: expect.any(String), canRetry: true }]);
});
