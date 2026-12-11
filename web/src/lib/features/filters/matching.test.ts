import { expect, test } from 'bun:test';
import type { FilterableItem } from '../../data/filterable-item.js';
import { failingFilters, matchesTitleTerm } from './matching.js';

function item(over: Partial<FilterableItem>): FilterableItem {
  return {
    title: 'Fix the login',
    number: 1884,
    milestone: null,
    ...over,
  } as FilterableItem;
}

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
