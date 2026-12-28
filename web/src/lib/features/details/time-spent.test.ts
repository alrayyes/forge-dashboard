import { describe, expect, test } from 'bun:test';
import { timeSpentText } from './time-spent.js';

describe('time spent on an issue', () => {
  test.each([undefined, 0])('nothing is said for %p', (seconds) => {
    expect(timeSpentText(seconds)).toBeNull();
  });

  test.each([
    [1, 'Under 1m', 'Under 1 minute'],
    [59, 'Under 1m', 'Under 1 minute'],
    [60, '1m', '1 minute'],
    [3600, '1h', '1 hour'],
    [3660, '1h 1m', '1 hour 1 minute'],
    [19_200, '5h 20m', '5 hours 20 minutes'],
    [466_500, '129h 35m', '129 hours 35 minutes'],
  ])('%p seconds', (seconds, short, spoken) => {
    expect(timeSpentText(seconds)).toEqual({ short, spoken });
  });
});
