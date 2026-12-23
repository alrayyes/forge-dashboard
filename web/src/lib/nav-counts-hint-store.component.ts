import { beforeEach, expect, test } from 'vitest';
import {
  clearNavCounts,
  endNavCountsSession,
  navCounts,
  type ServerCounts,
  seedNavCounts,
  setBranchNavCount,
  setNavCounts,
} from './nav-counts.svelte';
import {
  NAV_COUNTS_HINT_KEY,
  readNavCountsHint,
  writeNavCountsHint,
} from './nav-counts-hint';

// The last known counts are kept in the tab, so the pills draw numbers on the
// first paint of the next page and the first answer replaces them.
const part = (total: number, failed = 0) => ({
  total,
  failed,
  running: 0,
  queued: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
});
const raw: ServerCounts = {
  regular: part(3, 1),
  issues: { total: 5 },
  release: part(1),
  dependency: part(2),
  leakedSecrets: 0,
};

beforeEach(() => {
  window.sessionStorage.clear();
  clearNavCounts();
});

test('a snapshot with counts is kept for the next page and seeds it', () => {
  setNavCounts(raw, true, []);
  const kept = readNavCountsHint();
  expect(kept?.pullRequests.total).toBe(3);
  // The next page: nothing in memory, the hint in the tab.
  clearNavCounts();
  writeNavCountsHint(kept);
  expect(navCounts.value).toBeNull();
  seedNavCounts();
  expect(navCounts.value?.pullRequests).toEqual(part(3, 1));
});

test('seeding changes nothing once an answer is in', () => {
  setNavCounts(raw, true, []);
  window.sessionStorage.setItem(
    NAV_COUNTS_HINT_KEY,
    JSON.stringify({ ...navCounts.value, issues: { total: 9, failed: 0 } }),
  );
  seedNavCounts();
  expect(navCounts.value?.issues.total).toBe(5);
});

test('a first refresh still running clears the hint', () => {
  setNavCounts(raw, true, []);
  setNavCounts(raw, false, []);
  expect(navCounts.value).toBeNull();
  expect(window.sessionStorage.getItem(NAV_COUNTS_HINT_KEY)).toBeNull();
});

test('a null answer clears the hint', () => {
  setNavCounts(raw, true, []);
  setNavCounts(null, true, []);
  expect(window.sessionStorage.getItem(NAV_COUNTS_HINT_KEY)).toBeNull();
});

test('a snapshot that says nothing keeps the hint', () => {
  setNavCounts(raw, true, []);
  setNavCounts(undefined, true, []);
  expect(readNavCountsHint()?.issues.total).toBe(5);
});

test('the Branches page count is kept too', () => {
  setNavCounts(raw, true, []);
  setBranchNavCount({ total: 7, failed: 2 });
  expect(readNavCountsHint()?.branches).toEqual({ total: 7, failed: 2 });
});

test('clearing, as a 401 does, forgets the counts and the hint', () => {
  setNavCounts(raw, true, []);
  clearNavCounts();
  expect(navCounts.value).toBeNull();
  expect(window.sessionStorage.getItem(NAV_COUNTS_HINT_KEY)).toBeNull();
  seedNavCounts();
  expect(navCounts.value).toBeNull();
});

test('a read that lands after the session ended leaves no hint behind', () => {
  setNavCounts(raw, true, []);
  // The 401 arrives first, then a read that was already in flight answers.
  endNavCountsSession();
  setNavCounts(raw, true, []);
  setBranchNavCount({ total: 7, failed: 2 });
  expect(navCounts.value).toBeNull();
  expect(window.sessionStorage.getItem(NAV_COUNTS_HINT_KEY)).toBeNull();
});

test('a session that is good again keeps what it reads', () => {
  endNavCountsSession();
  seedNavCounts();
  setNavCounts(raw, true, []);
  expect(readNavCountsHint()?.issues.total).toBe(5);
});
