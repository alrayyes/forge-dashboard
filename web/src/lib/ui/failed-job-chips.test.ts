import { expect, test } from 'bun:test';
import { failedJobChips } from './failed-job-chips';

test('up to three failed jobs are chips and nothing is left over', () => {
  expect(failedJobChips(['a', 'b', 'c'])).toEqual({
    chips: ['a', 'b', 'c'],
    more: 0,
  });
});

test('the jobs past the third are counted, not named', () => {
  expect(failedJobChips(['a', 'b', 'c', 'd', 'e'])).toEqual({
    chips: ['a', 'b', 'c'],
    more: 2,
  });
});

test('no failed jobs, no chips', () => {
  expect(failedJobChips([])).toEqual({ chips: [], more: 0 });
});

test('a matched job moves in among the shown ones, in its own order', () => {
  expect(
    failedJobChips(['a', 'b', 'c', 'd', 'e'], (job) => job === 'e'),
  ).toEqual({ chips: ['a', 'b', 'e'], more: 2 });
});

test('every matched job shows, however many', () => {
  expect(
    failedJobChips(['a', 'x1', 'x2', 'x3', 'x4'], (job) => job[0] === 'x'),
  ).toEqual({ chips: ['x1', 'x2', 'x3', 'x4'], more: 1 });
});
