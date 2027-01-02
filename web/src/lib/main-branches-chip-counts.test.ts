/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import {
  applyFilter,
  chipCounts,
  DEFAULT_FILTER,
  type MainBranch,
  type MainBranchFilter,
  statusCount,
} from './main-branches';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// Each filter group's chips count the rows the other filters keep, so a chip
// reads what choosing it shows (#5540).
// https://github.com/alrayyes/forge-dashboard/issues/5540

function row(
  fullName: string,
  status: MainBranch['status'],
  forge: string,
  advisories?: number,
): MainBranch {
  return {
    forge,
    fullName,
    branch: 'main',
    status,
    commit: null,
    failingJobs: [],
    advisories:
      advisories === undefined
        ? undefined
        : { state: 'known', count: advisories },
  } as unknown as MainBranch;
}

const ROWS = [
  row('acme/ingress', 'failed', 'github', 2),
  row('infra/homelab', 'failed', 'forgejo', 0),
  row('acme/builder', 'running', 'github', 0),
  row('acme/auth', 'passed', 'github', 1),
  row('infra/billing', 'passed', 'forgejo'),
  row('infra/wiki', 'none', 'forgejo', 3),
];

const counted = (filter: Partial<MainBranchFilter>) =>
  chipCounts(ROWS, { ...DEFAULT_FILTER, ...filter });

describe('chipCounts', () => {
  test('with no filter every group counts every row', () => {
    const { status, forge, advisories } = counted({});

    expect(status).toMatchObject({ total: 6, failed: 2, passed: 2 });
    expect(forge).toEqual({ all: 6, github: 3, forgejo: 3 });
    expect(advisories).toEqual({
      all: 6,
      leaked: 0,
      has: 3,
      none: 2,
      unknown: 1,
    });
  });

  test('the status counts follow the forge, All included', () => {
    const { status } = counted({ forge: 'forgejo' });

    expect(status).toMatchObject({
      total: 3,
      failed: 1,
      passed: 1,
      running: 0,
      none: 1,
    });
  });

  test('the forge counts follow the status, All included', () => {
    expect(counted({ status: 'passed' }).forge).toEqual({
      all: 2,
      github: 1,
      forgejo: 1,
    });
  });

  test('the search narrows every group', () => {
    const { status, forge, advisories } = counted({ query: 'infra' });

    expect(status).toMatchObject({ total: 3, failed: 1, running: 0 });
    expect(forge).toEqual({ all: 3, github: 0, forgejo: 3 });
    expect(advisories).toEqual({
      all: 3,
      leaked: 0,
      has: 1,
      none: 1,
      unknown: 1,
    });
  });

  test('the advisory choice narrows the status and forge counts', () => {
    const { status, forge } = counted({ advisories: 'has' });

    expect(status).toMatchObject({ total: 3, failed: 1, passed: 1, none: 1 });
    expect(forge).toEqual({ all: 3, github: 2, forgejo: 1 });
  });

  test('the advisory counts follow the status and the forge', () => {
    expect(counted({ status: 'failed', forge: 'forgejo' }).advisories).toEqual({
      all: 1,
      leaked: 0,
      has: 0,
      none: 1,
      unknown: 0,
    });
  });

  test("a group's own choice does not narrow its counts", () => {
    const own = { status: 'failed', forge: 'forgejo', advisories: 'has' };
    const filter = own as MainBranchFilter;

    expect(counted({ status: filter.status }).status.total).toBe(6);
    expect(counted({ forge: filter.forge }).forge.all).toBe(6);
    expect(counted({ advisories: filter.advisories }).advisories.all).toBe(6);
  });

  test('every chip counts the rows choosing it shows, whatever else is on', () => {
    const filter: MainBranchFilter = {
      status: 'failed',
      forge: 'forgejo',
      needs: 'all',
      advisories: 'none',
      release: 'all',
      query: 'a',
      author: '',
      committed: '',
      package: 'all',
    };
    const counts = chipCounts(ROWS, filter);
    const shown = (choice: Partial<MainBranchFilter>) =>
      applyFilter(ROWS, { ...filter, ...choice }).length;

    for (const key of ['all', 'failed', 'passed', 'running', 'none'] as const)
      expect(statusCount(counts.status, key)).toBe(shown({ status: key }));
    for (const key of ['all', 'github', 'forgejo'])
      expect(counts.forge[key]).toBe(shown({ forge: key }));
    for (const key of ['all', 'has', 'none'] as const)
      expect(counts.advisories[key]).toBe(shown({ advisories: key }));
  });
});
