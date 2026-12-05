import { expect, test } from 'bun:test';
import { dashboardBody } from '../tests/dashboard-body-helper';

// The helper every mocked dashboard body goes through.

test('counts the issues that are not housekeeping', () => {
  const body = dashboardBody({
    issues: [{ housekeeping: false }, { housekeeping: true }, {}],
  });
  expect(body.openIssueCount).toBe(2);
});

test('is zero with no issues', () => {
  expect(dashboardBody({}).openIssueCount).toBe(0);
});

test('keeps a count the spec states', () => {
  const body = dashboardBody({ issues: [{}], openIssueCount: 7 });
  expect(body.openIssueCount).toBe(7);
});
