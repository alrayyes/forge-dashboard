import { describe, expect, test } from 'bun:test';
import {
  branchesTabCount,
  deploymentsTabCount,
  scheduledTabCount,
} from './branch-tab-counts';
import type { DeploymentBranch } from './features/deployments/index.js';
import type { ScheduledRow } from './features/scheduled-runs/index.js';

const row = (
  status: string | null,
  extra: Partial<ScheduledRow> = {},
): ScheduledRow =>
  ({
    state: 'active',
    missed: null,
    lastRun: status ? { status } : null,
    lastRunStatus: status ? 'run' : 'none',
    ...extra,
  }) as ScheduledRow;

const branch = (...environments: object[]): DeploymentBranch =>
  ({
    forge: 'github',
    fullName: 'acme/shop',
    url: 'https://example.test',
    environments: { historyComplete: true, items: environments },
  }) as unknown as DeploymentBranch;

const attempt = (state: string) => ({
  name: state,
  attempt: { state, sha: 'd98f3c2' },
});
const finished = (state: string) => ({
  name: state,
  live: { sha: 'd98f3c2' },
  finished: { state, sha: 'd98f3c2' },
});

describe('the Branches tab', () => {
  test('keeps the failed, running, queued and held branches only', () => {
    expect(
      branchesTabCount({
        total: 20,
        failed: 2,
        failedRunning: 1,
        running: 3,
        queued: 1,
        queuedStarted: 1,
        awaitingApproval: 1,
        passed: 9,
        cancelled: 2,
        unknown: 1,
        none: 1,
      }),
    ).toEqual({
      total: 7,
      failed: 2,
      failedRunning: 1,
      running: 3,
      queued: 1,
      queuedStarted: 1,
      awaitingApproval: 1,
    });
  });

  test('has no count when every branch passes', () => {
    expect(branchesTabCount({ total: 3, failed: 0, passed: 3 })).toBeNull();
  });
});

describe('the Scheduled runs tab', () => {
  test('counts its rows by the state each one shows', () => {
    expect(
      scheduledTabCount([
        row('failure'),
        row('running'),
        row('queued'),
        row('awaitingApproval'),
        row('success'),
        row('cancelled'),
        row(null),
        row('success', { missed: {} as ScheduledRow['missed'] }),
        row('failure', { state: 'disabledInactivity' }),
      ]),
    ).toEqual({
      total: 6,
      failed: 1,
      running: 1,
      queued: 1,
      awaitingApproval: 1,
      missed: 1,
      turnedOff: 1,
    });
  });

  test('leaves out a workflow somebody turned off', () => {
    expect(
      scheduledTabCount([row('failure', { state: 'disabledManually' })]),
    ).toBeNull();
  });
});

describe('the Deployments tab', () => {
  test('counts one per environment by the state its row shows', () => {
    expect(
      deploymentsTabCount([
        branch(
          finished('failed'),
          attempt('running'),
          attempt('waiting'),
          attempt('approval'),
          finished('success'),
        ),
        { ...branch(), environments: undefined },
      ]),
    ).toEqual({
      total: 4,
      failed: 1,
      running: 1,
      queued: 1,
      awaitingApproval: 1,
    });
  });

  test('has no count when everything is deployed', () => {
    expect(deploymentsTabCount([branch(finished('success'))])).toBeNull();
  });
});
