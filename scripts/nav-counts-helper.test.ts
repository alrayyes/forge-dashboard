/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { navCountsFor, navFactsFor } from '../tests/nav-counts-helper';

// The helper adds up the generated table. A pull request with no checks has
// its own number (#3241), so the sum has to carry it, and every page's four
// numbers start at zero.

test('a pull request without checks raises noChecks, not a number that is missing (#3241)', () => {
  const counts = navCountsFor([{ ci: 'none' }, { ci: 'failure' }], 0);

  expect(counts.pullRequests).toEqual({
    total: 2,
    running: 0,
    queued: 0,
    failed: 1,
    passed: 0,
    cancelled: 0,
    noChecks: 1,
    awaitingApproval: 0,
    behindBase: 0,
    inConflict: 0,
  });
  expect(counts.bots.noChecks).toBe(0);
  expect(counts.releases.noChecks).toBe(0);
});

// Behind and conflict are facts beside the parts, not parts of the total
// (#4656). Any kind of pull request that is behind its base with something left
// to merge and CI that isn't failing raises behindBase on its own page; one in
// conflict raises inConflict at any CI state. A draft or hidden one raises
// neither, and an empty one never raises behindBase.

test('a pull request behind its base raises behindBase beside its CI part (#4656)', () => {
  const counts = navCountsFor(
    [
      { kind: 'dependency', ci: 'success', behindBase: true },
      { kind: 'regular', ci: 'pending', behindBase: true },
      { kind: 'release', ci: 'none', behindBase: true },
    ],
    0,
  );

  expect(counts.bots).toEqual({
    total: 1,
    running: 0,
    queued: 0,
    failed: 0,
    passed: 1,
    cancelled: 0,
    noChecks: 0,
    awaitingApproval: 0,
    behindBase: 1,
    inConflict: 0,
  });
  expect(counts.pullRequests.running).toBe(1);
  expect(counts.pullRequests.behindBase).toBe(1);
  expect(counts.releases.behindBase).toBe(1);
});

test('a draft, failing, hidden or empty pull request behind its base counts no behindBase (#4656)', () => {
  const counts = navCountsFor(
    [
      { kind: 'dependency', ci: 'success', behindBase: true, draft: true },
      { kind: 'dependency', ci: 'failure', behindBase: true },
      { kind: 'dependency', ci: 'success', behindBase: true, hidden: true },
      { kind: 'dependency', ci: 'success', behindBase: true, empty: true },
    ],
    0,
  );

  expect(counts.bots.behindBase).toBe(0);
});

test('a pull request in conflict raises inConflict at any CI state, unless a draft or hidden (#4656)', () => {
  const counts = navCountsFor(
    [
      { ci: 'failure', conflicting: true },
      { ci: 'success', mergeStatus: 'conflicting' },
      { ci: 'success', conflicting: true, draft: true },
      { ci: 'success', conflicting: true, hidden: true },
      { kind: 'release', ci: 'success' },
    ],
    0,
  );

  expect(counts.pullRequests.inConflict).toBe(2);
  expect(counts.pullRequests.total).toBe(2);
  expect(counts.releases.inConflict).toBe(0);
});

test('the chip and the nav facts of one pull request come from the same table (#4656)', () => {
  expect(
    navFactsFor({ kind: 'dependency', ci: 'success', behindBase: true }),
  ).toEqual({ greenBehindBase: true, navBehind: true, navConflict: false });
  expect(
    navFactsFor({ kind: 'regular', ci: 'pending', behindBase: true }),
  ).toEqual({ greenBehindBase: false, navBehind: true, navConflict: false });
});

test('a cancelled pull request raises cancelled and sits in its own part (#3967)', () => {
  const counts = navCountsFor([{ ci: 'cancelled' }, { ci: 'failure' }], 0);

  expect(counts.pullRequests).toEqual({
    total: 2,
    running: 0,
    queued: 0,
    failed: 1,
    passed: 0,
    cancelled: 1,
    noChecks: 0,
    awaitingApproval: 0,
    behindBase: 0,
    inConflict: 0,
  });
});
