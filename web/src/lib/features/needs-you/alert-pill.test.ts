import { expect, test } from 'bun:test';
import { alertPillText } from './alert-pill.js';

test.each([
  [1, 0, undefined, '1 leaked secret'],
  [3, 0, undefined, '3 leaked secrets'],
  [0, 1, undefined, '1 vulnerability report'],
  [0, 2, undefined, '2 vulnerability reports'],
  [1, 0, '6 advisories, critical', '1 leaked secret, 6 advisories, critical'],
  [0, 1, '3 advisories, high', '1 vulnerability report, 3 advisories, high'],
  [
    2,
    1,
    '1 advisory, low',
    '2 leaked secrets, 1 vulnerability report, 1 advisory, low',
  ],
])(
  'the pill for %i secrets and %i reports over %s reads %s',
  (s, r, rest, text) => {
    expect(alertPillText({ secrets: s, reports: r }, rest)).toBe(text);
  },
);
