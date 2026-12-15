/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  behindChipFacts,
  dropsBehindMerge,
  fixRequestedIn,
  showsBehindChip,
  showsBehindPill,
  showsBehindStatus,
} from './behind-signals';

const behindRow = {
  outOfDate: true,
  conflictShown: false,
  chipSaysBehind: false,
  blockSaysBehind: false,
};

describe('showsBehindPill (the pop-up)', () => {
  test('the Behind the base branch block drops the pill (#4655)', () => {
    expect(showsBehindPill({ ...behindRow, blockSaysBehind: true })).toBe(
      false,
    );
  });

  test('a behind pull request with nothing else saying it draws the pill', () => {
    expect(showsBehindPill(behindRow)).toBe(true);
  });

  test("the header's Behind chip drops the pill (#4655)", () => {
    expect(showsBehindPill({ ...behindRow, chipSaysBehind: true })).toBe(false);
  });

  test('a confirmed conflict drops the pill (#4531)', () => {
    expect(showsBehindPill({ ...behindRow, conflictShown: true })).toBe(false);
  });

  test('a pull request the server does not call out of date never draws it', () => {
    expect(showsBehindPill({ ...behindRow, outOfDate: false })).toBe(false);
  });
});

describe('showsBehindChip (the row, #4578)', () => {
  const row = { settled: false, rebaseRequested: false, queued: false };

  test('a behind row draws the chip', () => {
    expect(showsBehindChip(row)).toBe(true);
  });

  test('a requested rebase drops it, and a timed-out one brings it back', () => {
    expect(showsBehindChip({ ...row, rebaseRequested: true })).toBe(false);
    expect(showsBehindChip({ ...row, rebaseRequested: false })).toBe(true);
  });

  test('a fix queued for the reset drops it', () => {
    expect(showsBehindChip({ ...row, queued: true })).toBe(false);
  });

  test('a merged or closed row drops it', () => {
    expect(showsBehindChip({ ...row, settled: true })).toBe(false);
  });
});

describe('showsBehindStatus', () => {
  test('a row draws no behind block, requested or not', () => {
    expect(showsBehindStatus('behind', true)).toBe(false);
  });

  test('the pop-up keeps the block', () => {
    expect(showsBehindStatus('behind', false)).toBe(true);
  });

  test('other statuses are never hidden', () => {
    expect(showsBehindStatus('ci_pending', true)).toBe(true);
    expect(showsBehindStatus(undefined, true)).toBe(true);
  });
});

describe('fixRequestedIn', () => {
  test('a bot rebase or an Update branch request counts', () => {
    expect(
      fixRequestedIn(
        () => true,
        () => false,
      )({} as PullRequestItem),
    ).toBe(true);
    expect(
      fixRequestedIn(
        () => false,
        () => true,
      )({} as PullRequestItem),
    ).toBe(true);
  });

  test('neither request is no request', () => {
    expect(
      fixRequestedIn(
        () => false,
        () => false,
      )({} as PullRequestItem),
    ).toBe(false);
  });
});

describe('dropsBehindMerge (#4532)', () => {
  test('a row waiting on its own update request drops the locked Merge', () => {
    expect(dropsBehindMerge('behind', true, true)).toBe(true);
  });

  test('the pop-up keeps the locked Merge', () => {
    expect(dropsBehindMerge('behind', true, false)).toBe(false);
  });

  test('a behind row with no request keeps it', () => {
    expect(dropsBehindMerge('behind', false, true)).toBe(false);
  });

  test('a conflict or draft keeps its locked Merge whatever was asked', () => {
    expect(dropsBehindMerge('conflict', true, true)).toBe(false);
    expect(dropsBehindMerge('draft', true, true)).toBe(false);
  });
});

describe('behindChipFacts', () => {
  const item = (over: Record<string, unknown> = {}) =>
    ({
      forge: 'github',
      repo: 'o/r',
      number: 1,
      ci: 'success',
      mergeStatus: 'mergeable',
      behind: true,
      baseBranch: 'main',
      ...over,
    }) as unknown as PullRequestItem;
  const loud = { settled: false, rebaseRequested: false, queued: false };

  test('names the base and says the general next step', () => {
    expect(behindChipFacts(item(), loud, 'why')).toEqual({
      label: 'Behind main',
      text: 'Behind main. Bring it up to date to unlock Merge.',
      id: 'why',
    });
  });

  test("takes the server's next step when it has one", () => {
    const next = 'Use Update branch. Auto-update skips this one.';
    expect(
      behindChipFacts(
        item({ status: { code: 'behind', message: 'x', next } }),
        loud,
        'why',
      )?.text,
    ).toBe(`Behind main. ${next}`);
  });

  test.each([{ settled: true }, { rebaseRequested: true }, { queued: true }])(
    'is left out when the row already says it %o',
    (quiet) => {
      expect(
        behindChipFacts(item(), { ...loud, ...quiet }, 'why'),
      ).toBeUndefined();
    },
  );

  test('is left out when the row is not behind', () => {
    expect(
      behindChipFacts(item({ behind: false }), loud, 'why'),
    ).toBeUndefined();
  });
});
