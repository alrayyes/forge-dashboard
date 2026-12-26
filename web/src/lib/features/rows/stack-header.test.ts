import { describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { stackHeader, stepOf } from './stack-header.js';

type Stack = NonNullable<PullRequestItem['stack']>;

const checks = {
  passed: 2,
  running: 2,
  waiting: 0,
  failed: 0,
  notStarted: 0,
  held: 0,
  cancelled: 0,
  queued: 0,
  skipped: 0,
  unknown: 0,
};

function member(
  number: number,
  over: Partial<PullRequestItem> = {},
  stack: Partial<Stack> = {},
  matched = true,
) {
  return {
    matched,
    item: {
      forge: 'github',
      repo: 'acme/api',
      number,
      baseBranch: number === 1 ? 'main' : `step-${number - 1}`,
      ci: 'pending',
      checks: { ...checks, passed: 1, running: 1 },
      stack: {
        position: number,
        size: 3,
        id: 's',
        members: [1, 2, 3],
        state: 'pending',
        checks,
        ...stack,
      },
      ...over,
    } as PullRequestItem,
  };
}

const three = (stack: Partial<Stack> = {}) => [
  member(1, {}, stack),
  member(2, {}, stack),
  member(3, {}, stack),
];

describe('stackHeader, with members the list was not sent', () => {
  test("counts the server's open members and names no base", () => {
    const only = [member(2)];
    expect(stackHeader(only)).toMatchObject({
      size: 3,
      open: 3,
      hidden: 0,
      base: undefined,
    });
  });

  test("numbers a step by the server's position, so siblings share one", () => {
    expect(stepOf(member(3, {}, { position: 2 }), 2, 3)).toEqual({
      n: 2,
      of: 3,
    });
    expect(stepOf(member(2), 0, 1)).toEqual({ n: 2, of: 3 });
  });
});

describe('stackHeader', () => {
  test("says the stack's size, repository, base branch and open count", () => {
    expect(stackHeader(three())).toMatchObject({
      size: 3,
      open: 3,
      hidden: 0,
      repo: 'acme/api',
      base: 'main',
      merged: undefined,
    });
  });

  test('counts a member the filters leave out as hidden, not as open', () => {
    const members = three();
    members[2].matched = false;
    expect(stackHeader(members)).toMatchObject({
      size: 3,
      open: 2,
      hidden: 1,
    });
  });

  test('says "M of N merged" only when the server reports a merge', () => {
    expect(stackHeader(three({ total: 4, merged: 1 }))).toMatchObject({
      size: 4,
      merged: { merged: 1, total: 4 },
    });
    expect(stackHeader(three({ total: 3, merged: 0 })).merged).toBeUndefined();
  });

  test("draws the worst state with the server's summed counts", () => {
    const { ci } = stackHeader(three());
    expect(ci.word).toBe('Running');
    expect(ci.count).toBe('2/4');
  });

  test('draws the state word alone when the server leaves the sum out', () => {
    const { ci } = stackHeader(three({ checks: undefined, state: 'failure' }));
    expect(ci.word).toBe('Failed');
    expect(ci.count).toBe('');
    expect(ci.fill).toBeUndefined();
  });

  test('draws the state word alone when a member has no checks', () => {
    for (const none of [undefined, { ...checks, passed: 0, running: 0 }]) {
      const members = three();
      members[1] = member(2, { checks: none, ci: 'none' });
      const { ci } = stackHeader(members);
      expect(ci.word).toBe('Running');
      expect(ci.count).toBe('');
    }
  });

  test('says Queued when every member still going only waits for a runner', () => {
    const waiting = { ...checks, passed: 0, running: 0, waiting: 2, queued: 2 };
    const members = [1, 2, 3].map((n) =>
      member(n, { checks: waiting, queuedOnly: true }, { checks: waiting }),
    );
    expect(stackHeader(members).ci.word).toBe('Queued');
  });
});
