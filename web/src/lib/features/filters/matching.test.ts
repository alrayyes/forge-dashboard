import { beforeEach, expect, test } from 'bun:test';
import type { FilterableItem } from '../../data/filterable-item.js';
import { resetForgeCapabilities } from '../../data/forges.js';
import { failingFilters, matchesTitleTerm } from './matching.js';

function item(over: Partial<FilterableItem>): FilterableItem {
  return {
    title: 'Fix the login',
    number: 1884,
    milestone: null,
    ...over,
  } as FilterableItem;
}

// The forges a read registers are module state, and another file's would turn
// a forge pick here into All (forges.ts).
beforeEach(resetForgeCapabilities);

const inSpring = { number: 3, title: 'Spring cleanup' };

test('an issue matches the title of its milestone, whatever its own title says', () => {
  const row = item({ milestone: inSpring });
  expect(matchesTitleTerm(row, 'spring')).toBe(true);
  expect(matchesTitleTerm(row, 'cleanup')).toBe(true);
});

test('an issue in no milestone matches on title and number as before', () => {
  const row = item({ milestone: null });
  expect(matchesTitleTerm(row, 'login')).toBe(true);
  expect(matchesTitleTerm(row, 'spring')).toBe(false);
  expect(matchesTitleTerm(row, '#188')).toBe(true);
  expect(matchesTitleTerm(row, '99')).toBe(false);
});

test('a row without a milestone field matches as before', () => {
  const row = item({});
  delete row.milestone;
  expect(matchesTitleTerm(row, 'login')).toBe(true);
  expect(matchesTitleTerm(row, 'spring')).toBe(false);
});

test('a number also finds the pull request that closes or refs that issue', () => {
  const closes = item({ title: 'a', closesIssues: [{ number: 123 }] });
  const refs = item({ title: 'b', refsIssues: [{ number: 123 }] });
  for (const term of ['123', '#123', '12', ' #123 ']) {
    expect(matchesTitleTerm(closes, term)).toBe(true);
    expect(matchesTitleTerm(refs, term)).toBe(true);
  }
  expect(matchesTitleTerm(closes, '23')).toBe(false);
  expect(matchesTitleTerm(refs, '#124')).toBe(false);
});

test('a number does not match an issue the pull request only mentions', () => {
  // Not a field the filters read, so it is not on the type.
  const row = { title: 'a', mentionsIssues: [{ number: 123 }] };
  const mentions = item(row);
  expect(matchesTitleTerm(mentions, '123')).toBe(false);
});

test('words are never read as a linked issue number', () => {
  const linked = item({ title: 'a', closesIssues: [{ number: 123 }] });
  expect(matchesTitleTerm(linked, 'fix 123')).toBe(false);
  expect(matchesTitleTerm(linked, '##123')).toBe(false);
});

test('digits match a number prefix and a milestone title alike', () => {
  const sprint = { number: 2, title: 'Sprint 12' };
  expect(matchesTitleTerm(item({ number: 120, milestone: sprint }), '12')).toBe(
    true,
  );
  expect(matchesTitleTerm(item({ number: 7, milestone: sprint }), '12')).toBe(
    true,
  );
  expect(matchesTitleTerm(item({ number: 7, milestone: null }), '12')).toBe(
    false,
  );
});

test('the Milestone pick narrows issues and leaves pull requests alone', () => {
  const inV1 = item({ milestone: { number: 1, title: 'v1' } });
  const none = item({ milestone: null });
  expect(failingFilters(inV1, false, { milestone: 't:v2' }, {})).toEqual([
    'milestone',
  ]);
  expect(failingFilters(none, false, { milestone: 'none' }, {})).toEqual([]);
  expect(failingFilters(inV1, false, { milestone: 'none' }, {})).toEqual([
    'milestone',
  ]);
  expect(failingFilters(none, true, { milestone: 't:v2' }, {})).toEqual([]);
});

const stale = item({
  forge: 'github',
  repo: 'a/one',
  author: 'ryan',
  labels: [],
  createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
  housekeeping: true,
});
const everyShared = {
  forge: 'forgejo',
  repo: 'forgejo:a/two',
  title: 'nothing like it',
  author: 'github:someone',
  created: '1',
  updated: '1',
  label: 'bug',
  milestone: 't:v2',
};
const everyExtra = {
  ci: 'passing',
  merge: 'ready',
  review: 'needs-review',
  autoMerge: 'on',
  refs: 'yes',
  refBy: 'yes',
  hideDependencyDashboard: '1',
  hideTitleRegex: 'login',
};

test('a pull request names every filter that excludes it, in order', () => {
  expect(failingFilters(stale, true, everyShared, everyExtra)).toEqual([
    'forge',
    'repo',
    'title',
    'author',
    'created',
    'updated',
    'label',
    'ci',
    'merge',
    'review',
    'autoMerge',
    'refs',
  ]);
});

test('an issue names every filter that excludes it, in order', () => {
  expect(failingFilters(stale, false, everyShared, everyExtra)).toEqual([
    'forge',
    'repo',
    'title',
    'author',
    'created',
    'updated',
    'label',
    'milestone',
    'refBy',
    'hideDependencyDashboard',
    'hideTitleRegex',
  ]);
});

test('filters that let a row through name nothing', () => {
  const shared = {
    forge: 'github',
    repo: 'github:a/one',
    title: 'login',
    author: 'github:ryan',
    created: '120',
    updated: '120',
  };
  for (const isPR of [true, false])
    expect(failingFilters(stale, isPR, shared, undefined)).toEqual([]);
});

test('a forge pick that is no forge id narrows nothing', () => {
  expect(failingFilters(stale, false, { forge: 'not a forge' }, {})).toEqual(
    [],
  );
});

test('the dashboard rule leaves an ordinary issue alone', () => {
  const extra = { hideDependencyDashboard: '1' };
  expect(
    failingFilters({ ...stale, housekeeping: false }, false, {}, extra),
  ).toEqual([]);
});
