/// <reference types="bun" />
import { expect, test } from 'bun:test';
import {
  applyFilter,
  chipCounts,
  DEFAULT_FILTER,
  filterFromState,
  type MainBranch,
  offeredAdvisories,
  withAlerts,
} from './main-branches';

// The Branches "Alerts" filter counts every kind of alert a row has, not only
// advisories (#8044).

const row = (fullName: string, count?: number): MainBranch =>
  ({
    forge: 'github',
    fullName,
    branch: 'main',
    status: 'passed',
    failingJobs: [],
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
    ...(count === undefined ? {} : { advisories: { state: 'known', count } }),
  }) as unknown as MainBranch;

const of = (fullName: string) => ({ forge: 'github', fullName });

const ROWS = [
  row('acme/leaky', 0),
  row('acme/reported', 0),
  row('acme/scanned'),
  row('acme/advised', 2),
  row('acme/clean', 0),
  row('acme/unsure'),
];

const rows = withAlerts(ROWS, {
  secrets: [of('acme/leaky')],
  reports: [of('acme/reported')],
  code: [of('acme/scanned')],
});

const names = (advisories: 'leaked' | 'has' | 'none' | 'unknown') =>
  applyFilter(rows, { ...DEFAULT_FILTER, advisories }).map((b) => b.fullName);

test('Leaked secret keeps the rows with a leaked secret', () => {
  expect(names('leaked')).toEqual(['acme/leaky']);
});

test('Has alerts keeps a row with any kind of alert', () => {
  expect(names('has')).toEqual([
    'acme/leaky',
    'acme/reported',
    'acme/scanned',
    'acme/advised',
  ]);
});

test('No alerts and Unknown leave out every row with an alert', () => {
  expect(names('none')).toEqual(['acme/clean']);
  expect(names('unknown')).toEqual(['acme/unsure']);
});

test('each choice counts its rows', () => {
  expect(chipCounts(rows, DEFAULT_FILTER).advisories).toEqual({
    all: 6,
    leaked: 1,
    has: 4,
    none: 1,
    unknown: 1,
  });
});

test('Leaked secret is offered only when a row has one', () => {
  expect(offeredAdvisories(rows, DEFAULT_FILTER).has('leaked')).toBe(true);
  expect(offeredAdvisories(ROWS, DEFAULT_FILTER).has('leaked')).toBe(false);
});

test('rows are not narrowed by leaked secrets before they are read', () => {
  const unread = withAlerts(ROWS, { secrets: null, reports: [], code: [] });
  expect(
    applyFilter(unread, { ...DEFAULT_FILTER, advisories: 'leaked' }),
  ).toHaveLength(ROWS.length);
});

test('a saved Leaked secret choice is read back', () => {
  expect(filterFromState({ advisories: 'leaked' }).advisories).toBe('leaked');
});
