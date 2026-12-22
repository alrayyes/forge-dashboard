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
    expect(alertPillText({ secrets: s, reports: r, code: 0 }, rest)).toBe(text);
  },
);

test.each([
  [1, undefined, '1 code scanning alert'],
  [4, undefined, '4 code scanning alerts'],
  [2, '3 advisories, high', '2 code scanning alerts, 3 advisories, high'],
])('the pill for %i code scanning alerts over %s reads %s', (n, rest, text) => {
  expect(alertPillText({ secrets: 0, reports: 0, code: n }, rest)).toBe(text);
});

test('code scanning alerts come after secrets and reports', () => {
  expect(alertPillText({ secrets: 1, reports: 1, code: 2 }, '1 advisory')).toBe(
    '1 leaked secret, 1 vulnerability report, 2 code scanning alerts, 1 advisory',
  );
});
