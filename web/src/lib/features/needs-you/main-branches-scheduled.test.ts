/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { MainBranch } from '#lib/main-branches.js';
import {
  failedScheduledRuns,
  inactiveSchedules,
  missedScheduledRuns,
} from './main-branches-scheduled';

// Failed scheduled runs for Needs you (#8760).

const run = (workflow: string, over: Record<string, unknown> = {}) => ({
  workflow,
  name: `Name of ${workflow}`,
  url: 'https://example.com/run/9',
  commit: 'd98f3c2',
  finishedAt: '2026-12-26T03:00:00Z',
  hideId: `hide-${workflow}`,
  ...over,
});
const byHand = {
  id: 12,
  status: 'success' as const,
  url: 'https://example.com/run/12',
  commit: 'd98f3c2',
  startedAt: '2026-12-26T09:00:00Z',
  finishedAt: '2026-12-26T09:05:00Z',
  branch: 'main',
};
const repo = (fullName: string, scheduledFailures?: unknown[]) =>
  ({ forge: 'github', fullName, scheduledFailures }) as unknown as MainBranch;

describe('failed scheduled runs', () => {
  test('lists one per workflow, from every row that has any', () => {
    const list = failedScheduledRuns([
      repo('demo/ok'),
      repo('demo/gadgets', [run('nightly.yml'), run('weekly.yml')]),
      repo('demo/tools', [run('mirror.yml')]),
    ]);

    expect(list.map((r) => [r.fullName, r.workflow])).toEqual([
      ['demo/gadgets', 'nightly.yml'],
      ['demo/gadgets', 'weekly.yml'],
      ['demo/tools', 'mirror.yml'],
    ]);
  });

  test('says what failed, when, where the run is and how it hides', () => {
    const [r] = failedScheduledRuns([
      repo('demo/gadgets', [
        run('nightly.yml', {
          hidden: true,
          hiddenUntil: '2027-01-02T03:00:00Z',
          lastRunByHand: byHand,
        }),
      ]),
    ]);

    expect(r).toEqual({
      forge: 'github',
      fullName: 'demo/gadgets',
      workflow: 'nightly.yml',
      name: 'Name of nightly.yml',
      at: '2026-12-26T03:00:00Z',
      url: 'https://example.com/run/9',
      hideId: 'hide-nightly.yml',
      commit: 'd98f3c2',
      hidden: true,
      hiddenUntil: '2027-01-02T03:00:00Z',
      lastRunByHand: byHand,
    });
  });

  test('keeps a run link that is an http(s) address only', () => {
    const bad = run('nightly.yml', { url: 'javascript:alert(1)' });

    expect(
      failedScheduledRuns([repo('demo/gadgets', [bad])])[0].url,
    ).toBeNull();
  });
});

// Scheduled workflows that stopped starting runs (#9057).
const missed = (over: Record<string, unknown> = {}) => ({
  workflow: 'backups.yml',
  name: 'Check the backups',
  url: 'https://example.com/workflow/backups',
  state: 'unknown',
  lastRunAt: null,
  firstDueAt: '2026-12-26T02:00:00Z',
  dueCount: 2,
  hideId: 'm1',
  runByHand: { available: true },
  lastRunByHand: null,
  ...over,
});

describe('missed scheduled runs', () => {
  const rows = (...list: unknown[]) => [
    {
      forge: 'forgejo',
      fullName: 'demo/web',
      branch: 'trunk',
      missedSchedules: list,
    } as unknown as MainBranch,
  ];

  test('lists one per workflow with the branch to run it on', () => {
    expect(missedScheduledRuns(rows(missed()))).toEqual([
      {
        forge: 'forgejo',
        fullName: 'demo/web',
        branch: 'trunk',
        workflow: 'backups.yml',
        name: 'Check the backups',
        url: 'https://example.com/workflow/backups',
        state: 'unknown',
        firstDueAt: '2026-12-26T02:00:00Z',
        dueCount: 2,
        lastRunAt: null,
        lastRunUrl: null,
        runByHand: { available: true },
        lastRunByHand: null,
        hideId: 'm1',
        hidden: undefined,
        hiddenUntil: undefined,
      },
    ]);
  });

  test('carries when the last run was and where it is', () => {
    const [r] = missedScheduledRuns(
      rows(
        missed({
          lastRunAt: '2026-12-25T02:00:00Z',
          lastRunUrl: 'https://example.com/run/7',
        }),
      ),
    );

    expect([r.lastRunAt, r.lastRunUrl]).toEqual([
      '2026-12-25T02:00:00Z',
      'https://example.com/run/7',
    ]);
  });

  test('keeps a last run link that is an http(s) address only', () => {
    const [r] = missedScheduledRuns(
      rows(missed({ lastRunUrl: 'javascript:alert(1)' })),
    );

    expect(r.lastRunUrl).toBeNull();
  });

  test('keeps a workflow link that is an http(s) address only', () => {
    expect(
      missedScheduledRuns(rows(missed({ url: 'javascript:alert(1)' })))[0].url,
    ).toBeNull();
  });
});

// Schedules GitHub turned off for inactivity (#9058).
describe('inactive schedules', () => {
  const rows = (url: string) => [
    {
      forge: 'github',
      fullName: 'demo/web',
      inactiveSchedules: [
        {
          workflow: 'links.yml',
          name: 'Check for broken links',
          url,
          hideId: 'i1',
        },
      ],
    } as unknown as MainBranch,
  ];

  test('lists one per workflow with its link', () => {
    expect(inactiveSchedules(rows('https://example.com/links'))).toEqual([
      {
        forge: 'github',
        fullName: 'demo/web',
        workflow: 'links.yml',
        name: 'Check for broken links',
        url: 'https://example.com/links',
        hideId: 'i1',
        hidden: undefined,
        hiddenUntil: undefined,
      },
    ]);
  });

  test('keeps a workflow link that is an http(s) address only', () => {
    expect(inactiveSchedules(rows('javascript:alert(1)'))[0].url).toBeNull();
  });
});
