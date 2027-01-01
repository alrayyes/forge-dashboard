/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { emptyView } from './features/filters/index.js';
import { branchCauses } from './features/main-branches';
import {
  applyFilter,
  chipCounts,
  DEFAULT_FILTER,
  filterFromState,
  filterToState,
  isFiltered,
  type MainBranch,
} from './main-branches';

// The Failed deployment pick in the Release group (#8052).

const row = (name: string, states: string[] = []): MainBranch =>
  ({
    forge: 'github',
    fullName: name,
    failingJobs: [],
    status: 'passed',
    deployments: states.map((state, i) => ({
      environment: `env${i}`,
      state,
    })),
  }) as unknown as MainBranch;

describe('the Failed deployment filter', () => {
  const rows = [
    row('demo/api', ['success', 'failed']),
    row('demo/web', ['success']),
    row('demo/cli'),
  ];
  const failed = { ...DEFAULT_FILTER, release: 'failed' as const };

  test('keeps the rows with a failed deployment', () => {
    expect(applyFilter(rows, failed).map((b) => b.fullName)).toEqual([
      'demo/api',
    ]);
  });

  test('counts as a set filter', () => {
    expect(isFiltered(failed)).toBe(true);
  });

  test('its chips count the rows the other filters keep', () => {
    expect(chipCounts(rows, failed).release).toEqual({
      all: 3,
      unreleased: 0,
      failed: 1,
    });
  });

  test('is kept with the saved filters', () => {
    expect(filterFromState(filterToState(failed)).release).toBe('failed');
  });

  test('has its own reset when it leaves nothing', () => {
    const noop = () => {};
    const view = emptyView(
      'branches',
      branchCauses(failed, false, {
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
      }),
    );

    expect([view.text, view.resets.map((r) => r.reset)]).toEqual([
      'Nothing has a failed deployment.',
      ['Show any release state'],
    ]);
  });
});
