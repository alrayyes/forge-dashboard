import { afterEach, beforeEach, expect, test } from 'bun:test';
import { resetForgeCapabilities } from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture';
import type { FilterChip } from './active-filters.js';
import { causesFromChips, emptyView, pillCause } from './empty-results.js';

// What an emptied list says, and what it offers to undo (#6126).

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

const noop = () => {};

test('a lone status pill is named, as an answer', () => {
  const view = emptyView('pull requests', [pillCause('ci', 'failing', noop)]);

  expect(view.text).toBe('Nothing is failing.');
  expect(view.resets.map((r) => r.reset)).toEqual(['Show all CI states']);
});

test.each([
  ['ci', 'running', 'Nothing is running.'],
  ['ci', 'no-checks', 'Nothing is without checks.'],
  ['merge', 'conflicting', 'Nothing is conflicting.'],
  ['merge', 'behind-base', 'Nothing is behind the base branch.'],
  ['review', 'needs-review', 'Nothing needs review.'],
  ['review', 'review-requested', 'Nothing has a review requested.'],
] as const)('%s %s reads %s', (group, pick, text) => {
  expect(emptyView('pull requests', [pillCause(group, pick, noop)]).text).toBe(
    text,
  );
});

test('a forge pill names the forge', () => {
  const view = emptyView('pull requests', [pillCause('forge', 'github', noop)]);

  expect(view.text).toBe('Nothing is on GitHub.');
  expect(view.resets[0].reset).toBe('Show all forges');
});

test('nothing set says so without a reset', () => {
  const view = emptyView('issues', []);

  expect(view.text).toBe('No issues match these filters.');
  expect(view.resets).toEqual([]);
});

test('one other filter is named, with its own reset', () => {
  const cause = {
    label: 'Repo Acme/Api',
    reset: 'Clear Repo Acme/Api',
    clear: noop,
  };
  const view = emptyView('pull requests', [cause]);

  expect(view.text).toBe(
    'No pull requests match these filters: Repo Acme/Api.',
  );
  expect(view.resets).toEqual([cause]);
});

test('several filters are all named, each with its own reset', () => {
  const view = emptyView('branches', [
    pillCause('ci', 'failing', noop),
    { label: 'Search "api"', reset: 'Clear search', clear: noop },
  ]);

  expect(view.text).toBe(
    'No branches match these filters: CI Failing, Search "api".',
  );
  expect(view.resets.map((r) => r.reset)).toEqual([
    'Show all CI states',
    'Clear search',
  ]);
});

test('chips become causes: a pill group one, the rest by label', () => {
  const cleared: string[] = [];
  const chips: FilterChip[] = [
    {
      label: 'CI Failing',
      pill: { group: 'ci', pick: 'failing' },
      clear: () => cleared.push('ci'),
    },
    { label: 'Repo x', clear: () => cleared.push('repo') },
    { label: 'Drafts shown', narrows: false, clear: () => cleared.push('d') },
  ];

  const causes = causesFromChips(chips, () => null);
  for (const cause of causes) cause.clear();

  expect(causes.map((c) => c.reset)).toEqual([
    'Show all CI states',
    'Clear Repo x',
  ]);
  expect(cleared).toEqual(['ci', 'repo']);
});

test("a pill reset focuses the group's All pill", () => {
  const all = {} as HTMLElement;
  const asked: string[] = [];
  const [cause] = causesFromChips(
    [
      {
        label: 'CI Failing',
        pill: { group: 'ci', pick: 'failing' },
        clear: noop,
      },
    ],
    (group) => {
      asked.push(group);
      return all;
    },
  );

  expect(cause.focus?.()).toBe(all);
  expect(asked).toEqual(['ci']);
});
