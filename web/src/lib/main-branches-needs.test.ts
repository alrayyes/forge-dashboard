/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import { emptyView } from './features/filters/index.js';
import { branchCauses } from './features/main-branches';
import {
  applyFilter,
  branchChoiceGroups,
  chipCounts,
  DEFAULT_FILTER,
  filterFromState,
  filterToState,
  isFiltered,
  type MainBranch,
  type MainBranchFilter,
} from './main-branches';

// The "Needs you" filter of the Branches page (#8877).

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

const row = (fullName: string, more: Partial<MainBranch> = {}) =>
  ({
    forge: 'forgejo',
    fullName,
    branch: 'main',
    status: 'passed',
    commit: null,
    failingJobs: [],
    ...more,
  }) as MainBranch;

const failed = (hidden: boolean) =>
  ({
    deployments: [
      { environment: 'production', state: 'failed', hideId: 'd', hidden },
    ],
  }) as unknown as Partial<MainBranch>;

const ROWS = [
  row('sandbox/dotfiles', failed(false)),
  row('sandbox/hidden', failed(true)),
  row('sandbox/nightly', {
    forge: 'github',
    scheduledFailures: [{ workflow: 'nightly', url: '' }],
  } as unknown as Partial<MainBranch>),
  row('sandbox/quiet', { leakedSecrets: 1 }),
];

const waiting = (hidden: boolean) =>
  ({
    approval: { hideId: 'a', hidden, runs: [{ deployment: true }] },
  }) as unknown as Partial<MainBranch>;

test('keeps a row with a waiting approval, a hidden one aside', () => {
  const rows = [
    row('sandbox/waiting', { forge: 'github', ...waiting(false) }),
    row('sandbox/put-away', { forge: 'github', ...waiting(true) }),
  ];

  expect(names(applyFilter(rows, picked))).toEqual(['sandbox/waiting']);
});

test('keeps a row with a waiting deployment, a hidden one aside', () => {
  const deploying = (hidden: boolean) =>
    ({
      forge: 'github',
      deploymentApprovals: [
        { hideId: 'd', hidden, runs: [{ deployment: true }] },
      ],
    }) as unknown as Partial<MainBranch>;
  const rows = [
    row('sandbox/deploying', deploying(false)),
    row('sandbox/put-away', deploying(true)),
  ];

  expect(names(applyFilter(rows, picked))).toEqual(['sandbox/deploying']);
});

test('keeps a row with a missed scheduled run, a hidden one aside', () => {
  const missing = (hidden: boolean) =>
    ({
      forge: 'github',
      missedSchedules: [{ workflow: 'backups.yml', hideId: 'm', hidden }],
    }) as unknown as Partial<MainBranch>;
  const rows = [
    row('sandbox/missing', missing(false)),
    row('sandbox/put-away', missing(true)),
  ];

  expect(names(applyFilter(rows, picked))).toEqual(['sandbox/missing']);
});

test('keeps a row with a turned-off schedule, a hidden one aside', () => {
  const off = (hidden: boolean) =>
    ({
      forge: 'github',
      inactiveSchedules: [{ workflow: 'links.yml', hideId: 'i', hidden }],
    }) as unknown as Partial<MainBranch>;
  const rows = [
    row('sandbox/off', off(false)),
    row('sandbox/put-away', off(true)),
  ];

  expect(names(applyFilter(rows, picked))).toEqual(['sandbox/off']);
});

const picked: MainBranchFilter = { ...DEFAULT_FILTER, needs: 'you' };
const names = (list: MainBranch[]) => list.map((b) => b.fullName);

test('keeps the rows with the mark, a hidden failure and a leak aside', () => {
  expect(names(applyFilter(ROWS, picked))).toEqual([
    'sandbox/dotfiles',
    'sandbox/nightly',
  ]);
  expect(isFiltered(picked)).toBe(true);
});

test('the chips count with and without it', () => {
  const counts = chipCounts(ROWS, picked);

  expect(counts.needs).toEqual({ all: 4, you: 2 });
  expect(counts.forge).toMatchObject({ all: 2, forgejo: 1, github: 1 });
  expect(branchChoiceGroups(ROWS, picked, counts).needs.pressed('you')).toBe(
    true,
  );
});

test('is saved with the other Branches filters', () => {
  expect(filterFromState(filterToState(picked)).needs).toBe('you');
  expect(filterFromState(filterToState(DEFAULT_FILTER)).needs).toBe('all');
  expect(filterFromState({ needs: 'everyone' }).needs).toBe('all');
});

test('an emptied list says nothing needs you, and offers to clear it', () => {
  const noop = () => {};
  const view = emptyView(
    'branches',
    branchCauses(picked, false, {
      needs: noop,
      status: noop,
      forge: noop,
      advisories: noop,
      release: noop,
      package: noop,
      query: noop,
      author: noop,
      committed: noop,
      polling: noop,
    }),
  );

  expect(view.text).toBe('Nothing needs you.');
  expect(view.resets.map((r) => r.reset)).toEqual(['Clear Needs you']);
});
