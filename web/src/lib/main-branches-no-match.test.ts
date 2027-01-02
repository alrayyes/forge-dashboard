/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import { emptyView } from './features/filters/index.js';
import { branchCauses } from './features/main-branches';
import { DEFAULT_FILTER, type MainBranchFilter } from './main-branches';

// What the Branches page says when its filters leave no branch (#6126).

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

const noop = () => {};
const clears = {
  status: noop,
  forge: noop,
  needs: noop,
  advisories: noop,
  release: noop,
  query: noop,
  author: noop,
  committed: noop,
  package: noop,
  polling: noop,
};
const say = (set: Partial<MainBranchFilter>, onlyPolling = false) =>
  emptyView(
    'branches',
    branchCauses({ ...DEFAULT_FILTER, ...set }, onlyPolling, clears),
  );

test('nothing set names nothing', () => {
  expect(say({}).resets).toEqual([]);
});

test.each([
  ['failed', 'Nothing is failing.'],
  ['passed', 'Nothing is passing.'],
  ['running', 'Nothing is running.'],
  ['queued', 'Nothing is queued.'],
  ['awaiting_approval', 'Nothing is waiting for approval.'],
  ['none', 'Nothing is without a pipeline.'],
] as const)('a lone %s pick reads %s', (status, text) => {
  const view = say({ status });

  expect(view.text).toBe(text);
  expect(view.resets.map((r) => r.reset)).toEqual(['Show all statuses']);
});

test('a lone forge pick names the forge', () => {
  const view = say({ forge: 'github' });

  expect(view.text).toBe('Nothing is on GitHub.');
  expect(view.resets[0].reset).toBe('Show all forges');
});

test('advisories and search have their own reset', () => {
  expect(say({ advisories: 'has' }).resets[0].reset).toBe('Show any alerts');
  const view = say({ query: 'api' });
  expect(view.text).toBe('No branches match these filters: Search "api".');
  expect(view.resets[0].reset).toBe('Clear search');
});

test('the unknown advisories pick is named for what it is', () => {
  const view = say({ advisories: 'unknown' });

  expect(view.text).toBe('Nothing has unknown alerts.');
  expect(view.resets[0].reset).toBe('Show any alerts');
});

test('several picks are all named, each with its reset', () => {
  const view = say({ status: 'failed', query: 'api' }, true);

  expect(view.text).toBe(
    'No branches match these filters: Status Failing, Search "api", Only repos on a schedule.',
  );
  expect(view.resets.map((r) => r.reset)).toEqual([
    'Show all statuses',
    'Clear search',
    'Show all repos',
  ]);
});

test('each reset clears only its own filter', () => {
  const cleared: string[] = [];
  const causes = branchCauses(
    { ...DEFAULT_FILTER, status: 'failed', forge: 'github' },
    false,
    {
      status: () => cleared.push('status'),
      forge: () => cleared.push('forge'),
      needs: noop,
      advisories: noop,
      release: noop,
      query: noop,
      author: noop,
      committed: noop,
      package: noop,
      polling: noop,
    },
  );

  causes[1].clear();

  expect(cleared).toEqual(['forge']);
});

test('the author and commit date picks are named, each with its reset', () => {
  const view = say({ author: 'github:ann', committed: '1440' });

  expect(view.text).toBe(
    'No branches match these filters: Author ann, Committed < 24 hours.',
  );
  expect(view.resets.map((r) => r.reset)).toEqual([
    'Show all authors',
    'Show any commit date',
  ]);
});
