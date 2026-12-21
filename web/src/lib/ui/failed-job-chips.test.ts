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
